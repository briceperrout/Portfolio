import { PLAFONDS, ABATTEMENT_AV, DMTG, TAUX_LIVRETS, PRELEVEMENTS, enTaux, decomposerSalaire, foyerFiscal, revenuImposableSalaires, impotBareme, economieDeduction, microEntreprise, remunerationSociete, optimiserRemuneration, plafondPERIndependant } from "./fiscal.js";
import { echapperRegex as echapperRegexp } from "./utilitaires.js";
import { projetLocatifDe, dureeCredit, capitalRestantLogement } from "./locatif.js";
import { mensualitesConsoAn } from "./credits.js";
import { tauxFiscalScpi } from "./alternatifs.js";
// =====================================================================
//  MOTEUR — applique PLAN à un profil. Aucune valeur financière ici.
//  Allocation : 1 sécurité → 2 paliers → 3 âge → 4 apport → 5 comptes
//  Puis : rééquilibrage progressif des placements existants,
//         âge idéal d'achat de la résidence principale.
// =====================================================================

const FORMAT_EUR = new Intl.NumberFormat("fr-FR", { style: "currency", currency: "EUR", maximumFractionDigits: 0 });
const FORMAT_NB = new Intl.NumberFormat("fr-FR", { maximumFractionDigits: 1 });
const eur = (x) => FORMAT_EUR.format(x);
const pct = (x) => `${FORMAT_NB.format(Math.round(x * 10) / 10)} %`;
const somme = (o) => Object.values(o ?? {}).reduce((s, x) => s + (Number(x) || 0), 0);

// ------------------------------------------------------------- foyer
// Ramène un couple à un profil « foyer » : âge de référence, salaires
// additionnés, PEA cumulés, plafond PER du foyer. Sans couple : inchangé.
// Hausse annuelle du salaire du foyer sur les 10 prochaines années (en %) :
// déduite du « salaire dans 10 ans » saisi, sinon l'hypothèse du plan.
// Évolution de carrière : hausse du salaire AU-DESSUS de l'inflation, selon l'âge
export function carriereDe(plan, profil) {
  const C = plan.carrieres ?? {};
  return C[profil.carriere] ?? C[C.defaut] ?? { phases: [[99, 0]] };
}
export function hausseReelle(carriere, age) {
  for (const [jusqua, reel] of carriere.phases ?? []) if (age < jusqua) return reel;
  return 0;
}
// Salaire dans y ans / salaire d'aujourd'hui, inflation comprise
export function facteurCarriere(plan, profil, y, age0 = profil.agePrincipal ?? profil.age ?? 30) {
  const infl = (plan.hypotheses?.inflation ?? 0) / 100, c = carriereDe(plan, profil);
  let f = 1;
  for (let k = 0; k < y; k++) f *= 1 + infl + hausseReelle(c, age0 + k) / 100;
  return f;
}
// Avec un « salaire dans 10 ans » saisi : hausse du foyer sur 10 ans qui y mène
function hausseSur10Ans(plan, p, c) {
  if (!(p.salaireDans10Ans > 0)) return null;
  const s = p.salaireNetMensuel ?? 0, cs = c ? c.salaireNetMensuel ?? 0 : 0;
  const t0 = s + cs, t10 = p.salaireDans10Ans + cs * facteurCarriere(plan, p, 10, c?.age ?? p.age);
  return t0 > 0 && t10 > 0 ? (Math.pow(t10 / t0, 0.1) - 1) * 100 : null;
}
// Salaire dans y ans / salaire d'aujourd'hui : profil de carrière, ou salaire espéré dans 10 ans puis carrière
export function facteurSalaire(plan, profil, y) {
  const age0 = profil.agePrincipal ?? profil.age ?? 30;
  if (profil.hausseSalaire10 == null) return facteurCarriere(plan, profil, y, age0);
  const g1 = profil.hausseSalaire10 / 100;
  return y <= 10 ? Math.pow(1 + g1, y) : Math.pow(1 + g1, 10) * facteurCarriere(plan, profil, y - 10, age0 + 10);
}

/** Années à ajouter aux âges du calcul (âge de référence du couple) pour retrouver ton âge ; 0 si tu es seul(e) ou en calcul « pour toi seul ». */
export function ecartAgeFoyer(plan, p) {
  const f = normaliserFoyer(plan, p);
  return Math.round((Number(f.agePrincipal ?? f.age) || 0) - (Number(f.age) || 0));
}
/** Âge suivi par le calcul d'un couple, en toutes lettres. */
export const libelleAgeFoyer = (plan) => (plan.foyer?.ageReference === "plus-age" ? "l'âge du plus âgé de vous deux" : "la moyenne de vos deux âges");
export function normaliserFoyer(plan, p) {
  if (p._foyer) return p;
  // Concubinage, calcul « pour toi seul » : ton salaire, ton épargne, tes placements (impôts séparés de toute façon)
  if (p.foyer?.actif && p.foyer.statut === "concubin" && p.foyer.vue === "moi") return { ...normaliserFoyer(plan, { ...p, foyer: { ...p.foyer, actif: false } }), foyerSuccession: p.foyer }; // foyerSuccession : situation réelle, lue par succession.js
  const c = p.foyer?.actif ? p.conjoint ?? {} : null;
  if (!c) return { ...p, _foyer: true, personnes: 1, couple: false, agePrincipal: p.age, ageEmprunteur: p.age, peaPrincipal: p.pea, hausseSalaire10: hausseSur10Ans(plan, p, null), jeune: (p.age ?? 99) <= 25, nbJeunes: (p.age ?? 99) <= 25 ? 1 : 0 };
  const age1 = p.age ?? 0, age2 = c.age > 0 ? c.age : age1;
  const ageRef = plan.foyer?.ageReference === "plus-age" ? Math.max(age1, age2) : Math.round((age1 + age2) / 2);
  const peas = [p.pea, c.pea].filter((x) => x?.ouvert);
  const dates = peas.map((x) => x.dateOuverture).filter(Boolean).sort();
  const marie = p.foyer.statut !== "concubin";
  const estimPER = (sal) => plafondPEREstime(plan, sal);
  const perPrincipal = plafondPERIndependantDe(plan, p) ?? estimPER(p.salaireNetMensuel);
  return {
    ...p, _foyer: true, personnes: 2, couple: true, marie, hausseSalaire10: hausseSur10Ans(plan, p, c), jeune: age1 <= 25 || age2 <= 25, nbJeunes: (age1 <= 25 ? 1 : 0) + (age2 <= 25 ? 1 : 0),
    age: ageRef, agePrincipal: age1, ageConjoint: age2, ageEmprunteur: Math.max(age1, age2),
    salaireNetMensuel: (p.salaireNetMensuel ?? 0) + (c.salaireNetMensuel ?? 0),
    // Concubinage : chacun a son budget, le foyer épargne la somme des deux. Mariés : épargne et dépenses saisies pour le foyer.
    ...(marie ? {} : { epargneMensuelle: (p.epargneMensuelle ?? 0) + (Number(c.epargneMensuelle) || 0), depensesMensuelles: (p.depensesMensuelles ?? 0) + (Number(c.depensesMensuelles) || 0) }),
    peaPrincipal: p.pea,
    pea: { ouvert: peas.length > 0, versements: peas.reduce((s, x) => s + (x.versements ?? 0), 0), dateOuverture: dates[dates.length - 1], etablissement: p.pea?.etablissement },
    // Marié ou pacsé : plafonds PER mutualisables ; concubinage : seul celui de la personne qui verse
    plafondPEREstime: marie ? perPrincipal + estimPER(c.salaireNetMensuel) : perPrincipal,
  };
}

// ------------------------------------------------------------- outils
export function capitalDe(profil) {
  return profil.placements ? somme(profil.placements) : profil.capital ?? 0;
}

// ------------------------------------------------------------- allocation en 3 familles (niveau Débutant)
// Simple regroupement d'affichage des classes d'actifs de l'allocation cible : il ne change aucun calcul.
export const FAMILLES_ALLOCATION = [
  { id: "abri", libelle: "À l'abri", classes: ["securite", "projet"] },
  { id: "prudent", libelle: "Prudent", classes: ["prudent", "or"] },
  { id: "dynamique", libelle: "Dynamique", classes: ["bourse", "bitcoin", "scpi"] },
];
/** [{ id, libelle, classes, montant, part }] : montant = somme des classes de la famille, part = % du total de l'allocation. */
export function grouperAllocation(alloc) {
  const total = FAMILLES_ALLOCATION.reduce((t, f) => t + f.classes.reduce((s, c) => s + (Number(alloc?.[c]) || 0), 0), 0);
  return FAMILLES_ALLOCATION.map((f) => {
    const montant = f.classes.reduce((s, c) => s + (Number(alloc?.[c]) || 0), 0);
    return { ...f, montant, part: total > 0 ? (100 * montant) / total : 0 };
  });
}

// ------------------------------------------------------------- placements regroupés (niveau Débutant)
// Le débutant saisit 4 montants ; le détail compte par compte en découle. « autres » est trop hétérogène : lecture seule.
export const GROUPES_PLACEMENTS = {
  livrets: ["livretA", "ldds", "lep", "livretJeune", "livretBancaire"],
  assuranceVie: ["assuranceVie", "assuranceVieUC"],
  bourse: ["pea", "cto"],
  autres: ["per", "scpi", "orPhysique", "plateformeCrypto", "coldWallet", "epargneSalariale", "pel", "comptesEtrangers"],  // comptesEtrangers : solde dérivé (devises.js), lecture seule, jamais réécrit par repartirGroupe
};
const GROUPES_MODIFIABLES = ["livrets", "assuranceVie", "bourse"];
const TOLERANCE_GROUPE = 1; // € : écart d'arrondi toléré entre le détail saisi et la répartition automatique

/** Somme des comptes d'un groupe (0 si le groupe est inconnu). */
export function totalGroupe(placements, groupe) {
  return (GROUPES_PLACEMENTS[groupe] ?? []).reduce((s, id) => s + (Number(placements?.[id]) || 0), 0);
}

// Couple (calcul à deux) : les plafonds « par personne » sont doublés, comme dans repartirEnEnveloppes
const nbPersonnes = (profil) => (profil?.foyer?.actif && !(profil.foyer.statut === "concubin" && profil.foyer.vue === "moi") ? 2 : 1);
const plafondCompte = (plan, id, personnes) => { const e = plan.enveloppes?.[id]; return e?.plafond == null ? Infinity : e.plafond * (e.parPersonne ? personnes : 1); };

/**
 * Répartition automatique et prudente d'un montant dans un groupe, sans muter `placements`.
 * - livrets : Livret A jusqu'à son plafond, puis LDDS, puis livret bancaire (LEP et Livret Jeune : conditions d'éligibilité, jamais automatiques) ;
 * - assuranceVie : tout en fonds euros ; - bourse : PEA jusqu'à son plafond de versements, le surplus en compte-titres.
 * Les autres comptes du groupe sont remis à 0 ; un montant négatif ou invalide vaut 0. Groupe « autres » ou inconnu : copie inchangée.
 */
export function repartirGroupe(plan, groupe, montant, placements = {}, profil = {}) {
  const r = { ...placements };
  if (!GROUPES_MODIFIABLES.includes(groupe)) return r;
  const m = Number.isFinite(Number(montant)) ? Math.max(0, Math.round(Number(montant))) : 0;
  const n = nbPersonnes(profil);
  for (const id of GROUPES_PLACEMENTS[groupe]) r[id] = 0;
  if (groupe === "livrets") {
    r.livretA = Math.min(m, plafondCompte(plan, "livretA", n));
    r.ldds = Math.min(m - r.livretA, plafondCompte(plan, "ldds", n));
    r.livretBancaire = m - r.livretA - r.ldds;
  } else if (groupe === "assuranceVie") {
    r.assuranceVie = m;
  } else {
    r.pea = Math.min(m, plafondCompte(plan, "pea", n));
    r.cto = m - r.pea;
  }
  return r;
}

/**
 * Vrai si le détail du groupe saisi compte par compte s'écarte de la répartition automatique de son total :
 * la case débutant est alors en lecture seule. Un détail identique à ce que produirait le débutant (Livret A plein + LDDS) reste modifiable.
 */
export function groupePersonnalise(plan, placements, groupe, profil = {}) {
  if (!GROUPES_MODIFIABLES.includes(groupe)) return false;
  const auto = repartirGroupe(plan, groupe, totalGroupe(placements, groupe), placements, profil);
  return GROUPES_PLACEMENTS[groupe].some((id) => Math.abs((Number(placements?.[id]) || 0) - auto[id]) > TOLERANCE_GROUPE);
}

/**
 * Nouveaux `pea` et `assuranceVie` du profil après une répartition (null = inchangé) :
 * - un PEA ou une assurance-vie apparaît quand il n'y avait pas de contrat ouvert ;
 * - un PEA ouvert dont les versements égalaient le solde avant la saisie (`placementsAvant`) garde cette égalité (saisie chiffre par chiffre) ;
 * - sinon un contrat déjà ouvert garde ses versements et sa date.
 */
export function contratsApresRepartition(profil, placements, aujourdhui = new Date(), placementsAvant = null) {
  const pea = Number(placements?.pea) || 0, av = (Number(placements?.assuranceVie) || 0) + (Number(placements?.assuranceVieUC) || 0);
  const mois = `${aujourdhui.getFullYear()}-${String(aujourdhui.getMonth() + 1).padStart(2, "0")}`;
  const versements = Math.round(Number(profil?.pea?.versements) || 0);
  let nouveauPea = null;
  if (pea > 0 && !profil?.pea?.ouvert) nouveauPea = { ...(profil?.pea ?? {}), ouvert: true, versements: Math.round(pea), dateOuverture: profil?.pea?.dateOuverture || mois, etablissement: profil?.pea?.etablissement ?? "" };
  else if (profil?.pea?.ouvert && placementsAvant && versements === Math.round(Number(placementsAvant.pea) || 0) && versements !== Math.round(pea)) nouveauPea = { ...profil.pea, versements: Math.round(pea) };
  return { pea: nouveauPea, assuranceVie: av > 0 && !profil?.assuranceVie?.ouverte ? { ...(profil?.assuranceVie ?? {}), ouverte: true } : null };
}

/**
 * Découverte (« Mon plan en 5 questions ») : réponses → profil complet (hypothèses prudentes). Pur : `profilVide` (PROFIL_VIDE) est injecté.
 * Les placements sont ceux de la personne (livrets, bourse, assurance-vie), rangés dans les comptes par repartirGroupe. Le profil de
 * risque, que rien ne demande ici, est Équilibré : conseillé à tout âge, là où Dynamique mettrait 10 % du capital en bitcoin d'office.
 * @param {{ age?: number, salaireNetMensuel?: number, epargneMensuelle?: number, livrets?: number, bourse?: number, assuranceVie?: number, objectif?: "rp"|"epargne"|"retraite" }} r
 */
export function profilDepuisDecouverte(plan, r, profilVide, aujourdhui = new Date()) {
  const p = structuredClone(profilVide);
  const salaire = Math.max(0, Number(r.salaireNetMensuel) || 0);
  const epargne = Math.min(Math.max(0, Number(r.epargneMensuelle) || 0), salaire);
  const depenses = Math.max(0, salaire - epargne);
  Object.assign(p, { age: Math.round(Number(r.age) || 30), salaireNetMensuel: salaire, epargneMensuelle: epargne, depensesMensuelles: depenses, statutPro: "stable", pays: "FR", profilRisque: "equilibre" });
  // Au-delà de l'âge du taux plein, le revenu indiqué est en général une pension (statut modifiable dans « Mon profil »)
  if (p.age >= (plan.retraitePublique?.ageTauxPlein ?? 67)) p.statutPro = "retraite";
  for (const g of ["livrets", "bourse", "assuranceVie"]) p.placements = repartirGroupe(plan, g, Number(r[g]) || 0, p.placements, p);
  const contrats = contratsApresRepartition(p, p.placements, aujourdhui);
  if (contrats.pea) p.pea = contrats.pea;
  if (contrats.assuranceVie) p.assuranceVie = contrats.assuranceVie;
  if (r.objectif === "rp") {
    p.loyerMensuel = Math.round((0.28 * salaire) / 10) * 10;
    Object.assign(p.projetRP, { actif: true, prix: Math.max(100000, Math.round((80 * salaire) / 5000) * 5000), type: "ancien", imperatif: false, horizonAnnees: 5 });
  } else if (r.objectif === "retraite") {
    p.retraite = { revenu: Math.max(1000, Math.round(depenses / 50) * 50), ageDepart: p.age < 59 ? 60 : null };
  }
  return p;
}

export function profilRisque(plan, profil) {
  const P = plan.profilsRisque ?? {};
  const id = P[profil.profilRisque] ? profil.profilRisque : P.defaut;
  return { id, ...(P[id] ?? {}) };
}
/** Profils de risque conseillés à cet âge, le premier choix en tête, et la phrase qui l'explique. @returns {{ ok: string[], texte: string }} */
export function conseilRisque(age) {
  if (age < 40) return { ok: ["dynamique", "equilibre"], texte: "Conseil à ton âge : Dynamique, ou Équilibré si les baisses de la bourse t'inquiètent. Jeune, tu as le temps de traverser les crises : le profil Prudent te ferait perdre beaucoup de rendement, et le plan devient de toute façon plus prudent en vieillissant." };
  if (age < 55) return { ok: ["equilibre", "dynamique"], texte: "Conseil à ton âge : Équilibré ou Dynamique. Le plan commence déjà à sécuriser une partie des placements chaque année à partir de la quarantaine." };
  return { ok: ["equilibre", "prudent"], texte: "Conseil à ton âge : Équilibré ou Prudent. La retraite approche : mieux vaut ne pas dépendre d'une forte baisse de la bourse juste avant d'avoir besoin de l'argent." };
}
export const resideEnFrance = (profil) => !profil.pays || profil.pays === "FR";
// Conséquences d'un départ de France sur chaque enveloppe détenue (solde > 0). Fonction pure, à confirmer auprès de l'établissement.
// Un pays peut porter `etnc: true` dans plan.residence.pays (État ou territoire non coopératif) : le PEA y est alors clôturé.
// Les comptes étrangers (profil.comptesEtrangers) ne sont pas concernés : ils sont déjà hors de France.
export function consequencesDepart(plan, profil, codePays) {
  const pays = plan.residence?.pays?.[codePays] ?? plan.residence?.pays?.AUTRE ?? {};
  const nomPays = pays.libelle ?? "le pays de destination";
  const regles = {
    lep: ["cloturer", "Réservé aux résidents fiscaux de France : à clôturer au départ."],
    ldds: ["cloturer", "Réservé aux résidents fiscaux de France : à clôturer au départ."],
    livretJeune: ["cloturer", "Réservé aux résidents fiscaux de France : à clôturer au départ."],
    livretA: ["conserver", "Le livret peut être conservé ; ses intérêts restent exonérés en France."],
    livretBancaire: ["conserver", "Compte conservé ; ses intérêts sont imposables dans le pays de résidence selon la convention."],
    pel: ["conserver", "Le plan est conservé mais aucun nouveau versement ni nouveau plan n'est possible depuis l'étranger."],
    pea: pays.etnc === true
      ? ["cloturer", `${nomPays} est un État ou territoire non coopératif : le PEA doit être clôturé.`]
      : ["conserver", "Le PEA est conservé (loi PACTE) ; plus de versements possibles depuis l'étranger, gains imposés selon le pays de résidence."],
    assuranceVie: ["conserver", "Contrat conservé ; la fiscalité des rachats dépend de la convention fiscale avec le pays de résidence."],
    assuranceVieUC: ["conserver", "Contrat conservé ; la fiscalité des rachats dépend de la convention fiscale avec le pays de résidence."],
    per: ["gelerVersements", "Plan conservé, mais les versements ne sont plus déductibles en France : on les arrête."],
    epargneSalariale: ["conserver", "Avoirs conservés auprès du teneur de compte de l'entreprise ; la sortie reste soumise aux règles françaises."],
    cto: ["conserver", "Compte conservé ; plus-values imposables selon le pays de résidence (voir l'exit tax ci-dessus)."],
    plateformeCrypto: ["conserver", "Actifs conservés ; imposition selon le pays de résidence."],
    coldWallet: ["conserver", "Actifs conservés ; imposition selon le pays de résidence."],
    orPhysique: ["conserver", "Bien conservé ; imposition d'une revente selon le pays de résidence."],
    scpi: ["conserver", "Parts conservées ; les loyers restent imposables en France (revenus fonciers de source française)."],
  };
  const lignes = [];
  for (const [id, e] of Object.entries(plan.enveloppes ?? {})) {
    if (id === "comptesEtrangers") continue;
    const solde = Number(profil.placements?.[id]) || 0;
    if (!(solde > 0)) continue;
    const [action, explication] = regles[id] ?? ["conserver", "Compte conservé ; règles à vérifier auprès de l'établissement."];
    lignes.push({ id, libelle: e.libelle ?? id, solde, action, explication });
  }
  return lignes;
}
export const NOTE_CONSEQUENCES_DEPART = "Règles à confirmer auprès de l'établissement avant le départ.";
export function paysDe(plan, profil) {
  const P = plan.residence?.pays ?? {};
  const p = P[profil.pays] ?? P.AUTRE ?? {};
  const taux = profil.pays === "AUTRE" && profil.impotGainsPays != null && profil.impotGainsPays !== "" ? Number(profil.impotGainsPays) : p.impotGains;
  return { ...p, code: profil.pays, impotGains: taux ?? 0 };
}
// Un compte peut-il recevoir de l'argent neuf ? (LEP sous conditions, PEL existant seulement, comptes réservés aux résidents)
export function accepteArgentNeuf(plan, profil, id) {
  const e = plan.enveloppes[id] ?? {};
  if (e.nouveauxVersements === false) return false;
  if (e.condition && !profil[e.condition]) return false;
  if (!resideEnFrance(profil) && (plan.residence?.reserveesFrance ?? []).includes(id)) return false;
  if (id === "per" && profil.refusPER) return false;  // le proche a choisi de ne pas avoir de PER
  return true;
}

export function ciblesInterpolees(paliers, capital) {
  const ps = [...paliers].sort((a, b) => a.capital - b.capital);
  if (capital <= ps[0].capital) return { ...ps[0].cibles };
  const dernier = ps[ps.length - 1];
  if (capital >= dernier.capital) return { ...dernier.cibles };
  const i = ps.findIndex((p) => p.capital > capital);
  const a = ps[i - 1], b = ps[i];
  const t = (capital - a.capital) / (b.capital - a.capital);
  const res = {};
  for (const c of new Set([...Object.keys(a.cibles), ...Object.keys(b.cibles)])) {
    res[c] = (a.cibles[c] ?? 0) * (1 - t) + (b.cibles[c] ?? 0) * t;
  }
  return res;
}

export function montantSecurite(plan, profil) {
  const s = plan.securite;
  const C = profil.capital;
  const mois = Math.max(s.moisDepenses ?? 0, s.moisDepensesSelonStatut?.[profil.statutPro] ?? 0, profilRisque(plan, profil).moisDepenses ?? 0);
  let m = Math.max(s.minimum ?? 0, ((s.pourcentCapital ?? 0) / 100) * C, mois * (profil.depensesMensuelles ?? 0));
  if (s.plafond != null) m = Math.min(m, s.plafond);
  if (s.plafondPourcentCapital != null) m = Math.min(m, (s.plafondPourcentCapital / 100) * C);
  return Math.min(m, C);
}

export function partApportAProteger(plan, objectif) {
  const a = plan.apport;
  if (objectif.imperatif && objectif.horizonAnnees <= (a.horizonImperatifMax ?? 0)) return a.partSiImperatif ?? 100;
  return a.protection.find((x) => objectif.horizonAnnees <= (x.horizonMaxAnnees ?? Infinity))?.part ?? 0;
}

function retirerAuProrata(alloc, montant, poids) {
  let reste = montant;
  for (let tour = 0; tour < 10 && reste > 0.01; tour++) {
    const base = Object.entries(poids).map(([c, w]) => [c, (alloc[c] ?? 0) * w]).filter(([, x]) => x > 0);
    const total = base.reduce((s, [, x]) => s + x, 0);
    if (total === 0) break;
    let retire = 0;
    for (const [c, x] of base) {
      const r = Math.min(alloc[c], (reste * x) / total);
      alloc[c] -= r;
      retire += r;
    }
    reste -= retire;
  }
  return montant - reste;
}

function retirerDansLOrdre(alloc, montant, ordre, planchers = {}) {
  let reste = montant;
  for (const c of ordre) {
    const r = Math.max(0, Math.min((alloc[c] ?? 0) - (planchers[c] ?? 0), reste));
    alloc[c] -= r;
    reste -= r;
  }
  return montant - reste;
}

const entrees = (plan, c) =>
  (plan.remplissage[c] ?? []).map((e) => (typeof e === "string" ? { id: e, max: Infinity } : { id: e.id, max: e.max ?? Infinity }));

// Comptes dont on ne peut rien retirer pour l'instant (ex. PEA de moins de 5 ans)
export function comptesBloques(plan, profil) {
  const bloque = {};
  for (const [e, ans] of Object.entries(plan.reequilibrage?.sansRetraitAvantAnnees ?? {})) {
    if (!((profil.placements?.[e] ?? 0) > 0)) continue;
    const age = anneesDepuis(profil[e]?.dateOuverture);
    bloque[e] = age == null || age < ans;
  }
  if ((profil.placements?.per ?? 0) > 0 && profil.statutPro !== "retraite" && (profil.age ?? 0) < (plan.hypotheses?.ageRetraite ?? 64)) bloque.per = true;
  if ((profil.placements?.pel ?? 0) > 0) bloque.pel = true; // pas de retrait partiel : un retrait clôture le PEL
  if ((profil.placements?.epargneSalariale ?? 0) > 0) bloque.epargneSalariale = true; // PEE 5 ans, PER d'entreprise jusqu'à la retraite
  if ((profil.placements?.comptesEtrangers ?? 0) > 0) bloque.comptesEtrangers = true; // 401(k), 3a, etc. : jamais vendus pour rééquilibrer (mobilisables seulement en retraite)
  // Comptes qu'on ne vend jamais (l'or physique) : ce qu'on a est gardé
  for (const e of plan.reequilibrage?.jamaisVendre ?? []) if ((profil.placements?.[e] ?? 0) > 0) bloque[e] = true;
  return bloque;
}
// Montant minimum à garder par classe à cause des comptes bloqués
function planchersDe(plan, profil, bloque) {
  const pl = {};
  for (const [e, b] of Object.entries(bloque)) {
    if (!b) continue;
    const c = Object.keys(plan.classes).find((k) => entrees(plan, k).some((x) => x.id === e));
    if (c) pl[c] = (pl[c] ?? 0) + (profil.placements?.[e] ?? 0);
  }
  return pl;
}

function anneesDepuis(aaaaMm) {
  if (!aaaaMm) return null;
  const [a, m] = aaaaMm.split("-").map(Number);
  const now = new Date();
  return (now.getFullYear() - a) + (now.getMonth() + 1 - (m || 1)) / 12;
}

// ------------------------------------------------------------- 1 → 4 : classes
export function allocationCible(plan, profil, { rapide = false } = {}) {
  const C = profil.capital;
  const etapes = [];
  // Mode rapide (tirages Monte-Carlo) : les phrases ne sont pas construites du tout (formater les montants coûtait ~20 % d'une projection)
  const noter = rapide ? () => {} : (texte) => etapes.push(texte());
  const alloc = Object.fromEntries(Object.keys(plan.classes).map((c) => [c, 0]));

  alloc.securite = montantSecurite(plan, profil);
  noter(() => `Épargne de sécurité : ${eur(alloc.securite)} (le plus grand entre le minimum, ${plan.securite.pourcentCapital} % du capital et les mois de dépenses).`);

  const R = profilRisque(plan, profil);
  const cibles = ciblesInterpolees(plan.paliers, C);
  for (const [c, k] of Object.entries(R.multiplicateurs ?? {})) if (c in cibles && k != null) cibles[c] *= k;
  let disponible = C - alloc.securite;
  for (const [c, x] of Object.entries(cibles)) {
    if (c === plan.classeReste || !(c in alloc)) continue;
    const m = Math.min((x / 100) * C, disponible);
    alloc[c] += m;
    disponible -= m;
  }
  alloc[plan.classeReste] += disponible;
  if (R.libelle) noter(() => `Profil de risque : ${R.libelle}.`);
  noter(() => `Palier pour ${eur(C)} : ` + Object.entries(cibles).filter(([c, x]) => x > 0 && plan.classes[c]).map(([c, x]) => `${plan.classes[c].libelle} ${pct(x)}`).join(", ") + `, le reste en ${plan.classes[plan.classeReste].libelle}.`);

  const a = plan.age;
  const debut = a.ageDebut + (R.decalageAge ?? 0);
  const pointsAge = Math.min(Math.max(0, (profil.age - debut) * a.pointsParAn), a.maxPoints);
  const points = Math.min(100, pointsAge + (R.partPrudente ?? 0));
  if (points > 0) {
    const bascule = retirerAuProrata(alloc, (points / 100) * C, a.vitesseRelative);
    alloc.prudent += bascule;
    noter(() => `${[R.partPrudente > 0 ? `${pct(R.partPrudente)} pour le profil ${R.libelle?.toLowerCase()}` : "", pointsAge > 0 ? `${pct(pointsAge)} pour l'âge (${profil.age} ans, à partir de ${debut} ans)` : ""].filter(Boolean).join(" + ")} : ${eur(bascule)} basculés vers ${plan.classes.prudent.libelle}.`);
  }

  const obj = profil.objectifApport;
  if (obj?.montant > 0) {
    const part = partApportAProteger(plan, obj);
    const pris = retirerDansLOrdre(alloc, (obj.montant * part) / 100, plan.apport.prelevementSur, profil.planchers);
    alloc.projet += pris;
    noter(() => `Apport à protéger dès maintenant : ${eur(obj.montant)} (achat ${obj.horizonAnnees > 0 ? `${obj.imperatif ? "impératif " : ""}dans ${obj.horizonAnnees} an(s)` : obj.imperatif ? "impératif dès maintenant" : "possible dès maintenant"}), ${part} % protégé, soit ${eur(pris)} mis à l'abri.`);
  }

  // Garde-fous du profil (Prudent) sur le bitcoin, en fin d'allocation : ce qui est retiré va à la classe « reste »
  if ((R.bitcoinApresPrecaution || R.plafondBitcoinPct != null) && (alloc.bitcoin ?? 0) > 0) {
    const tol = plan.reequilibrage?.toleranceEuros ?? 0;
    const detenue = profil.precautionDetenue ?? precautionDetenue(plan, profil.placements);
    const incomplete = R.bitcoinApresPrecaution && detenue + tol < alloc.securite;
    const max = incomplete ? 0 : R.plafondBitcoinPct != null ? (R.plafondBitcoinPct / 100) * C : Infinity;
    if (alloc.bitcoin > max) {
      const retire = alloc.bitcoin - max;
      alloc.bitcoin = max;
      alloc[plan.classeReste] += retire;
      noter(() => incomplete
        ? `Bitcoin : rien tant que l'épargne de précaution n'est pas complète (${eur(detenue)} sur ${eur(alloc.securite)}, profil ${R.libelle?.toLowerCase() ?? ""}) ; ${eur(retire)} reportés sur ${plan.classes[plan.classeReste].libelle}.`
        : `Bitcoin limité à ${pct(R.plafondBitcoinPct)} du capital (profil ${R.libelle?.toLowerCase() ?? ""}) ; ${eur(retire)} reportés sur ${plan.classes[plan.classeReste].libelle}.`);
    }
  }
  return { capital: C, alloc, etapes };
}

/** Épargne de précaution détenue : total des enveloppes de la classe sécurité (livrets), lu dans des placements. */
export function precautionDetenue(plan, placements = {}) {
  return entrees(plan, "securite").reduce((s, e) => s + (Number(placements?.[e.id]) || 0), 0);
}

// ------------------------------------------------------------- 5 : comptes
// Répartit chaque classe sur les comptes. L'argent déjà placé sur un compte
// autorisé pour la classe y reste (passe 1) ; le reste suit l'ordre du plan.
export function repartirEnEnveloppes(plan, alloc, placements = {}, profil = {}) {
  const existant = { ...placements };
  const capacite = {};
  const n = profil.personnes ?? 1;
  for (const [id, e] of Object.entries(plan.enveloppes)) {
    const deja = placements[id] ?? 0;
    const titulaires = !e.parPersonne ? 1 : e.condition === "jeune" ? profil.nbJeunes ?? 1 : n; // Livret Jeune : les 25 ans ou moins seulement
    const plafond = e.plafond == null ? null : e.plafond * titulaires;
    if (!accepteArgentNeuf(plan, profil, id)) capacite[id] = deja;
    else if (id === "pea" && plafond != null) {
      const verse = profil.pea?.versements ?? deja;
      capacite[id] = deja + Math.max(0, plafond - verse);
    } else capacite[id] = Math.max(plafond ?? Infinity, deja);
  }
  const classes = Object.keys(plan.classes);
  const reste = Object.fromEntries(classes.map((c) => [c, alloc[c] ?? 0]));
  const ordre = Object.fromEntries(classes.map((c) => [c, reste[c] > 0.005 ? entrees(plan, c) : []])); // classe vide : rien à placer
  const utilise = Object.fromEntries(classes.map((c) => [c, new Map()]));
  const lignes = [];
  const placer = (c, e, m, source) => {
    const l = lignes.find((x) => x.classe === c && x.enveloppe === e.id);
    if (l) l.montant += m; else lignes.push({ classe: c, enveloppe: e.id, montant: m });
    utilise[c].set(e.id, (utilise[c].get(e.id) ?? 0) + m);
    capacite[e.id] -= m; reste[c] -= m;
    if (source) existant[source] -= m;
  };
  const borne = (c, e) => Math.min(reste[c], capacite[e.id] ?? 0, e.max - (utilise[c].get(e.id) ?? 0));

  // 1. L'argent déjà placé reste sur son compte
  for (const c of classes) for (const e of ordre[c]) {
    const m = Math.min(borne(c, e), existant[e.id] ?? 0);
    if (m > 0.005) placer(c, e, m, e.id);
  }
  // 2. Arbitrages dans le même contrat (ex. fonds euros → unités de compte)
  if (plan.reequilibrage?.arbitrageInterne) for (const c of classes) for (const e of ordre[c]) {
    const src = plan.enveloppes[e.id]?.arbitrageDepuis;
    if (!src) continue;
    const m = Math.min(borne(c, e), existant[src] ?? 0);
    if (m > 0.005) placer(c, e, m, src);
  }
  // 3. L'argent neuf suit l'ordre du plan
  for (const c of classes) for (const e of ordre[c]) {
    const m = borne(c, e);
    if (m > 0.005) placer(c, e, m);
  }
  for (const c of classes) if (reste[c] > 0.5) lignes.push({ classe: c, enveloppe: null, montant: reste[c] });
  return lignes;
}

const parEnveloppe = (lignes, filtre = () => true) =>
  lignes.reduce((o, l) => (l.enveloppe && filtre(l) ? ((o[l.enveloppe] = (o[l.enveloppe] ?? 0) + l.montant), o) : o), {});

// Répartition ACTUELLE par classe : l'existant sert d'abord les cibles,
// le surplus d'un compte va à la première classe qui l'utilise.
export function actuelParClasse(plan, alloc, placements) {
  const existant = { ...placements };
  const res = Object.fromEntries(Object.keys(plan.classes).map((c) => [c, 0]));
  for (const c of Object.keys(plan.classes)) {
    let reste = alloc[c] ?? 0;
    for (const e of entrees(plan, c)) {
      const m = Math.min(reste, existant[e.id] ?? 0);
      res[c] += m; existant[e.id] = (existant[e.id] ?? 0) - m; reste -= m;
    }
  }
  // Surplus d'un compte : rattaché à la classe pour laquelle ce compte vient en premier
  for (const [id, m] of Object.entries(existant)) {
    if (m <= 0.005) continue;
    let meilleure = null, rang = Infinity;
    for (const k of Object.keys(plan.classes)) {
      const i = entrees(plan, k).findIndex((e) => e.id === id);
      if (i >= 0 && i < rang) { rang = i; meilleure = k; }
    }
    if (meilleure) res[meilleure] += m;
  }
  return res;
}

// ------------------------------------------------------------- achat de la résidence principale
function mensualiteParEuro(tauxAnnuel, assuranceAnnuelle, annees) {
  const i = tauxAnnuel / 100 / 12, n = annees * 12;
  const credit = i === 0 ? 1 / n : i / (1 - Math.pow(1 + i, -n));
  return credit + assuranceAnnuelle / 100 / 12;
}

// Charges du propriétaire occupant, en euros annuels de l'année d'achat (taxe foncière, copropriété non récupérable, entretien)
export function chargesProprietaire(plan, { prix, typeLogement = "appartement", surface = null, loyerMarcheMensuel = null, chargesCoproMensuelles = null }) {
  const c = plan.achatRP.chargesProprietaire;
  const type = typeLogement === "maison" ? "maison" : "appartement";
  const prixOk = Math.max(0, Number(prix) || 0);
  const sourceLoyer = Number(loyerMarcheMensuel) > 0 ? "marche" : "defaut";
  const loyerMarcheRetenu = sourceLoyer === "marche" ? Number(loyerMarcheMensuel) : (prixOk * c.rendementLocatifBrutDefaut) / 100 / 12;
  const taxeFonciere = loyerMarcheRetenu * c.taxeFonciereMoisDeLoyer;
  const copro = chargesCoproMensuelles != null && Number.isFinite(Number(chargesCoproMensuelles))
    ? Math.max(0, Number(chargesCoproMensuelles)) * 12
    : type === "appartement" ? (Number(surface) > 0 ? Number(surface) : c.surfaceDefaut) * c.coproNonRecuperableM2An : 0;
  const entretien = (prixOk * (c.entretienPctValeur[type] ?? 0)) / 100;
  const totalAnnuel = taxeFonciere + copro + entretien;
  return { taxeFonciere, copro, entretien, totalAnnuel, totalMensuel: totalAnnuel / 12, loyerMarcheRetenu, sourceLoyer };
}

// Prêt à taux zéro : montant, durées et mensualité de remboursement (barèmes dans plan.achatRP.ptz)
export function pretTauxZero(plan, { coutOperation, pretTotal, zone, tranche, typeOperation, personnes = 1, travauxPctCout = 0 }) {
  const P = plan.achatRP.ptz;
  const raisons = [];
  const z = String(zone ?? "").toUpperCase().replace(/\s/g, "");
  const zoneN = z === "ABIS" ? "A" : z;
  const t = Math.round(Number(tranche));
  const quotites = P.quotites[typeOperation];
  if (!quotites) raisons.push("Type d'opération non reconnu.");
  if (!(P.plafondOperationUnePersonne[zoneN] > 0)) raisons.push("Zone non reconnue (A, B1, B2 ou C).");
  if (!(t >= 1 && t <= P.tranches.length)) raisons.push("Tranche de revenus hors barème (1 à 4).");
  if (typeOperation === "ancienTravaux") {
    if (P.plafondOperationUnePersonne[zoneN] > 0 && !P.zonesAncien.includes(zoneN)) raisons.push(`Logement ancien avec travaux : réservé aux zones ${P.zonesAncien.join(" et ")}.`);
    if ((Number(travauxPctCout) || 0) < P.travauxMinPctCout) raisons.push(`Travaux inférieurs à ${P.travauxMinPctCout} % du coût de l'opération.`);
  }
  const nul = { eligible: false, montant: 0, quotite: 0, plafondOperation: 0, differe: 0, remboursement: 0, duree: 0, mensualiteRemboursement: 0, raisons };
  if (raisons.length) return nul;
  const quotite = quotites[t - 1];
  const foyer = P.coefficientsFoyer[Math.min(Math.max(1, Math.round(Number(personnes) || 1)), P.coefficientsFoyer.length) - 1];
  const plafondOperation = P.plafondOperationUnePersonne[zoneN] * foyer;
  const base = Math.min(Math.max(0, Number(coutOperation) || 0), plafondOperation);
  const montant = Math.floor(Math.min((quotite * base) / 100, Math.max(0, Number(pretTotal) || 0) / 2));
  const { differe, remboursement } = P.tranches[t - 1];
  if (!(montant > 0)) return { ...nul, quotite, plafondOperation, differe, remboursement, duree: differe + remboursement, raisons: ["Montant du prêt nul."] };
  return { eligible: true, montant, quotite, plafondOperation, differe, remboursement, duree: differe + remboursement, mensualiteRemboursement: montant / (remboursement * 12), raisons };
}

// Lissage : la banque ajuste sa mensualité pour que le total (banque + PTZ) reste constant pendant le prêt
export function lisserPTZ({ pretBancaire, tauxAnnuel, dureeMois, ptz, differeMois, remboursementMois, assuranceAnnuelle = 0 }) {
  const B = Math.max(0, Number(pretBancaire) || 0), n = Math.max(0, Math.round(dureeMois));
  const i = tauxAnnuel / 100 / 12;
  const a = (k) => (i > 0 ? (1 - Math.pow(1 + i, -k)) / i : k);
  const Z = Math.max(0, Number(ptz) || 0);
  const d = Math.max(0, Math.round(differeMois)), r = Math.max(0, Math.round(remboursementMois));
  const p = r > 0 ? Z / r : 0;
  const e = d + r, e2 = Math.min(e, n);
  const assMois = (B * assuranceAnnuelle) / 100 / 12;
  const classique = n > 0 ? B / a(n) : 0;
  let M = n > 0 ? (B + p * (a(e2) - a(d))) / a(n) : 0;
  const lissageImpossible = M - p < 0;
  if (lissageImpossible) M = classique;
  const bancaireParMois = (m) => {
    if (m < 1 || m > n) return 0;
    if (lissageImpossible) return classique;
    return m > d && m <= e2 ? M - p : M;
  };
  const ptzParMois = (m) => (m > d && m <= e ? p : 0);
  const total = Math.max(n, e);
  const soldeBanque = [B], soldePTZ = [Z];
  for (let m = 1; m <= total; m++) {
    const prec = soldeBanque[m - 1];
    soldeBanque.push(m >= n ? 0 : Math.max(0, prec * (1 + i) - bancaireParMois(m)));
    soldePTZ.push(m >= e ? 0 : Math.max(0, soldePTZ[m - 1] - ptzParMois(m)));
  }
  const mensualitesAnnuelles = [];
  for (let k = 0; k * 12 < total; k++) {
    let s = 0;
    for (let m = k * 12 + 1; m <= Math.min(total, k * 12 + 12); m++) s += bancaireParMois(m) + ptzParMois(m) + (m <= n ? assMois : 0);
    mensualitesAnnuelles.push(s / 12);
  }
  const restantDu = (k) => {
    const m = Math.min(total, Math.max(0, Math.round((k + 1) * 12)));
    return (soldeBanque[m] ?? 0) + (soldePTZ[m] ?? 0);
  };
  return { mensualiteLissee: M, mensualitesAnnuelles, bancaireParMois, ptzParMois, restantDu, lissageImpossible };
}

export function financement(plan, prix, type, ageAchat, salaire, autresCredits = 0, ptzSaisie = null) {
  const a = plan.achatRP;
  const duree = Math.min(a.dureeMaxAnnees, a.ageMaxFinPret - ageAchat);
  const frais = (prix * (a.fraisNotairePourcent[type] ?? 0)) / 100;
  const cout = prix + frais;
  if (duree < 1) return { duree: 0, frais, cout, pretMax: 0, apportRequis: cout, mensualiteMax: 0, mensualites: [], ptz: null };
  if (!(salaire * a.tauxEndettementMax / 100 - autresCredits > 0)) return { duree, frais, cout, pretMax: 0, apportRequis: cout, pret: 0, mensualite: 0, mensualiteMax: 0, mensualites: [], ptz: null };
  const parEuro = mensualiteParEuro(a.tauxCredit, a.tauxAssuranceEmprunteur, duree);
  const mensualiteMax = Math.max(0, (salaire * a.tauxEndettementMax) / 100 - autresCredits);
  const pretMax = mensualiteMax / parEuro;
  const apportMin = Math.max(frais, (cout * (a.apportMinPourcentCout ?? 0)) / 100);
  const apportRequis = Math.min(cout, Math.max(apportMin, cout - pretMax));
  const pret = cout - apportRequis;
  const mensualite = pret * parEuro;
  const base = { duree, frais, cout, pretMax, apportRequis, pret, mensualite, mensualiteMax };
  const ptz = ptzSaisie && pret > 0 ? pretTauxZero(plan, { coutOperation: cout, pretTotal: pret, ...ptzSaisie }) : null;
  if (!ptz?.eligible) return { ...base, mensualites: Array.from({ length: duree }, () => mensualite), ptz: null };
  const pretBancaire = pret - ptz.montant;
  const L = lisserPTZ({ pretBancaire, tauxAnnuel: a.tauxCredit, dureeMois: duree * 12, ptz: ptz.montant, differeMois: ptz.differe * 12, remboursementMois: ptz.remboursement * 12, assuranceAnnuelle: a.tauxAssuranceEmprunteur });
  const assurance = (pretBancaire * a.tauxAssuranceEmprunteur) / 100 / 12;
  return { ...base, mensualite: L.mensualiteLissee + assurance, ptz, pretBancaire, mensualites: L.mensualitesAnnuelles, restantDu: L.restantDu, lissageImpossible: L.lissageImpossible };
}

// Salaire net AVANT impôt du foyer (les banques raisonnent avant impôt), à partir du net après impôt du foyer.
// Marié ou pacsé : une seule déclaration, avec les parts des enfants. Concubins : chacun sa déclaration
// (les enfants comptés sur la tienne), chaque salaire remonté séparément.
export function netAvantFoyer(profil, salaireFoyer = profil.salaireNetMensuel) {
  const ff = foyerFiscal(profil);
  const s = Math.max(0, Number(salaireFoyer) || 0);
  if (!profil.couple || ff.commun) return decomposerSalaire(s, { parts: ff.parts, partsBase: ff.partsBase, isole: ff.isole }).netAvant;
  const tot0 = Math.max(0, Number(profil.salaireNetMensuel) || 0);
  const partC = tot0 > 0 ? Math.min(1, Math.max(0, Number(profil.conjoint?.salaireNetMensuel) || 0) / tot0) : 0.5;
  return decomposerSalaire(s * (1 - partC), { parts: ff.parts, partsBase: 1 }).netAvant + decomposerSalaire(s * partC, { parts: 1 }).netAvant;
}

// Règle bancaire (HCSF, 35 %) pour l'année y : revenus = salaire net avant impôt + 70 % des loyers perçus ;
// charges = crédits à la consommation + crédit du logement actuel + crédit du projet locatif.
// sansLogementActuel : le logement actuel est revendu pour l'achat (son crédit disparaît).
export function banqueDe(plan, profil, { sansLogementActuel = false } = {}) {
  const inflB = (plan.hypotheses?.inflation ?? 0) / 100;
  const LG = profil.proprietaire ? profil.logement ?? {} : {};
  const partLg = (LG.part > 0 ? Math.min(100, LG.part) : 100) / 100;
  const loue = !!profil.proprietaire && LG.usage === "loue";
  const ansCreditEx = dureeCredit(LG, plan.achatRP?.tauxCredit).annees;
  const PL = projetLocatifDe(plan, profil);
  const max = plan.achatRP?.tauxEndettementMax ?? 35;
  // avecLocatif : compter le projet locatif une fois acheté. Par défaut, seulement si la banque l'accepte
  // à sa date (sans résidence achetée avant : dans ce cas-là, il ne pèse pas sur l'achat de la résidence).
  const calc = (y, salaire = (profil.salaireNetMensuel ?? 0) * facteurSalaire(plan, profil, y), { avecLocatif = locatifAccepte } = {}) => {
    const salaireAvant = netAvantFoyer(profil, salaire);
    const credits = mensualitesConsoAn(profil, y); // un crédit terminé ne compte plus
    let loyers70 = 0, mensLogement = 0, mensLocatif = 0;
    if (loue) loyers70 += 0.7 * (Number(LG.loyerPercu) || 0) * partLg * Math.pow(1 + inflB, y);
    if (profil.proprietaire && !sansLogementActuel && Number(LG.mensualite) > 0 && Number(LG.creditRestant) > 0 && y < ansCreditEx) mensLogement = Number(LG.mensualite);
    if (avecLocatif && PL && y >= PL.annees) {
      loyers70 += 0.7 * (Number(profil.projetLocatif.loyer) || 0) * Math.pow(1 + inflB, y);
      if (y - PL.annees < PL.duree) mensLocatif = PL.mensualite;
    }
    return { revenus: salaireAvant + loyers70, charges: credits + mensLogement + mensLocatif, salaireAvant, loyers70, conso: credits, mensLogement, mensLocatif };
  };
  let locatifAccepte = false;
  if (PL) { const B = calc(PL.annees, undefined, { avecLocatif: true }); locatifAccepte = B.charges <= (max / 100) * B.revenus + 0.5; }
  calc.locatifAccepte = locatifAccepte;
  calc.max = max;
  return calc;
}

// Le projet locatif passe-t-il la règle des banques à sa date ? (mensualiteRP : crédit de la résidence déjà acheté)
export function locatifFinancable(plan, profil, { mensualiteRP = 0, sansLogementActuel = false } = {}) {
  const PL = projetLocatifDe(plan, profil);
  if (!PL) return null;
  const b = banqueDe(plan, profil, { sansLogementActuel });
  const B = b(PL.annees, undefined, { avecLocatif: true });
  const charges = B.charges + mensualiteRP;
  return { ok: charges <= (b.max / 100) * B.revenus + 0.5, taux: B.revenus > 0 ? (100 * charges) / B.revenus : null, max: b.max };
}

// Taux d'endettement aujourd'hui, à l'achat du bien locatif et à l'achat de la résidence principale
export function endettementBancaire(plan, profil) {
  const max = plan.achatRP?.tauxEndettementMax ?? 35;
  const b = banqueDe(plan, profil);
  const age0 = profil.agePrincipal ?? profil.age ?? 30;
  const taux = (B) => (B.revenus > 0 ? (100 * B.charges) / B.revenus : null);
  const lignes = [];
  const B0 = b(0);
  lignes.push({ cle: "aujourdhui", libelle: "Aujourd'hui", age: age0, ...B0, taux: taux(B0) });
  // Résidence principale d'abord : son crédit compte ensuite si le bien locatif est acheté après
  let rp = null, pRP = null;
  try { rp = achatResidence(plan, profil); } catch (e) { rp = null; }
  if (rp) {
    const choix = rp.imperatif && rp.horizon ? rp.horizon : rp.choisi && !rp.choisi.horsLimite ? rp.choisi : rp.ideal;
    pRP = choix ? rp.serie.find((x) => x.annees === choix.annees) : null;
    if (pRP && pRP.duree >= 1) {
      const B = { revenus: pRP.banqueRevenus, charges: pRP.banqueCharges + pRP.mensualite, salaireAvant: pRP.banqueSalaireAvant, loyers70: pRP.banqueLoyers70, mensRP: pRP.mensualite };
      lignes.push({ cle: "rp", libelle: `Après l'achat de ta résidence (${pRP.age} ans)`, age: pRP.age, ...B, taux: taux(B) });
    } else { pRP = null; lignes.push({ cle: "rp", libelle: "Achat de ta résidence", introuvable: true, age: Infinity }); }
  }
  const PL = projetLocatifDe(plan, profil);
  if (PL) {
    const B = b(PL.annees, undefined, { avecLocatif: true });
    if (pRP && pRP.annees <= PL.annees && PL.annees - pRP.annees < pRP.duree) { B.mensRP = pRP.mensualite; B.charges += pRP.mensualite; }
    lignes.push({ cle: "locatif", libelle: `Après l'achat du bien locatif (${PL.age} ans)`, age: PL.age, ...B, taux: taux(B) });
  }
  lignes.sort((x, y) => (x.cle === "aujourdhui" ? -1 : y.cle === "aujourdhui" ? 1 : x.age - y.age));
  return { max, lignes };
}

export function achatResidence(plan, profil) {
  const pr = profil.projetRP;
  if (!pr?.actif || !(pr.prix > 0)) return null;
  const a = plan.achatRP, h = plan.hypotheses;
  const ptzSaisie = pr.ptz?.actif ? { zone: pr.ptz.zone, tranche: pr.ptz.tranche, typeOperation: pr.ptz.typeOperation, personnes: pr.ptz.personnes, travauxPctCout: pr.ptz.travauxPctCout } : null;
  const C = capitalDe(profil);
  const securite = montantSecurite(plan, { ...profil, capital: C });
  const livrets = (a.enveloppesApport ?? []).reduce((s, id) => s + (profil.placements?.[id] ?? 0), 0);
  const surplus = Math.max(0, livrets - securite);
  const r = (h.rendements.securite ?? 0) / 100;
  const epargneApport = (profil.epargneMensuelle * (a.partEpargneVersApport ?? 100)) / 100;

  const aide = Math.max(0, pr.aideFamiliale ?? 0);
  const credits = Math.max(0, profil.creditsMensuels ?? 0);
  // Autres placements vendables pour l'apport (bourse, assurance-vie…) : tout sauf la sécurité et les comptes bloqués
  const bloque0 = comptesBloques(plan, profil);
  const bloqueTotal0 = Object.entries(bloque0).reduce((s2, [e, b2]) => s2 + (b2 ? profil.placements?.[e] ?? 0 : 0), 0);
  const mobilisable0 = Math.max(0, C - securite - bloqueTotal0);
  const autresPlacements = Math.max(0, mobilisable0 - surplus);
  // Revente du logement actuel pour financer le nouveau : produit net (ta part de la valeur moins le crédit restant) à chaque âge
  const LG = profil.proprietaire ? profil.logement ?? {} : {};
  const vendre = !!LG.vendrePourAchat && (LG.usage ?? "rp") === "rp" && Number(LG.valeur) > 0;
  const valeurPart = vendre ? Number(LG.valeur) * (LG.part > 0 ? Math.min(100, LG.part) : 100) / 100 : 0;
  const resteDuEx = capitalRestantLogement(LG, plan.achatRP?.tauxCredit);
  const venteA = (y) => (vendre ? Math.max(0, valeurPart * Math.pow(1 + (h.valorisationImmobiliere ?? 0) / 100, y) - resteDuEx(y)) : 0);
  // Règle bancaire (HCSF, 35 %) : revenus = salaire net avant impôt + 70 % des loyers perçus ; charges = tous les crédits en cours
  const banque = banqueDe(plan, profil, { sansLogementActuel: vendre });
  const serie = [];
  let apport = surplus, ideal = null;
  const ageEmp = profil.ageEmprunteur ?? profil.age, agePers = profil.agePrincipal ?? profil.age;
  for (let y = 0; ageEmp + y < a.ageMaxFinPret && y <= 40; y++) {
    const salaire = profil.salaireNetMensuel * facteurSalaire(plan, profil, y);
    const B = banque(y, salaire);
    const f = financement(plan, pr.prix, pr.type, ageEmp + y, B.revenus, B.charges, ptzSaisie);
    const vente = venteA(y);
    const point = { annees: y, age: agePers + y, salaire, apport: apport + aide + vente, aide, vente, autresPlacements, ...f,
      banqueRevenus: B.revenus, banqueCharges: B.charges, banqueSalaireAvant: B.salaireAvant, banqueLoyers70: B.loyers70, faisable: apport + aide + vente >= f.apportRequis && f.duree >= 1 && f.pretMax + apport + aide + vente >= f.cout };
    serie.push(point);
    if (point.faisable && !ideal) ideal = point;
    const ep = epargneApport * (h.epargneSuitLeSalaire ? facteurSalaire(plan, profil, y) : 1);
    apport = apport * (1 + r) + 12 * ep * (1 + r / 2);
  }

  // Achat à horizon fixé (impératif) : l'apport vient de l'épargne future,
  // complétée par des placements mis à l'abri dès maintenant.
  let horizon = null;
  if (pr.imperatif) {
    const H = Math.max(0, Math.round(pr.horizonAnnees ?? 0));
    const p = serie[H];
    if (p) {
      const bloque = comptesBloques(plan, profil);
      const bloqueTotal = Object.entries(bloque).reduce((s2, [e, b2]) => s2 + (b2 ? profil.placements?.[e] ?? 0 : 0), 0);
      const apportFutur = Math.max(0, p.apport - surplus);
      const besoin = Math.max(0, p.apportRequis - apportFutur);
      const mobilisable = Math.max(0, C - securite - bloqueTotal);
      const aProteger = Math.min(besoin, mobilisable);
      const apportMax = apportFutur + mobilisable;
      let prixMax = null;
      if (besoin > mobilisable) {
        let bas = 0, haut = pr.prix * 3;
        for (let k = 0; k < 40; k++) {
          const mil = (bas + haut) / 2;
          const BH = banque(H, p.salaire);
          if (apportMax >= financement(plan, mil, pr.type, ageEmp + H, BH.revenus, BH.charges, ptzSaisie).apportRequis) bas = mil; else haut = mil;
        }
        prixMax = bas;
      }
      horizon = { ...p, apportFutur, besoin, mobilisable, bloqueTotal, aProtegerMaintenant: aProteger,
        prisSurPlacements: Math.max(0, aProteger - surplus), manque: Math.max(0, besoin - mobilisable), prixMax };
    }
  }
  // Âge d'achat choisi à la main (pour comparer avec l'âge idéal)
  let choisi = null;
  if (!pr.imperatif && pr.ageChoisi > 0) {
    const p = serie.find((x) => x.age === Math.round(pr.ageChoisi));
    choisi = p ? diagnosticAchat(plan, p) : { age: Math.round(pr.ageChoisi), horsLimite: true };
  }
  return { surplus, securite, livrets, epargneApport, aide, credits, serie, ideal, horizon, choisi, prix: pr.prix, type: pr.type, imperatif: !!pr.imperatif };
}

// Ce qui coince (ou pas) pour un achat à un âge donné
export function diagnosticAchat(plan, p) {
  const manqueApport = Math.max(0, p.apportRequis - p.apport);
  const tropTard = !(p.duree >= 1);
  // En vendant aussi les autres placements (valeur d'aujourd'hui, sans compter leur croissance)
  const aVendre = Math.min(manqueApport, p.autresPlacements ?? 0);
  const manqueTotal = Math.max(0, manqueApport - (p.autresPlacements ?? 0));
  // La banque ne prête pas plus que ce que permet le taux d'endettement : le reste doit venir de l'apport
  const limiteParEndettement = p.pretMax + 0.5 < p.cout - Math.max(p.frais, (p.cout * (plan.achatRP.apportMinPourcentCout ?? 0)) / 100);
  return { ...p, manqueApport, aVendre, manqueTotal, tropTard, limiteParEndettement, ok: !tropTard && manqueApport < 0.5, okAvecPlacements: !tropTard && manqueTotal < 0.5 };
}

/**
 * Objectif d'apport utilisé par l'allocation : la part que l'épargne future ne couvrira pas, à la date de l'achat.
 *  - achat impératif : date saisie ;
 *  - sinon : âge choisi s'il est dans les limites du plan, à défaut âge idéal (null si aucun âge ne convient).
 * La part vraiment mise à l'abri dépend ensuite du nombre d'années (partApportAProteger, plan.apport).
 */
export function objectifDepuisProjet(plan, profil, achat) {
  if (!achat) return null;
  if (achat.imperatif) return achat.horizon ? { montant: achat.horizon.aProtegerMaintenant, horizonAnnees: achat.horizon.annees, imperatif: true } : null;
  const vise = achat.choisi && !achat.choisi.horsLimite ? achat.choisi : achat.ideal;
  if (!vise) return null;
  const apportFutur = Math.max(0, vise.apport - achat.surplus);
  const mobilisable = achat.surplus + (vise.autresPlacements ?? 0);
  return { montant: Math.min(Math.max(0, vise.apportRequis - apportFutur), mobilisable), horizonAnnees: vise.annees, imperatif: false };
}

// ------------------------------------------------------------- rééquilibrage progressif
const ciblesComptes = (plan, profil, placements) => {
  const { alloc } = allocationCible(plan, profil);
  const lignes = repartirEnEnveloppes(plan, alloc, placements, profil);
  const prio = plan.flux.priorites ?? [];
  return { total: parEnveloppe(lignes), prio: parEnveloppe(lignes, (l) => prio.includes(l.classe)) };
};

// Dernière vente groupée (clé : le compte) ou dernier transfert (clé : « transfert-compte ») marqués faits (profil.ventesGroupees : { clé: "AAAA-MM" }) : mois écoulés, ou null s'il y a un an ou plus
const MOIS_ENTRE_VENTES = 12;
function moisDepuisVente(profil, e, aujourdhui) {
  const m = /^(\d{4})-(\d{2})$/.exec(profil.ventesGroupees?.[e] ?? "");
  if (!m) return null;
  const n = (aujourdhui.getFullYear() - Number(m[1])) * 12 + aujourdhui.getMonth() + 1 - Number(m[2]);
  return n >= 0 && n < MOIS_ENTRE_VENTES ? n : null;
}
const moisTexte = (d) => d.toLocaleDateString("fr-FR", { month: "long", year: "numeric" });
export const cleTransfert = (e) => `transfert-${e}`;
// Opérations de l'année déjà marquées faites : [{ cle, enveloppe, transfert, faite, suivante }] (mois en toutes lettres)
export function ventesFaites(plan, profil, aujourdhui = new Date()) {
  const transferts = Object.values(plan.enveloppes).flatMap((x) => (x.transfertDepuis ? [x.transfertDepuis] : []));
  return [...(plan.reequilibrage?.venteGroupee ?? []).map((e) => ({ cle: e, enveloppe: e, transfert: false })), ...transferts.map((e) => ({ cle: cleTransfert(e), enveloppe: e, transfert: true }))].flatMap((x) => {
    const n = moisDepuisVente(profil, x.cle, aujourdhui);
    if (n == null) return [];
    const mois = (k) => moisTexte(new Date(aujourdhui.getFullYear(), aujourdhui.getMonth() - n + k, 1));
    return [{ ...x, faite: mois(0), suivante: mois(MOIS_ENTRE_VENTES) }];
  });
}
export function reequilibrage(plan, profil, { aujourdhui = new Date() } = {}) {
  const R = plan.reequilibrage ?? { dureeMois: 12, toleranceEuros: 500 };
  const envs = Object.keys(plan.enveloppes);
  const h = Object.fromEntries(envs.map((e) => [e, profil.placements?.[e] ?? 0]));
  const S = profil.epargneMensuelle ?? 0;
  const tol = R.toleranceEuros ?? 0;
  const bloque0 = comptesBloques(plan, profil);
  let peaVerse = profil.pea?.versements ?? h.pea ?? 0;
  const capital0 = somme(h);
  const cible0 = ciblesComptes(plan, { ...profil, capital: capital0 }, h).total;
  const exces0 = Object.fromEntries(envs.map((e) => [e, Math.max(0, h[e] - (cible0[e] ?? 0))]));
  // Ventes groupées : une vente par an, et aucune pour un petit excédent (on arrête juste d'alimenter)
  const groupees = new Set(R.venteGroupee ?? []);
  const venteMin = R.venteMinimum ?? 1000, venteUnique = R.venteUniqueJusqua ?? 5000;
  // Ce qui peut être transféré (et non vendu) vers un compte de la même classe
  const transferable = Object.fromEntries(Object.entries(plan.enveloppes).filter(([, ed]) => ed.transfertDepuis).map(([dest, ed]) => [ed.transfertDepuis, { vers: dest, montant: Math.min(exces0[ed.transfertDepuis] ?? 0, Math.max(0, (cible0[dest] ?? 0) - h[dest])) }]));
  const aVendre0 = (e) => Math.max(0, exces0[e] - (transferable[e]?.montant ?? 0));
  const petitExces = Object.fromEntries(envs.filter((e) => groupees.has(e) && exces0[e] > tol && aVendre0(e) < venteMin && !(transferable[e]?.montant > tol)).map((e) => [e, true]));
  const bloque = { ...bloque0, ...petitExces };
  // Durée : choisie dans le profil, sinon automatique. En automatique, on ne
  // déplace pas chaque mois plus que l'épargne du mois (12 mois au moins,
  // dureeMaxMois au plus), pour éviter des mouvements brusques.
  const aDeplacer = envs.reduce((t, e) => t + (bloque[e] || exces0[e] <= tol ? 0 : exces0[e]), 0);
  const dureeMin = Math.max(1, R.dureeMois ?? 12), dureeMax = Math.max(dureeMin, R.dureeMaxMois ?? 60);
  const choix = Number(profil.rythmeReequilibrage) || 0;
  const auto = Math.min(dureeMax, Math.max(dureeMin, Math.ceil(aDeplacer / Math.max(S, 100) / 6) * 6));
  const duree = choix > 0 ? choix : auto;
  // Nombre de ventes pour un excédent : une seule jusqu'à venteUnique, sinon une par an sur la durée (sans passer sous venteMin)
  const nbVentesDe = (montant) => (montant <= venteUnique ? 1 : Math.max(1, Math.min(Math.round(duree / 12), Math.floor(montant / venteMin))));
  const nbVentes = Math.max(1, Math.round(duree / 12)); // une vente par an sur la durée (une seule pour un petit montant)

  // Une vente par an : comptée depuis la dernière vente marquée faite, sinon à partir de ce mois
  const ecoule = Object.fromEntries([...groupees, ...Object.keys(transferable).map(cleTransfert)].map((k) => [k, moisDepuisVente(profil, k, aujourdhui)]));
  const moisDeVente = (k, m) => (m + (ecoule[k] ?? 0)) % MOIS_ENTRE_VENTES === 0 && !(m === 0 && ecoule[k] != null);

  let mois1 = null, moisEquilibre = null;
  for (let m = 0; m < 120; m++) {
    const cap = somme(h) + S;
    const p = { ...profil, capital: cap, pea: { ...profil.pea, versements: peaVerse }, precautionDetenue: precautionDetenue(plan, h) };
    const c = ciblesComptes(plan, p, h);
    const manqueP = Object.fromEntries(envs.map((e) => [e, Math.max(0, (c.prio[e] ?? 0) - h[e])]));
    let urgence = Math.max(0, somme(manqueP) - S); // la sécurité / l'apport qui manque et que l'épargne ne couvre pas

    // Arbitrages internes, étalés comme les autres transferts
    const arbitrages = [];
    // et transferts entre comptes d'une même classe (bitcoins de la plateforme vers le cold wallet : pas une vente)
    for (const [dest, ed] of Object.entries(plan.enveloppes)) {
      const transfert = !ed.arbitrageDepuis && !!ed.transfertDepuis;
      const src = ed.arbitrageDepuis ?? ed.transfertDepuis;
      if (!src || (transfert ? bloque0[src] : bloque[src] || !R.arbitrageInterne)) continue;
      const exces = h[src] - (c.total[src] ?? 0), manque = (c.total[dest] ?? 0) - h[dest];
      if (exces <= tol || manque <= 0) continue;
      const a = transfert ? (moisDeVente(cleTransfert(src), m) ? Math.min(exces, manque) : 0) : Math.min(exces, manque, (exces0[src] > 0 ? exces0[src] : exces) / duree);
      if (a <= 0.5) continue;
      h[src] -= a; h[dest] += a; arbitrages.push({ de: src, vers: dest, montant: a, transfert, exces, manque, rythme: transfert ? null : (exces0[src] > 0 ? exces0[src] : exces) / duree });
    }

    const retraits = {}, detailRetraits = {};
    for (const e of envs) {
      const exces = h[e] - (c.total[e] ?? 0);
      if (exces <= tol || bloque[e]) continue;
      // le rythme mensuel inclut ce qui a déjà été arbitré depuis ce compte
      const dejaArbitre = arbitrages.filter((x) => x.de === e).reduce((s2, x) => s2 + x.montant, 0);
      let r = groupees.has(e)
        ? (moisDeVente(e, m) ? Math.min(exces, Math.max(venteMin, (exces0[e] > 0 ? exces0[e] : exces) / nbVentesDe(exces0[e] > 0 ? exces0[e] : exces))) : 0)
        : Math.max(0, Math.min(exces, (exces0[e] > 0 ? exces0[e] : exces) / duree - dejaArbitre));
      const r0 = r, urgence0 = urgence;
      if (urgence > 0) { const u = Math.min(exces - r, urgence); r += u; urgence -= u; }
      if (r <= 0.5) continue;
      retraits[e] = r; h[e] -= r;
      detailRetraits[e] = { exces, excesDepart: exces0[e] > 0 ? exces0[e] : exces, dejaArbitre, groupe: groupees.has(e), base: r0, urgence: r - r0, urgenceAvant: urgence0 };
    }
    let dispo = S + somme(retraits);
    const dispoDepart = dispo;

    const versements = {}, prio = {}, prorata = {}, solde = {};
    for (const e of envs) {
      const v = Math.min(dispo, manqueP[e]);
      if (v > 0) { versements[e] = v; prio[e] = v; dispo -= v; }
    }
    const dispoApresPrio = dispo;
    // On n'ouvre pas une nouvelle ligne pour quelques euros (cible sous la tolérance)
    const manques = Object.fromEntries(envs.map((e) => {
      const cible = c.total[e] ?? 0;
      const m = Math.max(0, cible - h[e] - (versements[e] ?? 0));
      return [e, h[e] < 0.5 && cible < tol ? 0 : m];
    }));
    const totalManques = somme(manques);
    if (totalManques > 0 && dispo > 0) {
      const part = Math.min(1, dispo / totalManques);
      for (const e of envs) if (manques[e] > 0) { const v = manques[e] * part; versements[e] = (versements[e] ?? 0) + v; prorata[e] = v; dispo -= v; }
    }
    if (dispo > 0.5) {
      const e = envs.reduce((best, x) => ((c.total[x] ?? 0) - h[x] > (c.total[best] ?? 0) - h[best] ? x : best), envs[0]);
      versements[e] = (versements[e] ?? 0) + dispo; solde[e] = dispo;
    }
    for (const [e, v] of Object.entries(versements)) h[e] += v;
    if (versements.pea) peaVerse += versements.pea;

    if (m === 0) mois1 = { retraits, versements, arbitrages, groupees: [...groupees].filter((e) => detailRetraits[e]?.base > 0.5), nbVentesPar: Object.fromEntries([...groupees].map((e) => [e, nbVentesDe(exces0[e] ?? 0)])),
      // Pour expliquer chaque mouvement (« Pourquoi ? ») : les grandeurs que la boucle vient d'utiliser, sans rien recalculer
      detail: { epargne: S, dispo: dispoDepart, dispoApresPrio, totalManques, part: totalManques > 0 ? Math.min(1, dispoApresPrio / totalManques) : 0, manqueP, manques, prio, prorata, solde, retraits: detailRetraits, duree, cible: { ...c.total } } };
    const ecartMax = Math.max(...envs.map((e) => (bloque[e] ? Math.max(0, (c.total[e] ?? 0) - h[e]) : Math.abs((c.total[e] ?? 0) - h[e]))));
    if (ecartMax <= tol) { moisEquilibre = m + 1; break; }
  }

  // Tableau par compte (cible pour le capital d'aujourd'hui)
  const aTransferer = (e) => transferable[e]?.montant > tol && ecoule[cleTransfert(e)] == null;
  const comptes = envs.filter((e) => (profil.placements?.[e] ?? 0) > 0.5 || (cible0[e] ?? 0) > 0.5).map((e) => {
    const actuel = profil.placements?.[e] ?? 0, cible = cible0[e] ?? 0, ecart = cible - actuel;
    let statut, texte, raison = null, groupe = false;
    if (Math.abs(ecart) <= tol) { statut = "ok"; texte = "À l'équilibre"; }
    else if (ecart > 0) { statut = "alimenter"; texte = "À alimenter avec l'épargne du mois"; }
    else if (petitExces[e]) { statut = "garder"; texte = `Léger excédent (${eur(-ecart)}) : pas de vente pour si peu, les frais coûteraient plus que l'écart. On arrête de l'alimenter, et l'épargne des autres comptes rééquilibre`; }
    else if (bloque[e]) { statut = "garder"; texte = `Excédent conservé (${RAISON_BLOCAGE[e] ?? "retrait impossible pour l'instant"}) : on arrête de l'alimenter`; }
    else if (ecoule[e] != null && !aTransferer(e)) {
      const { faite, suivante } = ventesFaites(plan, profil, aujourdhui).find((x) => x.cle === e);
      statut = "garder"; raison = `vente de l'année déjà faite, la suivante à partir de ${suivante}`;
      texte = `Vente de l'année déjà faite en ${faite}. Il reste ${eur(-ecart)} au-dessus de la cible : la prochaine vente se regarde à partir de ${suivante}`;
    }
    else if (aTransferer(e)) {
      statut = "reduire"; groupe = true;
      const t = transferable[e], reste = Math.max(0, -ecart - t.montant);
      texte = `${eur(t.montant)} à transférer vers « ${plan.enveloppes[t.vers].libelle} », en une fois : ce n'est pas une vente, donc pas d'impôt, seulement les frais de retrait de la plateforme${reste > venteMin ? `. Le reste (${eur(reste)}) ${ecoule[e] != null ? `attend la prochaine vente annuelle, à partir de ${ventesFaites(plan, profil, aujourdhui).find((x) => x.cle === e).suivante}` : "est à vendre en une vente groupée par an"}` : reste > tol ? `. Le petit reste (${eur(reste)}) est gardé, sans vente` : ""}`;
    }
    else if (groupees.has(e)) {
      statut = "reduire"; groupe = true;
      const n = nbVentesDe(-ecart);
      texte = n === 1 ? `À réduire de ${eur(-ecart)}, en une seule vente cette année (une vente groupée limite les frais : 1 € sur ${eur(-ecart)} est négligeable)`
        : `À réduire de ${eur(-ecart)} en ${n} ventes d'environ ${eur(-ecart / n)}, une par an (une vente groupée par an limite les frais)`;
    }
    else {
      statut = "reduire";
      const vers = R.arbitrageInterne && Object.entries(plan.enveloppes).find(([, x]) => x.arbitrageDepuis === e && (cible0[e] ?? 0) >= 0)?.[0];
      const arb = vers && (cible0[vers] ?? 0) > (profil.placements?.[vers] ?? 0) + tol;
      texte = `À réduire d'environ ${eur(-ecart / duree)} par mois pendant ${dureeTexte(duree)}${arb ? `, en partie par arbitrage vers « ${plan.enveloppes[vers].libelle} »` : ""}`;
    }
    return { enveloppe: e, actuel, cible, ecart, statut, texte, raison, groupe };
  });
  return { comptes, mois1, moisEquilibre, bloque, duree, dureeAuto: auto, aDeplacer, automatique: !(choix > 0) };
}

export const dureeTexte = (m) => (m % 12 === 0 ? `${m / 12} an${m > 12 ? "s" : ""}` : m > 12 ? `${m} mois (${String(Math.round(m / 6) / 2).replace(".", ",")} ans)` : `${m} mois`);
const RAISON_BLOCAGE = { orPhysique: "on garde l'or physique, on n'en revend pas", epargneSalariale: "bloquée 5 ans (PEE) ou jusqu'à la retraite (PER d'entreprise)", pea: "pas de retrait avant 5 ans", per: "bloqué jusqu'à la retraite", pel: "un retrait clôturerait le PEL" };

// ------------------------------------------------------------- notes sur les mouvements
const NOTE_RETRAIT = {
  cto: "Vente : plus-value imposable",
  comptesEtrangers: "Vente : plus-value imposable (régime du pays à vérifier)",
  orPhysique: "Revente : fiscalité de l'or à prévoir",
  plateformeCrypto: "Vente : plus-value imposable",
  coldWallet: "Vente : plus-value imposable",
  assuranceVie: "Rachat partiel : seuls les gains sont imposés",
  assuranceVieUC: "Rachat partiel : seuls les gains sont imposés",
  pea: "Retrait possible sans clôture (PEA de plus de 5 ans)",
  scpi: "Revente de parts : délai et frais possibles",
};
export function mouvementsDuMois(plan, profil, mois1) {
  const seuils = plan.flux.seuilsAchat ?? {};
  const classeDe = (e) => Object.keys(plan.classes).find((c) => entrees(plan, c).some((x) => x.id === e));
  const D = mois1?.detail;
  const out = [];
  for (const a of mois1?.arbitrages ?? []) if (a.montant > 0.5) out.push({ sens: "arbitrage", enveloppe: a.de, vers: a.vers, montant: a.montant, transfert: !!a.transfert, note: a.transfert ? "Transfert vers ton propre portefeuille, en une fois : ce n'est pas une vente, donc pas d'impôt ; seulement les frais de retrait de la plateforme" : "Dans le même contrat : sans impôt, l'ancienneté est conservée", pourquoi: pourquoiArbitrage(plan, a, D) });
  for (const [e, v] of Object.entries(mois1?.retraits ?? {})) if (v > 0.5) {
    const groupe = mois1.groupees?.includes(e);
    const n = [NOTE_RETRAIT[e], groupe ? `Vente unique pour cette année${(mois1.nbVentesPar?.[e] ?? 1) > 1 ? ", la suivante dans 12 mois" : ""} : pas de petites ventes chaque mois, pour limiter les frais` : ""].filter(Boolean).join(". ");
    out.push({ sens: "retrait", enveloppe: e, montant: v, note: n, annuel: groupe, pourquoi: pourquoiRetrait(plan, e, v, D, mois1.nbVentesPar?.[e] ?? 1) });
  }
  for (const [e, v] of Object.entries(mois1?.versements ?? {})) {
    if (v <= 0.5) continue;
    const c = classeDe(e); let note = "";
    if (seuils[c]) note = v >= seuils[c] ? `Achat possible pour ${eur(v)}` : `Piste : mettre de côté sur le livret jusqu'à ${eur(seuils[c])}, puis acheter`;
    out.push({ sens: "versement", enveloppe: e, montant: v, note, pourquoi: pourquoiVersement(plan, e, v, D) });
  }
  return out;
}

// ------------------------------------------------------------- « Pourquoi ce conseil ? »
// Chaque action du plan du mois et de « À faire » porte `pourquoi` : { regle, entrees, calcul, source }.
//  regle   : la règle du plan appliquée, en une phrase (visible à tous les niveaux) ;
//  entrees : les chiffres utilisés [{ libelle, valeur, format: "eur" | "pct" | "mois" | "texte", cite }] ;
//            `cite: true` : le montant figure tel quel (via eur) dans le texte de la consigne ;
//  calcul  : le calcul en une ligne ; `resultat` : le montant obtenu (égal au montant du mouvement) ;
//  source  : { fiche, article, reglage } (au moins un des trois).
// Construit là où l'action est produite, avec les grandeurs déjà calculées : jamais une seconde estimation.
const lib = (plan, e) => plan.enveloppes[e]?.libelle?.split(" (")[0] ?? e;
const entree = (libelle, valeur, format = "eur", cite = false) => ({ libelle, valeur, format, ...(cite ? { cite: true } : {}) });
const reglage = (titre) => `Réglages du plan › ${titre}`;
const REGLAGE_REEQ = reglage("Rééquilibrage des placements existants");
// Une explication de consigne : la règle, les chiffres, le calcul, la source ; `resultat` : montant principal de l'action (cité dans son texte)
// Le site ne désigne aucun établissement : seul celui que l'utilisateur a inscrit dans « Mon plan » est cité, comme son choix
const choixPerso = (nom) => (nom ? ` (ton choix dans « Mon plan » : ${nom})` : "");
const Q = (regle, entrees, calcul, source, resultat = null) => ({ regle, entrees, calcul, source, ...(resultat != null ? { resultat } : {}) });
function pourquoiVersement(plan, e, v, D) {
  const ficheE = plan.enveloppes[e]?.fiche;
  const source = { ...(ficheE ? { fiche: ficheE } : {}), reglage: reglage("Paliers de capital") };
  if (!D) return { regle: "L'épargne du mois va aux comptes qui sont sous leur cible.", entrees: [entree("Versement", v)], calcul: `${eur(v)}`, resultat: v, source, etapes: [] };
  const prio = D.prio[e] ?? 0, prorata = D.prorata[e] ?? 0, solde = D.solde[e] ?? 0;
  const etapes = [];
  if (prio > 0.5) etapes.push({ libelle: "manque prioritaire (sécurité, apport)", montant: prio });
  if (prorata > 0.5) etapes.push({ libelle: D.part < 0.999 ? `${eur(D.manques[e] ?? 0)} manquants × ${eur(D.dispoApresPrio)} disponibles ÷ ${eur(D.totalManques)} de manques en tout` : `son manque de ${eur(D.manques[e] ?? 0)}, comblé en entier`, montant: prorata });
  if (solde > 0.5) etapes.push({ libelle: "le reste de l'épargne, vers le compte le plus loin de sa cible", montant: solde });
  const regle = prio > 0.5
    ? "L'épargne comble d'abord ce qui manque à la sécurité (livrets de précaution) et à l'apport, puis se répartit entre les autres comptes."
    : D.part < 0.999
      ? "L'épargne du mois se répartit entre les comptes sous leur cible, au prorata de ce qui manque à chacun."
      : "L'épargne du mois suffit à amener chaque compte à sa cible ; le reste va au compte le plus loin de la sienne.";
  const entrees = [
    entree("Épargne du mois", D.epargne),
    ...(D.dispo - D.epargne > 0.5 ? [entree("Retraits et ventes du mois", D.dispo - D.epargne)] : []),
    entree(`Cible de « ${plan.enveloppes[e]?.libelle ?? e} »`, D.cible[e] ?? 0),
    ...(prio > 0.5 ? [entree("Manque prioritaire", D.manqueP[e] ?? 0)] : []),
    ...(prorata > 0.5 ? [entree("Manque de ce compte", D.manques[e] ?? 0), entree("Total des manques", D.totalManques), entree("Disponible à répartir", D.dispoApresPrio)] : []),
  ];
  return { regle, entrees, calcul: "", resultat: v, source, etapes };
}
function pourquoiRetrait(plan, e, v, D, nbVentes) {
  const R = D?.retraits?.[e];
  const source = { ...(plan.enveloppes[e]?.fiche ? { fiche: plan.enveloppes[e].fiche } : {}), reglage: REGLAGE_REEQ };
  if (!R) return { regle: "Ce compte dépasse sa cible.", entrees: [entree("Retrait", v)], calcul: eur(v), resultat: v, source, etapes: [] };
  const etapes = [];
  if (R.base > 0.5) etapes.push({ libelle: R.groupe ? `excédent de ${eur(R.excesDepart)} en ${nbVentes} vente${nbVentes > 1 ? "s" : ""} (une par an)` : `excédent de ${eur(R.excesDepart)} réparti sur ${dureeTexte(D.duree)}${R.dejaArbitre > 0.5 ? `, moins ${eur(R.dejaArbitre)} déjà arbitrés` : ""}`, montant: R.base });
  if (R.urgence > 0.5) etapes.push({ libelle: "avancé pour la sécurité ou l'apport que l'épargne du mois ne couvre pas", montant: R.urgence });
  return {
    regle: R.groupe
      ? "Ce compte dépasse sa cible : l'excédent est vendu en une vente groupée par an, pour limiter les frais."
      : "Ce compte dépasse sa cible : l'excédent est réduit petit à petit sur la durée du rééquilibrage, pour éviter des mouvements brusques.",
    entrees: [entree(`Cible de « ${lib(plan, e)} »`, D.cible[e] ?? 0), entree("Excédent au départ", R.excesDepart), entree("Durée du rééquilibrage", D.duree, "mois")],
    calcul: "", resultat: v, source, etapes,
  };
}
function pourquoiArbitrage(plan, a, D) {
  const source = { ...(plan.enveloppes[a.vers]?.fiche ? { fiche: plan.enveloppes[a.vers].fiche } : {}), reglage: REGLAGE_REEQ };
  const etapes = [{ libelle: a.transfert ? `le plus petit de l'excédent (${eur(a.exces)}) et du manque de « ${lib(plan, a.vers)} » (${eur(a.manque)})` : `le plus petit de l'excédent (${eur(a.exces)}), du manque (${eur(a.manque)}) et du rythme mensuel (${eur(a.rythme ?? 0)})`, montant: a.montant }];
  return {
    regle: a.transfert
      ? "Les deux comptes sont de la même classe : on transfère une fois par an au lieu de vendre, donc sans impôt."
      : "Arbitrage dans le même contrat : on rapproche les deux supports de leur cible sans impôt, au rythme du rééquilibrage.",
    entrees: [entree("Excédent du compte de départ", a.exces), entree("Manque du compte d'arrivée", a.manque), ...(a.transfert ? [] : [entree("Durée du rééquilibrage", D?.duree ?? 12, "mois")])],
    calcul: "", resultat: a.montant, source, etapes,
  };
}
// Ajustement d'un mouvement après coup (part prise pour le PER ou l'abondement) : tracé dans ses étapes
function ajusterPourquoi(m, libelle, delta) {
  if (m.pourquoi && Math.abs(delta) > 0.5) m.pourquoi.etapes.push({ libelle, montant: delta });
}
// Écrit le calcul en une ligne à partir des étapes, et aligne le résultat sur le montant final du mouvement
function finaliserPourquoi(mouvements) {
  for (const m of mouvements) {
    const P = m.pourquoi; if (!P) continue;
    P.resultat = m.montant;
    if (P.etapes?.length) {
      const [t, ...suite] = P.etapes;
      const ligne = [`${eur(t.montant)} (${t.libelle})`, ...suite.map((x) => `${x.montant < 0 ? "−" : "+"} ${eur(Math.abs(x.montant))} (${x.libelle})`)].join(" ");
      P.calcul = P.etapes.length > 1 ? `${ligne} = ${eur(m.montant)}` : `${t.libelle[0].toUpperCase()}${t.libelle.slice(1)} : ${eur(t.montant)}`;
    }
  }
  return mouvements;
}

// Exemple de répartition d'un versement destiné à la bourse (pas un ordre d'achat)
const COMPTES_BOURSE = ["pea", "cto", "assuranceVieUC", "per"];
function noterETF(plan, mouvements) {
  const L = (plan.investissementBourse ?? []).filter((x) => x.part > 0);
  if (!L.length) return mouvements;
  for (const m of mouvements) {
    if (m.sens !== "versement" || !COMPTES_BOURSE.includes(m.enveloppe)) continue;
    const t = L.map((x) => `${eur((m.montant * x.part) / 100)} en ${x.nom}`).join(", ");
    m.note = m.note ? `${m.note}. Exemple de répartition : ${t}` : `Exemple de répartition : ${t}`;
  }
  return mouvements;
}

// Bitcoin : on n'achète que sous le seuil (record moins X %)
export const usd = (v) => `${Math.round(v).toLocaleString("fr-FR")} $`;
export function seuilAchatBitcoin(plan) {
  const b = plan.bitcoin;
  if (!(b?.recordDollars > 0) || b.baisseMinPourAcheter == null) return null;
  return b.recordDollars * (1 - b.baisseMinPourAcheter / 100);
}
/**
 * Le record du bitcoin est une donnée saisie et datée, que l'app ne peut pas vérifier : il est « périmé » sans date valide
 * ou quand sa dernière vérification (recordVerifieLe, ou dateRecord si elle est plus récente) a plus de
 * plan.bitcoin.validiteRecordMois mois (6 par défaut) à la date `aujourdhui`.
 */
export function recordBitcoinPerime(plan, aujourdhui = new Date()) {
  const b = plan.bitcoin;
  const lireDate = (t) => /^(\d{4})-(\d{2})-(\d{2})$/.exec(t ?? "");
  if (!lireDate(b?.dateRecord)) return true;
  const m = lireDate(b.recordVerifieLe > b.dateRecord ? b.recordVerifieLe : b.dateRecord) ?? lireDate(b.dateRecord);
  const limite = new Date(Number(m[1]), Number(m[2]) - 1 + (b.validiteRecordMois ?? 6), Number(m[3]));
  return aujourdhui > limite;
}
const dateRecordTexte = (b) => (b?.dateRecord ? ` le ${new Date(b.dateRecord + "T12:00").toLocaleDateString("fr-FR", { day: "numeric", month: "long", year: "numeric" })}` : "");
function noterBitcoin(plan, mouvements, aujourdhui = new Date()) {
  const s = seuilAchatBitcoin(plan);
  if (!s) return mouvements;
  const perime = recordBitcoinPerime(plan, aujourdhui), b = plan.bitcoin;
  for (const m of mouvements) {
    if (m.sens !== "versement" || !["plateformeCrypto", "coldWallet"].includes(m.enveloppe)) continue;
    const t = perime
      ? `Record du bitcoin non vérifié depuis plus de ${b.validiteRecordMois ?? 6} mois (dernier connu : ${usd(b.recordDollars)}${dateRecordTexte(b)}) : mets-le à jour dans les réglages du plan avant d'appliquer la condition d'achat`
      : `Selon le plan : achat seulement si le bitcoin vaut moins de ${usd(s)} ; sinon, ce montant peut attendre sur le livret`;
    const avant = m.note ? `${m.note}. ` : "";
    m.note = avant + t;
    if (perime) m.horsNiveau = { min: "avance", texte: `${avant}Record du bitcoin non vérifié depuis plus de ${b.validiteRecordMois ?? 6} mois : en attendant, ce montant peut rester sur le livret` };
  }
  return mouvements;
}

// ------------------------------------------------------------- LEP
// Revenu fiscal de référence estimé (salaire net avant impôt − 10 %) et plafond du foyer selon ses parts.
// Le LEP est personnel : en concubinage, seuls tes revenus et ta déclaration comptent.
export function lepEstime(plan, profil) {
  const lep = plan.lep; if (!lep) return null;
  const ff = foyerFiscal(profil);
  const parDemi = (lep.seuilRFRCouple - lep.seuilRFR1Part) / 2;
  const seuil = lep.seuilRFR1Part + parDemi * (ff.parts - 1) * 2;
  const rfr = revenuImposableSalaires(profil);
  return { seuil, rfr, parts: ff.parts, probable: rfr <= seuil * 1.1, etonnant: rfr > seuil * 1.15 };
}

// ------------------------------------------------------------- PER
// Plafond PER estimé : 10 % des revenus d'activité de l'an passé (net avant impôt, moins 10 % de frais),
// entre le plancher et le plafond de l'année ; sans les plafonds non utilisés des années passées
export function plafondPEREstime(plan, salaireNetApresImpot) {
  const netAvant = decomposerSalaire(Number(salaireNetApresImpot) || 0).netAvant;
  return Math.min(plan.per?.plafondMax ?? Infinity, Math.max(plan.per?.plafondMin ?? 0, 0.1 * 0.9 * netAvant * 12));
}

// Indépendant : simulation selon la forme choisie dans le profil (micro, SASU ou EURL à l'IS).
// Renvoie null si le profil n'est pas celui d'un indépendant ou si la forme n'est pas renseignée.
const FORMES_MICRO = { microBnc: "bnc", microBicServices: "bicServices", microBicVente: "bicVente" };
export function simulerIndependant(plan, profil, optimiser = true) {
  const I = profil?.independant;
  if (profil?.statutPro !== "independant" || !I?.forme) return null;
  const ff = foyerFiscal(profil);
  const autres = ff.commun && ff.autresMensuels > 0 ? decomposerSalaire(ff.autresMensuels).netAvant * 12 * 0.9 : 0;
  const pass = plan.retraitePublique?.pass ?? PLAFONDS.pass, passN1 = (plan.per?.plafondMin ?? PLAFONDS.per.plafondMin) * 10;
  const commun = { autresRevenusImposables: autres, parts: ff.parts, partsBase: ff.partsBase, isole: ff.isole };
  let resultat, formePER, optimisation = null;
  if (FORMES_MICRO[I.forme]) {
    resultat = microEntreprise({ ca: Number(I.ca) || 0, activite: FORMES_MICRO[I.forme], versementLiberatoire: !!I.vl, ...commun });
    formePER = "micro";
  } else if (I.forme === "sasu" || I.forme === "eurl") {
    const saisie = {
      forme: I.forme, resultatAvantRemuneration: Number(I.resultat) || 0, capitalEtCCA: Number(I.capital) || 0,
      tauxDistribution: I.distribution === "" || I.distribution == null ? 100 : Number(I.distribution), ...commun,
    };
    resultat = remunerationSociete({ ...saisie, remunerationNette: Number(I.remunerationNette) || 0 });
    if (optimiser) optimisation = optimiserRemuneration(saisie);
    formePER = I.forme;
  } else return null;
  const plafondPER = plafondPERIndependant({ forme: formePER, revenuPro: resultat.revenuProPER, pass, passN1 });
  return { ...resultat, plafondPER, optimisation };
}
// Plafond PER d'un indépendant (null pour un salarié : le calcul habituel s'applique)
function plafondPERIndependantDe(plan, profil) {
  return simulerIndependant(plan, profil, false)?.plafondPER.plafond ?? null;
}

export function tmiDe(profil) {
  return profil.tmi === "" || profil.tmi == null ? null : Number(profil.tmi);
}
// Revenu imposable du foyer et parts, quand ils se déduisent des salaires saisis ; null sinon
// (indépendant, pas de salaire, ou tranche saisie à la main différente de celle des salaires : d'autres revenus pèsent, on ne sait pas lesquels).
export function revenuImposableDe(profil) {
  if (!profil || profil.statutPro === "independant" || !(Number(profil.salaireNetMensuel) > 0)) return null;
  const ff = foyerFiscal(profil), revenu = revenuImposableSalaires(profil);
  if (!(revenu > 0)) return null;
  const saisi = tmiDe(profil);
  if (saisi != null && !profil.tmiEstimee && saisi !== impotBareme(revenu, ff.parts, ff.partsBase, ff.isole).tmi) return null;
  return { revenu, parts: ff.parts, partsBase: ff.partsBase, isole: ff.isole };
}
// Foyer fiscal tel que l'attend alternatifs.js : revenu imposable et parts quand ils se déduisent des salaires, tranche marginale sinon (null si inconnue)
export function foyerScpiDe(profil) {
  const F = revenuImposableDe(profil), tmi = tmiDe(profil ?? {});
  return { revenuImposable: F ? F.revenu : null, parts: F ? F.parts : null, partsBase: F ? F.partsBase : null, isole: !!F?.isole, tmi: tmi ?? (F ? impotBareme(F.revenu, F.parts, F.partsBase, F.isole).tmi : null) };
}
// Taux d'impôt (%) sur les gains d'une enveloppe : lecture unique de plan.fiscalite.gains. Pour les SCPI, tant que le plan ne fixe pas de taux (null),
// il suit la fiscalité réelle du foyer (tranche, part européenne et impôt étranger du profil) ; une réforme des prélèvements sociaux s'y ajoute.
export function tauxGains(plan, profil, enveloppe) {
  const G = plan?.fiscalite?.gains ?? {};
  if (enveloppe === "scpi" && G.scpi == null) {
    const d = profil?.scpiDetail ?? {};
    return tauxFiscalScpi(foyerScpiDe(profil), { partEtrangere: d.partEtrangere, impotEtranger: d.impotEtranger }) + (Number(plan?.fiscalite?.ajustementScpi) || 0);
  }
  return Number(G[enveloppe]) || 0;
}
// Impôt évité en déduisant (ou plaçant) un montant : exact si le revenu est connu, sinon montant × tranche
// supplement : revenu qui s'ajoute au revenu des salaires (intéressement perçu au lieu d'être placé)
export function economieImpot(profil, montant, supplement = 0) {
  const m = Math.max(0, Number(montant) || 0), tmi = tmiDe(profil) ?? 0, F = revenuImposableDe(profil);
  if (F) { const e = economieDeduction(F.revenu + Math.max(0, supplement), m, F.parts, F.partsBase, F.isole); return { economie: e.economie, tauxEffectif: m > 0 ? e.tauxEffectif : tmi, exact: true }; }
  return { economie: (m * tmi) / 100, tauxEffectif: tmi, exact: false };
}
// Impôt évité en plaçant l'intéressement sur le PEE : perçu, il serait imposé comme un salaire, après l'abattement de 10 % (même convention × 0,9 que fiscal.js)
export const economieInteressement = (profil, inter) => { const base = 0.9 * Math.max(0, Number(inter) || 0); return economieImpot(profil, base, base); };
export function conseilPER(plan, profil, mouvements = []) {
  const R = plan.per;
  if (!R) return null;
  const tmi = tmiDe(profil);
  const salaireAn = (profil.salaireNetMensuel ?? 0) * 12;
  const plafondEstime = !(profil.plafondPER > 0);
  const plafond = !plafondEstime ? profil.plafondPER : profil.plafondPEREstime ?? plafondPERIndependantDe(plan, profil) ?? plafondPEREstime(plan, profil.salaireNetMensuel);
  const base = { tmi, plafond, plafondEstime, mensuel: 0, annuel: 0, economie: 0, tauxEffectif: tmi, exact: false };
  if (!resideEnFrance(profil)) return { ...base, actif: false, raison: "non-resident" };
  if (profil.statutPro === "retraite") return { ...base, actif: false, raison: "retraite" };
  if (tmi == null) return { ...base, actif: false, raison: "tmi-inconnue" };
  if (tmi < R.tmiMin) return { ...base, actif: false, raison: "tmi-faible" };
  if ((profil.age ?? 0) >= 70) return { ...base, actif: false, raison: "age" };
  const seuils = Object.keys(R.partEpargneSelonTMI ?? {}).map(Number).filter((k) => k <= tmi).sort((a, b) => b - a);
  const part = seuils.length ? R.partEpargneSelonTMI[seuils[0]] : 0;
  // Épargne de long terme du mois : tout ce qui ne va pas sur les livrets (sécurité, apport)
  const fluxLongTerme = mouvements.filter((m) => m.sens === "versement" && !LIVRETS.includes(m.enveloppe)).reduce((s2, m) => s2 + m.montant, 0);
  const mensuel = Math.min(((profil.epargneMensuelle ?? 0) * part) / 100, plafond / 12, fluxLongTerme);
  // PER refusé : on n'en verse pas, mais on indique ce qu'il aurait fait gagner
  const eco = economieImpot(profil, mensuel * 12);
  if (profil.refusPER) return { ...base, part, actif: false, raison: "refus", economiePossible: eco.economie, tauxEffectif: eco.tauxEffectif, exact: eco.exact };
  return { ...base, part, epargneMensuelle: profil.epargneMensuelle ?? 0, mensuel, annuel: mensuel * 12, economie: eco.economie, tauxEffectif: eco.tauxEffectif, exact: eco.exact, actif: mensuel > 0.5, raison: mensuel > 0.5 ? null : "pas-de-flux-bourse" };
}
// Épargne salariale : accès déclaré dans le profil (« ? » = pas encore renseigné)
export const accesEpargneSalariale = (profil) => profil.abondement?.acces ?? (profil.abondement?.actif ? (profil.abondement.plan === "pee" ? "pee" : "per") : "?");
// Intéressement et participation placés chaque année sur le plan (montant moyen saisi)
export function interessementPlace(profil) {
  const A = profil.abondement ?? {}, acces = accesEpargneSalariale(profil);
  return acces !== "non" && acces !== "?" && A.placer !== false ? Math.max(0, Number(A.interessement) || 0) : 0;
}
// Abondement de l'employeur : verser assez pour toucher tout l'abondement, avant tout autre placement en bourse
export function conseilAbondement(plan, profil, mouvements = []) {
  const A = profil.abondement, R = plan.abondement ?? {};
  if (!A?.actif || A.acces === "non" || !(Number(A.taux) > 0)) return null;
  const surPER = A.acces === "pee" ? false : A.acces === "per" ? true : A.plan !== "pee";
  const plafondLegal = surPER ? R.plafondPERCollectif ?? PLAFONDS.abondement.perco : R.plafondPEE ?? PLAFONDS.abondement.pee;
  const plafond = Math.min(plafondLegal, Number(A.plafond) > 0 ? Number(A.plafond) : plafondLegal);
  const taux = Math.min(Number(A.taux), R.tauxMax ?? 300);
  // L'intéressement placé peut lui aussi être abondé (selon le règlement) : il réduit ce qu'il faut verser
  const inter = A.surInteressement ? interessementPlace(profil) : 0;
  const versementAn = Math.max(0, plafond / (taux / 100) - inter);
  const flux = mouvements.filter((m) => m.sens === "versement" && !LIVRETS.includes(m.enveloppe)).reduce((t, m) => t + m.montant, 0);
  const mensuel = Math.min(versementAn / 12, flux);
  const abondementAn = Math.min(plafond, ((mensuel * 12 + inter) * taux) / 100);
  if (!(abondementAn > 0.5)) return null;
  return { surPER, taux, plafond, versementAn, mensuel, annuel: mensuel * 12, interessement: inter, abondementAn, net: abondementAn * (1 - (R.prelevements ?? 9.7) / 100), complet: mensuel * 12 >= versementAn - 1 };
}
function appliquerAbondement(mouvements, ab) {
  if (!(ab?.mensuel > 0.5)) return mouvements;
  let reste = ab.mensuel;
  for (const e of ["cto", "pea", "assuranceVieUC"]) {
    const m = mouvements.find((x) => x.sens === "versement" && x.enveloppe === e);
    if (!m || reste <= 0) continue;
    const r = Math.min(m.montant, reste); m.montant -= r; reste -= r;
    ajusterPourquoi(m, "pris pour l'abondement", -r);
  }
  const autres = mouvements.filter((x) => x.sens === "versement" && !LIVRETS.includes(x.enveloppe) && x.montant > 0);
  const total = autres.reduce((t, x) => t + x.montant, 0);
  if (reste > 0 && total > 0) { const k = Math.min(1, reste / total); for (const x of autres) { const r = x.montant * k; x.montant -= r; ajusterPourquoi(x, "pris pour l'abondement", -r); } }
  const out = mouvements.filter((m) => m.montant > 0.5);
  const versementAn = Math.max(0, ab.versementAn);
  out.unshift({ sens: "versement", enveloppe: "epargneSalariale", montant: ab.mensuel, note: `Ton employeur ajoute environ ${eur(ab.abondementAn / 12)} par mois (abondement de ${ab.taux} %). Choisir des fonds actions monde dans la liste de l'entreprise`,
    pourquoi: {
      regle: "L'abondement est de l'argent offert par l'employeur : le plan verse d'abord ce qu'il faut pour le toucher, avant tout autre placement en bourse.",
      entrees: [entree("Plafond d'abondement", ab.plafond), entree("Taux d'abondement", ab.taux, "pct"), ...(ab.interessement > 0 ? [entree("Intéressement placé", ab.interessement)] : []), entree("Versement annuel nécessaire", versementAn)],
      calcul: "", resultat: ab.mensuel, source: { fiche: "epargne-salariale", article: "art. L3332-11 du Code du travail" },
      etapes: [{ libelle: ab.mensuel * 12 >= versementAn - 1 ? `${eur(ab.plafond)} ÷ ${ab.taux} %${ab.interessement > 0 ? ` − ${eur(ab.interessement)} d'intéressement` : ""} = ${eur(versementAn)} par an, ÷ 12` : `limité à l'épargne de long terme du mois (il faudrait ${eur(versementAn / 12)})`, montant: ab.mensuel }],
    } });
  return out;
}

// Explication du versement PER (mouvement du mois et consigne « À faire » : mêmes chiffres)
function pourquoiPER(per, plan, profil = null) {
  const epargne = per.epargneMensuelle ?? 0, brut = (epargne * (per.part ?? 0)) / 100;
  const limite = per.mensuel < brut - 0.5 ? (per.mensuel >= per.plafond / 12 - 0.5 ? `limité au plafond de déduction (${eur(per.plafond)} ÷ 12)` : "limité à l'épargne de long terme du mois") : null;
  return {
    regle: `Le plan conseille un PER à partir d'une tranche d'imposition à ${plan.per?.tmiMin ?? 30} % : une part de l'épargne y va, selon ta tranche, pour réduire l'impôt.`,
    entrees: [entree("Tranche marginale d'imposition", per.tmi, "pct"), entree("Part de l'épargne pour le PER", per.part ?? 0, "pct"), entree("Épargne du mois", epargne), entree("Plafond de déduction", per.plafond, "eur", !!profil), entree("Impôt en moins par an", per.economie, "eur", !!profil)],
    calcul: `${eur(epargne)} × ${pct(per.part ?? 0)}${limite ? `, ${limite}` : ""} = ${eur(per.mensuel)} par mois`, resultat: per.mensuel, source: { fiche: "per", article: "art. 163 quatervicies du CGI" },
    etapes: profil ? undefined : [{ libelle: `${eur(epargne)} × ${pct(per.part ?? 0)}${limite ? `, ${limite}` : ""}`, montant: per.mensuel }],
  };
}

// Prend le versement PER sur l'épargne de long terme : d'abord la bourse (CTO, PEA, AV en unités de compte), puis le reste au prorata
const LIVRETS = ["lep", "livretJeune", "livretA", "ldds", "livretBancaire", "pel"];
function appliquerPER(mouvements, per, plan) {
  if (!per?.actif) return mouvements;
  let reste = per.mensuel;
  for (const e of ["cto", "pea", "assuranceVieUC"]) {
    const m = mouvements.find((x) => x.sens === "versement" && x.enveloppe === e);
    if (!m || reste <= 0) continue;
    const r = Math.min(m.montant, reste);
    m.montant -= r; reste -= r;
    ajusterPourquoi(m, "pris pour le PER", -r);
  }
  const autres = mouvements.filter((x) => x.sens === "versement" && !LIVRETS.includes(x.enveloppe) && x.enveloppe !== "epargneSalariale" && x.montant > 0);
  const total = autres.reduce((s2, x) => s2 + x.montant, 0);
  if (reste > 0 && total > 0) { const k = Math.min(1, reste / total); for (const x of autres) { const r = x.montant * k; x.montant -= r; ajusterPourquoi(x, "pris pour le PER", -r); } }
  const out = mouvements.filter((m) => m.montant > 0.5);
  out.push({ sens: "versement", enveloppe: "per", montant: per.mensuel, note: `Déductible : environ ${eur(per.economie)} d'impôt en moins par an (${per.exact ? `soit ${Math.round(per.tauxEffectif)} % du versement` : `tranche à ${per.tmi} %`})`,
    pourquoi: pourquoiPER(per, plan) });
  return out;
}

// ------------------------------------------------------------- consignes
/** Rappel fiscal sur une aide de la famille ; l'exonération temporaire n'est citée que tant qu'elle existe. @param {number} aide @param {Date} [aujourdhui] */
export function texteDonFamilial(aide, aujourdhui = new Date()) {
  const N = DMTG.DON_LOGEMENT_NEUF, fin = new Date(`${N.jusquau}T23:59:59`);
  const neuf = aujourdhui <= fin ? ` ; jusqu'au ${fin.toLocaleDateString("fr-FR", { day: "numeric", month: "long", year: "numeric" })}, ${eur(N.montant)} de plus pour l'achat d'un logement neuf` : "";
  return `Aide familiale de ${eur(aide)} comptée dans l'apport. Un don en argent à un enfant peut être exonéré : ${eur(DMTG.ABATTEMENT_ENFANT)} par parent tous les ${DMTG.RAPPEL_FISCAL_ANS} ans, plus ${eur(DMTG.DON_FAMILIAL)} (don familial, donateur de moins de 80 ans)${neuf}. À déclarer aux impôts.`;
}

export function consignes(plan, profil, { alloc, lignes, reeq, achat, per, abondement, aujourdhui = new Date() }) {
  const out = [];
  // Épargne salariale : abondement (argent offert, à prendre avant tout le reste), intéressement, accès
  const A = profil.abondement ?? {}, acces = accesEpargneSalariale(profil);
  const tmiN = Number(profil.tmi) || 0;
  const lieuES = acces === "pee" ? "ton PEE" : acces === "per" ? "ton PER d'entreprise" : "ton PEE ou ton PER d'entreprise";
  if (abondement) {
    const ou = abondement.surPER ? "ton PER d'entreprise (PERECO)" : "ton PEE";
    const parInter = abondement.interessement > 0 && abondement.mensuel > 0.5 ? ` Ton intéressement placé (${eur(abondement.interessement)} par an) compte déjà pour l'abondement.` : "";
    const tete = abondement.mensuel > 0.5
      ? `Abondement : verse ${eur(abondement.mensuel)} par mois sur ${ou}. Ton employeur ajoute ${eur(abondement.abondementAn / 12)} par mois, soit ${eur(abondement.abondementAn)} par an`
      : `Abondement : en plaçant ton intéressement sur ${ou}, ton employeur ajoute ${eur(abondement.abondementAn)} par an`;
    out.push({ niveau: "action", fiche: "epargne-salariale", texte: `${tete} (${eur(abondement.net)} après CSG et CRDS, sans impôt sur le revenu). C'est de l'argent offert : un rendement immédiat de ${Math.round(abondement.taux)} % avant même d'investir.${abondement.mensuel > 0.5 ? " À faire avant tout autre placement en bourse." : " Ton intéressement suffit à le toucher en entier : pas besoin de verser en plus."}${parInter}${abondement.complet ? "" : ` Pour toucher tout l'abondement (${eur(abondement.plafond)} par an), il faudrait verser ${eur(abondement.versementAn / 12)} par mois.`}${abondement.surPER ? " Tes versements volontaires y sont aussi déductibles de ton revenu, comme sur un PER individuel." : " L'argent est bloqué 5 ans (sauf achat de la résidence principale et quelques autres cas)."} Choisis le fonds d'actions monde aux frais les plus bas.`, pourquoi: Q("L'abondement est de l'argent offert par l'employeur : le plan le place avant tout autre placement en bourse, jusqu'à toucher son plafond.", [entree("Versement mensuel", abondement.mensuel, "eur", abondement.mensuel > 0.5), entree("Taux d'abondement", abondement.taux, "pct"), entree("Abondement par an", abondement.abondementAn, "eur", true), entree("Après CSG et CRDS", abondement.net, "eur", true), entree("Plafond", abondement.plafond)], `(${eur(abondement.mensuel)} × 12${abondement.interessement > 0 ? ` + ${eur(abondement.interessement)} d'intéressement` : ""}) × ${Math.round(abondement.taux)} % = ${eur(abondement.abondementAn)} par an, au plus ${eur(abondement.plafond)}`, { fiche: "epargne-salariale", article: "art. L3332-11 du Code du travail" }, abondement.abondementAn) });
  }
  const inter = Math.max(0, Number(A.interessement) || 0);
  if (acces === "?" && !["independant", "etudiant", "retraite"].includes(profil.statutPro)) {
    out.push({ niveau: "action", fiche: "epargne-salariale", texte: "Épargne salariale : vérifie si ton entreprise propose un PEE ou un PER d'entreprise (ex-PERCO), et si elle ajoute de l'argent à tes versements (abondement). C'est souvent le meilleur placement auquel tu as droit, et c'est obligatoire dans les entreprises d'au moins 50 salariés. Regarde ton livret d'épargne salariale, ta fiche de paie ou demande aux RH, puis indique-le dans « Mon profil », bloc « Ton employeur ».",
      horsNiveau: { min: "intermediaire", bouton: true, texte: "Épargne salariale : vérifie si ton entreprise propose un PEE ou un PER d'entreprise (ex-PERCO), et si elle ajoute de l'argent à tes versements (abondement). C'est souvent le meilleur placement auquel tu as droit. Regarde ta fiche de paie ou demande aux RH. Pour noter la réponse, passe en Intermédiaire : le bloc « Ton employeur » apparaît alors dans « Mon profil »." }, pourquoi: Q("Le plan ne sait pas encore si ton employeur propose une épargne salariale : c'est souvent le placement le plus rentable quand il y a un abondement, d'où cette vérification en tête.", [entree("Accès à l'épargne salariale", "non renseigné", "texte")], "Aucun calcul : il manque une information du profil (bloc « Ton employeur »).", { fiche: "epargne-salariale", article: "art. L3322-2 du Code du travail (participation obligatoire dès 50 salariés)" }) });
  } else if (acces !== "non" && acces !== "?" && inter > 0) {
    const gainI = economieInteressement(profil, inter), gain = gainI.economie;
    out.push(A.placer !== false
      ? { niveau: "action", fiche: "epargne-salariale", texte: `Intéressement et participation (environ ${eur(inter)} par an) : à chaque avis, tu as 15 jours pour choisir. Place-les sur ${abondement?.interessement > 0 ? (abondement.surPER ? "ton PER d'entreprise" : "ton PEE") : lieuES}${gain > 0.5 ? ` : environ ${eur(gain)} d'impôt sur le revenu en moins chaque année (${gainI.exact ? `soit ${Math.round(gainI.tauxEffectif)} % de ce montant` : `estimation à ta tranche de ${tmiN} %`})` : " : pas d'impôt sur le revenu"}, seulement ${enTaux(PRELEVEMENTS.CSG_CRDS_ACTIVITE)} de CSG et CRDS. Sans réponse, l'intéressement part sur le PEE et la moitié de la participation sur le PER d'entreprise.`, pourquoi: Q("Placés sur le plan d'épargne de l'entreprise, l'intéressement et la participation échappent à l'impôt sur le revenu ; perçus, ils sont imposés comme le salaire.", [entree("Intéressement et participation par an", inter, "eur", true), entree("Part imposable si perçu (après 10 %)", 0.9 * inter), ...(gain > 0.5 ? [entree("Impôt évité par an", gain, "eur", true)] : [])], gain > 0.5 ? `Impôt sur ${eur(inter)} − 10 % = ${eur(0.9 * inter)} ajoutés au revenu imposable : environ ${eur(gain)} par an` : "Ta tranche d'imposition est nulle : pas d'impôt évité, seulement la CSG et la CRDS.", { fiche: "epargne-salariale", article: "art. 163 bis AA du CGI" }, inter) }
      : { niveau: "info", fiche: "epargne-salariale", texte: `Tu reçois ton intéressement et ta participation (environ ${eur(inter)} par an) : ils sont imposés comme ton salaire.${gain > 0.5 ? ` Les placer sur ${lieuES} t'éviterait environ ${eur(gain)} d'impôt par an.` : ""} Le plan ne les compte pas dans ton épargne.` });
  }
  if ((acces === "per" || acces === "les2") && per?.actif) {
    out.push({ niveau: "info", fiche: "epargne-salariale", texte: "Tu as un PER d'entreprise : tes versements volontaires y sont déductibles exactement comme sur un PER individuel (même plafond). Si ses fonds sont bons et ses frais bas (souvent payés par l'employeur), tu peux y faire le versement PER du plan au lieu d'ouvrir un PER individuel." });
  }
  if (acces !== "non" && acces !== "?" && !abondement) {
    out.push({ niveau: "info", fiche: "epargne-salariale", texte: `Sans abondement, ${lieuES} sert surtout à placer l'intéressement et la participation sans impôt sur le revenu. Pour tes versements, le PEA fait aussi bien, avec plus de choix et sans blocage.` });
  }
  if ((profil.placements?.epargneSalariale ?? 0) > 0) {
    out.push({ niveau: "info", fiche: "epargne-salariale", texte: "Ton épargne salariale : vérifie dans ton espace en ligne sur quels fonds elle est placée. Le fonds monétaire, souvent choisi par défaut, ne rapporte presque rien à long terme ; pour l'argent de long terme, un fonds d'actions monde aux frais bas. Le changement (arbitrage) est en général gratuit." });
  }
  const peaPlafond = plan.enveloppes.pea?.plafond;
  const bourseCible = alloc.bourse > 0;

  const E = plan.etablissements ?? {};
  const France = resideEnFrance(profil);
  if (!France) {
    const P = paysDe(plan, profil);
    out.push({ niveau: "alerte", fiche: "etranger", texte: `Résidence fiscale : ${P.libelle ?? "hors de France"}. Les comptes réservés aux résidents français (${(plan.residence?.reserveesFrance ?? []).map((e) => plan.enveloppes[e]?.libelle?.split(" (")[0] ?? e).join(", ")}) ne reçoivent plus d'argent neuf ; ceux déjà ouverts sont conservés. Gains imposés dans le pays de résidence, environ ${pct(P.impotGains)} dans le plan (approximation à vérifier sur place).` });
    if (P.equivalents) out.push({ niveau: "info", fiche: "etranger", texte: `Équivalents locaux à étudier : ${P.equivalents}.` });
  }
  if (alloc.bourse > 0.5 && (plan.investissementBourse ?? []).length) {
    out.push({ niveau: "action", fiche: "pea", texte: `Part bourse, exemple du plan : ${plan.investissementBourse.map((x) => `${pct(x.part)} ${x.nom}`).join(" et ")}, chaque mois, sur ${France ? "le PEA en priorité" : "le compte-titres ou l'assurance-vie"}.`, pourquoi: Q("La part bourse du plan suit une répartition d'ETF à bas frais, fixée dans les réglages ; le PEA passe en premier pour son avantage fiscal après 5 ans.", plan.investissementBourse.map((x) => entree(x.nom, x.part, "pct")), `${plan.investissementBourse.map((x) => pct(x.part)).join(" + ")} de chaque versement destiné à la bourse`, { fiche: "pea", reglage: reglage("Bourse : ce qu'on achète") }) });
  }
  const lep = plan.lep;
  const LE = France && lep && (profil.salaireNetMensuel ?? 0) > 0 ? lepEstime(plan, profil) : null;
  if (LE && profil.eligibleLEP && LE.etonnant) out.push({ niveau: "alerte", fiche: "lep", texte: `« Éligible au LEP » est coché, mais c'est étonnant : avec ton salaire, ton revenu fiscal de référence serait d'environ ${eur(LE.rfr)}, au-dessus du plafond de ${eur(LE.seuil)} pour ton foyer (${String(LE.parts).replace(".", ",")} part${LE.parts > 1 ? "s" : ""}). Le LEP se juge sur l'avis d'impôt d'une des deux années précédentes : si tes revenus étaient plus bas, c'est possible ; sinon, la banque refusera l'ouverture. Vérifie ton avis d'impôt ou décoche la case.` });
  if (LE && !profil.eligibleLEP) {
    const seuil = LE.seuil;
    if (LE.probable) out.push({ niveau: "info", fiche: "lep", texte: `Tu as peut-être droit au LEP (${enTaux(TAUX_LIVRETS.lep)}, sans impôt) : revenu fiscal de référence au plus ${eur(seuil)} pour ton foyer (le tien serait d'environ ${eur(LE.rfr)}). Vérifie sur ton avis d'impôt et coche « Éligible au LEP » si c'est le cas.` });
  }
  if (France && profil.eligibleLEP && plan.enveloppes.lep) {
    const n = profil.personnes ?? 1;
    const place = Math.max(0, plan.enveloppes.lep.plafond * n - (profil.placements?.lep ?? 0));
    const sources = ["livretBancaire", "ldds", "livretA"].filter((e) => (profil.placements?.[e] ?? 0) > 0);
    const dispo = sources.reduce((t, e) => t + (profil.placements?.[e] ?? 0), 0);
    const m = Math.min(place, dispo);
    if (m > 0.5) out.push({ niveau: "action", fiche: "lep", texte: `LEP : y transférer ${eur(m)} depuis ${sources.map((e) => plan.enveloppes[e].libelle.split(" (")[0]).join(", ")} (dans cet ordre). Il rapporte plus que les autres livrets, sans impôt, et reste disponible à tout moment.`, pourquoi: Q("Le LEP rapporte plus que les autres livrets : le plan le remplit d'abord avec l'argent des livrets les moins rémunérés.", [entree("Plafond du LEP du foyer", plan.enveloppes.lep.plafond * n), entree("Déjà sur le LEP", profil.placements?.lep ?? 0), entree("Disponible sur les autres livrets", dispo)], `Le plus petit de la place restante (${eur(place)}) et des livrets disponibles (${eur(dispo)}) : ${eur(m)}`, { fiche: "lep", article: "art. L221-13 du Code monétaire et financier" }, m) });
  }
  // Livret Jeune (12 à 25 ans)
  if (France && plan.enveloppes.livretJeune) {
    const lj = profil.placements?.livretJeune ?? 0;
    const agePers = profil.agePrincipal ?? profil.age;
    if (profil.jeune && lj <= 0) out.push({ niveau: "action", fiche: "livret-jeune", texte: `Livret Jeune : tu y as droit jusqu'à 25 ans. L'ouvrir et le remplir avant le Livret A : ${eur(plan.enveloppes.livretJeune.plafond)} au plus, sans impôt, à un taux jamais inférieur à celui du Livret A (souvent 2 à 4 % selon la banque).`, pourquoi: Q("Le Livret Jeune rapporte au moins autant que le Livret A, sans impôt : le plan le remplit en premier tant que tu y as droit.", [entree("Âge", agePers, "texte"), entree("Plafond du Livret Jeune", plan.enveloppes.livretJeune.plafond, "eur", true)], "Aucun calcul : tu y as droit et tu n'en as pas encore.", { fiche: "livret-jeune", article: "art. L221-24 du Code monétaire et financier" }) });
    if (lj > 0 && agePers >= 25) out.push({ niveau: "info", fiche: "livret-jeune", texte: `Livret Jeune : il est fermé au plus tard à la fin de l'année de tes 25 ans. L'argent revient alors sur ton compte : le placer sur le Livret A ou le LDDS.` });
  }
  // Plafonds de garantie (faillite d'une banque ou d'un assureur)
  const G = plan.garanties ?? {};
  const pl = profil.placements ?? {};
  const n = profil.personnes ?? 1;
  const av = (pl.assuranceVie ?? 0) + (pl.assuranceVieUC ?? 0);
  if (G.assuranceParAssureur && av > G.assuranceParAssureur * n) out.push({ niveau: "alerte", fiche: "risques", texte: `Assurance-vie : ${eur(av)}. La garantie en cas de faillite de l'assureur est de ${eur(G.assuranceParAssureur)} par personne et par assureur : si tout est chez le même assureur, verser la suite sur un contrat d'un autre assureur.` });
  const depots = (pl.livretBancaire ?? 0) + (pl.pel ?? 0);
  if (G.depotsParBanque && depots > G.depotsParBanque * n) out.push({ niveau: "alerte", fiche: "risques", texte: `Livret bancaire et PEL : ${eur(depots)}. La garantie en cas de faillite est de ${eur(G.depotsParBanque)} par personne et par banque (compte courant compris) : répartir entre plusieurs banques.` });
  // Logement déjà détenu
  if (profil.proprietaire) {
    const L = profil.logement ?? {};
    const part = L.part > 0 ? Math.min(100, L.part) : 100;
    if (!(L.valeur > 0)) out.push({ niveau: "info", fiche: "residence", texte: "Propriétaire : indique la valeur estimée de ton logement dans « Mon profil » (l'estimation par lieu et surface peut t'aider) pour qu'il compte dans ton patrimoine.",
      horsNiveau: { min: "intermediaire", bouton: true, texte: "Propriétaire : la valeur estimée de ton logement manque, il ne compte donc pas dans ton patrimoine. Pour l'indiquer, passe en Intermédiaire : le champ apparaît alors dans « Mon profil »." } });
    if (L.origine === "heritage" || L.origine === "donation") out.push({ niveau: "info", fiche: "residence", texte: `Logement reçu par ${L.origine === "heritage" ? "héritage" : "donation"} : en cas de vente, la plus-value se calcule à partir de la valeur indiquée dans ${L.origine === "heritage" ? "la déclaration de succession" : "l'acte de donation"}. Garde bien ce document.` });
    if (part < 100) out.push({ niveau: "info", fiche: "residence", texte: `Logement détenu à ${part} % (indivision) : le louer ou le gérer demande en principe l'accord des propriétaires qui détiennent au moins deux tiers des parts, et le vendre l'accord de tous. Chacun peut demander à sortir de l'indivision.` });
    if ((L.usage ?? "rp") !== "rp") out.push({ niveau: "info", fiche: "residence", texte: "Ce logement n'est pas ta résidence principale : sa plus-value à la revente sera imposée (19 % d'impôt plus les prélèvements sociaux, avec un abattement qui augmente avec la durée de détention : plus d'impôt après 22 ans, plus de prélèvements sociaux après 30 ans)." });
  }
  if ((profil.placements?.pel ?? 0) > 0) out.push({ niveau: "info", fiche: "pel", texte: "PEL : le garder pour l'achat de la résidence principale (il est compté dans l'apport). Un retrait le clôture : ne pas y toucher avant l'achat, et ne plus l'alimenter au-delà du minimum de 540 € par an." });
  if (bourseCible && peaPlafond && France) {
    const reco = E.pea?.recommande;
    const peaP = profil.peaPrincipal ?? profil.pea;
    if (!peaP?.ouvert) {
      out.push({ niveau: "action", fiche: "pea", texte: `Ouvrir un PEA${profil.couple ? " à ton nom" : ""}${choixPerso(reco)}, même avec un petit versement : le délai de 5 ans de l'avantage fiscal démarre à l'ouverture. Compare les frais de plusieurs établissements avant de choisir.`, pourquoi: Q("Le délai de 5 ans du PEA court à partir de l'ouverture : l'ouvrir tôt, même avec peu, avance la date de l'avantage fiscal.", [entree("Part bourse visée", alloc.bourse), entree("Plafond de versements", peaPlafond)], "Aucun calcul : la date d'ouverture compte, pas le montant.", { fiche: "pea", article: "art. 157, 5° bis du CGI" }) });
    } else {
      const etab = peaP.etablissement;
      const ou = etab === "Banque traditionnelle" ? "dans une banque traditionnelle" : etab === "Autre courtier en ligne" ? "chez un autre courtier en ligne" : `chez ${etab}`;
      if (!etab) out.push({ niveau: "info", fiche: "pea", texte: "Indique dans quel établissement est ton PEA pour savoir s'il faut le garder ou le transférer." });
      else if (!(E.pea?.aConserver ?? []).includes(etab)) {
        out.push({ niveau: "action", fiche: "pea", texte: `PEA ${ou} : comparer ses frais (courtage, garde, frais des fonds) à ceux d'autres établissements. S'ils sont nettement plus élevés, un transfert est possible${choixPerso(reco)} : l'ancienneté est conservée, et l'épargne prévue pour la bourse attend sur le livret pendant le transfert (souvent 1 à 4 mois).`, pourquoi: Q("Des frais bas laissent plus de rendement ; un transfert garde la date d'ouverture, donc l'avantage fiscal.", [entree("Établissement actuel", etab, "texte")], "Aucun calcul : comparaison des frais (fiche « Frais »).", { fiche: "pea", reglage: reglage("Établissements") }) });
        if (etab === "Banque traditionnelle") out.push({ niveau: "action", fiche: "pea", texte: "En cas de transfert, les fonds « maison » de la banque ne suivent pas : ils se vendent d'abord dans le PEA, sans impôt tant que l'argent y reste.", pourquoi: Q("Les fonds « maison » d'une banque ne se transfèrent pas : les vendre dans le PEA ne coûte aucun impôt tant que l'argent y reste.", [entree("Établissement actuel", etab, "texte")], "Aucun calcul.", { fiche: "pea", article: "art. 157, 5° bis du CGI" }) });
      } else out.push({ niveau: "info", fiche: "pea", texte: `PEA ${ou} : frais bas dans les réglages du plan, pas de raison d'en changer pour ses frais.` });
      const v = peaP.versements ?? 0;
      const taux = (100 * v) / peaPlafond;
      out.push({ niveau: taux >= 90 ? "alerte" : "info", fiche: "pea", texte: `PEA : ${eur(v)} versés sur ${eur(peaPlafond)} (${pct(taux)}). Reste ${eur(Math.max(0, peaPlafond - v))} de versements possibles.` });
      const age = anneesDepuis(peaP.dateOuverture);
      if (age != null) {
        const [an, mois] = peaP.dateOuverture.split("-").map(Number);
        const date = new Date(an + 5, (mois || 1) - 1, 1).toLocaleDateString("fr-FR", { month: "long", year: "numeric" });
        out.push({ niveau: "info", fiche: "pea", texte: age >= 5
          ? "PEA de plus de 5 ans : gains exonérés d'impôt sur le revenu (prélèvements sociaux dus), retraits possibles sans clôture."
          : `Avantage fiscal du PEA acquis en ${date}. Aucun retrait avant : il clôturerait le PEA.` });
      }
    }
  }
  // Couple : PEA du conjoint, plafonds doublés, abattements
  if (profil.couple) {
    const c = profil.conjoint ?? {}, nom = c.prenom || "ton conjoint";
    const reco = E.pea?.recommande;
    if (bourseCible && peaPlafond && France) {
      if (!c.pea?.ouvert) out.push({ niveau: "action", fiche: "pea", texte: `Ouvrir aussi un PEA au nom de ${nom}${choixPerso(reco)} : le plafond du foyer passe à 2 × ${eur(peaPlafond)} et son délai de 5 ans commence.`, pourquoi: Q("Un PEA est personnel : en couple, un second PEA double le plafond du foyer et lance son propre délai de 5 ans.", [entree("Plafond par PEA", peaPlafond, "eur", true)], `2 × ${eur(peaPlafond)} = ${eur(2 * peaPlafond)} pour le foyer`, { fiche: "pea", article: "art. L221-30 du Code monétaire et financier" }) });
      else {
        const etab = c.pea.etablissement;
        if (etab && !(E.pea?.aConserver ?? []).includes(etab)) out.push({ niveau: "action", fiche: "pea", texte: `PEA de ${nom} ${etab === "Banque traditionnelle" ? "dans une banque traditionnelle" : `chez ${etab}`} : comparer ses frais à ceux d'autres établissements. Un transfert est possible${choixPerso(reco)} et conserve l'ancienneté.`, pourquoi: Q("Des frais bas laissent plus de rendement ; un transfert garde la date d'ouverture, donc l'avantage fiscal.", [entree("Établissement actuel", etab, "texte")], "Aucun calcul : comparaison des frais (fiche « Frais »).", { fiche: "pea", reglage: reglage("Établissements") }) });
        const a = anneesDepuis(c.pea.dateOuverture);
        if (a != null && a < 5) out.push({ niveau: "info", fiche: "pea", texte: `PEA de ${nom} : aucun retrait avant ses 5 ans.` });
      }
    }
    out.push({ niveau: "info", fiche: "livrets", texte: "En couple, chacun peut avoir son Livret A et son LDDS : le plan compte des plafonds doublés pour le foyer." });
    if (!profil.marie && per?.actif) out.push({ niveau: "info", fiche: "per", texte: `En concubinage, chacun a son propre plafond PER : les versements conseillés se font au nom de la personne dont la tranche d'imposition est indiquée.` });
  }

  // Assurance-vie : type de contrat
  const avDetenue = (profil.placements?.assuranceVie ?? 0) + (profil.placements?.assuranceVieUC ?? 0) > 0;
  const avCible = lignes.some((l) => (l.enveloppe === "assuranceVie" || l.enveloppe === "assuranceVieUC") && l.montant > 0.5);
  const recoAV = E.assuranceVie?.recommande;
  if (!avDetenue && avCible) {
    out.push({ niveau: "action", fiche: "assurance-vie", texte: `Ouvrir une assurance-vie en ligne en gestion libre${choixPerso(recoAV)}. À rechercher : 0 % de frais sur versement et des frais de gestion autour de 0,5 % par an.`, pourquoi: Q("Le plan prévoit une part en assurance-vie et tu n'en as pas : un contrat en ligne sans frais sur versement coûte le moins cher.", [entree("Montant visé en assurance-vie", lignes.filter((l) => l.enveloppe === "assuranceVie" || l.enveloppe === "assuranceVieUC").reduce((t, l) => t + l.montant, 0))], "Aucun calcul : ouverture du contrat avant le premier versement.", { fiche: "assurance-vie", reglage: reglage("Établissements") }) });
  } else if (avDetenue) {
    const type = profil.assuranceVie?.type;
    if (!type) out.push({ niveau: "info", fiche: "assurance-vie", texte: "Indique le type de ton contrat d'assurance-vie pour vérifier ses frais." });
    else if (type === "Gestion pilotée en ligne") out.push({ niveau: "info", fiche: "assurance-vie", texte: "Gestion pilotée : c'est le gestionnaire qui choisit la répartition, pas ton plan, et les frais sont plus élevés. Pour suivre le plan, préférer la gestion libre." });
    else if (!(E.assuranceVie?.aConserver ?? []).includes(type)) out.push({ niveau: "action", fiche: "assurance-vie", texte: `Ton assurance-vie actuelle (${type.toLowerCase()}) : la garder pour son ancienneté, mais ne plus l'alimenter s'il prend des frais sur versement. Un second contrat, sans frais sur versement${choixPerso(recoAV)}, peut recevoir les nouveaux.`, pourquoi: Q("L'ancienneté d'une assurance-vie compte (fiscalité après 8 ans) : on la garde, mais les nouveaux versements vont vers un contrat sans frais sur versement.", [entree("Type de contrat", type, "texte")], "Aucun calcul : comparaison des frais (fiche « Frais »).", { fiche: "assurance-vie", article: "art. 125-0 A du CGI" }) });
  }
  if (avDetenue && profil.assuranceVie?.dateOuverture) {
    const age = anneesDepuis(profil.assuranceVie.dateOuverture);
    if (age != null && age < 8) out.push({ niveau: "info", fiche: "assurance-vie", texte: `Assurance-vie de moins de 8 ans : en cas de rachat, fiscalité moins favorable qu'après ${Math.ceil(8 - age)} an(s) supplémentaires.` });
    if (profil.couple && profil.marie) out.push({ niveau: "info", fiche: "assurance-vie", texte: `Couple marié ou pacsé : après 8 ans, l'abattement sur les gains retirés est de ${eur(ABATTEMENT_AV.couple)} par an au lieu de ${eur(ABATTEMENT_AV.seul)}.` });
  }

  const etape = plan.remplissage.bitcoin?.find((e) => typeof e === "object" && e.max != null);
  const surPlateforme = profil.placements?.plateformeCrypto ?? 0;
  // Ne transférer que le bitcoin que le plan garde (le reste sera vendu par le rééquilibrage)
  const aTransferer = etape ? Math.min(surPlateforme, alloc.bitcoin ?? 0) - etape.max : 0;
  if (etape && aTransferer > 0.5) {
    out.push({ niveau: "action", fiche: "bitcoin", texte: `Bitcoin : ${eur(surPlateforme)} sur la plateforme. En garder au plus ${eur(etape.max)} et transférer ${eur(aTransferer)} sur un portefeuille matériel (cold wallet).`, pourquoi: Q("Au-delà d'un certain montant, le plan sort les bitcoins de la plateforme vers un portefeuille à toi, pour ne pas dépendre de sa solidité.", [entree("Sur la plateforme", surPlateforme, "eur", true), entree("Maximum sur la plateforme", etape.max, "eur", true), entree("Cible bitcoin du plan", alloc.bitcoin ?? 0)], `Le plus petit de ${eur(surPlateforme)} et de la cible (${eur(alloc.bitcoin ?? 0)}), moins ${eur(etape.max)} : ${eur(aTransferer)}`, { fiche: "bitcoin", reglage: reglage("Bitcoin, or et SCPI") }, aTransferer) });
  }

  const seuilBtc = seuilAchatBitcoin(plan);
  if (seuilBtc && (alloc.bitcoin ?? 0) > 0.5) {
    const b = plan.bitcoin;
    if (recordBitcoinPerime(plan, aujourdhui)) out.push({ niveau: "alerte", fiche: "bitcoin", texte: `Bitcoin : le record utilisé par le plan (${usd(b.recordDollars)}${dateRecordTexte(b)}) n'a pas été vérifié depuis plus de ${b.validiteRecordMois ?? 6} mois. La condition « acheter seulement ${b.baisseMinPourAcheter} % sous le record » est suspendue : mets à jour le record, sa date et la date de vérification dans les réglages du plan (« Bitcoin : quand acheter »).`,
      horsNiveau: { min: "avance", texte: `Bitcoin : le record utilisé par le plan (${usd(b.recordDollars)}${dateRecordTexte(b)}) n'a pas été vérifié depuis plus de ${b.validiteRecordMois ?? 6} mois. La condition « acheter seulement ${b.baisseMinPourAcheter} % sous le record » est suspendue : en attendant, l'argent prévu pour le bitcoin peut rester sur le livret.` } });
    else out.push({ niveau: "action", fiche: "bitcoin", texte: `Bitcoin, selon le plan : un petit montant chaque mois (DCA), seulement quand son cours est au moins ${b.baisseMinPourAcheter} % sous son record (${usd(b.recordDollars)}${dateRecordTexte(b)}), soit sous ${usd(seuilBtc)}. Au-dessus, l'argent prévu pour le bitcoin peut attendre sur le livret. Vérifie le cours en dollars avant chaque achat (ton appli l'affiche souvent en euros : regarde aussi le cours BTC/USD).`, pourquoi: Q(`Le plan n'achète du bitcoin que quand il est au moins ${b.baisseMinPourAcheter} % sous son record, pour éviter d'acheter au plus haut.`, [entree("Record retenu", `${usd(b.recordDollars)}${dateRecordTexte(b)}`, "texte"), entree("Baisse minimale", b.baisseMinPourAcheter, "pct")], `${usd(b.recordDollars)} × (1 − ${b.baisseMinPourAcheter} %) = ${usd(seuilBtc)}`, { fiche: "bitcoin", reglage: reglage("Bitcoin : quand acheter") }) });
  }
  for (const [c, seuil] of Object.entries(plan.flux.seuilsAchat ?? {})) {
    if (alloc[c] > 0) out.push({ niveau: "info", fiche: c, texte: `${plan.classes[c].libelle} : l'épargne destinée à cette classe s'accumule sur le livret et on achète par tranche de ${eur(seuil)}.` });
  }

  if (reeq) {
    const lib = (e) => plan.enveloppes[e]?.libelle ?? e;
    const duree = reeq.duree ?? plan.reequilibrage?.dureeMois ?? 12;
    const reduire = reeq.comptes.filter((x) => x.statut === "reduire");
    const alimenter = reeq.comptes.filter((x) => x.statut === "alimenter");
    const garder = reeq.comptes.filter((x) => x.statut === "garder");
    // Ventes groupées et transferts : une opération par an ; les autres comptes : un peu chaque mois
    const parMois = reduire.filter((x) => !x.groupe), parAn = reduire.filter((x) => x.groupe);
    if (parMois.length) out.push({ niveau: "action", texte: `Comptes à réduire progressivement sur ${dureeTexte(duree)} : ${parMois.map((x) => `${lib(x.enveloppe)} (−${eur(-x.ecart)}, environ ${eur(-x.ecart / duree)} par mois)`).join(" ; ")}.`, pourquoi: Q("Les comptes au-dessus de leur cible sont réduits petit à petit, sur la durée du rééquilibrage, pour éviter des ventes brusques.", [...parMois.map((x) => entree(`Excédent de « ${lib(x.enveloppe)} »`, -x.ecart, "eur", true)), entree("Durée du rééquilibrage", duree, "mois")], parMois.map((x) => `${eur(-x.ecart)} ÷ ${duree} mois = ${eur(-x.ecart / duree)}`).join(" ; "), { reglage: REGLAGE_REEQ }) });
    if (parAn.length) out.push({ niveau: "action", texte: `Comptes à réduire en une opération par an, pas chaque mois : ${parAn.map((x) => `${lib(x.enveloppe)} (−${eur(-x.ecart)} au total)`).join(" ; ")}. Le montant de cette année est dans « Ce mois-ci ».`, pourquoi: Q("Ces comptes ont des frais à chaque opération : une vente groupée par an (ou un transfert en une fois) en coûte moins que de petites ventes chaque mois.", parAn.map((x) => entree(`Excédent de « ${lib(x.enveloppe)} »`, -x.ecart, "eur", true)), parAn.map((x) => `${eur(x.actuel)} actuels − ${eur(x.cible)} visés = ${eur(-x.ecart)}`).join(" ; "), { reglage: REGLAGE_REEQ }) });
    if (alimenter.length) out.push({ niveau: "action", texte: `Comptes à alimenter avec l'épargne du mois : ${alimenter.map((x) => `${lib(x.enveloppe)} (+${eur(x.ecart)})`).join(" ; ")}.`, pourquoi: Q("Les comptes sous leur cible reçoivent l'épargne du mois, au prorata de ce qui leur manque, jusqu'à l'équilibre.", alimenter.map((x) => entree(`Manque de « ${lib(x.enveloppe)} »`, x.ecart, "eur", true)), alimenter.map((x) => `${eur(x.cible)} visés − ${eur(x.actuel)} actuels = ${eur(x.ecart)}`).join(" ; "), { reglage: reglage("Paliers de capital") }) });
    if (garder.length) out.push({ niveau: "info", texte: `Comptes au-dessus de leur cible mais conservés : ${garder.map((x) => `${lib(x.enveloppe)} (${x.raison ?? RAISON_BLOCAGE[x.enveloppe] ?? "retrait impossible"})`).join(" ; ")}. On arrête simplement de les alimenter.` });
  }

  if (achat?.aide > 0) out.push({ niveau: "info", fiche: "residence", texte: texteDonFamilial(achat.aide, aujourdhui) });
  if (achat && !achat.ideal && !achat.imperatif && achat.serie.length) out.push({ niveau: "alerte", fiche: "residence", texte: `Bien à ${eur(achat.prix)} hors de portée avant ${plan.achatRP.ageMaxFinPret - 1} ans avec ces revenus. Leviers : une aide familiale, un prix plus bas, un achat à deux, ou des revenus plus élevés.` });
  const ch = achat?.choisi;
  if (ch) {
    if (ch.horsLimite || ch.tropTard) out.push({ niveau: "alerte", fiche: "residence", texte: `Achat à ${ch.age} ans : trop tard pour emprunter avec les règles du plan (prêt remboursé avant ${plan.achatRP.ageMaxFinPret} ans).` });
    else if (ch.okAvecPlacements && !ch.ok) out.push({ niveau: "info", fiche: "residence", texte: `Achat à ${ch.age} ans : finançable en vendant environ ${eur(ch.aVendre)} de tes autres placements (bourse, assurance-vie…) en plus des livrets, de l'épargne mise de côté${ch.aide > 0 ? ` et de l'aide familiale (${eur(ch.aide)})` : ""}.` });
    else if (!ch.ok) out.push({ niveau: "alerte", fiche: "residence", texte: `Achat à ${ch.age} ans : budget dépassé. Il manquerait environ ${eur(ch.manqueTotal)} d'apport, même en vendant tes autres placements (${eur(ch.apport)} de livrets, d'épargne${ch.aide > 0 ? ` et d'aide familiale` : ""} et ${eur(ch.aVendre)} de placements, pour ${eur(ch.apportRequis)} nécessaires)${ch.limiteParEndettement ? `, car la banque ne prêterait que ${eur(ch.pretMax)} : la mensualité ne doit pas dépasser ${eur(ch.mensualiteMax)}, soit ${plan.achatRP.tauxEndettementMax} % des revenus` : ""}.${achat.ideal ? ` Âge idéal : ${achat.ideal.age} ans.` : ""}` });
    else out.push({ niveau: "info", fiche: "residence", texte: `Achat à ${ch.age} ans : finançable (apport ${eur(ch.apportRequis)}, prêt de ${eur(ch.pret)} sur ${ch.duree} ans, ${eur(ch.mensualite)} par mois).` });
  }
  if (achat?.imperatif && achat.horizon) {
    const hz = achat.horizon;
    if (hz.manque > 0.5) out.push({ niveau: "alerte", texte: `Achat impératif dans ${hz.annees} an(s) : même en mettant tous les placements mobilisables à l'abri, il manquera environ ${eur(hz.manque)} d'apport. Prix finançable à cette date : ${eur(hz.prixMax)}.` });
    else if (hz.prisSurPlacements > 0.5) out.push({ niveau: "action", fiche: "livrets", texte: `Achat impératif dans ${hz.annees} an(s) : mettre ${eur(hz.prisSurPlacements)} de placements à l'abri en plus des livrets. Le reste de l'apport viendra de l'épargne.`, pourquoi: Q("Un achat impératif à court terme ne doit pas dépendre de la bourse : la part de l'apport que l'épargne à venir ne couvrira pas est mise à l'abri dès maintenant.", [entree("Années avant l'achat", hz.annees, "texte"), entree("À mettre à l'abri", hz.prisSurPlacements, "eur", true)], `Apport nécessaire − livrets − épargne à venir = ${eur(hz.prisSurPlacements)}`, { fiche: "livrets", reglage: reglage("Protection de l'apport") }, hz.prisSurPlacements) });
    else out.push({ niveau: "info", fiche: "livrets", texte: `Achat impératif dans ${hz.annees} an(s) : les livrets et l'épargne à venir suffisent pour l'apport.` });
    if (hz.bloqueTotal > 0.5) out.push({ niveau: "info", fiche: "pea", texte: `${eur(hz.bloqueTotal)} sur le PEA ne sont pas comptés dans l'apport : un retrait avant 5 ans clôturerait le PEA.` });
  }

  // PER

  if (per) {
    const reco = E.per?.recommande;
    const aUnPER = (profil.placements?.per ?? 0) > 0;
    if (per.raison === "non-resident") { if (aUnPER) out.push({ niveau: "info", fiche: "per", texte: "PER : hors de France, les versements ne sont plus déductibles. Le conserver, sans l'alimenter." }); }
    else if (per.raison === "retraite") { if (aUnPER) out.push({ niveau: "info", fiche: "per", texte: "PER : tu es à la retraite, il est disponible. Le vider en plusieurs années plutôt qu'en une fois limite l'impôt : les versements déduits s'ajoutent à tes revenus de l'année." }); }
    else if (per.raison === "tmi-inconnue") out.push({ niveau: "info", fiche: "per", texte: "Indique ta tranche marginale d'imposition (sur l'avis d'impôt) pour savoir si un PER est intéressant." });
    else if (per.raison === "refus") out.push({ niveau: "info", fiche: "per", texte: `Pas de PER, comme tu l'as choisi : l'épargne qui y serait allée reste en bourse (PEA, compte-titres, assurance-vie), disponible.${per.economiePossible > 0.5 ? ` Pour information, avec ta tranche à ${per.tmi} %, un PER ferait économiser environ ${eur(per.economiePossible)} d'impôt par an, en échange d'un argent bloqué jusqu'à la retraite (sauf achat de la résidence principale).` : ""}${aUnPER ? " Ton PER actuel est conservé, sans nouveaux versements." : ""}` });
    else if (per.raison === "tmi-faible") out.push({ niveau: "info", fiche: "per", texte: `Tranche d'imposition à ${per.tmi} % : l'avantage du PER est faible${aUnPER ? ", ne pas l'alimenter en priorité" : ", pas de PER pour l'instant"}.` });
    else if (per.raison === "age") out.push({ niveau: "info", fiche: "per", texte: "À partir de 70 ans, les versements sur un PER ne sont plus déductibles." });
    else if (per.actif) out.push({ niveau: "action", fiche: "per", texte: `${aUnPER ? "Verser" : `Ouvrir un PER${choixPerso(reco)} et verser`} ${eur(per.mensuel)} par mois, soit ${eur(per.annuel)} par an : environ ${eur(per.economie)} d'impôt en moins chaque année. Plafond de déduction${per.plafondEstime ? " estimé" : ""}${profil.couple && profil.marie ? " du foyer" : ""} : ${eur(per.plafond)} par an. C'est comme si l'État payait ${Math.round(per.tauxEffectif ?? per.tmi)} % de chaque versement${per.exact ? "" : " (estimation à ta tranche)"}.`, pourquoi: pourquoiPER(per, plan, profil) });
    else if (per.raison === "pas-de-flux-bourse") out.push({ niveau: "info", fiche: "per", texte: "PER intéressant pour ta tranche d'imposition, mais ce mois-ci l'épargne va d'abord à la sécurité et à l'apport : on commencera ensuite." });
  }

  for (const l of lignes) if (!l.enveloppe) out.push({ niveau: "alerte", texte: `${plan.classes[l.classe].libelle} : ${eur(l.montant)} sans compte disponible. Ajoute un compte dans le plan.` });
  return out;
}

// ------------------------------------------------------------- tout calculer
export function analyser(plan, profilSaisi, { aujourdhui = new Date() } = {}) {
  const C = capitalDe(profilSaisi);
  const base = { ...normaliserFoyer(plan, profilSaisi), capital: C };
  const achat = achatResidence(plan, base);
  const planchers = planchersDe(plan, base, comptesBloques(plan, base));
  const profil = { ...base, planchers, objectifApport: objectifDepuisProjet(plan, base, achat) };
  const { alloc, etapes } = allocationCible(plan, profil);
  const lignes = repartirEnEnveloppes(plan, alloc, profil.placements, profil);
  const actuel = actuelParClasse(plan, alloc, profil.placements ?? {});
  const reeq = reequilibrage(plan, profil, { aujourdhui });
  const abondement = conseilAbondement(plan, profil, mouvementsDuMois(plan, profil, reeq.mois1));
  const base0 = appliquerAbondement(mouvementsDuMois(plan, profil, reeq.mois1), abondement);
  const per0 = conseilPER(plan, profil, base0);
  // L'abondement voyage avec le conseil PER jusqu'à la projection
  const per = per0 ? { ...per0, abondement } : abondement ? { actif: false, abondement } : null;
  const mouvements = finaliserPourquoi(noterBitcoin(plan, noterETF(plan, appliquerPER(base0, per0, plan)), aujourdhui));
  const cons = consignes(plan, profil, { alloc, lignes, reeq, achat, per: per0, abondement, aujourdhui });
  return { profil, capital: C, alloc, etapes, lignes, actuel, reeq, mouvements, achat, per, abondement, consignes: cons };
}

// Équilibre des contributions aux charges du foyer : ce que chacun paie, comparé à une contribution proportionnelle aux revenus
// (art. 214 C. civ. : « à proportion de leurs facultés »). Concubins : dépenses de chacun (profil, conjoint) ; marié ou pacsé : dépenses du couple
// et part payée par le conjoint (`conjoint.partCharges`, en %, facultative). `manqueAGagner` : épargne que celui qui paie trop n'a pas
// accumulée sur l'horizon (rendement prudent du plan), pertinent seulement si l'épargne reste personnelle (`separatif`).
export function equilibreContributions(profil, plan, { horizonAns = 10 } = {}) {
  // Profil brut ou ramené au foyer par normaliserFoyer (salaires, et dépenses des concubins, additionnés ; vrai foyer dans foyerSuccession en « vue moi »)
  const foyer = profil?.foyerSuccession ?? profil?.foyer;
  if (!foyer?.actif) return null;
  const num = (x) => (Number.isFinite(Number(x)) ? Number(x) : 0);
  const fusionne = profil.couple === true;
  const rB = Math.max(0, num(profil.conjoint?.salaireNetMensuel)), rA = Math.max(0, num(profil.salaireNetMensuel) - (fusionne ? rB : 0));
  if (rA + rB <= 0) return null;
  const concubin = foyer.statut === "concubin";
  let payeA, payeB, D;
  if (concubin) {
    payeB = Math.max(0, num(profil.conjoint?.depensesMensuelles)); payeA = Math.max(0, num(profil.depensesMensuelles) - (fusionne ? payeB : 0)); D = payeA + payeB;
  } else {
    const brut = profil.conjoint?.partCharges;
    if (brut === undefined || brut === null || brut === "" || !Number.isFinite(Number(brut))) return { disponible: false, raison: "partCharges" };
    D = Math.max(0, num(profil.depensesMensuelles));
    payeB = (D * Math.min(100, Math.max(0, Number(brut)))) / 100; payeA = D - payeB;
  }
  const theoriqueB = (D * rB) / (rA + rB), theoriqueA = D - theoriqueB;
  const ecart = payeB - theoriqueB;
  const separatif = concubin || profil.succession?.union === "pacs" || (profil.succession?.regime === "separation");
  const r = Number(plan?.hypotheses?.rendements?.prudent) || 0;
  const rm = Math.pow(1 + r / 100, 1 / 12) - 1, n = Math.max(0, Math.round(Number(horizonAns) || 0)) * 12;
  const manque = Math.abs(ecart) * (rm === 0 ? n : (Math.pow(1 + rm, n) - 1) / rm);
  const R = (x) => Math.round(x);
  return {
    disponible: true, separatif, D: R(D), payeA: R(payeA), payeB: R(payeB), theoriqueA: R(theoriqueA), theoriqueB: R(theoriqueB),
    ecart: R(ecart), surcontributeur: ecart > 0 ? "B" : ecart < 0 ? "A" : null, virementMensuel: R(Math.abs(ecart)),
    horizonAns: n / 12, rendement: r, manqueAGagner: R(manque),
  };
}

export { eur, pct };

// ================================================================ Import de relevés (CSV / Excel) et prix de revient
// Fonctions pures : aucune dépendance au DOM, aucun appel réseau. Le fichier est lu localement par app.js et ne quitte jamais le navigateur.

export const TAILLE_MAX_FICHIER = 2 * 1024 * 1024; // 2 Mo
const TAILLE_MAX_XML = 20 * 1024 * 1024; // garde-fou contre les archives piégées (zip bomb)
const LIGNES_MAX = 5000;
const COLONNES_MAX = 100;

// Comptes suivis en prix de revient (PRU) : ceux dont le gain latent a un sens fiscal (PEA, PEA-PME, CTO, assurance-vie, PER)
export const COMPTES_PRU = ["pea", "peaPme", "cto", "assuranceVie", "assuranceVieUC", "per"];
// Le PEA-PME n'a pas d'enveloppe propre dans le plan (plafond commun de 225 000 € avec le PEA) : son solde est compté dans « pea »
export const ENVELOPPE_DE_COMPTE = { peaPme: "pea" };

// Mots-clés des comptes (texte sans accents, minuscules). L'ordre compte : le premier compte reconnu l'emporte (peaPme avant pea).
export const MOTS_COMPTES = [
  ["livretJeune", ["livret jeune"]], ["livretA", ["livret a", "livreta"]], ["ldds", ["ldds", "developpement durable"]], ["lep", ["lep", "epargne populaire"]],
  ["pel", ["pel", "plan epargne logement", "plan d'epargne logement"]], ["livretBancaire", ["super livret", "livret bancaire", "compte sur livret", "csl", "livret+", "livret plus"]],
  ["epargneSalariale", ["pee", "perco", "pereco", "percol", "epargne salariale", "amundi ee", "natixis", "esalia", "epsor"]],
  ["assuranceVieUC", ["unites de compte", "unite de compte", "uc"]], ["assuranceVie", ["assurance vie", "assurance-vie", "fonds euro", "fonds euros", "fonds en euros"]],
  ["peaPme", ["pea pme", "pea-pme", "pea/pme", "peapme"]],
  ["pea", ["pea"]], ["cto", ["compte titres", "compte-titres", "cto"]], ["per", ["per"]], ["scpi", ["scpi"]], ["orPhysique", ["or physique", "lingot", "lingots", "napoleon", "pieces d'or", "or"]],
  ["coldWallet", ["ledger", "trezor", "cold wallet", "portefeuille materiel"]], ["plateformeCrypto", ["bitcoin", "crypto", "coinbase", "binance", "kraken", "bitstack", "bitpanda", "btc"]],
];

const normaliserTexte = (t) => " " + String(t ?? "").toLowerCase().normalize("NFD").replace(/[̀-ͯ]/g, "").replace(/[’‘]/g, "'") + " ";

// Identifiant du compte (clé de MOTS_COMPTES) d'après un libellé libre, ou null
export function idCompteDepuisLibelle(libelle) {
  const t = normaliserTexte(libelle);
  const trouve = MOTS_COMPTES.find(([, mots]) => mots.some((m) => new RegExp(`(^|[^a-z0-9+])${echapperRegexp(m)}([^a-z0-9]|$)`).test(t)));
  return trouve ? trouve[0] : null;
}

// Nombre à la française ou à l'anglaise : « 12 345,67 € », « 1.234,56 », « 1,234.56 », « (250) » ; null si ce n'est pas un nombre
export function lireNombre(valeur) {
  if (typeof valeur === "number") return Number.isFinite(valeur) ? valeur : null;
  let s = String(valeur ?? "").replace(/[\s  €$£%]/g, "").replace(/[−–—]/g, "-").replace(/^\((.*)\)$/, "-$1");
  if (!/^[-+]?\d[\d.,]*$/.test(s)) return null;
  const virgule = s.lastIndexOf(","), point = s.lastIndexOf(".");
  if (virgule >= 0 && point >= 0) s = virgule > point ? s.replace(/\./g, "").replace(",", ".") : s.replace(/,/g, "");
  else if (virgule >= 0) s = (s.match(/,/g).length > 1 ? s.replace(/,/g, "") : s.replace(",", "."));
  else if (point >= 0 && (s.match(/\./g).length > 1 || /^[-+]?\d{1,3}\.\d{3}$/.test(s))) s = s.replace(/\./g, "");
  const n = Number(s);
  return Number.isFinite(n) ? n : null;
}

// Relevé collé en texte : une ligne par compte, nom puis montant (séparateurs ; , tabulation ou espaces)
export function lireReleveColle(texte) {
  const montants = {}, ignores = [];
  for (const brut of String(texte).split(/\r?\n/)) {
    const ligne = brut.trim(); if (!ligne) continue;
    // Montant : le dernier nombre de la ligne (12 345,67 · 12345.67 · 1.234,56 · 12 345 €)
    const nombres = ligne.match(/-?\d[\d\s  .]*(?:,\d+)?/g);
    if (!nombres) { ignores.push(ligne); continue; }
    const brutN = nombres[nombres.length - 1];
    let n = brutN.replace(/[\s  ]/g, "");
    if (/,\d+$/.test(n)) n = n.replace(/\./g, "").replace(",", ".");
    else if (/^\d{1,3}(\.\d{3})+$/.test(n)) n = n.replace(/\./g, "");
    const v = Number(n);
    const id = idCompteDepuisLibelle(ligne.slice(0, ligne.lastIndexOf(brutN)));
    if (!id || !isFinite(v)) { ignores.push(ligne); continue; }
    const env = ENVELOPPE_DE_COMPTE[id] ?? id;
    montants[env] = Math.round(((montants[env] ?? 0) + Math.max(0, v)) * 100) / 100;
  }
  return { montants, ignores };
}

// ---- CSV
function separateurCsv(texte) {
  const lignes = texte.split(/\r?\n/).filter((l) => l.trim()).slice(0, 10);
  const score = { ";": 0, "\t": 0, ",": 0 };
  for (const l of lignes) {
    let guillemets = false;
    for (const c of l) { if (c === '"') guillemets = !guillemets; else if (!guillemets && c in score) score[c]++; }
  }
  return [";", "\t", ","].reduce((m, c) => (score[c] > score[m] ? c : m), ";");
}

export function lireTableauCsv(texte) {
  const t = String(texte).replace(/^﻿/, "");
  const sep = separateurCsv(t);
  const lignes = [];
  let ligne = [], cellule = "", guillemets = false;
  const finCellule = () => { ligne.push(cellule.trim()); cellule = ""; };
  const finLigne = () => { finCellule(); if (ligne.some((c) => c !== "")) lignes.push(ligne.slice(0, COLONNES_MAX)); ligne = []; };
  for (let i = 0; i < t.length && lignes.length < LIGNES_MAX; i++) {
    const c = t[i];
    if (guillemets) {
      if (c === '"') { if (t[i + 1] === '"') { cellule += '"'; i++; } else guillemets = false; } else cellule += c;
    } else if (c === '"') guillemets = true;
    else if (c === sep) finCellule();
    else if (c === "\n") finLigne();
    else if (c !== "\r") cellule += c;
  }
  if (cellule !== "" || ligne.length) finLigne();
  return lignes;
}

// ---- Dates : JJ/MM/AAAA (ordre français), AAAA-MM-JJ, AAAAMMJJ (OFX), numéro de série Excel → « AAAA-MM-JJ » ou null
export function lireDate(valeur) {
  let a, m, j;
  if (typeof valeur === "number") {
    if (!Number.isFinite(valeur) || valeur < 20000 || valeur > 80000) return null; // série Excel (1954 à 2119)
    const d = new Date(Date.UTC(1899, 11, 30) + Math.floor(valeur) * 86400000);
    [a, m, j] = [d.getUTCFullYear(), d.getUTCMonth() + 1, d.getUTCDate()];
  } else {
    const s = String(valeur ?? "").trim();
    let r;
    if ((r = s.match(/^(\d{4})-(\d{1,2})-(\d{1,2})(?:[T ].*)?$/))) [a, m, j] = [+r[1], +r[2], +r[3]];
    else if ((r = s.match(/^(\d{1,2})[/.-](\d{1,2})[/.-](\d{4}|\d{2})(?:[ T].*)?$/))) [j, m, a] = [+r[1], +r[2], r[3].length === 2 ? 2000 + +r[3] : +r[3]];
    else if ((r = s.match(/^(\d{4})(\d{2})(\d{2})(?:\d{4,6}(?:\.\d+)?)?(?:\[[^\]]*\])?$/))) [a, m, j] = [+r[1], +r[2], +r[3]];
    else return null;
  }
  const d = new Date(Date.UTC(a, m - 1, j));
  if (a < 1950 || a > 2200 || d.getUTCMonth() !== m - 1 || d.getUTCDate() !== j) return null;
  return `${a}-${String(m).padStart(2, "0")}-${String(j).padStart(2, "0")}`;
}
// Première date écrite dans un texte libre (préambule « Export du 15/01/2026 », « Situation au 31/10/2026 »)
function dateDansTexte(texte) {
  const r = String(texte ?? "").match(/(\d{4}-\d{2}-\d{2}|\d{1,2}[/.]\d{1,2}[/.]\d{4})/);
  return r ? lireDate(r[1]) : null;
}

// ---- Détection des colonnes : Libellé, Solde (valorisation), Versements cumulés (capital investi), Date, Devise
const RE_COLONNES = {
  date: /(^date( |$)| date$|^as of( |$))/,
  devise: /^(devise|currency|monnaie|ccy)$/,
  verse: /(verse|versement|investi|invested|cost basis|purchase value|prix de revient|\bpru\b|apport|depose|cumul)/,
  solde: /(solde|valorisation|encours|valeur (actuelle|totale|de marche|liquidative)|^valeur$|montant|total|estimation|capital actuel|patrimoine|balance|market value|current value|^value$|amount)/,
  libelle: /(libelle|compte|support|designation|produit|intitule|\bnom\b|\bname\b|account|description|instrument|holding|contrat|enveloppe|etablissement|titre|ligne)/,
};
const ROLES_COLONNES = ["date", "devise", "verse", "solde", "libelle"];

export function detecterColonnes(lignes) {
  for (let i = 0; i < Math.min(15, lignes.length); i++) {
    const cols = {};
    lignes[i].forEach((cellule, j) => {
      const t = normaliserTexte(cellule).trim();
      if (!t || lireNombre(t) !== null) return;
      const role = ROLES_COLONNES.find((r) => RE_COLONNES[r].test(t)) ?? null;
      if (role && cols[role] === undefined) cols[role] = j;
    });
    if (cols.libelle !== undefined && cols.solde !== undefined) {
      return { ligneEntetes: i, colonnes: { libelle: cols.libelle, solde: cols.solde, verse: cols.verse ?? null }, date: cols.date ?? null, devise: cols.devise ?? null, devine: false };
    }
  }
  // Sans en-tête reconnu : première colonne de texte = libellé, dernier nombre de la première ligne de données = solde
  const premiere = lignes.find((l) => l.some((c) => lireNombre(c) !== null));
  if (!premiere) return null;
  const libelle = premiere.findIndex((c) => c && lireNombre(c) === null);
  let solde = -1; premiere.forEach((c, j) => { if (lireNombre(c) !== null) solde = j; });
  if (libelle < 0 || solde < 0) return null;
  return { ligneEntetes: -1, colonnes: { libelle, solde, verse: null }, date: null, devise: null, devine: true };
}

// ---- Signature d'un format d'export : empreinte de sa ligne d'en-têtes (chiffres retirés), jamais des valeurs du fichier.
// Sert de clé au réglage de colonnes mémorisé sur l'appareil (« import-formats »).
function empreinte(texte) {
  let h = 0x811c9dc5;
  for (const c of texte) { h ^= c.codePointAt(0) ?? 0; h = Math.imul(h, 0x01000193) >>> 0; }
  return h.toString(16).padStart(8, "0");
}
export function signatureFormat(lignes) {
  const det = detecterColonnes(lignes);
  let entete = det && det.ligneEntetes >= 0 ? lignes[det.ligneEntetes] : null;
  if (!entete) { // aucun en-tête reconnu : la ligne qui contient le plus de textes (au moins deux) parmi les 15 premières
    let meilleur = 1;
    for (const l of lignes.slice(0, 15)) {
      const textes = l.filter((c) => String(c).trim() && lireNombre(c) === null && !lireDate(c)).length;
      if (textes > meilleur && !l.some((c) => lireNombre(c) !== null)) { meilleur = textes; entete = l; }
    }
  }
  const nb = lignes.reduce((m, l) => Math.max(m, l.length), 0);
  const base = entete ? entete.map((c) => normaliserTexte(c).replace(/[0-9]/g, "").replace(/\s+/g, " ").trim()).join("|") : `sans-entete#${nb}`;
  return `f${empreinte(base)}`;
}

// ---- Correspondance des colonnes choisie par l'utilisateur (ou mémorisée) :
// { entete: index de la ligne d'en-têtes (-1 : aucune), libelle, solde, verse, date, devise : index de colonne ou null,
//   compteUnique: id de compte si tout le fichier est un seul compte (export de titres), libelles: { cleLibelle: id | "" (ignorer) } }
export const COMPTES_IMPORT = Object.freeze(MOTS_COMPTES.map(([id]) => id));
export const cleLibelle = (libelle) => normaliserTexte(libelle).replace(/\s+/g, " ").trim().slice(0, 80);
const CLES_INTERDITES = new Set(["__proto__", "constructor", "prototype"]);
const LIBELLES_MAX = 200;

/** Correspondance non fiable (stockage, formulaire) → correspondance propre pour ce fichier, ou null si inutilisable. */
export function nettoyerCorrespondance(c, nbColonnes, nbLignes = 15) {
  if (!c || typeof c !== "object" || Array.isArray(c)) return null;
  const col = (v) => (Number.isInteger(v) && v >= 0 && v < nbColonnes ? v : null);
  const entete = Number.isInteger(c.entete) && c.entete >= -1 && c.entete < Math.min(15, nbLignes) ? c.entete : -1;
  const compteUnique = COMPTES_IMPORT.includes(c.compteUnique) ? c.compteUnique : null;
  const sur = { entete, libelle: col(c.libelle), solde: col(c.solde), verse: col(c.verse), date: col(c.date), devise: col(c.devise), compteUnique, libelles: {} };
  if (sur.solde === null || (sur.libelle === null && !compteUnique)) return null;
  const libelles = c.libelles && typeof c.libelles === "object" && !Array.isArray(c.libelles) ? c.libelles : {};
  sur.libelles = Object.fromEntries(Object.entries(libelles)
    .filter(([k, v]) => k && k.length <= 80 && !CLES_INTERDITES.has(k) && (v === "" || COMPTES_IMPORT.includes(v)))
    .slice(0, LIBELLES_MAX));
  return sur;
}

/** Copie de la correspondance avec un libellé rattaché à un compte (id) ou ignoré (""). Sans risque pour « __proto__ ». */
export function avecLibelle(correspondance, cle, id) {
  const libelles = Object.entries(correspondance?.libelles ?? {}).filter(([k]) => k !== cle);
  if (!CLES_INTERDITES.has(cle) && (id === "" || COMPTES_IMPORT.includes(id))) libelles.push([cle, id]);
  return { ...correspondance, libelles: Object.fromEntries(libelles.slice(-LIBELLES_MAX)) };
}

const RE_TOTAL = /^(total|sous total|sous-total|solde total|total general|grand total)( |$)/;
const RE_ISIN = /^[A-Z]{2}[A-Z0-9]{9}[0-9]$/;
const EUROS = new Set(["", "eur", "euro", "euros", "€"]);
const APERCU_LIGNES = 6, APERCU_COLONNES = 12;
const apercuDe = (lignes) => lignes.slice(0, APERCU_LIGNES).map((l) => l.slice(0, APERCU_COLONNES).map((c) => String(c ?? "").slice(0, 40)));

// Lignes de tableau → comptes reconnus { id: { solde, verse|null } }, lignes ignorées, libellés inconnus et date du relevé.
// Sans correspondance, les colonnes sont détectées ; avec, elles sont imposées (réglage de l'utilisateur, vérifié ici).
export function importerReleveTableau(lignes, correspondance = null) {
  const nbColonnes = lignes.reduce((m, l) => Math.max(m, l.length), 0);
  const base = { signature: signatureFormat(lignes), nbColonnes, nbLignes: lignes.length };
  const corr = correspondance ? nettoyerCorrespondance(correspondance, nbColonnes, lignes.length) : null;
  const det = corr ? null : detecterColonnes(lignes);
  if (!corr && !det) return { ok: false, erreur: "Aucune colonne « libellé » et « solde » reconnue dans ce fichier.", ...base, indices: null, entetes: [], apercu: apercuDe(lignes) };
  const ix = corr ?? { entete: det.ligneEntetes, ...det.colonnes, date: det.date, devise: det.devise, compteUnique: null, libelles: {} };
  const entetes = ix.entete >= 0 ? lignes[ix.entete].map((c) => String(c ?? "")) : [];
  const donnees = lignes.slice(ix.entete + 1);
  const comptes = {}, ignores = [], inconnus = [], vus = new Set(), autresDevises = new Set();
  const ignorer = (texte) => { if (ignores.length < 50) ignores.push(texte); };
  let dateReleve = null;
  for (const ligne of donnees) {
    const libelle = ix.libelle === null ? "" : String(ligne[ix.libelle] ?? "").trim();
    const texte = libelle || ligne.join(" ; ");
    const solde = lireNombre(ligne[ix.solde]);
    if (ix.date !== null && solde !== null) { const d = lireDate(ligne[ix.date]); if (d && (!dateReleve || d > dateReleve)) dateReleve = d; }
    if (solde === null) { ignorer(texte); continue; }
    if (ix.devise !== null) {
      const devise = String(ligne[ix.devise] ?? "").trim();
      if (!EUROS.has(normaliserTexte(devise).trim())) { autresDevises.add(devise.toUpperCase().slice(0, 5)); ignorer(texte); continue; }
    }
    const k = cleLibelle(libelle);
    if (RE_TOTAL.test(k)) { ignorer(texte); continue; }
    let id;
    if (ix.compteUnique) id = ix.compteUnique;
    else if (Object.hasOwn(ix.libelles, k)) id = ix.libelles[k] || null;
    else {
      id = idCompteDepuisLibelle(libelle);
      if (!id && k && !vus.has(k) && inconnus.length < 30) { vus.add(k); inconnus.push({ cle: k, libelle: libelle.slice(0, 80) }); }
    }
    if (!id) { ignorer(texte); continue; }
    const verse = ix.verse === null ? null : lireNombre(ligne[ix.verse]);
    const cpt = (comptes[id] ??= { solde: 0, verse: 0, versePartiel: false });
    cpt.solde += Math.max(0, solde);
    if (verse === null) cpt.versePartiel = true; else cpt.verse += Math.max(0, verse);
  }
  if (!dateReleve && ix.entete > 0) dateReleve = lignes.slice(0, ix.entete).map((l) => dateDansTexte(l.join(" "))).find(Boolean) ?? null;
  const arrondi = (x) => Math.round(x * 100) / 100;
  for (const id of Object.keys(comptes)) {
    const cpt = comptes[id];
    comptes[id] = { solde: arrondi(cpt.solde), verse: ix.verse === null || cpt.versePartiel ? null : arrondi(cpt.verse) };
  }
  const nomColonne = (j) => (j === null ? null : (entetes[j] || `colonne ${j + 1}`));
  const titres = donnees.some((l) => l.some((c) => RE_ISIN.test(String(c).trim())));
  return {
    ok: true, comptes, ignores, devine: corr ? false : det.devine, manuel: !!corr,
    colonnes: { libelle: nomColonne(ix.libelle) ?? "—", solde: nomColonne(ix.solde), verse: nomColonne(ix.verse) },
    indices: { ...ix, libelles: { ...ix.libelles } }, entetes, apercu: apercuDe(donnees),
    inconnus, dateReleve, autresDevises: [...autresDevises], titres,
    suggereCompteUnique: titres && !ix.compteUnique && Object.keys(comptes).length === 0,
    ...base,
  };
}

// ---- OFX (1.x SGML et 2.x XML) : un solde par compte, lu sans dépendance. Le numéro de compte n'est jamais repris en entier
// (4 derniers caractères seulement, pour distinguer deux comptes). Sortie au format des lignes de tableau CSV.
const TYPES_OFX = { CHECKING: "Compte courant", SAVINGS: "Épargne", MONEYMRKT: "Épargne", CD: "Compte à terme", CREDITLINE: "Ligne de crédit" };
const COMPTES_OFX_MAX = 50;
export const estOfx = (texte) => /^\s*(?:OFXHEADER\s*:|<\?xml[\s\S]{0,500}?<\?OFX\b|<OFX>)/i.test(String(texte).slice(0, 4000));
const valeurOfx = (bloc, balise) => bloc.match(new RegExp(`<${balise}>\\s*([^<\\r\\n]*)`, "i"))?.[1].trim() ?? null;
const nombreOfx = (v) => { const s = String(v ?? "").replace(/\s/g, "").replace(",", "."); return /^[-+]?\d+(\.\d+)?$/.test(s) ? Number(s) : null; };

export function lireOfx(texte) {
  const t = String(texte);
  const noms = new Map(); // ACCTINFO : nom du compte donné par la banque (« Livret A »)
  for (const [, bloc] of t.matchAll(/<ACCTINFO>([\s\S]*?)(?=<ACCTINFO>|<\/ACCTINFORS>|$)/gi)) {
    const id = valeurOfx(bloc, "ACCTID"), desc = valeurOfx(bloc, "DESC");
    if (id && desc) noms.set(id, desc.slice(0, 60));
  }
  const lignes = [["Compte", "Solde", "Date", "Devise"]];
  for (const [, type, bloc] of t.matchAll(/<(STMTRS|CCSTMTRS|INVSTMTRS)>([\s\S]*?)(?:<\/\1>|(?=<(?:STMTRS|CCSTMTRS|INVSTMTRS)>)|$)/gi)) {
    const genre = type.toUpperCase();
    let solde, date, nature;
    if (genre === "INVSTMTRS") {
      const positions = [...bloc.matchAll(/<MKTVAL>\s*([^<\r\n]*)/gi)].map((m) => nombreOfx(m[1])).filter((x) => x !== null);
      const i = bloc.search(/<INVBAL>/i);
      const especes = i < 0 ? null : nombreOfx(valeurOfx(bloc.slice(i), "AVAILCASH"));
      if (!positions.length && especes === null) continue;
      solde = positions.reduce((s, x) => s + x, 0) + (especes ?? 0);
      date = lireDate(valeurOfx(bloc, "DTASOF"));
      nature = "Compte titres";
    } else {
      const i = bloc.search(/<LEDGERBAL>/i); if (i < 0) continue;
      const bal = bloc.slice(i);
      solde = nombreOfx(valeurOfx(bal, "BALAMT")); if (solde === null) continue;
      date = lireDate(valeurOfx(bal, "DTASOF"));
      nature = genre === "CCSTMTRS" ? "Carte bancaire" : (TYPES_OFX[(valeurOfx(bloc, "ACCTTYPE") ?? "").toUpperCase()] ?? "Compte");
    }
    const acct = (valeurOfx(bloc, "ACCTID") ?? "").replace(/\s/g, "");
    const fin = acct.slice(-4);
    lignes.push([`${noms.get(acct) ?? nature}${fin ? ` ••${fin}` : ""}`, solde.toFixed(2), date ?? "", valeurOfx(bloc, "CURDEF") ?? "EUR"]);
    if (lignes.length > COMPTES_OFX_MAX) break;
  }
  return lignes;
}

// Comptes importés → montants pour les enveloppes du plan + capital versé déclaré (pour le PRU)
export function releveDepuisImport(comptes) {
  const montants = {}, pru = {};
  for (const [id, { solde, verse }] of Object.entries(comptes ?? {})) {
    const env = ENVELOPPE_DE_COMPTE[id] ?? id;
    montants[env] = Math.round(((montants[env] ?? 0) + solde) * 100) / 100;
    if (!COMPTES_PRU.includes(id)) continue;
    const entree = {};
    if (verse !== null && verse !== undefined) entree.verse = verse;
    if (id === "peaPme") entree.solde = solde;
    if (Object.keys(entree).length) pru[id] = entree;
  }
  return { montants, pru };
}

// ---- Excel (.xlsx) : archive zip de XML, lue sans dépendance avec DecompressionStream
async function inflaterBrut(octets, tailleMax) {
  const lecteur = new Blob([octets]).stream().pipeThrough(new DecompressionStream("deflate-raw")).getReader();
  const morceaux = []; let total = 0;
  for (;;) {
    const { done, value } = await lecteur.read();
    if (done) break;
    total += value.length;
    if (total > tailleMax) { await lecteur.cancel(); throw new Error("Classeur Excel trop volumineux une fois décompressé."); }
    morceaux.push(value);
  }
  const out = new Uint8Array(total); let p = 0;
  for (const m of morceaux) { out.set(m, p); p += m.length; }
  return out;
}

function entreesZip(buf) {
  const v = new DataView(buf.buffer, buf.byteOffset, buf.byteLength);
  const invalide = () => new Error("Ce fichier n'est pas un classeur .xlsx valide.");
  let fin = -1;
  for (let i = buf.length - 22; i >= Math.max(0, buf.length - 22 - 65535); i--) if (v.getUint32(i, true) === 0x06054b50) { fin = i; break; }
  if (fin < 0) throw invalide();
  const n = v.getUint16(fin + 10, true);
  let p = v.getUint32(fin + 16, true);
  if (n > 1000 || n === 0xffff || p === 0xffffffff) throw new Error("Classeur Excel non pris en charge (zip64).");
  const entrees = new Map();
  for (let i = 0; i < n; i++) {
    if (p + 46 > buf.length || v.getUint32(p, true) !== 0x02014b50) throw invalide();
    const lNom = v.getUint16(p + 28, true), lExtra = v.getUint16(p + 30, true), lCom = v.getUint16(p + 32, true);
    const nom = new TextDecoder().decode(buf.subarray(p + 46, p + 46 + lNom));
    entrees.set(nom, { chiffre: !!(v.getUint16(p + 8, true) & 1), methode: v.getUint16(p + 10, true), taille: v.getUint32(p + 20, true), tailleOrig: v.getUint32(p + 24, true), local: v.getUint32(p + 42, true) });
    p += 46 + lNom + lExtra + lCom;
  }
  return entrees;
}

async function lireEntreeZip(buf, entrees, nom) {
  const e = entrees.get(nom);
  if (!e) return null;
  if (e.chiffre || (e.methode !== 0 && e.methode !== 8)) throw new Error("Classeur Excel protégé ou non pris en charge.");
  if (e.tailleOrig > TAILLE_MAX_XML) throw new Error("Classeur Excel trop volumineux une fois décompressé.");
  const v = new DataView(buf.buffer, buf.byteOffset, buf.byteLength);
  if (e.local + 30 > buf.length || v.getUint32(e.local, true) !== 0x04034b50) throw new Error("Ce fichier n'est pas un classeur .xlsx valide.");
  const debut = e.local + 30 + v.getUint16(e.local + 26, true) + v.getUint16(e.local + 28, true);
  const donnees = buf.subarray(debut, debut + e.taille);
  const brut = e.methode === 0 ? donnees : await inflaterBrut(donnees, TAILLE_MAX_XML);
  return new TextDecoder().decode(brut);
}

const decoderXml = (s) => s.replace(/&#x([0-9a-f]+);/gi, (_, h) => String.fromCodePoint(parseInt(h, 16))).replace(/&#(\d+);/g, (_, d) => String.fromCodePoint(Number(d)))
  .replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&amp;/g, "&");
const attributXml = (balise, nom) => balise.match(new RegExp(`\\b${nom}="([^"]*)"`))?.[1];
const textesXml = (xml) => [...xml.replace(/<rPh\b[\s\S]*?<\/rPh>/g, "").matchAll(/<t\b[^>]*>([\s\S]*?)<\/t>/g)].map((m) => decoderXml(m[1])).join("");
const indexColonne = (ref) => [...ref.replace(/\d+$/, "")].reduce((n, c) => n * 26 + c.charCodeAt(0) - 64, 0) - 1;

// Première feuille d'un classeur .xlsx → tableau de lignes (texte ou nombres)
export async function lireXlsx(octets) {
  const buf = octets instanceof Uint8Array ? octets : new Uint8Array(octets);
  const entrees = entreesZip(buf);
  const classeur = await lireEntreeZip(buf, entrees, "xl/workbook.xml");
  if (classeur === null) throw new Error("Ce fichier n'est pas un classeur .xlsx valide.");
  let chemin = "xl/worksheets/sheet1.xml";
  const idFeuille = attributXml(classeur.match(/<sheet\b[^>]*>/)?.[0] ?? "", "r:id");
  const rels = await lireEntreeZip(buf, entrees, "xl/_rels/workbook.xml.rels");
  if (idFeuille && rels) {
    for (const [balise] of rels.matchAll(/<Relationship\b[^>]*>/g)) {
      if (attributXml(balise, "Id") === idFeuille) {
        const cible = attributXml(balise, "Target") ?? "";
        chemin = cible.startsWith("/") ? cible.slice(1) : `xl/${cible}`;
      }
    }
  }
  const feuille = await lireEntreeZip(buf, entrees, chemin);
  if (feuille === null) throw new Error("Aucune feuille lisible dans ce classeur.");
  const partages = [];
  const xmlPartages = await lireEntreeZip(buf, entrees, "xl/sharedStrings.xml");
  if (xmlPartages) for (const m of xmlPartages.matchAll(/<si\b[^>]*>([\s\S]*?)<\/si>/g)) partages.push(textesXml(m[1]));
  const lignes = [];
  for (const [, , corpsLigne] of feuille.matchAll(/<row\b([^>]*?)(?:\/>|>([\s\S]*?)<\/row>)/g)) {
    if (!corpsLigne) continue;
    const ligne = [];
    for (const [, attrs, corps = ""] of corpsLigne.matchAll(/<c\b([^>]*?)(?:\/>|>([\s\S]*?)<\/c>)/g)) {
      const ref = attributXml(attrs, "r"), type = attributXml(attrs, "t");
      const j = ref ? indexColonne(ref) : ligne.length;
      if (j < 0 || j >= COLONNES_MAX) continue;
      const v = corps.match(/<v\b[^>]*>([\s\S]*?)<\/v>/)?.[1];
      let valeur = "";
      if (type === "s") valeur = partages[Number(v)] ?? "";
      else if (type === "inlineStr") valeur = textesXml(corps);
      else if (type === "str" || type === "b") valeur = decoderXml(v ?? "");
      else if (type !== "e" && v !== undefined && v !== "") valeur = Number.isFinite(Number(v)) ? Number(v) : decoderXml(v);
      while (ligne.length < j) ligne.push("");
      ligne[j] = typeof valeur === "string" ? valeur.trim() : valeur;
    }
    if (ligne.some((c) => c !== "")) lignes.push(ligne);
    if (lignes.length >= LIGNES_MAX) break;
  }
  return lignes;
}

// Fichier d'export (octets + nom) → lignes de tableau { lignes, format: "csv" | "xlsx" | "ofx" }.
// Lève une Error au message lisible par l'utilisateur. Les lignes restent en mémoire le temps du réglage, jamais stockées.
export async function lireFichierTableau(nom, octets) {
  const buf = octets instanceof Uint8Array ? octets : new Uint8Array(octets);
  if (buf.length > TAILLE_MAX_FICHIER) throw new Error("Fichier trop volumineux : 2 Mo maximum.");
  if (!buf.length) throw new Error("Le fichier est vide.");
  const ext = String(nom).toLowerCase().match(/\.([a-z0-9]+)$/)?.[1] ?? "";
  if (ext === "xls") throw new Error("Ancien format Excel (.xls) non pris en charge : enregistre le fichier en .xlsx ou en .csv.");
  if (ext === "xlsx") {
    if (buf[0] !== 0x50 || buf[1] !== 0x4b) throw new Error("Ce fichier n'est pas un classeur .xlsx valide.");
    return { lignes: await lireXlsx(buf), format: "xlsx" };
  }
  if (!["csv", "tsv", "txt", "ofx", "qfx", ""].includes(ext)) throw new Error("Format non pris en charge : utilise un fichier .csv, .xlsx ou .ofx.");
  let texte;
  try { texte = new TextDecoder("utf-8", { fatal: true }).decode(buf); } catch { texte = new TextDecoder("windows-1252").decode(buf); }
  if (ext === "ofx" || ext === "qfx" || estOfx(texte)) {
    const lignes = lireOfx(texte);
    if (lignes.length < 2) throw new Error("Aucun solde de compte trouvé dans ce fichier OFX.");
    return { lignes, format: "ofx" };
  }
  return { lignes: lireTableauCsv(texte), format: "csv" };
}

// Fichier d'export → comptes reconnus (détection automatique ou correspondance imposée). Lève une Error si rien n'est exploitable.
export async function lireFichierReleve(nom, octets, correspondance = null) {
  const { lignes } = await lireFichierTableau(nom, octets);
  const r = importerReleveTableau(lignes, correspondance);
  if (!r.ok) throw new Error(r.erreur);
  return r;
}

// ---- Prix de revient (PRU) et plus-values latentes
export const ecartMois = (a, b) => { const [y1, m1] = a.split("-").map(Number), [y2, m2] = b.split("-").map(Number); return (y2 - y1) * 12 + (m2 - m1); };

function ajouterMois(aaaamm, n) {
  const [y, m] = aaaamm.split("-").map(Number);
  const t = y * 12 + (m - 1) + n;
  return `${Math.floor(t / 12)}-${String((t % 12) + 1).padStart(2, "0")}`;
}

// Prochain relevé attendu, selon la fréquence du calendrier (même règle que calendrier.js). Fonction pure : moisActuel "AAAA-MM" fourni.
export function etatReleve(releves, frequenceMois, moisActuel) {
  const f = Number.isInteger(frequenceMois) && frequenceMois >= 1 ? frequenceMois : 3;
  const dates = (releves ?? []).map((r) => r?.date).filter(Boolean);
  if (!dates.length) return { dernier: null, prochain: moisActuel, du: true, retardMois: 0 };
  const dernier = dates.reduce((a, b) => (b > a ? b : a));
  const prochain = ajouterMois(dernier, f);
  const ecart = ecartMois(prochain, moisActuel);
  return { dernier, prochain, du: ecart >= 0, retardMois: Math.max(0, ecart) };
}

// Compare les soldes actuels du profil à ceux d'un relevé en cours de saisie, et signale les écarts à vérifier.
export function comparerReleve(avant, apres, { seuilPct = 50, seuilEuros = 1000 } = {}) {
  const A = avant ?? {}, B = apres ?? {};
  const r2 = (x) => Math.round(x * 100) / 100;
  const lignes = [];
  let totalAvant = 0, totalApres = 0;
  for (const id of new Set([...Object.keys(A), ...Object.keys(B)])) {
    const a0 = Number(A[id]), b0 = Number(B[id]);
    const av = Number.isFinite(a0) ? a0 : 0;
    const invalide = !Number.isFinite(b0) || b0 < 0;
    const ap = invalide ? 0 : b0;
    if (!(av > 0.5 || ap > 0.5 || invalide)) continue;
    const ecart = ap - av;
    const ecartPct = av > 0.5 ? Math.round((ecart / av) * 1000) / 10 : null;
    let aVerifier = false, motif = null;
    if (invalide) { aVerifier = true; motif = "montant invalide"; }
    else if (av > seuilEuros && ap <= 0.5) { aVerifier = true; motif = "compte vidé"; }
    else if (av > 0.5 && Math.abs(ecart) >= seuilEuros && Math.abs(ecartPct) >= seuilPct) {
      aVerifier = true; motif = `variation de ${ecart < 0 ? "\u2212" : "+"}${Math.round(Math.abs(ecartPct))} %`;
    }
    totalAvant += av; totalApres += ap;
    lignes.push({ id, avant: r2(av), apres: r2(ap), ecart: r2(ecart), ecartPct, aVerifier, motif });
  }
  lignes.sort((x, y) => Math.abs(y.ecart) - Math.abs(x.ecart));
  return {
    lignes, totalAvant: r2(totalAvant), totalApres: r2(totalApres), ecartTotal: r2(totalApres - totalAvant),
    nbChanges: lignes.filter((l) => Math.abs(l.ecart) > 0.5).length, nbAVerifier: lignes.filter((l) => l.aVerifier).length,
  };
}

function soldeDuCompte(releve, id) {
  const pl = releve.placements ?? {}, peaPme = Number(releve.pru?.peaPme?.solde) || 0;
  if (id === "peaPme") return peaPme;
  if (id === "pea") return Math.max(0, (Number(pl.pea) || 0) - peaPme);
  return Number(pl[id]) || 0;
}

// Capital versé et gain latent par compte.
//  - capital déclaré (colonne « versements cumulés » du fichier) : utilisé tel quel au dernier relevé qui le donne ;
//  - sinon estimé : solde du premier relevé (gain supposé nul à cette date) + versements programmés du plan × mois écoulés.
// versementsMensuels : { idCompte: euros par mois } d'après le plan. Gain avant impôt et prélèvements sociaux.
export function calculerPRU(releves, versementsMensuels = {}) {
  const liste = (releves ?? []).filter((r) => r?.date).slice().sort((a, b) => a.date.localeCompare(b.date));
  if (!liste.length) return { comptes: [], total: null };
  const der = liste.length - 1;
  const comptes = [];
  for (const id of COMPTES_PRU) {
    const solde = soldeDuCompte(liste[der], id);
    if (solde <= 0.5) continue;
    let k = -1;
    for (let i = der; i >= 0; i--) if (liste[i].pru?.[id]?.verse != null && Number.isFinite(Number(liste[i].pru[id].verse))) { k = i; break; }
    const declare = k >= 0;
    if (!declare) k = 0;
    let verse = declare ? Math.max(0, Number(liste[k].pru[id].verse)) : soldeDuCompte(liste[0], id);
    const estime = !declare || k < der;
    if (estime) verse += Math.max(0, Number(versementsMensuels[id]) || 0) * Math.max(0, ecartMois(liste[k].date, liste[der].date));
    const connu = verse > 0.5 && (declare || der > 0);
    const pv = connu ? solde - verse : null;
    comptes.push({ id, solde, verse: connu ? verse : null, pv, pvPct: connu ? (100 * pv) / verse : null, estime, depuis: liste[k].date });
  }
  const connus = comptes.filter((c) => c.pv !== null);
  const total = connus.length ? (() => {
    const solde = connus.reduce((s, c) => s + c.solde, 0), verse = connus.reduce((s, c) => s + c.verse, 0);
    return { solde, verse, pv: solde - verse, pvPct: verse > 0 ? (100 * (solde - verse)) / verse : null, complet: connus.length === comptes.length, estime: connus.some((c) => c.estime) };
  })() : null;
  return { comptes, total };
}
