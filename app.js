import { PLAN } from "./plan.js";
import { DEVISES, NOM_DEVISE, devisesParDefaut, tauxEffectifs, consoliderEtrangers, avecComptesEtrangers } from "./devises.js";
import { decouperPiste, libelleMouvement as mouvementEnPhrase } from "./utilitaires.js";
import { analyser, grouperAllocation, eur, pct, pretTauxZero, profilRisque, dureeTexte, diagnosticAchat, normaliserFoyer, ventesFaites, cleTransfert } from "./moteur.js";
import { mensualitePret, psLoyers } from "./locatif.js";
import { SIMULATIONS_MAX, achatPourProjection, comparaisonAchatLocation, projeter, situationFuture } from "./projection.js";
import { echeancesProfil, echeancesGenerales } from "./calendrier.js";
import { genererRecapHTML, encoderProfilPartage, decoderProfilPartage } from "./recap.js";
import { FICHES as CONTENU_FICHES } from "./fiches.js";
import { lierTermes } from "./lexique.js";
import { pensionAutomatique } from "./pension.js";
import { decomposerSalaire, foyerFiscal, PRELEVEMENTS, PFU, alerteMillesime, enTaux, MILLESIME, FISCALITE } from "./fiscal.js";
import { endettementBancaire, simulerIndependant } from "./moteur.js";
import { monterAssistant } from "./assistant.js";
import { masquerTexte, contientMontant } from "./discretion.js";
import { detecterAlertes } from "./alertes.js";
import { creditsMensuelsDe } from "./credits.js";
import { NIVEAUX, INFOS_NIVEAUX, visible, reglagesAvancesActifs, niveauLePlusBas, nomVue, nomCourt, libelleOnglet, suiteVue, texteAuNiveau, niveauAProposer, regrouperFacultatifs, AVERTISSEMENT_FACULTATIF } from "./niveaux.js";

import { $, estAffiche, confirmer, suivreSauvegarde, ouvrirPli, poserCle, suivrePlis, methode, garderFocus, surveillerTableaux, collerPonctuation, clone, lire, ecrire, fusion, memo, cleProfilCourant, horsSauvegarde, keur, etat, echapper, DEPART_DEFAUT, PTZ_DEFAUT, SUCCESSION_DEFAUT, PROFIL_EXEMPLE, PROFIL_VIDE, proches, cle, docCourant, icone, changerIcone, GEOM, majGeometrie, graduation, repereAge, ORDRE, COULEUR, COULEUR_FAMILLE, TYPES_EV, validerProfil, validerPlan, decrireCorrections, mettreDeCoteIllisibles, copiesIllisibles, verifierNombre, BORNES_PROFIL } from "./ui/commun.js";
import { monterSaisie, lireSaisieNumerique, saisieNumerique, brutDe, uniteDe, bornesDe } from "./ui/saisie.js";
import { monterDonnees, exporterDonnees, rendreEtatSauvegarde } from "./ui/donnees.js";
import { donneesBrutes } from "./ui/secours.js";
import { monterSynchro, demarrerSynchro } from "./ui/synchro.js";
import { monterDecouverte, profilEstVierge, ouvrirDecouverte, exempleAffiche } from "./ui/decouverte.js";
import { monterProches, profilModifie, chargerDansFormulaire, planifierSauvegardeProfil, sauverProfilCourant, rendreEtatProfil, rendreProches, brancherProches, nouvelId, profilDeFiche } from "./ui/proches.js";
import { planifierResultatProfil, ouvrirResultatProfil, majClesProfil, plisProfilAuNiveau, monterProfil, rendreChoixEtablissements, rendreChoixProfil, rendreChampsPlacements, rendreArbitrageCredit, rendreScpi, blocExpositionChange, remplirProfil, apresSaisieProfil, majAideRetraite0, rendreEquilibre } from "./vues/profil.js";
import { rendreTransmission, monterTransmission } from "./vues/transmission.js";
import { rendreSuivi, monterSuivi, suiviCourant, ouvrirSuivi } from "./vues/suivi.js";
import { rendreFiches, rendreEpargneIdeale, monterFiches } from "./vues/fiches.js";
import { rendreTrajectoire, planifierTrajectoire, monterTrajectoire } from "./vues/trajectoire.js";
import { rendreAccueil, monterAccueil } from "./vues/accueil.js";
import { rendreRetraite, monterRetraite } from "./vues/retraite.js";

// ---------------------------------------------------------------- outils

// Avant toute lecture des profils : ce qui est illisible est mis de côté, jamais écrasé
const SAUVETAGE = (() => { try { return mettreDeCoteIllisibles(localStorage, { id: nouvelId() }); } catch { return { copies: [], recupere: null, echec: false }; } })();
if (SAUVETAGE.recupere) proches.courant = SAUVETAGE.recupere;

// Niveau de lecture (Débutant / Intermédiaire / Avancé) : lu au plus tôt pour éviter un flash d'affichage complet.
// Mémorisé par appareil (clé « niveau »), jamais synchronisé : estCleSynchronisable() ne l'accepte pas.
const NIVEAU_MEMORISE = memo.get("niveau");
const PREMIER_LANCEMENT = !NIVEAUX.includes(NIVEAU_MEMORISE);
const DONNEES_EXISTANTES = PREMIER_LANCEMENT && [memo.get("profil-v2"), memo.get("local-profils")].some((v) => v && typeof v === "object" && Object.keys(v).length > 0);
document.documentElement.dataset.niveau = PREMIER_LANCEMENT ? (DONNEES_EXISTANTES ? "avance" : "debutant") : NIVEAU_MEMORISE;

const FICHES = Object.fromEntries(CONTENU_FICHES.map((f) => [f.id, f.titre]));
export function titreFiche(id) { return FICHES[id]; }
export function texteLie(t, exclure) { return lierTermes(echapper(t), { exclure }); }
export function lienFiche(id, texte) { return FICHES[id] ? `<a class="lien-fiche" href="#fiche-${id}">${texte ?? `Fiche ${FICHES[id]}`}</a>` : ""; }

// ---------------------------------------------------------------- état
const INDEPENDANT_VIDE = { forme: "", ca: 0, resultat: 0, remunerationNette: 0, capital: 0, distribution: 100, vl: false };
const COURANT_INITIAL = memo.get("profil-courant") ?? { col: "exemple", id: "exemple" };

// Point d'entrée unique d'un profil venu de l'extérieur (stockage local, import, synchro, lien de partage) :
// validé (types, bornes, clés interdites : validerProfil), complété par `base`, puis par completerProfil.
// brut absent : le profil de base tel quel. Retourne { profil, corrections }.
export function entrerProfil(brut, { base = PROFIL_VIDE, version } = {}) {
  if (brut === undefined || brut === null) return { profil: completerProfil(clone(base)), corrections: [] };
  const { profil, corrections } = validerProfil(brut, version === undefined ? {} : { version });
  return { profil: completerProfil(fusion(base, profil)), corrections };
}
// Bandeau discret « N champ(s) corrigé(s) », détail repliable ; vide = bandeau masqué. Texte posé en textContent
// (les valeurs viennent de données non fiables) ; les montants portent « € », donc le mode discrétion les masque.
export function signalerCorrections(corrections) {
  const b = $("#bandeau-corrections");
  if (!b) return;
  const lignes = decrireCorrections(corrections);
  b.hidden = lignes.length === 0;
  if (!lignes.length) { b.replaceChildren(); return; }
  const n = lignes.length, s = n > 1 ? "s" : "";
  const texte = document.createElement("span");
  texte.textContent = `⚠︎ ${n} champ${s} corrigé${s} : ce profil contenait des valeurs invalides, remplacées par des valeurs sûres. Vérifie-les dans ton profil.`;
  const masquer = document.createElement("button");
  masquer.type = "button"; masquer.textContent = "Masquer";
  masquer.addEventListener("click", () => { b.hidden = true; });
  const details = document.createElement("details");
  const resume = document.createElement("summary"); resume.textContent = "Voir le détail";
  const liste = document.createElement("ul");
  for (const l of lignes) { const li = document.createElement("li"); li.textContent = l.texte; liste.append(li); }
  details.append(resume, liste);
  b.replaceChildren(texte, masquer, details);
}

/** Réglages du plan remplacés à la lecture (fichier, autre appareil, stockage abîmé) : annoncés dans « Mon plan ». */
function signalerCorrectionsPlan(corrections) {
  const el = $("#plan-corrections"), n = corrections.length;
  if (!el) return;
  el.hidden = !n;
  el.textContent = n ? `⚠︎ ${n > 1 ? `${n} réglages illisibles ont été remplacés` : "1 réglage illisible a été remplacé"} par la valeur du plan par défaut. Vérifie tes réglages.` : "";
}
// Mêmes signes que validerPlan refuse ou remplace : un texte saisi ici se relit à l'identique
const sansBalise = (t) => t.replace(/</g, "‹").replace(/>/g, "›").replace(/"/g, "”");

// Bandeau des profils illisibles : affiché tant qu'une copie n'a pas été masquée (la copie, elle, reste)
function signalerIllisibles() {
  const b = $("#bandeau-illisible");
  let copies = [];
  try { copies = copiesIllisibles(localStorage); } catch { /* stockage bloqué : rien à signaler */ }
  const masquees = memo.get("illisible-masque") ?? [];
  if (!b || (!SAUVETAGE.echec && copies.every((k) => masquees.includes(k)))) return;
  $("#illisible-texte").textContent = "⚠︎ Des données enregistrées dans ce navigateur (profils, plan ou scénarios) sont illisibles. " + (SAUVETAGE.echec
    ? "Le stockage est plein : télécharge tes données maintenant, aucun profil ne sera enregistré d'ici là."
    : "Rien n'a été effacé : une copie est gardée, télécharge-la pour la mettre à l'abri.")
    + (SAUVETAGE.recupere ? " Le profil affiché a été retrouvé, sans ses relevés du Suivi : il s'appelle maintenant « Profil récupéré »." : "");
  $("#btn-illisible-copie").addEventListener("click", () => telechargerFichier(`plan-patrimoine-donnees-brutes-${new Date().toISOString().slice(0, 10)}.json`, new Blob([JSON.stringify(donneesBrutes(), null, 2)], { type: "application/json" })));
  $("#btn-illisible-masquer").addEventListener("click", () => { memo.set("illisible-masque", copies); b.hidden = true; });
  b.hidden = false;
}
signalerIllisibles();

// Lien magique : « #mon-profil?p=<code> » (voir recap.js). Retourne { code, profil, corrections } ou null si absent ou invalide.
function lireProfilPartage(hash = location.hash) {
  const i = hash.indexOf("?");
  if (i < 0) return null;
  const code = new URLSearchParams(hash.slice(i + 1)).get("p");
  const brut = decoderProfilPartage(code);
  return brut ? { code, ...entrerProfil(brut) } : null;
}
const PARTAGE_INITIAL = lireProfilPartage();
// Brouillon repris seulement s'il appartient au profil sélectionné (anciens brouillons sans étiquette : repris comme avant)
const PROFIL_INITIAL = PARTAGE_INITIAL ?? entrerProfil(
  (() => { const de = memo.get("profil-v2-de"); return de == null || de === `${COURANT_INITIAL.col}:${COURANT_INITIAL.id}` ? memo.get("profil-v2") : null; })(),
  { base: COURANT_INITIAL.col === "exemple" ? PROFIL_EXEMPLE : PROFIL_VIDE });

majGeometrie(); // largeur de la page connue avant le premier tracé
Object.assign(etat, {
  partage: PARTAGE_INITIAL?.code ?? null, // code du scénario ouvert par un lien (non enregistré), sinon null
  simulation: null,                       // { base } pendant une simulation What-If (non enregistrée)
  reference: clone(PLAN),     // dernier plan enregistré (ou défaut)
  brouillon: clone(PLAN),     // plan en cours d'édition, appliqué en direct
  source: "defaut",           // defaut | partage | local
  majLe: null,
  profil: PROFIL_INITIAL.profil,
  db: null,
  peutEnregistrer: false,
  // Seul l'auteur (droit de modifier la page) peut changer le plan. Hors de
  // claude.ai (aperçu local), pas de droits à vérifier.
  auteur: !window.claude,
  chargement: true,
  tauxDuJour: null,           // taux de change du jour (BCE) : rempli plus tard, jamais enregistré ; sinon taux de référence de devises.js
});
const modifie = () => JSON.stringify(etat.brouillon) !== JSON.stringify(etat.reference);

// Profil passé aux calculs : le profil enregistré + le total converti des comptes étrangers dans placements.comptesEtrangers
// (dérivé ici, jamais écrit dans etat.profil, donc jamais sauvegardé, exporté ni synchronisé).
export function profilDeCalcul(profil = etat.profil) { return avecComptesEtrangers(profil, tauxEffectifs(profil, etat.tauxDuJour).taux); }
export function profilPourMoteur() { return profilDeCalcul(normaliserProfil(etat.profil)); }
// Profil utilisé par « Rééquilibrage » : la situation d'aujourd'hui, ou celle d'un âge futur
function profilSimule() {
  const p = profilPourMoteur();
  if (!p.futur?.actif) return { profil: p, futur: null };
  const f = situationFuture(etat.brouillon, p, { age: p.futur.age ?? p.age + 10, capital: p.futur.capital, salaire: p.futur.salaire, epargne: p.futur.epargne });
  return { profil: f.profil, futur: f };
}
// Profils enregistrés avant la case « Assurance-vie déjà ouverte » : on la déduit
export function completerProfil(p) {
  // Âges réalistes : entre 18 et 120 ans
  const borne = (x) => (x == null || x === "" ? x : Math.min(120, Math.max(18, Number(x) || 18)));
  p.age = borne(p.age);
  if (p.conjoint) p.conjoint.age = borne(p.conjoint.age);
  if (p.futur?.age != null) p.futur.age = borne(p.futur.age);
  p.logement = { usage: "rp", origine: "achat", part: 100, typeLogement: "appartement", tauxCredit: null, assuranceCredit: 0, ...(p.logement ?? {}) };
  if (!Array.isArray(p.credits)) p.credits = []; // anciens profils : un seul crédit au logement et l'agrégat creditsMensuels
  p.projetRP = { typeLogement: "appartement", loyerEquivalent: null, chargesCoproMensuelles: null, ...(p.projetRP ?? {}), ptz: { ...PTZ_DEFAUT, ...(p.projetRP?.ptz ?? {}) } };
  const acces0 = p.abondement?.acces ?? (p.abondement?.actif ? (p.abondement.plan === "pee" ? "pee" : "per") : "?");
  p.abondement = { actif: false, plan: "pereco", taux: null, plafond: null, interessement: null, placer: true, surInteressement: false, ...(p.abondement ?? {}), acces: acces0 };
  p.succession = { ...SUCCESSION_DEFAUT, ...(p.succession ?? {}), donationAnterieure: { ...SUCCESSION_DEFAUT.donationAnterieure, ...(p.succession?.donationAnterieure ?? {}) }, projetDonation: { ...SUCCESSION_DEFAUT.projetDonation, ...(p.succession?.projetDonation ?? {}) } };
  p.simulationDepart = { ...DEPART_DEFAUT, ...(p.simulationDepart ?? {}) };
  p.scpiDetail = { partEtrangere: 0, impotEtranger: 0, delaiJouissanceMois: null, ...(p.scpiDetail ?? {}) };
  if (!Array.isArray(p.comptesEtrangers)) p.comptesEtrangers = [];
  if (!p.tauxChange || typeof p.tauxChange !== "object" || Array.isArray(p.tauxChange)) p.tauxChange = {};
  if (p.placements) delete p.placements.comptesEtrangers; // solde dérivé au calcul, jamais enregistré
  p.assuranceVie ??= {};
  if (p.assuranceVie.ouverte == null) p.assuranceVie.ouverte = !!(p.assuranceVie.type || p.assuranceVie.dateOuverture || (p.placements?.assuranceVie ?? 0) + (p.placements?.assuranceVieUC ?? 0) > 0);
  return p;
}
// Phrase sur le taux d'impôt appliqué aux loyers (tranche retenue, changement de tranche, décote)
export function A_MAX() { return etat.brouillon?.achatRP?.tauxEndettementMax ?? 35; }
export function texteTauxLoyers(T, regime, debut = "") {
  if (!T) return "";
  const t = pct(T.taux);
  const pourquoi = T.parSaisie ? `ta tranche saisie (${T.tmiSans < T.taux ? `plus haute que celle de ton salaire seul, ${T.tmiSans} %` : `${pct(T.taux)}`})`
    : T.franchit ? `tes loyers font passer une partie de tes revenus de la tranche à ${T.tmiSans} % à celle à ${T.tmiAvec} %`
    : Math.abs(T.taux - T.tmiSans) > 1 && T.tmiSans > 0 ? `tranche à ${T.tmiSans} %, plus la décote qui diminue quand les revenus montent`
    : `tranche à ${T.tmiSans} %${T.estimee ? ", estimée depuis ton salaire" : ""}`;
  return `${debut}Impôt sur les loyers calculé à <b>${t}</b> (${pourquoi}), plus ${enTaux(psLoyers(regime))} de prélèvements sociaux. Si tu as d'autres revenus que ton salaire, indique ta tranche dans « Ton budget ».`;
}

// Taux d'endettement selon la règle des banques (HCSF) : aujourd'hui, puis après chaque projet
let minuteurEndettement = null;
export function planifierEndettement(p) { clearTimeout(minuteurEndettement); minuteurEndettement = setTimeout(() => rendreEndettement(p), 150); }
function rendreEndettement(p) {
  const el = $("#jauge-endettement");
  if (!el) return;
  let E = null;
  try { E = Number(p.salaireNetMensuel) > 0 ? endettementBancaire(etat.brouillon, normaliserFoyer(etat.brouillon, normaliserProfil(p))) : null; } catch (e) { console.error(e); }
  poserCle("p-endettement", !E ? "Salaire à indiquer" : E.lignes.some((l) => l.taux > E.max + 0.05) ? `⚠︎ Au-dessus de ${E.max} %` : `Sous le maximum de ${E.max} %`);
  if (!E) { el.innerHTML = `<p class="note" style="margin:0">Indique ton salaire pour voir ton taux d'endettement.</p>`; return; }
  const echelle = Math.max(50, E.max + 10);
  const lignes = E.lignes.map((l) => {
    if (l.introuvable) return `<li><div class="endet-tete"><span>${l.libelle}</span><span class="small muted">aucun âge d'achat possible pour l'instant</span></div></li>`;
    const t = l.taux ?? 0, ok = t <= E.max + 0.05;
    const revenus = [`salaire net avant impôt ${eur(l.salaireAvant)}`, l.loyers70 > 0.5 ? `70 % des loyers ${eur(l.loyers70)}` : null].filter(Boolean).join(" + ");
    const credits = (l.cle === "rp"
      ? [l.charges - l.mensRP > 0.5 ? `crédits en cours ${eur(l.charges - l.mensRP)}` : null, `nouvelle résidence ${eur(l.mensRP)}`]
      : [l.conso > 0 ? `crédits à la consommation ${eur(l.conso)}` : null, l.mensLogement > 0 ? `logement actuel ${eur(l.mensLogement)}` : null, l.mensRP > 0 ? `résidence principale ${eur(l.mensRP)}` : null, l.mensLocatif > 0 ? `bien locatif ${eur(l.mensLocatif)}` : null]).filter(Boolean);
    const marge = (E.max / 100) * l.revenus - l.charges;
    return `<li><div class="endet-tete"><span>${l.libelle}</span><span class="num">${pct(t)}<span class="endet-etat ${ok ? "ok" : "ko"}">${ok ? "✓ sous" : "⚠︎ au-dessus de"} ${E.max} %</span></span></div>
      <div class="endet-barre" role="img" aria-label="${pct(t)} pour ${E.max} % maximum"><span class="${ok ? "ok" : "ko"}" style="width:${Math.min(100, (100 * t) / echelle).toFixed(1)}%"></span><i style="left:${((100 * E.max) / echelle).toFixed(1)}%"></i></div>
      <div class="small muted">Revenus comptés : ${eur(l.revenus)} par mois (${revenus}). Crédits : ${credits.length > 1 ? `${credits.join(" + ")} = ${eur(l.charges)}` : credits.length ? credits[0] : "aucun"}. ${!ok ? `Dépassement : ${eur(-marge)} de mensualité en trop.` : marge < 20 ? "Au maximum autorisé : l'apport couvre le reste." : `Marge : encore ${eur(marge)} de mensualité possible.`}</div></li>`;
  }).join("");
  const Lk = E.lignes.find((l) => l.cle === "locatif" && l.taux > E.max + 0.05), noteL = $("#note-projet-locatif");
  if (Lk && noteL && p.projetLocatif?.actif) noteL.insertAdjacentHTML("beforeend", `<br><b>⚠︎ Banque :</b> avec ce projet, ton taux d'endettement monterait à ${pct(Lk.taux)} (maximum ${E.max} %) : la banque refuserait ce prêt, donc <b>Trajectoire et Retraite ne le comptent pas</b>. Plus d'apport, un crédit plus long, un bien moins cher ou un achat plus tard le font baisser (voir « Ton taux d'endettement » plus bas).`);
  el.innerHTML = `<ul class="endettement">${lignes}</ul>
    <p class="note" style="margin:10px 0 0">Le trait marque le maximum de ${E.max} % (assurance comprise). Au-dessus, la banque refuse en général ; elle peut déroger pour une partie de ses dossiers, surtout pour une résidence principale. ${p.credits?.length ? "Un crédit à la consommation terminé ne compte plus dans les achats prévus après sa fin ; sa mensualité libérée n'est pas ajoutée à ton épargne. " : ""}Montants de chaque époque, salaire selon ton évolution de carrière${p.foyer?.actif ? ` ; foyer à deux salaires${p.foyer?.statut === "concubin" ? " (chacun imposé séparément)" : ""}` : ""}. Le détail de l'achat est dans « Trajectoire ».</p>`;
}

export function normaliserProfil(source) {
  const p = clone(source);
  if (p.assuranceVie?.ouverte === false) p.assuranceVie = { ouverte: false, type: "" };
  if (p.proprietaire && (p.logement?.usage ?? "rp") === "rp") p.loyerMensuel = 0;
  if (!p.pea?.ouvert) p.pea = { ouvert: false, versements: 0 };
  p.creditsMensuels = creditsMensuelsDe(p); // liste de crédits non vide : source unique de l'agrégat
  p.independant = { ...INDEPENDANT_VIDE, ...(p.independant ?? {}) };
  p.projetRP = { ...(p.projetRP ?? {}), ptz: { ...PTZ_DEFAUT, ...(p.projetRP?.ptz ?? {}) } };
  // Personnes du foyer pour le plafond du PTZ, si non saisies : toi, ton conjoint s'il y en a un, et les enfants
  if (!(Number(p.projetRP.ptz.personnes) > 0)) p.projetRP.ptz.personnes = 1 + (p.foyer?.actif ? 1 : 0) + Math.max(0, Math.round(Number(p.enfants) || 0));
  // Tranche d'imposition non saisie : estimée à partir des revenus (barème 2026)
  const indep = (p.tmi === "" || p.tmi == null) && p.statutPro === "independant" ? simulerIndependant(etat.brouillon, p, false) : null;
  if (indep) {
    p.tmi = indep.tmi;
    p.tmiEstimee = true;
  } else if ((p.tmi === "" || p.tmi == null) && Number(p.salaireNetMensuel) > 0) {
    p.tmi = decomposerSalaire(p.salaireNetMensuel, foyerFiscal(p)).tmi;
    p.tmiEstimee = true;
  }
  // Retraite publique : estimée automatiquement pour chaque âge d'arrêt possible (moins de trimestres = décote)
  const rr = (p.retraite ??= {});
  rr.priorite = rr.priorite === "consommer" ? "consommer" : "transmettre";
  p.assuranceVie ??= {};
  p.assuranceVie.versementsApres70 ??= 0;
  const mode = rr.modePension ?? "auto";
  if (mode === "zero") { rr.pension = 0; rr.pensionParAge = null; }
  else if (mode === "auto") {
    rr.pension = 0; rr.pensionParAge = null;
    try { Object.assign(rr, pensionAutomatique(etat.brouillon, p)); } catch { /* profil incomplet */ }
  }
  return p;
}

// ---------------------------------------------------------------- statut
function rendreStatut() {
  const el = $("#statut");
  el.classList.toggle("sale", modifie());
  if (modifie()) el.textContent = "Modifications non enregistrées";
  else if (etat.source === "partage") el.textContent = `Plan enregistré le ${new Date(etat.majLe).toLocaleDateString("fr-FR", { day: "numeric", month: "long", year: "numeric" })}`;
  else if (etat.source === "local") el.textContent = "Plan enregistré dans ce navigateur";
  else el.textContent = etat.chargement ? "Chargement du plan…" : "Plan par défaut";
  $("#btn-enregistrer").disabled = !modifie() || !etat.peutEnregistrer;
  $("#btn-annuler").disabled = !modifie();
}

// ---------------------------------------------------------------- résultats
function blocAllocation(res, compact = false) {
  const plan = etat.brouillon;
  const C = res.capital || 1;
  const classes = ORDRE.filter((c) => plan.classes[c] && (res.alloc[c] > 0.5 || res.actuel[c] > 0.5));
  const risque = ["bourse", "bitcoin", "or", "scpi"].reduce((s, c) => s + (res.alloc[c] ?? 0), 0);
  const segs = classes.filter((c) => res.alloc[c] > 0.5).map((c) => {
    const part = (100 * res.alloc[c]) / C;
    return `<div class="seg" role="img" tabindex="0" style="flex-grow:${res.alloc[c]};background:var(${COULEUR[c]})"
      data-bulle="${echapper(`${plan.classes[c].libelle} · ${eur(res.alloc[c])} · ${pct(part)}`)}"
      aria-label="${echapper(`${plan.classes[c].libelle} : ${eur(res.alloc[c])}, ${pct(part)}`)}"></div>`;
  }).join("");
  const ecart = (v) => (Math.abs(v) < 0.5 ? '<span class="muted">0 €</span>' : `<span class="${v > 0 ? "ecart-plus" : "ecart-moins"}">${v > 0 ? "+" : "−"}${eur(Math.abs(v))}</span>`);
  const lignes = classes.map((c) => `<tr><td><span class="pastille" style="background:var(${COULEUR[c]})"></span>${plan.classes[c].libelle}</td>
    <td class="m" data-label="Actuel">${eur(res.actuel[c])}</td><td class="m" data-label="Cible">${eur(res.alloc[c])}</td><td class="m" data-label="Part">${pct((100 * res.alloc[c]) / C)}</td><td class="m" data-label="Écart">${ecart(res.alloc[c] - res.actuel[c])}</td></tr>`).join("");
  return `
    <div class="chiffres">
      <div><b class="num">${eur(res.capital)}</b><span>capital</span></div>
      <div><b class="num">${pct((100 * risque) / C)}</b><span>en actifs risqués (cible)</span></div>
      <div><b class="num">${eur(res.alloc.securite + res.alloc.projet)}</b><span>à l'abri (sécurité + apport)</span></div>
    </div>
    <div class="barre" role="group" aria-label="Répartition cible">${segs}</div>
    ${compact
      ? `<div class="legende">${classes.filter((c) => res.alloc[c] > 0.5).map((c) => `<span><span class="pastille" style="background:var(${COULEUR[c]})"></span>${plan.classes[c].libelle} <b class="num">${eur(res.alloc[c])}</b></span>`).join("")}</div>`
      : `<div class="legende" style="margin-top:8px">${classes.filter((c) => res.alloc[c] > 0.5).map((c) => `<span><span class="pastille" style="background:var(${COULEUR[c]})"></span>${plan.classes[c].libelle} <b class="num">${pct((100 * res.alloc[c]) / C)}</b></span>`).join("")}</div>${ouvrirPli("res-detail", "Montants et calcul", `${res.etapes.length} étapes`)}<div class="table-wrap"><table class="table-cartes"><thead><tr><th>Classe</th><th class="m">Actuel</th><th class="m">Cible</th><th class="m">Part</th><th class="m">Écart</th></tr></thead><tbody>${lignes}</tbody></table></div>
         <ol class="etapes">${res.etapes.map((e) => `<li>${texteLie(e)}</li>`).join("")}</ol></details>`}`;
}

function graphiqueAchat(achat) {
  const fin = Math.min(achat.serie.length, achat.ideal ? achat.ideal.annees + 8 : 25);
  const pts = achat.serie.slice(0, Math.max(2, fin));
  if (pts.length < 2) return "";
  const { W, H, g, d, h, b } = GEOM;
  const ymax = echelle(Math.max(...pts.map((p) => Math.max(p.apport, p.apportRequis))));
  const x = (i) => g + (i * (W - g - d)) / (pts.length - 1);
  const y = (v) => H - b - (v * (H - b - h)) / ymax;
  const ligne = (k) => pts.map((p, i) => `${i ? "L" : "M"}${x(i).toFixed(1)},${y(p[k]).toFixed(1)}`).join("");
  const graduations = [0, 0.25, 0.5, 0.75, 1].map((t) => ymax * t);
  const pasX = Math.ceil(pts.length / Math.min(12, Math.floor((W - g - d) / 52)));
  let svg = `<svg class="graphe" viewBox="0 0 ${W} ${H}" role="img" tabindex="0" aria-label="Apport disponible et apport nécessaire selon l'âge">`;
  for (const v of graduations) svg += `<line class="grille-l" x1="${g}" x2="${W - d}" y1="${y(v)}" y2="${y(v)}"/><text x="${g - 8}" y="${y(v) + 4}" text-anchor="end">${graduation(v)}</text>`;
  pts.forEach((p, i) => { if (i % pasX === 0) svg += `<text x="${x(i)}" y="${H - 8}" text-anchor="middle">${p.age} ans</text>`; });
  svg += `<line class="axe" x1="${g}" x2="${W - d}" y1="${H - b}" y2="${H - b}"/>`;
  if (achat.ideal) {
    const i = achat.ideal.annees;
    if (i < pts.length) svg += `<line x1="${x(i)}" x2="${x(i)}" y1="${h}" y2="${H - b}" stroke="var(--accent)" stroke-width="1.5" stroke-dasharray="4 4"/><text x="${Math.min(x(i) + 6, W - 120)}" y="${h + 10}" style="fill:var(--fg);font-weight:600">Âge idéal : ${achat.ideal.age} ans</text>`;
  }
  svg += `<path d="${ligne("apportRequis")}" fill="none" stroke="var(--s2)" stroke-width="2" stroke-linejoin="round"/>`;
  svg += `<path d="${ligne("apport")}" fill="none" stroke="var(--s1)" stroke-width="2" stroke-linejoin="round"/>`;
  svg += `<line id="curseur-achat" class="curseur" x1="0" x2="0" y1="${h}" y2="${H - b}" stroke="var(--faint)" stroke-width="1" visibility="hidden"/>`;
  pts.forEach((p, i) => {
    const l = (W - g - d) / (pts.length - 1);
    svg += `<rect x="${x(i) - l / 2}" y="${h}" width="${l}" height="${H - b - h}" fill="transparent" data-x="${x(i)}" data-curseur="curseur-achat"
      data-bulle="${echapper(`${p.age} ans · apport disponible ${eur(p.apport)} · apport nécessaire ${eur(p.apportRequis)} · prêt max ${eur(p.pretMax)} sur ${p.duree} ans`)}"/>`;
  });
  svg += `</svg>`;
  return `${svg}<div class="legende-g"><span><span class="trait" style="background:var(--s1)"></span>Apport disponible</span><span><span class="trait" style="background:var(--s2)"></span>Apport nécessaire</span></div>`;
}

// Coûts du propriétaire, prêt à taux zéro et comparaison acheter / louer, pour l'achat retenu
function graphiqueAcheterLouer(r) {
  const pts = r.serie;
  if (pts.length < 2) return "";
  const { W, H, g, d, h, b } = GEOM;
  const tous = pts.flatMap((p) => [p.patrimoineAcheteur, p.patrimoineLocataire]);
  // Graduations rondes, y compris sous zéro (patrimoine négatif au début d'un achat)
  const pasY = echelle(Math.max(1, ...tous.map(Math.abs))) / 4;
  const ymin = Math.floor(Math.min(0, ...tous) / pasY) * pasY, ymax = Math.ceil(Math.max(1, ...tous) / pasY) * pasY;
  const x = (i) => g + (i * (W - g - d)) / (pts.length - 1);
  const y = (v) => H - b - ((v - ymin) * (H - b - h)) / (ymax - ymin);
  const ligne = (k) => pts.map((p, i) => `${i ? "L" : "M"}${x(i).toFixed(1)},${y(p[k]).toFixed(1)}`).join("");
  const n = pts.length - 1, place = (W - g - d) / 52; // 52 px par libellé d'année
  const pasX = [1, 2, 5, 10, 15, 20].find((p) => n / p <= place) ?? n;
  let svg = `<svg class="graphe" viewBox="0 0 ${W} ${H}" role="img" tabindex="0" aria-label="Patrimoine de l'acheteur et du locataire selon la durée">`;
  for (let v = ymin; v <= ymax + pasY / 2; v += pasY) { svg += `<line class="grille-l" x1="${g}" x2="${W - d}" y1="${y(v)}" y2="${y(v)}"/><text x="${g - 8}" y="${y(v) + 4}" text-anchor="end">${graduation(v)}</text>`; }
  pts.forEach((p, i) => { if (i === n || (i % pasX === 0 && x(n) - x(i) >= 52)) svg += `<text x="${x(i)}" y="${H - 8}" text-anchor="middle">${p.annee} ans</text>`; });
  svg += `<line class="axe" x1="${g}" x2="${W - d}" y1="${y(0)}" y2="${y(0)}"/>`;
  if (r.pointMort != null) {
    const i = r.pointMort;
    svg += `<line x1="${x(i)}" x2="${x(i)}" y1="${h}" y2="${H - b}" stroke="var(--accent)" stroke-width="1.5" stroke-dasharray="4 4"/><text x="${Math.min(x(i) + 6, W - 130)}" y="${h + 10}" style="fill:var(--fg);font-weight:600">Point mort : ${r.pointMort} ans</text>`;
  }
  svg += `<path d="${ligne("patrimoineLocataire")}" fill="none" stroke="var(--s2)" stroke-width="2" stroke-linejoin="round"/>`;
  svg += `<path d="${ligne("patrimoineAcheteur")}" fill="none" stroke="var(--s1)" stroke-width="2" stroke-linejoin="round"/>`;
  svg += `<line id="curseur-al" class="curseur" x1="0" x2="0" y1="${h}" y2="${H - b}" stroke="var(--faint)" stroke-width="1" visibility="hidden"/>`;
  pts.forEach((p, i) => {
    const l = (W - g - d) / (pts.length - 1);
    svg += `<rect x="${x(i) - l / 2}" y="${h}" width="${l}" height="${H - b - h}" fill="transparent" data-x="${x(i)}" data-curseur="curseur-al" data-bulle="${echapper(`${p.annee === 0 ? "Au départ" : `Après ${p.annee} an${p.annee > 1 ? "s" : ""}`} · acheteur ${eur(p.patrimoineAcheteur)} · locataire ${eur(p.patrimoineLocataire)}`)}"/>`;
  });
  svg += `</svg>`;
  return `${svg}<div class="legende-g"><span><span class="trait" style="background:var(--s1)"></span>Patrimoine de l'acheteur</span><span><span class="trait" style="background:var(--s2)"></span>Patrimoine du locataire</span></div>`;
}

function blocCoutsEtAcheterLouer(res) {
  const plan = etat.brouillon, A = plan.achatRP, p = res.profil;
  let ap = null;
  try { ap = achatPourProjection(plan, p); } catch (e) { console.error(e); }
  if (!ap) return "";
  const c = ap.charges;
  const ligne = (lib, v) => `<tr><td>${lib}</td><td class="m"><span class="num">${eur(v)}</span></td><td class="m"><span class="num">${eur(v / 12)}</span></td></tr>`;
  const couts = `${ouvrirPli("achat-couts", "Ce que coûte d'être propriétaire", `${eur(c.totalMensuel)} par mois`)}
    <div class="table-wrap"><table><thead><tr><th>Charge</th><th class="m">Par an</th><th class="m">Par mois</th></tr></thead><tbody>
      ${ligne("Taxe foncière", c.taxeFonciere)}${ligne("Copropriété non récupérable", c.copro)}${ligne("Entretien", c.entretien)}
      <tr><td><b>Total</b></td><td class="m"><b class="num">${eur(c.totalAnnuel)}</b></td><td class="m"><b class="num">${eur(c.totalMensuel)}</b></td></tr>
    </tbody></table></div>
    <p class="note" style="margin:6px 0 0">Loyer de référence pour la taxe foncière : <span class="num">${eur(c.loyerMarcheRetenu)}</span> par mois (${c.sourceLoyer === "marche" ? "loyer de marché" : `par défaut : ${String(A.chargesProprietaire.rendementLocatifBrutDefaut).replace(".", ",")} % du prix par an`}). ${lienFiche("acheter-louer", "Fiche : acheter ou louer")}</p></details>`;

  // Prêt à taux zéro
  let ptzHTML = "";
  const saisie = p.projetRP?.ptz;
  if (saisie?.actif) {
    if (ap.ptz?.eligible) {
      const z = ap.ptz, sans = mensualitePret(ap.pret, A.tauxCredit, ap.duree, A.tauxAssuranceEmprunteur);
      ptzHTML = `<h3 style="margin:16px 0 4px">Financement avec le prêt à taux zéro</h3>
        <div class="table-wrap"><table><thead><tr><th>Prêt</th><th class="m">Montant</th><th class="m">Taux</th><th class="m">Durée</th></tr></thead><tbody>
          <tr><td>Prêt bancaire</td><td class="m"><span class="num">${eur(ap.pretBancaire)}</span></td><td class="m">${pct(A.tauxCredit)}</td><td class="m">${ap.duree} ans</td></tr>
          <tr><td>Prêt à taux zéro (${z.quotite} % du coût)</td><td class="m"><span class="num">${eur(z.montant)}</span></td><td class="m">0 %</td><td class="m">${z.differe > 0 ? `différé ${z.differe} ans, puis ` : ""}${z.remboursement} ans</td></tr>
        </tbody></table></div>
        <p class="note" style="margin:6px 0 0">Mensualité lissée, assurance comprise : <b class="num">${eur(ap.mensualite)}</b> par mois, contre <span class="num">${eur(sans)}</span> sans PTZ. Plafond d'opération retenu : <span class="num">${eur(z.plafondOperation)}</span>. ${lienFiche("ptz", "Fiche : le prêt à taux zéro")}</p>
        ${ap.lissageImpossible ? `<p class="verdict ko"><b>Lissage impossible</b> : la part du PTZ dépasse la mensualité du prêt principal. La banque garde une mensualité classique et le PTZ s'y ajoute : la mensualité totale n'est pas constante.</p>` : ""}`;
    } else {
      const cout = ap.apportRequis + ap.pret;
      const z = pretTauxZero(plan, { coutOperation: cout, pretTotal: ap.pret, ...saisie });
      ptzHTML = `<h3 style="margin:16px 0 4px">Prêt à taux zéro</h3>
        <p class="verdict ko"><b>PTZ non applicable avec ces réglages.</b></p>
        <ul class="points">${z.raisons.map((x) => `<li>${echapper(x)}</li>`).join("") || "<li>Aucun montant de PTZ possible sur ce prêt.</li>"}</ul>`;
    }
  }

  // Acheter ou louer, à capital de départ égal : le locataire place tout l'apport requis (frais de notaire compris), aide familiale comprise
  let comp = null;
  try { comp = comparaisonAchatLocation(plan, p); } catch (e) { console.error(e); }
  const loyer = comp?.loyer ?? 0;
  let al = "", cleAL = "Loyer à indiquer";
  if (!(loyer > 0) || !comp?.resultat) al = `<p class="note" style="margin:0">Indique le loyer d'un logement équivalent (ou ton loyer actuel) dans « Mon profil » pour comparer.</p>`;
  else {
    const r = comp.resultat;
    const H = r.hypotheses;
    const phrase = r.pointMort == null ? "Pas de point mort sur 30 ans : louer et placer la différence reste plus avantageux." : `L'achat devient plus rentable que la location au bout de <b>${r.pointMort} ans</b>.${r.recroise ? " Attention : plus tard, le locataire repasse devant." : ""}`;
    const ligneAn = (q) => `<tr><td>${q.annee === 0 ? "Départ" : `${q.annee} an${q.annee > 1 ? "s" : ""}`}</td><td class="m"><span class="num">${eur(q.valeurBien)}</span></td><td class="m"><span class="num">${eur(q.dette)}</span></td><td class="m"><span class="num">${eur(q.fraisReventeDeduits)}</span></td><td class="m"><span class="num">${eur(q.portefeuilleAcheteur)}</span></td><td class="m"><b class="num">${eur(q.patrimoineAcheteur)}</b></td><td class="m"><span class="num">${eur(q.portefeuilleLocataire)}</span></td><td class="m"><b class="num">${eur(q.patrimoineLocataire)}</b></td><td class="m"><span class="num">${q.ecart >= 0 ? "+" : "−"}${eur(Math.abs(q.ecart))}</span></td></tr>`;
    const detail = [0, 1, 2, 3, 5, 10, 20, 30].map((t) => r.serie.find((q) => q.annee === t)).filter(Boolean).map(ligneAn).join("");
    cleAL = r.pointMort == null ? "Louer reste devant sur 30 ans" : `Acheter gagne après ${r.pointMort} ans`;
    al = `${graphiqueAcheterLouer(r)}
      <p class="verdict ${r.pointMort == null ? "ko" : "ok"}">${phrase}</p>
      <p class="note" style="margin:6px 0 0">Hypothèses : placement à ${pct(H.rendement)} par an (PEA puis compte-titres), bien qui prend ${pct(H.valorisation)} par an, inflation ${pct(H.inflation)} (loyers et charges), loyer de départ <span class="num">${eur(loyer)}</span> par mois, apport de départ <span class="num">${eur(Math.max(0, ap.apportRequis))}</span> frais de notaire compris, plus <span class="num">${eur(comp.fraisAnnexes)}</span> de frais de garantie (${pct(A.fraisGarantiePctPret ?? 0)} du prêt) et de dossier. Capital de départ identique dans les deux cas (aide familiale comprise). ${H.fraisReventePct > 0 ? `Frais de revente de ${pct(H.fraisReventePct)} déduits de la valeur du bien.` : "Sans frais de revente."} ${lienFiche("acheter-louer", "Fiche : acheter ou louer")}</p>
      <details style="margin-top:8px"><summary>Détail année par année</summary>
        <p class="note" style="margin:6px 0">Perdus dès l'achat : frais de notaire <span class="num">${eur(comp.fraisNotaire)}</span> et frais annexes du prêt (garantie, dossier) <span class="num">${eur(comp.fraisAnnexes)}</span>.</p>
        <div class="table-wrap"><table class="col-fixe"><thead><tr><th>Année</th><th class="m">Valeur du bien</th><th class="m">Dette</th><th class="m">Frais de revente</th><th class="m">Portefeuille acheteur</th><th class="m">Patrimoine acheteur</th><th class="m">Portefeuille locataire</th><th class="m">Patrimoine locataire</th><th class="m">Écart</th></tr></thead><tbody>${detail}</tbody></table></div>
      </details>`;
  }
  return `${couts}${ptzHTML}${ouvrirPli("achat-louer", "Acheter ou louer ?", cleAL)}${al}</details>`;
}

export function blocAchat(res) {
  const a = res.achat; if (!a) return "";
  const plan = etat.brouillon, A = plan.achatRP;
  const loyer = res.profil.loyerMensuel ?? 0;
  const i = a.ideal, ch = a.choisi;
  const effort = (m) => `${m - loyer >= 0 ? "+" : "−"}${eur(Math.abs(m - loyer))}/mois`;
  const signe = (v, unite = "") => `${v >= 0 ? "+" : "−"}${eur(Math.abs(v))}${unite}`;

  // Tuiles : l'âge retenu (impératif, choisi ou idéal)
  const ref = a.imperatif && a.horizon ? diagnosticAchat(plan, a.horizon) : ch && !ch.horsLimite ? ch : i;
  const libRef = a.imperatif ? "Achat impératif" : ch ? "Âge choisi" : "Âge idéal";
  const tuiles = ref
    ? [[libRef, `${ref.age} ans`, ref.annees === 0 ? "dès maintenant" : `dans ${ref.annees} an${ref.annees > 1 ? "s" : ""}`], ["Apport nécessaire", eur(ref.apportRequis)],
       [`Prêt sur ${ref.duree || "–"} ans`, eur(ref.pret ?? 0)], ["Mensualité", eur(ref.mensualite ?? 0)], ["Effort vs loyer", effort(ref.mensualite ?? 0)]]
    : [["Âge idéal", `hors de portée avant ${A.ageMaxFinPret - 1} ans`]];

  // Tester un autre âge
  let test = "";
  if (!a.imperatif) {
    test = `<div class="test-age">
      <label for="age-achat" class="small"><b>Tester un autre âge d'achat</b></label>
      <div class="saisie"><input id="age-achat" type="number" min="${res.profil.agePrincipal ?? res.profil.age}" max="${A.ageMaxFinPret}" step="1" value="${ch?.age ?? ""}" placeholder="${i?.age ?? ""}"><span>ans</span></div>
      ${ch ? `<button type="button" class="lien" id="age-ideal">Revenir à l'âge idéal${i ? ` (${i.age} ans)` : ""}</button>` : `<span class="small muted">Change l'âge pour voir ce que ça change ; la trajectoire suit cet âge.</span>`}
    </div>`;
    if (ch) {
      if (ch.horsLimite || ch.tropTard) test += `<p class="verdict ko"><b>Achat à ${ch.age} ans impossible</b> : le prêt doit être remboursé avant ${A.ageMaxFinPret} ans.</p>`;
      else {
        const diff = i ? ` Par rapport à l'âge idéal (${i.age} ans) : apport nécessaire ${signe(ch.apportRequis - i.apportRequis)}, prêt ${signe(ch.pret - i.pret)}, mensualité ${signe(ch.mensualite - i.mensualite, "/mois")}.` : "";
        test += ch.ok
          ? `<p class="verdict ok"><b>Achat à ${ch.age} ans : finançable.</b> Apport disponible ${eur(ch.apport)}${ch.aide > 0 ? ` (dont ${eur(ch.aide)} d'aide familiale)` : ""} pour ${eur(ch.apportRequis)} nécessaires.${diff}</p>`
          : ch.okAvecPlacements
          ? `<p class="verdict ok"><b>Achat à ${ch.age} ans : finançable en vendant ${eur(ch.aVendre)} de tes autres placements.</b> Livrets, épargne mise de côté${ch.aide > 0 ? ` et aide familiale (${eur(ch.aide)})` : ""} : ${eur(ch.apport)} ; il faut ${eur(ch.apportRequis)}.${diff}</p>`
          : `<p class="verdict ko"><b>Achat à ${ch.age} ans : budget dépassé.</b> Il manquerait <b>${eur(ch.manqueTotal)}</b> d'apport, même en vendant tes autres placements : ${eur(ch.apport)} de livrets, d'épargne${ch.aide > 0 ? ` et d'aide familiale (${eur(ch.aide)})` : ""} et ${eur(ch.aVendre)} de placements, pour ${eur(ch.apportRequis)} nécessaires.${ch.limiteParEndettement ? ` À cet âge, ton salaire permet une mensualité de ${eur(ch.mensualiteMax)} au plus (${A.tauxEndettementMax} % des revenus${a.credits > 0 ? `, moins tes crédits en cours` : ""}) : la banque prêterait ${eur(ch.pretMax)} au maximum, le reste doit venir de l'apport.` : ""}${diff}</p>`;
      }
    }
  } else test = `<p class="note" style="margin:12px 0 0">Achat impératif fixé dans « ${nomVue("profil", niveauCourant())} ». Pour comparer plusieurs âges, décoche « Achat impératif à une date fixée ».</p>`;

  // Comparaison année par année autour de l'âge idéal
  const centre = (i ?? ch ?? a.serie[Math.min(5, a.serie.length - 1)])?.age ?? res.profil.age;
  const lignes = a.serie.filter((p) => p.age >= centre - 5 && p.age <= centre + 3).map((p) => {
    const d = diagnosticAchat(plan, p);
    const verdict = d.tropTard ? '<span class="ecart-moins">Trop tard</span>' : d.ok ? '<span class="ecart-plus">✓ Finançable</span>' : d.okAvecPlacements ? `<span class="ecart-plus">✓ En vendant ${eur(d.aVendre)} de placements</span>` : `<span class="ecart-moins">Manque ${eur(d.manqueTotal)}</span>`;
    const cls = [ch && p.age === ch.age ? "ligne-choisie" : "", i && p.age === i.age ? "ligne-ideale" : ""].join(" ").trim();
    return `<tr${cls ? ` class="${cls}"` : ""}><td>${p.age} ans${i && p.age === i.age ? " · idéal" : ""}</td><td class="verdict-achat">${verdict}</td><td class="m">${eur(p.apport)}</td><td class="m">${eur(p.autresPlacements ?? 0)}</td><td class="m">${eur(p.apportRequis)}</td><td class="m">${eur(p.pretMax)}</td><td class="m">${eur(p.mensualite ?? 0)}</td></tr>`;
  }).join("");

  let horizon = "";
  if (a.imperatif && a.horizon) {
    const hz = a.horizon;
    horizon = `<p class="verdict ${hz.manque > 0.5 ? "ko" : "ok"}">${hz.manque > 0.5
      ? `<b>Budget dépassé.</b> Achat impératif dans ${hz.annees} an(s), à ${hz.age} ans : apport nécessaire ${eur(hz.apportRequis)}. L'épargne d'ici là apportera ${eur(hz.apportFutur)} et les placements mobilisables ${eur(hz.mobilisable)} : il manquera <b>${eur(hz.manque)}</b>. Prix finançable à cette date : <b>${eur(hz.prixMax)}</b>.`
      : `<b>Finançable.</b> Achat impératif dans ${hz.annees} an(s), à ${hz.age} ans : apport nécessaire ${eur(hz.apportRequis)}, dont ${eur(hz.apportFutur)} viendront de l'épargne. La répartition met ${eur(hz.aProtegerMaintenant)} à l'abri dès maintenant${hz.prisSurPlacements > 0.5 ? `, dont ${eur(hz.prisSurPlacements)} pris sur les placements` : ""}.`}</p>`;
  }
  return `<section class="panneau"><h2>Résidence principale · ${eur(a.prix)} (${a.type})</h2>
    <div class="tuiles quatre">${tuiles.map(([k, v, sous], n) => `<div class="tuile${n ? "" : " cle"}"><span>${k}</span><b class="num">${v}</b>${sous ? `<span>${sous}</span>` : ""}</div>`).join("")}</div>
    ${horizon}${test}
    ${graphiqueAchat(a)}
    ${methode(`Apport disponible aujourd'hui : ${eur(a.surplus)} (livrets et PEL ${eur(a.livrets)} moins ${eur(a.securite)} de sécurité)${a.aide > 0 ? `, plus ${eur(a.aide)} d'aide familiale` : ""}${a.serie[0]?.vente > 0 ? `, plus la revente de ton logement actuel (${eur(a.serie[0].vente)} net du crédit aujourd'hui, revalorisé chaque année)` : ""}, puis ${eur(a.epargneApport)} d'épargne par mois mise de côté. Prêt sur ${A.dureeMaxAnnees} ans au plus, remboursé avant ${A.ageMaxFinPret} ans, mensualité ≤ ${A.tauxEndettementMax} % des revenus selon la règle des banques (HCSF) : salaire net avant impôt plus 70 % des loyers que tu perçois, moins tous tes crédits en cours${a.credits > 0 ? ` (dont ${eur(a.credits)} de crédits à la consommation)` : ""}, y compris celui d'un bien locatif.`)}
    ${blocCoutsEtAcheterLouer(res)}
    ${ouvrirPli("achat-ages", "Et si j'achetais plus tôt ou plus tard ?", i ? `Âge idéal : ${i.age} ans` : a.imperatif ? "Date fixée" : "Aucun âge finançable")}
    <p class="note" style="margin:0 0 6px">Livrets, épargne, aide : livrets au-delà de la sécurité, épargne mise de côté chaque mois${a.aide > 0 ? ` et ${eur(a.aide)} d'aide familiale (comptée à chaque âge)` : " et aide familiale (aucune indiquée)"}. Autres placements : bourse, assurance-vie… vendables pour compléter (valeur d'aujourd'hui). Prêt possible : le maximum que la banque prêterait avec ton salaire à cet âge. Le même calcul sert pour l'âge choisi et l'achat impératif.</p>
    <div class="table-wrap"><table class="col-fixe"><thead><tr><th>Achat à</th><th>Verdict</th><th class="m">Livrets, épargne, aide</th><th class="m">Autres placements</th><th class="m">Apport nécessaire</th><th class="m">Prêt possible</th><th class="m">Mensualité</th></tr></thead><tbody>${lignes}</tbody></table></div></details>
  </section>`;
}

// Poche bourse : combien acheter de chaque ETF avec le virement du mois, sur quel compte, et l'exposition par devise
let montantDCA = null;
const NOM_COMPTE = { pea: "PEA", cto: "compte-titres", per: "PER", assuranceVieUC: "assurance-vie (unités de compte)" };
const PARTS_ENTIERES = ["pea", "cto"];
function blocPocheBourse(res) {
  const plan = etat.brouillon, L = (plan.investissementBourse ?? []).filter((x) => x.part > 0);
  if (!L.length) return "";
  const P = etat.profil;
  const COMPTES = ["pea", "cto", "assuranceVieUC", "per"];
  const parCompte = {};
  for (const m of res.mouvements) if (m.sens === "versement" && COMPTES.includes(m.enveloppe)) parCompte[m.enveloppe] = (parCompte[m.enveloppe] ?? 0) + m.montant;
  const duMois = Object.values(parCompte).reduce((t, x) => t + x, 0);
  const M = montantDCA ?? Math.round(duMois);
  // Répartition du montant entre les comptes : celle du plan, sinon le PEA s'il est ouvert, sinon le compte-titres
  let comptes = Object.entries(parCompte).filter(([, v]) => v > 0.5).sort((a, b) => b[1] - a[1]);
  if (!comptes.length) comptes = [[P.pea?.ouvert || resideEnFranceUI() ? "pea" : "cto", 1]];
  const totC = comptes.reduce((t, [, v]) => t + v, 0);
  const totParts = L.reduce((t, x) => t + x.part, 0);
  const w = L.map((x) => x.part / totParts);
  const actuel = L.map((x) => Math.max(0, Number(P.lignesBourse?.[x.nom]) || 0));
  const A = actuel.reduce((t, x) => t + x, 0);
  const besoin = L.map((_, i) => Math.max(0, (A + M) * w[i] - actuel[i]));
  const sb = besoin.reduce((t, x) => t + x, 0);
  const achat = L.map((_, i) => (sb <= M ? besoin[i] + (M - sb) * w[i] : (M * besoin[i]) / sb));
  const prix = L.map((x) => Math.max(0, Number(P.prixETF?.[x.nom]) || 0));
  const besoinPrix = comptes.some(([c]) => PARTS_ENTIERES.includes(c));
  // Par compte : montant en euros (assurance-vie, PER d'assurance) ou nombre de parts entières (PEA, compte-titres)
  const parC = comptes.map(([c, v]) => {
    const budget = (M * v) / totC, cible = achat.map((a) => (a * v) / totC);
    if (!PARTS_ENTIERES.includes(c) || prix.some((p) => !(p > 0))) return { c, budget, montants: cible, parts: null, reste: 0 };
    const n = cible.map((a, i) => Math.floor(a / prix[i]));
    let reste = budget - n.reduce((t, k, i) => t + k * prix[i], 0);
    // Le reste sert à acheter une part de plus de l'ETF le plus en retard, tant que c'est possible
    for (let k = 0; k < 50; k++) {
      let best = -1, ecart = -Infinity;
      cible.forEach((a, i) => { if (prix[i] <= reste + 0.01 && a - n[i] * prix[i] > ecart) { ecart = a - n[i] * prix[i]; best = i; } });
      if (best < 0) break;
      n[best]++; reste -= prix[best];
    }
    return { c, budget, montants: n.map((k, i) => k * prix[i]), parts: n, reste: Math.max(0, reste) };
  });
  const achatReel = L.map((_, i) => parC.reduce((t, x) => t + x.montants[i], 0));
  const apres = L.map((_, i) => actuel[i] + achatReel[i]);
  const totApres = apres.reduce((t, x) => t + x, 0);
  // Exposition par devise : ce que tu as précisé, sinon la valeur par défaut de l'indice
  const expo = L.map((x) => { const p = P.devisesBourse?.[x.nom]; return p && Object.values(p).some((v) => v > 0) ? p : devisesParDefaut(x); });
  const dev = new Map();
  L.forEach((x, i) => { const v = totApres > 0 ? apres[i] : w[i]; const e = expo[i] ?? { "?": 100 }; const t = Object.values(e).reduce((a, b) => a + (Number(b) || 0), 0) || 100; for (const [d, p] of Object.entries(e)) if (p > 0) dev.set(d, (dev.get(d) ?? 0) + (v * p) / t); });
  const totDev = [...dev.values()].reduce((t, x) => t + x, 0) || 1;
  const couleurs = ["--s1", "--s3", "--s7", "--s4", "--s5", "--s2"];
  const devises = [...dev.entries()].sort((a, b) => b[1] - a[1]);
  const nomD = (d) => (d === "?" ? "Non précisé" : NOM_DEVISE[d] ?? d);
  const ouAcheter = parC.map((x) => `<b>${eur(x.budget)}</b> sur ton <b>${NOM_COMPTE[x.c]}</b>`).join(", ").replace(/, ([^,]*)$/, " et $1");
  const enteteCompte = (x) => `Exemple sur ton ${NOM_COMPTE[x.c]}`;
  const celluleAchat = (x, i) => x.parts ? `<b>${x.parts[i]} part${x.parts[i] > 1 ? "s" : ""}</b><div class="small muted">${eur(x.montants[i])}</div>` : `<b>${eur(x.montants[i])}</b>${PARTS_ENTIERES.includes(x.c) ? '<div class="small muted">indique le prix d\'une part</div>' : ""}`;
  const restes = parC.filter((x) => x.parts && x.reste > 0.5);
  const noteCompte = parC.map((x) => PARTS_ENTIERES.includes(x.c) ? `Sur le ${NOM_COMPTE[x.c]}, on n'achète que des parts entières : ${x.parts ? "le nombre de parts est calculé avec le prix que tu as indiqué" : "indique le prix d'une part de chaque ETF (affiché chez ton courtier) pour obtenir le nombre de parts"}.` : x.c === "per" ? "Sur un PER d'assurance, on investit un montant en euros (fractions de parts possibles) ; sur un PER compte-titres, ce sont des parts entières comme au PEA." : "Sur l'assurance-vie, on investit un montant en euros (fractions de parts possibles).").join(" ");
  return `<section class="panneau" id="poche-bourse" data-min="intermediaire">${ouvrirPli("poche-bourse", "Ta poche bourse : exemple d'achats", `${eur(M)} ce mois-ci`)}
    <p style="margin:4px 0 6px">Ce mois-ci, le plan prévoit ${ouAcheter} pour la partie bourse.</p>
    <p class="note" style="margin:0 0 8px">Indique combien tu as déjà sur chaque ETF (en euros, tous comptes confondus) : le site calcule combien en acheter avec le virement du mois pour te rapprocher des poids du plan, sans rien vendre.</p>
    <div class="ligne-actions" style="margin-bottom:8px"><label for="dca-montant" class="small">Montant à investir ce mois-ci</label><div class="saisie" style="max-width:160px"><input id="dca-montant" type="number" min="0" max="${BORNES_PROFIL.capitalMax}" step="10" value="${M}"><span>€</span></div>${montantDCA != null ? `<button type="button" class="lien" id="dca-auto">Reprendre le montant du plan (${eur(duMois)})</button>` : `<span class="small muted">versements bourse du mois prévus par le plan</span>`}</div>
    <div class="table-wrap"><table class="empile"><thead><tr><th>ETF</th><th class="m">Poids cible</th><th class="m">Tu as déjà (en €)</th>${besoinPrix ? '<th class="m">Prix d\'une part</th>' : ""}${parC.map((x) => `<th class="m">${enteteCompte(x)}</th>`).join("")}<th class="m">Après</th></tr></thead><tbody>
    ${L.map((x, i) => `<tr><td>${texteLie(x.nom)}<div class="small muted">${echapper(x.exemples ?? "")}</div></td><td class="m" data-th="Poids cible">${pct(w[i] * 100)}</td>
      <td class="m" data-th="Tu as déjà (en €)"><div class="saisie"><input type="number" min="0" max="${BORNES_PROFIL.capitalMax}" step="50" data-ligne-bourse="${echapper(x.nom)}" value="${actuel[i] || ""}" placeholder="0" aria-label="Montant déjà investi sur ${echapper(x.nom)}"><span>€</span></div></td>
      ${besoinPrix ? `<td class="m" data-th="Prix d'une part"><div class="saisie"><input type="number" min="0" max="${BORNES_PROFIL.capitalMax}" step="0.01" data-prix-etf="${echapper(x.nom)}" value="${prix[i] || ""}" placeholder="?" aria-label="Prix d'une part de ${echapper(x.nom)}"><span>€</span></div></td>` : ""}
      ${parC.map((c) => `<td class="m" data-th="${enteteCompte(c)}"><div>${celluleAchat(c, i)}</div></td>`).join("")}<td class="m" data-th="Après"><div>${eur(apres[i])}${totApres > 0 ? `<div class="small muted">${pct((100 * apres[i]) / totApres)}</div>` : ""}</div></td></tr>`).join("")}
    </tbody></table></div>
    <p class="note" style="margin:6px 0 0">« Tu as déjà » : la valeur de ce que tu possèdes sur cet ETF aujourd'hui (pas le prix d'une part). ${noteCompte}${restes.length ? ` Il restera ${restes.map((x) => `${eur(x.reste)} sur le ${NOM_COMPTE[x.c]}`).join(" et ")} : laisse-les sur le compte, ils serviront le mois prochain.` : ""}</p>
    <h3 style="margin:14px 0 6px;font-size:var(--t-l)">Exposition par devise${totApres > 0 ? " (après les achats)" : " (poids cibles)"}</h3>
    <div class="barre-devises" style="display:flex;height:12px;border-radius:6px;overflow:hidden;gap:2px">${devises.map(([d, v], i) => `<span title="${echapper(nomD(d))} : ${pct((100 * v) / totDev)}" style="flex:${v};background:var(${couleurs[i % couleurs.length]})"></span>`).join("")}</div>
    <ul class="legende-g" style="list-style:none;padding:0;margin:8px 0 0;display:flex;flex-wrap:wrap;gap:12px">${devises.map(([d, v], i) => `<li class="small"><span class="pastille" style="background:var(${couleurs[i % couleurs.length]})"></span>${echapper(nomD(d))} : <b>${pct((100 * v) / totDev)}</b></li>`).join("")}</ul>
    <details class="devises-etf" style="margin-top:10px"${expo.some((e) => !e) ? " open" : ""}><summary class="small"><b>Préciser l'exposition de chaque ETF</b> (en %, d'après sa fiche chez l'émetteur : « répartition géographique » ou « par devise »)</summary>
      <div class="table-wrap" style="margin-top:6px"><table><thead><tr><th>ETF</th>${DEVISES.map((d) => `<th class="m">${d === "Autres" ? "Autres" : d}</th>`).join("")}<th class="m">Total</th></tr></thead><tbody>
      ${L.map((x, i) => { const e = expo[i] ?? {}; const tot = DEVISES.reduce((t, d) => t + (Number(e[d]) || 0), 0);
        return `<tr><td>${echapper(x.nom)}</td>${DEVISES.map((d) => `<td class="m"><input type="number" min="0" max="100" step="1" style="width:64px" data-devise-etf="${echapper(x.nom)}" data-devise="${d}" value="${Number(e[d]) || ""}" placeholder="0" aria-label="${echapper(x.nom)} : part en ${d}"></td>`).join("")}<td class="m${Math.round(tot) !== 100 && tot > 0 ? " ecart-moins" : ""}">${tot ? `${Math.round(tot)} %` : "—"}</td></tr>`; }).join("")}
      </tbody></table></div>
      <p class="note" style="margin:6px 0 0">Valeurs proposées : celles de l'indice suivi (S&P 500 : 100 % dollar ; STOXX Europe 600 : environ la moitié en euros ; MSCI World : environ 70 % dollar). <button type="button" class="lien" id="devises-defaut">Revenir aux valeurs proposées</button></p>
    </details>
    <p class="note" style="margin:8px 0 0">Les ETF du PEA sont cotés en euros, mais les entreprises qu'ils contiennent gagnent de l'argent en dollars, en livres… Si le dollar baisse de 10 % face à l'euro, la partie américaine perd environ 10 % en euros (et gagne si le dollar monte). C'est normal pour un portefeuille mondial : sur le long terme, ces écarts se compensent en partie.</p></details>
  </section>`;
}
const resideEnFranceUI = () => (etat.profil.pays ?? "FR") === "FR";
const ACTIONS_DEBUTANT = 3; // actions affichées d'emblée en débutant
let niveauPlis = null;
let autresActionsOuvertes = false; // le <details> des autres actions reste ouvert d'un rendu à l'autre
suivrePlis($("#resultats"));
garderFocus($("#contenu"));
surveillerTableaux($("#contenu"));
collerPonctuation(document.body);
// Lien d'évitement : l'adresse désigne la vue affichée, elle ne doit donc pas changer
document.querySelector(".evitement").addEventListener("click", (e) => { e.preventDefault(); $("#contenu").focus(); });
$("#resultats").addEventListener("toggle", (e) => { if (e.target.id === "res-autres-actions") autresActionsOuvertes = e.target.open; }, true);

// Version débutant de « Répartition cible » : 3 familles (regroupement d'affichage, res.alloc n'est pas modifié)
function blocFamilles(res) {
  const DETAIL = { abri: "disponible tout de suite, sans risque de perte (livrets, apport de ton projet)", prudent: "évolue peu (assurance-vie, obligations, or)", dynamique: "fait grandir ton capital sur le long terme, avec des hauts et des bas (bourse, bitcoin, immobilier SCPI)" };
  const F = grouperAllocation(res.alloc).filter((f) => f.montant > 0.5);
  const parId = Object.fromEntries(F.map((f) => [f.id, f]));
  const segs = F.map((f) => `<div class="seg" role="img" tabindex="0" style="flex-grow:${f.montant};background:var(${COULEUR_FAMILLE[f.id]})" data-bulle="${echapper(`${f.libelle} · ${eur(f.montant)} · ${pct(f.part)}`)}" aria-label="${echapper(`${f.libelle} : ${eur(f.montant)}, ${pct(f.part)}`)}"></div>`).join("");
  return `
    <div class="chiffres">
      <div><b class="num">${eur(res.capital)}</b><span>capital</span></div>
      <div><b class="num">${eur(parId.abri?.montant ?? 0)}</b><span>à l'abri</span></div>
      <div><b class="num">${pct(parId.dynamique?.part ?? 0)}</b><span>en placements dynamiques</span></div>
    </div>
    ${F.length ? `<div class="barre" role="group" aria-label="Répartition cible en trois familles">${segs}</div>` : ""}
    <ul class="familles">${F.map((f) => `<li><span class="pastille" style="background:var(${COULEUR_FAMILLE[f.id]})"></span><span><b>${f.libelle}</b> · <b class="num">${eur(f.montant)}</b> (${pct(f.part)})<span class="small muted"> : ${DETAIL[f.id]}</span></span></li>`).join("")}</ul>`;
}

const nomEnveloppe = (id) => (id ? etat.brouillon.enveloppes[id]?.libelle ?? id : "⚠︎ aucun compte");
// Un mouvement du mois en toutes lettres (« Verser sur le PEA ») : plan du mois et accueil
export function libelleMouvement(m) { return mouvementEnPhrase(m, etat.brouillon); }
export function rendreResultats() {
  majBadgeAvances();
  let res, sim;
  try { sim = profilSimule(); res = analyser(etat.brouillon, sim.profil); }
  catch (e) {
    console.error(e);
    const msg = `<div class="erreur">Le plan ne peut pas être appliqué : ${echapper(e.message)}. Vérifie les réglages (au moins un palier est nécessaire).</div>`;
    $("#resultats").innerHTML = msg; $("#apercu").innerHTML = msg; return;
  }
  const plan = etat.brouillon;
  const niveau = niveauCourant(), deb = niveau === "debutant";
  etat.resultat = res;
  majAlertes(sim.futur ? undefined : res, !!sim.futur); // point central de recalcul : au démarrage et après chaque changement du profil ou du plan
  rendreArbitrageCredit();
  rendreScpi();
  rendreEquilibre();
  majClesProfil();
  if (!$("#vue-accueil").hidden) rendreAccueil();
  planifierResultatProfil();
  if (!$("#vue-ideale").hidden) rendreEpargneIdeale();
  const etranger = sim.futur ? 0 : consoliderEtrangers(etat.profil, tauxEffectifs(etat.profil, etat.tauxDuJour).taux).totalEUR;
  $("#total-capital").textContent = eur(res.capital);
  { const n = $("#total-capital-etranger"); if (n) { n.hidden = !(etranger > 0); n.textContent = etranger > 0 ? `dont ${eur(etranger)} à l'étranger` : ""; } }
  $("#total-capital-debutant").textContent = eur(res.capital);
  $("#total-capital-bas").textContent = eur(res.capital);
  const env = nomEnveloppe;
  const signe = (v) => (Math.abs(v) < 0.5 ? '<span class="muted">0 €</span>' : `<span class="${v > 0 ? "ecart-plus" : "ecart-moins"}">${v > 0 ? "+" : "−"}${eur(Math.abs(v))}</span>`);

  const comptes = res.reeq.comptes.map((l) => `<tr><td>${lienFiche(plan.enveloppes[l.enveloppe]?.fiche, env(l.enveloppe)) || env(l.enveloppe)}<div class="statut-compte">${texteLie(l.texte, plan.enveloppes[l.enveloppe]?.fiche)}</div></td>
    <td class="m" data-label="Actuel">${eur(l.actuel)}</td><td class="m" data-label="Cible">${eur(l.cible)}</td><td class="m" data-label="Écart">${signe(l.ecart)}</td></tr>`).join("");
  const eq = res.reeq.moisEquilibre;
  const toutOk = res.reeq.comptes.every((l) => l.statut === "ok");
  const eqTexte = toutOk ? "Les placements sont à l'équilibre." : eq == null ? "Équilibre non atteint en 10 ans avec ces réglages." : eq <= 1 ? "Équilibre atteint dès ce mois-ci." : `Équilibre atteint en environ ${eq} mois.`;
  const ordreMvt = (m) => (m.sens === "versement" ? 1 : 0); // opérations ponctuelles d'abord, versements ensuite (tri stable)
  const mouvementsMois = regrouperFacultatifs(res.mouvements, niveau, plan); // Débutant : or et bitcoin en une ligne facultative
  const mouvementsTries = [...mouvementsMois].sort((a, b) => ordreMvt(a) - ordreMvt(b));
  const aRetraits = mouvementsTries.some((m) => m.sens === "retrait");
  const verseMax = Math.max(1, ...mouvementsMois.filter((m) => m.sens === "versement").map((m) => m.montant));
  // Une ligne par mouvement : le compte, la condition éventuelle et le montant ; toucher la ligne ouvre l'explication
  const noteDe = (x) => (x.note ? texteAuNiveau({ texte: x.note, horsNiveau: x.horsNiveau }, niveau) : ""), estBitcoin = (x) => plan.enveloppes[x.enveloppe]?.fiche === "bitcoin"; // sa condition d'achat se lit sans clic
  const detailFacultatif = (x) => `<p><b>${echapper(env(x.enveloppe))} : ${eur(x.montant)}</b></p>${x.note && !estBitcoin(x) ? `<p>${echapper(noteDe(x))}</p>` : ""}${contenuPourquoi(x.pourquoi)}<p class="fiche">${lienFiche(plan.enveloppes[x.enveloppe].fiche)}</p>`;
  const ligneMvt = (m) => {
    const verse = m.sens === "versement", note = m.parts ? [AVERTISSEMENT_FACULTATIF, ...new Set(m.parts.filter(estBitcoin).map(noteDe))].join(" ").trim() : m.note ? texteAuNiveau({ texte: m.note, horsNiveau: m.horsNiveau }, niveau) : "", fiche = plan.enveloppes[m.enveloppe]?.fiche;
    const tete = `<span class="mvt-nom">${echapper(m.libelle ?? (verse ? env(m.enveloppe) : libelleMouvement(m)))}</span><b class="num mvt-montant ${m.sens === "retrait" ? "ecart-moins" : verse ? "ecart-plus" : ""}">${m.sens === "retrait" ? "−" : verse ? "+" : "⇄ "}${eur(m.montant)}</b>`
      + (note ? `<span class="mvt-note">${echapper(note)}</span>` : "") + (verse ? `<span class="mvt-part" aria-hidden="true"><i style="width:${((100 * m.montant) / verseMax).toFixed(1)}%"></i></span>` : "");
    const detail = m.parts ? m.parts.map(detailFacultatif).join("") : contenuPourquoi(m.pourquoi) + (fiche && FICHES[fiche] ? `<p class="fiche">${lienFiche(fiche)}</p>` : "");
    // Vente groupée ou transfert : une opération par an. Marquée faite, elle n'est plus proposée avant 12 mois
    const fait = m.annuel || m.transfert ? `<button type="button" class="mvt-fait" data-vente-faite="${m.transfert ? cleTransfert(m.enveloppe) : m.enveloppe}" aria-label="${m.transfert ? "Transfert fait" : "Vente faite"} : ${echapper(env(m.enveloppe))}">${m.transfert ? "Transfert fait" : "Vente faite"}</button>` : "";
    return `<li>${detail ? `<details class="mvt"><summary>${tete}</summary><div class="mvt-detail">${detail}</div></details>` : `<div class="mvt">${tete}</div>`}${fait}</li>`;
  };
  const groupeMvts = (titreGroupe, L) => (L.length ? `<h3 class="mvts-titre">${titreGroupe}</h3><ul class="mvts">${L.map(ligneMvt).join("")}</ul>` : "");
  const versements = mouvementsTries.filter((m) => m.sens === "versement"), deplacements = mouvementsTries.filter((m) => m.sens !== "versement");
  const mvts = groupeMvts("D'abord, déplacer", deplacements) + groupeMvts(deplacements.length ? "Puis, verser sur" : "Verser sur", versements);
  const dejaFaites = ventesFaites(plan, res.profil).map((x) => `<li><span>${echapper(env(x.enveloppe))} : ${x.transfert ? "transfert fait" : "vente de l'année faite"} en ${x.faite}, ${x.transfert ? "le suivant" : "la suivante"} à partir de ${x.suivante}.</span> <button type="button" class="lien" data-vente-annuler="${x.cle}" aria-label="Annuler ${x.transfert ? "le transfert" : "la vente"} : ${echapper(env(x.enveloppe))}">Annuler</button></li>`).join("");
  const sommeMvt = (sens) => res.mouvements.filter((m) => m.sens === sens).reduce((s, m) => s + m.montant, 0);
  const bilanMvts = (() => {
    if (!aRetraits) return `${eur(res.profil.epargneMensuelle)} d'épargne du mois.`;
    const E = res.profil.epargneMensuelle, R = sommeMvt("retrait"), V = sommeMvt("versement");
    return Math.abs(V - (E + R)) <= 1
      ? `${eur(E)} d'épargne du mois et ${eur(R)} retirés ou vendus.`
      : `Épargne du mois ${eur(E)} · retraits et ventes ${eur(R)} · versements ${eur(V)}.`;
  })();
  const boutonNiveau = (c) => { const n = niveauAProposer(c, niveau); return n ? ` <button type="button" class="lien" data-aller-niveau="${n}">Passer en ${INFOS_NIVEAUX[n].nom}</button>` : ""; };
  const item = (c) => `<li><span>${texteLie(texteAuNiveau(c, niveau))}${boutonNiveau(c)}</span>${blocPourquoi(c.pourquoi)}${c.fiche && FICHES[c.fiche] ? `<span class="fiche small">${lienFiche(c.fiche, `Fiche ${FICHES[c.fiche].replace(/ \(.*\)$/, "")}`)}</span>` : ""}</li>`;
  // Piste : une phrase d'abord ; la suite, le « pourquoi » et le changement de niveau sont dans « En savoir plus »
  const piste = (c) => {
    const d = decouperPiste(texteAuNiveau(c, niveau)), plus = (d.reste ? `<p>${texteLie(d.reste)}</p>` : "") + boutonNiveau(c) + contenuPourquoi(c.pourquoi);
    return `<li><div class="piste">${d.titre ? `<b class="piste-titre">${texteLie(d.titre)}</b>` : ""}${d.phrase ? `<span>${texteLie(d.phrase)}</span>` : ""}${d.points.length ? `<ul>${d.points.map((x) => `<li>${texteLie(x)}</li>`).join("")}</ul>` : ""}</div>`
      + (plus ? `<details class="pourquoi piste-plus"><summary>En savoir plus</summary>${plus}</details>` : "")
      + (c.fiche && FICHES[c.fiche] ? `<span class="fiche small">${lienFiche(c.fiche, `Fiche ${FICHES[c.fiche].replace(/ \(.*\)$/, "")}`)}</span>` : "") + "</li>";
  };
  const parNiveau = (n) => res.consignes.filter((c) => c.niveau === n);
  const aFaire = parNiveau("action"), alertes = parNiveau("alerte"), infos = parNiveau("info");
  const titre = (t, n) => `<h2 class="compte-titre">${t} <span class="compteur">${n}</span></h2>`;
  // Débutant : les 3 premières actions (déjà triées par importance), les autres dans un <details>
  const liste = (L, debut = 0) => `<ol class="a-faire"${debut ? ` style="counter-reset: af ${debut}"` : ""}>${L.map(piste).join("")}</ol>`;
  const reste = aFaire.length - ACTIONS_DEBUTANT;
  const aFaireHTML = !aFaire.length ? '<p class="muted small" style="margin:10px 0 0">Rien à faire de particulier : continue les versements du mois.</p>'
    : reste > 0
      ? `${liste(aFaire.slice(0, ACTIONS_DEBUTANT))}<details class="autres-actions" id="res-autres-actions"${autresActionsOuvertes ? " open" : ""}><summary>${reste > 1 ? `Voir les ${reste} autres pistes` : "Voir l'autre piste"}</summary>${liste(aFaire.slice(ACTIONS_DEBUTANT), ACTIONS_DEBUTANT)}</details>`
      : liste(aFaire);

  const nomProfil = proches.courant.col === "exemple" ? "Exemple" : docCourant()?.nom ?? "";
  const F = sim.futur;
  const bandeauFutur = F && visible("avance", niveau) ? `<div class="bandeau" id="res-futur" data-min="avance"><b>Situation simulée à ${res.profil.agePrincipal ?? res.profil.age} ans${F.annees ? `, dans ${F.annees} an(s)` : ""}</b> : capital ${eur(F.capital)} (${F.estime.capital ? "estimé en suivant le plan, rendements moyens" : "saisi"}), salaire ${eur(res.profil.salaireNetMensuel)} par mois${F.estime.salaire ? " (estimé)" : ""}, épargne ${eur(res.profil.epargneMensuelle)} par mois${F.estime.epargne ? " (estimée)" : ""}.${F.achatAvant ? " L'achat de la résidence, prévu avant cet âge, n'est pas pris en compte." : ""} Les résultats ci-dessous concernent cette situation future, pas celle d'aujourd'hui.</div>` : "";
  etat.futur = F;
  const p = res.profil;
  const rythme = siNiveau("avance", () => blocRythme(res));
  // Débutant : une ligne à la place du détail « exemple d'achats ce mois-ci » (visible seulement si le plan investit en bourse)
  const ligneBourseDebutant = (res.alloc.bourse ?? 0) > 0.5 ? `<section class="panneau" id="res-bourse-debutant" data-seul="debutant"><p class="note" style="margin:0">Pour la partie bourse, le plan retient des ETF à bas frais (exemples) : voir la ${lienFiche("pea", "fiche PEA")}.</p></section>` : "";
  const infosReplies = matchMedia("(max-width: 980px)").matches; // sur grand écran, « Bon à savoir » a sa propre colonne (.grille-res)
  const colDroite = (alertes.length ? `<section class="panneau attention">${titre("Attention", alertes.length)}<ul class="infos">${alertes.map(item).join("")}</ul></section>` : "")
    + siNiveau("intermediaire", () => `<section class="panneau" id="res-infos" data-min="intermediaire">${infosReplies ? ouvrirPli("res-infos", "Bon à savoir", `${infos.length} point${infos.length > 1 ? "s" : ""}`) : titre("Bon à savoir", infos.length)}
          ${infos.length ? `<ul class="infos">${infos.map(item).join("")}</ul>` : '<p class="muted small" style="margin:10px 0 0">Rien de plus à signaler.</p>'}${infosReplies ? "</details>" : ""}</section>`);
  $("#resultats").innerHTML = `
    <div class="etape" style="margin:0"><p><b>Étape 2 sur 4.</b> Ton mois d'abord, puis les pistes à étudier.</p></div>
    ${exempleAffiche() ? `<div class="cta-decouverte" id="res-exemple"><p><b>Ceci est un profil d'exemple, pas le tien.</b></p><button type="button" class="principal" id="btn-exemple-decouverte">Mon plan en 5 questions</button></div>` : ""}
    ${bandeauFutur}
    <div class="grille-res${colDroite ? "" : " une-colonne"}">
      <div class="pile">
        <section class="panneau" id="res-mois"><h2>Ce mois-ci</h2>
          ${versements.length ? `<p class="ac-total"><b class="num">${eur(sommeMvt("versement"))}</b><span>à placer</span></p>` : ""}
          <p class="note" style="margin:2px 0 0">${bilanMvts ? `<span id="res-bilan-mvts">${bilanMvts}</span> ` : ""}Exemple calculé par le plan pour rapprocher chaque compte de sa cible : à adapter à ta situation.</p>
          ${mvts || '<p class="muted" style="margin:10px 0 0">Aucun mouvement ce mois-ci.</p>'}
          ${dejaFaites ? `<div id="res-ventes-faites"><ul class="note points">${dejaFaites}</ul><p class="note" style="margin:4px 0 0">Pense à noter tes nouveaux soldes dans « ${nomVue(niveau === "debutant" ? "profil" : "suivi", niveau)} » : le plan part d'eux.</p></div>` : ""}</section>
        <section class="panneau" id="res-pistes">${titre("À étudier", aFaire.length)}
          <p class="note" style="margin:4px 0 0">Calculées par les règles du plan, de la plus importante à la moins urgente. Ce ne sont pas des recommandations personnalisées : à toi de décider.</p>
          ${aFaireHTML}
          ${aFaire.length ? '<p class="note" style="margin:8px 0 0">Les mots soulignés en pointillé mènent à leur fiche.</p>' : ""}</section>
        <section class="panneau" id="res-repartition"><h2>Répartition cible</h2><p class="note" style="margin:4px 0 0">${deb ? "Comment le plan répartit ton capital en trois familles : l'argent à l'abri pour les imprévus et tes projets, une part prudente qui bouge peu, et une part dynamique pour le long terme." : "Comment le plan répartit ton capital entre les grandes familles de placements."}</p>${deb ? blocFamilles(res) : blocAllocation(res)}</section>
        ${siNiveau("intermediaire", () => `<section class="panneau" id="res-montants" data-min="intermediaire">${ouvrirPli("res-montants", "Montant visé sur chaque compte", toutOk ? "À l'équilibre" : eq == null ? "Plus de 10 ans" : eq <= 1 ? "Équilibre ce mois-ci" : `Équilibre dans ${dureeTexte(eq)}`)}<p class="note" style="margin:4px 0 8px">${eqTexte} L'argent déjà placé reste sur son compte quand le plan l'autorise ; l'épargne du mois comble les manques et les excédents sont déplacés petit à petit.</p>
          ${rythme ? `<div id="res-rythme" data-min="avance">${rythme}</div>` : ""}
          <div class="table-wrap"><table class="table-cartes"><thead><tr><th>Compte</th><th class="m">Actuel</th><th class="m">Cible</th><th class="m">Écart</th></tr></thead><tbody>${comptes}</tbody></table></div></details></section>`)}
        ${siNiveau("avance", () => blocExpositionChange())}
        ${deb ? ligneBourseDebutant : siNiveau("intermediaire", () => blocPocheBourse(res))}
        <div class="panneau entete-res">
          <div class="qui-res"><b>${echapper(nomProfil || "Profil")}</b><span class="small muted">${p.agePrincipal ?? p.age} ans · ${eur(res.capital)} placés · ${eur(p.epargneMensuelle)} d'épargne par mois<span id="res-profil-risque" data-min="intermediaire"> · profil ${echapper(profilRisque(plan, p).libelle ?? "")}</span></span></div>
          <div class="ligne-actions"><a class="bouton" href="#mon-profil">Modifier mon profil</a><button type="button" id="btn-recap">Télécharger le récapitulatif</button></div>
          ${recapMessage ? `<p class="small muted" style="margin:0;flex-basis:100%">${echapper(recapMessage)}</p>` : ""}
        </div>
        <div class="etape" style="margin:0"><a class="bouton" href="#mon-profil">← ${nomVue("profil", niveauCourant())}</a><a class="bouton principal" href="#trajectoire">Étape 3 : ${suiteVue("trajectoire", niveauCourant())} →</a></div>
      </div>
      ${colDroite ? `<div class="pile">${colDroite}</div>` : ""}
    </div>`;
  if (!$("#vue-fiches").hidden) rendreFiches();
  if (!$("#vue-suivi").hidden) rendreSuivi();
  $("#apercu").innerHTML = `<h2>Aperçu en direct</h2><p class="note" style="margin:2px 0 10px">Profil choisi dans « Mon profil » : ${res.profil.age} ans, ${eur(res.capital)} placés.</p>${blocAllocation(res, true)}`;
}

// « Pourquoi ? » sous une action du plan : la règle pour tous, les chiffres, le calcul et la source dès Intermédiaire.
// Les montants passent par eur() : le mode discrétion les masque comme le reste de la vue.
function blocPourquoi(P) { const c = contenuPourquoi(P); return c && `<details class="pourquoi"><summary>Pourquoi ?</summary>${c}</details>`; }
function contenuPourquoi(P) {
  if (!P?.regle) return "";
  const valeur = (x) => (x.format === "eur" ? eur(x.valeur) : x.format === "pct" ? pct(x.valeur) : x.format === "mois" ? dureeTexte(x.valeur) : String(x.valeur));
  const S = P.source ?? {};
  const source = [S.fiche && FICHES[S.fiche] ? lienFiche(S.fiche) : "", S.article ? echapper(S.article) : "", S.reglage ? echapper(S.reglage) : ""].filter(Boolean).join(" · ");
  const detail = siNiveau("intermediaire", () => `<div class="pourquoi-detail" data-min="intermediaire">`
    + `<ul>${P.entrees.map((x) => `<li>${echapper(x.libelle)} : <b>${echapper(valeur(x))}</b></li>`).join("")}</ul>`
    + `<p class="pourquoi-calcul"><b>Calcul :</b> ${echapper(P.calcul)}</p>`
    + (source ? `<p class="muted">Source : ${source}</p>` : "") + "</div>");
  return `<p>${texteLie(P.regle)}</p>${detail}`;
}

// Rythme du rééquilibrage : automatique (selon les montants) ou choisi
function blocRythme(res) {
  const R = res.reeq;
  if (!(R.aDeplacer > 0.5)) return "";
  const choix = String(etat.profil.rythmeReequilibrage ?? "");
  const options = [["", `Automatique (${dureeTexte(R.dureeAuto)})`], ["12", "Sur 1 an"], ["24", "Sur 2 ans"], ["36", "Sur 3 ans"], ["60", "Sur 5 ans"]];
  const parMois = R.aDeplacer / R.duree;
  return `<div class="test-age" style="margin:0 0 10px">
    <label for="rythme" class="small"><b>Rythme du rééquilibrage</b></label>
    <select id="rythme" style="width:auto">${options.map(([v, l]) => `<option value="${v}" ${v === choix ? "selected" : ""}>${l}</option>`).join("")}</select>
    <span class="small muted">${eur(R.aDeplacer)} à déplacer entre comptes sur ${dureeTexte(R.duree)}${R.automatique ? ` (en automatique, pas plus que ton épargne du mois en moyenne, entre 1 et 5 ans)` : ""}. Les livrets et les arbitrages d'assurance-vie (gratuits) se font chaque mois ; les comptes où une vente coûte des frais (PEA, compte-titres, crypto, SCPI) sont vendus en une fois par an, et pas du tout pour un petit excédent. L'or physique n'est jamais revendu. Plus c'est long, plus c'est doux, mais plus tes placements restent longtemps loin de la cible.</span>
  </div>`;
}
$("#resultats").addEventListener("change", (e) => {
  if (e.target.id !== "rythme") return;
  etat.profil.rythmeReequilibrage = e.target.value;
  memo.set("profil-v2", etat.profil);
  rendreResultats();
  planifierSauvegardeProfil();
});

// Téléchargement unique : API « downloads » de l'hôte si elle existe, sinon Blob + <a download> (localhost, Cloudflare Pages)
export async function telechargerFichier(fichier, blob) {
  if (etat.downloads) { await etat.downloads.save({ filename: fichier, data: blob }); return; }
  const a = document.createElement("a");
  const url = URL.createObjectURL(blob);
  a.href = url; a.download = fichier;
  document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 2000);
}
// Récapitulatif téléchargeable
let recapMessage = "";
export function slug(s) { return (s || "profil").normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, ""); }
$("#resultats").addEventListener("click", async (e) => {
  if (e.target.id === "btn-exemple-decouverte") { ouvrirDecouverte(); return; }
  if (e.target.id !== "btn-recap") return;
  const bouton = e.target; bouton.disabled = true; bouton.textContent = "Préparation…";
  try {
    const plan = etat.brouillon, res = etat.resultat;
    let nom = proches.courant.col === "exemple" ? "Exemple" : docCourant()?.nom ?? "Profil";
    if (etat.futur) nom += ` · simulation à ${res.profil.agePrincipal ?? res.profil.age} ans`;
    const proj = projeter(plan, profilPourMoteur(), { inclureAchat: true });
    const { suivi } = suiviCourant();
    const echeances = [...echeancesProfil(plan, profilPourMoteur(), { releves: suivi?.releves ?? [] }), ...echeancesGenerales(plan)].sort((a, b) => a.date - b.date);
    const planDate = etat.source === "partage" && etat.majLe ? new Date(etat.majLe).toLocaleDateString("fr-FR", { day: "numeric", month: "long", year: "numeric" }) : null;
    const html = genererRecapHTML({ plan, nom, profil: res.profil, res, proj, echeances, fiches: CONTENU_FICHES, planDate, niveau: niveauCourant(), niveauNom: INFOS_NIVEAUX[niveauCourant()].nom, tauxDuJour: etat.tauxDuJour });
    const d = new Date();
    await telechargerFichier(`plan-action-${slug(nom)}-${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}.html`, new Blob([html], { type: "text/html" }));
    confirmer("Récapitulatif téléchargé");
    recapMessage = "Fichier enregistré : ouvre-le dans un navigateur, puis « Imprimer ou enregistrer en PDF ».";
  } catch (err) {
    recapMessage = err?.code === "declined" ? "Téléchargement annulé." : `Téléchargement impossible ici (${err?.code ?? err?.message ?? "erreur"}).`;
  }
  rendreResultats();
});

// Bulle des valeurs (segments de la barre, colonnes des graphiques) : à la souris, au doigt (glisser d'un âge à l'autre) et au clavier.
// `mode` : "souris", "doigt" (bulle au-dessus du doigt, gardée quand il se lève) ou "clavier" (dite aux lecteurs d'écran).
let modeBulle = null;
function cacherBulle() {
  modeBulle = null; $("#bulle").hidden = true;
  document.querySelectorAll("line.curseur").forEach((c) => c.setAttribute("visibility", "hidden"));
}
function placerBulle(x, y) {
  const b = $("#bulle"), l = b.offsetWidth, h = b.offsetHeight, marge = modeBulle === "doigt" ? 28 : 14;
  const dessus = y - h - marge, dessous = y + marge;
  const haut = modeBulle === "doigt" ? (dessus >= 8 ? dessus : dessous) : (dessous + h <= window.innerHeight - 8 ? dessous : dessus);
  b.style.left = `${Math.max(8, Math.min(modeBulle === "doigt" ? x - l / 2 : x + 12, window.innerWidth - l - 8))}px`;
  b.style.top = `${Math.max(8, Math.min(haut, window.innerHeight - h - 8))}px`;
}
function montrerBulle(s, mode, x, y) {
  const b = $("#bulle");
  if (modeBulle !== mode || s.dataset.bulle !== b.dataset.source || b.hidden) {
    cacherBulle(); modeBulle = mode;
    if (mode === "clavier") b.setAttribute("aria-live", "polite"); else b.removeAttribute("aria-live");
    b.hidden = false; b.dataset.source = s.dataset.bulle; b.textContent = s.dataset.bulle;
    const curseur = s.dataset.curseur && document.getElementById(s.dataset.curseur);
    if (s.dataset.x && curseur) { curseur.setAttribute("x1", s.dataset.x); curseur.setAttribute("x2", s.dataset.x); curseur.setAttribute("visibility", "visible"); }
  }
  placerBulle(x, y);
}
/** Colonne du graphique la plus proche de l'abscisse x (en pixels de l'écran) : le doigt n'a pas à viser juste. */
function colonneProche(svg, x) {
  let mieux = null, ecart = Infinity;
  for (const c of svg.querySelectorAll("rect[data-bulle]")) {
    const r = c.getBoundingClientRect(), d = Math.abs(x - (r.left + r.right) / 2);
    if (d < ecart) { ecart = d; mieux = c; }
  }
  return mieux;
}
const graphiqueDe = (e) => { const g = e.target.closest?.("svg.graphe"); return g?.querySelector("rect[data-bulle]") ? g : null; };
document.addEventListener("pointerover", (e) => {
  const doigt = e.pointerType === "touch", g = doigt && graphiqueDe(e);
  const s = g ? colonneProche(g, e.clientX) : e.target.closest?.("[data-bulle]");
  if (s) montrerBulle(s, doigt ? "doigt" : "souris", e.clientX, e.clientY); else cacherBulle();
});
document.addEventListener("pointermove", (e) => {
  if ($("#bulle").hidden || modeBulle === "clavier") return;
  const g = e.pointerType === "touch" && graphiqueDe(e), s = g && colonneProche(g, e.clientX);
  if (s) montrerBulle(s, "doigt", e.clientX, e.clientY); else placerBulle(e.clientX, e.clientY);
});
addEventListener("hashchange", cacherBulle);
document.addEventListener("pointercancel", cacherBulle); // le geste est devenu un défilement de la page
addEventListener("scroll", () => { if (modeBulle && modeBulle !== "clavier") cacherBulle(); }, { passive: true });
document.addEventListener("focusin", (e) => {
  const s = e.target.closest?.(".seg");
  if (s) { const r = s.getBoundingClientRect(); montrerBulle(s, "clavier", r.left, r.bottom); }
  else if (modeBulle === "clavier") cacherBulle();
});
document.addEventListener("focusout", () => { if (modeBulle === "clavier") cacherBulle(); });
document.addEventListener("keydown", (e) => {
  if (e.key === "Escape") { cacherBulle(); return; }
  const g = document.activeElement?.matches?.("svg.graphe") ? graphiqueDe(e) : null; if (!g || e.metaKey || e.ctrlKey || e.altKey) return;
  const L = [...g.querySelectorAll("rect[data-bulle]")], i = L.findIndex((c) => modeBulle === "clavier" && c.dataset.bulle === $("#bulle").dataset.source);
  const n = { ArrowRight: i + 1, ArrowLeft: i < 0 ? L.length - 1 : i - 1, Home: 0, End: L.length - 1 }[e.key]; if (n === undefined) return;
  e.preventDefault();
  const s = L[Math.max(0, Math.min(n, L.length - 1))], r = s.getBoundingClientRect(); montrerBulle(s, "clavier", r.left, r.top);
});

// Détail qu'on vient d'ouvrir : il apparaît en douceur (pas à chaque recalcul de la page)
document.addEventListener("click", (e) => {
  const d = e.target.closest?.("summary")?.parentElement; if (!d || d.open) return;
  d.classList.add("s-ouvre"); setTimeout(() => d.classList.remove("s-ouvre"), 300);
});

// ---------------------------------------------------------------- trajectoire

export function cadre(ages, ymax) {
  const { W, H, g, d, h, b } = GEOM;
  const x = (i) => g + (i * (W - g - d)) / Math.max(1, ages.length - 1);
  const y = (v) => H - b - (Math.max(0, v) * (H - b - h)) / ymax;
  let s = "";
  for (let k = 0; k <= 4; k++) {
    const v = (ymax * k) / 4;
    s += `<line class="grille-l" x1="${g}" x2="${W - d}" y1="${y(v)}" y2="${y(v)}"/><text x="${g - 8}" y="${y(v) + 4}" text-anchor="end">${graduation(v)}</text>`;
  }
  ages.forEach((a, i) => { const t = repereAge(ages, i); if (t) s += `<text x="${x(i)}" y="${H - 9}" text-anchor="middle">${t}</text>`; });
  s += `<line class="axe" x1="${g}" x2="${W - d}" y1="${H - b}" y2="${H - b}"/>`;
  return { x, y, s };
}
export function colonnesSurvol(ages, x, bulle, idCurseur) {
  const { W, H, g, d, h, b } = GEOM;
  const l = (W - g - d) / Math.max(1, ages.length - 1);
  return `<line id="${idCurseur}" class="curseur" x1="0" x2="0" y1="${h}" y2="${H - b}" stroke="var(--faint)" stroke-width="1" visibility="hidden"/>` +
    ages.map((a, i) => `<rect x="${x(i) - l / 2}" y="${h}" width="${l}" height="${H - b - h}" fill="transparent" data-x="${x(i)}" data-curseur="${idCurseur}" data-bulle="${echapper(bulle(i))}"/>`).join("");
}
// Maximum de l'axe : 4 graduations « rondes »
export function echelle(v) {
  const brut = Math.max(1, v * 1.04) / 4, mag = Math.pow(10, Math.floor(Math.log10(brut)));
  const pas = [1, 1.5, 2, 2.5, 3, 4, 5, 6, 8, 10].map((k) => k * mag).find((x) => x >= brut);
  return pas * 4;
}

monterTrajectoire(); // écouteurs de l'onglet Trajectoire (vues/trajectoire.js), attachés à cet endroit comme avant le découpage
// Poche bourse : valeurs des ETF et montant du mois (recalcul quand on quitte le champ)
$("#resultats").addEventListener("change", (e) => {
  const t = e.target;
  // Saisie refusée (négative, illisible…) : rien n'est écrit, le message reste sous le champ jusqu'à correction
  if (t.type === "number" && (t.dataset.ligneBourse || t.dataset.prixEtf || t.dataset.deviseEtf || t.id === "dca-montant")
    && lireSaisieNumerique(t, { vide: t.id === "dca-montant" ? null : 0 }) === undefined) return;
  if (t.dataset.ligneBourse) { etat.profil.lignesBourse ??= {}; etat.profil.lignesBourse[t.dataset.ligneBourse] = t.value === "" ? 0 : Number(t.value); memo.set("profil-v2", etat.profil); planifierSauvegardeProfil(); rendreResultats(); }
  else if (t.id === "dca-montant") { montantDCA = t.value === "" ? null : Number(t.value); rendreResultats(); }
  else if (t.dataset.prixEtf) { etat.profil.prixETF ??= {}; etat.profil.prixETF[t.dataset.prixEtf] = t.value === "" ? 0 : Number(t.value); memo.set("profil-v2", etat.profil); planifierSauvegardeProfil(); rendreResultats(); }
  else if (t.dataset.deviseEtf) {
    const nom = t.dataset.deviseEtf, L = (etat.brouillon.investissementBourse ?? []).find((x) => x.nom === nom);
    etat.profil.devisesBourse ??= {};
    const cur = etat.profil.devisesBourse[nom] ?? { ...(L ? devisesParDefaut(L) ?? {} : {}) };
    cur[t.dataset.devise] = t.value === "" ? 0 : Number(t.value);
    etat.profil.devisesBourse[nom] = cur;
    memo.set("profil-v2", etat.profil); planifierSauvegardeProfil(); rendreResultats();
    const d = document.querySelector("#poche-bourse details.devises-etf"); if (d) d.open = true;
  }
});
$("#resultats").addEventListener("click", (e) => {
  const vente = e.target.dataset?.venteFaite, annulee = e.target.dataset?.venteAnnuler;
  if (vente || annulee) {
    const d = new Date(), V = { ...(etat.profil.ventesGroupees ?? {}) };
    if (vente) V[vente] = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}`; else delete V[annulee];
    etat.profil.ventesGroupees = V;
    memo.set("profil-v2", etat.profil); planifierSauvegardeProfil(); rendreResultats();
    confirmer(vente ? "Noté : plus proposé avant 12 mois" : "Annulé : l'opération est proposée à nouveau");
    return;
  }
  if (e.target.id === "dca-auto") { montantDCA = null; rendreResultats(); }
  if (e.target.id === "devises-defaut") { delete etat.profil.devisesBourse; memo.set("profil-v2", etat.profil); planifierSauvegardeProfil(); rendreResultats(); const d = document.querySelector("#poche-bourse details.devises-etf"); if (d) d.open = true; }
});
document.addEventListener("profil:change", () => { if (montantDCA != null) { montantDCA = null; rendreResultats(); } }); // montant saisi pour un profil : jamais repris pour un autre
// ---------------------------------------------------------------- retraite
monterRetraite(); // écouteurs de l'onglet Retraite (vues/retraite.js), attachés à cet endroit comme avant le découpage
// PER et PEA pour un même effort de 100 € par mois pendant n ans à 6 % par an, sortie en capital
// tauxEffectif : taux réel d'économie d'impôt du versement (économie exacte ÷ versement) ; à défaut, la tranche
export function comparerPERPEA(tmi, tret, n = 20, tauxEffectif = tmi) {
  const r = 0.06 / 12, F = (Math.pow(1 + r, 12 * n) - 1) / r;
  const taux = Number.isFinite(Number(tauxEffectif)) ? Math.min(Math.max(Number(tauxEffectif), 0), 90) : tmi;
  const m = 100 / (1 - taux / 100), cap = m * F, verse = m * 12 * n;
  const per = cap - (verse * tret) / 100 - (cap - verse) * (PFU / 100);
  const capE = 100 * F, pea = capE - (capE - 1200 * n) * (PRELEVEMENTS.PS_CAPITAL / 100);
  return { per, pea, gain: 100 * (per / pea - 1) };
}
monterDonnees(); // export et import .json (ui/donnees.js), posés à cet endroit comme avant le découpage
monterSynchro(); // synchronisation (ui/synchro.js), posée à cet endroit comme avant le découpage
// ---------------------------------------------------------------- mode discrétion
// Remplace les montants en euros par •••• (les pourcentages restent visibles), pour montrer son profil à quelqu'un
let discret = false;
// Registre des originaux (réversibilité) : nœud texte -> { original, masque } ; élément -> { [attribut]: { original, masque } }
const originaux = new Map();
const ATTRIBUTS_DISCRETS = ["title", "data-bulle", "aria-label", "placeholder"];
const SANS_MASQUE = /^(SCRIPT|STYLE|TEXTAREA|INPUT)$/;
function elaguerOriginaux() {
  if (originaux.size <= 5000) return;
  for (const n of [...originaux.keys()]) if (!n.isConnected) originaux.delete(n);
}
function masquerNoeudTexte(n) {
  const v = n.nodeValue;
  if (!contientMontant(v) || SANS_MASQUE.test(n.parentNode?.nodeName ?? "")) return;
  // Messages d'erreur des champs : ils ne citent que des bornes génériques (« 0 € ou plus »), jamais un montant de l'utilisateur
  if (n.parentNode?.closest?.(".erreur-champ")) return;
  // Si le nœud était déjà masqué et que la valeur diffère du masque, l'app l'a réécrit : la valeur actuelle est le nouvel original
  const masque = masquerTexte(v);
  n.nodeValue = masque;
  originaux.set(n, { original: v, masque });
  elaguerOriginaux();
}
function masquerAttribut(el, nom) {
  if (!el?.hasAttribute?.(nom)) return;
  const v = el.getAttribute(nom);
  if (!contientMontant(v)) return;
  const masque = masquerTexte(v);
  el.setAttribute(nom, masque);
  const entree = originaux.get(el) ?? {};
  entree[nom] = { original: v, masque };
  originaux.set(el, entree);
  elaguerOriginaux();
}
function masquerDans(racine) {
  if (!racine) return;
  if (racine.nodeType === 3) { masquerNoeudTexte(racine); return; }
  if (racine.nodeType !== 1) return;
  if (!SANS_MASQUE.test(racine.nodeName)) {
    const w = document.createTreeWalker(racine, NodeFilter.SHOW_TEXT);
    const noeuds = []; while (w.nextNode()) noeuds.push(w.currentNode);
    for (const n of noeuds) masquerNoeudTexte(n);
  }
  // Infobulles, bulles de survol des graphiques, lecteurs d'écran, placeholders
  const selecteur = ATTRIBUTS_DISCRETS.map((a) => `[${a}]`).join(",");
  for (const el of [racine, ...racine.querySelectorAll(selecteur)]) for (const nom of ATTRIBUTS_DISCRETS) masquerAttribut(el, nom);
}
function restaurerOriginaux() {
  for (const [cle, e] of originaux) {
    if (cle.nodeType === 3) { if (cle.nodeValue === e.masque) cle.nodeValue = e.original; continue; }
    for (const [nom, x] of Object.entries(e)) if (cle.getAttribute(nom) === x.masque) cle.setAttribute(nom, x.original);
  }
  originaux.clear();
}
const OPTIONS_OBSERVATEUR_DISCRET = { childList: true, subtree: true, characterData: true, attributes: true, attributeFilter: ATTRIBUTS_DISCRETS };
const observateurDiscret = new MutationObserver((ms) => {
  for (const m of ms) {
    if (m.type === "characterData") { if (m.target.nodeType === 3) masquerNoeudTexte(m.target); }
    else if (m.type === "attributes") masquerAttribut(m.target, m.attributeName);
    else m.addedNodes.forEach(masquerDans);
  }
});
function appliquerDiscret(on) {
  discret = on;
  document.documentElement.classList.toggle("discret", on);
  const b = $("#btn-discret"); b.setAttribute("aria-pressed", String(on)); changerIcone(b, on ? "oeil-barre" : "oeil"); b.querySelector(".txt").textContent = ` ${on ? "Afficher" : "Masquer"} les montants`;
  memo.set("discret", on);
  if (on) { masquerDans(document.body); observateurDiscret.observe(document.body, OPTIONS_OBSERVATEUR_DISCRET); }
  else {
    observateurDiscret.disconnect();
    restaurerOriginaux(); // textes statiques et blocs non redessinés
    // On redessine ensuite tout pour retrouver les vrais montants
    rendreChampsPlacements(); remplirProfil(); rendreResultats(); rendreVue(); planifierTrajectoire();
  }
}
$("#btn-discret").addEventListener("click", () => appliquerDiscret(!discret));
// Raccourci Alt + H (⌥ + H sur Mac) : masquer ou afficher les montants d'un coup, pratique en partage d'écran
document.addEventListener("keydown", (e) => {
  if (e.altKey && !e.ctrlKey && !e.metaKey && e.code === "KeyH") { e.preventDefault(); appliquerDiscret(!discret); }
});

// ---------------------------------------------------------------- menu « Plus » (téléphone)
// Sous 640 px, la barre du bas mène aux cinq vues principales ; les autres onglets, le niveau de lecture et les réglages
// s'ouvrent avec « Plus » (CSS : header.top.ouvert .tiroir). Sur ordinateur, tout reste visible en haut de la page.
function ouvrirMenu(ouvert, { focus = false } = {}) {
  document.querySelector("header.top").classList.toggle("ouvert", ouvert);
  document.documentElement.classList.toggle("tiroir-ouvert", ouvert); // la page derrière ne défile plus
  $("#btn-menu").setAttribute("aria-expanded", String(ouvert));
  if (ouvert) [...document.querySelectorAll("#menu-entete a")].find(estAffiche)?.focus();
  else if (focus) $("#btn-menu").focus();
}
const menuOuvert = () => $("#btn-menu").getAttribute("aria-expanded") === "true";
$("#btn-question-menu").addEventListener("click", () => { ouvrirMenu(false); $("#assistant-bouton").click(); });
$("#btn-menu").addEventListener("click", () => ouvrirMenu(!menuOuvert()));
document.addEventListener("keydown", (e) => { if (e.key === "Escape" && menuOuvert()) ouvrirMenu(false, { focus: true }); });
document.addEventListener("click", (e) => { if (menuOuvert() && !e.target.closest("#btn-menu, #btn-discret, #selecteur-niveau, #statut, #btn-theme, .tiroir-titre")) ouvrirMenu(false); });

// ---------------------------------------------------------------- thème clair / sombre
// Par défaut : celui de l'appareil. Le bouton force l'autre, et le choix est retenu sur cet appareil.
const sombreSysteme = () => { try { return window.matchMedia("(prefers-color-scheme: dark)").matches; } catch (e) { return false; } };
function themeEffectif() { const t = document.documentElement.dataset.theme; return t === "dark" || t === "light" ? t : sombreSysteme() ? "dark" : "light"; }
function majBoutonTheme() {
  const sombre = themeEffectif() === "dark", b = $("#btn-theme");
  changerIcone(b, sombre ? "soleil" : "lune"); b.querySelector(".txt").textContent = sombre ? " Mode clair" : " Mode sombre";
  b.setAttribute("aria-pressed", String(sombre));
  document.querySelectorAll('meta[name="theme-color"]').forEach((m) => m.setAttribute("content", sombre ? "#0f1312" : "#1d5c48")); // barre du téléphone
}
function appliquerTheme(t) {
  if (t === "dark" || t === "light") document.documentElement.dataset.theme = t; else delete document.documentElement.dataset.theme;
  memo.set("theme", t || "");
  majBoutonTheme();
}
$("#btn-theme").addEventListener("click", () => appliquerTheme(themeEffectif() === "dark" ? "light" : "dark"));
{ const t = memo.get("theme"); if (t === "dark" || t === "light") document.documentElement.dataset.theme = t; majBoutonTheme(); }
try { window.matchMedia("(prefers-color-scheme: dark)").addEventListener("change", majBoutonTheme); } catch (e) { /* navigateur ancien */ }
setTimeout(() => { if (memo.get("discret")) appliquerDiscret(true); }, 0);

// ---------------------------------------------------------------- niveaux de lecture (règles dans niveaux.js)
// Le niveau ne change que l'affichage : jamais etat.profil, jamais les calculs.
// Produit le HTML d'un panneau seulement s'il est visible au niveau courant (rendreResultats est rappelée à chaque changement de niveau)
export function siNiveau(min, fn) { return visible(min, niveauCourant()) ? fn() : ""; }
export function niveauCourant() { const n = document.documentElement.dataset.niveau; return NIVEAUX.includes(n) ? n : "avance"; }
// Libellés des onglets, des bandeaux « Étape N » et des boutons : une seule table (niveaux.js), les ancres ne changent pas
function majLibelles() {
  if (niveauPlis !== niveauCourant()) { niveauPlis = niveauCourant(); plisProfilAuNiveau(niveauPlis); }
  const n = niveauCourant();
  for (const v of ["accueil", "profil", "reequilibrage", "trajectoire", "retraite", "transmission", "ideale", "suivi", "fiches", "plan"]) {
    const lien = $(`#lien-${v}`); if (lien) {
      const nom = nomVue(v, n), numero = document.createElement("span"); // « 2. » : masqué dans le menu du téléphone
      numero.className = "num-etape"; numero.textContent = libelleOnglet(v, n).slice(0, -nom.length);
      lien.replaceChildren(numero, nom);
    }
    const court = $(`.barre-bas a[data-vue="${v}"] span`); if (court) court.textContent = nomCourt(v, n);
  }
  document.querySelectorAll("[data-lib]").forEach((el) => { el.textContent = nomVue(el.dataset.lib, n); });
  document.querySelectorAll("[data-lib-suite]").forEach((el) => { el.textContent = suiteVue(el.dataset.libSuite, n); });
}
function majSelecteurNiveau() {
  for (const b of document.querySelectorAll("#selecteur-niveau [data-niveau]")) {
    const actif = b.dataset.niveau === niveauCourant();
    b.setAttribute("aria-checked", String(actif)); b.tabIndex = actif ? 0 : -1;
  }
}
function majBadgeAvances() {
  const el = $("#badge-avances"); if (!el) return;
  const exemple = cleProfilCourant() === "exemple:exemple";
  const L = reglagesAvancesActifs(etat.profil, niveauCourant(), exemple ? PROFIL_EXEMPLE : PROFIL_VIDE);
  el.hidden = L.length === 0;
  if (!L.length) { el.removeAttribute("title"); return; }
  $("#badge-avances-titre").innerHTML = `${icone("reglages")} ${L.length} réglage${L.length > 1 ? "s" : ""} avancé${L.length > 1 ? "s" : ""} actif${L.length > 1 ? "s" : ""}`;
  $("#badge-avances-liste").textContent = L.map((r) => r.libelle).join(" · ");
  el.title = L.map((r) => `• ${r.libelle}`).join("\n");
  el.dataset.niveauCible = niveauLePlusBas(L);
}
export function appliquerNiveau(n, { memoriser = true } = {}) {
  if (!NIVEAUX.includes(n)) return;
  document.documentElement.dataset.niveau = n;
  if (memoriser) memo.set("niveau", n);
  majSelecteurNiveau();
  majLibelles();
  rendreResultats(); // met aussi à jour le badge
  rendreVue(); // redirige vers l'accueil si l'onglet courant est masqué à ce niveau
  planifierTrajectoire();
  document.dispatchEvent(new CustomEvent("niveau:change", { detail: { niveau: n } }));
}
$("#selecteur-niveau").addEventListener("click", (e) => { const b = e.target.closest("[data-niveau]"); if (b) appliquerNiveau(b.dataset.niveau); });
$("#selecteur-niveau").addEventListener("keydown", (e) => {
  const d = { ArrowRight: 1, ArrowDown: 1, ArrowLeft: -1, ArrowUp: -1 }[e.key]; if (!d) return;
  e.preventDefault();
  const n = NIVEAUX[(NIVEAUX.indexOf(niveauCourant()) + d + NIVEAUX.length) % NIVEAUX.length];
  appliquerNiveau(n); $(`#selecteur-niveau [data-niveau="${n}"]`).focus();
});
// Les champs masqués (détail des comptes, regroupement débutant) doivent être à jour dès qu'un niveau les révèle
document.addEventListener("niveau:change", () => { remplirProfil(); afficherAlertes(); rendreEtatProfil(); });
document.addEventListener("click", (e) => {
  const b = e.target.closest("[data-aller-niveau]"); if (!b) return;
  appliquerNiveau(b.dataset.allerNiveau);
  if (b.closest("#bloc-placements-debutant")) $('[data-pli="p-placements"]').open = true; // le détail demandé, replié sur téléphone
  if (!b.isConnected || estAffiche(b)) return;
  // Le bloc du bouton est remplacé par le suivant : le clavier passe à son premier champ
  const suite = [...document.querySelectorAll("#contenu :is(input, select, button, summary)")].find((x) => estAffiche(x) && b.compareDocumentPosition(x) & Node.DOCUMENT_POSITION_FOLLOWING);
  /** @type {HTMLElement | undefined} */ (suite)?.focus();
});
$("#badge-avances-voir").addEventListener("click", () => {
  appliquerNiveau($("#badge-avances").dataset.niveauCible || "avance");
  if (location.hash.split("?")[0] !== "#mon-profil") location.hash = "#mon-profil"; else window.scrollTo(0, 0);
});
// Données déjà présentes mais niveau jamais choisi : écran de choix, Avancé présélectionné. Sans données, la Découverte s'ouvre directement.
function ouvrirChoixNiveau() {
  const pre = niveauCourant();
  $("#choix-niveau-cartes").innerHTML = NIVEAUX.map((n) => `<label><input type="radio" name="niveau-choix" value="${n}"${n === pre ? " checked" : ""}><span><b>${INFOS_NIVEAUX[n].nom}${n === "avance" && DONNEES_EXISTANTES ? " (ton affichage actuel)" : ""}</b><span class="niv-desc">${INFOS_NIVEAUX[n].description}</span></span></label>`).join("");
  const d = $("#choix-niveau");
  if (typeof d.showModal === "function") { if (!d.open) d.showModal(); } else d.setAttribute("open", "");
}
$("#choix-niveau").addEventListener("cancel", (e) => e.preventDefault()); // un choix est attendu : Échap ne ferme pas l'écran
$("#choix-niveau-form").addEventListener("submit", (e) => {
  e.preventDefault();
  const n = $("#choix-niveau-form input[name='niveau-choix']:checked")?.value ?? niveauCourant();
  const d = $("#choix-niveau"); if (typeof d.close === "function") d.close(); else d.removeAttribute("open");
  appliquerNiveau(n);
  if (n === "debutant" && profilEstVierge(etat.profil)) ouvrirDecouverte(); // profil encore vide : on enchaîne sur la Découverte
});

// ---------------------------------------------------------------- événements de vie
const MODELES_EV = {
  heritage: { libelle: "Héritage ou donation", type: "entree", montant: 50000, annees: 1, dans: 15 },
  etudes: { libelle: "Études d'un enfant", type: "depense", montant: 8000, annees: 5, dans: 12 },
  voiture: { libelle: "Achat d'une voiture", type: "depense", montant: 20000, annees: 1, dans: 5 },
  travaux: { libelle: "Gros travaux", type: "depense", montant: 30000, annees: 1, dans: 8 },
  sabbatique: { libelle: "Année sabbatique", type: "pause", montant: 0, annees: 1, dans: 5 },
  autre: { libelle: "", type: "depense", montant: 0, annees: 1, dans: 1 },
};
export function rendreEvenements() {
  const L = etat.profil.evenements ?? [];
  $("#liste-evenements").innerHTML = L.length ? L.map((e, i) => `<div class="evenement">
      <div><label for="ev-${i}-l">Quoi</label><input id="ev-${i}-l" type="text" class="texte" maxlength="50" data-ev="${i}.libelle" value="${echapper(e.libelle ?? "")}" placeholder="Libellé"></div>
      <div><label for="ev-${i}-t">Type</label><select id="ev-${i}-t" data-ev="${i}.type">${TYPES_EV.map(([v, l]) => `<option value="${v}" ${v === e.type ? "selected" : ""}>${l}</option>`).join("")}</select></div>
      <div><label for="ev-${i}-a">À ton âge</label><input id="ev-${i}-a" type="number" min="18" max="120" step="1" data-ev="${i}.age" value="${echapper(String(e.age ?? ""))}"></div>
      <div><label for="ev-${i}-m">${e.type === "pause" ? "Montant (inutile)" : "Montant par an"}</label><input id="ev-${i}-m" type="number" min="0" max="${BORNES_PROFIL.capitalMax}" step="500" data-ev="${i}.montant" value="${echapper(String(e.montant ?? 0))}" ${e.type === "pause" ? "disabled" : ""}></div>
      <div><label for="ev-${i}-n">Pendant</label><input id="ev-${i}-n" type="number" min="1" max="40" step="1" data-ev="${i}.annees" value="${echapper(String(e.annees ?? 1))}" title="années"></div>
      <button type="button" class="lien ev-suppr" data-suppr-ev="${i}" aria-label="Supprimer cet événement">Supprimer</button>
    </div>`).join("") + `<p class="note" style="margin:6px 0 0">${resumeEvenements(L)}</p>`
    : `<p class="small muted" style="margin:8px 0 0">Aucun événement prévu. Ajoute un héritage attendu, les études d'un enfant, une voiture, des travaux ou une année sans épargne.</p>`;
}
function resumeEvenements(L) {
  const entrees = L.filter((e) => e.type === "entree").reduce((t, e) => t + (Number(e.montant) || 0) * (Number(e.annees) || 1), 0);
  const depenses = L.filter((e) => e.type === "depense").reduce((t, e) => t + (Number(e.montant) || 0) * (Number(e.annees) || 1), 0);
  const pauses = L.filter((e) => e.type === "pause").reduce((t, e) => t + (Number(e.annees) || 1), 0);
  return `Au total : ${eur(entrees)} de rentrées, ${eur(depenses)} de dépenses${pauses ? `, ${pauses} an(s) sans épargne` : ""} (euros d'aujourd'hui, relevés de l'inflation dans la projection). Une rentrée part d'abord sur les livrets puis est répartie par le plan ; une dépense est payée par l'épargne de l'année, puis par les placements. Une rentrée avant l'achat de ta résidence n'est pas comptée dans l'apport : ajoute-la à l'aide familiale si elle doit servir à l'achat.`;
}
$("#liste-evenements").addEventListener("input", (ev) => {
  const k = ev.target.dataset.ev; if (!k) return;
  const [i, champ] = k.split(".");
  const e = etat.profil.evenements?.[Number(i)]; if (!e) return;
  const el = ev.target;
  if (el.type === "number" && el.max !== "" && el.value !== "" && Number(el.value) > Number(el.max)) el.value = el.max;
  e[champ] = el.type === "number" ? (el.value === "" ? null : Number(el.value)) : el.value;
  if (champ === "type") rendreEvenements();
  else { const n = $("#liste-evenements .note"); if (n) n.textContent = resumeEvenements(etat.profil.evenements); }
  apresSaisieProfil();
});
document.addEventListener("click", (ev) => {
  const a = ev.target.closest?.("[data-ajout-ev]"), s = ev.target.closest?.("[data-suppr-ev]");
  if (!a && !s) return;
  etat.profil.evenements ??= [];
  if (a) {
    const m = MODELES_EV[a.dataset.ajoutEv];
    etat.profil.evenements.push({ libelle: m.libelle, type: m.type, montant: m.montant, annees: m.annees, age: Math.min(120, (Number(etat.profil.age) || 30) + m.dans) });
  } else etat.profil.evenements.splice(Number(s.dataset.supprEv), 1);
  rendreEvenements();
  apresSaisieProfil();
});
// Frais réels saisis : ce qu'ils coûtent au-delà des frais de référence du plan
export function majAideFrais() {
  const el = $("#aide-frais"); if (!el) return;
  const p = etat.profil, P = p.placements ?? {}, FR = etat.brouillon.fraisReference ?? {}, FP = p.frais ?? {};
  const lignes = [["assuranceVie", "assurance-vie", (P.assuranceVie ?? 0) + (P.assuranceVieUC ?? 0)], ["per", "PER", P.per ?? 0], ["bourse", "PEA et compte-titres", (P.pea ?? 0) + (P.cto ?? 0)]]
    .filter(([k]) => FP[k] !== "" && FP[k] != null)
    .map(([k, nom, m]) => { const extra = Math.max(0, Number(FP[k]) - (FR[k] ?? 0)); return { nom, k, m, extra, f: Number(FP[k]) }; });
  const vg = lignes.filter((x) => x.extra > 0.001);
  el.innerHTML = !lignes.length
    ? `Frais de référence du plan : ${String(FR.assuranceVie ?? 0.7).replace(".", ",")} % pour l'assurance-vie et le PER, ${String(FR.bourse ?? 0.2).replace(".", ",")} % pour les ETF du PEA. Si les tiens sont plus élevés, indique-les : la projection en tiendra compte. <a class="lien-fiche" href="#fiche-frais">Les frais expliqués</a>`
    : vg.length ? vg.map((x) => `${x.nom} : ${String(x.f).replace(".", ",")} %, soit ${String(Math.round(x.extra * 100) / 100).replace(".", ",")} point de plus que la référence${x.m > 0 ? `. Sur ${eur(x.m)} pendant 20 ans, cela fait environ ${eur(x.m * (Math.pow(1.05, 20) - Math.pow(1.05 - x.extra / 100, 20)))} de moins` : ""}`).join(" ; ") + `. Ces frais sont retirés du rendement dans Trajectoire et Retraite. <a class="lien-fiche" href="#fiche-frais">Comment les réduire</a>`
    : "Tes frais sont au niveau de la référence du plan : rien à retirer.";
}
// Garde les champs « Ta retraite » de « Mon profil » à jour quand on change l'onglet 4
export function syncRetraite0() {
  const rr = etat.profil.retraite ?? {};
  for (const [id, k] of [["#r0-revenu", "revenu"], ["#r0-age", "ageDepart"], ["#r0-pension", "pension"]]) { const el = $(id); if (el && document.activeElement !== el) el.value = rr[k] ?? ""; }
  majAideRetraite0();
}
export function choisirAgeDepart(a) {
  etat.profil.retraite ??= {};
  etat.profil.retraite.ageDepart = a === (etat.brouillon.hypotheses.ageRetraite ?? 64) ? null : a; // null = l'âge du plan
  memo.set("profil-v2", etat.profil);
  syncRetraite0();
  planifierSauvegardeProfil();
  rendreRetraite();
}

monterSaisie(); // garde des champs numériques (ui/saisie.js) : écouteurs en capture sur document, leur ordre vis-à-vis du Profil est sans effet
monterProfil(); // formulaire Profil (vues/profil.js), posé à cet endroit comme avant le découpage
monterProches(); // sélecteur des proches (ui/proches.js), posé à cet endroit comme avant le découpage
monterDecouverte(); // parcours Découverte (ui/decouverte.js), posé à cet endroit comme avant le découpage
monterSuivi(); // écouteurs de la vue Suivi et du calendrier (vues/suivi.js), attachés à cet endroit comme avant le découpage

// ---------------------------------------------------------------- réglages du plan
// cle : le réglage principal du groupe, affiché dans le titre de la section repliée
const nb = (x) => (Number.isFinite(x) ? x.toLocaleString("fr-FR", { maximumFractionDigits: 2 }) : "—");
const GROUPES = [
  { id: "securite", titre: "Épargne de sécurité", cle: (p) => [p.securite.moisDepenses ? `${p.securite.moisDepenses} mois de dépenses` : "", `${eur(p.securite.minimum ?? 0)} au moins`].filter(Boolean).join(", "),
    aide: "Montant retenu : le plus grand des trois critères, puis limité par le plafond. Laisser vide pour ignorer.", champs: [
    { c: "securite.minimum", l: "Minimum", u: "€" },
    { c: "securite.pourcentCapital", l: "Part du capital", u: "%" },
    { c: "securite.moisDepenses", l: "Mois de dépenses", u: "mois", vide: true },
    { c: "securite.plafond", l: "Plafond", u: "€", vide: true },
    { c: "securite.plafondPourcentCapital", l: "Jamais plus de (part du capital)", u: "%", vide: true },
    { c: "securite.moisDepensesSelonStatut.independant", l: "Indépendant : au moins", u: "mois" },
    { c: "securite.moisDepensesSelonStatut.precaire", l: "CDD, intérim : au moins", u: "mois" },
  ] },
  { id: "risque", titre: "Profils de risque", cle: (p) => `Par défaut : ${p.profilsRisque[p.profilsRisque.defaut]?.libelle ?? "à choisir"}`,
    aide: "Chaque proche choisit son profil dans « Mon profil ». Part prudente : % du capital placé d'emblée en assurance-vie et obligations. Décalage : années ajoutées à l'âge de départ de la prudence (négatif = plus tôt). Coefficients appliqués aux % des paliers.", special: "risque", champs: [
    { c: "profilsRisque.defaut", l: "Profil par défaut", type: "choix", options: Object.keys(PLAN.profilsRisque).filter((k) => k !== "defaut").map((k) => [k, PLAN.profilsRisque[k].libelle]) },
  ] },
  { id: "retraite", titre: "Retraite publique (estimation)", cle: (p) => `${nb(p.retraitePublique.ageLegal)} ans, ${nb(p.retraitePublique.trimestresRequis)} trimestres`,
    aide: "Paramètres de l'estimation de la retraite publique dans l'onglet Retraite (salarié du privé). Âge légal et trimestres pour les nés à partir de 1969 ; les générations précédentes suivent le tableau de la fiche.", champs: [
    { c: "retraitePublique.ageLegal", l: "Âge légal", u: "ans" },
    { c: "retraitePublique.trimestresRequis", l: "Trimestres pour le taux plein", u: "trim." },
    { c: "retraitePublique.ageTauxPlein", l: "Taux plein automatique", u: "ans" },
    { c: "retraitePublique.pass", l: "Plafond de la Sécurité sociale", u: "€/an" },
    { c: "retraitePublique.agircPrixAchat", l: "Agirc-Arrco : prix d'un point", u: "€", pas: 0.0001 },
    { c: "retraitePublique.agircValeurPoint", l: "Agirc-Arrco : valeur d'un point", u: "€", pas: 0.0001 },
    { c: "retraitePublique.netSurBrutSalaire", l: "Salaire net / brut", u: "%" },
    { c: "retraitePublique.netSurBrutPension", l: "Pension nette / brute", u: "%" },
  ] },
  { id: "bitcoin", titre: "Bitcoin : quand acheter", cle: (p) => `${nb(p.bitcoin.baisseMinPourAcheter)} % sous le record`,
    aide: "On n'achète que si le cours est au moins X % sous le record ; sinon l'argent prévu attend sur le livret. Le site ne peut pas vérifier le record : mets-le à jour après un nouveau plus haut, ou change la date de vérification s'il tient toujours. Passé le délai de validité après la date du record, la condition est suspendue et une alerte te demande de le vérifier.", champs: [
    { c: "bitcoin.recordDollars", l: "Record historique", u: "$" },
    { c: "bitcoin.dateRecord", l: "Date du record (AAAA-MM-JJ)", type: "texte" },
    { c: "bitcoin.recordVerifieLe", l: "Record vérifié le (AAAA-MM-JJ)", type: "texte" },
    { c: "bitcoin.baisseMinPourAcheter", l: "Acheter seulement si le cours est sous son record d'au moins", u: "%" },
    { c: "bitcoin.validiteRecordMois", l: "Record à revérifier après", u: "mois" },
  ] },
  { id: "bourse", titre: "Bourse : ce qu'on achète", cle: (p) => (p.investissementBourse ?? []).map((l) => `${nb(l.part)} %`).join(" et "),
    aide: "Répartition de chaque versement destiné à la bourse (PEA, compte-titres, assurance-vie en unités de compte, PER). Affichée dans les mouvements du mois et la fiche PEA.", champs: [
    { c: "investissementBourse.0.nom", l: "Ligne 1", type: "texte" },
    { c: "investissementBourse.0.part", l: "Ligne 1 : part", u: "%" },
    { c: "investissementBourse.0.exemples", l: "Ligne 1 : exemples éligibles PEA", type: "texte" },
    { c: "investissementBourse.1.nom", l: "Ligne 2", type: "texte" },
    { c: "investissementBourse.1.part", l: "Ligne 2 : part", u: "%" },
    { c: "investissementBourse.1.exemples", l: "Ligne 2 : exemples éligibles PEA", type: "texte" },
  ] },
  { id: "paliers", titre: "Paliers de capital", cle: (p) => `${p.paliers.length} palier${p.paliers.length > 1 ? "s" : ""}`,
    aide: "Part du capital total par classe. La bourse reçoit le reste. Entre deux paliers, la répartition évolue progressivement.", special: "paliers" },
  { id: "age", titre: "Ajustement selon l'âge", cle: (p) => `Dès ${nb(p.age.ageDebut)} ans`,
    aide: "À partir de l'âge de départ, des points de % passent chaque année des classes risquées vers l'assurance-vie et les obligations.", champs: [
    { c: "age.ageDebut", l: "Âge de départ", u: "ans" },
    { c: "age.pointsParAn", l: "Points basculés par an", u: "pts", pas: 0.5 },
    { c: "age.maxPoints", l: "Maximum basculé", u: "pts" },
    { c: "age.vitesseRelative.bitcoin", l: "Vitesse de réduction du bitcoin", u: "×", pas: 0.5 },
    { c: "age.vitesseRelative.bourse", l: "Vitesse de réduction de la bourse", u: "×", pas: 0.5 },
  ] },
  { id: "apport", titre: "Protection de l'apport", cle: (p) => `${p.apport.protection.length} tranche${p.apport.protection.length > 1 ? "s" : ""}`,
    aide: "Part de l'apport mise à l'abri selon le nombre d'années avant l'achat. Horizon vide = au-delà. Seule la part que l'épargne future ne couvrira pas est protégée ; sans date impérative, l'âge choisi (ou l'âge idéal) fixe le nombre d'années.", special: "apport", champs: [
    { c: "apport.horizonImperatifMax", l: "Achat impératif : dans au plus", u: "ans" },
    { c: "apport.partSiImperatif", l: "Achat impératif : part protégée", u: "%", pas: 5 },
  ] },
  { id: "reequilibrage", titre: "Rééquilibrage des placements existants", cle: (p) => `Sur ${nb(p.reequilibrage.dureeMois)} à ${nb(p.reequilibrage.dureeMaxMois)} mois`,
    aide: "L'épargne du mois comble d'abord les manques. Les excédents sont déplacés par petites étapes ; les écarts sous la tolérance sont ignorés.", champs: [
    { c: "reequilibrage.dureeMois", l: "Étaler les transferts sur au moins", u: "mois" },
    { c: "reequilibrage.dureeMaxMois", l: "et au plus (rythme automatique)", u: "mois" },
    { c: "reequilibrage.toleranceEuros", l: "Tolérance", u: "€", pas: 100 },
    { c: "reequilibrage.sansRetraitAvantAnnees.pea", l: "Aucun retrait du PEA avant", u: "ans" },
    { c: "reequilibrage.arbitrageInterne", l: "Arbitrer dans l'assurance-vie plutôt que racheter", type: "coche" },
  ] },
  { id: "achats", titre: "Bitcoin, or et SCPI", cle: (p) => `${eur(p.remplissage.bitcoin[0]?.max ?? 0)} au plus sur la plateforme`,
    aide: "Au-delà du maximum, le bitcoin quitte la plateforme pour un portefeuille matériel. L'or et les SCPI s'achètent par tranches : l'épargne attend sur le livret.", champs: [
    { c: "remplissage.bitcoin.0.max", l: "Maximum gardé sur la plateforme", u: "€", pas: 500 },
    { c: "flux.seuilsAchat.or", l: "Tranche d'achat de l'or", u: "€", pas: 100 },
    { c: "flux.seuilsAchat.scpi", l: "Tranche d'achat des SCPI", u: "€", pas: 100 },
  ] },
  { id: "hypotheses", titre: "Hypothèses de projection", cle: (p) => `Bourse ${nb(p.hypotheses.rendements.bourse)} %, inflation ${nb(p.hypotheses.inflation)} %`,
    aide: "Rendements annuels moyens. Bourse, or, bitcoin et SCPI sont bruts ; livrets et assurance-vie sont nets. La volatilité fixe la largeur de l'éventail.", special: "rendements", champs: [
    { c: "hypotheses.fraisEntree.scpi", l: "Frais d'entrée SCPI", u: "%" },
    { c: "hypotheses.inflation", l: "Inflation", u: "%", pas: 0.1 },
    { c: "hypotheses.correlations", id: "hyp-correlations", min: "avance", l: "Corrélations entre actifs", type: "choix", options: [["dynamiques", "Dynamiques (krachs communs)"], ["independantes", "Indépendantes (modèle simple)"]] },
    { c: "carrieres.defaut", l: "Carrière par défaut", type: "choix", options: Object.keys(PLAN.carrieres).filter((k) => k !== "defaut").map((k) => [k, PLAN.carrieres[k].libelle.split(" :")[0]]) },
    { c: "carrieres.progressive.phases.0.1", l: "Progressive : hausse au-delà de l'inflation", u: "%/an" },
    { c: "carrieres.progressive.phases.0.0", l: "Progressive : jusqu'à", u: "ans" },
    { c: "carrieres.forte.phases.0.1", l: "Forte : hausse au-delà de l'inflation", u: "%/an", pas: 0.1 },
    { c: "carrieres.forte.phases.0.0", l: "Forte : jusqu'à", u: "ans" },
    { c: "carrieres.forte.phases.1.1", l: "Forte : ensuite", u: "%/an", pas: 0.1 },
    { c: "carrieres.forte.phases.1.0", l: "Forte : jusqu'à", u: "ans" },
    { c: "hypotheses.ageFinProjection", l: "Projection jusqu'à", u: "ans" },
    { c: "hypotheses.ageRetraite", l: "Fin de l'épargne (retraite)", u: "ans" },
    { c: "hypotheses.valorisationImmobiliere", l: "Valorisation de la résidence", u: "%/an", pas: 0.1 },
    { c: "hypotheses.simulations", l: "Scénarios tirés au hasard", u: "", pas: 100 },
  ] },
  { id: "fiscalite", titre: "Fiscalité à la sortie", cle: (p) => `PEA ${nb(p.fiscalite.gains.pea)} %, compte-titres ${nb(p.fiscalite.gains.cto)} %`,
    aide: `Part des gains prélevée si l'on vendait tout (règles ${MILLESIME} : flat tax ${enTaux(PFU)}, PEA de plus de 5 ans ${enTaux(PRELEVEMENTS.PS_CAPITAL)}, assurance-vie de plus de 8 ans ${enTaux(PRELEVEMENTS.IR_AV_8ANS)} + ${enTaux(PRELEVEMENTS.PS_PATRIMOINE)}, SCPI : TMI + ${enTaux(PRELEVEMENTS.PS_PATRIMOINE)}). À revérifier chaque année.`, champs: [
    { c: "fiscalite.gains.pea", l: "PEA (plus de 5 ans)", u: "%", pas: 0.1 },
    { c: "fiscalite.gains.cto", l: "Compte-titres", u: "%", pas: 0.1 },
    { c: "fiscalite.gains.assuranceVie", l: "Assurance-vie (plus de 8 ans)", u: "%", pas: 0.1 },
    { c: "fiscalite.gains.livretBancaire", l: "Livret bancaire", u: "%", pas: 0.1 },
    { c: "fiscalite.gains.plateformeCrypto", l: "Bitcoin", u: "%", pas: 0.1 },
    { c: "fiscalite.gains.scpi", l: "SCPI (vide : suit ta tranche d'imposition)", u: "%", pas: 0.1, vide: true },
    { c: "fiscalite.or.taxeForfaitaire", l: "Or : taxe sur le prix de vente", u: "%", pas: 0.1 },
    { c: "fiscalite.or.plusValue", l: "Or : taxe sur la plus-value", u: "%", pas: 0.1 },
    { c: "fiscalite.or.abattementParAnApres2Ans", l: "Or : abattement par an après 2 ans", u: "%", pas: 1 },
  ] },
  { id: "achat", titre: "Achat de la résidence principale", cle: (p) => `Crédit à ${nb(p.achatRP.tauxCredit)} % sur ${nb(p.achatRP.dureeMaxAnnees)} ans au plus`,
    aide: "Apport disponible = livrets au-dessus de l'épargne de sécurité, plus la part de l'épargne du mois mise de côté pour l'achat.", champs: [
    { c: "achatRP.partEpargneVersApport", l: "Épargne du mois mise de côté", u: "%", pas: 5 },
    { c: "achatRP.tauxEndettementMax", l: "Taux d'endettement max", u: "%" },
    { c: "achatRP.dureeMaxAnnees", l: "Durée max du prêt", u: "ans" },
    { c: "achatRP.tauxCredit", l: "Taux du crédit", u: "%", pas: 0.05 },
    { c: "achatRP.tauxAssuranceEmprunteur", l: "Assurance emprunteur", u: "%", pas: 0.05 },
    { c: "achatRP.apportMinPourcentCout", l: "Apport minimum (frais de notaire au moins)", u: "% coût" },
    { c: "achatRP.fraisNotairePourcent.ancien", l: "Frais de notaire (ancien)", u: "%", pas: 0.5 },
    { c: "achatRP.fraisNotairePourcent.neuf", l: "Frais de notaire (neuf)", u: "%", pas: 0.5 },
    { c: "achatRP.ageMaxFinPret", l: "Âge max en fin de prêt", u: "ans" },
  ] },
  { id: "foyer", titre: "Couple / foyer", cle: (p) => (p.foyer?.ageReference === "plus-age" ? "Âge du plus âgé" : "Moyenne des deux âges"),
    aide: "Âge utilisé pour la répartition et les projections d'un couple. Le prêt, lui, est toujours limité par l'âge du plus âgé.", champs: [
    { c: "foyer.ageReference", l: "Âge de référence du foyer", type: "choix", options: [["moyenne", "Moyenne des deux âges"], ["plus-age", "Âge du plus âgé"]] },
  ] },
  { id: "per", titre: "PER (plan d'épargne retraite)", cle: (p) => `Dès la tranche à ${nb(p.per.tmiMin)} %`,
    aide: "Le PER prend une part de l'épargne destinée à la bourse quand la tranche d'imposition est assez élevée. Plafonds de déduction 2026 à revérifier chaque année.", champs: [
    { c: "per.tmiMin", l: "PER conseillé à partir d'une TMI de", u: "%" },
    { c: "per.partEpargneSelonTMI.30", l: "Part de l'épargne mensuelle (TMI 30 %)", u: "%" },
    { c: "per.partEpargneSelonTMI.41", l: "Part de l'épargne mensuelle (TMI 41 %)", u: "%" },
    { c: "per.partEpargneSelonTMI.45", l: "Part de l'épargne mensuelle (TMI 45 %)", u: "%" },
    { c: "per.plafondMin", l: "Plancher de déduction", u: "€/an" },
    { c: "per.plafondMax", l: "Plafond de déduction maximal", u: "€/an" },
    { c: "per.tmiRetraite", l: "TMI supposée à la retraite", u: "%" },
    { c: "per.reinvestirEconomie", l: "Réépargner l'économie d'impôt", type: "coche" },
    { c: "etablissements.per.recommande", l: "PER : ton choix (facultatif)", type: "texte" },
  ] },
  { id: "calendrier", titre: "Calendrier et suivi", cle: (p) => `Un relevé tous les ${nb(p.calendrier.frequenceReleveMois)} mois`,
    aide: "Échéances affichées dans l'onglet Suivi.", champs: [
    { c: "calendrier.moisRevue", l: "Mois de la revue annuelle (1 à 12)", u: "mois" },
    { c: "calendrier.frequenceReleveMois", l: "Un relevé de suivi tous les", u: "mois" },
    { c: "calendrier.horizonAnnees", l: "Échéances affichées sur", u: "ans" },
  ] },
  { id: "etablissements", titre: "Établissements", cle: (p) => [p.etablissements.pea?.recommande, p.etablissements.assuranceVie?.recommande].filter(Boolean).join(", ") || "Aucun choisi",
    aide: "Le site ne désigne aucun établissement. Si tu indiques le tien, il est cité comme ton choix. Listes séparées par des virgules ; les noms doivent correspondre aux choix proposés dans le formulaire.", champs: [
    { c: "etablissements.pea.recommande", l: "PEA : ton établissement (facultatif)", type: "texte" },
    { c: "etablissements.pea.aConserver", l: "PEA : établissements aux frais bas", type: "liste" },
    { c: "etablissements.pea.choix", l: "PEA : choix du formulaire", type: "liste" },
    { c: "etablissements.assuranceVie.recommande", l: "Assurance-vie : ton contrat (facultatif)", type: "texte" },
    { c: "etablissements.assuranceVie.aConserver", l: "Assurance-vie : types à conserver", type: "liste" },
  ] },
  { id: "av", titre: "Assurance-vie et plafonds", cle: (p) => `${nb(p.repartitionPrudent.fondsEuros)} % en fonds euros`,
    aide: "Répartition de la part prudente, et plafonds de versement réglementaires (à mettre à jour si la loi change).", champs: [
    { c: "repartitionPrudent.fondsEuros", l: "Fonds euros", u: "%" },
    { c: "repartitionPrudent.obligations", l: "Obligations", u: "%" },
    { c: "enveloppes.livretA.plafond", l: "Plafond Livret A", u: "€" },
    { c: "enveloppes.ldds.plafond", l: "Plafond LDDS", u: "€" },
    { c: "enveloppes.pea.plafond", l: "Plafond PEA", u: "€" },
    { c: "enveloppes.lep.plafond", l: "Plafond LEP", u: "€" },
    { c: "enveloppes.pel.plafond", l: "Plafond PEL", u: "€" },
    { c: "lep.seuilRFR1Part", l: "LEP : revenu fiscal max (1 part)", u: "€" },
    { c: "lep.seuilRFRCouple", l: "LEP : revenu fiscal max (couple)", u: "€" },
  ] },
  { id: "pays", titre: "Résidence fiscale hors de France", cle: (p) => `${Object.keys(p.residence?.pays ?? {}).filter((k) => k !== "FR").length} pays`,
    aide: "Hors de France, PEA, PER, LEP, Livret A, LDDS et PEL ne reçoivent plus d'argent neuf (les comptes existants sont conservés), et les gains sont imposés au taux moyen du pays. Taux approximatifs, à vérifier sur place.", special: "pays" },
];

// Bornes des Réglages du plan [min, max] : par unité, sauf exceptions nommées (premier motif qui correspond).
// Toutes les valeurs par défaut de plan.js y sont comprises (vérifié par e2e_fumee.mjs) ; une saisie hors bornes n'est pas écrite dans le plan.
const BORNES_UNITE = {
  "€": [0, BORNES_PROFIL.capitalMax], "€/an": [0, BORNES_PROFIL.capitalMax], "$": [0, BORNES_PROFIL.capitalMax],
  "%": [0, 100], "% coût": [0, 100], "% sous le record": [0, 100], "%/an": [-10, 20],
  ans: [0, 120], mois: [0, 120], "trim.": [0, 300], pts: [0, 100], "×": [0, 10],
};
const BORNES_REGLAGES = [
  [/^hypotheses\.rendements\./, -50, 100], [/^hypotheses\.volatilites\./, 0, 200], [/^hypotheses\.inflation$/, -5, 30],
  [/^hypotheses\.simulations$/, 100, SIMULATIONS_MAX], [/^profilsRisque\.\w+\.decalageAge$/, -20, 20],
  [/age[A-Z]\w*$|\.phases\.\d+\.0$/, 18, 120], // âges (fin de projection, âge légal, fin de prêt, fin d'une phase de carrière…)
  [/^calendrier\.moisRevue$/, 1, 12], [/^calendrier\.frequenceReleveMois$|^reequilibrage\.duree(Max)?Mois$/, 1, 120],
  [/^achatRP\.dureeMaxAnnees$/, 1, 40], [/^bitcoin\.validiteRecordMois$/, 1, 60], [/^per\.tmi/, 0, 45], [/^residence\.pays\./, 0, 100], [/^apport\.protection\./, 0, 60],
];
function bornesReglage(chemin, unite) {
  for (const [re, min, max] of BORNES_REGLAGES) if (re.test(chemin)) return [min, max];
  return BORNES_UNITE[unite] ?? [0, 1_000_000];
}
const attrsBornes = (chemin, unite) => { const [min, max] = bornesReglage(chemin, unite); return `min="${min}" max="${max}"`; };

const saisie = (attrs, unite, valeur) =>
  `<div class="saisie"><input type="number" ${attrs} value="${valeur ?? ""}"><span>${unite}</span></div>`;

function colonnesPaliers(plan) {
  const set = new Set(["bitcoin", "or", "scpi", "prudent"]);
  plan.paliers.forEach((p) => Object.keys(p.cibles).forEach((k) => set.add(k)));
  return [...set].filter((c) => c !== plan.classeReste && plan.classes[c]);
}

function rendreReglages() {
  const plan = etat.brouillon;
  const html = GROUPES.map((g, gi) => {
    let corps = "";
    if (g.special === "paliers") {
      const cols = colonnesPaliers(plan);
      corps = `<div class="table-wrap"><table><thead><tr><th>Capital</th>${cols.map((c) => `<th>${plan.classes[c].libelle}</th>`).join("")}<th><span class="sr">Action</span></th></tr></thead><tbody>
        ${plan.paliers.map((p, i) => `<tr><td>${saisie(`id="pal-${i}-capital" data-palier="${i}" data-k="capital" step="5000" min="0" max="${BORNES_PROFIL.capitalMax}" aria-label="Capital du palier ${i + 1}"`, "€", p.capital)}</td>
          ${cols.map((c) => `<td>${saisie(`id="pal-${i}-${c}" data-palier="${i}" data-k="${c}" step="1" min="0" max="100" aria-label="${plan.classes[c].libelle}, palier ${i + 1}"`, "%", p.cibles[c] ?? 0)}</td>`).join("")}
          <td><button type="button" class="lien" data-suppr-palier="${i}" aria-label="Supprimer le palier ${i + 1}">Supprimer</button></td></tr>`).join("")}
        </tbody></table></div><button type="button" id="ajout-palier" style="margin-top:8px">Ajouter un palier</button>`;
    } else if (g.special === "apport") {
      corps = `<div class="table-wrap"><table><thead><tr><th>Achat dans (au plus)</th><th>Part protégée</th><th><span class="sr">Action</span></th></tr></thead><tbody>
        ${plan.apport.protection.map((t, i) => `<tr><td>${saisie(`id="app-${i}-h" data-tranche="${i}" data-k="horizonMaxAnnees" step="1" ${attrsBornes("apport.protection.horizonMaxAnnees", "ans")} placeholder="au-delà" aria-label="Horizon de la tranche ${i + 1}"`, "ans", t.horizonMaxAnnees)}</td>
          <td>${saisie(`id="app-${i}-p" data-tranche="${i}" data-k="part" step="5" min="0" max="100" aria-label="Part protégée, tranche ${i + 1}"`, "%", t.part)}</td>
          <td><button type="button" class="lien" data-suppr-tranche="${i}" aria-label="Supprimer la tranche ${i + 1}">Supprimer</button></td></tr>`).join("")}
        </tbody></table></div><button type="button" id="ajout-tranche" style="margin-top:8px">Ajouter une tranche</button>`;
    } else if (g.special === "risque") {
      const ids = Object.keys(plan.profilsRisque ?? {}).filter((k) => k !== "defaut");
      const cel = (k, ch, u, pas) => `<td>${saisie(`id="pr-${k}-${ch.replace(/\./g, "-")}" data-chemin="profilsRisque.${k}.${ch}" step="${pas}" ${attrsBornes(`profilsRisque.${k}.${ch}`, u)} aria-label="${ch}, profil ${k}"`, u, lire(plan, `profilsRisque.${k}.${ch}`))}</td>`;
      corps = `<div class="table-wrap"><table><thead><tr><th>Profil</th><th>Part prudente</th><th>Décalage</th><th>Bitcoin</th><th>Or</th><th>SCPI</th></tr></thead><tbody>
        ${ids.map((k) => `<tr><td>${echapper(plan.profilsRisque[k].libelle ?? k)}</td>${cel(k, "partPrudente", "%", 5)}${cel(k, "decalageAge", "ans", 1)}${cel(k, "multiplicateurs.bitcoin", "×", 0.1)}${cel(k, "multiplicateurs.or", "×", 0.1)}${cel(k, "multiplicateurs.scpi", "×", 0.1)}</tr>`).join("")}
        </tbody></table></div>`;
    } else if (g.special === "pays") {
      const P = plan.residence?.pays ?? {};
      corps = `<div class="table-wrap"><table><thead><tr><th>Pays</th><th>Impôt sur les gains</th><th>Équivalents locaux</th></tr></thead><tbody>
        ${Object.entries(P).filter(([k]) => k !== "FR").map(([k, x]) => `<tr><td>${echapper(x.libelle ?? k)}</td>
          <td>${saisie(`id="pays-${k}" data-chemin="residence.pays.${k}.impotGains" step="0.5" ${attrsBornes(`residence.pays.${k}.impotGains`, "%")} aria-label="Impôt sur les gains, ${x.libelle}"`, "%", x.impotGains)}</td>
          <td><input type="text" class="texte" id="pays-${k}-eq" data-chemin="residence.pays.${k}.equivalents" data-texte="1" aria-label="Équivalents locaux, ${x.libelle}" value="${echapper(x.equivalents ?? "")}"></td></tr>`).join("")}
        </tbody></table></div>`;
    } else if (g.special === "rendements") {
      corps = `<div class="table-wrap"><table class="table-cartes"><thead><tr><th>Classe</th><th>Rendement</th><th>Volatilité</th></tr></thead><tbody>
        ${Object.keys(plan.classes).map((c) => `<tr><td>${plan.classes[c].libelle}</td>
          <td>${saisie(`id="rd-${c}" data-chemin="hypotheses.rendements.${c}" step="0.1" ${attrsBornes(`hypotheses.rendements.${c}`, "%")} aria-label="Rendement ${plan.classes[c].libelle}"`, "%", plan.hypotheses.rendements[c])}</td>
          <td>${saisie(`id="vol-${c}" data-chemin="hypotheses.volatilites.${c}" step="1" ${attrsBornes(`hypotheses.volatilites.${c}`, "%")} aria-label="Volatilité ${plan.classes[c].libelle}"`, "%", plan.hypotheses.volatilites?.[c])}</td></tr>`).join("")}
        </tbody></table></div>`;
    }
    const champs = (g.champs ?? []).map((f, fi) => {
      const id = `r-${gi}-${fi}`;
      if (f.type === "texte" || f.type === "liste") {
        const v = lire(plan, f.c);
        return `<div class="champ champ-texte"><label for="${id}">${f.l}</label><input id="${id}" type="text" class="texte" data-chemin="${f.c}" data-${f.type}="1" value="${echapper(Array.isArray(v) ? v.join(", ") : v ?? "")}"></div>`;
      }
      if (f.type === "choix") return `<div class="champ champ-texte"${f.min ? ` data-min="${f.min}"` : ""}><label for="${f.id ?? id}">${f.l}</label><select id="${f.id ?? id}"${f.min ? ` data-min="${f.min}"` : ""} data-chemin="${f.c}" data-texte="1">${f.options.map(([v, t]) => `<option value="${v}" ${lire(plan, f.c) === v ? "selected" : ""}>${t}</option>`).join("")}</select></div>`;
      if (f.type === "coche") return `<label class="coche"><input id="${id}" type="checkbox" data-chemin="${f.c}" data-coche="1" ${lire(plan, f.c) ? "checked" : ""}> ${f.l}</label>`;
      return `<div class="champ"><label for="${id}">${f.l}</label>${saisie(`id="${id}" data-chemin="${f.c}" ${f.vide ? 'data-vide="1" placeholder="—"' : ""} step="${f.pas ?? 1}" ${attrsBornes(f.c, f.u ?? "")}`, f.u, lire(plan, f.c))}</div>`;
    }).join("");
    return `<section class="panneau groupe${g.special === "paliers" ? " large" : ""}">${ouvrirPli(`plan-${g.id}`, g.titre, echapper(cleGroupe(g, plan)), "h2")}<p class="aide">${g.aide}</p>${corps}${champs ? `<div class="champs" ${corps ? 'style="margin-top:14px"' : ""}>${champs}</div>` : ""}</details></section>`;
  }).join("");
  $("#reglages").innerHTML = html;
  appliquerDroitsPlan();
  majBoutonPlis();
}
function cleGroupe(g, plan) { try { return g.cle(plan); } catch { return "À vérifier"; } } // plan partiel : la section reste ouvrable
// Résumés des sections repliées ; un champ refusé dans une section se signale dans son titre
function majClesPlan() {
  for (const g of GROUPES) poserCle(`plan-${g.id}`, document.querySelector(`#reglages details[data-pli="plan-${g.id}"] [aria-invalid="true"]`) ? "⚠︎ À corriger" : cleGroupe(g, etat.brouillon));
}
const plisPlan = () => [...document.querySelectorAll("#reglages details.pli")];
function majBoutonPlis() { $("#btn-deplier-plan").textContent = plisPlan().every((d) => d.open) ? "Tout replier" : "Tout déplier"; }

// Lecture seule pour les proches : ils voient le plan sans pouvoir le modifier
function appliquerDroitsPlan() {
  const lecture = !etat.auteur;
  $("#lien-plan").textContent = lecture ? "Le plan" : "Mon plan";
  $("#btn-enregistrer").hidden = lecture || !etat.peutEnregistrer && !!window.claude;
  $("#btn-annuler").hidden = lecture;
  $("#zone-defaut").hidden = lecture;
  document.querySelectorAll("#reglages input, #reglages select, #reglages button").forEach((el) => { el.disabled = lecture; });
  if (lecture) {
    if (modifie()) { etat.brouillon = clone(etat.reference); }
    $("#info-droits").textContent = "Plan de l'auteur, en lecture seule. Pour essayer un autre niveau de risque, choisis un « Profil de risque » dans « Mon profil ».";
  }
}

function apresChangementPlan() { rendreChoixEtablissements(); rendreChoixProfil(); rendreStatut(); rendreResultats(); planifierTrajectoire(); }

suivrePlis($("#reglages"));
$("#reglages").addEventListener("toggle", majBoutonPlis, true);
$("#btn-deplier-plan").addEventListener("click", () => { const L = plisPlan(), ouvrir = L.some((d) => !d.open); for (const d of L) d.open = ouvrir; majBoutonPlis(); });
for (const type of ["input", "change", "focusout"]) $("#reglages").addEventListener(type, () => setTimeout(majClesPlan)); // après la vérification du champ
$("#reglages").addEventListener("input", (e) => {
  if (!etat.auteur) return;
  const el = e.target; const plan = etat.brouillon;
  let brut = null;
  if (el.type === "number") { // hors bornes ou illisible : rien n'est écrit dans le plan, message sous le champ
    brut = saisieNumerique(el, verifierNombre(brutDe(el), bornesDe(el), { unite: uniteDe(el), vide: null }));
    if (brut === undefined) return;
  }
  if (el.dataset.coche) ecrire(plan, el.dataset.chemin, el.checked);
  else if (el.dataset.texte) ecrire(plan, el.dataset.chemin, sansBalise(el.value.trim()));
  else if (el.dataset.liste) ecrire(plan, el.dataset.chemin, sansBalise(el.value).split(",").map((x) => x.trim()).filter(Boolean));
  else if (el.dataset.chemin) ecrire(plan, el.dataset.chemin, brut === null && !el.dataset.vide ? 0 : brut);
  else if (el.dataset.palier) {
    const p = plan.paliers[+el.dataset.palier];
    if (el.dataset.k === "capital") p.capital = brut ?? 0; else p.cibles[el.dataset.k] = brut ?? 0;
  } else if (el.dataset.tranche) {
    plan.apport.protection[+el.dataset.tranche][el.dataset.k] = el.dataset.k === "part" ? brut ?? 0 : brut;
  } else return;
  apresChangementPlan();
});
$("#reglages").addEventListener("click", (e) => {
  if (!etat.auteur) return;
  const plan = etat.brouillon; const t = e.target;
  if (t.id === "ajout-palier") {
    const der = plan.paliers[plan.paliers.length - 1];
    plan.paliers.push({ capital: (der?.capital ?? 0) * 2 || 50000, cibles: clone(der?.cibles ?? {}) });
  } else if (t.dataset.supprPalier) plan.paliers.splice(+t.dataset.supprPalier, 1);
  else if (t.id === "ajout-tranche") plan.apport.protection.push({ horizonMaxAnnees: null, part: 0 });
  else if (t.dataset.supprTranche) plan.apport.protection.splice(+t.dataset.supprTranche, 1);
  else return;
  const ajout = { "ajout-palier": `#pal-${plan.paliers.length - 1}-capital`, "ajout-tranche": `#app-${plan.apport.protection.length - 1}-h` }[t.id];
  rendreReglages(); apresChangementPlan();
  $(ajout ?? (t.dataset.supprPalier ? "#ajout-palier" : "#ajout-tranche"))?.focus(); // la section est redessinée : le clavier garde sa place
});

// Boutons
$("#btn-annuler").addEventListener("click", () => {
  if (!etat.auteur) return; etat.brouillon = clone(etat.reference); rendreReglages(); apresChangementPlan(); });

function zoneDefautInitiale() {
  $("#zone-defaut").innerHTML = `<button type="button" class="lien" id="btn-defaut">Revenir au plan par défaut</button>`;
}
$("#zone-defaut").addEventListener("click", (e) => {
  if (e.target.id === "btn-defaut") {
    $("#zone-defaut").innerHTML = `<span class="small">Remplacer tous les réglages par ceux du fichier plan.js ?</span>
      <button type="button" id="defaut-oui">Oui, remplacer</button> <button type="button" class="lien" id="defaut-non">Non</button>`;
  } else if (e.target.id === "defaut-oui" && etat.auteur) {
    etat.brouillon = clone(PLAN); zoneDefautInitiale(); rendreReglages(); apresChangementPlan();
  } else if (e.target.id === "defaut-non") zoneDefautInitiale();
});

$("#btn-enregistrer").addEventListener("click", async () => {
  if (!etat.auteur) return;
  const bouton = $("#btn-enregistrer");
  bouton.disabled = true; bouton.textContent = "Enregistrement…";
  const majLe = new Date().toISOString();
  try {
    if (etat.db) {
      await etat.db.doc("plan/actuel").set({ plan: clone(etat.brouillon), majLe });
      etat.source = "partage";
    } else {
      // Plan identique à celui du site : rien de personnel à garder, il suivra ses mises à jour (null daté : le retour se propage aux autres appareils)
      const parDefaut = JSON.stringify(etat.brouillon) === JSON.stringify(PLAN);
      if (!memo.set("planLocal", { plan: parDefaut ? null : etat.brouillon, majLe })) throw { code: "stockage du navigateur plein ou bloqué" };
      etat.source = parDefaut ? "defaut" : "local";
    }
    etat.reference = clone(etat.brouillon); etat.majLe = majLe;
    $("#info-droits").textContent = etat.db ? "Enregistré. Tes proches voient ce plan." : "Enregistré dans ce navigateur.";
    confirmer("Plan enregistré");
  } catch (err) {
    $("#info-droits").textContent = `Échec de l'enregistrement (${err?.code ?? err?.message ?? "erreur"}). Tes modifications sont toujours là, réessaie dans un instant.`;
  }
  bouton.textContent = "Enregistrer le plan";
  rendreStatut();
});

monterAccueil(); // écouteurs de l'accueil (vues/accueil.js)
monterFiches(); // écouteurs des vues Fiches / Épargne idéale (vues/fiches.js), attachés à cet endroit comme avant le découpage

monterTransmission(); // écouteurs de la vue Transmission (vues/transmission.js), attachés à cet endroit comme avant le découpage

// ---------------------------------------------------------------- onglets
export function rendreVue() {
  const vues = { "#accueil": "accueil", "#epargne-ideale": "ideale", "#mon-profil": "profil", "#simulation": "profil", "#reequilibrage": "reequilibrage", "#trajectoire": "trajectoire", "#retraite": "retraite", "#transmission": "transmission", "#suivi": "suivi", "#fiches": "fiches", "#mon-plan": "plan" };
  const chemin = location.hash.split("?")[0]; // « #mon-profil?p=… » : seule la partie avant « ? » désigne l'onglet
  let vue = chemin.startsWith("#fiche-") ? "fiches" : vues[chemin] ?? "accueil";
  if (!visible($(`#lien-${vue}`)?.dataset.min, niveauCourant())) { vue = "accueil"; history.replaceState(null, "", "#accueil"); } // onglet masqué à ce niveau
  const avant = document.querySelector("section[id^='vue-']:not([hidden])")?.id;
  for (const v of ["accueil", "profil", "reequilibrage", "trajectoire", "retraite", "transmission", "ideale", "suivi", "fiches", "plan"]) {
    $(`#vue-${v}`).hidden = v !== vue;
    const lien = $(`#lien-${v}`);
    if (v === vue) lien.setAttribute("aria-current", "page"); else lien.removeAttribute("aria-current");
  }
  for (const a of document.querySelectorAll(".barre-bas a")) { if (a.dataset.vue === vue) a.setAttribute("aria-current", "page"); else a.removeAttribute("aria-current"); }
  $("#btn-menu").classList.toggle("ici", !document.querySelector('.barre-bas a[aria-current]'));
  $("#titre-vue").textContent = nomVue(vue, niveauCourant()); // titre de la page sur téléphone, à la place du nom de l'app
  document.documentElement.dataset.vue = vue;
  if (vue === "accueil") rendreAccueil();
  if (vue === "profil" && avant !== "vue-profil") ouvrirResultatProfil();
  if (vue === "trajectoire") rendreTrajectoire();
  if (vue === "retraite") rendreRetraite();
  if (vue === "transmission") rendreTransmission();
  if (vue === "suivi") ouvrirSuivi();
  if (vue === "fiches") rendreFiches();
  if (vue === "ideale") rendreEpargneIdeale();
  if (avant !== `vue-${vue}` || vue === "fiches") window.scrollTo(0, 0);
  centrerOngletActif();
  majDebordementOnglets();
}
// Barre d'onglets défilante (mobile) : centre l'onglet actif sans toucher au défilement vertical de la page
function centrerOngletActif() {
  const nav = document.querySelector("nav.onglets"), lien = nav?.querySelector('a[aria-current="page"]');
  if (!lien || nav.scrollWidth <= nav.clientWidth) return;
  const reduit = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  const x = lien.getBoundingClientRect().left - nav.getBoundingClientRect().left + nav.scrollLeft;
  nav.scrollTo({ left: x - (nav.clientWidth - lien.offsetWidth) / 2, behavior: reduit ? "auto" : "smooth" });
}
// Pose les classes qui estompent le bord de la barre quand des onglets dépassent à gauche ou à droite
function majDebordementOnglets() {
  const nav = document.querySelector("nav.onglets"); if (!nav) return;
  nav.classList.toggle("deborde-g", nav.scrollLeft > 2);
  nav.classList.toggle("deborde-d", nav.scrollLeft + nav.clientWidth < nav.scrollWidth - 2);
}
document.querySelector("nav.onglets")?.addEventListener("scroll", majDebordementOnglets, { passive: true });
window.addEventListener("resize", majDebordementOnglets);
// Rotation du téléphone, fenêtre redimensionnée : les graphiques sont redessinés à la nouvelle largeur
let minuterieLargeur = 0;
window.addEventListener("resize", () => {
  clearTimeout(minuterieLargeur);
  minuterieLargeur = setTimeout(() => { if (majGeometrie()) { rendreVue(); planifierTrajectoire(); } }, 200);
});
document.addEventListener("niveau:change", majDebordementOnglets);
window.addEventListener("hashchange", () => { ouvrirLienPartage(); rendreVue(); });

// ---------------------------------------------------------------- chargement du plan enregistré
function appliquerPlanEnregistre(doc, source) {
  const { plan, corrections } = validerPlan(doc.plan);
  signalerCorrectionsPlan(corrections);
  const etaitModifie = modifie();
  etat.reference = plan; etat.source = source; etat.majLe = doc.majLe;
  if (!etaitModifie) { etat.brouillon = clone(plan); rendreReglages(); }
  apresChangementPlan();
}

/** Plan personnalisé enregistré sur cet appareil, ou null (plan par défaut, plan partagé par son auteur, lien partagé). */
export const planPersonnel = () => { const l = etat.db || etat.partage ? null : memo.get("planLocal"); return l?.plan ? l : null; };
/** Relit le plan enregistré : après un import ou une synchronisation. Des réglages en cours de modification restent à l'écran. */
export function rechargerPlan() {
  if (etat.db) return;
  const local = memo.get("planLocal");
  if (local?.plan) appliquerPlanEnregistre(local, "local");
  else appliquerPlanEnregistre({ plan: clone(PLAN), majLe: null }, "defaut");
  rendreStatut();
}
/** Enregistre un plan importé à la place du plan actuel, réglages non enregistrés compris ; false si le navigateur refuse l'écriture. */
export function remplacerPlan(brut) {
  const { plan, corrections } = validerPlan(brut);
  if (etat.db || !memo.set("planLocal", { plan, majLe: new Date().toISOString() })) return false;
  etat.brouillon = clone(etat.reference); // rien « en cours » : le plan importé prend la place
  rechargerPlan();
  signalerCorrectionsPlan(corrections); // le plan écrit est déjà corrigé : sa relecture n'a plus rien à signaler
  return true;
}

async function brancherStockage() {
  const claude = window.claude;
  const db = claude?.use ? await claude.use("db") : null;
  etat.downloads = claude?.use ? await claude.use("downloads") : null;
  const user = claude?.use ? await claude.use("user") : null;
  if (!db) {
    etat.chargement = false;
    // Sur claude.ai sans base (visiteur non connecté) : lecture seule. En local : tout est permis.
    etat.auteur = !claude;
    etat.peutEnregistrer = etat.auteur;
    const local = memo.get("planLocal");
    if (local?.plan && etat.auteur) appliquerPlanEnregistre(local, "local");
    $("#info-droits").textContent = "Enregistrement dans ce navigateur uniquement.";
    appliquerDroitsPlan();
    brancherProches(null, null, true);
    rendreStatut();
    return;
  }
  etat.db = db;
  const peutEcrire = (await user?.canEdit?.()) ?? false;
  etat.peutEnregistrer = peutEcrire;
  etat.auteur = peutEcrire;
  $("#info-droits").textContent = "Le plan enregistré est celui que voient tes proches.";
  appliquerDroitsPlan();
  brancherProches(db, user, peutEcrire);

  const minuteur = setTimeout(() => { etat.chargement = false; $("#info-droits").textContent = "Le plan enregistré n'est pas joignable pour l'instant : le plan par défaut s'affiche."; rendreStatut(); }, 10000);
  db.doc("plan/actuel").onSnapshot((snap) => {
    if (!snap.metadata?.fromCache) clearTimeout(minuteur);
    etat.chargement = false;
    if (snap.exists && snap.data()?.plan) appliquerPlanEnregistre(snap.data(), "partage");
    else {
      // Rien de partagé : reprendre un plan enregistré auparavant dans ce navigateur
      const local = memo.get("planLocal");
      if (local?.plan && !modifie() && etat.auteur) {
        etat.brouillon = validerPlan(local.plan).plan; rendreReglages();
        $("#info-droits").textContent = "Plan retrouvé dans ce navigateur : enregistre-le pour que tes proches le voient.";
      }
      apresChangementPlan();
    }
  }, (err) => {
    clearTimeout(minuteur); etat.chargement = false;
    $("#info-droits").textContent = `Plan enregistré illisible (${err.code}). Le plan par défaut s'affiche.`;
    rendreStatut();
  });
}

// ---------------------------------------------------------------- scénarios hors enregistrement
// Deux situations où le profil affiché n'est PAS celui qui est enregistré (voir horsSauvegarde) :
//   • scénario partagé : ouvert par un lien « #mon-profil?p=… », remplace l'affichage sans toucher aux profils enregistrés ;
//   • simulation What-If : valeurs proposées par l'assistant, appliquées en mémoire, annulables.
export function majBandeauScenario() {
  const b = $("#bandeau-scenario");
  if (!b) return;
  const partage = !!etat.partage, sim = !!etat.simulation;
  b.hidden = !(partage || sim);
  if (!b.hidden) {
    $("#bandeau-texte").textContent = partage
      ? `Scénario partagé : tu peux le modifier et le simuler, rien n'est enregistré dans tes profils.${sim ? " Une simulation What-If est en cours." : ""}`
      : "Simulation What-If en cours : rien n'est enregistré tant que tu ne gardes pas ces valeurs.";
    $("#bandeau-annuler").hidden = !sim;
    $("#bandeau-garder").hidden = !(sim && !partage);
    $("#bandeau-retour").hidden = !partage;
  }
  rendreEtatProfil();
}
const finSimulationEvt = () => document.dispatchEvent(new CustomEvent("simulation:change", { detail: { active: false } }));
export function retirerParamPartage() { if (/[?&]p=/.test(location.hash)) history.replaceState(null, "", `${location.pathname}${location.search}#mon-profil`); }

/** Ouvre le scénario du lien courant (si présent et valide). N'écrase ni le profil enregistré ni son brouillon. */
function ouvrirLienPartage() {
  const l = lireProfilPartage();
  if (!l) return false;
  if (etat.partage === l.code) return true;
  if (profilModifie()) sauverProfilCourant(); // modifications en attente du profil enregistré : sauvées avant de passer au scénario
  const avait = !!etat.simulation;
  etat.simulation = null;
  etat.partage = l.code;
  etat.profil = l.profil;
  signalerCorrections(l.corrections);
  remplirProfil(); rendreResultats(); planifierTrajectoire();
  rendreProches(); majBandeauScenario();
  if (avait) finSimulationEvt();
  document.dispatchEvent(new CustomEvent("profil:change"));
  return true;
}
/** Quitte le scénario partagé et/ou la simulation : retour au profil enregistré (avec son brouillon). */
export function retourMonProfil() {
  if (!etat.partage && !etat.simulation) return;
  const avait = !!etat.simulation, c = proches.courant, d = docCourant();
  const de = memo.get("profil-v2-de");
  const brouillon = de == null || de === `${c.col}:${c.id}` ? memo.get("profil-v2") : null;
  etat.partage = null; etat.simulation = null;
  retirerParamPartage();
  const base = c.col === "exemple" ? PROFIL_EXEMPLE : PROFIL_VIDE;
  chargerDansFormulaire(brouillon ? fusion(base, brouillon) : c.col !== "exemple" && d ? profilDeFiche(d).profil : clone(base));
  rendreProches();
  if (avait) finSimulationEvt();
  document.dispatchEvent(new CustomEvent("profil:change"));
}

/**
 * Applique un patch validé par l'assistant (liste blanche) sur une copie du profil, puis recalcule tout.
 * La simulation reste en mémoire : voir horsSauvegarde (aucune écriture du profil ni du brouillon).
 */
function appliquerSimulation(patch) {
  try {
    const avant = etat.resultat?.achat?.ideal?.age ?? null;
    if (!etat.simulation) {
      if (profilModifie()) sauverProfilCourant(); // un profil modifié à l'instant est enregistré AVANT de simuler
      etat.simulation = { base: clone(etat.profil) };
    }
    const p = clone(etat.profil);
    const ageLegalPlan = etat.brouillon.hypotheses?.ageRetraite ?? 64;
    for (const [chemin, v] of Object.entries(patch)) ecrire(p, chemin, chemin === "retraite.ageDepart" && v === ageLegalPlan ? null : v); // l'âge du plan = pas d'âge choisi
    etat.profil = completerProfil(p);
    remplirProfil(); rendreResultats(); planifierTrajectoire();
    if (!$("#vue-ideale").hidden) rendreEpargneIdeale();
    majBandeauScenario();
    const apres = etat.resultat?.achat?.ideal?.age ?? null;
    const resume = apres != null && avant != null && apres !== avant ? `Âge d'achat idéal : ${avant} → ${apres} ans. Résultats et trajectoire recalculés.`
      : apres != null && avant == null ? `Âge d'achat idéal : ${apres} ans. Résultats et trajectoire recalculés.`
      : "Résultats, rééquilibrage et trajectoire recalculés.";
    return { ok: true, resume };
  } catch (err) {
    console.error("simulation What-If", err);
    annulerSimulation();
    return { ok: false, erreur: "calcul impossible" };
  }
}
function annulerSimulation() {
  if (!etat.simulation) return false;
  const base = etat.simulation.base;
  etat.simulation = null;
  chargerDansFormulaire(base); // remet le profil d'avant et réaffiche le bandeau
  finSimulationEvt();
  return true;
}
function garderSimulation() {
  if (!etat.simulation || etat.partage) return;
  etat.simulation = null;
  memo.set("profil-v2", etat.profil);
  majBandeauScenario();
  planifierSauvegardeProfil();
  finSimulationEvt();
}
$("#bandeau-annuler").addEventListener("click", () => annulerSimulation());
$("#bandeau-garder").addEventListener("click", garderSimulation);
$("#bandeau-retour").addEventListener("click", retourMonProfil);

// Bouton « Partager ce profil » : lien magique copié dans le presse-papiers
$("#btn-partager").addEventListener("click", async () => {
  const bouton = $("#btn-partager"), msg = $("#msg-partage");
  const url = `${location.href.split("#")[0]}#mon-profil?p=${encoderProfilPartage(etat.profil, PROFIL_VIDE)}`;
  if (url.length > 8000) { msg.textContent = "Ce profil est trop volumineux pour tenir dans un lien : utilise plutôt l'export .json."; return; }
  let ok = false;
  try { await navigator.clipboard.writeText(url); ok = true; } catch {
    const t = document.createElement("textarea");
    t.value = url; t.style.position = "fixed"; t.style.opacity = "0";
    document.body.appendChild(t); t.select();
    try { ok = document.execCommand("copy"); } catch { ok = false; }
    t.remove();
  }
  if (ok) {
    bouton.querySelector(".txt").textContent = " Lien copié ✓";
    setTimeout(() => { bouton.querySelector(".txt").textContent = " Partager ce profil"; }, 2200);
    msg.textContent = "Lien copié. Il contient tes montants (revenus, placements…) mais ni prénom ni nom d'établissement : ne l'envoie qu'à des personnes de confiance. Les données restent dans l'adresse (après le #), elles ne sont envoyées à aucun serveur.";
  } else {
    msg.innerHTML = `Copie automatique impossible : copie ce lien à la main. <input class="texte" id="lien-partage" type="text" readonly value="${echapper(url)}" style="width:100%;margin-top:6px">`;
    $("#lien-partage").select();
  }
});

// ---------------------------------------------------------------- PWA : service worker et état du réseau
// Les calculs sont 100 % locaux : hors-ligne, seule l'IA en ligne est suspendue (assistant.js gère son propre bandeau).
function majReseau() {
  const horsLigne = navigator.onLine === false;
  document.documentElement.dataset.reseau = horsLigne ? "hors-ligne" : "en-ligne";
  const pastille = $("#indicateur-horsligne");
  if (pastille) pastille.hidden = !horsLigne;
}
window.addEventListener("online", majReseau);
window.addEventListener("offline", majReseau);
majReseau();

// Service worker : HTTPS ou localhost uniquement (contrainte du navigateur). Un échec d'enregistrement n'est jamais bloquant.
if ("serviceWorker" in navigator && (location.protocol === "https:" || ["localhost", "127.0.0.1", "[::1]"].includes(location.hostname))) {
  window.addEventListener("load", () => {
    navigator.serviceWorker.register("service-worker.js").then(surveillerMiseAJour).catch((e) => console.warn("PWA : service worker non enregistré", e));
  });
}

// Nouvelle version installée pendant qu'un ancien worker contrôle la page : bandeau « Recharger » au lieu d'un remplacement silencieux.
function surveillerMiseAJour(registration) {
  const bandeau = $("#bandeau-maj");
  if (!bandeau || !navigator.serviceWorker.controller) return; // premier chargement : rien à mettre à jour
  const proposer = (worker) => {
    bandeau.hidden = false;
    $("#bandeau-maj-recharger").onclick = () => {
      let recharge = false;
      navigator.serviceWorker.addEventListener("controllerchange", () => { if (!recharge) { recharge = true; location.reload(); } });
      worker.postMessage("passer-a-la-nouvelle-version");
    };
  };
  if (registration.waiting) proposer(registration.waiting);
  registration.addEventListener("updatefound", () => {
    const worker = registration.installing;
    worker?.addEventListener("statechange", () => { if (worker.state === "installed") proposer(worker); });
  });
}

// Alerte de millésime fiscal : bandeau d'information, masquable ; le masquage est mémorisé par appareil (jamais synchronisé)
function montrerAlerteMillesime() {
  try {
    const alerte = alerteMillesime();
    if (!alerte) return;
    const cle = `alerte-millesime-vue:${alerte.annee}`;
    let vue = false;
    try { vue = localStorage.getItem(cle) === "1"; } catch { /* stockage indisponible : on affiche le bandeau */ }
    const ancre = $("#bandeau-scenario");
    if (vue || !ancre) return;
    const b = document.createElement("div");
    b.className = "bandeau";
    b.id = "alerte-millesime";
    b.setAttribute("role", "status");
    b.style.cssText = "display:flex;align-items:center;justify-content:space-between;gap:8px 12px;flex-wrap:wrap;margin:0 0 12px";
    const texte = document.createElement("span");
    texte.textContent = alerte.texte;
    const bouton = document.createElement("button");
    bouton.type = "button";
    bouton.textContent = "Masquer";
    bouton.addEventListener("click", () => {
      try { localStorage.setItem(cle, "1"); } catch { /* sans effet bloquant */ }
      b.remove();
    });
    b.append(texte, bouton);
    ancre.insertAdjacentElement("beforebegin", b);
  } catch { /* l'alerte ne doit jamais empêcher le démarrage */ }
}

// Centre d'alertes proactives (alertes.js) : calcul local, masquage par période, par profil et par appareil (jamais synchronisé).
// Les alertes d'un niveau supérieur ne sont pas affichées ; textContent seulement (le texte vient de calculs, jamais de HTML).
let alertesCourantes = [], alertesProfil = null; // dernières alertes calculées sur le profil réel, et le profil concerné
const cleMasquageAlerte = (a) => `alerte-vue:${cleProfilCourant()}:${a.cle}`;
function afficherAlertes() {
  const bloc = $("#bloc-alertes");
  if (!bloc) return;
  const visibles = alertesCourantes.filter((a) => visible(a.min, niveauCourant()) && !memo.get(cleMasquageAlerte(a))); // le titre ne compte que ce qui se lit à ce niveau
  bloc.replaceChildren();
  for (const a of visibles) {
    const carte = document.createElement("div");
    carte.className = `alerte-carte ${a.niveau}`;
    if (a.min) carte.dataset.min = a.min;
    const titre = document.createElement("b"); titre.textContent = a.titre;
    const texte = document.createElement("p"); texte.textContent = a.texte;
    const actions = document.createElement("div"); actions.className = "alerte-actions";
    if (a.vue) {
      const voir = document.createElement("a");
      voir.className = "lien-fiche"; voir.href = `#${a.vue}`; voir.textContent = "Voir";
      actions.append(voir);
    }
    if (a.fiche && FICHES[a.fiche]) {
      const fiche = document.createElement("a");
      fiche.className = "lien-fiche"; fiche.href = `#fiche-${a.fiche}`; fiche.textContent = `Fiche ${FICHES[a.fiche]}`;
      actions.append(fiche);
    }
    if (a.action === "exporter") {
      const exporter = document.createElement("button");
      exporter.type = "button"; exporter.textContent = "Exporter mes données";
      exporter.addEventListener("click", async () => { const echec = await exporterDonnees(); if (echec) texte.textContent = echec; }); // réussi : le rappel disparaît
      actions.append(exporter);
    }
    const masquer = document.createElement("button");
    masquer.type = "button"; masquer.textContent = "Masquer";
    masquer.addEventListener("click", () => { memo.set(cleMasquageAlerte(a), true); afficherAlertes(); }); // aucun recalcul
    actions.append(masquer);
    carte.append(titre, texte, actions);
    bloc.append(carte);
  }
  bloc.hidden = visibles.length === 0;
  $("#ac-alertes-titre").textContent = visibles.length > 1 ? `${visibles.length} points à surveiller` : visibles[0]?.titre ?? "";
}
/** Après un export : le rappel de sauvegarde n'a plus lieu d'être. */
export function rafraichirAlertes() { alertesCourantes = alertesCourantes.filter((a) => a.id !== "sauvegarde"); afficherAlertes(); }
// `gele` : situation future simulée. Profil partagé ou exemple intact : aucune alerte. Simulation What-If ou situation future : on garde
// les dernières alertes du profil réel, sans rien recalculer.
function majAlertes(analyse, gele = false) {
  try {
    const bloc = $("#bloc-alertes");
    if (!bloc) return;
    rendreEtatSauvegarde();
    if (etat.partage || exempleAffiche()) { alertesCourantes = []; alertesProfil = null; bloc.replaceChildren(); bloc.hidden = true; return; }
    if (etat.simulation || gele) {
      if (alertesProfil !== cleProfilCourant()) { alertesCourantes = []; alertesProfil = null; }
      afficherAlertes();
      return;
    }
    let releves = null, reference = null;
    try { const { suivi, test } = suiviCourant(); if (!test && suivi?.releves?.length) { releves = suivi.releves; reference = suivi.reference ?? null; } } catch { /* sans Suivi : pas de bilan mensuel */ }
    try { alertesCourantes = detecterAlertes(etat.brouillon, profilPourMoteur(), { analyse, releves, reference, sauvegarde: etat.db || memo.get("sync-config")?.code ? null : suivreSauvegarde() }); alertesProfil = cleProfilCourant(); }
    catch (e) { console.warn("Alertes indisponibles", e); alertesCourantes = []; }
    afficherAlertes();
  } catch (e) { console.warn("Alertes : rendu impossible", e); }
}

// ---------------------------------------------------------------- démarrage
// Toute exception d'ici à la fin du chargement des profils (brancherStockage) affiche l'écran de secours (ui/secours.js).
signalerCorrections(PROFIL_INITIAL.corrections);
// Montants et année des textes fixes d'index.html : <span data-bareme="plafonds.pea"> est rempli depuis fiscalite/<année>.js
for (const el of document.querySelectorAll("[data-bareme]")) { const v = lire(FISCALITE, el.dataset.bareme); el.textContent = el.dataset.bareme === "millesime" ? v : eur(v); }
rendreChampsPlacements();
remplirProfil();
rendreReglages();
rendreVue();
apresChangementPlan();
montrerAlerteMillesime();
majBandeauScenario(); // lien partagé ouvert au chargement : bandeau « Scénario partagé »
// Assistant : lit le plan, le profil et le dernier résultat à chaque question (aucun état dupliqué)
monterAssistant({
  getContexte: () => ({ plan: etat.brouillon, res: etat.resultat, profil: etat.profil, niveau: niveauCourant(), tauxDuJour: etat.tauxDuJour }), // le niveau règle seulement le ton de la réponse
  getCleProfil: cleProfilCourant, // historique du chat : une clé par profil (chat-hist:<col>:<id>)
  appliquerPatch: appliquerSimulation,
  annulerSimulation,
});
const stockageBranche = brancherStockage();
demarrerSynchro();
majSelecteurNiveau();
majLibelles();
if (PREMIER_LANCEMENT) { if (DONNEES_EXISTANTES || etat.partage) ouvrirChoixNiveau(); else ouvrirDecouverte(); } // une seule fenêtre à la première visite
// Démarrage réussi une fois les profils chargés ; un rejet reste non géré, donc signalé à l'écran de secours
stockageBranche.then(() => { document.documentElement.dataset.demarre = "1"; });
