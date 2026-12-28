// Profils des proches : sélecteur, stockage (base partagée ou ce navigateur), enregistrement automatique du profil courant.
// Aucun effet de bord au niveau du module : les écouteurs sont posés par monterProches(), appelée une fois par app.js.
import { $, confirmer, clone, memo, fusion, etat, proches, cle, docCourant, horsSauvegarde, demanderStockageDurable, cleSauvegarde, echapper, PROFIL_VIDE, PROFIL_EXEMPLE, validerProfil, vieillirProfil, mettreDeCoteIllisibles } from "./commun.js";
import { rendreSuivi, reinitialiserBrouillonReleve } from "../vues/suivi.js";
import { planifierTrajectoire } from "../vues/trajectoire.js";
import { majCtaDecouverte } from "./decouverte.js";
import { signalerCorrections, completerProfil, rendreResultats, majBandeauScenario, retirerParamPartage, niveauCourant } from "../app.js";
import { remplirProfil, situationDe } from "../vues/profil.js";
import { nomsAuNiveau } from "../niveaux.js";
import { CLE_SUPPRESSIONS, stable } from "../sync.js";
// ---------------------------------------------------------------- profils des proches
// profils/{id}      : profils créés par l'auteur du plan (lus et modifiés par lui seul)
// situations/{id}   : la situation qu'un proche enregistre lui-même (lue par lui et par l'auteur)
// L'affichage complète le profil (champs absents d'une fiche ancienne, situation déduite du foyer) : on compare les deux sous cette même forme,
// sinon une fiche seulement ouverte passerait pour modifiée, et la synchronisation annulerait une suppression ou un changement fait ailleurs.
function memeProfil(a, b) {
  const forme = (p) => { const q = completerProfil(validerProfil(clone(p)).profil); (q.foyer ??= {}).situation = situationDe(q); return stable(q); };
  return forme(a) === forme(b);
}
export function profilModifie() { return !horsSauvegarde() && proches.courant.col !== "exemple" && !!proches.reference && !memeProfil(etat.profil, proches.reference); }
export function nouvelId() { return etat.db ? etat.db.collection("profils").doc().id : `p${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`; }

// Stockage : base partagée si disponible, sinon ce navigateur
// Écriture locale : jamais par-dessus des fiches illisibles, et un refus du navigateur remonte à l'appelant (qui l'affiche)
function modifierFiches(col, modifier) {
  let illisible = false;
  try { illisible = mettreDeCoteIllisibles(localStorage).echec; } catch { /* stockage bloqué : memo.set le signale */ }
  const tout = memo.get(`local-${col}`) ?? {};
  modifier(tout);
  if (illisible || !memo.set(`local-${col}`, tout)) throw { code: "stockage du navigateur plein ou bloqué" };
  chargerLocal();
}
export async function ecrireDoc(col, id, data) {
  if (etat.db) return etat.db.doc(`${col}/${id}`).set(data);
  modifierFiches(col, (tout) => { tout[id] = data; });
  demanderStockageDurable();
}
async function effacerDoc(col, id) {
  if (etat.db) return etat.db.doc(`${col}/${id}`).delete();
  noterSuppression(`${col}:${id}`); // trace datée : la synchronisation supprime la fiche sur les autres appareils au lieu de la faire revenir
  modifierFiches(col, (tout) => { delete tout[id]; });
}
/** Trace datée d'une suppression (profil « profils:id » ou scénario), lue par la fusion de sync.js. */
export function noterSuppression(element) {
  if (!memo.set(CLE_SUPPRESSIONS, { ...(memo.get(CLE_SUPPRESSIONS) ?? {}), [element]: { majLe: new Date().toISOString() } })) throw { code: "stockage du navigateur plein ou bloqué" };
}
export function chargerLocal() {
  for (const col of ["profils", "situations"]) {
    const tout = memo.get(`local-${col}`) ?? {};
    proches[col === "profils" ? "liste" : "situations"] = Object.entries(tout).map(([id, d]) => ({ id, ...d }));
  }
  apresChangementListes();
}

// Profil d'une fiche enregistrée, âges à jour. Rien n'est réécrit à l'ouverture (une date de modification neuve ferait perdre, à la
// synchronisation, un changement fait ailleurs) : l'âge à jour est enregistré avec la prochaine vraie modification.
export const profilDeFiche = (d) => vieillirProfil(fusion(PROFIL_VIDE, d?.profil), new Date(), d?.majLe);
/** Bandeau « Ton âge est passé de 41 à 42 ans » ; masqué, il ne revient pas pour ces âges. */
export function signalerAges(changements = []) {
  const b = $("#bandeau-age"); if (!b) return;
  const marque = `${cle(proches.courant)} ${changements.map((c) => `${c.qui}:${c.apres}`).join(" ")}`;
  const utiles = changements.filter((c) => Number(c.qui === "toi" ? etat.profil.age : c.qui === "achat" ? etat.profil.projetRP?.horizonAnnees : etat.profil.conjoint?.age) === c.apres);
  b.hidden = !utiles.length || horsSauvegarde() || memo.get("bandeau-age-masque") === marque;
  if (b.hidden) return;
  const ages = utiles.filter((c) => c.qui !== "achat"), achat = utiles.find((c) => c.qui === "achat");
  $("#age-texte").textContent = [ages.length ? `${ages.map((c) => `${c.qui === "toi" ? "Ton âge" : "L'âge de ton conjoint"} est passé de ${c.avant} à ${c.apres} ans.`).join(" ")} À corriger si l'anniversaire n'est pas encore passé.` : "",
    achat ? `Ton achat prévu dans ${achat.avant} ans l'est maintenant ${achat.apres > 0 ? `dans ${achat.apres} an${achat.apres > 1 ? "s" : ""}` : "cette année"}. À corriger dans « Mon profil » si ton projet a changé.` : ""].filter(Boolean).join(" ");
  $("#btn-age-masquer").onclick = () => { memo.set("bandeau-age-masque", marque); b.hidden = true; };
}

function apresChangementListes() {
  proches.liste.sort((a, b) => (a.nom ?? "").localeCompare(b.nom ?? "", "fr"));
  proches.situations.sort((a, b) => (a.nom ?? "").localeCompare(b.nom ?? "", "fr"));
  const d = docCourant();
  if (proches.courant.col !== "exemple" && !d && proches.pret && !etat.partage) { choisirProfil({ col: "exemple", id: "exemple" }); return; }
  if (d && !horsSauvegarde()) { // scénario partagé ou simulation : une mise à jour distante ne doit pas les écraser
    const { profil: distant, changements } = profilDeFiche(d);
    if (!proches.reference) {
      // Brouillon repris au démarrage : même mise à jour que sa fiche
      const b = vieillirProfil(etat.profil, new Date(), d.majLe);
      if (b.changements.length) chargerDansFormulaire(b.profil);
      else if (memo.get("profil-v2")) { etat.profil = b.profil; memo.set("profil-v2", etat.profil); }
      proches.reference = distant; if (!memeProfil(etat.profil, distant) && !memo.get("profil-v2")) chargerDansFormulaire(distant);
    } else if (!profilModifie() && !memeProfil(distant, proches.reference)) { proches.reference = distant; chargerDansFormulaire(distant); }
    signalerAges(changements);
  }
  rendreProches();
  if (!$("#vue-suivi").hidden) rendreSuivi();
  // Premier affichage avant la lecture des profils, ou profil renommé ailleurs : ces deux pages citent son nom
  if (etat.resultat && (!$("#vue-accueil").hidden || !$("#vue-reequilibrage").hidden)) rendreResultats();
}

export function chargerDansFormulaire(p) {
  const avait = !!etat.simulation;
  etat.simulation = null; // un profil chargé remplace toute simulation en cours
  // Profil enregistré, reçu par synchro ou brouillon : validé sans base (les appelants ont déjà complété avec la leur)
  const { profil, corrections } = validerProfil(p);
  etat.profil = completerProfil(profil);
  memo.set("profil-v2", etat.profil);
  signalerCorrections(corrections);
  remplirProfil(); rendreResultats(); planifierTrajectoire();
  majBandeauScenario();
  if (avait) document.dispatchEvent(new CustomEvent("simulation:change", { detail: { active: false } }));
}

// Chiffres saisis dans « Exemple » : gardés dans ce navigateur quand on passe à un autre profil, repris en y revenant
const BROUILLON_EXEMPLE = "exemple-brouillon";
function exempleModifie() { return proches.courant.col === "exemple" && !horsSauvegarde() && !memeProfil(etat.profil, PROFIL_EXEMPLE); }
function oublierBrouillonExemple() { try { localStorage.removeItem(BROUILLON_EXEMPLE); } catch { /* stockage indisponible */ } }

export function choisirProfil(c) {
  if (exempleModifie()) memo.set(BROUILLON_EXEMPLE, etat.profil);
  // Choisir un profil enregistré quitte le scénario partagé et toute simulation
  etat.partage = null; etat.simulation = null;
  retirerParamPartage();
  proches.courant = c; memo.set("profil-courant", c);
  reinitialiserBrouillonReleve();
  proches.zone = null;
  if (c.col === "exemple") {
    const brouillon = memo.get(BROUILLON_EXEMPLE);
    proches.reference = null; chargerDansFormulaire(brouillon ? fusion(PROFIL_EXEMPLE, brouillon) : clone(PROFIL_EXEMPLE)); signalerAges();
  }
  else { const { profil, changements } = profilDeFiche(docCourant()); proches.reference = profil; chargerDansFormulaire(profil); signalerAges(changements); }
  proches.statut = "";
  rendreProches();
  document.dispatchEvent(new CustomEvent("profil:change")); // l'assistant recharge l'historique de ce profil
}

export function planifierSauvegardeProfil() {
  if (proches.courant.col === "exemple" || proches.mode === "lecture" || horsSauvegarde()) { rendreEtatProfil(); return; }
  proches.statut = "Modifications en cours…"; rendreEtatProfil();
  clearTimeout(proches.minuteur);
  proches.minuteur = setTimeout(sauverProfilCourant, 1200);
}
export async function sauverProfilCourant() {
  if (proches.enCours) { proches.minuteur = setTimeout(sauverProfilCourant, 600); return; }
  const d = docCourant(); if (!d || !profilModifie()) { proches.statut = ""; rendreEtatProfil(); return; }
  proches.enCours = true; proches.statut = "Enregistrement…"; rendreEtatProfil();
  const instantane = clone(etat.profil), courant = proches.courant;
  try {
    await ecrireDoc(courant.col, courant.id, { nom: d.nom, profil: instantane, suivi: d.suivi ?? null, majLe: new Date().toISOString() });
    // Un autre profil a pu être ouvert pendant l'écriture : sa référence n'est pas celle-ci
    if (cle(proches.courant) === cle(courant)) { proches.reference = instantane; proches.statut = "Enregistré"; }
  } catch (err) {
    proches.statut = `Échec de l'enregistrement (${err?.code ?? "erreur"}). Les modifications sont gardées dans ce navigateur ; elles seront renvoyées à la prochaine modification.`;
  }
  proches.enCours = false; rendreEtatProfil();
}

export function rendreEtatProfil() {
  majCtaDecouverte();
  const el = $("#etat-profil"); if (!el) return;
  const d = docCourant();
  let t;
  if (etat.partage) t = "Scénario partagé : rien n'est enregistré.";
  else if (etat.simulation) t = "Simulation What-If en cours : rien n'est enregistré.";
  else if (proches.courant.col === "exemple") {
    const creer = $("#act-nouveau") || proches.zone ? " avec « Nouveau profil »" : "";
    t = exempleModifie() ? `Exemple modifié : tes chiffres restent dans ce navigateur, jamais synchronisés. Enregistre-les à ton nom${creer}.` : `Profil d'exemple : ses chiffres sont inventés. Crée le tien${creer}.`;
  }
  else if (proches.statut) t = nomsAuNiveau(proches.statut, niveauCourant()); // « Mon profil » s'appelle autrement au niveau Débutant
  else t = d?.majLe ? `Enregistré automatiquement · mis à jour le ${new Date(d.majLe).toLocaleDateString("fr-FR", { day: "numeric", month: "long", year: "numeric" })}` : "Enregistré automatiquement.";
  if (!etat.partage && !etat.simulation) {
    if (proches.courant.col === "profils" && proches.mode === "partage") t += " Visible par toi seul.";
    if (proches.courant.col === "situations" && proches.mode === "partage") t += proches.auteur ? " Situation envoyée par ce proche." : " Visible par toi et l'auteur du plan.";
    if (proches.mode === "local" && proches.courant.col !== "exemple") t += " (dans ce navigateur uniquement)";
  }
  el.textContent = t;
  const origine = $("#act-exemple-origine"); if (origine) origine.hidden = !exempleModifie();
}

export function rendreProches() {
  const sel = $("#sel-profil"); if (!sel) return;
  const opt = (c, nom) => `<option value="${echapper(cle(c))}">${echapper(nom || "Sans nom")}</option>`;
  let html = opt({ col: "exemple", id: "exemple" }, "Exemple");
  if (proches.auteur && proches.liste.length) html += `<optgroup label="Mes proches">${proches.liste.map((d) => opt({ col: "profils", id: d.id }, d.nom)).join("")}</optgroup>`;
  if (proches.situations.length) html += `<optgroup label="${proches.auteur ? "Situations envoyées par tes proches" : "Ma situation"}">${proches.situations.map((d) => opt({ col: "situations", id: d.id }, d.nom)).join("")}</optgroup>`;
  if (etat.partage) html = `<option value="partage:lien">Scénario partagé</option>` + html;
  sel.innerHTML = html;
  sel.value = etat.partage ? "partage:lien" : cle(proches.courant);

  const z = $("#actions-proches");
  const d = docCourant();
  if (etat.partage) {
    z.innerHTML = ""; // renommer, supprimer, créer : ces actions visent le profil enregistré, pas le scénario partagé
  } else if (proches.zone?.type === "nom") {
    z.innerHTML = `<label for="nom-profil" class="small">${proches.zone.libelle}</label>
      <div class="ligne-actions"><input id="nom-profil" class="texte" type="text" maxlength="60" value="${echapper(proches.zone.valeur ?? "")}" placeholder="Prénom">
      ${proches.zone.garder === undefined ? "" : `<label class="coche small"><input id="nom-garder" type="checkbox"${proches.zone.garder ? " checked" : ""}> Garder les chiffres affichés dans « Exemple »</label>
      <p class="note" style="margin:0">Ceux que tu n'as pas changés sont inventés : vérifie-les ensuite. Décoche pour partir de zéro.</p>`}
      <button type="button" class="principal" id="nom-ok">${proches.zone.bouton}</button><button type="button" class="lien" id="nom-annuler">Annuler</button></div>`;
    setTimeout(() => $("#nom-profil")?.focus(), 0);
  } else if (proches.zone?.type === "origine") {
    z.innerHTML = `<p class="small" style="margin:0">Effacer tes chiffres et remettre ceux de l'exemple ?</p>
      <div class="ligne-actions"><button type="button" id="origine-oui">Oui, remettre l'exemple</button><button type="button" class="lien" id="origine-non">Non</button></div>`;
  } else if (proches.zone?.type === "supprimer") {
    z.innerHTML = `<p class="small" style="margin:0">Supprimer « ${echapper(d?.nom ?? "")} » ? C'est définitif.</p>
      <div class="ligne-actions"><button type="button" id="suppr-oui">Oui, supprimer</button><button type="button" class="lien" id="suppr-non">Non</button></div>`;
  } else {
    const boutons = [];
    if (proches.mode !== "lecture" && proches.auteur) boutons.push(`<button type="button" id="act-nouveau">Nouveau profil</button>`);
    if (proches.courant.col === "exemple") boutons.push(`<button type="button" class="lien" id="act-exemple-origine" hidden>Remettre l'exemple d'origine</button>`);
    if (proches.mode !== "lecture" && !proches.auteur && !proches.situations.length) boutons.push(`<button type="button" class="principal" id="act-ma-situation">Enregistrer ma situation</button>`);
    if (d && proches.mode !== "lecture") boutons.push(`<button type="button" class="lien" id="act-renommer">Renommer</button>`, `<button type="button" class="lien" id="act-supprimer">Supprimer</button>`);
    z.innerHTML = boutons.length ? `<div class="ligne-actions">${boutons.join("")}</div>` : "";
  }
  rendreEtatProfil();
}

async function validerNom() {
  const nom = $("#nom-profil")?.value.trim();
  if (!nom) { $("#nom-profil")?.focus(); return; }
  const z = proches.zone; const maj = new Date().toISOString();
  try {
    if (z.action === "nouveau") {
      const id = nouvelId(), garder = !!z.garder && exempleModifie(), profil = clone(garder ? etat.profil : PROFIL_VIDE);
      await ecrireDoc("profils", id, { nom, profil: clone(profil), majLe: maj });
      if (!proches.liste.some((x) => x.id === id)) proches.liste.push({ id, nom, profil, majLe: maj });
      choisirProfil({ col: "profils", id }); confirmer("Profil créé");
      if (garder) oublierBrouillonExemple(); // les chiffres sont maintenant dans ce profil
    } else if (z.action === "situation") {
      const id = etat.db ? proches.moi : "moi";
      const profil = clone(etat.profil);
      await ecrireDoc("situations", id, { nom, profil, majLe: maj });
      if (!proches.situations.some((x) => x.id === id)) proches.situations.push({ id, nom, profil, majLe: maj });
      proches.courant = { col: "situations", id }; memo.set("profil-courant", proches.courant);
      proches.reference = fusion(PROFIL_VIDE, profil); proches.zone = null; proches.statut = "Enregistré"; rendreProches(); confirmer("Situation enregistrée");
    } else if (z.action === "renommer") {
      const d = docCourant(), courant = proches.courant, profil = clone(etat.profil);
      await ecrireDoc(courant.col, courant.id, { nom, profil, suivi: d?.suivi ?? null, majLe: maj });
      if (d) d.nom = nom;
      if (cle(proches.courant) === cle(courant)) proches.reference = profil;
      proches.zone = null; rendreProches(); confirmer("Profil renommé");
    }
  } catch (err) {
    proches.zone = null; proches.statut = `Action impossible (${err?.code ?? "erreur"}). Réessaie dans un instant.`; rendreProches();
  }
}

export async function brancherProches(db, user, auteur) {
  if (!db) { proches.mode = "local"; proches.auteur = true; proches.pret = true; chargerLocal(); return; }
  proches.auteur = auteur;
  proches.moi = (await user?.id?.()) ?? null;
  proches.mode = auteur || proches.moi ? "partage" : "lecture";
  let attendus = auteur ? 2 : proches.moi ? 1 : 0;
  const pret = () => { if (--attendus <= 0) proches.pret = true; };
  if (attendus === 0) proches.pret = true;
  const surErreur = (err) => { proches.statut = `Profils enregistrés inaccessibles (${err.code}).`; pret(); rendreProches(); };
  if (auteur) {
    db.collection("profils").onSnapshot((qs) => { proches.liste = qs.docs.map((s) => ({ id: s.id, ...s.data() })); if (!qs.metadata.fromCache) pret(); apresChangementListes(); }, surErreur);
    db.collection("situations").onSnapshot((qs) => { proches.situations = qs.docs.map((s) => ({ id: s.id, ...s.data() })); if (!qs.metadata.fromCache) pret(); apresChangementListes(); }, surErreur);
  } else if (proches.moi) {
    db.doc(`situations/${proches.moi}`).onSnapshot((s) => { proches.situations = s.exists ? [{ id: s.id, ...s.data() }] : []; if (!s.metadata.fromCache) pret(); apresChangementListes(); }, surErreur);
  }
  rendreProches();
}

export function monterProches() {
  $("#sel-profil").addEventListener("change", (e) => {
    const [col, ...reste] = e.target.value.split(":");
    if (col === "partage") return; // option d'affichage du scénario partagé : rien à charger
    if (profilModifie()) sauverProfilCourant();
    choisirProfil({ col, id: reste.join(":") });
  });
  $("#actions-proches").addEventListener("click", async (e) => {
    const id = e.target.id;
    const d = docCourant();
    if (id === "act-nouveau") proches.zone = exempleModifie() ? { type: "nom", action: "nouveau", libelle: "Ton prénom, ou celui d'un proche", bouton: "Créer", garder: true }
      : { type: "nom", action: "nouveau", libelle: "Ton prénom, ou celui d'un proche (le profil part de zéro)", bouton: "Créer" };
    else if (id === "act-exemple-origine") proches.zone = { type: "origine" };
    else if (id === "origine-oui") {
      etat.profil = clone(PROFIL_EXEMPLE); oublierBrouillonExemple();
      choisirProfil({ col: "exemple", id: "exemple" }); confirmer("Exemple remis à l'origine"); return;
    }
    else if (id === "act-ma-situation") proches.zone = { type: "nom", action: "situation", libelle: "Ton prénom, pour que l'auteur du plan te reconnaisse", bouton: "Enregistrer" };
    else if (id === "act-renommer") proches.zone = { type: "nom", action: "renommer", libelle: "Nouveau nom", bouton: "Renommer", valeur: d?.nom };
    else if (id === "act-supprimer") proches.zone = { type: "supprimer" };
    else if (id === "nom-annuler" || id === "suppr-non" || id === "origine-non") proches.zone = null;
    else if (id === "suppr-oui" && d) {
      try {
        await effacerDoc(proches.courant.col, proches.courant.id);
        try { localStorage.removeItem(`chat-hist:${cle(proches.courant)}`); localStorage.removeItem(cleSauvegarde(proches.courant)); localStorage.removeItem(`scenarios:${cle(proches.courant)}`); } catch { /* stockage indisponible */ } // l'historique de l'assistant suit le profil
        choisirProfil({ col: "exemple", id: "exemple" }); confirmer("Profil supprimé");
      }
      catch (err) { proches.statut = `Suppression impossible (${err?.code ?? "erreur"}).`; proches.zone = null; }
    } else if (id === "nom-ok") { await validerNom(); return; }
    else return;
    rendreProches();
  });
  $("#actions-proches").addEventListener("change", (e) => { if (e.target.id === "nom-garder" && proches.zone) proches.zone.garder = e.target.checked; });
  $("#actions-proches").addEventListener("keydown", (e) => { if (e.key === "Enter" && e.target.id === "nom-profil") { e.preventDefault(); validerNom(); } });

}
