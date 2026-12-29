// Règle d'architecture : ui/commun.js porte l'état partagé et les helpers DOM transverses ;
// il n'importe JAMAIS app.js ni vues/*. Chaque vue (vues/<nom>.js) exporte rendre<Nom>() et
// monter<Nom>() (écouteurs, appelée une fois par app.js au démarrage) sans effet de bord au niveau module.
import { PLAN } from "../plan.js";
import { PRELEVEMENTS, PFU } from "../fiscal.js";
import { dureeCredit, DUREE_CREDIT_SUPPOSEE } from "../locatif.js";
import { coller } from "../utilitaires.js";
export { echapper } from "../utilitaires.js";

// État global de l'application : rempli par app.js (Object.assign) une fois le profil par défaut connu.
export const etat = {};

export const $ = (s) => document.querySelector(s);
/** Dans une section repliée (à n'importe quel niveau), hors de son titre ? @param {Element} el */
function dansSectionRepliee(el) {
  for (let d = el.parentElement?.closest("details"); d; d = d.parentElement?.closest("details")) {
    if (!d.open && !d.querySelector(":scope > summary")?.contains(el)) return true;
  }
  return false;
}
/**
 * L'élément est-il affiché ? Trois réponses à croiser : dans une section repliée, Chrome et Safari 18.4 donnent encore une place à
 * ses éléments, et Safari 18 les dit visibles (il leur donnerait même le focus). checkVisibility n'existe qu'à partir de Safari 17.4.
 * @param {Element} el
 */
export const estAffiche = (el) => el.getClientRects().length > 0 && !dansSectionRepliee(el) && (!el.checkVisibility || el.checkVisibility());
export const clone = (x) => JSON.parse(JSON.stringify(x));
export const lire = (o, chemin) => chemin.split(".").reduce((a, k) => (a == null ? undefined : a[k]), o);
export function ecrire(o, chemin, v) {
  const ks = chemin.split(".");
  const dernier = ks.pop();
  const cible = ks.reduce((a, k) => (a[k] ??= {}), o);
  cible[dernier] = v;
}
// Clés jamais recopiées depuis un JSON externe (import, synchro, lien) : elles changeraient le prototype de l'objet
const CLES_INTERDITES = new Set(["__proto__", "constructor", "prototype"]);
export function fusion(base, sur) {
  if (sur === undefined || sur === null) return clone(base);
  if (base === null || typeof base !== "object" || typeof sur !== "object" || Array.isArray(base) || Array.isArray(sur)) return clone(sur);
  const r = clone(base);
  for (const k of Object.keys(sur)) if (!CLES_INTERDITES.has(k)) r[k] = Object.hasOwn(base, k) ? fusion(base[k], sur[k]) : clone(sur[k]);
  return r;
}
// Plans enregistrés avec une version plus ancienne du modèle : on garde tes
// valeurs, mais l'ordre de remplissage des comptes reprend celui du modèle.
export function migrerPlan(stocke) {
  const plan = fusion(PLAN, stocke);
  // Les liens vers les fiches suivent toujours la version du site
  for (const [id, e] of Object.entries(PLAN.enveloppes)) if (plan.enveloppes[id]) plan.enveloppes[id].fiche = e.fiche;
  if ((stocke?.version ?? 1) < PLAN.version) {
    // Version 5 : Livret Jeune ajouté aux listes de comptes
    for (const chemin of ["residence.reserveesFrance", "achatRP.enveloppesApport"]) {
      const l = lire(plan, chemin);
      if (Array.isArray(l) && !l.includes("livretJeune")) l.splice(Math.max(0, l.indexOf("lep") + 1), 0, "livretJeune");
    }
    const maxBtc = stocke?.remplissage?.bitcoin?.find?.((e) => typeof e === "object")?.max;
    plan.remplissage = clone(PLAN.remplissage);
    // Version 6 : cold wallet à partir de 5 000 € (au lieu de 2 000 €), taux de crédit actualisé
    if (maxBtc != null && (stocke?.version ?? 1) >= 6) plan.remplissage.bitcoin[0].max = maxBtc;
    if ((stocke?.version ?? 1) < 6 && plan.achatRP?.tauxCredit === 3.3) plan.achatRP.tauxCredit = PLAN.achatRP.tauxCredit;
    // Version 7 : immobilier valorisé comme l'inflation (au lieu de 1 %), bitcoin suivi en dollars
    if ((stocke?.version ?? 1) < 7 && plan.hypotheses?.valorisationImmobiliere === 1) plan.hypotheses.valorisationImmobiliere = PLAN.hypotheses.valorisationImmobiliere;
    // Version 10 : « Comptes à l'étranger » (traités comme un compte-titres) ajoutés aux listes de comptes
    if ((stocke?.version ?? 1) < 10) {
      if (Array.isArray(plan.reequilibrage?.venteGroupee) && !plan.reequilibrage.venteGroupee.includes("comptesEtrangers")) {
        const k = plan.reequilibrage.venteGroupee.indexOf("cto");
        plan.reequilibrage.venteGroupee.splice(k >= 0 ? k + 1 : plan.reequilibrage.venteGroupee.length, 0, "comptesEtrangers");
      }
      if (plan.fiscalite?.gains && plan.fiscalite.gains.comptesEtrangers == null) plan.fiscalite.gains.comptesEtrangers = PLAN.fiscalite.gains.comptesEtrangers;
    }
    // Version 11 : la fiscalité des SCPI suit la tranche réelle du foyer (l'ancienne valeur figée, 30 % + prélèvements sociaux, redevient « automatique »)
    if ((stocke?.version ?? 1) < 11 && plan.fiscalite?.gains && plan.fiscalite.gains.scpi === 30 + PRELEVEMENTS.PS_PATRIMOINE) plan.fiscalite.gains.scpi = null;
    // Version 12 : intérêts du PEL à 30 % (17,2 % de prélèvements sociaux) au lieu de la flat tax de 31,4 %
    if ((stocke?.version ?? 1) < 12 && plan.fiscalite?.gains?.pel === PFU) plan.fiscalite.gains.pel = PLAN.fiscalite.gains.pel;
    // Version 12 : date de vérification du record du bitcoin ; un record saisi n'a pas été vérifié par le site
    if ((stocke?.version ?? 1) < 12 && plan.bitcoin && (plan.bitcoin.recordDollars !== PLAN.bitcoin.recordDollars || plan.bitcoin.dateRecord !== PLAN.bitcoin.dateRecord)) plan.bitcoin.recordVerifieLe = "";
    // Version 13 : plus-value sur l'or à 36,2 % (17,2 % de prélèvements sociaux) au lieu de 37,6 %
    if ((stocke?.version ?? 1) < 13 && plan.fiscalite?.or?.plusValue === 37.6) plan.fiscalite.or.plusValue = PLAN.fiscalite.or.plusValue;
    plan.version = PLAN.version;
  }
  return plan;
}
export const crochets = { ecriture: null }; // synchronisation multi-appareils (plus bas) : prévenue après chaque écriture locale
export const memo = {
  get(k) { try { return JSON.parse(localStorage.getItem(k)); } catch { return null; } },
  // Retourne false si le navigateur a refusé l'écriture (stockage plein ou bloqué)
  set(k, v) {
    try {
      // Scénario partagé ou simulation What-If en cours : le brouillon enregistré du profil n'est jamais écrasé
      if (k === "profil-v2" && horsSauvegarde()) return true;
      localStorage.setItem(k, JSON.stringify(v));
      // Le brouillon du formulaire est rattaché au profil sélectionné : il ne se mélange pas avec un autre profil
      if (k === "profil-v2") localStorage.setItem("profil-v2-de", JSON.stringify(cleProfilCourant()));
    } catch { return false; }
    try { crochets.ecriture?.(k); } catch { /* la synchronisation ne doit pas faire échouer l'écriture locale */ }
    return true;
  },
};

// ---------------------------------------------------------------- validation d'un plan enregistré, importé ou synchronisé
// Réglages qu'on peut laisser vides alors que le plan par défaut porte un nombre
const PLAN_VIDABLES = new Set(["securite.plafondPourcentCapital", "apport.protection.horizonMaxAnnees"]);
// Réglages à choix : valeurs connues du site ; les « defaut » (profil de risque, carrière) nomment une entrée voisine
const PLAN_CHOIX = { "hypotheses.correlations": ["dynamiques", "independantes"], "foyer.ageReference": ["moyenne", "plus-age"] };
const PLAN_NOMBRE_MAX = 1e9, PLAN_LISTE_MAX = 100;
/**
 * Plan sûr à partir de n'importe quelle valeur, mis à la version du site : ne lève jamais d'exception. La forme est celle de `reference` :
 * réglage inconnu retiré, valeur d'un autre type remplacée par celle de `reference` (et signalée). Les textes sont insérés dans la page :
 * « < » et « > » sont refusés, les guillemets droits deviennent typographiques. Tout plan qui entre dans l'app passe par ici.
 * @returns {{ plan: object, corrections: { chemin: string, avant: *, apres: *, raison: string }[] }}
 */
export function validerPlan(brut, reference = PLAN) {
  const corrections = [], ABS = Symbol("absent");
  const noter = (chemin, avant, apres, raison) => { corrections.push({ chemin, avant, apres: apres === ABS ? undefined : clone(apres), raison }); return apres; };
  const objet = (x) => !!x && typeof x === "object" && !Array.isArray(x);
  const comptes = new Set(Object.keys(reference.enveloppes)), classes = new Set(Object.keys(reference.classes));
  // Liste d'identifiants (comptes ou classes) : seuls ceux du site sont gardés
  const annuaire = (ref) => [comptes, classes].find((s) => ref.length && ref.every((x) => s.has(typeof x === "object" ? x?.id : x))) ?? null;
  const texte = (v, ref, chemin) => (typeof v !== "string" || v.length > BORNES_PROFIL.texteMax || /[<>]/.test(v) ? noter(chemin, v, ref, "type") : v.replace(/"/g, "”"));
  const nombre = (v, ref, chemin, vide) => (v === null && vide ? null : typeof v === "number" && Number.isFinite(v) && Math.abs(v) <= PLAN_NOMBRE_MAX ? v : noter(chemin, v, ref, "type"));
  const liste = (v, ref, chemin) => {
    if (!Array.isArray(v) || v.length > PLAN_LISTE_MAX) return noter(chemin, v, clone(ref), "structure");
    const ids = annuaire(ref), modele = ref.find((x) => x !== null) ?? "";
    // Grilles de nombres : longueur fixe
    if (typeof modele === "number") return v.length === ref.length ? v.map((x, i) => nombre(x, ref[i], `${chemin}.${i}`, false)) : noter(chemin, v, clone(ref), "structure");
    const r = [];
    v.forEach((x, i) => {
      const ici = `${chemin}.${i}`;
      if (ids) {
        const id = objet(x) ? x.id : x;
        if (!ids.has(id)) noter(ici, x, ABS, "choix");
        else r.push(objet(x) && typeof x.max === "number" && x.max >= 0 ? { id, max: x.max } : id);
      } else if (typeof modele === "string") { const t = texte(x, ABS, ici); if (t !== ABS) r.push(t); }
      else if (Array.isArray(modele)) { if (Array.isArray(x)) r.push(liste(x, modele, ici)); else noter(ici, x, ABS, "structure"); }
      else if (objet(x)) r.push(noeud(x, ref[i] ?? modele, ici, chemin));
      else noter(ici, x, ABS, "structure");
    });
    return r.length || typeof modele === "string" ? r : noter(chemin, v, clone(ref), "structure");
  };
  const noeud = (v, ref, chemin, modele = chemin) => {
    if (!objet(v)) return noter(chemin, v, clone(ref), "structure");
    const r = {};
    for (const k of Object.keys(ref)) {
      const ici = chemin ? `${chemin}.${k}` : k, general = modele ? `${modele}.${k}` : k, x = v[k], d = ref[k];
      if (!Object.hasOwn(v, k) || x === undefined) r[k] = clone(d);
      else if (d === null || typeof d === "number") r[k] = nombre(x, d, ici, d === null || PLAN_VIDABLES.has(general));
      else if (typeof d === "boolean") r[k] = typeof x === "boolean" ? x : noter(ici, x, d, "type");
      else if (typeof d === "string" && (PLAN_CHOIX[ici] || k === "defaut")) r[k] = (PLAN_CHOIX[ici] ?? Object.keys(ref).filter((c) => c !== k)).includes(x) ? x : noter(ici, x, d, "choix");
      else if (typeof d === "string") r[k] = x === d ? d : texte(x, d, ici);
      else r[k] = Array.isArray(d) ? liste(x, d, ici) : noeud(x, d, ici, general);
    }
    return r;
  };
  if (!objet(brut)) return { plan: clone(reference), corrections: [{ chemin: "", avant: brut, apres: undefined, raison: "structure" }] };
  let source = brut;
  try {
    source = migrerPlan(brut);
    // La fusion prend un réglage vidé (null) pour un réglage absent : il reste vide
    for (const c of PLAN_VIDABLES) if (lire(brut, c) === null) ecrire(source, c, null);
  } catch { /* trop abîmé pour être mis à jour : lu tel quel, réglage par réglage */ }
  return { plan: noeud(source, reference, ""), corrections };
}

// ---------------------------------------------------------------- sauvegardes et stockage durable
// « sauvegarde:<profil> » = { depuis, derniere } : début du suivi et dernier export, propres à cet appareil (jamais synchronisés).
const JOUR = 86400000;
export const cleSauvegarde = (c) => `sauvegarde:${cle(c)}`;
/** Suivi du profil ouvert, commencé au premier appel ; null sur l'exemple. @param {Date} [maintenant] */
export function suivreSauvegarde(maintenant = new Date()) {
  if (proches.courant.col === "exemple") return null;
  const k = cleSauvegarde(proches.courant), connu = memo.get(k);
  if (connu?.depuis) return connu;
  const neuf = { depuis: maintenant.toISOString(), derniere: null };
  memo.set(k, neuf);
  return neuf;
}
/** Un fichier de ce profil existe à cette date ; une date illisible ou plus ancienne que la dernière connue est ignorée. @param {Date} [date] */
export function noterSauvegarde(date = new Date()) {
  const s = suivreSauvegarde();
  if (!s || Number.isNaN(date.getTime()) || (s.derniere && new Date(s.derniere) >= date)) return;
  memo.set(cleSauvegarde(proches.courant), { ...s, derniere: date.toISOString() });
}
/** Demande au navigateur de ne pas effacer les données quand il manque de place ; après un refus, redemandé au bout de 30 jours. */
export async function demanderStockageDurable(maintenant = new Date()) {
  try {
    const s = navigator.storage;
    if (!s?.persist || await s.persisted()) return;
    if (maintenant.getTime() - (memo.get("stockage-durable-demande") ?? 0) < 30 * JOUR) return;
    memo.set("stockage-durable-demande", maintenant.getTime());
    await s.persist();
  } catch { /* fonction absente ou refusée : le rappel de sauvegarde reste */ }
}

// ---------------------------------------------------------------- données enregistrées illisibles
const PREFIXE_ILLISIBLE = "illisible:";
const estIllisible = (k, brut) => {
  try {
    const v = JSON.parse(brut), objet = (x) => !!x && typeof x === "object" && !Array.isArray(x);
    if (k === "planLocal") return !objet(v) || !(v.plan == null || objet(v.plan));
    return k.startsWith("local-") ? !v || typeof v !== "object" || Array.isArray(v) : !Array.isArray(v);
  } catch { return true; }
};
const clesDe = (stockage) => Array.from({ length: stockage.length }, (_, i) => stockage.key(i));
/** Copies brutes gardées dans ce navigateur (clés « illisible:… »), jamais synchronisées. */
export function copiesIllisibles(stockage) { return clesDe(stockage).filter((k) => k.startsWith(PREFIXE_ILLISIBLE)); }
/**
 * Profils, situations, plan personnalisé et scénarios illisibles (JSON abîmé) : le texte brut est copié sous « illisible:<clé>:<date> » avant de libérer
 * la clé, sinon la prochaine écriture l'écraserait. Copie refusée (stockage plein) : l'original reste en place et `echec` vaut true.
 * Le profil ouvert, si son brouillon est intact, est recréé sous l'identifiant neuf `id` : la fiche d'origine, si elle revient par
 * la synchronisation, reste distincte. Retourne { copies, recupere: { col, id } | null, echec }.
 */
export function mettreDeCoteIllisibles(stockage, { date = new Date(), id = null } = {}) {
  const r = { copies: [], recupere: null, echec: false };
  for (const k of clesDe(stockage).filter((c) => /^(local-(profils|situations)$|planLocal$|scenarios:)/.test(c))) {
    const brut = stockage.getItem(k);
    if (!estIllisible(k, brut)) continue;
    const copie = `${PREFIXE_ILLISIBLE}${k}:${date.toISOString()}`;
    try { stockage.setItem(copie, brut); stockage.removeItem(k); r.copies.push(copie); } catch { r.echec = true; }
  }
  if (!id) return r;
  try {
    const lireCle = (k) => JSON.parse(stockage.getItem(k));
    const c = lireCle("profil-courant"), brouillon = lireCle("profil-v2");
    const perdu = c && r.copies.some((k) => k.startsWith(`${PREFIXE_ILLISIBLE}local-${c.col}:`));
    if (!perdu || !brouillon || typeof brouillon !== "object" || lireCle("profil-v2-de") !== `${c.col}:${c.id}`) return r;
    const fiches = lireCle("local-profils") ?? {};
    stockage.setItem("local-profils", JSON.stringify({ ...fiches, [id]: { nom: "Profil récupéré", profil: brouillon, majLe: date.toISOString() } }));
    const scenarios = stockage.getItem(`scenarios:${c.col}:${c.id}`);
    if (scenarios) stockage.setItem(`scenarios:profils:${id}`, scenarios);
    stockage.setItem("profil-v2-de", JSON.stringify(`profils:${id}`));
    stockage.setItem("profil-courant", JSON.stringify({ col: "profils", id }));
    r.recupere = { col: "profils", id };
  } catch { /* brouillon lui aussi illisible : la copie brute reste disponible */ }
  return r;
}

// Profil affiché dans cet onglet (« col:id »). Le réglage « profil-courant » ne sert qu'au démarrage : il est commun à tous les onglets,
// et l'étiquette du brouillon désignerait le profil d'un autre onglet.
export function cleProfilCourant() {
  try { if (etat.partage) return "partage:lien"; } catch { /* état pas encore créé */ }
  let c; try { c = proches.courant; } catch { c = memo.get("profil-courant") ?? { col: "exemple", id: "exemple" }; }
  return `${c.col}:${c.id}`;
}
/** Brouillon du formulaire s'il appartient au profil `c`, sinon null (anciens brouillons sans étiquette : acceptés). */
export function brouillonDe(c) { const de = memo.get("profil-v2-de"); return de == null || de === `${c.col}:${c.id}` ? memo.get("profil-v2") : null; }
// Vrai tant que le profil affiché n'est pas celui qui est enregistré : scénario ouvert par un lien, ou simulation What-If
export function horsSauvegarde() { try { return !!(etat.partage || etat.simulation); } catch { return false; } }
export const keur = (v) => `${Math.round(v / 1000).toLocaleString("fr-FR")} k€`;
export const DEPART_DEFAUT = { pays: "", destination: "ue", valeurTitres: null, plusValuesLatentes: null, moinsValuesLatentes: null, participation50: false, anneesResidence10: null };

// Données par défaut des profils (exemple et vide), partagées par app.js et les vues
export const PTZ_DEFAUT = { actif: false, zone: "B1", tranche: 2, typeOperation: "collectifNeuf", personnes: null, travauxPctCout: 0 };
export const SUCCESSION_DEFAUT = { union: "mariage", regime: "communaute_legale", optionConjoint: "auto", donationDernierVivant: false, enfantsNonCommuns: 0, testament: false, enfantMineurAuFoyer: false, biensPropres: 0, patrimoineConjointPropre: 0, clauseAV: "conjoint_puis_enfants", quotiteAssuranceEmprunteur: 100, donationAnterieure: { annee: null, montantParEnfant: 0 }, projetDonation: { valeur: 0, croissance: 3, annees: 15 } };
export const PROFIL_EXEMPLE = {
  age: 32, salaireNetMensuel: 3200, epargneMensuelle: 1000, depensesMensuelles: 2200, tmi: "30", profilRisque: "dynamique",
  pays: "FR", statutPro: "stable", eligibleLEP: false, creditsMensuels: 0, credits: [],
  comptesEtrangers: [], tauxChange: {}, scpiDetail: { partEtrangere: 0, impotEtranger: 0, delaiJouissanceMois: null },
  futur: { actif: false, age: 40, capital: null, salaire: null, epargne: null },
  proprietaire: false, loyerMensuel: 900,
  placements: { livretA: 22950, ldds: 12000, livretBancaire: 5050, assuranceVie: 25000, assuranceVieUC: 0, pea: 30000, cto: 0, orPhysique: 0, plateformeCrypto: 5000, coldWallet: 0, scpi: 0, per: 0 },
  pea: { ouvert: true, dateOuverture: "2023-03", versements: 26000, etablissement: "Banque traditionnelle" },
  assuranceVie: { ouverte: true, dateOuverture: "2019-06", type: "Banque traditionnelle" },
  projetRP: { actif: true, prix: 320000, type: "ancien", imperatif: false, horizonAnnees: 3, aideFamiliale: 0, ageChoisi: null, departement: "", commune: "", typeLogement: "appartement", surface: null, ptz: { ...PTZ_DEFAUT }, loyerEquivalent: null, chargesCoproMensuelles: null },
  salaireDans10Ans: null, rythmeReequilibrage: "", avPartEuros: 100,
  logement: { usage: "rp", origine: "achat", part: 100, valeur: null, creditRestant: 0, tauxCredit: 1.3, assuranceCredit: 0, finCredit: null, departement: "", commune: "", typeLogement: "appartement", surface: null },
  abondement: { acces: "?", actif: false, plan: "pereco", taux: null, plafond: null, interessement: null, placer: true, surInteressement: false },
  independant: { forme: "", ca: 0, resultat: 0, remunerationNette: 0, capital: 0, distribution: 100, vl: false },
  foyer: { actif: false, statut: "marie" },
  conjoint: { prenom: "", age: 31, salaireNetMensuel: 2400, pea: { ouvert: false, versements: 0, etablissement: "" } },
  succession: clone(SUCCESSION_DEFAUT),
};

/** Vrai tant que rien n'a été changé dans le profil d'exemple : ses chiffres ne sont pas ceux de l'utilisateur. */
export function estExempleIntact(p) {
  const pareil = (ref, x) => Array.isArray(ref) ? Array.isArray(x) && JSON.stringify(ref) === JSON.stringify(x)
    : ref && typeof ref === "object" ? Object.entries(ref).every(([k, v]) => pareil(v, x?.[k]))
    : (ref ?? null) === (x ?? null);
  return !!p && pareil(PROFIL_EXEMPLE, p) && !(p.evenements?.length > 0);
}

export const PROFIL_VIDE = {
  age: 30, salaireNetMensuel: 0, epargneMensuelle: 0, depensesMensuelles: 0, proprietaire: false, loyerMensuel: 0,
  pays: "FR", statutPro: "", eligibleLEP: false, creditsMensuels: 0, credits: [],
  comptesEtrangers: [], tauxChange: {}, scpiDetail: { partEtrangere: 0, impotEtranger: 0, delaiJouissanceMois: null },
  futur: { actif: false, age: null, capital: null, salaire: null, epargne: null },
  placements: {}, pea: { ouvert: false, versements: 0, etablissement: "" }, assuranceVie: { ouverte: false, type: "" },
  projetRP: { actif: false, prix: 0, type: "ancien", imperatif: false, horizonAnnees: 0, aideFamiliale: 0, ageChoisi: null, departement: "", commune: "", typeLogement: "appartement", surface: null, ptz: { ...PTZ_DEFAUT }, loyerEquivalent: null, chargesCoproMensuelles: null },
  salaireDans10Ans: null, rythmeReequilibrage: "", avPartEuros: 100,
  logement: { usage: "rp", origine: "achat", part: 100, valeur: null, creditRestant: 0, tauxCredit: null, assuranceCredit: 0, finCredit: null, departement: "", commune: "", typeLogement: "appartement", surface: null },
  abondement: { acces: "?", actif: false, plan: "pereco", taux: null, plafond: null, interessement: null, placer: true, surInteressement: false },
  independant: { forme: "", ca: 0, resultat: 0, remunerationNette: 0, capital: 0, distribution: 100, vl: false },
  foyer: { actif: false, statut: "marie" },
  conjoint: { prenom: "", age: 30, salaireNetMensuel: 0, pea: { ouvert: false, versements: 0, etablissement: "" } },
  succession: clone(SUCCESSION_DEFAUT),
};

// ---------------------------------------------------------------- schéma et validation du profil
// Pur, aucun DOM ni stockage. Le schéma est le double de PROFIL_VIDE : à mettre à jour avec lui.
// test_js.mjs vérifie que chaque champ data-p de index.html y figure, avec les mêmes bornes et options.
export const VERSION_SCHEMA_PROFIL = 2; // = clé localStorage « profil-v2 » et `format: 2` de l'export JSON
// Plafonds « raisonnables » : au-delà, c'est une faute de frappe (pas une règle fiscale)
export const BORNES_PROFIL = Object.freeze({ mensuelMax: 1_000_000, capitalMax: 100_000_000, texteMax: 2000, profondeurMax: 20 });

const NUL = { nul: true }, NUL_ENTIER = { nul: true, entier: true };
const nombre = (min, max, o = {}) => ({ t: "nombre", min, max, nul: !!o.nul, entier: !!o.entier });
const mensuel = (o) => nombre(0, BORNES_PROFIL.mensuelMax, o);
const capital = (o) => nombre(0, BORNES_PROFIL.capitalMax, o);
const pourcent = (o) => nombre(0, 100, o);
const age = (o) => nombre(18, 120, o);
const BOOLEEN = { t: "booleen" }, TEXTE = { t: "texte" };
const MOIS = { t: "mois" }; // « AAAA-MM » ; un mois écrit autrement est converti (lireMois), le reste est retiré
const MOIS_VIDE = { t: "mois", vide: true }; // champ que l'utilisateur peut vider : "" et null gardés tels quels
const FIN = { t: "fin" }; // fin de crédit : année (nombre), « AAAA-MM » ou null
/**
 * Mois écrit à la main → « AAAA-MM », ou null s'il est illisible. Safari sur Mac n'a pas de sélecteur de mois : le champ y est un texte libre.
 * Compris : 2012-03, 03/2012, 15/03/2012, 2012-03-15 (tiret, barre, point ou espace), de 1900 à 2199. @param {unknown} brut @returns {string | null}
 */
export function lireMois(brut) {
  const t = typeof brut === "string" ? brut.trim() : "", s = "\\s*[-/. ]\\s*", jour = "(?:0?[1-9]|[12]\\d|3[01])", mois = "(0?[1-9]|1[0-2])", an = "((?:19|20|21)\\d{2})";
  const a = t.match(new RegExp(`^${an}${s}${mois}(?:${s}${jour})?$`)), b = t.match(new RegExp(`^(?:${jour}${s})?${mois}${s}${an}$`));
  return a ? `${a[1]}-${a[2].padStart(2, "0")}` : b ? `${b[2]}-${b[1].padStart(2, "0")}` : null;
}
export const MESSAGE_MOIS = "Indique un mois et une année, par exemple 03/2012.";
/** Suivi dont les mois mal écrits (« 11/2026 », tapés sous Safari) sont remis en « AAAA-MM » et reclassés ; renvoyé tel quel s'il n'y a rien à corriger. */
export function lireSuivi(suivi) {
  const mal = (x) => typeof x?.date === "string" && lireMois(x.date) !== null && lireMois(x.date) !== x.date;
  const L = Array.isArray(suivi?.releves) ? suivi.releves : [];
  if (!mal(suivi?.reference) && !L.some(mal)) return suivi;
  const corriger = (x) => (mal(x) ? { ...x, date: lireMois(x.date) } : x);
  return { ...suivi, ...(suivi.reference ? { reference: corriger(suivi.reference) } : {}), releves: L.map(corriger).sort((a, b) => String(a?.date).localeCompare(String(b?.date))) };
}
// Liste fermée : un nombre est accepté s'il s'écrit comme l'une des valeurs (tmi 30 ↔ "30", tranche PTZ 2 ↔ "2")
// defaut : valeur de remplacement quand PROFIL_VIDE n'en donne pas (sinon le champ est retiré)
const choix = (valeurs, o = {}) => ({ t: "choix", valeurs, nul: !!o.nul, ...(o.defaut ? { defaut: o.defaut } : {}) });
const objet = (champs) => ({ t: "objet", champs });
const liste = (element) => ({ t: "liste", element });
const carte = (valeur) => ({ t: "carte", valeur }); // clés libres, valeurs du même type (placements, frais…)
// Types d'événements de vie (schéma, menu et libellés des bascules du plan)
export const TYPES_EV = [["entree", "Rentrée d'argent"], ["depense", "Dépense"], ["pause", "Pause d'épargne"]];
const REGIMES_LOCATIFS = ["micro", "reel", "lmnp-micro", "lmnp-reel"];
const TYPES_MEUBLE = ["longueDuree", "tourismeClasse", "tourismeNonClasse"]; // même liste que TYPES_MEUBLE de locatif.js (vérifié par test_immobilier.mjs)
const geler = (o) => { for (const v of Object.values(o)) if (v && typeof v === "object") geler(v); return Object.freeze(o); };

// Champs absents du schéma : conservés tels quels (nettoyés des clés interdites), pour ne perdre aucune donnée.
export const SCHEMA_PROFIL = geler(objet({
  age: age(), ageSaisiLe: MOIS, salaireNetMensuel: mensuel(), epargneMensuelle: mensuel(), depensesMensuelles: mensuel(), creditsMensuels: mensuel(), loyerMensuel: mensuel(),
  salaireDans10Ans: mensuel(NUL), plafondPER: capital(NUL), impotGainsPays: nombre(0, 60, NUL), enfants: nombre(0, 15, NUL_ENTIER), nombreEnfants: nombre(0, 15, NUL_ENTIER), avPartEuros: pourcent(),
  tmi: choix(["", "0", "11", "30", "41", "45"], NUL),
  statutPro: choix(["", "stable", "precaire", "independant", "etudiant", "retraite"]),
  pays: TEXTE, profilRisque: TEXTE, carriere: TEXTE, rythmeReequilibrage: TEXTE,
  eligibleLEP: BOOLEEN, proprietaire: BOOLEEN, refusPER: BOOLEEN, parentIsole: BOOLEEN,
  placements: carte(capital()), lignesBourse: carte(capital()), prixETF: carte(capital()), verses: carte(capital(NUL)), ventesGroupees: carte(MOIS),
  frais: carte(nombre(0, 5, NUL)), tauxChange: carte(nombre(0, 1_000_000)),
  credits: liste(objet({
    id: TEXTE, type: TEXTE, libelle: TEXTE, usage: TEXTE, capitalRestant: capital(), taux: nombre(0, 30, NUL), finCredit: FIN,
    mensualite: mensuel(NUL), assuranceMensuelle: mensuel(), tauxVariable: BOOLEEN, regimeReel: BOOLEEN,
  })),
  evenements: liste(objet({ libelle: TEXTE, type: choix(TYPES_EV.map(([v]) => v), { defaut: "depense" }), age: age(NUL), montant: capital(NUL), annees: nombre(1, 40, NUL) })),
  comptesEtrangers: liste(objet({ id: TEXTE, type: TEXTE, devise: TEXTE, solde: capital(), libelle: TEXTE })),
  scpiDetail: objet({ partEtrangere: pourcent(NUL), impotEtranger: nombre(0, 60, NUL), delaiJouissanceMois: nombre(0, 12, NUL) }),
  futur: objet({ actif: BOOLEEN, age: age(NUL), capital: capital(NUL), salaire: mensuel(NUL), epargne: mensuel(NUL) }),
  pea: objet({ ouvert: BOOLEEN, dateOuverture: MOIS_VIDE, versements: capital(), etablissement: TEXTE }),
  assuranceVie: objet({ ouverte: BOOLEEN, dateOuverture: MOIS_VIDE, type: TEXTE, versementsApres70: capital(NUL) }),
  projetRP: objet({
    actif: BOOLEEN, prix: capital(), type: choix(["ancien", "neuf"]), imperatif: BOOLEEN, horizonAnnees: nombre(0, 30), horizonAnneesSaisiLe: MOIS, aideFamiliale: capital(),
    ageChoisi: age(NUL), departement: TEXTE, commune: TEXTE, typeLogement: TEXTE, surface: nombre(0, 100_000, NUL),
    loyerEquivalent: mensuel(NUL), chargesCoproMensuelles: mensuel(NUL),
    ptz: objet({
      actif: BOOLEEN, zone: choix(["A", "B1", "B2", "C"]), tranche: choix(["1", "2", "3", "4"]),
      typeOperation: choix(["collectifNeuf", "individuelNeuf", "ancienTravaux"]), personnes: nombre(1, 10, NUL_ENTIER), travauxPctCout: pourcent(),
    }),
  }),
  projetLocatif: objet({
    actif: BOOLEEN, age: nombre(18, 80, NUL), prix: capital(NUL), type: choix(["ancien", "neuf"]), travaux: capital(NUL), apport: capital(NUL),
    duree: nombre(5, 30, NUL), loyer: mensuel(NUL), charges: capital(NUL), vacance: nombre(0, 6, NUL), regime: choix(REGIMES_LOCATIFS),
    typeMeuble: choix(TYPES_MEUBLE),
  }),
  logement: objet({
    usage: choix(["rp", "secondaire", "loue", "autre"]), origine: choix(["achat", "heritage", "donation"]), part: nombre(1, 100, NUL),
    valeur: capital(NUL), creditRestant: capital(), tauxCredit: nombre(0, 20, NUL), assuranceCredit: mensuel(NUL), finCredit: FIN,
    mensualite: mensuel(NUL), loyerPercu: mensuel(NUL), chargesAn: capital(NUL), regime: choix(REGIMES_LOCATIFS), typeMeuble: choix(TYPES_MEUBLE), vendrePourAchat: BOOLEEN,
    departement: TEXTE, commune: TEXTE, typeLogement: TEXTE, surface: nombre(0, 100_000, NUL),
  }),
  abondement: objet({
    acces: choix(["?", "non", "pee", "per", "les2"]), actif: BOOLEEN, plan: choix(["pereco", "pee"]), taux: nombre(0, 300, NUL),
    plafond: capital(NUL), interessement: capital(NUL), placer: BOOLEEN, surInteressement: BOOLEEN,
  }),
  independant: objet({
    forme: choix(["", "microBnc", "microBicServices", "microBicVente", "sasu", "eurl"]), ca: capital(), resultat: capital(),
    remunerationNette: capital(), capital: capital(), distribution: pourcent(NUL), vl: BOOLEEN,
  }),
  foyer: objet({ actif: BOOLEEN, statut: choix(["marie", "concubin"]), situation: choix(["seul", "marie", "concubin"]), vue: choix(["moi", "foyer"]) }),
  conjoint: objet({
    prenom: TEXTE, age: age(), ageSaisiLe: MOIS, salaireNetMensuel: mensuel(), epargneMensuelle: mensuel(), depensesMensuelles: mensuel(), partCharges: pourcent(NUL),
    pea: objet({ ouvert: BOOLEEN, dateOuverture: MOIS_VIDE, versements: capital(), etablissement: TEXTE }),
  }),
  retraite: objet({
    revenu: mensuel(NUL), ageDepart: age(NUL), ageDemande: age(NUL), modePension: choix(["auto", "manuel", "zero"]), pension: mensuel(NUL),
    compterLoyers: BOOLEEN, vendreOr: BOOLEEN, priorite: choix(["transmettre", "consommer"]),
    ageDebutCarriere: nombre(14, 40, NUL), trimestresDeja: nombre(0, 200, NUL), trimestresEnfants: nombre(0, 80, NUL), // vues/retraite.js
    agePension: age(NUL), pensionConjoint: mensuel(NUL),
  }),
  succession: objet({
    union: choix(["mariage", "pacs"]), regime: choix(["communaute_legale", "separation", "communaute_universelle"]),
    optionConjoint: choix(["auto", "quart_pp", "usufruit", "quart_pp_usufruit", "quotite_disponible"]), donationDernierVivant: BOOLEEN,
    enfantsNonCommuns: nombre(0, 15, NUL_ENTIER), testament: BOOLEEN, enfantMineurAuFoyer: BOOLEEN, biensPropres: capital(NUL),
    patrimoineConjointPropre: capital(NUL), clauseAV: choix(["conjoint_puis_enfants", "enfants"]), quotiteAssuranceEmprunteur: pourcent(NUL),
    donationAnterieure: objet({ annee: nombre(1990, 2100, NUL_ENTIER), montantParEnfant: capital(NUL) }),
    projetDonation: objet({ valeur: capital(NUL), croissance: nombre(-10, 15, NUL), annees: nombre(0, 60, NUL) }),
  }),
  simulationDepart: objet({
    pays: TEXTE, destination: choix(["ue", "autre"]), valeurTitres: capital(NUL), plusValuesLatentes: capital(NUL),
    moinsValuesLatentes: capital(NUL), participation50: BOOLEEN, anneesResidence10: nombre(0, 10, NUL),
  }),
}));

// Migrations : MIGRATIONS[n](profil) passe un profil du schéma n au schéma n + 1. Aucune pour l'instant (profil-v3 à venir).
const MIGRATIONS = Object.freeze({});
/** Profil migré du schéma `depuis` vers VERSION_SCHEMA_PROFIL (étapes manquantes ignorées ; version inconnue ou future : inchangé). */
export function migrerProfil(brut, depuis = VERSION_SCHEMA_PROFIL) {
  let p = brut;
  if (!Number.isInteger(depuis)) return p;
  for (let v = depuis; v < VERSION_SCHEMA_PROFIL; v++) if (MIGRATIONS[v]) p = MIGRATIONS[v](p);
  return p;
}

const ABSENT = Symbol("absent"); // champ retiré du résultat
const estObjet = (x) => x !== null && typeof x === "object" && !Array.isArray(x);
const texteChemin = (chemin) => chemin.reduce((s, k) => (typeof k === "number" ? `${s}[${k}]` : s ? `${s}.${k}` : k), "");
// Valeur de PROFIL_VIDE au même chemin (undefined dans une liste ou si absente)
function valeurVide(chemin) {
  let v = PROFIL_VIDE;
  for (const k of chemin) { if (typeof k === "number" || !estObjet(v) || !Object.hasOwn(v, k)) return undefined; v = v[k]; }
  return v !== null && typeof v === "object" ? clone(v) : v;
}
// Copie JSON sûre d'une valeur libre : clés interdites retirées, nombres non finis → null, fonctions et symboles retirés.
// corr = null : copie silencieuse (valeurs « avant » / « après » des corrections).
function copieLibre(v, chemin, corr, profondeur = 0) {
  const noter = (avant, apres, raison) => { if (corr) corriger(corr, chemin, avant, apres, raison); };
  if (v === undefined) return ABSENT;
  if (v === null || typeof v === "string" || typeof v === "boolean") return v;
  if (typeof v === "number") { if (Number.isFinite(v)) return v; noter(v, null, "type"); return null; }
  if (typeof v !== "object") { noter(String(v), ABSENT, "type"); return ABSENT; }
  if (profondeur >= BORNES_PROFIL.profondeurMax) { noter("(trop profond)", ABSENT, "structure"); return ABSENT; }
  if (Array.isArray(v)) return v.map((x, i) => copieLibre(x, [...chemin, i], corr, profondeur + 1)).map((x) => (x === ABSENT ? null : x));
  const r = {};
  for (const k of Object.keys(v)) {
    if (CLES_INTERDITES.has(k)) { if (corr) corriger(corr, [...chemin, k], v[k], ABSENT, "cle-interdite"); continue; }
    const x = copieLibre(v[k], [...chemin, k], corr, profondeur + 1);
    if (x !== ABSENT) r[k] = x;
  }
  return r;
}
const copieSure = (v) => { const x = copieLibre(v, [], null); return x === ABSENT ? undefined : x; };
function corriger(corr, chemin, avant, apres, raison) {
  corr.push({ chemin: texteChemin(chemin), avant: copieSure(avant), apres: apres === ABSENT ? undefined : copieSure(apres), raison });
}
const borner = (n, noeud) => Math.min(noeud.max, Math.max(noeud.min, noeud.entier ? Math.round(n) : n));
// Valeur de repli d'un nœud : celle de PROFIL_VIDE si elle est valide, sinon une valeur neutre (ou retrait pour une liste fermée)
function repli(noeud, chemin) {
  const d = valeurVide(chemin);
  switch (noeud.t) {
    case "nombre": return (d === null && noeud.nul) || (typeof d === "number" && Number.isFinite(d) && borner(d, noeud) === d) ? d : noeud.nul ? null : borner(0, noeud);
    case "booleen": return typeof d === "boolean" ? d : false;
    case "texte": return typeof d === "string" ? d : "";
    case "fin": return null;
    case "mois": return ABSENT;
    case "choix": return accepteChoix(noeud, d) ? d : noeud.defaut ?? ABSENT;
    case "liste": return Array.isArray(d) ? d : [];
    default: return estObjet(d) ? d : {};
  }
}
const accepteChoix = (noeud, v) => (v === null && noeud.nul) || ((typeof v === "string" || (typeof v === "number" && Number.isFinite(v))) && noeud.valeurs.includes(String(v)));
const RE_NOMBRE = /^[-+]?(\d+\.?\d*|\.\d+)(e[-+]?\d+)?$/i;

function validerNoeud(noeud, v, chemin, corr, profondeur) {
  if (v === undefined) return ABSENT; // champ absent : complété plus tard par fusion / completerProfil
  const remplacer = (raison) => { const r = repli(noeud, chemin); corriger(corr, chemin, v, r, raison); return r; };
  switch (noeud.t) {
    case "nombre": {
      let n = v;
      if (typeof v === "string") { const s = v.replace(/[\s  ]/g, "").replace(",", "."); n = s === "" ? null : RE_NOMBRE.test(s) ? Number(s) : NaN; }
      if (n === null) {
        if (!noeud.nul) return remplacer("type");
        if (v !== null) corriger(corr, chemin, v, null, "type");
        return null;
      }
      if (typeof n !== "number" || !Number.isFinite(n)) return remplacer("type");
      const b = borner(n, noeud);
      if (b !== n) corriger(corr, chemin, v, b, "borne");
      else if (b !== v) corriger(corr, chemin, v, b, "type");
      return b;
    }
    case "booleen": {
      if (typeof v === "boolean") return v;
      const b = v === "true" || v === 1 || v === "1" ? true : v === "false" || v === 0 || v === "0" ? false : null;
      if (b === null) return remplacer("type");
      corriger(corr, chemin, v, b, "type");
      return b;
    }
    case "texte": {
      if (v === null) return null;
      if (typeof v === "string") {
        if (v.length <= BORNES_PROFIL.texteMax) return v;
        const t = v.slice(0, BORNES_PROFIL.texteMax); corriger(corr, chemin, v, t, "borne"); return t;
      }
      if ((typeof v === "number" && Number.isFinite(v)) || typeof v === "boolean") { const t = String(v); corriger(corr, chemin, v, t, "type"); return t; }
      return remplacer("type");
    }
    case "fin": {
      if (v === null || (Number.isInteger(v) && v >= 1900 && v <= 2200) || (typeof v === "string" && /^\d{4}(-(0[1-9]|1[0-2]))?$/.test(v))) return v;
      const m = lireMois(v);
      if (m === null) return remplacer("type");
      corriger(corr, chemin, v, m, "type");
      return m;
    }
    case "mois": {
      if (noeud.vide && (v === "" || v === null)) return v;
      const m = lireMois(v);
      if (m === null) return remplacer("type");
      if (m !== v) corriger(corr, chemin, v, m, "type");
      return m;
    }
    case "choix":
      return accepteChoix(noeud, v) ? v : remplacer("choix");
    case "liste": {
      if (!Array.isArray(v)) return remplacer("structure");
      const r = [];
      v.forEach((x, i) => {
        if (noeud.element.t === "objet" && !estObjet(x)) { corriger(corr, [...chemin, i], x, ABSENT, "structure"); return; }
        const y = validerNoeud(noeud.element, x, [...chemin, i], corr, profondeur + 1);
        if (y !== ABSENT) r.push(y);
      });
      return r;
    }
    default: { // objet ou carte
      if (!estObjet(v)) return remplacer("structure");
      const r = {};
      for (const k of Object.keys(v)) {
        if (CLES_INTERDITES.has(k)) { corriger(corr, [...chemin, k], v[k], ABSENT, "cle-interdite"); continue; }
        const sous = noeud.t === "carte" ? noeud.valeur : Object.hasOwn(noeud.champs, k) ? noeud.champs[k] : null;
        const x = sous ? validerNoeud(sous, v[k], [...chemin, k], corr, profondeur + 1) : copieLibre(v[k], [...chemin, k], corr, profondeur + 1);
        if (x !== ABSENT) r[k] = x;
      }
      return r;
    }
  }
}

/**
 * Profil sûr à partir de n'importe quelle valeur (localStorage, import, synchro, lien) : ne lève jamais d'exception.
 * Chaque champ connu est forcé à son type et borné ; un sous-objet invalide prend la valeur de PROFIL_VIDE ;
 * __proto__, constructor et prototype sont ignorés partout. Les champs absents ne sont PAS complétés (rôle de fusion).
 * Renvoie { profil, corrections: [{ chemin, avant, apres, raison }] }, raison ∈ type | borne | choix | structure | cle-interdite.
 */
export function validerProfil(brut, { version = VERSION_SCHEMA_PROFIL } = {}) {
  const corrections = [];
  try {
    if (brut === null || brut === undefined) return { profil: clone(PROFIL_VIDE), corrections };
    const migre = migrerProfil(brut, version);
    if (!estObjet(migre)) {
      const profil = clone(PROFIL_VIDE);
      corriger(corrections, [], migre, profil, "structure");
      return { profil, corrections };
    }
    return { profil: validerNoeud(SCHEMA_PROFIL, migre, [], corrections, 0), corrections };
  } catch {
    return { profil: clone(PROFIL_VIDE), corrections: [...corrections, { chemin: "", avant: undefined, apres: undefined, raison: "structure" }] };
  }
}

// ---------------------------------------------------------------- âge qui avance avec le temps
export const moisDe = (date) => `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}`;
/**
 * Âges mis à jour : un an de plus tous les douze mois depuis le mois de saisie (`ageSaisiLe`, « AAAA-MM »). Pur : renvoie une copie.
 * Ancien profil sans ce mois : `ficheMajLe` (dernière modification de la fiche), sinon le mois courant. Mois futur ou illisible : rien ne bouge.
 * Un achat à date fixée (« dans 5 ans ») se rapproche de même.
 * @returns {{ profil: object, changements: { qui: "toi" | "conjoint" | "achat", avant: number, apres: number }[] }}
 */
export function vieillirProfil(source, aujourdhui = new Date(), ficheMajLe = null) {
  const profil = clone(source), changements = [], rang = (m) => 12 * Number(m.slice(0, 4)) + Number(m.slice(5, 7)) - 1;
  const lisible = (m) => typeof m === "string" && /^\d{4}-(0[1-9]|1[0-2])$/.test(m), ici = moisDe(aujourdhui);
  const maj = new Date(ficheMajLe ?? NaN), defaut = !Number.isNaN(maj.getTime()) && maj <= aujourdhui ? moisDe(maj) : ici;
  for (const [qui, x] of [["toi", profil], ["conjoint", profil.conjoint]]) {
    if (!x || !(Number(x.age) > 0)) continue;
    if (x.ageSaisiLe == null || x.ageSaisiLe === "") x.ageSaisiLe = defaut;
    if (!lisible(x.ageSaisiLe)) continue;
    const ans = Math.floor((rang(ici) - rang(x.ageSaisiLe)) / 12);
    if (!(ans > 0)) continue;
    const avant = Number(x.age), apres = Math.min(SCHEMA_PROFIL.champs.age.max, avant + ans);
    x.age = apres; x.ageSaisiLe = `${Number(x.ageSaisiLe.slice(0, 4)) + ans}${x.ageSaisiLe.slice(4)}`;
    if (apres > avant && (qui === "toi" || profil.foyer?.actif)) changements.push({ qui, avant, apres });
  }
  const A = profil.projetRP;
  if (A?.actif && A.imperatif && Number(A.horizonAnnees) > 0) {
    if (A.horizonAnneesSaisiLe == null || A.horizonAnneesSaisiLe === "") A.horizonAnneesSaisiLe = defaut;
    const ans = lisible(A.horizonAnneesSaisiLe) ? Math.floor((rang(ici) - rang(A.horizonAnneesSaisiLe)) / 12) : 0;
    if (ans > 0) {
      const avant = Number(A.horizonAnnees), apres = Math.max(0, avant - ans);
      A.horizonAnnees = apres; A.horizonAnneesSaisiLe = `${Number(A.horizonAnneesSaisiLe.slice(0, 4)) + ans}${A.horizonAnneesSaisiLe.slice(4)}`;
      changements.push({ qui: "achat", avant, apres });
    }
  }
  return { profil, changements };
}

// ---------------------------------------------------------------- corrections lisibles (bandeau du profil)
const RAISONS_CORRECTION = Object.freeze({ type: "valeur illisible", borne: "hors des limites", choix: "option inconnue", structure: "format invalide", "cle-interdite": "clé interdite retirée" });
// Nœud du schéma pour un chemin texte (« credits[0].taux ») ; null hors schéma
function noeudDuChemin(chemin) {
  let n = SCHEMA_PROFIL;
  for (const k of String(chemin).match(/[^.[\]]+/g) ?? []) {
    if (!n) return null;
    if (n.t === "liste") { n = /^\d+$/.test(k) ? n.element : null; continue; }
    n = n.t === "carte" ? n.valeur : n.t === "objet" && Object.hasOwn(n.champs, k) ? n.champs[k] : null;
  }
  return n;
}
const estMontant = (n) => n?.t === "nombre" && n.min === 0 && (n.max === BORNES_PROFIL.mensuelMax || n.max === BORNES_PROFIL.capitalMax);
// Les montants portent « € » : le mode discrétion (discretion.js) les masque comme les autres
function texteValeur(v, montant) {
  if (v === undefined) return "retirée";
  if (v === null) return "vide";
  if (typeof v === "boolean") return v ? "oui" : "non";
  if (typeof v === "number") return montant ? `${v.toLocaleString("fr-FR", { maximumFractionDigits: 2 })} €` : v.toLocaleString("fr-FR", { maximumFractionDigits: 2 });
  if (typeof v === "string") return `« ${v.length > 40 ? `${v.slice(0, 40)}…` : v} »`;
  return Array.isArray(v) ? "liste" : "valeurs par défaut";
}
// Nom d'une rubrique du profil, puis d'un champ de liste : le détail des corrections ne montre jamais un nom technique
const RUBRIQUES = Object.freeze({
  age: "Âge", salaireNetMensuel: "Salaire", epargneMensuelle: "Épargne", depensesMensuelles: "Dépenses", creditsMensuels: "Mensualités de crédits", loyerMensuel: "Loyer payé", salaireDans10Ans: "Salaire dans 10 ans",
  plafondPER: "Plafond PER", impotGainsPays: "Impôt sur les gains", enfants: "Enfants à charge", nombreEnfants: "Enfants en tout", avPartEuros: "Part en fonds en euros", tmi: "Tranche d'imposition", statutPro: "Situation professionnelle",
  pays: "Résidence fiscale", profilRisque: "Profil de risque", carriere: "Carrière", rythmeReequilibrage: "Rythme de rééquilibrage", eligibleLEP: "Droit au LEP", proprietaire: "Propriétaire", refusPER: "PER", parentIsole: "Parent isolé",
  placements: "Placements", lignesBourse: "Lignes de bourse", prixETF: "Prix des ETF", verses: "Totaux versés", ventesGroupees: "Ventes groupées", frais: "Frais", tauxChange: "Taux de change", credits: "Crédit", evenements: "Événement",
  comptesEtrangers: "Compte à l'étranger", scpiDetail: "SCPI", futur: "Situation future", pea: "PEA", assuranceVie: "Assurance-vie", projetRP: "Projet d'achat", projetLocatif: "Projet locatif", logement: "Logement", abondement: "Abondement",
  independant: "Activité indépendante", foyer: "Foyer", conjoint: "Conjoint", retraite: "Retraite", succession: "Succession", simulationDepart: "Départ à l'étranger",
});
const CHAMPS_DE_LISTE = Object.freeze({ taux: "taux", finCredit: "date de fin", mensualite: "mensualité", assuranceMensuelle: "assurance", capitalRestant: "capital restant", libelle: "nom", type: "type", age: "âge", montant: "montant", annees: "durée", devise: "devise", solde: "solde" });
/** « projetRP.prix » → « Projet d'achat, prix du bien ». `libelle` : intitulé du champ à l'écran, s'il est connu. */
function nomChemin(chemin, libelle) {
  const [tete, ...suite] = String(chemin ?? "").match(/[^.[\]]+/g) ?? [];
  const rubrique = RUBRIQUES[tete] ?? "Profil";
  if (!suite.length) return rubrique;
  const rang = /^\d+$/.test(suite[0]) ? ` ${Number(suite[0]) + 1}` : "";
  const champ = String(libelle || CHAMPS_DE_LISTE[suite[suite.length - 1]] || "").replace(/\s*\(.*$/, "").trim();
  const nom = /^\p{Lu}\p{Lu}/u.test(champ) ? champ : champ.charAt(0).toLowerCase() + champ.slice(1);
  return `${rubrique}${rang}${nom ? `, ${nom}` : ""}`;
}
/** Un profil tout neuf. Le profil de risque est écrit ici, pas dans PROFIL_VIDE : celui-ci complète aussi les anciens profils,
 *  dont le calcul ne doit pas changer sans qu'on le dise. */
export const nouveauProfil = () => ({ ...clone(PROFIL_VIDE), profilRisque: "equilibre" });
/** Corrections de validerProfil → [{ chemin, texte }] en français, pour l'affichage (texte brut, à poser en textContent).
 *  `libelleDe(chemin)` : intitulé du champ à l'écran. */
export function decrireCorrections(corrections, libelleDe = (/** @type {string} */ _) => "") {
  return (Array.isArray(corrections) ? corrections : []).map((c) => {
    const m = estMontant(noeudDuChemin(c?.chemin ?? ""));
    const chemin = c?.chemin || "profil";
    return { chemin, texte: `${nomChemin(c?.chemin, libelleDe(chemin))} : ${texteValeur(c?.avant, m)} → ${texteValeur(c?.apres, m)} (${RAISONS_CORRECTION[c?.raison] ?? "corrigé"})` };
  });
}

// ---------------------------------------------------------------- saisie d'un champ numérique (formulaire Profil, Réglages, vues)
// Pur, aucun DOM. Une saisie refusée n'est jamais écrite dans le profil : le moteur ne reçoit que des valeurs valides.
const nf = (n) => n.toLocaleString("fr-FR", { maximumFractionDigits: 4 });
const PLAFONDS_RAISONNABLES = new Set([BORNES_PROFIL.mensuelMax, BORNES_PROFIL.capitalMax]);
/** Bornes du schéma pour un chemin (« age », « credits[0].taux », « placements.pea ») : { min, max, entier, nul } ou null hors nombre. */
export function bornesDuChemin(chemin) {
  const n = noeudDuChemin(chemin);
  return n?.t === "nombre" ? { min: n.min, max: n.max, entier: n.entier, nul: n.nul } : null;
}
/**
 * Vérifie une saisie numérique (chaîne du champ ou nombre ; NaN = saisie illisible signalée par le navigateur).
 * bornes : { min, max, entier } (chacune facultative) ; options : unite (« €/mois », « ans », « % »), vide (valeur d'un champ vide, 0 par défaut).
 * Renvoie { ok, valeur, message, differe } ; differe = minimum non atteint par un nombre positif, ou saisie inachevée
 * (« - », « 1e »), à ne signaler qu'en quittant le champ (« 4 » quand on tape « 45 »). Le pas (step) n'est jamais une erreur : 3 250 € est valide.
 */
export function verifierNombre(brut, bornes = {}, { unite = "", vide = 0 } = {}) {
  const { min = -Infinity, max = Infinity, entier = false } = bornes ?? {};
  const u = unite ? ` ${unite}` : "";
  const refus = (message, differe = false) => ({ ok: false, valeur: undefined, message, differe });
  let n = brut;
  if (typeof brut === "string") {
    const t = brut.replace(/[\s  ]/g, "").replace(",", ".");
    if (t === "") return { ok: true, valeur: vide, message: "", differe: false };
    n = /^[-+]?(\d+\.?\d*|\.\d+)(e[-+]?\d+)?$/i.test(t) ? Number(t) : NaN;
  } else if (brut === null || brut === undefined) return { ok: true, valeur: vide, message: "", differe: false };
  if (typeof n !== "number" || !Number.isFinite(n)) {
    // Saisie en cours (« - », « 1e ») ou illisible côté navigateur (NaN : badInput, souvent « - » seul) : signalée en quittant le champ
    const enCours = Number.isNaN(brut) || (typeof brut === "string" && /^[-+]?\d*[.,]?\d*(e[-+]?)?$/i.test(brut.trim()));
    return refus("Ce n'est pas un nombre : tape seulement des chiffres (virgule acceptée).", enCours);
  }
  const plafond = PLAFONDS_RAISONNABLES.has(max);
  const intervalle = Number.isFinite(min) && Number.isFinite(max) && !plafond;
  if (n < min) {
    if (min === 0) return refus(/€/.test(unite) ? "Un montant ne peut pas être négatif : indique 0 € ou plus." : `Une valeur négative n'a pas de sens ici : indique 0${u} ou plus.`);
    return refus(intervalle ? `Indique une valeur entre ${nf(min)} et ${nf(max)}${u}.` : `Indique au moins ${nf(min)}${u}.`, n >= 0);
  }
  if (n > max) {
    if (plafond) return refus(`Au-delà de ${nf(max)}${u}, c'est sans doute une faute de frappe : vérifie qu'il n'y a pas un zéro de trop.`);
    return refus(Number.isFinite(min) ? `Indique une valeur entre ${nf(min)} et ${nf(max)}${u}.` : `Indique au plus ${nf(max)}${u}.`);
  }
  if (entier && !Number.isInteger(n)) return refus("Indique un nombre entier, sans virgule.");
  return { ok: true, valeur: n, message: "", differe: false };
}
/** verifierNombre avec les bornes du schéma du profil ; vide par défaut : null si le champ est facultatif, sinon 0. Hors schéma : bornes libres. */
export function verifierChamp(chemin, brut, { unite = "", vide } = {}) {
  const b = bornesDuChemin(chemin);
  return verifierNombre(brut, b ?? {}, { unite, vide: vide !== undefined ? vide : b?.nul ? null : 0 });
}

// Règles croisées du profil : avertissements (la saisie est enregistrée), un message tutoyé par champ concerné.
// Sans montant personnel dans le texte : rien à masquer en mode discrétion.
/** Incohérences entre champs valides un à un → [{ chemin, message }] (chemin = data-p du champ qui porte le message). Ne lève jamais. */
export function incoherencesProfil(p) {
  const r = [];
  try {
    if (!estObjet(p)) return r;
    const num = (x) => (typeof x === "number" && Number.isFinite(x) ? x : Number(x) || 0);
    const ajouter = (chemin, message) => r.push({ chemin, message });
    const foyer = estObjet(p.foyer) && p.foyer.actif ? (p.foyer.statut === "concubin" ? "concubin" : "marie") : "seul";
    const c = estObjet(p.conjoint) ? p.conjoint : {};
    const sal = num(p.salaireNetMensuel), ep = num(p.epargneMensuelle), dep = num(p.depensesMensuelles);
    const revenus = foyer === "marie" ? sal + num(c.salaireNetMensuel) : sal;
    // Budget : salaire = épargne + dépenses (equilibrerBudget) ; une épargne ou des dépenses au-delà des revenus ne s'équilibrent pas
    if (ep > revenus + 0.5) ajouter("epargneMensuelle", foyer === "marie"
      ? "L'épargne du couple dépasse vos deux salaires réunis : baisse l'épargne ou vérifie les salaires."
      : "Ton épargne dépasse ton salaire : baisse l'épargne ou corrige le salaire.");
    // Un retraité puise normalement dans son capital : le calcul le prévoit
    if (dep > revenus + 0.5 && p.statutPro !== "retraite") ajouter("depensesMensuelles", foyer === "marie"
      ? "Les dépenses du couple dépassent vos deux salaires réunis : le plan suppose que vous ne puisez pas dans l'épargne chaque mois. Vérifie les montants."
      : "Tes dépenses dépassent ton salaire : le plan suppose que tu ne puises pas dans ton épargne chaque mois. Vérifie les deux montants.");
    if (foyer === "concubin") {
      const sc = num(c.salaireNetMensuel);
      if (num(c.epargneMensuelle) > sc + 0.5) ajouter("conjoint.epargneMensuelle", "Son épargne dépasse son salaire : baisse son épargne ou corrige son salaire.");
      if (num(c.depensesMensuelles) > sc + 0.5) ajouter("conjoint.depensesMensuelles", "Ses dépenses dépassent son salaire : vérifie les deux montants.");
    } else {
      // Les dépenses comprennent le loyer et les crédits (en concubinage, on ne sait pas si le loyer saisi est le total ou ta part)
      const L = estObjet(p.logement) ? p.logement : {};
      const chezSoi = !!p.proprietaire && (L.usage ?? "rp") === "rp";
      const charges = num(p.creditsMensuels) + (p.proprietaire && num(L.creditRestant) > 0 ? num(L.mensualite) : 0) + (chezSoi ? 0 : num(p.loyerMensuel));
      // Pas en cascade : une épargne au-delà des revenus ramène les dépenses calculées à 0 (equilibrerBudget), seule la cause est signalée
      if (charges > dep + 0.5 && dep <= revenus + 0.5 && ep <= revenus + 0.5) ajouter("depensesMensuelles", "Ton loyer et tes mensualités de crédit dépassent tes dépenses, qui les comprennent pourtant : augmente les dépenses ou corrige ces montants.");
    }
    // Crédit du logement sans fin connue ni déductible : la durée supposée est annoncée
    if (p.proprietaire) {
      const source = dureeCredit(estObjet(p.logement) ? p.logement : {}).source;
      if (source === "inconnue") ajouter("logement.finCredit", `Indique l'année de fin ou la mensualité : sans elles, le calcul suppose un crédit remboursé en ${DUREE_CREDIT_SUPPOSEE} ans.`);
      if (source === "insuffisante") ajouter("logement.finCredit", `Avec cette mensualité et ce taux, le crédit ne se rembourse pas : vérifie-les ou indique l'année de fin. En attendant, le calcul suppose ${DUREE_CREDIT_SUPPOSEE} ans.`);
    }
    if (p.nombreEnfants != null && p.nombreEnfants !== "" && num(p.nombreEnfants) < num(p.enfants)) ajouter("nombreEnfants", "C'est moins que tes enfants à charge : normal si certains sont ceux de ton conjoint, sinon corrige l'un des deux.");
    // Âges
    const age = num(p.age), R = estObjet(p.retraite) ? p.retraite : {}, F = estObjet(p.futur) ? p.futur : {}, PL = estObjet(p.projetLocatif) ? p.projetLocatif : {};
    if (R.ageDepart != null && R.ageDepart !== "" && num(R.ageDepart) < age && p.statutPro !== "retraite") ajouter("retraite.ageDepart", `Cet âge est déjà passé : indique un âge d'arrêt d'au moins ${age} ans.`);
    if (F.actif && F.age != null && F.age !== "" && num(F.age) <= age) ajouter("futur.age", `La situation future doit être plus tard qu'aujourd'hui : indique un âge au-delà de ${age} ans.`);
    if (PL.actif && PL.age != null && PL.age !== "" && num(PL.age) < age) ajouter("projetLocatif.age", `Cet âge est déjà passé : indique au moins ${age} ans pour l'achat.`);
  } catch { /* profil inattendu : aucune incohérence signalée plutôt qu'une exception */ }
  return r;
}

// Budget : salaire = épargne + dépenses. Un montant saisi n'est jamais remplacé ; le salaire ne se calcule que s'il n'a jamais été renseigné.
const BUDGET_CALCULABLES = ["depensesMensuelles", "epargneMensuelle"];
/** Montants à tenir pour saisis au chargement d'un profil : aucun s'il est équilibré, sinon ceux qui sont renseignés. */
export function saisisInitiaux({ conjoint = 0, ...b }) {
  const n = (k) => Number(b[k]) || 0, revenus = n("salaireNetMensuel") + (Number(conjoint) || 0);
  if (Math.abs(revenus - n("epargneMensuelle") - n("depensesMensuelles")) <= 0.5) return [];
  return ["salaireNetMensuel", "epargneMensuelle", "depensesMensuelles"].filter((k) => n(k) > 0);
}
/**
 * `saisis` : champs saisis par la personne ; `auto` : champ calculé la fois précédente.
 * Retourne { auto, valeur, ecart } : champ à calculer et sa valeur (null si aucun), et ce qui reste non réparti par mois (négatif si
 * épargne + dépenses dépassent les revenus). ecart = 0 si l'épargne ou les dépenses dépassent à elles seules les revenus :
 * incoherencesProfil le signale déjà sous le champ.
 */
export function equilibrerBudget({ conjoint = 0, ...b }, saisis = [], auto = null) {
  const n = (k) => Number(b[k]) || 0, autres = Number(conjoint) || 0;
  const ep = n("epargneMensuelle"), dep = n("depensesMensuelles"), revenus = n("salaireNetMensuel") + autres;
  if (!saisis.includes("salaireNetMensuel") && (auto === "salaireNetMensuel" || revenus === 0)) {
    if (auto !== "salaireNetMensuel" && !(ep > 0 && dep > 0)) return { auto: null, valeur: null, ecart: 0 };
    return { auto: "salaireNetMensuel", valeur: Math.max(0, Math.round(ep + dep - autres)), ecart: 0 };
  }
  const cible = BUDGET_CALCULABLES.find((k) => !saisis.includes(k));
  if (cible) return { auto: cible, valeur: Math.max(0, Math.round(revenus - (cible === "depensesMensuelles" ? ep : dep))), ecart: 0 };
  const ecart = Math.round(revenus - ep - dep);
  return { auto: null, valeur: null, ecart: ep > revenus + 0.5 || dep > revenus + 0.5 ? 0 : ecart };
}

// Message d'erreur en ligne d'un champ (DOM) : aria-invalid, <span class="erreur-champ"> (bloc, valide aussi dans un <label>) relié par aria-describedby.
// message vide ou null : état d'erreur retiré. Texte posé en textContent.
let numeroErreur = 0;
export function marquerChamp(el, message) {
  if (!el) return;
  let id = el.dataset.erreurId, m = id ? document.getElementById(id) : null;
  if (!message) {
    if (el.getAttribute("aria-invalid") === "true") el.removeAttribute("aria-invalid");
    if (m) { m.hidden = true; m.textContent = ""; }
    return;
  }
  if (!m) {
    id = el.dataset.erreurId = `erreur-${el.id || `champ-${++numeroErreur}`}`;
    m = document.createElement("span");
    m.id = id; m.className = "erreur-champ"; m.setAttribute("aria-live", "polite");
    (el.closest(".saisie") ?? el).after(m);
    const d = (el.getAttribute("aria-describedby") ?? "").split(/\s+/).filter(Boolean);
    if (!d.includes(id)) el.setAttribute("aria-describedby", [...d, id].join(" "));
  }
  el.setAttribute("aria-invalid", "true");
  m.hidden = false;
  const texte = coller(message); // comme collerPonctuation, pour ne pas annoncer deux fois le même message
  if (m.textContent !== texte) m.textContent = texte;
}

// Profils des proches : état partagé par app.js et les vues (Suivi, calendrier)
export const proches = {
  liste: [], situations: [], // situations : fiches d'anciennes versions, toujours lues
  courant: memo.get("profil-courant") ?? { col: "exemple", id: "exemple" },
  reference: null, statut: "", zone: null, minuteur: null, enCours: false,
};
export function cle(c) { return `${c.col}:${c.id}`; }
export function docCourant() { return (proches.courant.col === "profils" ? proches.liste : proches.courant.col === "situations" ? proches.situations : []).find((d) => d.id === proches.courant.id); }

/** Icône du jeu défini dans index.html (<symbol id="i-…">), décorative : le bouton garde son texte ou son aria-label. */
export const icone = (nom) => `<svg class="icone" aria-hidden="true"><use href="#i-${nom}"/></svg>`;
/** Change l'icône d'un bouton existant. */
export const changerIcone = (el, nom) => el.querySelector(".icone use")?.setAttribute("href", `#i-${nom}`);

// Géométrie commune des graphiques SVG (trajectoire, Suivi)
/**
 * Géométrie des graphiques pour une largeur de page : 1 unité du SVG = 1 pixel, donc un texte de 12 px mesure 12 px
 * sur téléphone comme sur ordinateur. Largeur inconnue (tests, hors navigateur) : 680.
 * g, d, h, b : marges gauche, droite, haute et basse ; pasAge : années entre deux âges affichés ; etroit : téléphone.
 */
export function geometrieGraphe(largeurPage) {
  const marges = largeurPage > 1180 ? 34 : largeurPage > 640 ? 66 : 82; // bords de la page et du panneau
  const W = largeurPage > 0 ? Math.max(238, Math.min(1180, largeurPage) - marges) : 680;
  const etroit = W < 480;
  return { W, H: etroit ? 220 : W < 800 ? 270 : 320, g: etroit ? 50 : 62, d: 20, h: 18, b: 30, pasAge: etroit ? 10 : 5, etroit };
}
/** Géométrie courante, lue par tous les graphiques au moment du tracé ; majGeometrie() la recale sur la page. */
export const GEOM = geometrieGraphe(0);
/** Recale GEOM sur la largeur de la page. Vrai si elle a changé : les graphiques affichés sont à redessiner. */
export function majGeometrie() {
  const avant = GEOM.W;
  Object.assign(GEOM, geometrieGraphe(document.documentElement.clientWidth));
  return GEOM.W !== avant;
}
/** Montant d'une graduation : « 1,5 k€ », « 400 k€ », « 1,2 M€ ». */
export const graduation = (v) => {
  const [n, unite] = Math.abs(v) >= 1e6 ? [v / 1e6, "M€"] : [v / 1000, "k€"];
  return `${n.toLocaleString("fr-FR", { maximumFractionDigits: Math.abs(n) < 10 ? 1 : 0 })} ${unite}`;
};
/** Âge à écrire sous le point i, ou "" : un repère tous les `pas` ans ; sur téléphone (10 ans), l'unité n'est écrite qu'au dernier. */
export function repereAge(ages, i, pas = GEOM.pasAge) {
  const a = ages[i];
  if (a % pas !== 0) return "";
  return pas <= 5 || a + pas > ages[ages.length - 1] ? `${a} ans` : `${a}`;
}

// Couleurs : ordre catégoriel validé (adjacent), bourse → SCPI
export const ORDRE = ["bourse", "bitcoin", "prudent", "or", "projet", "securite", "scpi"];
export const COULEUR = { bourse: "--s1", bitcoin: "--s2", prudent: "--s3", or: "--s4", projet: "--s5", securite: "--s6", scpi: "--s7" };
/** Méthode de calcul, repliée sous le résultat : rien n'est retiré, mais la réponse se lit d'abord. */
export const methode = (html, titre = "Comment c'est calculé") => `<details class="pourquoi methode"><summary>${titre}</summary><p>${html}</p></details>`;
export const COULEUR_FAMILLE = { abri: "--s6", prudent: "--s4", dynamique: "--s1" }; // les trois familles (grouperAllocation)

// Cède la main au navigateur entre deux calculs longs
export const pause = () => new Promise((r) => setTimeout(r, 0));

// Sections repliables : un titre, son chiffre clé, le détail au clic. L'état ouvert survit aux nouveaux rendus.
const plisOuverts = new Set();
const insecable = (t) => t.replace(/ (k€|M€|€|%|ans)/g, "\u00a0$1");
export const ouvrirPli = (id, titre, cle = "", h = "h3") => `<details class="pli" data-pli="${id}"${plisOuverts.has(id) ? " open" : ""}><summary><${h}>${titre}</${h}><span class="pli-cle" id="cle-${id}">${insecable(cle)}</span></summary>`;
export const poserCle = (id, texte) => { const e = document.getElementById(`cle-${id}`); if (e) e.textContent = insecable(texte); };
/** Un tableau à faire glisser se parcourt aussi au clavier : il reçoit le focus et un nom. */
export function tableauxAuClavier(racine) {
  for (const t of racine.querySelectorAll(".table-wrap")) {
    const glisse = t.scrollWidth > t.clientWidth;
    if (glisse) { t.tabIndex = 0; t.setAttribute("role", "group"); t.setAttribute("aria-label", "Tableau à faire glisser"); }
    else if (t.hasAttribute("tabindex")) for (const a of ["tabindex", "role", "aria-label"]) t.removeAttribute(a);
  }
}
/** Garde à jour les tableaux de la page : après un rendu, un changement de largeur ou l'ouverture d'une section. */
export function surveillerTableaux(racine) {
  let prevu = 0;
  const revoir = () => { prevu ||= requestAnimationFrame(() => { prevu = 0; tableauxAuClavier(racine); }); };
  new MutationObserver(revoir).observe(racine, { childList: true, subtree: true, attributes: true, attributeFilter: ["hidden"] });
  racine.addEventListener("toggle", revoir, true);
  window.addEventListener("resize", revoir);
  revoir();
}
// Le texte d'une <option> peut servir de valeur, celui d'un <textarea> est une saisie : on n'y touche pas
const SANS_COLLER = "script, style, option, textarea, [contenteditable]";
/** Ponctuation jamais seule en début de ligne, dans tout ce qui s'affiche sous cet élément, maintenant et à chaque rendu. @param {HTMLElement} racine */
export function collerPonctuation(racine) {
  const noeud = (n) => {
    const v = n.nodeValue, c = coller(v);
    if (c !== v && !n.parentElement?.closest(SANS_COLLER)) n.nodeValue = c;
  };
  const dans = (n) => {
    if (n.nodeType === Node.TEXT_NODE) return noeud(n);
    if (n.nodeType !== Node.ELEMENT_NODE) return;
    const w = document.createTreeWalker(n, NodeFilter.SHOW_TEXT);
    while (w.nextNode()) noeud(w.currentNode);
  };
  dans(racine);
  new MutationObserver((ms) => { for (const m of ms) m.type === "characterData" ? noeud(m.target) : m.addedNodes.forEach(dans); })
    .observe(racine, { childList: true, subtree: true, characterData: true });
}
/** Amène un élément à l'écran, en ouvrant les sections repliées qui le contiennent. */
export function montrer(el) {
  for (let d = el?.closest("details"); d; d = d.parentElement?.closest("details")) d.open = true;
  el?.scrollIntoView({ block: "center" });
}
/**
 * Page redessinée pendant qu'on y navigue au clavier ou au lecteur d'écran : si l'élément actif a disparu, le focus revient
 * au même élément (par son id), sinon au titre du bloc le plus proche encore affiché. Sans cela, il repart en haut de la page.
 * @param {HTMLElement} racine
 */
export function garderFocus(racine) {
  let dernier = null;
  racine.addEventListener("focusin", (e) => {
    const el = /** @type {HTMLElement} */ (e.target), parents = [];
    for (let p = el.parentElement; p && p !== racine; p = p.parentElement) parents.push(p);
    dernier = { el, id: el.id, pli: /** @type {HTMLElement | null} */ (el.closest("details.pli"))?.dataset.pli, parents };
  });
  const essayer = (el) => { if (!el || !estAffiche(el)) return false; el.focus({ preventScroll: true }); return document.activeElement === el; };
  new MutationObserver(() => {
    if (!dernier || dernier.el.isConnected || document.activeElement !== document.body) return;
    const { id, pli, parents } = dernier; dernier = null;
    if (id && essayer(document.getElementById(id))) return;
    if (pli && essayer(racine.querySelector(`details[data-pli="${CSS.escape(pli)}"] > summary`))) return;
    for (const p of parents) {
      if (!p.isConnected) continue;
      const cible = [...p.querySelectorAll("summary, h2, h3, button, a[href], input, select")].find((x) => estAffiche(x) && !x.closest("summary :is(h2, h3)"));
      if (!cible) continue;
      if (/^H[23]$/.test(cible.tagName)) /** @type {HTMLElement} */ (cible).tabIndex = -1;
      if (essayer(cible)) return;
    }
  }).observe(racine, { childList: true, subtree: true });
}
export function suivrePlis(racine) {
  racine.addEventListener("toggle", (e) => {
    const id = e.target.dataset?.pli; if (!id) return;
    plisOuverts[e.target.open ? "add" : "delete"](id);
  }, true);
}

// Confirmation brève, au-dessus de la barre du bas : une action vient de réussir. Dite aux lecteurs d'écran (role="status"), elle
// s'efface seule ; le message détaillé, s'il existe, reste à sa place dans la page. Aucun montant ici.
let finConfirmation;
export function confirmer(texte) {
  const z = $("#confirmation"); if (!z) return;
  z.textContent = texte; clearTimeout(finConfirmation);
  finConfirmation = setTimeout(() => { z.textContent = ""; }, 5000);
}
