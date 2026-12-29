// @ts-check
// =====================================================================
//  sync.js — synchronisation multi-appareils chiffrée de bout en bout.
//
//  Principe (Privacy-by-Design) : le navigateur chiffre ses données AVANT l'envoi ; le serveur
//  (worker.js / serveur.py) ne stocke qu'un blob opaque, qu'il ne peut pas lire.
//
//    code de synchronisation  : 130 bits aléatoires (Crockford base 32, 26 caractères), jamais envoyé tel quel
//    identifiant serveur      : SHA-256("plan-patrimoine/sync/id/v1:" + code) → 43 caractères base64url
//    clé de chiffrement       : PBKDF2-SHA-256 (600 000 itérations, sel aléatoire) sur « code:PIN » → AES-GCM 256 bits
//    lien                     : https://…/#sync=<code> (le fragment n'est jamais transmis au serveur)
//    PIN                      : jamais stocké. La clé AES dérivée (non exportable) est rendue par `synchroniser` / `deriverCle`
//                               et peut être gardée par l'appelant (IndexedDB : ui/synchro.js) ; elle ne vaut que pour un sel.
//
//  Ce module ne touche pas au DOM : il reçoit un « stockage » (interface localStorage) et un `fetch`,
//  ce qui le rend testable sous Node (test_sync.mjs). Aucune dépendance, aucune bibliothèque tierce.
// =====================================================================

/**
 * Interface de localStorage utilisée ici.
 * @typedef {{ readonly length: number, key(i: number): string | null, getItem(k: string): string | null, setItem(k: string, v: string): void, removeItem(k: string): void }} Stockage
 * Ce que voit le serveur.
 * @typedef {{ v: number, kdf: string, iter: number, sel: string, iv: string, ct: string, rev?: number }} Enveloppe
 * Clé du groupe (voir deriverCle).
 * @typedef {{ sel: string, iter: number, key: CryptoKey }} CleGroupe
 * Données synchronisées : une valeur par clé du stockage, au contenu variable selon la clé.
 * @typedef {Record<string, any>} Donnees
 * @typedef {{ format: number, majLe: string, donnees: Donnees }} Instantane
 * Profil ou situation enregistré.
 * @typedef {{ majLe?: string, nom?: string, suivi?: Suivi, [champ: string]: unknown }} Fiche
 * @typedef {{ date: string, majLe?: string, [champ: string]: unknown }} Releve
 * @typedef {{ releves?: Releve[], supprimes?: Record<string, string>, reference?: unknown, [champ: string]: unknown }} Suivi
 * @typedef {{ id: string, nom: string, copie: string }} Conflit
 * @typedef {{ fetch?: typeof globalThis.fetch, base?: string, sansCreation?: boolean }} OptionsReseau
 */

export const FORMAT = 1;
export const ITERATIONS = 600000;
export const LONGUEUR_CODE = 26;
const KDF = "PBKDF2-SHA256";
const ALPHABET = "0123456789ABCDEFGHJKMNPQRSTVWXYZ"; // Crockford : sans I, L, O, U
const ENC = new TextEncoder();
const DEC = new TextDecoder();
const AAD = ENC.encode("plan-patrimoine/sync/v1");

export class ErreurSync extends Error {
  /** @param {string} code @param {number} [statut] @param {Record<string, unknown>} [extra] */
  constructor(code, statut = 0, extra = {}) { super(code); this.code = code; this.statut = statut; Object.assign(this, extra); }
}

// ---------------------------------------------------------------- encodage
/** @param {Uint8Array} octets */
const versB64 = (octets) => {
  let s = "";
  for (const o of octets) s += String.fromCharCode(o);
  return btoa(s).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
};
/** @param {string} t */
const depuisB64 = (t) => {
  const s = atob(String(t).replace(/-/g, "+").replace(/_/g, "/"));
  const o = new Uint8Array(s.length);
  for (let i = 0; i < s.length; i++) o[i] = s.charCodeAt(i);
  return o;
};
const RE_B64 = /^[A-Za-z0-9_-]+$/;

// ---------------------------------------------------------------- code et lien
/** Nouveau code de synchronisation : 26 caractères Crockford (130 bits, tirage uniforme car 256 est multiple de 32). */
export function genererCode() {
  const o = crypto.getRandomValues(new Uint8Array(LONGUEUR_CODE));
  return Array.from(o, (x) => ALPHABET[x & 31]).join("");
}

/** Normalise une saisie (minuscules, tirets, espaces, O→0, I/L→1) ; null si ce n'est pas un code valide.
 * @param {unknown} texte @returns {string | null} */
export function normaliserCode(texte) {
  const c = String(texte ?? "").toUpperCase().replace(/[^0-9A-Z]/g, "").replace(/O/g, "0").replace(/[IL]/g, "1");
  return c.length === LONGUEUR_CODE && [...c].every((x) => ALPHABET.includes(x)) ? c : null;
}

/** Code affiché par groupes de 4 : « ABCD-EFGH-… ».
 * @param {string} code */
export const formaterCode = (code) => String(code).match(/.{1,4}/g)?.join("-") ?? "";

/** Lien de synchronisation copiable : le code est dans le fragment, que le navigateur n'envoie jamais au serveur.
 * @param {string} code @param {string} base */
export const creerLien = (code, base) => `${String(base).split("#")[0]}#sync=${code}`;

/** Extrait un code d'un lien complet, d'un fragment « #sync=… » ou d'un code saisi à la main ; null si invalide.
 * @param {unknown} texte @returns {string | null} */
export function extraireCode(texte) {
  const m = /[#?&]sync=([^&\s]+)/i.exec(String(texte ?? ""));
  let brut = m ? m[1] : texte;
  if (m) { try { brut = decodeURIComponent(m[1]); } catch { return null; } }
  return normaliserCode(brut);
}

/** Identifiant opaque côté serveur : ne permet pas de remonter au code (SHA-256 à sens unique).
 * @param {string} code */
export async function identifiant(code) {
  const h = await crypto.subtle.digest("SHA-256", ENC.encode(`plan-patrimoine/sync/id/v1:${code}`));
  return versB64(new Uint8Array(h));
}

// ---------------------------------------------------------------- chiffrement
/** @type {Map<string, CryptoKey>} */
const cles = new Map(); // dérivation PBKDF2 coûteuse (~0,3 s) : clés gardées en mémoire pour la session seulement
export const oublierCles = () => cles.clear();

/** @param {string} code @param {string | null} pin @param {Uint8Array<ArrayBuffer>} sel @param {number} iterations @returns {Promise<CryptoKey>} */
async function cleAES(code, pin, sel, iterations) {
  const ref = `${iterations}|${versB64(sel)}|${code}|${pin}`;
  const connue = cles.get(ref);
  if (connue) return connue;
  const base = await crypto.subtle.importKey("raw", ENC.encode(`${code}:${pin}`), "PBKDF2", false, ["deriveKey"]);
  const cle = await crypto.subtle.deriveKey({ name: "PBKDF2", hash: "SHA-256", salt: sel, iterations }, base, { name: "AES-GCM", length: 256 }, false, ["encrypt", "decrypt"]);
  cles.set(ref, cle);
  return cle;
}

/**
 * Clé du groupe { sel, iter, key } : `key` est une CryptoKey AES-GCM non exportable (`extractable: false`), utilisable
 * sans le PIN tant que le sel du groupe ne change pas. Sans `sel`, un sel neuf est tiré (création d'un groupe).
 * @param {string} code @param {string | null} [pin] @param {{ sel?: string, iterations?: number }} [options] @returns {Promise<CleGroupe>}
 */
export async function deriverCle(code, pin = "", { sel, iterations = ITERATIONS } = {}) {
  const selB64 = sel ?? versB64(crypto.getRandomValues(new Uint8Array(16)));
  return { sel: selB64, iter: iterations, key: await cleAES(code, pin, depuisB64(selB64), iterations) };
}

/**
 * Chiffre un objet JSON. `sel` et `iterations` peuvent être repris d'une enveloppe existante : la même clé
 * sert alors à tous les appareils du groupe (le vecteur d'initialisation, lui, est toujours neuf).
 * `cle` (CryptoKey déjà dérivée pour ce `sel` et ces `iterations`) évite la dérivation : le PIN n'est alors pas lu.
 * Retourne l'enveloppe { v, kdf, iter, sel, iv, ct } — seule chose que le serveur voit.
 * @param {unknown} valeur @param {string} code @param {string | null} [pin] @param {{ sel?: string, iterations?: number, cle?: CryptoKey }} [options]
 * @returns {Promise<Enveloppe>}
 */
export async function chiffrer(valeur, code, pin = "", { sel, iterations = ITERATIONS, cle: cleFournie } = {}) {
  if (cleFournie && !sel) throw new ErreurSync("sel_manquant"); // une clé ne vaut que pour le sel qui l'a produite
  const selOctets = sel ? depuisB64(sel) : crypto.getRandomValues(new Uint8Array(16));
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const cle = cleFournie ?? await cleAES(code, pin, selOctets, iterations);
  const ct = await crypto.subtle.encrypt({ name: "AES-GCM", iv, additionalData: AAD }, cle, ENC.encode(JSON.stringify(valeur)));
  return { v: FORMAT, kdf: KDF, iter: iterations, sel: versB64(selOctets), iv: versB64(iv), ct: versB64(new Uint8Array(ct)) };
}

/** Vérifie la forme d'une enveloppe (reçue du serveur, donc non fiable) avant tout déchiffrement.
 * @param {any} e @returns {e is Enveloppe} */
export function enveloppeValide(e) {
  return !!e && typeof e === "object" && e.v === FORMAT && e.kdf === KDF
    && Number.isInteger(e.iter) && e.iter >= 100000 && e.iter <= 1000000
    && ["sel", "iv", "ct"].every((k) => typeof e[k] === "string" && RE_B64.test(e[k]) && e[k].length <= 400000)
    && e.sel.length >= 16 && e.sel.length <= 64 && e.iv.length === 16 && e.ct.length >= 22;
}

/** `cle` : CryptoKey déjà dérivée pour le sel et les itérations de cette enveloppe (le PIN n'est alors pas lu).
 * @param {unknown} enveloppe @param {string} code @param {string | null} [pin] @param {{ cle?: CryptoKey }} [options] @returns {Promise<any>} */
export async function dechiffrer(enveloppe, code, pin = "", { cle: cleFournie } = {}) {
  if (!enveloppeValide(enveloppe)) throw new ErreurSync("enveloppe_invalide");
  try {
    const cle = cleFournie ?? await cleAES(code, pin, depuisB64(enveloppe.sel), enveloppe.iter);
    const clair = await crypto.subtle.decrypt({ name: "AES-GCM", iv: depuisB64(enveloppe.iv), additionalData: AAD }, cle, depuisB64(enveloppe.ct));
    return JSON.parse(DEC.decode(clair));
  } catch (e) {
    if (e instanceof ErreurSync) throw e;
    throw new ErreurSync("code_ou_pin_incorrect"); // l'authentification GCM échoue : mauvais PIN ou données altérées
  }
}

// ---------------------------------------------------------------- instantané des données locales
/** Seules ces clés partent sur le serveur : profils et situations enregistrés (relevés de suivi inclus), scénarios, plan personnalisé, et traces de suppression (identifiant et date). Jamais le thème, le brouillon, ni les réglages d'un appareil. */
export const CLE_SUPPRESSIONS = "local-supprimes"; // { "profils:id" | "scenario:<profil>:<date>": { majLe } }
export const CLE_PLAN = "planLocal"; // { plan, majLe } ; plan vaut null après un retour au plan par défaut
/** @param {string} k */
export const estCleSynchronisable = (k) => k === CLE_SUPPRESSIONS || k === CLE_PLAN || k === "local-profils" || k === "local-situations" || /^scenarios:/.test(k);

/** @param {Stockage} stockage @param {string} k */
const lireJSON = (stockage, k) => { try { return JSON.parse(stockage.getItem(k) ?? "null"); } catch { return null; } };
const IDS_INTERDITS = new Set(["__proto__", "constructor", "prototype"]);

/** Instantané { format, majLe, donnees: { clé: valeur } } des clés synchronisables d'un stockage de type localStorage.
 * @param {Stockage} stockage @returns {Instantane} */
export function extraireInstantane(stockage, majLe = "") {
  /** @type {Donnees} */
  const donnees = {};
  for (let i = 0; i < stockage.length; i++) {
    const k = stockage.key(i);
    if (k === null || !estCleSynchronisable(k)) continue;
    const v = lireJSON(stockage, k);
    if (v !== null && typeof v === "object") donnees[k] = v;
  }
  return { format: FORMAT, majLe, donnees };
}

/** Instantané reçu (non fiable) → instantané propre : clés autorisées seulement, types vérifiés, ids dangereux écartés.
 * @param {any} inst @returns {Instantane} */
export function assainirInstantane(inst) {
  if (!inst || typeof inst !== "object" || inst.format !== FORMAT || !inst.donnees || typeof inst.donnees !== "object") throw new ErreurSync("instantane_invalide");
  /** @type {Donnees} */
  const donnees = {};
  for (const [k, v] of Object.entries(inst.donnees)) {
    if (!estCleSynchronisable(k) || v === null || typeof v !== "object") continue;
    if (k === CLE_PLAN) {
      // Forme seulement : les valeurs passent par validerPlan (ui/commun.js) à la lecture
      if (typeof v.majLe === "string" && (v.plan === null || (typeof v.plan === "object" && !Array.isArray(v.plan)))) donnees[k] = { plan: v.plan, majLe: v.majLe };
    } else if (k.startsWith("local-")) {
      if (Array.isArray(v)) continue;
      donnees[k] = Object.fromEntries(Object.entries(v).filter(([id, d]) => !IDS_INTERDITS.has(id) && d && typeof d === "object" && !Array.isArray(d)));
    } else if (Array.isArray(v)) donnees[k] = v;
  }
  return { format: FORMAT, majLe: typeof inst.majLe === "string" ? inst.majLe : "", donnees };
}

/** Texte d'une valeur, le même quel que soit l'ordre des clés : sert à comparer.
 * @param {unknown} x @returns {string} */
export const stable = (x) => JSON.stringify(x, (_, v) => (v && typeof v === "object" && !Array.isArray(v) ? Object.fromEntries(Object.entries(v).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))) : v));

/**
 * Fusion à trois voies : `moi` et `autre` sont partis de `base`. Chaque champ changé d'un seul côté garde ce changement ; changé des deux
 * côtés, `moi` (la saisie à l'écran) l'emporte. Les listes ne se mélangent pas : elles sont prises en entier d'un côté ou de l'autre.
 * @param {any} base @param {any} moi @param {any} autre @returns {any}
 */
export function fusionTrois(base, moi, autre) {
  if (stable(moi) === stable(base)) return autre;
  if (stable(autre) === stable(base)) return moi;
  const objet = (/** @type {unknown} */ x) => !!x && typeof x === "object" && !Array.isArray(x);
  if (!objet(moi) || !objet(autre)) return moi;
  /** @type {Record<string, any>} */
  const r = {};
  for (const k of new Set([...Object.keys(moi), ...Object.keys(autre)])) {
    const v = fusionTrois(base?.[k], moi[k], autre[k]);
    if (v !== undefined) r[k] = v;
  }
  return r;
}

/**
 * Deux onglets ont enregistré en même temps : le dernier a écrit sans avoir vu l'autre. Rend la fiche `lue` complétée de ce que `ecrit`
 * venait de changer depuis `base`, ou null si `lue` tient déjà compte de cette écriture (elle a pu, elle, revenir sur un champ).
 * Même champ changé des deux côtés : la fiche enregistrée l'emporte, sinon les deux onglets se corrigeraient sans fin.
 * @param {{ base: any, baseLe?: string, ecrit: any, le: string } | null | undefined} ecriture dernière écriture de cet onglet
 * @param {any} lue @param {string | undefined} lueLe @param {number} [maintenant] @returns {any}
 */
export function rattraperEcriture(ecriture, lue, lueLe, maintenant = Date.now()) {
  if (!ecriture || !lueLe) return null;
  const le = Date.parse(ecriture.le);
  if (maintenant - le > 5000) return null;
  // Une saisie attend 1,2 s avant d'être enregistrée : écrite à moins d'une seconde de la nôtre, elle ne pouvait pas en tenir compte.
  // Version d'avant notre écriture : un autre profil a été enregistré par-dessus.
  if (lueLe !== ecriture.baseLe && !(Math.abs(Date.parse(lueLe) - le) < 1000)) return null;
  return fusionTrois(ecriture.base, lue, ecriture.ecrit);
}

const date = (/** @type {unknown} */ x) => String(x ?? "");
/** @template {{ majLe?: string }} T @param {T} x @param {T} y @returns {T} */
const plusRecent = (x, y) => (date(y?.majLe) > date(x?.majLe) ? y : x);

/**
 * Suivi prêt à être enregistré : chaque relevé ajouté ou changé est daté, chaque relevé retiré laisse une trace (`supprimes`).
 * C'est ce qui permet à la fusion de garder les relevés notés sur deux appareils sans faire revenir ceux qui ont été supprimés.
 * @param {Suivi | null | undefined} ancien @param {Suivi | null | undefined} nouveau
 */
export function daterSuivi(ancien, nouveau, maintenant = new Date().toISOString()) {
  if (!nouveau) return nouveau;
  const avant = new Map((ancien?.releves ?? []).map((r) => /** @type {[string, Releve]} */ ([r.date, r])));
  const releves = (nouveau.releves ?? []).map((r) => (avant.has(r.date) && stable(avant.get(r.date)) === stable(r) ? r : { ...r, majLe: maintenant }));
  const restants = new Set(releves.map((r) => r.date));
  const supprimes = { ...(ancien?.supprimes ?? {}), ...Object.fromEntries([...avant.keys()].filter((d) => !restants.has(d)).map((d) => [d, maintenant])) };
  return { ...nouveau, releves, ...(Object.keys(supprimes).length ? { supprimes } : {}) };
}

// Relevés des deux côtés réunis, par mois ; au même mois, le dernier noté l'emporte ; une suppression plus récente l'emporte sur le relevé
/** @param {Suivi | null | undefined} recent @param {Suivi | null | undefined} autre @returns {Suivi | null} */
function fusionnerSuivi(recent, autre) {
  if (!recent || !autre) return recent ?? autre ?? null;
  const supprimes = { ...(autre.supprimes ?? {}) };
  for (const [d, quand] of Object.entries(recent.supprimes ?? {})) if (date(quand) > date(supprimes[d])) supprimes[d] = quand;
  /** @type {Map<string, Releve>} */
  const parMois = new Map();
  for (const r of [...(Array.isArray(recent.releves) ? recent.releves : []), ...(Array.isArray(autre.releves) ? autre.releves : [])]) {
    if (r?.date && !(date(supprimes[r.date]) > date(r.majLe))) { const deja = parMois.get(r.date); parMois.set(r.date, deja ? plusRecent(deja, r) : r); }
  }
  const releves = [...parMois.values()].sort((a, b) => date(a.date).localeCompare(date(b.date)));
  return { ...recent, reference: releves.length ? recent.reference ?? autre.reference ?? null : recent.reference ?? null, releves, ...(Object.keys(supprimes).length ? { supprimes } : {}) };
}
/** @param {Fiche} x @param {Fiche} y @returns {Fiche} */
function fusionnerFiches(x, y) {
  const recent = plusRecent(x, y), autre = recent === x ? y : x, suivi = fusionnerSuivi(recent.suivi, autre.suivi);
  return suivi ? { ...recent, suivi } : recent;
}

// Contenu d'une fiche hors relevés (réunis à part) et hors date
/** @param {Fiche} fiche */
const contenu = ({ suivi: _suivi, majLe: _majLe, ...reste }) => stable(reste);
/** Version commune de chaque fiche { "profils:id": majLe } : gardée après une synchronisation pour reconnaître un conflit à la suivante.
 * @param {Donnees} donnees @returns {Record<string, string>} */
const versions = (donnees) => Object.fromEntries(["profils", "situations"].flatMap((type) => Object.entries(donnees[`local-${type}`] ?? {}).map(([id, f]) => [`${type}:${id}`, date(f.majLe)])));
// Copie de la version perdante. Identifiant, nom et date s'en déduisent : deux appareils qui règlent le même conflit créent la même copie.
/** @param {string} id @param {Fiche} perdante @returns {{ id: string, fiche: Fiche & { nom: string } }} */
function copieDe(id, perdante) {
  const d = new Date(date(perdante.majLe)), jour = Number.isNaN(d.getTime()) ? "" : ` du ${d.toLocaleDateString("fr-FR", { day: "2-digit", month: "2-digit", timeZone: "Europe/Paris" })}`;
  return { id: `${id}-copie-${date(perdante.majLe).replace(/\D/g, "")}`, fiche: { ...perdante, nom: `${perdante.nom ?? "Sans nom"} (copie${jour})` } };
}

/**
 * Fusion de deux instantanés (aucune donnée n'est perdue) :
 *  - profils / situations : union par identifiant ; sur une même fiche, la plus récente (`majLe`) l'emporte, et les relevés
 *    de suivi des deux côtés sont réunis (voir fusionnerSuivi) ;
 *  - fiche modifiée des deux côtés depuis la dernière synchronisation : l'autre version est gardée sous « Nom (copie du 28/12) »
 *    et signalée dans `conflits`. La version commune est lue dans `connus` (voir versions), à défaut déduite de `depuis`, date de
 *    la dernière synchronisation de cet appareil ; sans l'un ni l'autre (groupe rejoint), la plus récente l'emporte sans copie ;
 *  - plan personnalisé : le dernier enregistré l'emporte ;
 *  - scénarios : union, un scénario étant reconnu à sa date ;
 *  - suppressions : une trace datée (CLE_SUPPRESSIONS) retire l'élément partout, sauf s'il a été modifié depuis.
 * @param {unknown} local @param {unknown} distant @param {{ depuis?: string, connus?: Record<string, string> }} [options]
 */
export function fusionnerInstantanes(local, distant, { depuis = "", connus = {} } = {}) {
  /** @type {Conflit[]} */
  const conflits = [];
  const L = assainirInstantane(local), D = assainirInstantane(distant);
  /** @type {Donnees} */
  const donnees = {};
  for (const k of new Set([...Object.keys(L.donnees), ...Object.keys(D.donnees)])) {
    const a = L.donnees[k], b = D.donnees[k];
    if (a === undefined || b === undefined) { donnees[k] = a ?? b; continue; }
    if (k.startsWith("local-")) {
      /** @type {Record<string, any>} */
      const r = {};
      for (const id of new Set([...Object.keys(a), ...Object.keys(b)])) {
        const x = a[id], y = b[id];
        r[id] = x === undefined ? y : y === undefined ? x : k === CLE_SUPPRESSIONS ? plusRecent(x, y) : fusionnerFiches(x, y);
        if (x === undefined || y === undefined || k === CLE_SUPPRESSIONS || contenu(x) === contenu(y)) continue;
        const commune = connus?.[`${k.slice(6)}:${id}`];
        const changee = (/** @type {Fiche} */ f) => (commune !== undefined ? date(f.majLe) !== commune : !!depuis && date(f.majLe) > depuis);
        if (!changee(x) || !changee(y)) continue;
        const copie = copieDe(id, plusRecent(x, y) === x ? y : x);
        r[copie.id] ??= copie.fiche;
        if (!Object.hasOwn(a, copie.id)) conflits.push({ id: copie.id, nom: plusRecent(x, y).nom ?? "Sans nom", copie: copie.fiche.nom });
      }
      donnees[k] = r;
    } else if (k === CLE_PLAN) donnees[k] = plusRecent(a, b);
    else {
      const parDate = new Map([...b, ...a].map((s) => /** @type {[string, any]} */ ([s?.date ?? stable(s), s])));
      donnees[k] = [...parDate.values()].sort((s, t) => date(s?.date).localeCompare(date(t?.date)));
    }
  }
  retirerSupprimes(donnees);
  const instantane = { format: FORMAT, majLe: D.majLe > L.majLe ? D.majLe : L.majLe, donnees };
  return {
    instantane,
    changeLocal: stable(instantane.donnees) !== stable(L.donnees),
    changeDistant: stable(instantane.donnees) !== stable(D.donnees),
    conflits: conflits.filter((c) => ["local-profils", "local-situations"].some((k) => donnees[k]?.[c.id])), // copie supprimée ailleurs : rien à annoncer
  };
}

// Retire de `donnees` ce qu'une trace de suppression vise, sauf une fiche modifiée après la suppression
/** @param {Donnees} donnees */
function retirerSupprimes(donnees) {
  for (const [element, trace] of Object.entries(donnees[CLE_SUPPRESSIONS] ?? {})) {
    const [type, ...reste] = element.split(":"), id = reste.join(":");
    if (type === "scenario") {
      for (const [k, liste] of Object.entries(donnees)) if (k.startsWith("scenarios:")) donnees[k] = liste.filter((/** @type {any} */ s) => `${k.slice(10)}:${s?.date}` !== id);
      continue;
    }
    const fiche = donnees[`local-${type}`]?.[id];
    if (fiche && date(fiche.majLe) > date(trace.majLe)) continue;
    if (fiche) { donnees[`local-${type}`] = { ...donnees[`local-${type}`] }; delete donnees[`local-${type}`][id]; }
    delete donnees[`scenarios:${element}`];
  }
}

/** Écrit dans le stockage les clés de l'instantané, et retire les scénarios d'un profil supprimé ; retourne la liste des clés réellement modifiées.
 * @param {Stockage} stockage @param {unknown} inst @returns {string[]} */
export function appliquerInstantane(stockage, inst) {
  /** @type {string[]} */
  const modifiees = [];
  for (const [k, v] of Object.entries(assainirInstantane(inst).donnees)) {
    if (stable(lireJSON(stockage, k)) === stable(v)) continue;
    stockage.setItem(k, JSON.stringify(v));
    modifiees.push(k);
  }
  const { donnees } = assainirInstantane(inst);
  for (const element of Object.keys(donnees[CLE_SUPPRESSIONS] ?? {})) {
    const k = `scenarios:${element}`;
    if (donnees[k] !== undefined || stockage.getItem(k) === null) continue;
    stockage.removeItem(k); modifiees.push(k);
  }
  return modifiees;
}

// ---------------------------------------------------------------- réseau
const url = (/** @type {string} */ id, base = "") => `${base}/api/sync/${id}`;
/** @param {typeof globalThis.fetch} fetchFn @param {string} id @param {string} base @param {RequestInit} [options] */
async function appel(fetchFn, id, base, options = {}) {
  let r;
  try { r = await fetchFn(url(id, base), { cache: "no-store", ...options }); }
  catch { throw new ErreurSync("reseau"); }
  return r;
}
const erreurHTTP = async (/** @type {Response} */ r) => {
  /** @type {{ erreur?: string, rev?: number }} */
  let corps = {};
  try { corps = await r.json(); } catch { /* corps vide */ }
  return new ErreurSync(corps.erreur ?? `http_${r.status}`, r.status, { revDistante: corps.rev });
};

/** Enveloppe distante, ou null si ce code n'existe pas encore sur le serveur. Une réponse qui n'est pas du JSON (page 404 ou page
 * d'accueil d'un hébergement statique) veut dire qu'aucun serveur de synchronisation n'existe à cette adresse : « sync_absente ».
 * @param {string} code @param {OptionsReseau} [options] @returns {Promise<any>} */
export async function lireDistant(code, { fetch: f = globalThis.fetch, base = "" } = {}) {
  const r = await appel(f, await identifiant(code), base);
  if (!r.ok && r.status !== 404) throw await erreurHTTP(r);
  const corps = await r.json().catch(() => null);
  if (!corps) throw new ErreurSync("sync_absente", r.status);
  return r.status === 404 ? null : corps;
}

/** Dépose l'enveloppe (révision attendue : `rev - 1`) ; 409 « conflit » si un autre appareil a écrit entre-temps.
 * @param {string} code @param {Enveloppe & { rev: number }} enveloppe @param {OptionsReseau} [options] */
export async function ecrireDistant(code, enveloppe, { fetch: f = globalThis.fetch, base = "" } = {}) {
  const corps = { ...enveloppe, base: enveloppe.rev - 1 };
  const r = await appel(f, await identifiant(code), base, { method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify(corps) });
  if (!r.ok) throw await erreurHTTP(r);
  return r.json();
}

/** Supprime définitivement les données chiffrées de ce code sur le serveur.
 * @param {string} code @param {OptionsReseau} [options] */
export async function effacerDistant(code, { fetch: f = globalThis.fetch, base = "" } = {}) {
  const r = await appel(f, await identifiant(code), base, { method: "DELETE" });
  if (!r.ok && r.status !== 404) throw await erreurHTTP(r);
}

/**
 * Un cycle complet : lire le distant, fusionner avec le local, appliquer en local, republier si besoin.
 * `config` : { code, pin, modifieLe, cle, connus, depuis } — modifieLe = date de la dernière modification locale (départage les scénarios) ;
 * connus et depuis = `connus` rendu par la synchronisation précédente et sa date (conflits, voir fusionnerInstantanes) ;
 * cle = { sel, iter, key } (de `deriverCle` ou d'un cycle précédent) : utilisée telle quelle si elle correspond au sel du
 * groupe (ou pour le créer). `pin: null` = PIN inconnu : sans clé utilisable, « pin_requis » est levée avant tout déchiffrement.
 * `options` : { fetch, base, sansCreation } — sansCreation (rejoindre) lève « introuvable » plutôt que de créer le groupe.
 * Retourne { rev, changeLocal, publie, cles, majLe, cle, connus, conflits } (cle : clé du groupe, null tant que rien n'est publié) ;
 * lève ErreurSync (reseau, code_ou_pin_incorrect, pin_requis, conflit, taille_excessive…).
 * @param {{ code: string, pin?: string | null, modifieLe?: string, cle?: CleGroupe | null, connus?: Record<string, string>, depuis?: string }} config
 * @param {Stockage} stockage @param {OptionsReseau} [options]
 */
export async function synchroniser({ code, pin = "", modifieLe = "", cle = null, connus = undefined, depuis = "" }, stockage, options = {}) {
  const conflits = /** @type {Map<string, Conflit>} */ (new Map()), modifiees = /** @type {Set<string>} */ (new Set()); // cumulés d'une tentative à l'autre
  const pinConnu = typeof pin === "string";
  const cleValable = (/** @type {string} */ sel, /** @type {number} */ iter) => !!cle?.key && cle.sel === sel && cle.iter === iter;
  for (let tentative = 0; tentative < 3; tentative++) {
    const env = await lireDistant(code, options);
    const local = extraireInstantane(stockage, modifieLe);
    /** @type {{ instantane: Instantane, changeLocal: boolean, changeDistant: boolean }} */
    let fusion;
    /** @type {CleGroupe | null} */
    let groupe = null;
    let revDistante = 0;
    if (env) {
      if (!enveloppeValide(env)) throw new ErreurSync("enveloppe_invalide");
      if (cle && cleValable(env.sel, env.iter)) groupe = cle;
      else if (pinConnu) groupe = await deriverCle(code, pin, { sel: env.sel, iterations: env.iter });
      else throw new ErreurSync("pin_requis"); // clé absente, ou groupe recréé ailleurs avec un autre sel
      const distant = await dechiffrer(env, code, pin, { cle: groupe.key });
      const reunies = fusionnerInstantanes(local, distant, { depuis, connus });
      for (const c of reunies.conflits) conflits.set(c.id, c);
      fusion = reunies;
      revDistante = Number.isInteger(env.rev) ? Number(env.rev) : 0;
    } else if (options.sansCreation) throw new ErreurSync("introuvable", 404); // rejoindre un groupe : jamais de création implicite
    else {
      if (cle?.key) groupe = cle; // groupe expiré ou effacé : recréé avec la même clé
      else if (!pinConnu) throw new ErreurSync("pin_requis");
      fusion = { instantane: local, changeLocal: false, changeDistant: Object.keys(local.donnees).length > 0 };
    }
    if (fusion.changeLocal) for (const k of appliquerInstantane(stockage, fusion.instantane)) modifiees.add(k);
    const bilan = () => ({ changeLocal: modifiees.size > 0, cles: [...modifiees], majLe: fusion.instantane.majLe, cle: groupe, connus: versions(fusion.instantane.donnees), conflits: [...conflits.values()] });
    if (!fusion.changeDistant) return { rev: revDistante, publie: false, ...bilan() };
    groupe ??= await deriverCle(code, pin);
    const nouvelle = { ...(await chiffrer(fusion.instantane, code, pin, { sel: groupe.sel, iterations: groupe.iter, cle: groupe.key })), rev: revDistante + 1 };
    try {
      await ecrireDistant(code, nouvelle, options);
      return { rev: nouvelle.rev, publie: true, ...bilan() };
    } catch (e) {
      if (!(e instanceof ErreurSync) || e.code !== "conflit") throw e; // un autre appareil a écrit entre la lecture et l'écriture : on relit et on fusionne
    }
  }
  throw new ErreurSync("conflit", 409);
}
