// Synchronisation multi-appareils (chiffrée de bout en bout, voir sync.js) : bloc « Synchronisation » du Profil et envois automatiques.
// Aucun effet de bord au niveau du module : réglage lu, crochet d'écriture et écouteurs posés par monterSynchro(), appelée une fois par app.js.
import { genererCode, extraireCode, formaterCode, creerLien, estCleSynchronisable, CLE_PLAN, synchroniser, effacerDistant, oublierCles, deriverCle, identifiant } from "../sync.js";
import { $, memo, crochets, proches, echapper, icone, confirmer, montrer, poserCle } from "./commun.js";
import { chargerLocal, profilModifie, sauverProfilCourant } from "./proches.js";
import { rendreVue, rechargerPlan } from "../app.js";
// ---------------------------------------------------------------- synchronisation multi-appareils (chiffrée de bout en bout, voir sync.js)
// Le navigateur chiffre profils, relevés de suivi, scénarios et plan personnalisé avant l'envoi (AES-GCM) : le serveur ne stocke qu'un blob illisible.
// Réglage de cet appareil (jamais synchronisé) : « sync-config » = { code, avecPin, rev, modifieLe, derniere, connus, avis }
// (connus : version de chaque fiche à la dernière synchro ; avis : conflit à lire, gardé jusqu'à « J'ai compris »). Le PIN n'y est
// jamais écrit : la clé AES du groupe (dérivée du code, du PIN et du sel, non exportable) est gardée dans IndexedDB, utilisable
// par la page mais jamais lisible en clair, même par un script injecté. Sans IndexedDB (navigation privée…), elle reste en
// mémoire et le PIN est redemandé à chaque ouverture. Ancien format { code, pin } : PIN gardé jusqu'à la prochaine synchro réussie.
const SYNC = { cfg: null, minuteur: null, enCours: false, message: "", lienEntrant: null, cle: null, cleLue: null, pinSession: null, cleVolatile: false };
function syncActive() { return !!SYNC.cfg?.code; }
function enregistrerCfgSync(c) { SYNC.cfg = c; memo.set("sync-config", c); }
const pinAttendu = () => syncActive() && SYNC.cfg.avecPin && !SYNC.cle && typeof SYNC.pinSession !== "string";
function oublierCleSync() { SYNC.cle = null; SYNC.cleLue = null; SYNC.pinSession = null; SYNC.cleVolatile = false; oublierCles(); return effacerCleSync(); }

// ---------------------------------------------------------------- clé du groupe (IndexedDB, une seule entrée)
const BASE_CLES = "plan-patrimoine-sync", MAGASIN_CLES = "cles", ENTREE_CLE = "groupe";
function ouvrirBaseCles() {
  return new Promise((ok, ko) => {
    if (typeof indexedDB === "undefined") { ko(new Error("indexeddb_absent")); return; }
    const r = indexedDB.open(BASE_CLES, 1);
    r.onupgradeneeded = () => r.result.createObjectStore(MAGASIN_CLES);
    r.onsuccess = () => ok(r.result);
    r.onerror = () => ko(r.error);
  });
}
async function operationCles(mode, action) {
  const db = await ouvrirBaseCles();
  try {
    return await new Promise((ok, ko) => {
      const t = db.transaction(MAGASIN_CLES, mode);
      const req = action(t.objectStore(MAGASIN_CLES));
      t.oncomplete = () => ok(req.result);
      t.onerror = t.onabort = () => ko(t.error);
    });
  } finally { db.close(); }
}
/** Clé gardée pour ce code ({ sel, iter, key }) ou null ; l'entrée porte l'identifiant serveur, jamais le code ni le PIN. */
async function lireCleSync(code) {
  try {
    const e = await operationCles("readonly", (m) => m.get(ENTREE_CLE));
    return e?.key && e.id === await identifiant(code) ? { sel: e.sel, iter: e.iter, key: e.key } : null;
  } catch { return null; }
}
async function garderCleSync(code, cle) {
  try { const id = await identifiant(code); await operationCles("readwrite", (m) => m.put({ id, sel: cle.sel, iter: cle.iter, key: cle.key }, ENTREE_CLE)); return true; }
  catch { return false; }
}
function effacerCleSync() { return operationCles("readwrite", (m) => m.delete(ENTREE_CLE)).catch(() => { /* rien à effacer */ }); }
function messageSync(t) { SYNC.message = t; const z = $("#msg-synchro"); if (z) z.textContent = t; }
function heureFR(iso) { return new Date(iso).toLocaleTimeString("fr-FR", { hour: "2-digit", minute: "2-digit" }); }
// « à 14:32 » aujourd'hui, sinon « le 3 mai à 14:32 »
function quandFR(iso) { const d = new Date(iso); return `${d.toDateString() === new Date().toDateString() ? "" : `le ${d.toLocaleDateString("fr-FR", { day: "numeric", month: "long" })} `}à ${heureFR(iso)}`; }
const ERREURS_SYNC = {
  reseau: "Serveur injoignable : la synchronisation reprendra automatiquement.",
  code_ou_pin_incorrect: "Code ou PIN incorrect pour ces données (ou données altérées).",
  sync_indisponible: "La synchronisation n'est pas activée sur ce serveur : son stockage n'est pas configuré.",
  sync_absente: "La synchronisation n'est pas disponible sur ce site : elle demande une installation avec serveur (voir la fiche « À propos »). Pour passer d'un appareil à l'autre, exporte tes données ici et importe-les là-bas.",
  taille_excessive: "Tes données dépassent la taille maximale de synchronisation (256 Ko chiffrés).",
  trop_de_requetes: "Trop de requêtes : réessaie dans une minute.",
  conflit: "Un autre appareil écrit en même temps : réessaie dans un instant.",
  origine_refusee: "Origine refusée par le serveur.",
  introuvable: "Aucune donnée n'existe encore pour ce code : vérifie le lien, ou enregistre d'abord ton plan sur l'appareil d'origine.",
  pin_requis: "Saisis ton PIN pour reprendre la synchronisation sur cet appareil.",
  quota_ecritures: "Limite d'envois du jour atteinte pour ce groupe : la synchronisation reprendra demain.",
  creations_excessives: "Trop de groupes de synchronisation créés aujourd'hui depuis ce réseau : réessaie demain.",
};

const messageErreurSync = (e) => ERREURS_SYNC[e.code] ?? `Synchronisation impossible pour l'instant${e.statut ? ` (le serveur a répondu par une erreur ${e.statut})` : ""} : réessaie plus tard.`;

function planifierSync(delai = 4000) {
  if (!syncActive()) return;
  clearTimeout(SYNC.minuteur);
  SYNC.minuteur = setTimeout(() => lancerSync(false), delai);
}
// Toute écriture locale de données synchronisables date la modification (départage les scénarios) et programme un envoi
async function lancerSync(manuel, options = {}) {
  if (!syncActive()) return false;
  if (SYNC.enCours) { if (manuel) SYNC.relance = true; return false; } // demandée pendant une autre : elle part juste après
  SYNC.derniereErreur = null;
  if (navigator.onLine === false) { if (manuel) messageSync("Hors ligne : la synchronisation reprendra avec la connexion."); return false; }
  SYNC.enCours = true;
  let ok = false;
  try {
    const { code, modifieLe, avecPin } = SYNC.cfg;
    if (avecPin && !SYNC.cle && SYNC.cleLue !== code) { SYNC.cleLue = code; SYNC.cle = await lireCleSync(code); }
    if (pinAttendu()) { SYNC.derniereErreur = "pin_requis"; messageSync(ERREURS_SYNC.pin_requis); return false; } // aucun appel réseau sans clé
    messageSync("Synchronisation…");
    if (profilModifie()) await sauverProfilCourant(); // saisie pas encore enregistrée : comparée à l'autre version au lieu de l'écraser ensuite
    const r = await synchroniser({ code, pin: avecPin ? SYNC.pinSession : "", modifieLe, cle: avecPin ? SYNC.cle : null, connus: SYNC.cfg.connus, depuis: SYNC.cfg.derniere ?? "" }, localStorage, options);
    if (!syncActive()) return false; // arrêtée entre-temps, ici ou dans un autre onglet
    // Clé obtenue ou renouvelée (ou, groupe encore vide, tirée ici avec un sel neuf) : gardée, le PIN est oublié
    const nouvelleCle = r.cle ?? (SYNC.cle ? null : typeof SYNC.pinSession === "string" ? await deriverCle(code, SYNC.pinSession) : null);
    if (avecPin && nouvelleCle && nouvelleCle !== SYNC.cle) {
      SYNC.cle = nouvelleCle;
      SYNC.cleVolatile = !(await garderCleSync(code, nouvelleCle));
    }
    if (SYNC.cle) SYNC.pinSession = null;
    const { pin: _ancien, ...cfg } = SYNC.cfg; // ancien format : le PIN en clair disparaît à la première synchro réussie
    enregistrerCfgSync({ ...cfg, rev: r.rev, modifieLe: r.majLe || cfg.modifieLe, derniere: new Date().toISOString(), connus: r.connus, ...(r.conflits.length ? { avis: [...(SYNC.cfg.avis ?? []), ...r.conflits.map((c) => c.copie)] } : {}) });
    if (r.cles.includes(CLE_PLAN)) { rechargerPlan(); confirmer("Plan mis à jour depuis un autre appareil"); }
    if (r.conflits.length) confirmer("Ce profil a été modifié sur deux appareils. Les deux versions sont gardées.");
    if (r.changeLocal) chargerLocal(); // fiches mises à jour depuis un autre appareil
    messageSync(r.rev === 0
      ? "Synchronisation active. Aucune donnée enregistrée pour l'instant : crée un profil (« Nouveau profil ») pour qu'il soit envoyé."
      : `✓ Synchronisé à ${heureFR(SYNC.cfg.derniere)}${r.changeLocal ? " — données mises à jour depuis un autre appareil" : ""}.`);
    ok = true;
  } catch (e) {
    if (e.code === "pin_requis") { SYNC.cle = null; effacerCleSync(); } // groupe recréé ailleurs avec un autre sel
    if (e.code === "code_ou_pin_incorrect" && SYNC.cfg?.avecPin) { SYNC.pinSession = null; SYNC.cle = null; } // PIN à retaper
    if (!ERREURS_SYNC[e.code]) console.warn("Synchronisation", e);
    messageSync(messageErreurSync(e));
    SYNC.derniereErreur = e.code ?? "inconnue";
  } finally { SYNC.enCours = false; rendreSynchro(); if (SYNC.relance) { SYNC.relance = false; lancerSync(true); } }
  return ok;
}

function rendreSynchro() {
  const zone = $("#synchro-corps");
  if (!zone) return;
  const c = SYNC.cfg;
  poserCle("p-synchro", !syncActive() ? (SYNC.lienEntrant ? "Lien à confirmer" : "Désactivée") : c.avis?.length || pinAttendu() ? "⚠︎ À voir" : "Activée");
  if (!syncActive()) {
    zone.innerHTML = `
      <div class="ligne-actions"><input class="texte" id="sync-pin" type="password" autocomplete="new-password" maxlength="64" placeholder="PIN (facultatif, à retaper sur chaque appareil)" aria-label="PIN facultatif"><button type="button" class="principal" id="btn-sync-activer">${icone("synchro")} Activer sur cet appareil</button></div>
      <p class="note" style="margin:12px 0 6px">Déjà activé sur un autre appareil ? Colle son lien (ou son code). Les profils d'ici rejoignent ceux du groupe.</p>
      <div class="ligne-actions"><input class="texte" id="sync-lien" type="text" autocomplete="off" spellcheck="false" placeholder="Lien ou code de synchronisation" aria-label="Lien ou code de synchronisation" value="${echapper(SYNC.lienEntrant ? formaterCode(SYNC.lienEntrant) : "")}"><input class="texte" id="sync-pin2" type="password" autocomplete="off" maxlength="64" placeholder="PIN (si défini)" aria-label="PIN" style="max-width:150px"><button type="button" id="btn-sync-rejoindre">Rejoindre</button></div>`;
    return;
  }
  const lien = creerLien(c.code, location.href);
  const verrou = pinAttendu() ? `
    <div class="ligne-actions"><input class="texte" id="sync-pin3" type="password" autocomplete="off" maxlength="64" placeholder="PIN" aria-label="PIN de synchronisation" aria-describedby="note-sync-pin" style="max-width:150px"><button type="button" class="principal" id="btn-sync-deverrouiller">Déverrouiller</button></div>
    <p class="note" id="note-sync-pin" style="margin:6px 0 10px">Le PIN n'est jamais enregistré : cet appareil garde seulement une clé qui en est dérivée, et la redemande si elle a été perdue ou si le groupe a été recréé.</p>` : "";
  const volatile = SYNC.cleVolatile ? `<p class="note" style="margin:0 0 6px">Ce navigateur ne peut pas garder la clé (stockage IndexedDB indisponible) : ton PIN sera redemandé à chaque ouverture.</p>` : "";
  const n = c.avis?.length ?? 0;
  const avis = n ? `<p class="small" id="avis-synchro" style="margin:0 0 8px">⚠︎ ${n > 1 ? `${n} profils ont été modifiés` : "Un profil a été modifié"} sur deux appareils. Les deux versions sont gardées : la plus ancienne s'appelle ${c.avis.map((x) => `« ${echapper(x)} »`).join(", ")}. Compare-les, puis supprime celle dont tu n'as plus besoin. <button type="button" class="lien" id="btn-sync-avis">J'ai compris</button></p>` : "";
  zone.innerHTML = `${avis}
    <p class="small" style="margin:0 0 6px">✓ Synchronisation <b>active</b> sur cet appareil${c.derniere ? ` · dernière ${quandFR(c.derniere)}` : ""}${c.avecPin ? " · PIN requis sur les autres appareils" : ""}.</p>${verrou}${volatile}
    <div class="ligne-actions"><input class="texte" id="sync-lien-copie" type="text" readonly value="${echapper(lien)}" aria-label="Lien de synchronisation"><button type="button" id="btn-sync-copier">${icone("copier")} Copier le lien</button></div>
    <p class="note" style="margin:6px 0 10px">Ouvre ce lien sur ton autre appareil. Il donne accès à tes données : ne l'envoie qu'à toi-même (message à soi, gestionnaire de mots de passe). Code à saisir à la main : <b class="num">${echapper(formaterCode(c.code))}</b></p>
    <div class="ligne-actions"><button type="button" id="btn-sync-maintenant">Synchroniser maintenant</button><button type="button" id="btn-sync-stop">Arrêter sur cet appareil</button><button type="button" class="lien" id="btn-sync-effacer">Effacer du serveur…</button></div>`;
}

async function copierTexte(texte, champ) {
  try { await navigator.clipboard.writeText(texte); return true; } catch { /* repli : sélection manuelle */ }
  if (champ) { champ.select(); try { return document.execCommand("copy"); } catch { return false; } }
  return false;
}

async function activerSync() {
  await oublierCleSync();
  const code = genererCode(), pin = ($("#sync-pin")?.value ?? "").trim();
  if (pin) { // nouveau groupe : sel tiré ici, la clé est gardée tout de suite (le PIN n'est jamais écrit)
    SYNC.cle = await deriverCle(code, pin);
    SYNC.cleLue = code;
    SYNC.cleVolatile = !(await garderCleSync(code, SYNC.cle));
  }
  enregistrerCfgSync({ code, avecPin: !!pin, rev: 0, modifieLe: new Date().toISOString(), derniere: null });
  rendreSynchro();
  await lancerSync(true);
  if (SYNC.derniereErreur && !SYNC.cfg?.derniere) { // jamais réussie : rien n'est « actif »
    const t = SYNC.message; oublierCleSync(); enregistrerCfgSync(null); rendreSynchro(); messageSync(t);
  }
}

async function rejoindreSync() {
  const code = extraireCode($("#sync-lien")?.value);
  if (!code) { messageSync("Lien ou code invalide : colle le lien complet ou les 26 caractères du code."); return; }
  await oublierCleSync();
  SYNC.lienEntrant = null;
  const pin = ($("#sync-pin2")?.value ?? "").trim();
  SYNC.pinSession = pin || null; // en mémoire le temps du premier cycle : remplacé par la clé dérivée
  enregistrerCfgSync({ code, avecPin: !!pin, rev: 0, modifieLe: "", derniere: null });
  rendreSynchro();
  await lancerSync(true, { sansCreation: true }); // rejoindre ne crée jamais un groupe : un code mal recopié est refusé
  if (SYNC.derniereErreur || !SYNC.cfg?.derniere) { const t = SYNC.message; oublierCleSync(); enregistrerCfgSync(null); SYNC.lienEntrant = code; rendreSynchro(); messageSync(t || "Synchronisation impossible."); } // le code reste dans le champ : seul le PIN est à corriger
}

async function deverrouillerSync() {
  const pin = ($("#sync-pin3")?.value ?? "").trim();
  if (!pin) { messageSync("Saisis le PIN choisi à l'activation de la synchronisation."); $("#sync-pin3")?.focus(); return; }
  SYNC.pinSession = pin;
  const ok = await lancerSync(true);
  if (!ok) $("#sync-pin3")?.focus();
}

// Lien « …/#sync=CODE » : le code est retiré de la barre d'adresse (et de l'historique) dès qu'il est lu
function lireLienEntrant() {
  const code = extraireCode(location.hash);
  if (!code) return;
  history.replaceState(null, "", `${location.pathname}${location.search}#mon-profil`);
  rendreVue();
  if (syncActive()) { rendreSynchro(); messageSync("Cet appareil est déjà synchronisé : arrête d'abord la synchronisation pour rejoindre un autre groupe."); return; }
  SYNC.lienEntrant = code;
  rendreSynchro();
  messageSync("Lien de synchronisation détecté : saisis ton PIN s'il y en a un, puis clique sur « Rejoindre ».");
  montrer($("#synchro-corps"));
}
// Le site public n'a pas de serveur : y proposer la synchronisation mènerait à une impasse. Le bloc reste masqué tant qu'aucun serveur
// n'a répondu, sauf si l'appareil est déjà synchronisé ou arrive par un lien (un message explique alors ce qui se passe).
async function serveurPresent() {
  try { const r = await fetch("/api/statut", { cache: "no-store" }); return r.ok ? !!(await r.json().catch(() => null)) : r.status !== 404; }
  catch { return true; } // hors ligne : on ne sait pas
}
async function montrerSiServeur() {
  const bloc = $("#bloc-synchro");
  if (bloc) bloc.hidden = !(syncActive() || SYNC.lienEntrant || await serveurPresent());
}
export function demarrerSynchro() {
  rendreSynchro();
  lireLienEntrant();
  montrerSiServeur();
  planifierSync(1500);
}

export function monterSynchro() {
  SYNC.cfg = memo.get("sync-config"); // lu au montage, pas au chargement du module
  if (SYNC.cfg && typeof SYNC.cfg.pin === "string") { // ancien format : PIN en mémoire, effacé du réglage à la prochaine synchro réussie
    SYNC.pinSession = SYNC.cfg.pin || null;
    SYNC.cfg = { ...SYNC.cfg, avecPin: !!SYNC.cfg.pin };
    if (!SYNC.cfg.avecPin) { const { pin: _vide, ...cfg } = SYNC.cfg; enregistrerCfgSync(cfg); }
  }
  crochets.ecriture = (k) => {
    if (!syncActive() || !estCleSynchronisable(k)) return;
    SYNC.cfg = { ...SYNC.cfg, modifieLe: new Date().toISOString() };
    try { localStorage.setItem("sync-config", JSON.stringify(SYNC.cfg)); } catch { /* quota : sans effet bloquant */ }
    planifierSync();
  };
  $("#bloc-synchro")?.addEventListener("click", async (e) => {
    const id = e.target.closest("button")?.id;
    if (id === "btn-sync-activer") await activerSync();
    else if (id === "btn-sync-rejoindre") await rejoindreSync();
    else if (id === "btn-sync-maintenant") await lancerSync(true);
    else if (id === "btn-sync-avis") { const { avis: _lu, ...cfg } = SYNC.cfg; enregistrerCfgSync(cfg); rendreSynchro(); $("#btn-sync-maintenant")?.focus(); }
    else if (id === "btn-sync-deverrouiller") await deverrouillerSync();
    else if (id === "btn-sync-copier") {
      const ok = await copierTexte($("#sync-lien-copie").value, $("#sync-lien-copie"));
      messageSync(ok ? "Lien copié. Garde-le pour toi : il donne accès à tes données chiffrées." : "Copie automatique impossible : sélectionne le lien et copie-le à la main.");
    } else if (id === "btn-sync-stop") {
      clearTimeout(SYNC.minuteur); oublierCleSync(); enregistrerCfgSync(null); rendreSynchro();
      messageSync("Cet appareil n'est plus synchronisé. Tes données restent ici et, chiffrées, sur le serveur (bouton « Effacer du serveur »).");
    } else if (id === "btn-sync-effacer") {
      if (!confirm("Effacer définitivement du serveur les données synchronisées ? Elles resteront sur les appareils qui les ont déjà, mais ne seront plus synchronisées.")) return;
      try { await effacerDistant(SYNC.cfg.code); clearTimeout(SYNC.minuteur); oublierCleSync(); enregistrerCfgSync(null); rendreSynchro(); messageSync("Données effacées du serveur. La synchronisation est arrêtée."); }
      catch (err) { messageSync(ERREURS_SYNC[err.code] ?? "Effacement impossible pour l'instant : réessaie plus tard."); }
    }
  });
  window.addEventListener("hashchange", () => { lireLienEntrant(); if (SYNC.lienEntrant) montrerSiServeur(); });
  // Activée, arrêtée ou avancée dans un autre onglet : sans ce relais, les deux onglets se croiraient en conflit
  window.addEventListener("storage", (e) => { if (e.key === "sync-config") { SYNC.cfg = memo.get("sync-config"); rendreSynchro(); } });
  document.addEventListener("visibilitychange", () => { if (document.visibilityState === "visible") planifierSync(800); });
  window.addEventListener("online", () => planifierSync(800));
}
