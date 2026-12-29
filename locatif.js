// @ts-check
// =====================================================================
//  IMMOBILIER LOCATIF — bien déjà loué et projet d'investissement à crédit.
//  Échéancier réel du crédit (les intérêts baissent chaque année, donc au
//  régime réel l'impôt monte), impôt selon le régime, cash-flow, TRI net et
//  comparaison avec le même argent placé sur un PEA.
//  Montants annuels ; loyers et charges relevés de l'inflation.
// =====================================================================

import { tauxSurRevenuEnPlus, PRELEVEMENTS, LOCATIF, PLUS_VALUES_IMMO, IFI } from "./fiscal.js";

/**
 * @typedef {import("./types").Profil} Profil
 * @typedef {import("./types").Plan} Plan
 * @typedef {import("./types").Logement} Logement
 * @typedef {import("./types").ProjetLocatif} ProjetLocatif
 * Loyers du foyer d'une année relevant de la même famille de régime.
 * @typedef {{ loyersFoyer?: number, loyersNonClasse?: number }} LoyersFoyer
 * Une année de location, avant impôt.
 * @typedef {{ regime?: string, loyers: number, charges: number, interets: number, amortissement?: number }} AnneeLocative
 * Déficits en attente : [année d'origine, montant restant].
 * @typedef {[number, number][]} Stock
 * @typedef {{ reportDisponible: number, reportUtilise: number, deficitReportable: number }} ReportFoncier
 * @typedef {{ deficitsMeuble: number, amortissementsDifferes: number, amortissementDeduit: number, deficitUtilise: number, deficitReportable: number }} ReportMeuble
 */

/** Prélèvements sociaux sur les loyers : location vide (revenus fonciers) ou meublée (BIC non professionnels, relevés par la LFSS 2026).
 * @param {string} [regime] */
export const psLoyers = (regime) => (estMeuble(regime) ? PRELEVEMENTS.PS_CAPITAL : PRELEVEMENTS.PS_PATRIMOINE);
// Hypothèses de modélisation (pas des taux réglementaires) : amortissement linéaire du bâti en LMNP au réel,
// terrain non amortissable estimé à 15 % de la valeur, bâti amorti sur 30 ans.
const PART_BATI = 0.85, DUREE_AMORTISSEMENT = 30;
/** @param {number} valeur */
const amortissementAnnuel = (valeur) => (valeur * PART_BATI) / DUREE_AMORTISSEMENT;

/** Mensualité d'un prêt amortissable (assurance comprise, sur le capital emprunté).
 * @param {number} capital @param {number} tauxAnnuel @param {number} ans */
export function mensualitePret(capital, tauxAnnuel, ans, assuranceAnnuelle = 0) {
  if (!(capital > 0) || !(ans > 0)) return 0;
  const i = tauxAnnuel / 100 / 12, n = ans * 12;
  const hors = i === 0 ? capital / n : (capital * i) / (1 - Math.pow(1 + i, -n));
  return hors + (capital * assuranceAnnuelle) / 100 / 12;
}

// Hypothèse de modélisation : durée retenue quand ni la fin du crédit ni une mensualité suffisante ne sont connues (signalée à l'écran)
export const DUREE_CREDIT_SUPPOSEE = 20;
const MOIS_MAX_CREDIT = 600; // au-delà de 50 ans, la mensualité saisie est jugée trop faible

/** Taux du crédit saisi pour le logement (0 compris), sinon le taux du plan.
 * @param {Logement} L @param {number} tauxParDefaut */
const tauxCreditDe = (L, tauxParDefaut) => (L.tauxCredit == null || /** @type {unknown} */ (L.tauxCredit) === "" ? tauxParDefaut : Number(L.tauxCredit) || 0);

/**
 * Années jusqu'à la fin du crédit du logement (au moins 1), comptées d'année civile en année civile comme une fin saisie.
 * source : "saisie" (année ou « AAAA-MM »), "mensualite" (déduite du capital, du taux et de la mensualité),
 * "insuffisante" (la mensualité ne rembourse pas le crédit) ou "inconnue" : dans ces deux cas, DUREE_CREDIT_SUPPOSEE.
 * @param {Logement | null | undefined} logement
 */
export function dureeCredit(logement, tauxParDefaut = 3.5, aujourdhui = new Date()) {
  const L = logement ?? {}, an = aujourdhui.getFullYear();
  const fin = parseInt(String(L.finCredit), 10);
  if (fin > 0) return { annees: Math.max(1, fin - an), source: "saisie" };
  const capital = Math.max(0, Number(L.creditRestant) || 0), m = Number(L.mensualite) || 0;
  if (!(capital > 0)) return { annees: 1, source: "aucun" };
  if (!(m > 0)) return { annees: DUREE_CREDIT_SUPPOSEE, source: "inconnue" };
  const taux = tauxCreditDe(L, tauxParDefaut), i = taux / 100 / 12;
  const mois = i === 0 ? capital / m : m > capital * i ? -Math.log(1 - (capital * i) / m) / Math.log(1 + i) : Infinity;
  if (!(mois <= MOIS_MAX_CREDIT)) return { annees: DUREE_CREDIT_SUPPOSEE, source: "insuffisante" };
  return { annees: Math.max(1, Math.floor((aujourdhui.getMonth() + Math.ceil(mois - 1e-6)) / 12)), source: "mensualite" };
}

/**
 * Capital restant dû sur le crédit du logement après un nombre d'années : mensualité constante jusqu'à la fin donnée par dureeCredit
 * (la date de fin saisie fait foi, pas la mensualité, qui peut comprendre l'assurance).
 * @param {Logement | null | undefined} logement
 * @returns {(annees: number) => number}
 */
export function capitalRestantLogement(logement, tauxParDefaut = 3.5, aujourdhui = new Date()) {
  const L = logement ?? {}, K = Math.max(0, Number(L.creditRestant) || 0);
  const n = 12 * dureeCredit(L, tauxParDefaut, aujourdhui).annees, i = tauxCreditDe(L, tauxParDefaut) / 100 / 12;
  return (annees) => {
    const m = Math.min(n, Math.max(0, 12 * annees));
    if (!(K > 0) || m >= n) return 0;
    if (!(i > 0)) return K * (1 - m / n);
    const f = Math.pow(1 + i, n);
    return (K * (f - Math.pow(1 + i, m))) / (f - 1);
  };
}

/** Patrimoine immobilier net imposable à l'IFI, d'après le profil : ta part du logement (30 % de moins pour la résidence principale) moins son crédit,
 * plus tes SCPI, comptées en entier. @param {Profil} profil */
export function assietteIFI(profil) {
  const L = profil.proprietaire ? profil.logement ?? {} : {}, part = Number(L.part) > 0 ? Math.min(100, Number(L.part)) : 100;
  const valeur = ((Math.max(0, Number(L.valeur) || 0) * part) / 100) * ((L.usage ?? "rp") === "rp" ? 1 - IFI.abattementRP / 100 : 1);
  return Math.max(0, valeur - Math.max(0, Number(L.creditRestant) || 0)) + Math.max(0, Number(profil.placements?.scpi) || 0);
}

/** Échéancier annuel : capital restant au début de chaque année, intérêts payés, mensualités payées.
 * @param {number} capital @param {number} tauxAnnuel @param {number} ans @param {number | null} [mensualite] */
export function echeancier(capital, tauxAnnuel, ans, mensualite = null) {
  const t = tauxAnnuel / 100, m = mensualite != null && mensualite > 0 ? mensualite : mensualitePret(capital, tauxAnnuel, ans);
  /** @type {{ capital: number, interets: number, paye: number }[]} */
  const lignes = [];
  let K = Math.max(0, capital);
  for (let y = 0; y < 60; y++) {
    if (K <= 0.5 || y >= Math.max(1, Math.ceil(ans))) { lignes.push({ capital: 0, interets: 0, paye: 0 }); continue; }
    // Douze mensualités dans l'année
    let interets = 0, paye = 0;
    for (let k = 0; k < 12 && K > 0.5; k++) { const ik = (K * t) / 12, p = Math.min(m, K + ik); interets += ik; paye += p; K = K + ik - p; }
    lignes.push({ capital: K + paye - interets, interets, paye });
    if (y === Math.ceil(ans) - 1) K = 0;
  }
  return { mensualite: m, an: (/** @type {number} */ y) => lignes[Math.max(0, Math.min(lignes.length - 1, y))], restant: (/** @type {number} */ y) => (y + 1 < lignes.length ? lignes[y + 1].capital : 0) };
}

// Location nue (revenus fonciers) ou meublée (BIC) : seuls les loyers nus comptent pour le seuil du micro-foncier,
// seuls les loyers meublés pour celui du micro-BIC
/** @param {string} [regime] */
const estNu = (regime) => regime === "micro" || regime === "reel";
/** @param {string} [regime] */
const estMeuble = (regime) => regime === "lmnp-micro" || regime === "lmnp-reel";
export const TYPES_MEUBLE = Object.freeze(["longueDuree", "tourismeClasse", "tourismeNonClasse"]);
/** @param {string} [t] @returns {"longueDuree" | "tourismeClasse" | "tourismeNonClasse"} */
const typeMeubleDe = (t) => (t === "tourismeClasse" || t === "tourismeNonClasse" ? t : "longueDuree");

// Régime effectivement applicable : un régime micro au-delà de son plafond bascule au réel.
// Micro-foncier : loyers bruts annuels de tous les biens nus du foyer de l'année ≤ seuil, sinon régime réel d'office (art. 32 CGI).
// Micro-BIC (art. 50-0, 1) : recettes meublées du foyer ≤ plafond général, et meublés de tourisme non classés ≤ leur plafond
// propre ; le régime de l'année N dépend des recettes de N−1 et N−2 : le réel n'est imposé qu'après deux années civiles
// consécutives de dépassement (FAQ LMNP impots.gouv, 03/2026).
// loyersFoyer : loyers du foyer relevant du même régime ; loyersNonClasse : part des meublés de tourisme non classés ;
// anterieurs : [{ loyersFoyer, loyersNonClasse } de N−1, de N−2] (absent : loyers stables, années passées égales à l'année courante).
/** @param {LoyersFoyer[] | null} [anterieurs] @returns {{ regime: string, bascule: boolean, seuil: number | null }} */
export function regimeApplicable(regime = "micro", loyersFoyer = 0, typeMeuble = "longueDuree", loyersNonClasse = typeMeubleDe(typeMeuble) === "tourismeNonClasse" ? loyersFoyer : 0, anterieurs = null) {
  if (regime === "micro") {
    const seuil = LOCATIF.microFoncier.seuil;
    return loyersFoyer > seuil ? { regime: "reel", bascule: true, seuil } : { regime, bascule: false, seuil };
  }
  if (regime === "lmnp-micro") {
    const B = LOCATIF.microBic, type = typeMeubleDe(typeMeuble), general = B.longueDuree.plafond, nonClasse = B.tourismeNonClasse.plafond;
    const seuil = type === "tourismeNonClasse" ? nonClasse : B[type].plafond;
    const annees = (anterieurs ?? [{ loyersFoyer, loyersNonClasse }, { loyersFoyer, loyersNonClasse }]).map((a) => ({
      loyersFoyer: Number(a?.loyersFoyer) || 0,
      loyersNonClasse: a?.loyersNonClasse ?? (type === "tourismeNonClasse" ? Number(a?.loyersFoyer) || 0 : 0),
    }));
    const depasse = (/** @type {Required<LoyersFoyer>} */ a) => a.loyersFoyer > general || a.loyersNonClasse > nonClasse;
    return annees.length >= 2 && annees.slice(0, 2).every(depasse)
      ? { regime: "lmnp-reel", bascule: true, seuil: annees[0].loyersNonClasse > nonClasse ? nonClasse : general }
      : { regime, bascule: false, seuil };
  }
  return { regime, bascule: false, seuil: null };
}

// Résultat foncier d'une année au réel et sort du déficit (art. 156 I 3° CGI, LOCATIF.deficitFoncier).
// Les loyers absorbent d'abord les intérêts : seule la part du déficit venant des autres charges va sur le revenu global,
// dans la limite du plafond ; la part des intérêts et l'excédent sont reportables. reportDisponible : déficits antérieurs encore valables.
/** @param {AnneeLocative & { reportDisponible?: number }} annee */
export function deficitFoncier({ loyers, charges, interets, reportDisponible = 0 }) {
  const resultat = loyers - charges - interets, report = Math.max(0, reportDisponible);
  if (resultat >= 0) {
    const reportUtilise = Math.min(resultat, report);
    return { resultat, imposable: resultat - reportUtilise, reportUtilise, deficitGlobal: 0, deficitReportable: 0 };
  }
  const partInterets = Math.max(0, interets - loyers), partCharges = -resultat - partInterets;
  const deficitGlobal = Math.min(partCharges, LOCATIF.deficitFoncier.plafondGlobal);
  return { resultat, imposable: 0, reportUtilise: 0, deficitGlobal, deficitReportable: partInterets + partCharges - deficitGlobal };
}

// Suite pluriannuelle des déficits fonciers reportés, imputés du plus ancien au plus récent pendant dureeReport années.
// anneeK(k) → { regime, loyers, charges, interets } (régime applicable de l'année k ; seul le réel crée ou consomme un report).
// Renvoie un accès paresseux k → { reportDisponible, reportUtilise, deficitReportable }, mémorisé.
/** @param {(k: number) => AnneeLocative} anneeK @returns {(k: number) => ReportFoncier} */
export function suiteDeficitsFonciers(anneeK) {
  const D = LOCATIF.deficitFoncier.dureeReport, suite = /** @type {ReportFoncier[]} */ ([]), stock = /** @type {Stock} */ ([]); // stock : [année d'origine, montant restant]
  return (k) => {
    while (suite.length <= k) {
      const j = suite.length;
      while (stock.length && j - stock[0][0] > D) stock.shift(); // déficit de l'année i : imputable jusqu'à l'année i + D
      const reportDisponible = stock.reduce((t, [, m]) => t + m, 0);
      const a = anneeK(j);
      const r = a.regime === "reel" ? deficitFoncier({ ...a, reportDisponible }) : { reportUtilise: 0, deficitReportable: 0 };
      for (let reste = r.reportUtilise; reste > 0 && stock.length; ) { const pris = Math.min(reste, stock[0][1]); stock[0][1] -= pris; reste -= pris; if (stock[0][1] <= 1e-9) stock.shift(); }
      if (r.deficitReportable > 0) stock.push([j, r.deficitReportable]);
      suite.push({ reportDisponible, reportUtilise: r.reportUtilise, deficitReportable: r.deficitReportable });
    }
    return suite[k];
  };
}

// Résultat d'une année de location meublée au réel (LMNP, BIC non professionnel), stocks reportés compris.
// L'amortissement ne peut ni créer ni augmenter un déficit (art. 39 C II CGI) : sa part non déduite est différée sans limite
// de durée. Le déficit (loyers − charges − intérêts < 0) ne s'impute que sur les revenus de location meublée des
// LOCATIF.deficitMeuble.dureeReport années suivantes (art. 156 I 1° ter), jamais sur le revenu global.
// Hypothèse d'ordre, non confirmée par le BOFiP : l'amortissement (de l'année puis différé) est déduit avant les déficits antérieurs.
/** @param {AnneeLocative & { deficitsAnterieurs?: number, amortissementsDifferes?: number }} annee */
export function resultatMeuble({ loyers, charges, interets, amortissement = 0, deficitsAnterieurs = 0, amortissementsDifferes = 0 }) {
  const resultat = loyers - charges - interets, stockAmort = Math.max(0, amortissement) + Math.max(0, amortissementsDifferes);
  if (resultat < 0) return { resultat, imposable: 0, amortissementDeduit: 0, deficitUtilise: 0, deficitReportable: -resultat, amortissementsDifferes: stockAmort };
  const amortissementDeduit = Math.min(resultat, stockAmort), reste = resultat - amortissementDeduit;
  const deficitUtilise = Math.min(reste, Math.max(0, deficitsAnterieurs));
  return { resultat, imposable: reste - deficitUtilise, amortissementDeduit, deficitUtilise, deficitReportable: 0, amortissementsDifferes: stockAmort - amortissementDeduit };
}

// Suite pluriannuelle d'une location meublée : déficits (imputés du plus ancien au plus récent, dureeReport années) et
// amortissements différés (sans limite). anneeK(k) → { regime, loyers, charges, interets, amortissement } ; seul le réel LMNP
// crée ou consomme ces stocks. Renvoie un accès paresseux k → { deficitsMeuble, amortissementsDifferes } en début d'année k,
// et ce que l'année en fait (amortissementDeduit, deficitUtilise, deficitReportable).
/** @param {(k: number) => AnneeLocative} anneeK @returns {(k: number) => ReportMeuble} */
export function suiteResultatsMeubles(anneeK) {
  const D = LOCATIF.deficitMeuble.dureeReport, suite = /** @type {ReportMeuble[]} */ ([]), stock = /** @type {Stock} */ ([]);
  let differes = 0;
  return (k) => {
    while (suite.length <= k) {
      const j = suite.length;
      while (stock.length && j - stock[0][0] > D) stock.shift();
      const deficitsMeuble = stock.reduce((t, [, m]) => t + m, 0), debut = differes;
      const a = anneeK(j);
      const r = a.regime === "lmnp-reel" ? resultatMeuble({ ...a, deficitsAnterieurs: deficitsMeuble, amortissementsDifferes: differes }) : { amortissementDeduit: 0, deficitUtilise: 0, deficitReportable: 0, amortissementsDifferes: differes };
      for (let reste = r.deficitUtilise; reste > 0 && stock.length; ) { const pris = Math.min(reste, stock[0][1]); stock[0][1] -= pris; reste -= pris; if (stock[0][1] <= 1e-9) stock.shift(); }
      if (r.deficitReportable > 0) stock.push([j, r.deficitReportable]);
      differes = r.amortissementsDifferes;
      suite.push({ deficitsMeuble, amortissementsDifferes: debut, amortissementDeduit: r.amortissementDeduit, deficitUtilise: r.deficitUtilise, deficitReportable: r.deficitReportable });
    }
    return suite[k];
  };
}

// Impôt annuel sur les loyers selon le régime (tranche + prélèvements sociaux).
// loyersFoyer : loyers bruts de tous les biens du foyer relevant du même régime micro (par défaut, ceux de ce bien) ;
// typeMeuble, loyersNonClasse et anterieurs : micro-BIC seulement (voir regimeApplicable).
// Au réel foncier, reportDisponible : déficits antérieurs reportables ; un déficit de l'année réduit l'impôt sur les autres
// revenus au taux marginal (economieDeficit, sans prélèvements sociaux) : l'impôt renvoyé peut alors être négatif.
// Simplification : déficit et plafond calculés bien par bien (la loi les apprécie sur l'ensemble des revenus fonciers du foyer).
// Au réel LMNP, deficitsMeuble et amortissementsDifferes : stocks reportés des années précédentes (voir resultatMeuble).
/** @param {AnneeLocative & LoyersFoyer & { typeMeuble?: string, anterieurs?: LoyersFoyer[] | null, tmi?: number | string | null, ps?: number, dPS?: number, reportDisponible?: number, deficitsMeuble?: number, amortissementsDifferes?: number }} annee */
export function impotLocatif({ regime: choisi = "micro", loyers, loyersFoyer = loyers, typeMeuble = "longueDuree", loyersNonClasse, anterieurs = null, charges, interets, tmi, amortissement = 0, ps, dPS = 0, reportDisponible = 0, deficitsMeuble = 0, amortissementsDifferes = 0 }) {
  const { regime, bascule, seuil } = regimeApplicable(choisi, loyersFoyer, typeMeuble, loyersNonClasse, anterieurs);
  const taux = ((Number(tmi) || 0) + (ps ?? psLoyers(regime) + dPS)) / 100; // dPS : variation simulée (évolution fiscale)
  const B = LOCATIF.microBic;
  const DF = regime === "reel" ? deficitFoncier({ loyers, charges, interets, reportDisponible }) : { imposable: 0, reportUtilise: 0, deficitGlobal: 0, deficitReportable: 0 };
  const RM = regime === "lmnp-reel" ? resultatMeuble({ loyers, charges, interets, amortissement, deficitsAnterieurs: deficitsMeuble, amortissementsDifferes }) : { imposable: 0, amortissementDeduit: 0, deficitUtilise: 0, deficitReportable: 0 };
  const imposable = regime === "micro" ? loyers * (1 - LOCATIF.microFoncier.abattement / 100)
    : regime === "reel" ? DF.imposable
    : regime === "lmnp-micro" ? Math.max(0, loyers - Math.max(B.abattementMinimum, (loyers * B[typeMeubleDe(typeMeuble)].abattement) / 100))
    : RM.imposable; // LMNP au réel : l'amortissement efface en général l'impôt
  const economieDeficit = (DF.deficitGlobal * (Number(tmi) || 0)) / 100;
  return { imposable, impot: imposable * taux - economieDeficit, regime, bascule, seuil, reportDisponible: regime === "reel" ? Math.max(0, reportDisponible) : 0, reportUtilise: DF.reportUtilise, deficitGlobal: DF.deficitGlobal, deficitReportable: DF.deficitReportable, economieDeficit,
    amortissementDeduit: RM.amortissementDeduit, deficitMeubleUtilise: RM.deficitUtilise, deficitMeubleReportable: RM.deficitReportable };
}

// Taux d'impôt sur les loyers (calculé une fois par profil, sur la 1re année)
/** @type {WeakMap<Profil, Record<string, ReturnType<typeof tauxSurRevenuEnPlus>>>} */
const cacheTaux = new WeakMap();
/** @param {Profil} profil @param {string} cle @param {number} imposable */
function tauxLoyers(profil, cle, imposable) {
  let m = cacheTaux.get(profil);
  if (!m) { m = {}; cacheTaux.set(profil, m); }
  return (m[cle] ??= tauxSurRevenuEnPlus(profil, imposable));
}

// Règles du plan (modifiables dans une simulation d'évolution fiscale) : variation des prélèvements sociaux, amortissement en meublé
/** @param {Plan} plan */
const regleLoc = (plan) => ({ dPS: plan.fiscalite?.locatif?.dPS ?? 0, amortir: plan.fiscalite?.locatif?.amortissementLMNP !== false });

// Années entre aujourd'hui et l'achat du projet locatif (0 : achat cette année)
/** @param {Profil} profil @param {ProjetLocatif} P */
function anneesAvantProjet(profil, P) {
  const agePers = profil.agePrincipal ?? profil.age ?? 30;
  const age = Math.max(Math.ceil(agePers), Math.round(Number(P.age) || agePers));
  return { age, annees: age - Math.ceil(agePers) };
}
/** @param {Plan} plan */
const inflationDe = (plan) => (plan.hypotheses?.inflation ?? 0) / 100;

// Loyers bruts annuels de l'année y (0 = cette année) de chaque bien, sans calcul d'impôt : ils servent au seuil du micro-foncier
/** @param {Plan} plan @param {Profil} profil @param {number} y */
function loyersBien(plan, profil, y) {
  const L = profil.proprietaire ? profil.logement ?? {} : {};
  if ((L.usage ?? "rp") !== "loue") return 0;
  const part = (Number(L.part) > 0 ? Math.min(100, Number(L.part)) : 100) / 100;
  return Math.max(0, Number(L.loyerPercu) || 0) * 12 * part * Math.pow(1 + inflationDe(plan), y);
}
/** @param {Plan} plan @param {Profil} profil @param {number} y */
function loyersProjet(plan, profil, y) {
  const P = profil.projetLocatif;
  if (!P?.actif || !(Number(P.prix) > 0)) return 0;
  if (y < anneesAvantProjet(profil, P).annees) return 0;
  const vacance = Math.min(50, Math.max(0, Number(P.vacance ?? 1)));
  return Math.max(0, Number(P.loyer) || 0) * (12 - vacance) * Math.pow(1 + inflationDe(plan), y);
}
// Loyers du foyer l'année y relevant de la même famille de régime que `regime` (vide ou meublé) :
// le bien loué et le projet ; pour un meublé, aussi la part des meublés de tourisme non classés
// Loyers du foyer de l'année y et des deux années précédentes (tolérance du micro-BIC)
/** @param {Plan} plan @param {Profil} profil @param {number} y @param {string} regime @param {string} [typeMeuble] */
function foyerAvecHistorique(plan, profil, y, regime, typeMeuble) {
  return { ...loyersFoyerDe(plan, profil, y, regime), typeMeuble, anterieurs: [loyersFoyerDe(plan, profil, y - 1, regime), loyersFoyerDe(plan, profil, y - 2, regime)] };
}
/** @param {Plan} plan @param {Profil} profil @param {number} y @param {string} regime */
function loyersFoyerDe(plan, profil, y, regime) {
  const L = profil.proprietaire ? profil.logement ?? {} : {}, P = profil.projetLocatif ?? {};
  const meme = estNu(regime) ? estNu : estMeuble;
  // Avant aujourd'hui (y < 0, pour la tolérance du micro-BIC), le bien loué est supposé loué aux loyers actuels
  /** @type {[string, string | undefined, number][]} */
  const biens = [[L.regime || "micro", L.typeMeuble, loyersBien(plan, profil, Math.max(0, y))], [P.regime || "micro", P.typeMeuble, loyersProjet(plan, profil, y)]];
  let total = 0, nonClasse = 0;
  for (const [r, t, l] of biens) if (meme(r)) { total += l; if (estMeuble(r) && typeMeubleDe(t) === "tourismeNonClasse") nonClasse += l; }
  return { loyersFoyer: total, loyersNonClasse: nonClasse };
}

// Régime qui s'applique cette année au bien loué du profil (le régime choisi, ou le réel si un plafond du micro est dépassé) ;
// aucun plan n'est nécessaire pour l'année en cours (pas d'inflation). Utilisé par credits.js pour la déductibilité des intérêts.
/** @param {Profil | null | undefined} profil */
export function regimeLocatifActuel(profil) {
  const L = profil?.logement ?? {}, choisi = L.regime || "micro";
  if (!profil || (L.usage ?? "rp") !== "loue") return choisi;
  const F = foyerAvecHistorique({}, profil, 0, choisi, L.typeMeuble);
  return regimeApplicable(choisi, F.loyersFoyer, F.typeMeuble, F.loyersNonClasse, F.anterieurs).regime;
}

// Suites de reports de déficit foncier, une par (profil, plan, bien) : la projection appelle fluxLocatif année par année
/** @type {WeakMap<Profil, WeakMap<Plan, Record<string, (k: number) => any>>>} */
const cacheReports = new WeakMap();
/** @template R @param {Profil} profil @param {Plan} plan @param {string} cle @param {(k: number) => AnneeLocative} anneeK
 * @param {(anneeK: (k: number) => AnneeLocative) => (k: number) => R} fabrique @returns {(k: number) => R} */
function reportsDe(profil, plan, cle, anneeK, fabrique) {
  let parPlan = cacheReports.get(profil);
  if (!parPlan) { parPlan = new WeakMap(); cacheReports.set(profil, parPlan); }
  let m = parPlan.get(plan);
  if (!m) { m = {}; parPlan.set(plan, m); }
  return (m[cle] ??= fabrique(anneeK));
}

// Bien déjà loué (logement du profil), pour l'année y (0 = cette année)
/** @param {Plan} plan @param {Profil} profil */
export function fluxLocatif(plan, profil, y = 0) {
  const L = profil.proprietaire ? profil.logement ?? {} : {};
  if ((L.usage ?? "rp") !== "loue") return null;
  const infl = Math.pow(1 + (plan.hypotheses?.inflation ?? 0) / 100, y);
  const part = (Number(L.part) > 0 ? Math.min(100, Number(L.part)) : 100) / 100;
  const loyers = loyersBien(plan, profil, y);
  const charges = Math.max(0, Number(L.chargesAn) || 0) * part * infl;
  const credit = Math.max(0, Number(L.creditRestant) || 0);
  const tauxPlan = plan.achatRP?.tauxCredit ?? 3.5, ans = dureeCredit(L, tauxPlan).annees;
  const ech = echeancier(credit, tauxCreditDe(L, tauxPlan), ans, Number(L.mensualite) > 0 ? Number(L.mensualite) : null);
  const interetsAn = (/** @type {number} */ j) => (credit > 0 ? ech.an(j).interets : 0);
  const { interets, paye } = credit > 0 ? ech.an(y) : { interets: 0, paye: 0 };
  const choisi = L.regime || "micro", RL = regleLoc(plan);
  const foyerAn = (/** @type {number} */ j) => foyerAvecHistorique(plan, profil, j, choisi, L.typeMeuble);
  const foyer = foyerAn(y);
  // Déficits fonciers reportés des années précédentes (régime réel)
  const reports = reportsDe(profil, plan, "existant", (j) => {
    const F = foyerAn(j), inf = Math.pow(1 + inflationDe(plan), j);
    return { regime: regimeApplicable(choisi, F.loyersFoyer, F.typeMeuble, F.loyersNonClasse, F.anterieurs).regime, loyers: loyersBien(plan, profil, j), charges: Math.max(0, Number(L.chargesAn) || 0) * part * inf, interets: interetsAn(j) };
  }, suiteDeficitsFonciers);
  const { reportDisponible } = reports(y);
  // Amortissement : LMNP au réel, choisi ou imposé par le dépassement du plafond du micro-BIC
  const amortAn = (/** @type {number} */ j) => { const F = foyerAn(j); return regimeApplicable(choisi, F.loyersFoyer, F.typeMeuble, F.loyersNonClasse, F.anterieurs).regime === "lmnp-reel" && RL.amortir ? amortissementAnnuel((Number(L.valeur) || 0) * part) : 0; };
  const amort = amortAn(y);
  // Location meublée : déficits et amortissements différés des années précédentes
  const meubles = reportsDe(profil, plan, `existant-meuble-${RL.amortir}`, (j) => {
    const F = foyerAn(j), inf = Math.pow(1 + inflationDe(plan), j);
    return { regime: regimeApplicable(choisi, F.loyersFoyer, F.typeMeuble, F.loyersNonClasse, F.anterieurs).regime, loyers: loyersBien(plan, profil, j), charges: Math.max(0, Number(L.chargesAn) || 0) * part * inf, interets: interetsAn(j), amortissement: amortAn(j) };
  }, suiteResultatsMeubles);
  const { deficitsMeuble, amortissementsDifferes } = meubles(y);
  const stocks = { reportDisponible, deficitsMeuble, amortissementsDifferes };
  const T = tauxLoyers(profil, `existant-${RL.amortir}`, y === 0 ? impotLocatif({ regime: choisi, loyers, ...foyer, charges, interets, tmi: 0, amortissement: amort, ...stocks }).imposable : fluxLocatif(plan, profil, 0)?.imposable ?? 0);
  const { imposable, impot, regime, bascule, seuil, reportUtilise, deficitGlobal, deficitReportable, economieDeficit, amortissementDeduit, deficitMeubleReportable } = impotLocatif({ regime: choisi, loyers, ...foyer, charges, interets, tmi: T.taux, amortissement: amort, dPS: RL.dPS, ...stocks });
  const loyersFoyer = foyer.loyersFoyer, meuble = regime === "lmnp-reel";
  return { T, loyers, loyersFoyer, reportDisponible: regime === "reel" ? reportDisponible : 0, reportUtilise, deficitGlobal, deficitReportable, economieDeficit,
    amortissement: amort, amortissementDeduit, deficitsMeuble: meuble ? deficitsMeuble : 0, amortissementsDifferes: meuble ? amortissementsDifferes : 0, deficitMeubleReportable, charges, interets, mensualiteAn: paye, imposable, impot, regime, regimeChoisi: choisi, net: loyers - charges - impot, cashflow: loyers - charges - impot - paye, finCredit: credit > 0 ? ans : null, microDepasse: bascule, seuilMicro: seuil };
}

// Projet d'investissement locatif à crédit (profil.projetLocatif)
/** @param {Plan} plan @param {Profil} profil */
export function projetLocatifDe(plan, profil) {
  const P = profil.projetLocatif;
  if (!P?.actif || !(Number(P.prix) > 0)) return null;
  const A = plan.achatRP ?? {}, H = plan.hypotheses ?? {};
  const { age, annees } = anneesAvantProjet(profil, P);
  const prix = Number(P.prix), type = P.type === "neuf" ? "neuf" : "ancien";
  const frais = (prix * (A.fraisNotairePourcent?.[type] ?? 8)) / 100;
  const cout = prix + frais + Math.max(0, Number(P.travaux) || 0);
  const apport = Math.min(cout, Math.max(0, Number(P.apport) || 0));
  const pret = cout - apport;
  const duree = Math.max(1, Math.min(30, Number(P.duree) || 20));
  const taux = A.tauxCredit ?? 3.5;
  const ech = echeancier(pret, taux, duree);
  const assuranceAn = (pret * (A.tauxAssuranceEmprunteur ?? 0)) / 100;
  const regime = P.regime || "micro", RL = regleLoc(plan);
  // Loyers du foyer pris en compte pour le plafond du régime micro l'année k après l'achat, et régime applicable
  const foyerK = (/** @type {number} */ k) => foyerAvecHistorique(plan, profil, annees + k, regime, P.typeMeuble);
  const regimeK = (/** @type {number} */ k) => { const F = foyerK(k); return regimeApplicable(regime, F.loyersFoyer, F.typeMeuble, F.loyersNonClasse, F.anterieurs); };
  const amortK = (/** @type {number} */ k) => (regimeK(k).regime === "lmnp-reel" && RL.amortir && k < DUREE_AMORTISSEMENT ? amortissementAnnuel(prix) : 0);
  // Loyers et charges bruts de l'année k après l'achat, et déficits fonciers reportés (indépendants du taux d'impôt)
  const loyersK = (/** @type {number} */ k) => Math.max(0, Number(P.loyer) || 0) * (12 - vacance) * Math.pow(1 + infl, annees + k);
  const chargesK = (/** @type {number} */ k) => Math.max(0, Number(P.charges) || 0) * Math.pow(1 + infl, annees + k);
  const reports = suiteDeficitsFonciers((k) => ({ regime: regimeK(k).regime, loyers: loyersK(k), charges: chargesK(k), interets: ech.an(k).interets }));
  const meubles = suiteResultatsMeubles((k) => ({ regime: regimeK(k).regime, loyers: loyersK(k), charges: chargesK(k), interets: ech.an(k).interets, amortissement: amortK(k) }));
  const stocksK = (/** @type {number} */ k) => { const { deficitsMeuble, amortissementsDifferes } = meubles(k); return { reportDisponible: reports(k).reportDisponible, deficitsMeuble, amortissementsDifferes }; };
  const vacance = Math.min(50, Math.max(0, Number(P.vacance ?? 1)));
  const infl = (H.inflation ?? 0) / 100, valo = (H.valorisationImmobiliere ?? 0) / 100;
  // Flux de l'année k après l'achat (k = 0 : 1re année), en euros de l'époque
  const flux = (/** @type {number} */ k) => {
    const f = Math.pow(1 + infl, annees + k);
    const loyers = Math.max(0, Number(P.loyer) || 0) * (12 - vacance) * f;
    const charges = Math.max(0, Number(P.charges) || 0) * f;
    const { interets, paye: payeCredit } = ech.an(k);
    const paye = payeCredit + (k < duree ? assuranceAn : 0);
    const amort = amortK(k);
    const T = tauxImpot();
    const S = stocksK(k);
    const { impot, imposable, regime: applique, bascule, reportUtilise, deficitGlobal, deficitReportable, economieDeficit, amortissementDeduit, deficitMeubleReportable } = impotLocatif({ regime, loyers, ...foyerK(k), charges, interets, tmi: T.taux, amortissement: amort, dPS: RL.dPS, ...S });
    const meuble = applique === "lmnp-reel";
    return { loyers, charges, interets, paye, impot, imposable, regime: applique, bascule, amortissement: amort, amortissementDeduit, deficitsMeuble: meuble ? S.deficitsMeuble : 0, amortissementsDifferes: meuble ? S.amortissementsDifferes : 0, deficitMeubleReportable,
      reportDisponible: applique === "reel" ? S.reportDisponible : 0, reportUtilise, deficitGlobal, deficitReportable, economieDeficit, cashflow: loyers - charges - impot - paye };
  };
  // Taux mesuré sur la 1re année pleine (ou la 1re année où un revenu devient imposable, en LMNP au réel)
  const imposableK = (/** @type {number} */ k) => {
    const f = Math.pow(1 + infl, annees + k), { interets } = ech.an(k);
    const loyers = Math.max(0, Number(P.loyer) || 0) * (12 - vacance) * f;
    return impotLocatif({ regime, loyers, ...foyerK(k), charges: Math.max(0, Number(P.charges) || 0) * f, interets, tmi: 0, amortissement: amortK(k), ...stocksK(k) }).imposable;
  };
  // 1re année (après l'achat) où le régime micro choisi n'est plus possible, sur l'horizon d'un crédit ; null s'il le reste
  let anneeBasculeReel = null;
  for (let k = 0; k < 30 && anneeBasculeReel == null; k++) if (regimeK(k).bascule) anneeBasculeReel = k;
  let kT = 0;
  while (kT < 30 && imposableK(kT) <= 0) kT++;
  const tauxImpot = () => tauxLoyers(profil, `projet-${prix}-${regime}-${P.loyer}-${P.charges}-${annees}-${duree}-${apport}-${RL.amortir}`, kT < 30 ? imposableK(kT) / Math.pow(1 + infl, annees + kT) : 0);
  const valeur = (/** @type {number} */ k) => prix * Math.pow(1 + valo, annees + k); // k années après l'achat
  return { age, annees, prix, frais, cout, apport, pret, duree, taux, mensualite: ech.mensualite + assuranceAn / 12, regime, ech, flux, valeur, vacance, impot: tauxImpot(), anneeImposable: kT < 30 ? kT : null, anneeBasculeReel, seuilMicro: regimeK(anneeBasculeReel ?? 0).seuil,
    // Vendeurs pour la surtaxe des plus-values : un couple marié ou pacsé détient le bien à moitié chacun (hypothèse)
    cedants: profil.couple && profil.marie ? 2 : 1 };
}

// Taxe sur une plus-value imposable élevée, pour un cédant (art. 1609 nonies G CGI, barème PLUS_VALUES_IMMO.surtaxe)
/** @param {number} base base imposable à l'impôt sur le revenu */
export function surtaxePlusValue(base) {
  const { seuil, lissage, tranches } = PLUS_VALUES_IMMO.surtaxe;
  if (!(base > seuil)) return 0;
  const [borne, taux, decote] = tranches.findLast(([de]) => base > de) ?? tranches[0];
  const plein = (base * taux) / 100;
  return base <= borne + lissage ? plein - ((borne + lissage - base) * decote) / 100 : plein;
}

// Plus-value immobilière à la revente après n années (hors résidence principale), détaillée.
// Forfaits et abattements pour durée de détention : PLUS_VALUES_IMMO (art. 150 VB II et 150 VC du CGI).
// cedants : nombre de vendeurs à parts égales (2 pour un couple marié ou pacsé) ; seule la surtaxe en dépend.
/** @param {number} prixAchat @param {number} prixVente @param {number} n années de détention */
export function plusValueImmo(prixAchat, prixVente, n, amortissementsReintegres = 0, cedants = 1) {
  const { forfaitAcquisition, forfaitTravaux, forfaitTravauxApresAns, abattementIR: AIR, abattementPS: APS } = PLUS_VALUES_IMMO;
  const pv = Math.max(0, prixVente - prixAchat * (1 + forfaitAcquisition / 100 + (n > forfaitTravauxApresAns ? forfaitTravaux / 100 : 0)) + amortissementsReintegres);
  // Années ouvrant droit au taux annuel (de « debut » à « fin »), puis taux de l'année suivante et, pour les PS, taux au-delà
  const abIR = n < AIR.debut ? 0 : n >= AIR.exonerationAns ? 1 : Math.min(1, (AIR.tauxAnnuel / 100) * (Math.min(n, AIR.fin) - (AIR.debut - 1)) + (n >= AIR.fin + 1 ? AIR.tauxAnnee22 / 100 : 0));
  const abPS = n < APS.debut ? 0 : n >= APS.exonerationAns ? 1 : Math.min(1, (APS.tauxAnnuel / 100) * (Math.min(n, APS.fin) - (APS.debut - 1)) + (n >= APS.fin + 1 ? APS.tauxAnnee22 / 100 : 0) + (APS.tauxAuDela / 100) * Math.max(0, n - (APS.fin + 1)));
  const baseIR = pv * (1 - abIR), basePS = pv * (1 - abPS), parts = Math.max(1, Math.round(Number(cedants) || 1));
  const ir = baseIR * (PRELEVEMENTS.IR_PV_IMMO / 100), ps = basePS * (PRELEVEMENTS.PS_PATRIMOINE / 100);
  const surtaxe = parts * surtaxePlusValue(baseIR / parts);
  return { pv, baseIR, basePS, ir, ps, surtaxe, total: ir + ps + surtaxe };
}
// Impôt total sur la plus-value immobilière (IR, prélèvements sociaux et surtaxe)
/** @param {number} prixAchat @param {number} prixVente @param {number} n années de détention */
export function impotPlusValue(prixAchat, prixVente, n, amortissementsReintegres = 0, cedants = 1) {
  return plusValueImmo(prixAchat, prixVente, n, amortissementsReintegres, cedants).total;
}

// Taux de rendement interne annuel (décimal : 0,05 = 5 %) de flux annuels : flux[0] à aujourd'hui (négatif : la mise), flux[k] à la fin de l'année k. Bissection.
// null quand il n'existe pas entre −99 % et +100 % (aucune mise, par exemple) : la borne ne serait pas un résultat.
/** @param {number[]} flux @returns {number | null} */
export function triAnnuel(flux) {
  const van = (/** @type {number} */ r) => flux.reduce((t, c, i) => t + c / Math.pow(1 + r, i), 0);
  let bas = -0.99, haut = 1;
  if (!(flux[0] < 0) || van(bas) < 0 || van(haut) > 0) return null;
  for (let i = 0; i < 80; i++) { const m = (bas + haut) / 2; if (van(m) > 0) bas = m; else haut = m; }
  return (bas + haut) / 2;
}
// TRI net (taux de rendement interne) sur n années, et le même argent placé sur un PEA
/** @param {Plan} plan @param {ReturnType<typeof projetLocatifDe>} projet */
export function analyseLocatif(plan, projet, n = 20) {
  if (!projet) return null;
  const cf = [-projet.apport];
  let effortTotal = projet.apport;
  for (let k = 0; k < n; k++) { const f = projet.flux(k); cf.push(f.cashflow); if (f.cashflow < 0) effortTotal += -f.cashflow; }
  const vente = projet.valeur(n), dette = projet.ech.restant(n - 1);
  // Amortissements effectivement déduits pendant la détention (LMNP au réel, choisi ou imposé ; les amortissements encore
  // différés à la revente ne l'ont pas été), réintégrés dans la plus-value (art. 150 VB II, LF 2025)
  let amortReint = 0;
  for (let k = 0; k < n; k++) amortReint += projet.flux(k).amortissementDeduit;
  const PVd = plusValueImmo(projet.prix, vente, n, amortReint, projet.cedants), impotPV = PVd.total;
  const final = vente - dette - impotPV;
  cf[cf.length - 1] += final;
  const triDe = triAnnuel;
  const tri = triDe(cf);
  // Même argent sur un PEA : l'apport, puis chaque année l'effort (cash-flow négatif) ; un cash-flow positif est retiré
  const rb = (plan.hypotheses?.rendements?.bourse ?? 8) / 100;
  let pea = projet.apport, verse = projet.apport, aSec = false; // aSec : le PEA ne pourrait pas verser ce que les loyers laissent
  const cfP = [-projet.apport];
  for (let k = 0; k < n; k++) {
    const c = projet.flux(k).cashflow;
    if (c > pea * (1 + rb) + 0.5) aSec = true;
    pea = Math.max(0, pea * (1 + rb) - c);
    if (c < 0) verse += -c; else verse -= Math.min(verse, c);
    cfP.push(c);
  }
  const peaNet = pea - Math.max(0, pea - verse) * (PRELEVEMENTS.PS_CAPITAL / 100);
  cfP[cfP.length - 1] += peaNet;
  return { n, tri, triPEA: aSec ? null : triDe(cfP), final, vente, dette, impotPV, surtaxePV: PVd.surtaxe, amortissementsReintegres: amortReint, effortTotal, cashflow1: projet.flux(0).cashflow, peaNet };
}
