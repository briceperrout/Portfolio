// @ts-check
// =====================================================================
//  PROJECTION — évolution du patrimoine année par année, en appliquant
//  le plan chaque année (paliers, âge, apport, achat de la résidence).
//  Scénario central (rendements moyens) + éventail de scénarios tirés
//  au hasard selon la volatilité de chaque classe.
// =====================================================================
import { fluxLocatif, projetLocatifDe, echeancier, dureeCredit, capitalRestantLogement } from "./locatif.js";
import { fraisEntreeScpiEffectifs } from "./alternatifs.js";
import { PRELEVEMENTS, PFU, PLAFONDS, ANNEES_ENFANT_A_CHARGE, foyerFiscalDans, pensionImposable, revenuImposablePension } from "./fiscal.js";
import { planifierRetraits, impotsAuDeces, STRATEGIES_DECUMULATION } from "./pension.js";
import { droitsSurRegistre, reserveAVTransmissible } from "./succession.js";
import { totalGroupe, allocationCible, actuelParClasse, repartirEnEnveloppes, tauxGains, capitalDe, achatResidence, analyser, chargesProprietaire, normaliserFoyer, versePEA, resideEnFrance, paysDe, facteurSalaire, interessementPlace, locatifFinancable } from "./moteur.js";

/**
 * Plan complet (plan.js) : seuls quelques champs sont décrits dans types.d.ts, les autres restent libres ici.
 * @typedef {Record<string, any>} Plan
 * Profil complété par normaliserFoyer et completerProfil (moteur.js, app.js) : toutes ses sections sont lues ici, sans être décrites.
 * @typedef {Record<string, any>} ProfilMoteur
 * Montant par classe d'actifs ou par compte.
 * @typedef {Record<string, number>} Montants
 * Point annuel d'une trajectoire (voir simuler).
 * @typedef {Record<string, any>} Point
 * Tirage gaussien, et tirage uniforme du même flux.
 * @typedef {{ (): number, uniforme: () => number }} Gauss
 * @typedef {NonNullable<ReturnType<typeof preparerCorrelations>>} Correlations
 * @typedef {ReturnType<typeof suiviComptes>} Comptes
 * Registre fiscal de la retraite : une poche par type de compte.
 * @typedef {{ id: string, valeur: number, base: number, taux: number }} PocheAutre
 * @typedef {{ kind: string, e?: string | null }} MetaPoche
 * @typedef {{ livrets: { valeur: number }, av: { apres70: { valeur: number, primes: number }, avant70: { valeur: number, primes: number }, ancien8: boolean },
 *   pea: { valeur: number, versements: number, ancien5: boolean }, cto: { valeur: number, base: number }, per: { valeur: number, versementsDeduits: number }, autres: PocheAutre[] }} Registre
 * Options d'une simulation (voir simuler).
 * @typedef {{ achat?: any, gauss?: Gauss | null, detail?: boolean, per?: any, retraite?: any, choc?: any, ansImpots?: Set<number> | null, fiscF?: any, correl?: Correlations | null }} OptionsSimulation
 * Portefeuille du comparateur : valeur et capital versé.
 * @typedef {{ pea: { v: number, c: number }, cto: { v: number, c: number } }} Portefeuille
 */

const somme = (/** @type {Record<string, number>} */ o) => Object.values(o).reduce((s, x) => s + x, 0);

// Générateur pseudo-aléatoire reproductible (mêmes scénarios à chaque affichage)
/** @param {number} graine */
export function generateur(graine) {
  let a = graine >>> 0;
  const rnd = () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  /** @type {number | null} */
  let reserve = null;
  const gauss = () => {
    if (reserve !== null) { const r = reserve; reserve = null; return r; }
    const u = Math.max(rnd(), 1e-12), v = rnd();
    const rayon = Math.sqrt(-2 * Math.log(u));
    reserve = rayon * Math.sin(2 * Math.PI * v);
    return rayon * Math.cos(2 * Math.PI * v);
  };
  // Uniforme [0, 1) du même flux : transitions de régime (corrélations dynamiques). Jamais appelée en mode indépendant.
  gauss.uniforme = rnd;
  return gauss;
}

// Rendement annuel tiré au hasard : loi log-normale de moyenne m et d'écart-type s
// lognormal(m, s, z) : même loi à partir d'une gaussienne standard z déjà tirée (éventuellement corrélée)
/** @param {number} m @param {number} s @param {number} z */
function lognormal(m, s, z) {
  if (!s) return m;
  const sl = Math.sqrt(Math.log(1 + (s * s) / ((1 + m) * (1 + m))));
  const ml = Math.log(1 + m) - (sl * sl) / 2;
  return Math.exp(ml + sl * z) - 1;
}
/** @param {number} m @param {number} s @param {Gauss} gauss */
function tirage(m, s, gauss) {
  if (!s) return m;
  return lognormal(m, s, gauss());
}

// ------------------------------------------------------------- corrélations dynamiques par régime
// Deux régimes de marché (normal / crise) : en crise, les actifs risqués chutent ensemble (corrélations fortes entre
// bourse, bitcoin et SCPI) et l'or et le prudent jouent leur rôle de refuge. Matrices définies positives.
export const MATRICES_CORRELATION = {
  ordre: ["bourse", "or", "bitcoin", "scpi", "prudent"],
  normal: [[1, .05, .35, .30, 0], [.05, 1, .1, 0, .1], [.35, .1, 1, .1, 0], [.30, 0, .1, 1, .2], [0, .1, 0, .2, 1]],
  crise: [[1, -.2, .85, .6, -.3], [-.2, 1, -.1, -.1, .2], [.85, -.1, 1, .55, -.2], [.6, -.1, .55, 1, -.1], [-.3, .2, -.2, -.1, 1]],
};
// Chaîne de Markov à deux états : `entree` = probabilité de passer de normal à crise, `maintien` = de rester en crise.
// Rendement (moyenne m, écart-type s, en %) des classes en régime de crise.
export const REGIMES = { entree: 0.08, maintien: 0.35, crise: { bourse: { m: -22, s: 18 }, bitcoin: { m: -55, s: 50 }, scpi: { m: -4, s: 6 } } };
const proportionCrise = () => REGIMES.entree / (REGIMES.entree + 1 - REGIMES.maintien);

// Décomposition de Cholesky : L triangulaire inférieure avec L·Lᵀ = M ; erreur si M n'est pas définie positive
/** @param {number[][]} M */
export function cholesky(M) {
  const n = M.length;
  const L = Array.from({ length: n }, () => new Array(n).fill(0));
  for (let i = 0; i < n; i++) {
    for (let j = 0; j <= i; j++) {
      let t = M[i][j];
      for (let k = 0; k < j; k++) t -= L[i][k] * L[j][k];
      if (i === j) {
        if (!(t > 1e-12)) throw new Error("cholesky : la matrice n'est pas définie positive.");
        L[i][j] = Math.sqrt(t);
      } else L[i][j] = t / L[j][j];
    }
  }
  return L;
}

// Rendements par régime (en %) qui préservent, sur le mélange des deux régimes, la moyenne m et la variance s² de chaque classe.
// Classes sans régime de crise propre, ou dont la variance « normale » serait négative : mêmes (m, s) dans les deux régimes
// (seule la corrélation s'applique).
/** @param {Montants} rendements
 * @param {Montants} [volatilites] */
export function etalonnerRegimes(rendements, volatilites = {}) {
  const pi = proportionCrise();
  const sortie = /** @type {Record<string, any>} */ ({});
  for (const c of Object.keys(rendements)) {
    const m = rendements[c] ?? 0, s = volatilites?.[c] ?? 0, K = /** @type {Record<string, { m: number, s: number }>} */ (REGIMES.crise)[c];
    sortie[c] = { normal: { m, s }, crise: { m, s } };
    if (!K || !(s > 0)) continue;
    const mn = (m - pi * K.m) / (1 - pi);
    const s2n = (s * s - pi * (K.s * K.s + (K.m - m) ** 2) - (1 - pi) * (mn - m) ** 2) / (1 - pi);
    if (s2n < 0) continue;
    sortie[c] = { normal: { m: mn, s: Math.sqrt(s2n) }, crise: { m: K.m, s: K.s } };
  }
  return sortie;
}

// Préparation (une fois par série de tirages) : null si les classes sont supposées indépendantes
/** @param {any} H */
export function preparerCorrelations(H) {
  if (H?.correlations === "independantes") return null;
  return { ordre: MATRICES_CORRELATION.ordre, L: { normal: cholesky(MATRICES_CORRELATION.normal), crise: cholesky(MATRICES_CORRELATION.crise) },
    params: etalonnerRegimes(H.rendements, H.volatilites ?? {}) };
}

// Rendements (fractions) d'UNE année pour les classes de `ordre` : transition de régime, gaussiennes corrélées par Cholesky,
// puis transformation log-normale avec les (m, s) du régime. Classes de volatilité nulle : rendement moyen, inchangé.
/** @param {Correlations} corr @param {Gauss} gauss @param {string} regimePrecedent */
export function rendementsCorreles(corr, gauss, regimePrecedent) {
  const u = gauss.uniforme();
  const regime = u < (regimePrecedent === "crise" ? REGIMES.maintien : REGIMES.entree) ? "crise" : "normal";
  const g = corr.ordre.map(() => gauss());
  const L = corr.L[regime];
  const r = /** @type {Record<string, any>} */ ({});
  corr.ordre.forEach((/** @type {string} */ c, /** @type {number} */ i) => {
    let z = 0;
    for (let j = 0; j <= i; j++) z += L[i][j] * g[j];
    const P = corr.params[c]?.[regime];
    if (P && P.s > 0) r[c] = lognormal(P.m / 100, P.s / 100, z);
  });
  return { regime, r };
}

// Indice d'inflation cumulé : indice(y) = prix à l'année y / prix à l'année `depuis` (0 = aujourd'hui).
// Convention : l'année k du scénario (rendement ET inflation de choc.annees[k - choc.debut]) s'écoule entre le point k et
// le point k+1, comme le rendement appliqué par la boucle de simuler : le point y a donc subi les inflations des années 0..y-1.
// Sans inflation dans le choc : exactement Math.pow(1 + infl, y - depuis) (résultats identiques à l'ancienne formule).
/** @param {number} infl @param {any} choc */
function fabriqueIndiceInflation(infl, choc) {
  const A = choc?.annees;
  if (!A?.some((/** @type {any} */ a) => a?.inflation != null)) return (/** @type {number} */ y, depuis = 0) => Math.pow(1 + infl, y - depuis);
  const tab = [1];
  const jusqua = (/** @type {number} */ y) => {
    while (tab.length <= y) {
      const j = tab.length - 1, a = j >= choc.debut && j < choc.debut + A.length ? A[j - choc.debut] : null;
      tab.push(tab[j] * (1 + (a?.inflation != null ? a.inflation / 100 : infl)));
    }
  };
  return (/** @type {number} */ y, depuis = 0) => { jusqua(Math.max(y, depuis)); return tab[y] / tab[depuis]; };
}

// Achat retenu pour la projection : date impérative, sinon âge idéal
/** @param {Plan} plan @param {ProfilMoteur} profil */
export function achatPourProjection(plan, profil) {
  const a = achatResidence(plan, { ...profil, capital: capitalDe(profil) });
  if (!a) return null;
  const p = a.imperatif && a.horizon ? a.horizon : a.choisi && !a.choisi.horsLimite ? a.choisi : a.ideal;
  if (!p || !(p.duree >= 1)) return null;
  const pr = profil.projetRP ?? {};
  const charges = chargesProprietaire(plan, { prix: a.prix, typeLogement: pr.typeLogement, surface: pr.surface, loyerMarcheMensuel: pr.loyerEquivalent || pr.loyerEstime || null, chargesCoproMensuelles: pr.chargesCoproMensuelles ?? null });
  return { annees: p.annees, age: p.age, prix: a.prix, apportRequis: p.apportRequis, pret: p.pret, mensualite: p.mensualite, duree: p.duree, imperatif: a.imperatif, epargneApport: a.epargneApport, aide: a.aide ?? 0,
    mensualites: p.mensualites, restantDu: p.restantDu, lissageImpossible: !!p.lissageImpossible, ptz: p.ptz ?? null, pretBancaire: p.pretBancaire, typeLogement: pr.typeLogement, surface: pr.surface ?? null, charges, loyerMarche: pr.loyerEquivalent || pr.loyerEstime || null };
}

// Taux d'impôt sur les gains d'un compte (en %) : le cold wallet suit le taux du bitcoin, l'AV en unités de compte
// celui de l'assurance-vie ; hors de France, taux moyen du pays de résidence pour tous les comptes
/** @param {Plan} plan @param {ProfilMoteur} profil @param {any} F */
function fabriqueTauxDe(plan, profil, F) {
  /** @type {Record<string, string>} */
  const alias = { coldWallet: "plateformeCrypto", assuranceVieUC: "assuranceVie" };
  const tauxPays = resideEnFrance(profil) ? null : paysDe(plan, profil).impotGains;
  return (/** @type {string} */ e) => tauxPays ?? (F.gains[alias[e] ?? e] === undefined ? tauxGains(plan, profil, e) : tauxGains(plan, profil, alias[e] ?? e));
}
// Mêmes taux, mémorisés le temps d'une simulation (un appel de simuler) : le taux des SCPI recalcule l'impôt du foyer au barème,
// alors qu'il ne dépend que du plan (règles actuelles ou réforme) et du profil, constants pendant la simulation.
/** @param {ProfilMoteur} profil */
function memoTauxDe(profil) {
  const parPlan = new Map();
  return (/** @type {Plan} */ plan) => {
    if (!plan.fiscalite) return null;
    let f = parPlan.get(plan);
    if (!f) {
      const brut = fabriqueTauxDe(plan, profil, plan.fiscalite), vus = new Map();
      f = (/** @type {string} */ e) => { if (!vus.has(e)) vus.set(e, brut(e)); return vus.get(e); };
      parPlan.set(plan, f);
    }
    return f;
  };
}

// L'argent déjà placé, compte par compte, suivi d'année en année : un PEA rempli reste un PEA (son plafond porte sur les versements,
// pas sur la valeur), une assurance-vie reste une assurance-vie. Seul l'argent neuf suit l'ordre de remplissage du plan.
/** @param {Plan} plan @param {ProfilMoteur} profil @param {Montants} cout */
function suiviComptes(plan, profil, cout) {
  const P0 = profil.placements ?? {}, classeDe = /** @type {Record<string, any>} */ ({}), rangDe = /** @type {Record<string, any>} */ ({});
  const ids = Object.keys(P0).filter((e) => (P0[e] ?? 0) > 0);
  for (const e of ids) {
    let rang = Infinity;
    for (const c of Object.keys(plan.classes)) {
      const i = (plan.remplissage?.[c] ?? []).findIndex((/** @type {any} */ x) => (typeof x === "string" ? x : x.id) === e);
      if (i >= 0 && i < rang) { rang = i; classeDe[e] = c; rangDe[e] = i; }
    }
  }
  const valeurs = Object.fromEntries(ids.map((e) => [e, P0[e]])), couts = Object.fromEntries(ids.map((e) => [e, cout[e] ?? P0[e]]));
  const total = (/** @type {Montants} */ o, /** @type {string} */ c) => ids.reduce((s, e) => s + (classeDe[e] === c ? o[e] : 0), 0);
  const vente = [...ids].sort((a, b) => rangDe[b] - rangDe[a]);
  const plafondPEA = (plan.enveloppes.pea?.plafond ?? 0) * (plan.enveloppes.pea?.parPersonne ? profil.personnes ?? 1 : 1);
  const verses = versePEA(profil) ?? P0.pea ?? 0;
  const place = Math.max(0, plafondPEA - verses);
  return {
    valeurs,
    croitre(/** @type {string} */ c, /** @type {number} */ k) { for (const e of ids) if (classeDe[e] === c) valeurs[e] *= k; },
    // Classe réduite (vente, retrait, achat) : ses comptes ne peuvent pas valoir plus qu'elle. Le plan vend d'abord le dernier compte
    // de son ordre de remplissage (le compte-titres avant le PEA), comme repartirEnEnveloppes.
    borner(/** @type {Montants} */ v) {
      for (const c of Object.keys(plan.classes)) {
        let trop = total(valeurs, c) - Math.max(0, v[c] ?? 0);
        if (trop <= 0) continue;
        for (const e of vente) {
          if (classeDe[e] !== c || !(valeurs[e] > 0)) continue;
          const pris = Math.min(trop, valeurs[e]), k = (valeurs[e] - pris) / valeurs[e];
          couts[e] *= k; valeurs[e] *= k; trop -= pris;
          if (trop <= 0) break;
        }
      }
    },
    // Place restante sur le PEA, en valeur : les versements encore possibles, avec les gains que l'argent neuf a déjà faits
    profilA(/** @type {Montants} */ v, /** @type {Montants} */ base) {
      const neuf = (v.bourse ?? 0) - total(valeurs, "bourse"), verseNeuf = (base.bourse ?? 0) - total(couts, "bourse");
      const croissance = neuf > 1 && verseNeuf > 1 ? Math.max(1, neuf / verseNeuf) : 1;
      return { ...profil, pea: { ...profil.pea, versements: plafondPEA - place * croissance, exact: true } };
    },
  };
}

// Impôt si tout était vendu : % des gains selon le compte, régime le plus favorable pour l'or
/** @param {Plan} plan @param {Montants} v @param {Montants} base @param {number} annees @param {ProfilMoteur} profil
 * @param {((e: string) => number) | null} [tauxDe] @param {Comptes | null} [comptes] */
function impotsSortie(plan, v, base, annees, profil, tauxDe = null, comptes = null) {
  const F = plan.fiscalite;
  if (!F) return 0;
  const tx = tauxDe ?? fabriqueTauxDe(plan, profil, F);
  const lignes = repartirEnEnveloppes(plan, v, comptes?.valeurs ?? {}, comptes?.profilA(v, base) ?? profil);
  let total = 0;
  for (const c of Object.keys(v)) {
    const gain = Math.max(0, v[c] - (base[c] ?? 0));
    if (v[c] <= 0) continue;
    if (c === "or" && F.or) {
      const abatt = Math.max(0, 1 - (F.or.abattementParAnApres2Ans / 100) * Math.max(0, annees - 2));
      total += Math.min((F.or.taxeForfaitaire / 100) * v[c], (F.or.plusValue / 100) * gain * abatt);
      continue;
    }
    if (gain <= 0) continue;
    const ls = lignes.filter((l) => l.classe === c && l.enveloppe);
    const poids = ls.reduce((s, l) => s + l.montant, 0);
    const taux = poids > 0 ? ls.reduce((s, l) => s + l.montant * tx(l.enveloppe ?? ""), 0) / poids : 0;
    total += (gain * taux) / 100;
  }
  return total;
}

const HORS_IMPOT_VENTE = new Set(["securite", "projet"]); // classes logées sur des livrets : vente sans impôt

/**
 * Impôt des ventes faites pour passer de la répartition `v` à `cible` : baisse de chaque compte × sa part de gain × son taux.
 * Un arbitrage dans le même compte (fonds euros → unités de compte, deux fonds d'un PEA) ne coûte rien. Prudent : l'abattement annuel
 * de l'assurance-vie n'est pas compté, comme dans impotsSortie. Or : régime le plus favorable, selon les années de détention.
 * @param {Plan} plan @param {Montants} v @param {Montants} base @param {Montants} cible @param {ProfilMoteur} profil
 * @param {((e: string) => number) | null} [tauxDe] @param {Comptes | null} [comptes] */
export function impotsReequilibrage(plan, v, base, cible, profil, tauxDe = null, comptes = null, annees = 0) {
  const F = plan.fiscalite, classes = Object.keys(v);
  const partGain = (/** @type {string} */ c) => (v[c] > 0 ? Math.max(0, 1 - (base[c] ?? 0) / v[c]) : 0);
  if (!F || !classes.some((c) => !HORS_IMPOT_VENTE.has(c) && v[c] - (cible[c] ?? 0) > 0.5 && partGain(c) > 0)) return 0;
  const tx = tauxDe ?? fabriqueTauxDe(plan, profil, F);
  let total = 0;
  const orVendu = (v.or ?? 0) - (cible.or ?? 0);
  if (orVendu > 0.5 && F.or) {
    const abatt = Math.max(0, 1 - (F.or.abattementParAnApres2Ans / 100) * Math.max(0, annees - 2));
    total += Math.min((F.or.taxeForfaitaire / 100) * orVendu, (F.or.plusValue / 100) * orVendu * partGain("or") * abatt);
  }
  const places = comptes?.valeurs ?? profil.placements ?? {}, pr = comptes?.profilA(v, base) ?? profil;
  const contrat = (/** @type {string} */ e) => (e === "assuranceVieUC" ? "assuranceVie" : e);
  /** @type {Montants} */
  const avant = {};
  /** @type {Montants} */
  const gains = {};
  /** @type {Montants} */
  const tenus = {};
  for (const l of repartirEnEnveloppes(plan, v, places, pr)) {
    if (!l.enveloppe || l.classe === "or") continue;
    const e = contrat(l.enveloppe);
    tenus[l.enveloppe] = (tenus[l.enveloppe] ?? 0) + l.montant;
    avant[e] = (avant[e] ?? 0) + l.montant;
    gains[e] = (gains[e] ?? 0) + l.montant * partGain(l.classe);
  }
  // Après : l'argent déjà placé reste sur son compte ; la place encore libre sur le PEA est celle d'avant, moins ce qui y est déjà
  const verses = versePEA(pr) ?? places.pea ?? 0;
  const apres = /** @type {Record<string, any>} */ ({});
  for (const l of repartirEnEnveloppes(plan, cible, tenus, { ...pr, pea: { ...pr.pea, versements: verses + (tenus.pea ?? 0) - (places.pea ?? 0), exact: true } })) {
    if (l.enveloppe && l.classe !== "or") apres[contrat(l.enveloppe)] = (apres[contrat(l.enveloppe)] ?? 0) + l.montant;
  }
  for (const e of Object.keys(avant)) {
    if (e === "per") continue; // bloqué jusqu'à la retraite : on arbitre à l'intérieur, sans impôt
    const baisse = avant[e] - (apres[e] ?? 0);
    if (baisse > 0.5 && gains[e] > 0) total += (baisse * (gains[e] / avant[e]) * tx(e)) / 100;
  }
  return total;
}

// ------------------------------------------------------------- registre fiscal de la retraite
// Les classes d'actifs (v, base) restent la référence de la simulation ; le registre ne sert qu'à décider quoi retirer
// de quel compte (ordre fiscalement optimal, voir planifierRetraits) et l'impôt correspondant.
const ENVELOPPES_LIVRETS = ["livretA", "ldds", "lep", "livretJeune", "livretBancaire", "pel"];
const ENVELOPPES_AV = ["assuranceVie", "assuranceVieUC"];
const anneeOuv = (/** @type {unknown} */ dateStr, /** @type {number} */ defaut) => { const a = parseInt(String(dateStr ?? "").slice(0, 4), 10); return a > 1900 ? a : defaut; };

// Prélèvements d'une année sous un scénario de réforme (fiscF.h) : seuls les paramètres que planifierRetraits sait
// appliquer sont repris (prélèvements sociaux, part impôt de la flat tax, assurance-vie, PEA) ; livrets et sortie du PER non.
/** @param {{ dPS?: number, dIR?: number, avFin?: boolean, peaIR?: boolean }} [h] */
function prelevementsReforme(h = {}) {
  const dPS = Number(h.dPS) || 0, dIR = Number(h.dIR) || 0;
  return { ...PRELEVEMENTS, IR_PFU: PRELEVEMENTS.IR_PFU + dIR, PS_CAPITAL: PRELEVEMENTS.PS_CAPITAL + dPS, PS_PATRIMOINE: PRELEVEMENTS.PS_PATRIMOINE + dPS,
    IR_AV_8ANS: h.avFin ? PRELEVEMENTS.IR_PFU + dIR : PRELEVEMENTS.IR_AV_8ANS, PEA_IR: !!h.peaIR };
}

// Taux de sortie (en %) d'une poche « autres », recalculé chaque année (or : régime le plus favorable, exprimé sur la plus-value)
/** @param {MetaPoche} meta @param {PocheAutre} poche @param {Plan} plan @param {ProfilMoteur} profil @param {number} annees @param {(e: any) => number} tauxDe @param {number | null} tauxPays */
function tauxPocheAutre(meta, poche, plan, profil, annees, tauxDe, tauxPays) {
  const F = plan.fiscalite;
  if (!F) return poche.taux;
  if (meta.kind === "pays") return tauxPays ?? 0;
  if (meta.kind === "or") {
    if (!F.or) return 0;
    const pg = poche.valeur > 0 ? Math.max(0, 1 - poche.base / poche.valeur) : 0;
    if (pg <= 0) return 0;
    const abatt = Math.max(0, 1 - (F.or.abattementParAnApres2Ans / 100) * Math.max(0, annees - 2));
    return Math.min(F.or.taxeForfaitaire / pg, F.or.plusValue * abatt);
  }
  return tauxDe(meta.kind === "classe" ? "cto" : meta.e);
}

/** @param {Registre} registre @param {Record<string, MetaPoche>} meta @param {Plan} plan @param {ProfilMoteur} profil @param {number} annees
 * @param {((e: string) => number) | null} [tauxDeMemo] */
function majTauxAutres(registre, meta, plan, profil, annees, tauxDeMemo = null) {
  const F = plan.fiscalite;
  if (!F) return;
  const tauxDe = tauxDeMemo ?? fabriqueTauxDe(plan, profil, F);
  const tauxPays = resideEnFrance(profil) ? null : paysDe(plan, profil).impotGains;
  for (const a of registre.autres) a.taux = tauxPocheAutre(meta[a.id] ?? { kind: "classe" }, a, plan, profil, annees, tauxDe, tauxPays);
}

const totalRegistre = (/** @type {Registre} */ r) => r.livrets.valeur + r.av.apres70.valeur + r.av.avant70.valeur + r.pea.valeur + r.cto.valeur + r.per.valeur + r.autres.reduce((/** @type {number} */ t, /** @type {any} */ a) => t + a.valeur, 0);

// Multiplie les valeurs (et, si demandé, les prix de revient) de toutes les poches
/** @param {Registre} r @param {number} k @param {boolean} avecPrix */
function echellePoches(r, k, avecPrix) {
  r.livrets.valeur *= k;
  for (const c of [r.av.apres70, r.av.avant70]) { c.valeur *= k; if (avecPrix) c.primes *= k; }
  r.pea.valeur *= k; r.cto.valeur *= k; r.per.valeur *= k;
  if (avecPrix) { r.pea.versements *= k; r.cto.base *= k; r.per.versementsDeduits *= k; }
  for (const a of r.autres) { a.valeur *= k; if (avecPrix) a.base *= k; }
}

// Recale le registre sur le total des classes (filet de sécurité contre les dérives : événements, rééquilibrage)
/** @param {Registre} r @param {number} cible */
function recalerRegistre(r, cible) {
  const t = totalRegistre(r);
  if (t > 0) echellePoches(r, Math.max(0, cible) / t, false);
  else if (cible > 0) { r.cto.valeur += cible; r.cto.base += cible; }
}

// Construit le registre des poches à partir des classes d'actifs : chaque classe est répartie entre ses enveloppes
// selon les lignes de repartirEnEnveloppes (comme impotsSortie), puis chaque enveloppe devient une poche.
/** @param {Plan} plan @param {ProfilMoteur} profil @param {Montants} v @param {Montants} base @param {number} cumulPER @param {number} annees
 * @param {Comptes | null} [comptes] */
function registreRetraite(plan, profil, v, base, cumulPER, annees, comptes = null) {
  const F = plan.fiscalite;
  /** @type {Registre} */
  const reg = { livrets: { valeur: 0 }, av: { apres70: { valeur: 0, primes: 0 }, avant70: { valeur: 0, primes: 0 }, ancien8: false },
    pea: { valeur: 0, versements: 0, ancien5: false }, cto: { valeur: 0, base: 0 }, per: { valeur: 0, versementsDeduits: 0 }, autres: [] };
  const meta = /** @type {Record<string, any>} */ ({});
  const autre = (/** @type {string} */ id, /** @type {string} */ kind, /** @type {string | null} */ e, /** @type {number} */ valeur, /** @type {number} */ bs) => {
    let a = reg.autres.find((x) => x.id === id);
    if (!a) { a = { id, valeur: 0, base: 0, taux: 0 }; reg.autres.push(a); meta[id] = { kind, e }; }
    a.valeur += valeur; a.base += bs;
  };
  const france = resideEnFrance(profil);
  const lignes = france ? repartirEnEnveloppes(plan, v, comptes?.valeurs ?? {}, comptes?.profilA(v, base) ?? profil) : [];
  const avTotal = { valeur: 0, gain: 0 };
  for (const c of Object.keys(v)) {
    const val = v[c];
    if (!(val > 0)) continue;
    const bs = Math.min(val, Math.max(0, base[c] ?? val)), gain = val - bs;
    if (c === "or") { autre("orPhysique", france ? "or" : "pays", null, val, bs); continue; }
    if (!france) { autre(c, "pays", null, val, bs); continue; }
    const ls = lignes.filter((l) => l.classe === c && l.enveloppe);
    const poids = ls.reduce((t, l) => t + l.montant, 0);
    if (!(poids > 0)) {
      if (c === "securite" || c === "projet") reg.livrets.valeur += val; else autre(c, "classe", null, val, bs);
      continue;
    }
    for (const l of ls) {
      const part = l.montant / poids, vl = val * part, gl = gain * part, e = /** @type {string} */ (/** @type {unknown} */ (l.enveloppe));
      if (ENVELOPPES_LIVRETS.includes(e)) reg.livrets.valeur += vl;
      else if (ENVELOPPES_AV.includes(e)) { avTotal.valeur += vl; avTotal.gain += gl; }
      else if (e === "pea") { reg.pea.valeur += vl; reg.pea.versements += vl - gl; }
      else if (e === "cto" || e === "comptesEtrangers") { reg.cto.valeur += vl; reg.cto.base += vl - gl; }
      else if (e === "per") { reg.per.valeur += vl; reg.per.versementsDeduits += vl - gl; }
      else autre(e, "env", e, vl, vl - gl);
    }
  }
  // Assurance-vie : primes versées après 70 ans (article 757 B) dans un compartiment à part
  if (avTotal.valeur > 0) {
    const primes = Math.max(0, avTotal.valeur - avTotal.gain);
    const pa = Math.min(primes, Math.max(0, Number(profil.assuranceVie?.versementsApres70) || 0));
    const va = primes > 0 ? avTotal.valeur * (pa / primes) : 0;
    reg.av.apres70 = { valeur: va, primes: pa };
    reg.av.avant70 = { valeur: avTotal.valeur - va, primes: primes - pa };
  }
  if (france) {
    // PER : cumulPER compte tous les versements déduits. Ceux du PER déjà ouvert sont dans ses lignes ; les suivants, placés avec le
    // reste de la bourse, sont découpés au prorata sur PEA, compte-titres et autres (hors or)
    const nouveaux = Math.max(0, cumulPER - reg.per.versementsDeduits);
    const pool = reg.pea.valeur + reg.cto.valeur + reg.autres.filter((a) => a.id !== "orPhysique").reduce((t, a) => t + a.valeur, 0);
    const pv = Math.min(nouveaux, pool);
    if (pv > 0) {
      const k = 1 - pv / pool;
      reg.pea.valeur *= k; reg.pea.versements *= k; reg.cto.valeur *= k; reg.cto.base *= k;
      for (const a of reg.autres) if (a.id !== "orPhysique") { a.valeur *= k; a.base *= k; }
      reg.per.valeur += pv; reg.per.versementsDeduits += pv;
    }
  }
  reg.autres = reg.autres.filter((a) => a.valeur > 0);
  return { registre: reg, meta };
}

/** @param {Plan} plan @param {number} pret @param {number} duree */
function mensualiteCredit(plan, pret, duree) {
  const i = plan.achatRP.tauxCredit / 100 / 12, n = duree * 12;
  return i === 0 ? pret / n : (pret * i) / (1 - Math.pow(1 + i, -n));
}

// Ce qu'il faut prendre sur les placements chaque mois à la retraite (euros d'aujourd'hui) :
// revenu voulu moins la retraite publique, à partir de l'âge où elle est versée
// L'argent dure si aucune année de retraite ne laisse un besoin ou une dépense sans argent pour le payer (`insuffisant`, posé par simuler).
// Des placements épuisés ne suffisent pas à échouer : la retraite publique peut couvrir le besoin à elle seule.
const manqueDans = (/** @type {Point[]} */ points) => points.find((p) => p.insuffisant) ?? null;
const besoinA = (/** @type {any} */ r, /** @type {number} */ age) => Math.max(0, (r.revenu ?? 0) - (age >= (r.agePension ?? 0) ? r.pension ?? 0 : 0));

export { fluxLocatif } from "./locatif.js";

// fiscF : évolution de la fiscalité à partir de l'année fiscF.annee (0 = cette année) : fiscF.plan porte les
// nouveaux taux, fiscF.perDeduction la part de l'économie d'impôt du PER qui reste, fiscF.tauxLivrets l'impôt sur les intérêts des livrets
/** @param {Plan} plan @param {ProfilMoteur} profil
 * @param {OptionsSimulation} options @returns {Point[]} */
function simuler(plan, profil, { achat, gauss, detail, per, retraite = null, choc = null, ansImpots = null, fiscF = null, correl = null }) {
  const apres = (/** @type {number} */ y) => !!fiscF && y >= fiscF.annee;
  const planT = (/** @type {number} */ y) => (apres(y) ? fiscF.plan : plan);
  // tauxDe(planX, y)(enveloppe) : taux d'impôt des gains, calculé une fois par plan et par compte ; avec, puis sans les parts des enfants à charge
  const tauxFoyer = memoTauxDe(profil), tauxSansEnfant = Number(profil.enfants) > 0 ? memoTauxDe({ ...profil, enfants: 0 }) : tauxFoyer;
  const tauxDe = (/** @type {Plan} */ planX, /** @type {number} */ y) => (y < ANNEES_ENFANT_A_CHARGE ? tauxFoyer : tauxSansEnfant)(planX);
  const an0 = new Date().getFullYear();
  const prelevementsAn = (/** @type {number} */ y) => (apres(y) ? prelevementsReforme(fiscF.h) : PRELEVEMENTS);
  const strategie = STRATEGIES_DECUMULATION.includes(retraite?.strategie) ? retraite.strategie : STRATEGIES_DECUMULATION.includes(profil.retraite?.priorite) ? profil.retraite.priorite : "transmettre";
  const ouvAV = anneeOuv(profil.assuranceVie?.dateOuverture, an0), ouvPEA = anneeOuv(profil.pea?.dateOuverture, an0);
  /** @type {any} */
  let registre = null, metaAutres = null; // registre fiscal par compte, construit au premier passage à la retraite
  const H = plan.hypotheses;
  const classes = Object.keys(plan.classes);
  const C0 = capitalDe(profil);
  const cible0 = allocationCible(plan, { ...profil, capital: C0 }, { rapide: true }).alloc;
  let v = actuelParClasse(plan, cible0, profil.placements ?? {});
  for (const c of classes) v[c] ??= 0;
  // Prix de revient : l'argent réellement versé sur chaque compte (PEA, compte-titres, assurance-vie, crypto),
  // pour calculer l'impôt sur les vrais gains ; sinon, on suppose qu'il n'y a pas encore de gain
  const P0 = profil.placements ?? {}, VS = profil.verses ?? {};
  const cout = { ...P0 };
  const repartir = (/** @type {string[]} */ ids, /** @type {number} */ total) => { const t = ids.reduce((/** @type {any} */ s2, /** @type {string} */ e) => s2 + (P0[e] ?? 0), 0); if (t > 0 && total > 0) for (const e of ids) cout[e] = (total * (P0[e] ?? 0)) / t; };
  if (Number(profil.pea?.versements) > 0 && (P0.pea ?? 0) > 0) cout.pea = Number(profil.pea.versements);
  if (Number(VS.cto) > 0) cout.cto = Number(VS.cto);
  repartir(["assuranceVie", "assuranceVieUC"], Number(VS.assuranceVie) || 0);
  repartir(["plateformeCrypto", "coldWallet"], Number(VS.crypto) || 0);
  const idsDe = (/** @type {string} */ c) => (plan.remplissage?.[c] ?? []).map((/** @type {any} */ x) => (typeof x === "string" ? x : x.id));
  const ratioClasse = (/** @type {string} */ c, /** @type {(e: string) => number} */ f) => { const ids = idsDe(c).filter((/** @type {string} */ e) => (P0[e] ?? 0) > 0); const t = ids.reduce((/** @type {any} */ s2, /** @type {string} */ e) => s2 + P0[e], 0); return t > 0 ? ids.reduce((/** @type {any} */ s2, /** @type {string} */ e) => s2 + P0[e] * f(e), 0) / t : null; };
  let base = Object.fromEntries(classes.map((c) => { const r = ratioClasse(c, (/** @type {string} */ e) => (P0[e] > 0 ? cout[e] / P0[e] : 1)); return [c, v[c] * (r ?? 1)]; }));
  // Frais réels au-delà des frais de référence du plan : retirés chaque année du rendement de la classe
  const FR = plan.fraisReference ?? {}, FP = profil.frais ?? {};
  const fraisEnv = (/** @type {string} */ e) => {
    const k = e === "assuranceVie" || e === "assuranceVieUC" ? "assuranceVie" : e === "per" ? "per" : e === "pea" || e === "cto" || e === "comptesEtrangers" ? "bourse" : null;
    return k && FP[k] !== "" && FP[k] != null ? Math.max(0, Number(FP[k]) - (FR[k] ?? 0)) : 0;
  };
  const fraisClasse = Object.fromEntries(classes.map((c) => [c, (ratioClasse(c, fraisEnv) ?? 0) / 100]));
  const nb = Math.max(0, (H.ageFinProjection ?? 70) - profil.age);
  const loyer = profil.proprietaire && (profil.logement?.usage ?? "rp") === "rp" ? 0 : profil.loyerMensuel ?? 0;
  let bien = 0, dette = 0, mensualite = 0, credit = 0, finPret = -1, achete = false;
  // Euros courants comme le reste de la simulation (événements, retraite) : le loyer d'aujourd'hui et les charges suivent l'inflation
  const mensAn = (/** @type {number} */ y) => achat?.mensualites?.[y - achat.annees] ?? achat?.mensualite ?? 0;
  const chargesAn = (/** @type {number} */ y) => {
    const C = achat?.charges;
    if (!achete || !C) return 0;
    return (C.taxeFonciere + C.copro) * indiceInflation(y, achat.annees) + (achat.prix > 0 ? (C.entretien * bien) / achat.prix : 0);
  };
  const comptes = suiviComptes(plan, profil, cout);
  const fraisScpi = Math.min(99, fraisEntreeScpiEffectifs(H, profil.scpiDetail?.delaiJouissanceMois)) / 100;
  let cumulPER = P0.per > 0 ? cout.per : 0; // versements PER déduits (ceux du PER déjà ouvert compris), imposés au barème à la sortie
  const interAn = interessementPlace(profil);
  // Logement déjà détenu : ta part de sa valeur, et ta part du crédit restant (remboursée selon son échéancier)
  const L = profil.proprietaire ? profil.logement ?? {} : {};
  let bienEx = Math.max(0, Number(L.valeur) || 0) * (L.part > 0 ? Math.min(100, L.part) : 100) / 100;
  let detteEx = Math.max(0, Number(L.creditRestant) || 0);
  const anneesCreditEx = dureeCredit(L, plan.achatRP?.tauxCredit).annees;
  const resteDuEx = capitalRestantLogement(L, plan.achatRP?.tauxCredit);
  // Mensualité du crédit en cours (ta part) : libérée à la fin du crédit (ou à la revente) ; pour un bien loué, elle est dans le flux locatif
  const mensualiteEx = detteEx > 0 ? Math.max(0, Number(L.mensualite) || 0) * 12 : 0;
  const locatif = fluxLocatif(plan, profil);
  // Projet d'investissement locatif à crédit
  const PL = projetLocatifDe(plan, profil);
  const PLF = fiscF && PL ? projetLocatifDe(fiscF.plan, profil) : PL;
  let bienL = 0, detteL = 0, acquisL = null, locatifEtat = null;
  const garderOr = "or" in v && !profil.retraite?.vendreOr && (plan.reequilibrage?.jamaisVendre ?? []).includes("orPhysique");
  const vendreAuAchat = !!(achat && L.vendrePourAchat && (L.usage ?? "rp") === "rp");
  let venduA = null;
  const infl = (H.inflation ?? 0) / 100;
  const indiceInflation = fabriqueIndiceInflation(infl, choc);
  const epargneRetraite = (/** @type {number} */ y, /** @type {number} */ age) => (retraite?.epargne > 0 && age >= retraite.age ? retraite.epargne * indiceInflation(y) : 0);
  let regime = "normal"; // régime de marché du tirage (corrélations dynamiques)
  // Événements de vie (montants en euros d'aujourd'hui)
  const evts = (profil.evenements ?? []).filter((/** @type {any} */ e) => Number(e.age) > 0);
  // L'âge d'un événement est le tien ; le calcul d'un couple, lui, avance selon son âge de référence
  const versTonAge = (profil.agePrincipal ?? profil.age) - profil.age;
  const evtsDe = (/** @type {number} */ ageCalcul, age = ageCalcul + versTonAge) => evts.filter((/** @type {any} */ e) => age >= Number(e.age) && age < Number(e.age) + Math.max(1, Number(e.annees) || 1));
  let verse = C0; // argent mis : capital de départ + épargne versée − apport sorti pour l'achat
  const points = [];
  let registreFinal = null; // registre fiscal à l'horizon (détail seulement), rattaché au dernier point

  // Apport pris sur les placements, des plus sûrs aux plus risqués, puis l'impôt sur les gains vendus, pris de la même façon
  const retirer = (/** @type {number} */ montant) => {
    let reste = montant;
    for (const c of ["projet", "securite", "prudent", "bourse", "or", "bitcoin", "scpi"]) {
      if (!(v[c] > 0) || reste <= 0) continue;
      const r = Math.min(v[c], reste);
      base[c] *= (v[c] - r) / v[c];
      v[c] -= r; reste -= r;
    }
  };
  const vendrePour = (/** @type {number} */ montant, /** @type {number} */ y) => {
    const impots = () => impotsSortie(planT(y), v, base, y, profil, tauxDe(planT(y), y), comptes);
    const avant = impots();
    const t0 = somme(v);
    retirer(montant); verse -= montant;
    retirer(Math.max(0, avant - impots()));
    // Achat après le départ à la retraite : le registre fiscal existe déjà, il perd la même part que les placements
    if (registre && t0 > 0) echellePoches(registre, somme(v) / t0, true);
  };

  for (let y = 0; y <= nb; y++) {
    const age = profil.age + y;
    let evenement = null;
    if (achat && y === achat.annees && !achete) {
      // Revente du logement actuel pour financer le nouveau : le produit net (valeur moins crédit restant) rejoint l'apport.
      // Achat hors de portée même avec elle : on garde le logement.
      const pris = Math.max(0, achat.apportRequis - (achat.aide ?? 0)); // l'aide familiale vient de l'extérieur
      const produit = vendreAuAchat && bienEx > 0 ? Math.max(0, bienEx - detteEx) : 0, possible = somme(v) + produit >= pris;
      if (possible && vendreAuAchat && bienEx > 0) {
        v.securite += produit; base.securite += produit; verse += produit;
        bienEx = 0; detteEx = 0; venduA = y;
      }
      // (l'investissement locatif éventuel est traité plus bas)
      if (possible) {
        vendrePour(pris, y);
        bien = achat.prix; dette = achat.pret; mensualite = achat.mensualite;
        credit = mensualiteCredit(plan, achat.pret, achat.duree);
        finPret = y + (achat.mensualites ? achat.mensualites.length : achat.duree); achete = true; evenement = "achat";
      } else evenement = "achat-impossible";
    }

    // Investissement locatif : l'apport sort des placements l'année de l'achat
    if (PL && y === PL.annees && acquisL == null) {
      const tot = somme(v);
      // La banque refuse si, avec ce crédit (et celui de la résidence s'il court encore), l'endettement dépasse 35 %
      const fin = locatifFinancable(plan, profil, { mensualiteRP: achete && y < finPret ? mensualite : 0, sansLogementActuel: venduA != null });
      if (fin && !fin.ok) { acquisL = -1; locatifEtat = "refuse"; }
      else if (tot >= PL.apport) {
        vendrePour(PL.apport, y); acquisL = y; bienL = PL.prix; detteL = PL.pret;
        evenement = evenement ?? "locatif"; locatifEtat = "achat";
      } else { acquisL = -1; evenement = evenement ?? "locatif-impossible"; locatifEtat = "impossible"; }
    }
    const financier = somme(v);
    const facteur = facteurSalaire(plan, profil, y);
    /** @type {Point} */
    const point = { age, annees: y, financier, bien: bien + bienEx + bienL, dette: dette + detteEx + detteL, net: financier + bien + bienEx + bienL - dette - detteEx - detteL, evenement, verse };
    if (locatifEtat && y === PL?.annees) point.locatif = locatifEtat;
    if (detail) {
      point.classes = { ...v };
      const actif = age < (H.ageRetraite ?? 64);
      point.salaire = actif ? profil.salaireNetMensuel * facteur : 0;
      point.epargne = actif ? profil.epargneMensuelle * (H.epargneSuitLeSalaire ? facteur : 1) + (achete ? loyer * indiceInflation(y) - (y < finPret ? mensAn(y) : 0) - chargesAn(y) / 12 : 0) : epargneRetraite(y, age) - (achete ? (y < finPret ? mensAn(y) : 0) + chargesAn(y) / 12 : 0);
      point.retraitNet = retraite && age >= retraite.age ? besoinA(retraite, age) * indiceInflation(y) : 0;
      point.chargesLogement = chargesAn(y) / 12;
      point.cumulPER = cumulPER;
      point.impotPlacements = impotsSortie(planT(y), v, base, y, profil, tauxDe(planT(y), y), comptes);
      point.impotPER = (cumulPER * (planT(y).per?.tmiRetraite ?? 0)) / 100;
      // Pour le taux d'impôt des retraits : avant et après le changement de fiscalité
      point.impotAvant = fiscF ? impotsSortie(plan, v, base, y, profil, tauxDe(plan, y), comptes) : point.impotPlacements;
      point.impotApres = fiscF ? impotsSortie(fiscF.plan, v, base, y, profil, tauxDe(fiscF.plan, y), comptes) : point.impotPlacements;
      point.baseTotal = somme(base);
      point.gains = Object.keys(v).reduce((t, c) => t + Math.max(0, v[c] - (base[c] ?? 0)), 0);
      point.apresImpots = financier - point.impotPlacements - point.impotPER + bien + bienEx + bienL - dette - detteEx - detteL;
    } else if (ansImpots?.has(y)) {
      // Monte Carlo : impôt de sortie de CE scénario, avec sa propre composition et ses propres gains
      point.impot = impotsSortie(planT(y), v, base, y, profil, tauxDe(planT(y), y), comptes) + (cumulPER * (planT(y).per?.tmiRetraite ?? 0)) / 100;
    }
    points.push(point);
    if (y === nb) { if (registreFinal) point.registreFinal = registreFinal; break; }

    // facteurCapital (recherche du capital nécessaire) : multiplie le capital de l'âge de départ lui-même, celui que capitalNecessaire()
    // annonce, avant les rendements et les charges de l'année ; gains et base dans les mêmes proportions
    if (retraite?.facteurCapital != null && age === retraite.age) for (const c of classes) { v[c] *= retraite.facteurCapital; base[c] *= retraite.facteurCapital; }

    // 1. Rendements de l'année (ou ceux d'une crise rejouée)
    const totAvant = somme(v);
    const anneeCrise = choc && y >= choc.debut && y < choc.debut + choc.annees.length ? choc.annees[y - choc.debut] : null;
    let rCor = null;
    if (gauss && correl && !anneeCrise) { const t = rendementsCorreles(correl, gauss, regime); regime = t.regime; rCor = t.r; }
    for (const c of classes) {
      const m = (H.rendements[c] ?? 0) / 100, s = (H.volatilites?.[c] ?? 0) / 100;
      const rc = anneeCrise?.[c === "projet" ? "securite" : c];
      let r = rc != null ? rc / 100 : rCor && rCor[c] != null ? rCor[c] : gauss ? tirage(m, s, gauss) : m;
      // Livrets imposés (simulation fiscale) : l'impôt est pris chaque année sur les intérêts de l'épargne de sécurité
      if (c === "securite" && apres(y) && fiscF.tauxLivrets > 0 && r > 0) r *= 1 - fiscF.tauxLivrets;
      v[c] *= 1 + r - (fraisClasse[c] ?? 0);
      comptes.croitre(c, 1 + r - (fraisClasse[c] ?? 0));
    }
    // Le registre suit la performance globale (les bases ne bougent pas : tout le gain est latent)
    if (registre && totAvant > 0) echellePoches(registre, somme(v) / totAvant, false);
    // 2. Épargne de l'année (s'arrête à la retraite), corrigée du crédit et du loyer
    const facteurEp = H.epargneSuitLeSalaire ? facteur : 1;
    const actif = age < (H.ageRetraite ?? 64);
    // Retraité : ce que sa pension laisse au-delà de ses dépenses, relevé de l'inflation
    let ep = actif ? profil.epargneMensuelle * facteurEp * 12 : epargneRetraite(y, age) * 12;
    // Événements de vie : pause d'épargne (année sabbatique…)
    const evAn = evtsDe(age);
    if (evAn.some((/** @type {any} */ e) => e.type === "pause")) ep = 0;
    // Fin du crédit en cours (résidence, secondaire) ou revente : la mensualité redevient de l'épargne
    if (actif && mensualiteEx > 0 && !locatif && (y >= anneesCreditEx || (venduA != null && y >= venduA))) ep += mensualiteEx * facteurEp;
    // Après l'achat : le loyer économisé s'ajoute à l'épargne tant qu'on travaille ; le crédit reste à payer
    if (achete) ep += (actif ? loyer * 12 * indiceInflation(y) : 0) - (y < finPret ? mensAn(y) * 12 : 0) - chargesAn(y);
    // PER : versements (déjà inclus dans l'épargne) et économie d'impôt réépargnée
    if (per?.actif && age < Math.min(H.ageRetraite ?? 64, 70)) {
      const versePER = per.annuel * facteurEp;
      cumulPER += versePER;
      if (plan.per?.reinvestirEconomie) ep += ((versePER * (per.tauxEffectif ?? per.tmi)) / 100) * (apres(y) ? fiscF.perDeduction ?? 1 : 1);
    }
    // Bien loué : loyers − charges − impôt − crédit (tant qu'il court), relevés de l'inflation ; continue à la retraite
    // (échéancier réel : les intérêts baissent chaque année, l'impôt au régime réel monte, le crédit s'arrête à sa date)
    // Option « ne pas compter les loyers à la retraite » : à partir du départ, les loyers nets positifs ne servent plus à la retraite
    // (le crédit qui court encore, lui, reste à payer)
    const sansLoyers = profil.retraite?.compterLoyers === false && age >= (retraite?.age ?? H.ageRetraite ?? 64);
    const loyersNets = (/** @type {number} */ cf) => (sansLoyers && cf > 0 ? 0 : cf);
    if (locatif && venduA == null) ep += loyersNets((fluxLocatif(planT(y), profil, y)?.cashflow ?? 0));
    // Investissement locatif acquis : loyers − charges − impôt − crédit de l'année
    if (acquisL != null && acquisL >= 0 && y >= acquisL) ep += loyersNets((apres(y) ? PLF : PL)?.flux(y - acquisL).cashflow ?? 0);
    // Événements de vie : rentrées (héritage, donation, prime…) et dépenses (études, voiture, travaux…)
    for (const e of evAn) {
      const m = Math.max(0, Number(e.montant) || 0) * indiceInflation(y);
      if (e.type === "entree") ep += m;
      else if (e.type === "depense") ep -= m;
    }
    if (ep < 0) {
      // À la retraite, ce que la pension laisse au-delà du revenu voulu paie d'abord (l'épargne d'un retraité est déjà dans ep)
      const surplus = retraite && age >= retraite.age
        ? 12 * Math.max(0, (age >= (retraite.agePension ?? 0) ? retraite.pension ?? 0 : 0) - (retraite.revenu ?? 0) - (retraite.epargne ?? 0)) * indiceInflation(y) : 0;
      const aPrendre = Math.max(0, -ep - surplus);
      // Dépense plus grande que l'épargne de l'année : prise sur les placements au prorata
      const tot = somme(v), out = Math.min(tot, aPrendre);
      if (tot > 0) { const k = (tot - out) / tot; for (const c of classes) { v[c] *= k; base[c] *= k; } if (registre) echellePoches(registre, k, true); }
      if (retraite && age >= retraite.age && aPrendre - out > 1) point.insuffisant = true;
      verse -= out; ep = 0;
    }
    v.securite += ep;
    verse += ep;
    if (ep > 0) { base.securite += ep; if (registre) registre.livrets.valeur += ep; }
    // Intéressement et participation placés sur l'épargne salariale (en bourse), nets de CSG et CRDS : c'est ton argent
    if (actif && interAn > 0) {
      const it = interAn * facteurEp * (1 - (plan.abondement?.prelevements ?? 9.7) / 100);
      v.bourse += it; base.bourse += it; verse += it;
    }
    // Abondement de l'employeur : argent offert, placé en bourse tant qu'on travaille (pas compté dans « l'argent mis »)
    if (actif && per?.abondement?.abondementAn > 0) {
      const ab = per.abondement.abondementAn * (1 - (plan.abondement?.prelevements ?? 9.7) / 100);
      v.bourse += ab; base.bourse += ab;
    }
    // Retraite : on se verse le revenu voulu (en euros d'aujourd'hui, donc relevé de l'inflation),
    // pris dans l'ordre fiscalement optimal du registre (planifierRetraits) ; impôt sur les gains vendus compris
    if (retraite && age >= retraite.age) {
      const net = 12 * besoinA(retraite, age) * indiceInflation(y);
      if (!registre) ({ registre, meta: metaAutres } = registreRetraite(planT(y), profil, v, base, cumulPER, y, comptes));
      // Filet de sécurité : le registre doit rester égal au total des classes (événements, rééquilibrage)
      let ecart = Math.abs(totalRegistre(registre) - somme(v));
      if (ecart > 1) recalerRegistre(registre, somme(v));
      majTauxAutres(registre, metaAutres ?? {}, planT(y), profil, y, tauxDe(planT(y), y));
      registre.av.ancien8 = an0 + y - ouvAV >= 8;
      registre.pea.ancien5 = an0 + y - ouvPEA >= 5;
      const ff = foyerFiscalDans(profil, y), indexation = indiceInflation(y);
      const pensionAn = age >= (retraite.agePension ?? 0) ? 12 * (retraite.pension ?? 0) * indexation : 0;
      const ctx = {
        parts: ff.parts, partsBase: ff.partsBase, isole: ff.isole, indexation, couple: !!profil.marie,
        revenuImposableAutre: revenuImposablePension(pensionImposable(pensionAn), { pensionnes: profil.couple && profil.marie ? 2 : 1, indexation }),
        anneesRestantesPER: Math.max(1, 85 - age), reserveLivrets: net / 2, garderOr, prelevements: prelevementsAn(y), ordreEtape3: retraite.ordreEtape3 === "ctoDabord" ? "ctoDabord" : "peaDabord",
        reserveTransmissionAV: reserveAVTransmissible(profil),
      };
      const res = planifierRetraits(registre, net, ctx, strategie);
      registre = res.registre;
      if (res.insuffisant) point.insuffisant = true;
      // Sortie des classes : brut retiré moins le surplus réinvesti. L'or physique est gardé (pour la transmission) :
      // on vend d'abord le reste, l'or seulement en dernier recours
      const ordre = garderOr ? [classes.filter((c) => c !== "or"), ["or"]] : [classes];
      let reste = Math.max(0, res.brut - res.surplus);
      for (const groupe of ordre) {
        const tot = groupe.reduce((s2, c) => s2 + v[c], 0);
        if (reste <= 0 || tot <= 0) continue;
        const pris = Math.min(tot, reste), k = (tot - pris) / tot;
        for (const c of groupe) { v[c] *= k; base[c] *= k; }
        verse -= pris; reste -= pris;
      }
      cumulPER = registre.per.versementsDeduits;
      const ecart2 = Math.abs(totalRegistre(registre) - somme(v));
      if (ecart2 > 1) recalerRegistre(registre, somme(v));
      if (detail) {
        point.ecartRegistre = Math.max(ecart, ecart2);
        point.retraits = res.retraits; point.impotRetraits = res.impots; point.brutRetraits = res.brut;
        point.avAvant70 = registre.av.avant70.valeur;
        // Part du patrimoine emportée par les impôts dus au décès sur les gains latents (hors droits de succession : voir droitsSuccession*)
        const totalFin = totalRegistre(registre);
        point.tauxDeces = totalFin > 0 ? impotsAuDeces(registre, prelevementsAn(y)) / totalFin : 0;
        // Avant-dernier exercice : copie du registre après retraits, rattachée au dernier point (droitsPlacementsFinaux la remet à l'échelle de son `financier`)
        if (y === nb - 1) registreFinal = JSON.parse(JSON.stringify(registre));
      }
    }
    // 3. Crédit et valeur du bien
    if (achete && y < finPret) {
      const i = plan.achatRP.tauxCredit / 100 / 12;
      if (achat.restantDu) dette = achat.restantDu(y - achat.annees);
      else dette = i === 0 ? Math.max(0, dette - credit * 12) : Math.max(0, dette * Math.pow(1 + i, 12) - (credit * (Math.pow(1 + i, 12) - 1)) / i);
      if (y + 1 >= finPret) dette = 0;
    }
    bien *= 1 + (H.valorisationImmobiliere ?? 0) / 100;
    bienEx *= 1 + (H.valorisationImmobiliere ?? 0) / 100;
    if (PL && acquisL != null && acquisL >= 0 && y >= acquisL) { bienL = PL.valeur(y - acquisL + 1); detteL = PL.ech.restant(y - acquisL); }
    if (venduA == null) detteEx = resteDuEx(y + 1);

    // 4. Rééquilibrage vers la cible du plan pour l'année suivante
    const total = somme(v);
    if (total <= 0) { for (const c of classes) { v[c] = 0; base[c] = 0; } continue; }
    let objectifApport = null;
    if (achat && !achete && y + 1 < achat.annees + 1) {
      const k = achat.annees - (y + 1);
      const futur = achat.epargneApport * 12 * k;
      objectifApport = { montant: Math.max(0, achat.apportRequis - (achat.aide ?? 0) - futur), horizonAnnees: k, imperatif: achat.imperatif };
    }
    // Panique : tout vendre après la 1re année de crise, rester sur le livret 2 ans, puis revenir au plan
    const dp = choc ? choc.debut + (choc.decalagePanique ?? 0) : 0;
    const enPanique = choc?.panique && y >= dp && y < dp + 2;
    let cible = enPanique ? Object.fromEntries(classes.map((c) => [c, c === "securite" ? total : 0]))
      : allocationCible(plan, { ...profil, age: age + 1, capital: total, objectifApport, planchers: {}, precautionDetenue: v.securite }, { rapide: true }).alloc;
    // Or physique : jamais vendu pour rééquilibrer (règle du plan) ; le surplus reste, les autres classes sont réduites d'autant
    if (garderOr && !enPanique && (cible.or ?? 0) < v.or) {
      cible = { ...cible };
      const surplus = v.or - (cible.or ?? 0), autres = classes.filter((c) => c !== "or").reduce((s2, c) => s2 + (cible[c] ?? 0), 0);
      if (autres > 0) { const k = Math.max(0, autres - surplus) / autres; for (const c of classes) if (c !== "or") cible[c] = (cible[c] ?? 0) * k; }
      cible.or = v.or;
    }
    // Impôt des ventes, pris sur la cible au prorata (l'or gardé n'est pas touché). À partir de la retraite, le registre garde tout le gain
    // latent et l'impose au retrait : le compter ici aussi le ferait payer deux fois.
    const impotVentes = registre ? 0 : impotsReequilibrage(planT(y), v, base, cible, profil, tauxDe(planT(y), y), comptes, y);
    if (impotVentes > 0) {
      const gardee = garderOr ? cible.or ?? 0 : 0, k = total - gardee > 0 ? Math.max(0, 1 - impotVentes / (total - gardee)) : 1;
      cible = Object.fromEntries(classes.map((c) => [c, (cible[c] ?? 0) * (garderOr && c === "or" ? 1 : k)]));
      if (detail) point.impotReequilibrage = impotVentes;
    }
    for (const c of classes) {
      const avant = v[c], apres = cible[c] ?? 0;
      if (apres < avant) base[c] = avant > 0 ? base[c] * (apres / avant) : 0;
      else base[c] += apres - avant;
      v[c] = apres;
      // SCPI achetées : frais d'entrée et mois sans loyer (délai de jouissance), perdus dès l'achat
      if (c === "scpi" && apres > avant) v[c] -= (apres - avant) * fraisScpi;
    }
    if (registre) echellePoches(registre, somme(v) / total, false);
    comptes.borner(v);
  }
  return points;
}

// ------------------------------------------------------------- situation future
// « Et si j'avais 30 ans ? » : la situation estimée à un âge futur, en
// supposant que le plan a été suivi d'ici là (scénario central). Le capital,
// le salaire et l'épargne peuvent être remplacés par des valeurs choisies.
/** @param {Plan} plan @param {ProfilMoteur} profilSaisi @param {any} f */
export function situationFuture(plan, profilSaisi, f) {
  const base = normaliserFoyer(plan, profilSaisi);
  const agePers = base.agePrincipal ?? base.age;
  const n = Math.max(0, Math.round((f.age ?? agePers) - agePers));
  const H = plan.hypotheses;
  const per = analyser(plan, base).per;
  const central = simuler(plan, base, { achat: null, detail: true, per });
  const pt = central[Math.min(n, central.length - 1)];
  const croissance = facteurSalaire(plan, base, n);
  const capitalEstime = pt.financier;
  const capital = f.capital > 0 ? f.capital : capitalEstime;
  const classes = Object.fromEntries(Object.entries(pt.classes).map(([c, x]) => [c, capitalEstime > 0 ? (x * capital) / capitalEstime : 0]));
  const aujourdHui = `${new Date().getFullYear()}-${String(new Date().getMonth() + 1).padStart(2, "0")}`;
  const futur = {
    ...base,
    age: base.age + n, agePrincipal: agePers + n, ageEmprunteur: (base.ageEmprunteur ?? base.age) + n,
    ...(base.couple ? { ageConjoint: base.ageConjoint + n } : {}),
    salaireNetMensuel: f.salaire > 0 ? f.salaire : base.salaireNetMensuel * croissance,
    epargneMensuelle: f.epargne > 0 ? f.epargne : base.epargneMensuelle * (H.epargneSuitLeSalaire ? croissance : 1),
    depensesMensuelles: (base.depensesMensuelles ?? 0) * croissance,
    salaireDans10Ans: null, hausseSalaire10: null, jeune: [agePers, base.couple ? base.ageConjoint : 99].some((a) => a + n <= 25), nbJeunes: [agePers, base.couple ? base.ageConjoint : 99].filter((a) => a + n <= 25).length,
  };
  // Comptes : là où le plan aurait placé ce capital
  const lignes = repartirEnEnveloppes(plan, classes, {}, { ...futur, pea: { ...base.pea, versements: 0, exact: true } });
  const placements = /** @type {Record<string, any>} */ ({});
  for (const l of lignes) if (l.enveloppe) placements[l.enveloppe] = (placements[l.enveloppe] ?? 0) + l.montant;
  futur.placements = placements;
  if ((placements.pea ?? 0) > 0) futur.pea = { ...base.pea, ouvert: true, dateOuverture: base.pea?.ouvert ? base.pea.dateOuverture : aujourdHui, versements: Math.min(placements.pea, (plan.enveloppes.pea?.plafond ?? Infinity) * (base.personnes ?? 1)) };
  futur.peaPrincipal = futur.pea;
  if ((placements.assuranceVie ?? 0) + (placements.assuranceVieUC ?? 0) > 0 && !base.assuranceVie?.dateOuverture) futur.assuranceVie = { type: base.assuranceVie?.type || "Contrat en ligne (gestion libre)", dateOuverture: aujourdHui };
  let achatAvant = false;
  if (base.projetRP?.actif && base.projetRP.imperatif) {
    const h = (base.projetRP.horizonAnnees ?? 0) - n;
    if (h < 0) { achatAvant = true; futur.projetRP = { ...base.projetRP, actif: false }; }
    else futur.projetRP = { ...base.projetRP, horizonAnnees: h };
  }
  return { profil: futur, annees: n, capitalEstime, capital, achatAvant, estime: { capital: !(f.capital > 0), salaire: !(f.salaire > 0), epargne: !(f.epargne > 0) } };
}

const quantile = (/** @type {number[]} */ tri, /** @type {number} */ q) => {
  const pos = (tri.length - 1) * q, b = Math.floor(pos), r = pos - b;
  return tri[b + 1] !== undefined ? tri[b] + r * (tri[b + 1] - tri[b]) : tri[b];
};

/** Revenu voulu à la retraite quand il n'est pas saisi : les dépenses actuelles d'un retraité, sinon une part des salaires du foyer
 * (arrondie à 50 €), sinon la valeur du plan. @param {Plan} plan @param {ProfilMoteur} profil profil ramené au foyer */
export function revenuRetraiteDefaut(plan, profil) {
  const R = plan.retraite ?? {}, dep = Number(profil.depensesMensuelles) || 0, salaire = Number(profil.salaireNetMensuel) || 0;
  if (profil.statutPro === "retraite") return dep > 0 ? dep : R.revenuMensuelDefaut ?? 0;
  return salaire > 0 ? Math.max(50, Math.round((salaire * (R.partSalaireDefaut ?? 75)) / 100 / 50) * 50) : R.revenuMensuelDefaut ?? 0;
}

// Paramètres de la retraite par capitalisation pour un profil
/** @param {Plan} plan @param {ProfilMoteur} profil */
export function parametresRetraite(plan, profil) {
  const R = plan.retraite ?? {}, H = plan.hypotheses;
  const ageLegal = H.ageRetraite ?? 64;
  // Retraite déjà commencée : la personne s'est déclarée retraitée, ou son âge dépasse l'âge légal. Elle part d'aujourd'hui.
  // Un départ choisi plus tard (jusqu'à ageDepartMax) : encore en activité jusque-là.
  const choisi = Math.min(R.ageDepartMax ?? 70, Number(profil.retraite?.ageDepart) || 0);
  const ageAuj = Math.ceil(profil.age ?? 0), retraite = profil.statutPro === "retraite", commencee = retraite || (ageAuj > ageLegal && !(choisi > ageAuj));
  const defaut = revenuRetraiteDefaut(plan, profil);
  const revenu = Math.max(0, Number(profil.retraite?.revenu) > 0 ? Number(profil.retraite.revenu) : defaut);
  const pension = Math.max(0, Number(profil.retraite?.pension) || R.pensionDefaut || 0);
  // Le revenu est versé jusqu'à 94 ans, et pendant au moins 5 ans quand on a déjà dépassé cet âge ou presque
  const ageFin = Math.max(ageLegal + (R.dureeAnnees ?? 30), commencee ? ageAuj + 5 : 0);
  const age = commencee ? ageAuj : choisi > 0 ? Math.max(Math.round(choisi), Math.ceil(profil.agePrincipal ?? profil.age ?? 0)) : ageLegal;
  // La retraite publique n'est versée qu'à partir de son âge (âge légal public par défaut), même si l'on s'arrête avant
  const agePensionSaisi = Number(profil.retraite?.agePension) || plan.retraitePublique?.ageLegal || ageLegal;
  const agePension = retraite || (commencee && agePensionSaisi <= (profil.agePrincipal ?? ageAuj)) ? age : Math.max(age, agePensionSaisi);
  // Retraité dont la pension dépasse les dépenses : il continue d'épargner la différence, sans dépasser l'épargne qu'il a saisie
  const epargne = retraite ? Math.max(0, Math.min(Number(profil.epargneMensuelle) || 0, pension - revenu)) : 0;
  return { age, ageLegal, ageFin, duree: ageFin - age, revenu, pension, agePension, besoin: Math.max(0, revenu - pension), anticipe: age < ageLegal && !commencee, commencee, epargne };
}
// Plan dont l'âge de fin d'activité est celui du départ choisi, projeté jusqu'à 94 ans
/** @param {Plan} plan @param {number} age @param {number} ageFin */
function planDepart(plan, age, ageFin) {
  const H = plan.hypotheses;
  return { ...plan, hypotheses: { ...H, ageRetraite: age, ageFinProjection: Math.max(H.ageFinProjection ?? 70, ageFin) } };
}

// Droits de succession attribuables aux placements au dernier point d'une trajectoire (euros constants, succession.js) ;
// null si le profil manque ou si le registre final est indisponible alors qu'il reste du patrimoine.
/** @param {ProfilMoteur} profil @param {any} f @param {(pt: any) => number} defl */
function droitsPlacementsFinaux(profil, f, defl) {
  if (!profil || !f) return null;
  if (!f.registreFinal) return f.financier <= 1 ? 0 : null; // patrimoine épuisé : rien à transmettre
  try {
    const an = new Date().getFullYear() + (f.annees ?? 0);
    // Le registre copié date de l'exercice précédent (état après retraits, avant la dernière revalorisation) : on le met à l'échelle
    // du dernier point (f.financier), puis en euros constants. totalRegistre compte les mêmes poches que `financier` (écart < 1 €).
    const total = totalRegistre(f.registreFinal);
    const echelle = (total > 0 ? f.financier / total : 1) / defl(f);
    return droitsSurRegistre(profil, f.registreFinal, { annee: an, ageDefunt: (profil.agePrincipal ?? profil.age) + (f.annees ?? 0), echelle }).droitsPlacements;
  } catch (e) { return null; }
}

// Choix de l'ordre de l'étape 3 (PEA d'abord ou compte-titres d'abord) par anticipation : on simule les deux ordres sur le
// scénario central (rendements moyens) et on retient le meilleur. Le choix se fait UNE fois, sur ce scénario, et non à
// chaque tirage Monte-Carlo : un look-ahead par tirage donnerait à chaque chemin la connaissance de son propre avenir
// (biais d'anticipation) et surestimerait la robustesse du plan. Les tirages héritent de l'ordre retenu.
// Critères : 1) âge d'épuisement le plus tardif (jamais = meilleur) ; 2) patrimoine final net des impôts dus au décès ET des droits de
// succession (succession.js), en euros réels : calculé seulement à égalité d'âge d'épuisement, droits = 0 si indisponibles pour l'un des deux ; 3) impôts de retraits cumulés (réels) les plus faibles ; égalité complète : 'peaDabord'.
/** @param {Plan} plan @param {ProfilMoteur} profil
 * @param {{ achat: any, per: any, retraite: any, fiscF?: any, infl?: number, iR?: number }} options */
function choisirOrdre(plan, profil, { achat, per, retraite, fiscF = null, infl = 0, iR = 0 }) {
  const evaluerOrdre = (/** @type {any} */ ordre) => {
    const points = simuler(plan, profil, { achat, detail: true, per, retraite: { ...retraite, ordreEtape3: ordre }, fiscF });
    const defl = (/** @type {any} */ pt) => Math.pow(1 + infl, pt?.annees ?? 0);
    const ageEpuisement = points.find((pt) => pt.age >= retraite.age && pt.insuffisant)?.age ?? null;
    const dernier = points[points.length - 1];
    const dernierTaux = [...points].reverse().find((pt) => pt.tauxDeces != null)?.tauxDeces ?? 0;
    const netFinalReel = (dernier.financier * (1 - dernierTaux)) / defl(dernier);
    const impotsReels = points.reduce((t, pt) => (pt.age >= retraite.age && pt.impotRetraits != null ? t + pt.impotRetraits / defl(pt) : t), 0);
    return { ordre, points, ageEpuisement, netFinalReel, impotsReels, defl, netApresDroits: /** @type {number | null} */ (null) };
  };
  const a = evaluerOrdre("peaDabord"), b = evaluerOrdre("ctoDabord");
  // Net après droits des deux candidats (une seule fois, et seulement si le critère est atteint)
  const evaluerDroits = () => {
    if (a.netApresDroits != null) return;
    const da = droitsPlacementsFinaux(profil, a.points[a.points.length - 1], a.defl), db = droitsPlacementsFinaux(profil, b.points[b.points.length - 1], b.defl);
    const ok = da != null && db != null;
    a.netApresDroits = a.netFinalReel - (ok ? da : 0); b.netApresDroits = b.netFinalReel - (ok ? db : 0);
  };
  const meilleur = (/** @type {any} */ x, /** @type {any} */ y) => {
    if (x.ageEpuisement !== y.ageEpuisement) {
      if (x.ageEpuisement == null) return true;
      if (y.ageEpuisement == null) return false;
      return x.ageEpuisement > y.ageEpuisement;
    }
    evaluerDroits();
    if (Math.abs(x.netApresDroits - y.netApresDroits) > 1) return x.netApresDroits > y.netApresDroits;
    if (Math.abs(x.impotsReels - y.impotsReels) > 1) return x.impotsReels < y.impotsReels;
    return false;
  };
  const retenu = meilleur(b, a) ? b : a, autre = retenu === a ? b : a;
  return {
    ordre: retenu.ordre, points: retenu.points,
    autre: { ordre: autre.ordre, ageEpuisement: autre.ageEpuisement, netFinalReel: autre.netFinalReel, netApresDroits: autre.netApresDroits },
    netFinalReel: retenu.netFinalReel, netApresDroits: retenu.netApresDroits, ageEpuisement: retenu.ageEpuisement,
    // Écart sur le critère qui a départagé : net après droits si les deux ordres durent aussi longtemps, sinon net hors droits
    gainOrdreReel: retenu.netApresDroits != null ? retenu.netApresDroits - (autre.netApresDroits ?? 0) : retenu.netFinalReel - autre.netFinalReel,
  };
}

// Comparaison ordre optimal / retrait au prorata, sur les années de retraite où aucun des deux n'est à court d'argent
/** @param {Point[]} central @param {Point[]} prorata @param {number} iR @param {string} strategie
 * @param {any} [choix] @param {ProfilMoteur | null} [profil] */
function comparerDecumulation(central, prorata, iR, strategie, infl = 0, choix = null, profil = null) {
  const defl = (/** @type {any} */ pt) => Math.pow(1 + infl, pt?.annees ?? 0);
  let impotsOptimise = 0, impotsProrata = 0, impotsOptimiseReel = 0, impotsProrataReel = 0, anneesComparees = 0;
  for (let i = iR; i < central.length; i++) {
    const a = central[i], b = prorata[i];
    if (!a?.retraits || !b?.retraits || a.insuffisant || b.insuffisant) continue;
    impotsOptimise += a.impotRetraits; impotsProrata += b.impotRetraits;
    impotsOptimiseReel += a.impotRetraits / defl(a); impotsProrataReel += b.impotRetraits / defl(b);
    anneesComparees++;
  }
  const epuise = (/** @type {Point[]} */ pts) => pts.find((/** @type {any} */ p, /** @type {number} */ i) => i >= iR && p.insuffisant)?.age ?? null;
  const exemples = [0, 5, 10].map((o) => central[iR + o]).filter((p) => p?.retraits)
    .map((p) => ({ age: p.age, annees: p.annees, brut: p.brutRetraits, impots: p.impotRetraits, retraits: p.retraits.map((/** @type {any} */ r) => ({ ...r })) }));
  const fa = central[central.length - 1], fb = prorata[prorata.length - 1];
  const patrimoineFinalOptimiseReel = fa.financier / defl(fa), patrimoineFinalProrataReel = fb.financier / defl(fb);
  const netReel = (/** @type {Point[]} */ pts, /** @type {any} */ f) => {
    const taux = [...pts].reverse().find((pt) => pt.tauxDeces != null)?.tauxDeces ?? 0;
    return (f.financier * (1 - taux)) / defl(f);
  };
  const patrimoineFinalNetReel = netReel(central, fa), patrimoineFinalNetProrataReel = netReel(prorata, fb);
  // Droits de succession estimés sur le registre final (euros constants, scénario central ; succession.js). Ils s'ajoutent aux
  // champs existants : patrimoineFinalNetReel reste « hors droits de succession », patrimoineFinalNetApresDroitsReel = net − droits.
  // `droitsSuccession*` = part des droits attribuable aux placements (la résidence principale n'y est pas imputée) ; null sans registre.
  const droitsDe = (/** @type {Point[]} */ pts, /** @type {any} */ f) => (profil ? droitsPlacementsFinaux(profil, f, defl) : null);
  const droitsSuccessionOptimise = droitsDe(central, fa), droitsSuccessionProrata = droitsDe(prorata, fb);
  const apresDroits = (/** @type {number} */ net, /** @type {number | null} */ d) => (d == null ? null : net - d);
  return {
    ordreEtape3: choix?.ordre ?? "peaDabord", gainOrdreReel: choix?.gainOrdreReel ?? 0, gainOrdreApresDroits: choix?.netApresDroits != null, ageEpuisementAutreOrdre: choix?.autre?.ageEpuisement ?? null,
    droitsSuccessionOptimise, droitsSuccessionProrata,
    patrimoineFinalNetApresDroitsReel: apresDroits(patrimoineFinalNetReel, droitsSuccessionOptimise), patrimoineFinalNetApresDroitsProrataReel: apresDroits(patrimoineFinalNetProrataReel, droitsSuccessionProrata),
    patrimoineFinalNetReel, patrimoineFinalNetProrataReel, gainPatrimoineNetReel: patrimoineFinalNetReel - patrimoineFinalNetProrataReel,
    strategie, impotsOptimise, impotsProrata, economie: impotsProrata - impotsOptimise, anneesComparees,
    impotsOptimiseReel, impotsProrataReel, economieReel: impotsProrataReel - impotsOptimiseReel,
    patrimoineFinalOptimiseReel, patrimoineFinalProrataReel, gainPatrimoineReel: patrimoineFinalOptimiseReel - patrimoineFinalProrataReel, ageFinal: fa.age,
    ageEpuisementOptimise: epuise(central), ageEpuisementProrata: epuise(prorata),
    patrimoineFinalOptimise: central[central.length - 1].financier, patrimoineFinalProrata: prorata[prorata.length - 1].financier,
    avAvant70Final: [...central].reverse().find((pt) => pt.avAvant70 != null)?.avAvant70 ?? 0, exemples,
  };
}

/** Charges du logement acheté (taxe foncière, copropriété, entretien) encore dues à la retraite, par mois, en euros d'aujourd'hui.
 * @param {Point[]} central @param {number} iR @param {number} infl */
const chargesALaRetraite = (central, iR, infl) => { const i = central.findIndex((p, k) => k >= iR && p.chargesLogement > 0); return i < 0 ? 0 : central[i].chargesLogement / Math.pow(1 + infl, i); };
/** Âge où les placements tombent à zéro entre l'achat et la retraite (scénario central), ou null.
 * @param {Point[]} central @param {number} iR */
function videApresAchat(central, iR) {
  const a = central.findIndex((p) => p.evenement === "achat");
  return a < 0 ? null : central.find((p, k) => k > a && (iR < 0 || k < iR) && p.financier <= 0.5)?.age ?? null;
}

// Scénario central et hypothèses de retraite : base commune à projeter() et projeterCentral(),
// pour que le central soit strictement le même avec ou sans tirages au hasard.
/** @param {Plan} planSaisi @param {ProfilMoteur} profilSaisi */
function centralEtRetraite(planSaisi, profilSaisi, { inclureAchat = true, prolonger = true, fiscF = null } = {}) {
  const profil = normaliserFoyer(planSaisi, profilSaisi);
  const PR = parametresRetraite(planSaisi, profil);
  // La projection va jusqu'à la fin de la retraite (94 ans) ; l'activité s'arrête à l'âge de départ choisi
  const plan = prolonger ? planDepart(planSaisi, PR.age, PR.ageFin) : { ...planSaisi, hypotheses: { ...planSaisi.hypotheses, ageRetraite: PR.age } };
  const achat = inclureAchat ? achatPourProjection(plan, profil) : null;
  const per = analyser(plan, profil).per;
  const iR = PR.age - profil.age;
  // Retraits : ordre fiscalement optimal choisi par `profil.retraite.priorite` (transmettre / consommer)
  const strategie = STRATEGIES_DECUMULATION.includes(profil.retraite?.priorite) ? profil.retraite.priorite : "transmettre";
  const infl = (plan.hypotheses.inflation ?? 0) / 100;
  const base = { age: PR.age, revenu: PR.revenu, pension: PR.pension, agePension: PR.agePension, epargne: PR.epargne, strategie };
  const choix = choisirOrdre(plan, profil, { achat, per, retraite: base, fiscF, infl, iR });
  const retraite = { ...base, ordreEtape3: choix.ordre };
  const central = choix.points;
  const decumulation = iR >= 0 && iR < central.length - 1
    ? comparerDecumulation(central, simuler(plan, profil, { achat, detail: true, per, retraite: { ...retraite, strategie: "prorata" }, fiscF }), iR, strategie, infl, choix, profil)
    : null;
  return { profil, PR, plan, achat, per, iR, retraite, central, decumulation };
}

export const SIMULATIONS_MAX = 2000; // au-delà, le calcul serait trop long sur un téléphone
// `legere` (niveau Débutant) : mêmes tirages (même graine, même nombre) donc même probaDure, mais sans l'éventail
// ni le détail « après impôts » ni la recherche des revenus possibles ; `eventail` vaut alors null.
// `tirages` : nombre de scénarios imposé (recherches rapides ; sans lui, celui du plan).
/** @param {Plan} planSaisi @param {ProfilMoteur} profilSaisi */
export function projeter(planSaisi, profilSaisi, { inclureAchat = true, prolonger = true, analyseRetraite = true, fiscF = null, legere = false, tirages = null } = {}) {
  const { profil, PR, plan, achat, per, iR, retraite, central, decumulation } = centralEtRetraite(planSaisi, profilSaisi, { inclureAchat, prolonger, fiscF });
  const n = Math.max(50, Math.min(SIMULATIONS_MAX, tirages ?? plan.hypotheses.simulations ?? 500));
  const gauss = generateur(20261111);
  const correl = preparerCorrelations(plan.hypotheses);
  /** @type {Point[][]} */
  const chemins = [];
  const ansImpots = legere ? null : new Set(central.map((p, i) => i).filter((i) => i % 5 === 0 || i === iR || i === central.length - 1 || central[i].evenement === "achat"));
  for (let k = 0; k < n; k++) chemins.push(simuler(plan, profil, { achat, gauss, per, retraite, ansImpots, fiscF, correl }));
  const eventail = legere ? null : central.map((p, i) => {
    const vals = chemins.map((c) => c[i].financier).sort((a, b) => a - b);
    const gagnants = chemins.filter((c) => c[i].financier >= c[i].verse).length;
    const e = { age: p.age, p10: quantile(vals, 0.1), p50: quantile(vals, 0.5), p90: quantile(vals, 0.9), probaGain: gagnants / n };
    if (ansImpots?.has(i)) {
      // Après impôts : chaque scénario avec son propre impôt, puis les quantiles de ce résultat
      const apres = chemins.map((c) => ({ a: c[i].financier - (c[i].impot ?? 0), t: c[i].impot ?? 0 })).sort((x, y) => x.a - y.a);
      const q = (/** @type {number} */ k) => apres[Math.round(k * (apres.length - 1))];
      Object.assign(e, { a10: q(0.1).a, t10: q(0.1).t, a50: q(0.5).a, t50: q(0.5).t, a90: q(0.9).a, t90: q(0.9).t });
    }
    return e;
  });
  const achatsRates = achat ? chemins.filter((c) => c.some((p) => p.evenement === "achat-impossible")).length : 0;
  // Retraite : chances que l'argent dure jusqu'au bout, et revenus possibles (scénario central)
  let ret = null;
  if (iR >= 0 && iR < central.length - 1) {
    const dernier = central.length - 1;
    const infl = (plan.hypotheses.inflation ?? 0) / 100;
    const reel = (/** @type {number} */ v, /** @type {number} */ i) => v / Math.pow(1 + infl, i);
    const tient = chemins.filter((c) => !manqueDans(c)).length / n;
    const transmet = chemins.filter((c) => c[iR].financier > 0 && reel(c[dernier].financier, dernier) >= reel(c[iR].financier, iR)).length / n;
    let preserve = null, consomme = null;
    if (analyseRetraite && !legere) {
      const essai = (/** @type {number} */ revenu) => simuler(plan, profil, { achat, per, retraite: { ...retraite, revenu }, fiscF });
      const chercher = (/** @type {(pts: Point[]) => boolean} */ ok) => { let bas = 0, haut = 50000; for (let k = 0; k < 24; k++) { const m = (bas + haut) / 2; if (ok(essai(m))) bas = m; else haut = m; } return bas; };
      preserve = chercher((/** @type {Point[]} */ pts) => reel(pts[dernier].financier, dernier) >= reel(pts[iR].financier, iR));
      consomme = chercher((/** @type {Point[]} */ pts) => !manqueDans(pts));
    }
    ret = { ...PR, iR, dernier, chargesLogement: chargesALaRetraite(central, iR, infl), probaDure: tient, probaTransmet: transmet,
      revenuPreserve: preserve, revenuConsomme: consomme,
      epuiseA: central.find((p, i) => i > iR && p.financier <= 0.5)?.age ?? null, manqueA: manqueDans(central)?.age ?? null };
  }
  return { central, eventail, achat, per, simulations: n, achatsRates, achatVide: videApresAchat(central, iR), retraite: ret, decumulation };
}

// Scénario central seulement (sans tirages au hasard) : rapide, pour classer plusieurs hypothèses fiscales
// et pour le niveau Débutant. Même `central`, `achat`, `per` et hypothèses de retraite que projeter() ;
// seules les mesures issues des tirages (probaDure, probaTransmet, revenus possibles) restent à null.
/** @param {Plan} planSaisi @param {ProfilMoteur} profilSaisi */
export function projeterCentral(planSaisi, profilSaisi, { inclureAchat = true, fiscF = null } = {}) {
  const { PR, achat, per, iR, central, decumulation } = centralEtRetraite(planSaisi, profilSaisi, { inclureAchat, fiscF });
  const dernier = central.length - 1;
  const ret = iR >= 0 && iR < dernier
    ? { ...PR, iR, dernier, chargesLogement: chargesALaRetraite(central, iR, (planSaisi.hypotheses.inflation ?? 0) / 100), probaDure: null, probaTransmet: null, revenuPreserve: null, revenuConsomme: null,
        epuiseA: central.find((p, i) => i > iR && p.financier <= 0.5)?.age ?? null, manqueA: manqueDans(central)?.age ?? null }
    : null;
  return { central, iR, dernier, achat, per, eventail: null, simulations: 0, achatsRates: 0, achatVide: videApresAchat(central, iR), retraite: ret, decumulation };
}

// Capital nécessaire à l'âge d'arrêt pour que l'argent dure jusqu'à la fin (scénario central, rendements moyens) :
// le capital de départ est multiplié par un facteur, cherché par dichotomie sur le même moteur que le reste.
// Retourne { capital, facteur } en euros de l'époque (à déflater comme le capital projeté), ou null si non défini.
/** @param {Plan} planSaisi @param {ProfilMoteur} profilSaisi */
export function capitalNecessaire(planSaisi, profilSaisi, { inclureAchat = true } = {}) {
  const { profil, plan, achat, per, iR, retraite, central } = centralEtRetraite(planSaisi, profilSaisi, { inclureAchat });
  const dernier = central.length - 1;
  if (!(iR >= 0 && iR < dernier) || !(central[iR].financier > 0)) return null;
  const dure = (/** @type {number} */ f) => !manqueDans(simuler(plan, profil, { achat, per, retraite: { ...retraite, facteurCapital: f } }));
  let bas = 0, haut = 1;
  while (!dure(haut)) { bas = haut; haut *= 2; if (haut > 64) return null; }
  for (let k = 0; k < 22; k++) { const m = (bas + haut) / 2; if (dure(m)) haut = m; else bas = m; }
  return { capital: central[iR].financier * haut, facteur: haut };
}

// Liberté financière (règle des 4 %) : capital de 25 fois les besoins annuels, âge où le capital placé l'atteint (« fire »)
// et âge « Coast FIRE » à partir duquel on pourrait ne plus rien épargner. Fonction pure : sert à l'onglet Retraite,
// au panneau « Liberté financière » de la Trajectoire et à la tuile du niveau Débutant (mêmes valeurs partout).
// `alloc` : allocation en euros par classe (pour le rendement moyen du portefeuille) ; sans elle, 5 % par défaut.
/** @param {any} r @param {any} H */
export function libertePatrimoine(r, H, alloc = {}) {
  const R = r?.retraite, C = r?.central;
  if (!R || !C?.length) return null;
  const infl = (H.inflation ?? 0) / 100;
  // Les charges du logement acheté s'ajoutent au revenu voulu : la projection les fait payer aussi
  const besoinAn = Math.max(0, R.revenu + (R.chargesLogement ?? 0) - (R.pension > 0 ? R.pension : 0)) * 12;
  const objectif = besoinAn * 25;
  const tot = Object.values(alloc).reduce((t, x) => t + x, 0);
  const rNom = tot > 0 ? Object.entries(alloc).reduce((t, [c, m]) => t + (m * (H.rendements?.[c] ?? 0)) / 100, 0) / tot : 0.05;
  const rr = Math.max(0.005, (1 + rNom) / (1 + infl) - 1); // rendement réel moyen du portefeuille
  const reel = (/** @type {any} */ p, /** @type {number} */ i) => p.financier / Math.pow(1 + infl, i);
  const ageR = R.age;
  let coast = null, fire = null;
  for (let i = 0; i < C.length; i++) {
    const p = C[i]; if (p.age > ageR) break;
    const v = reel(p, i);
    // Atteint, et gardé jusqu'à la retraite : un achat à venir peut vider un capital suffisant aujourd'hui
    if (v * Math.pow(1 + rr, ageR - p.age) >= objectif) coast ??= { age: p.age, v }; else coast = null;
    if (v >= objectif) fire ??= { age: p.age, v }; else fire = null;
  }
  // « couverte » : la retraite publique suffit, et l'argent ne manque pas avant qu'elle commence ou qu'un crédit finisse
  return { besoinAn, objectif, rr, coast, fire, ageR, v0: reel(C[0], 0), couverte: !(objectif > 0) && R.manqueA == null };
}

// Mois de dépenses couverts par l'épargne de précaution (livrets), ou null si les dépenses sont inconnues
/** @param {Montants} placements @param {number} depensesMensuelles */
export function moisPrecaution(placements, depensesMensuelles) {
  const dep = Number(depensesMensuelles) || 0;
  return dep > 0 ? totalGroupe(placements, "livrets") / dep : null;
}

// Prévision de référence pour le suivi : valeurs annuelles des placements
// (scénario central et fourchette) à partir d'une situation donnée.
/** @param {Plan} plan @param {ProfilMoteur} profilSaisi */
export function referenceSuivi(plan, profilSaisi, annees = 20) {
  const profil = normaliserFoyer(plan, profilSaisi);
  const H = plan.hypotheses;
  const p = { ...plan, hypotheses: { ...H, ageFinProjection: profil.age + annees, simulations: Math.min(H.simulations ?? 500, 300) } };
  const r = projeter(p, profil, { inclureAchat: true, prolonger: false, analyseRetraite: false });
  const eventail = r.eventail ?? [];
  return r.central.map((pt, i) => ({
    c: Math.round(pt.financier), p10: Math.round(eventail[i].p10), p50: Math.round(eventail[i].p50), p90: Math.round(eventail[i].p90),
  }));
}


// ------------------------------------------------------------- suivi : prévision de référence
// Pures, partagées par l'onglet Suivi (app.js) et le centre d'alertes (alertes.js).
export const moisEntre = (/** @type {string} */ a, /** @type {string} */ b) => { const [y1, m1] = a.split("-").map(Number), [y2, m2] = b.split("-").map(Number); return (y2 - y1) * 12 + (m2 - m1); };
/** @param {any} ref @param {number} mois */
export function prevuA(ref, mois) {
  if (!ref || mois < 0) return null;
  const t = mois / 12, i = Math.floor(t), f = t - i, n = ref.points.length - 1;
  if (i > n) return null;
  const a = ref.points[Math.min(i, n)], b = ref.points[Math.min(i + 1, n)];
  const k = (/** @type {string} */ x) => a[x] + (b[x] - a[x]) * f;
  return { c: k("c"), p10: k("p10"), p50: k("p50"), p90: k("p90") };
}

// ------------------------------------------------------------- âge de départ possible
// Contexte préparé une fois, puis évaluations rapides pour un âge de départ
// et un revenu donnés : scénario central, ou N scénarios tirés au hasard
// (toujours les mêmes, pour que les comparaisons soient cohérentes).
/** @param {Plan} planSaisi @param {ProfilMoteur} profilSaisi */
export function contexteRetraite(planSaisi, profilSaisi) {
  const profil = normaliserFoyer(planSaisi, profilSaisi);
  const PR = parametresRetraite(planSaisi, profil);
  const plan64 = planDepart(planSaisi, PR.ageLegal, PR.ageFin);
  return { planSaisi, profil, PR, achat: achatPourProjection(plan64, profil), per: analyser(plan64, profil).per, infl: (planSaisi.hypotheses.inflation ?? 0) / 100, ordres: new Map() };
}
/** `critere` (« preserve » ou « dure ») : seule cette réponse est voulue. Les tirages s'arrêtent alors dès qu'elle est certaine,
 * et le résultat ne contient qu'elle, identique à celle du calcul complet.
 * @param {any} ctx
 * @param {{ age: number, revenu?: number, scenarios?: number, seuil?: number, critere?: "preserve" | "dure" | null }} options @returns {Record<string, any> | null} */
export function evaluerRetraite(ctx, { age, revenu = ctx.PR.revenu, scenarios = 0, seuil = 0.9, critere = null }) {
  const { profil, PR, achat, per, infl } = ctx;
  const plan = planDepart(ctx.planSaisi, age, PR.ageFin);
  const iA = age - profil.age, iF = PR.ageFin - profil.age;
  if (iA < 0 || iF <= iA) return null;
  const reel = (/** @type {number} */ v, /** @type {number} */ i) => v / Math.pow(1 + infl, i);
  // Retraite publique estimée automatiquement : elle dépend de l'âge d'arrêt (trimestres, décote)
  const pensionA = profil.retraite?.pensionParAge?.[age] ?? { pension: PR.pension, agePension: PR.agePension };
  const base = { age, revenu, pension: pensionA.pension, agePension: PR.commencee ? PR.agePension : Math.max(age, pensionA.agePension), epargne: PR.epargne };
  // Ordre de l'étape 3 choisi sur le scénario central, mis en cache par (âge, revenu)
  const cle = `${age}|${revenu}`;
  if (!ctx.ordres) ctx.ordres = new Map();
  if (!ctx.ordres.has(cle)) ctx.ordres.set(cle, choisirOrdre(plan, profil, { achat, per, retraite: base, infl, iR: iA }));
  const choix = ctx.ordres.get(cle);
  const retraite = { ...base, ordreEtape3: choix.ordre };
  const juge = (/** @type {Point[]} */ pts) => ({ dure: !manqueDans(pts), cap: reel(pts[iA].financier, iA), fin: reel(pts[iF].financier, iF) });
  if (!scenarios) {
    const j = juge(choix.points);
    return { ...j, preserve: j.cap > 0 && j.fin >= j.cap, dure: j.dure };
  }
  const gauss = generateur(20261112);
  const correl = preparerCorrelations(plan.hypotheses);
  if (critere) {
    let reussis = 0;
    for (let k = 1; k <= scenarios; k++) {
      const j = juge(simuler(plan, profil, { achat, gauss, per, retraite, correl }));
      if (critere === "dure" ? j.dure : j.cap > 0 && j.fin >= j.cap) reussis++;
      if (reussis / scenarios >= seuil) return { [critere]: true };
      if ((reussis + scenarios - k) / scenarios < seuil) break; // même si tous les tirages restants réussissaient
    }
    return { [critere]: false };
  }
  /** @type {any[]} */
  const res = [];
  for (let k = 0; k < scenarios; k++) res.push(juge(simuler(plan, profil, { achat, gauss, per, retraite, correl })));
  const partPreserve = res.filter((j) => j.cap > 0 && j.fin >= j.cap).length / scenarios;
  const partDure = res.filter((j) => j.dure).length / scenarios;
  const tri = (/** @type {"cap" | "fin"} */ k) => res.map((j) => j[k]).sort((a, b) => a - b);
  const q = (/** @type {"cap" | "fin"} */ k) => quantile(tri(k), 1 - seuil);
  return { partPreserve, partDure, preserve: partPreserve >= seuil, dure: partDure >= seuil, capPessimiste: q("cap"), finPessimiste: q("fin") };
}

// Recherches « pessimistes » de l'onglet Retraite (`scenarios` tirages, réussite dans 9 cas sur 10), une étape par appel
// pour que la vue affiche chaque résultat dès qu'il est prêt :
// - "age" : âge d'arrêt le plus tôt où le capital est transmis intact (null : pas avant l'âge légal, ou l'âge choisi s'il est plus tardif) ;
// - "preserve" / "dure" : revenu mensuel possible à l'âge de départ choisi, sans entamer le capital / en consommant tout.
/** @param {Plan} planSaisi @param {ProfilMoteur} profilSaisi
 * @param {{ etape?: any, scenarios?: number }} [options] */
export function retraitePessimiste(planSaisi, profilSaisi, { etape, scenarios = 200 } = {}) {
  const ctx = contexteRetraite(planSaisi, profilSaisi);
  const { PR, profil } = ctx;
  const ok = (/** @type {number} */ a, /** @type {number} */ revenu, /** @type {"preserve" | "dure"} */ critere) => !!evaluerRetraite(ctx, { age: a, revenu, scenarios, critere })?.[critere];
  if (etape === "age") {
    const de = Math.ceil(profil.age), a = Math.max(PR.ageLegal, PR.commencee ? 0 : PR.age);
    if (!(a >= de && ok(a, PR.revenu, "preserve"))) return null;
    let bas = de, haut = a;
    while (bas < haut) { const m = Math.floor((bas + haut) / 2); if (ok(m, PR.revenu, "preserve")) haut = m; else bas = m + 1; }
    return haut;
  }
  if (etape !== "preserve" && etape !== "dure") throw new Error(`étape inconnue : ${etape}`);
  let bas = 0, haut = 20000;
  for (let k = 0; k < 13; k++) { const m = (bas + haut) / 2; if (ok(PR.age, m, etape)) bas = m; else haut = m; }
  return bas;
}

// ---------------------------------------------------------------- comparaison de scénarios et sensibilité
// Indicateurs d'un scénario, lus dans un résultat de projeter() / projeterCentral() déjà calculé (aucun nouveau calcul),
// en euros d'aujourd'hui, scénario central :
// - patrimoineRetraite : placements à l'âge de départ ;
// - probaDure : part des tirages où l'argent dure jusqu'au bout (null sans tirages) ;
// - impotCumule : impôts sur les retraits pendant la retraite + impôts dus au décès sur le patrimoine restant
//   (l'impôt sur le revenu des salaires et des pensions n'est pas modélisé, donc pas compté) ;
// - agePossible : injecté (retraitePessimiste, étape "age"), null si inconnu. Retourne null sans phase de retraite.
/** @param {any} r */
export function resumerScenario(r, { inflation = 0, agePossible = null } = {}) {
  const central = r?.central, R = r?.retraite;
  if (!Array.isArray(central) || !R || !(R.iR >= 0) || R.iR >= central.length) return null;
  const infl = (Number(inflation) || 0) / 100;
  const defl = (/** @type {number} */ i) => Math.pow(1 + infl, central[i]?.annees ?? i);
  let impots = 0;
  for (let i = R.iR; i < central.length; i++) impots += (central[i].impotRetraits ?? 0) / defl(i);
  const dernier = central.length - 1;
  const taux = [...central].reverse().find((pt) => pt.tauxDeces != null)?.tauxDeces ?? 0;
  impots += (central[dernier].financier * taux) / defl(dernier);
  return {
    ageDepart: R.age, ageLegal: R.ageLegal,
    patrimoineRetraite: central[R.iR].financier / defl(R.iR),
    probaDure: R.probaDure ?? null,
    impotCumule: impots,
    agePossible: Number.isFinite(agePossible) ? agePossible : null,
  };
}

// Écarts par défaut de l'analyse « tornade » : points de pourcentage pour rendement et inflation, part relative pour l'épargne,
// années pour l'âge de départ.
export const ECARTS_SENSIBILITE = Object.freeze({ rendement: 1, inflation: 1, epargne: 0.1, age: 1 });
const LEVIERS_SENSIBILITE = [
  { cle: "rendement", libelle: "Rendement des placements" },
  { cle: "inflation", libelle: "Inflation" },
  { cle: "epargne", libelle: "Épargne mensuelle" },
  { cle: "age", libelle: "Âge de départ" },
];
// Copie du plan et du profil (normalisé) avec un seul levier déplacé de `signe` (+1 / −1) fois son écart ; entrées intactes.
/** @param {Plan} plan @param {ProfilMoteur} profil @param {string} cle @param {number} signe @param {any} ecarts */
function varierLevier(plan, profil, cle, signe, ecarts) {
  const H = plan.hypotheses, P = structuredClone(profil);
  let Q = plan;
  if (cle === "rendement") {
    const rendements = Object.fromEntries(Object.entries(H.rendements ?? {}).map(([c, v]) => [c, (Number(v) || 0) + signe * ecarts.rendement]));
    Q = { ...plan, hypotheses: { ...H, rendements } };
  } else if (cle === "inflation") {
    Q = { ...plan, hypotheses: { ...H, inflation: (Number(H.inflation) || 0) + signe * ecarts.inflation } };
  } else if (cle === "epargne") {
    P.epargneMensuelle = Math.max(0, (Number(P.epargneMensuelle) || 0) * (1 + signe * ecarts.epargne));
  } else if (cle === "age") {
    const PR = parametresRetraite(plan, P);
    const age = PR.age + signe * ecarts.age;
    P.retraite = { ...(P.retraite ?? {}), ageDepart: age };
    // Au-delà du départ le plus tardif : on recule l'âge de fin d'activité du plan, en gardant la même fin de projection
    // (durée de retraite raccourcie d'autant).
    if (age > Math.max(PR.ageLegal, plan.retraite?.ageDepartMax ?? 70)) {
      const R = plan.retraite ?? {};
      Q = { ...plan, hypotheses: { ...H, ageRetraite: age }, retraite: { ...R, dureeAnnees: PR.ageFin - age } };
    }
  }
  return { plan: Q, profil: P };
}
// Analyse de sensibilité : effet de chaque levier (± son écart, toutes choses égales par ailleurs) sur le patrimoine placé à
// l'âge de départ, en euros d'aujourd'hui (inflation de la variante), scénario central (déterministe, aucun tirage).
// Leviers triés par amplitude décroissante (|haut − bas|) ; `bas` / `haut` = { valeur, ecart } (écart à la base).
/** @param {Plan} planSaisi @param {ProfilMoteur} profilSaisi */
export function sensibilite(planSaisi, profilSaisi, { inclureAchat = true, ecarts = {} } = {}) {
  const E = { ...ECARTS_SENSIBILITE, ...ecarts };
  const profil = normaliserFoyer(planSaisi, profilSaisi);
  // Déjà à la retraite : plus d'âge de départ à choisir, et l'effet se mesure en fin de projection (à l'âge de départ, rien n'a encore bougé)
  const { commencee, age: ageDepart, ageFin } = parametresRetraite(planSaisi, profil);
  const mesure = (/** @type {Plan} */ plan, /** @type {any} */ p) => {
    const r = projeterCentral(plan, p, { inclureAchat }), S = resumerScenario(r, { inflation: plan.hypotheses.inflation });
    if (!S || !commencee) return S?.patrimoineRetraite ?? null;
    const fin = r.central[r.central.length - 1];
    return fin.financier / Math.pow(1 + (Number(plan.hypotheses.inflation) || 0) / 100, fin.annees);
  };
  const base = mesure(planSaisi, profil);
  if (base == null) return null;
  const leviers = LEVIERS_SENSIBILITE.filter(({ cle }) => cle !== "age" || !commencee).map(({ cle, libelle }) => {
    const cote = (/** @type {number} */ signe) => {
      const v = varierLevier(planSaisi, profil, cle, signe, E);
      const valeur = mesure(v.plan, v.profil);
      return valeur == null ? null : { valeur, ecart: valeur - base };
    };
    return { cle, libelle, ecart: /** @type {Montants} */ (E)[cle], bas: cote(-1), haut: cote(1) };
  }).flatMap((l) => (l.bas && l.haut ? [{ ...l, bas: l.bas, haut: l.haut }] : []));
  leviers.sort((a, b) => Math.abs(b.haut.valeur - b.bas.valeur) - Math.abs(a.haut.valeur - a.bas.valeur));
  return { base, ecarts: E, leviers, age: commencee ? ageFin : ageDepart };
}

// Calculs exécutables hors du fil principal (calcul-worker.js, via ui/calcul.js) : liste fermée, entrées et sorties
// clonables (structuredClone), résultat strictement identique à l'appel direct. "lot" enchaîne plusieurs calculs en un message.
const CALCULS = {
  projeter: (/** @type {Plan} */ plan, /** @type {ProfilMoteur} */ profil, /** @type {any} */ options) => projeter(plan, profil, options),
  projeterCentral: (/** @type {Plan} */ plan, /** @type {ProfilMoteur} */ profil, /** @type {any} */ options) => projeterCentral(plan, profil, options),
  retraitePessimiste: (/** @type {Plan} */ plan, /** @type {ProfilMoteur} */ profil, /** @type {any} */ options) => retraitePessimiste(plan, profil, options),
  sensibilite: (/** @type {Plan} */ plan, /** @type {ProfilMoteur} */ profil, /** @type {any} */ options) => sensibilite(plan, profil, options),
  lot: (/** @type {any[]} */ demandes) => demandes.map((/** @type {any} */ d) => executerCalcul(d)),
};
/** @param {{ fn?: string, args?: any[] }} [demande] @returns {any} */
export function executerCalcul({ fn, args = [] } = {}) {
  if (!fn || !Object.hasOwn(CALCULS, fn)) throw new Error(`calcul inconnu : ${fn}`);
  return /** @type {Record<string, (...args: any[]) => any>} */ (CALCULS)[fn](...args);
}

// ------------------------------------------------------------- crises rejouées
// Rendements annuels approximatifs (en euros, en %) de crises passées, pour
// les classes du plan. Bourse : 70 % S&P 500 + 30 % STOXX Europe 600 en euros.
// Le bitcoin n'existait pas avant 2009 : on lui applique une chute comparable
// à celles de 2018 et 2022. Ce sont des ordres de grandeur, pas des données exactes.
export const CRISES = {
  "2008": { libelle: "Crise financière de 2008 (subprimes)", resume: "Faillite de Lehman Brothers : les bourses perdent près de 40 % en un an, puis remontent sur 2 à 3 ans.", annees: [
    { bourse: -37, or: 11, bitcoin: -70, scpi: -2, prudent: 3.5, securite: 3 },
    { bourse: 25, or: 20, bitcoin: 60, scpi: 3, prudent: 3.5, securite: 1.3 },
    { bourse: 19, or: 30, bitcoin: 30, scpi: 6, prudent: 3.2, securite: 1.5 },
    { bourse: 1, or: 14, bitcoin: 10, scpi: 5, prudent: 3, securite: 2 },
  ] },
  "2000": { libelle: "Bulle Internet (2000 à 2003)", resume: "Les valeurs technologiques s'effondrent : trois années de baisse d'affilée, environ −45 % au total, avant la reprise.", annees: [
    { bourse: -3, or: 2, bitcoin: -70, scpi: 3, prudent: 5.3, securite: 3 },
    { bourse: -10, or: 8, bitcoin: -20, scpi: 4, prudent: 5.3, securite: 3 },
    { bourse: -33, or: 6, bitcoin: 30, scpi: 5, prudent: 4.9, securite: 3 },
    { bourse: 7, or: -1, bitcoin: 80, scpi: 6, prudent: 4.5, securite: 2.3 },
  ] },
  "2022": { libelle: "Inflation et hausse des taux (2022)", resume: "Retour de l'inflation : actions et obligations baissent ensemble, le bitcoin perd près des deux tiers, puis rebond en 2023.", annees: [
    { bourse: -13, or: 6, bitcoin: -64, scpi: 4.5, prudent: 2, securite: 1 },
    { bourse: 20, or: 11, bitcoin: 150, scpi: -3, prudent: 2.6, securite: 3 },
  ] },
  pire: { libelle: "Crise très grave (scénario imaginé, pire que 2008)", resume: "Trois années de baisse (−60 % pour les actions au plus bas), une reprise lente, et l'immobilier qui recule aussi.", annees: [
    { bourse: -35, or: 15, bitcoin: -80, scpi: -10, prudent: 2, securite: 2 },
    { bourse: -25, or: 10, bitcoin: -30, scpi: -10, prudent: 1, securite: 1 },
    { bourse: -15, or: 0, bitcoin: 50, scpi: -5, prudent: 1, securite: 1 },
    { bourse: 25, or: -5, bitcoin: 100, scpi: 5, prudent: 2, securite: 2 },
    { bourse: 20, or: 0, bitcoin: 20, scpi: 5, prudent: 2, securite: 2 },
    { bourse: 15, or: 5, bitcoin: 0, scpi: 5, prudent: 2, securite: 2 },
  ] },
};

// Trois trajectoires (scénario central) : sans crise, crise en gardant le cap, crise en paniquant
/** @param {Plan} planSaisi @param {ProfilMoteur} profilSaisi
 * @param {{ crise: string, ageDebut?: any, inclureAchat?: boolean }} options */
export function simulerCrise(planSaisi, profilSaisi, { crise, ageDebut, inclureAchat = true }) {
  const profil = normaliserFoyer(planSaisi, profilSaisi);
  const PR = parametresRetraite(planSaisi, profil);
  const plan = planDepart(planSaisi, PR.age, PR.ageFin);
  const achat = inclureAchat ? achatPourProjection(plan, profil) : null;
  const per = analyser(plan, profil).per;
  const base = { age: PR.age, revenu: PR.revenu, pension: PR.pension, agePension: PR.agePension, epargne: PR.epargne };
  // Ordre choisi sans la crise (on ne connaît pas la crise à l'avance), puis appliqué aux trois trajectoires
  const retraite = { ...base, ordreEtape3: choisirOrdre(plan, profil, { achat, per, retraite: base, infl: (plan.hypotheses.inflation ?? 0) / 100, iR: PR.age - profil.age }).ordre };
  const C = /** @type {Record<string, any>} */ (CRISES)[crise];
  const debut = Math.max(0, Math.round(ageDebut - profil.age));
  const choc = { debut, annees: C.annees };
  return {
    sans: simuler(plan, profil, { achat, per, retraite }),
    garde: simuler(plan, profil, { achat, per, retraite, choc }),
    // La panique arrive au plus bas : on vend à la fin de la dernière année de baisse, on revient 2 ans plus tard
    panique: simuler(plan, profil, { achat, per, retraite, choc: { ...choc, panique: true, decalagePanique: Math.max(0, C.annees.findIndex((/** @type {any} */ a) => a.bourse >= 0) - 1) } }),
    debut, crise: C, ageRetraite: PR.age,
  };
}

// ------------------------------------------------------------- backtest sur fenêtres historiques glissantes
// `series` : tableau trié par année de { annee, bourse, or, bitcoin|null, scpi, prudent, securite, inflation } (en %).
// Retourne les n − longueur + 1 fenêtres de `longueur` années consécutives.
// Bitcoin : données exploitables seulement à partir de BITCOIN_DEBUT. Avant fin 2017 (lancement des contrats à terme CME régulés),
// puis statut PSAN de l'AMF en 2019, un épargnant français n'avait pas d'accès réaliste et liquide ; on exclut aussi la phase de bulle
// initiale (2011→2025 = ×331 899 sans rééquilibrage). Avant BITCOIN_DEBUT (ou si bitcoin vaut null), on applique le rendement `bourse`.
export const BITCOIN_DEBUT = 2018;
// `estimations` : { classe: { de, a } } plages d'années non mesurées. Chaque fenêtre porte `anneesEstimees` { scpi, prudent, bitcoin }
// (nombre d'années de la fenêtre dans chaque plage ; bitcoin = années substituées), clés > 0 seulement, et `bitcoinSubstitue`
// (au moins une année substituée). Chaque année porte `estimee` : la liste des classes estimées cette année-là.
/** @param {any} series @param {number} longueur */
export function fenetresHistoriques(series, longueur, { estimations = {}, bitcoinDebut = BITCOIN_DEBUT } = {}) {
  const L = Math.round(longueur);
  if (!Array.isArray(series) || !(L >= 1) || series.length < L) return [];
  const fenetres = [];
  for (let i = 0; i + L <= series.length; i++) {
    const compte = /** @type {Record<string, any>} */ ({});
    const annees = series.slice(i, i + L).map((a) => {
      const estimee = [];
      for (const [c, pl] of Object.entries(estimations ?? {})) if (pl && a.annee >= pl.de && a.annee <= pl.a) estimee.push(c);
      let o = { ...a };
      if (a.bitcoin == null || a.annee < bitcoinDebut) { o = { ...a, bitcoin: a.bourse }; estimee.push("bitcoin"); }
      for (const c of estimee) compte[c] = (compte[c] ?? 0) + 1;
      return { ...o, estimee };
    });
    fenetres.push({ debut: series[i].annee, fin: series[i + L - 1].annee, bitcoinSubstitue: !!compte.bitcoin, anneesEstimees: compte, annees });
  }
  return fenetres;
}

// Rejoue le plan sur chaque fenêtre historique : années de la fenêtre = rendements ET inflation réels, hors fenêtre =
// hypothèses centrales. Départ : "maintenant" (année 0) ou "retraite" (année du départ à la retraite). Fenêtre tronquée
// à l'horizon de la projection. Ordre de décumulation = celui choisi pour le scénario central (pas de re-choix par fenêtre).
// Succès = même critère que la probabilité « l'argent dure » : aucun besoin laissé sans argent (manqueDans).
// Montants en euros d'aujourd'hui (déflatés par l'indice d'inflation propre à chaque scénario).
/** @param {Plan} planSaisi @param {ProfilMoteur} profilSaisi
 * @param {{ series?: any, longueur?: number, depart?: string, inclureAchat?: boolean, estimations?: any }} [options] */
export function backtesterHistorique(planSaisi, profilSaisi, { series, longueur = 30, depart = "retraite", inclureAchat = true, estimations = {} } = {}) {
  if (!Array.isArray(series) || !series.length) throw new Error("backtesterHistorique : `series` (rendements et inflation historiques annuels) est obligatoire.");
  if (depart !== "maintenant" && depart !== "retraite") throw new Error("backtesterHistorique : `depart` doit valoir « maintenant » ou « retraite ».");
  const { profil, PR, plan, achat, per, iR, retraite, central } = centralEtRetraite(planSaisi, profilSaisi, { inclureAchat });
  const dernier = central.length - 1;
  const infl = (plan.hypotheses.inflation ?? 0) / 100;
  const y0 = Math.min(dernier, depart === "maintenant" ? 0 : Math.max(0, iR));
  const L = Math.max(0, Math.min(Math.round(longueur), dernier - y0));
  const yFin = y0 + L;
  const fenetres = fenetresHistoriques(series, longueur, { estimations }).map((f) => {
    const choc = { debut: y0, annees: f.annees.slice(0, L) };
    const pts = simuler(plan, profil, { achat, detail: true, per, retraite, choc });
    const indice = fabriqueIndiceInflation(infl, choc);
    // Années estimées « comptant » : seulement celles où la classe est réellement détenue au début de l'année (valeur > 0 dans le scénario)
    const anneesEstimees = /** @type {Record<string, any>} */ ({});
    choc.annees.forEach((a, k) => { for (const c of a.estimee ?? []) if ((pts[y0 + k]?.classes?.[c] ?? 0) > 0) anneesEstimees[c] = (anneesEstimees[c] ?? 0) + 1; });
    const prod = choc.annees.reduce((p, a) => p * (1 + (a.inflation ?? 0) / 100), 1);
    return {
      debut: f.debut, fin: f.fin, bitcoinSubstitue: f.bitcoinSubstitue, anneesEstimees, anneesUtilisees: L,
      capitalReelFinFenetre: pts[yFin].financier / indice(yFin),
      ageEpuisement: pts.find((pt) => pt.age >= retraite.age && pt.insuffisant)?.age ?? null,
      succes: !manqueDans(pts),
      inflationMoyenne: L > 0 ? (Math.pow(prod, 1 / L) - 1) * 100 : 0,
      trajectoireReelle: pts.slice(y0, yFin + 1).map((pt, k) => ({ age: pt.age, valeur: pt.financier / indice(y0 + k) })),
    };
  });
  const tri = [...fenetres].sort((a, b) => a.capitalReelFinFenetre - b.capitalReelFinFenetre);
  const resume = (/** @type {any} */ f) => (f ? { debut: f.debut, fin: f.fin, capitalReelFinFenetre: f.capitalReelFinFenetre } : null);
  return {
    longueur: L, depart, ageDepart: profil.age + y0, fenetres,
    estimationsLibelles: { ...Object.fromEntries(Object.entries(estimations ?? {}).map(([c, e]) => [c, e.libelle])), bitcoin: "de bitcoin remplacé par les actions" },
    synthese: { nb: fenetres.length, tauxSucces: fenetres.length ? fenetres.filter((f) => f.succes).length / fenetres.length : null,
      pire: resume(tri[0]), mediane: resume(tri[Math.floor(tri.length / 2)]), meilleure: resume(tri[tri.length - 1]) },
    centralReelFinFenetre: central[yFin].financier / Math.pow(1 + infl, yFin),
  };
}

// ------------------------------------------------------------- scénario d'inflation persistante
// Hypothèses (documentées, en points de pourcentage) : pendant `duree` ans à partir de maintenant, l'inflation vaut `taux`.
// Les taux courts suivent l'inflation avec retard (livrets : taux − 1,5 pt, plancher 0,5 % ; prudent : +0,4 pt par an, plafonné à
// taux − 1 et jamais sous son rendement central) ; les actifs réels sont jugés en rendement réel central : bourse −3 pts les 3
// premières années (hausse des taux), or +2 pts (valeur refuge), SCPI −1 pt (loyers indexés avec retard), bitcoin inchangé.
export const SCENARIO_INFLATION = {
  tauxParDefaut: 5, dureeParDefaut: 10,
  ecartLivrets: 1.5, plancherLivrets: 0.5,
  prudentHausseParAn: 0.4, prudentEcartPlafond: 1,
  bourseChocReel: -3, bourseAnneesChoc: 3, orPrimeReelle: 2, scpiPrimeReelle: -1, bitcoinPrimeReelle: 0,
};

/** @param {Plan} planSaisi @param {ProfilMoteur} profilSaisi */
export function scenarioInflation(planSaisi, profilSaisi, { taux = SCENARIO_INFLATION.tauxParDefaut, duree = SCENARIO_INFLATION.dureeParDefaut, inclureAchat = true } = {}) {
  const S = SCENARIO_INFLATION;
  const { profil, plan, achat, per, retraite, central } = centralEtRetraite(planSaisi, profilSaisi, { inclureAchat });
  const H = plan.hypotheses, inflC = H.inflation ?? 0;
  const dernier = central.length - 1;
  const reelC = (/** @type {string} */ c) => ((1 + (H.rendements[c] ?? 0) / 100) / (1 + inflC / 100) - 1) * 100; // rendement réel central, en %
  const nominal = (/** @type {number} */ reel) => ((1 + reel / 100) * (1 + taux / 100) - 1) * 100;
  const prudentC = H.rendements.prudent ?? 0;
  /** @type {Montants[]} */
  const annees = [];
  for (let t = 0; t < duree; t++) {
    const livrets = Math.max(S.plancherLivrets, taux - S.ecartLivrets);
    annees.push({
      securite: livrets,
      prudent: Math.max(prudentC, Math.min(Math.max(prudentC, prudentC + S.prudentHausseParAn * (t + 1)), taux - S.prudentEcartPlafond)),
      bourse: nominal(reelC("bourse") + (t < S.bourseAnneesChoc ? S.bourseChocReel : 0)),
      or: nominal(reelC("or") + S.orPrimeReelle),
      scpi: nominal(reelC("scpi") + S.scpiPrimeReelle),
      bitcoin: nominal(reelC("bitcoin") + S.bitcoinPrimeReelle),
      inflation: taux,
    });
  }
  const choc = { debut: 0, annees };
  const pts = simuler(plan, profil, { achat, detail: true, per, retraite, choc });
  const indice = fabriqueIndiceInflation(inflC / 100, choc);
  const indicesReels = Object.fromEntries(["securite", "prudent", "bourse", "or", "scpi", "bitcoin"].map((c) => {
    const serie = [100];
    annees.forEach((a) => serie.push(serie[serie.length - 1] * (1 + a[c] / 100) / (1 + taux / 100)));
    return [c, serie];
  }));
  const yFin = Math.min(duree, dernier);
  const centralReel = central[yFin].financier / Math.pow(1 + inflC / 100, yFin);
  const scenarioReel = pts[yFin].financier / indice(yFin);
  const epuise = (/** @type {any[]} */ p) => p.find((/** @type {any} */ pt) => pt.age >= retraite.age && pt.insuffisant)?.age ?? null;
  return {
    taux, duree, hypotheses: SCENARIO_INFLATION, indicesReels,
    patrimoine: { centralReel, scenarioReel, ecart: scenarioReel - centralReel, ecartPct: centralReel > 0 ? ((scenarioReel - centralReel) / centralReel) * 100 : null },
    retraite: { ageEpuisementCentral: epuise(central), ageEpuisementScenario: epuise(pts) },
  };
}

// Acheter ou louer : deux patrimoines comparés mois par mois. Celui qui paie le moins chaque mois (crédit + charges
// du propriétaire, ou loyer) place la différence sur SON portefeuille (PEA jusqu'à 150 000 € versés, puis compte-titres).
// Le locataire démarre avec l'apport investi. Résidence principale : plus-value exonérée.
/** @param {Plan} plan
 * @param {Record<string, any>} [options] */
export function acheterOuLouer(plan, { prix, apportInitial, mensualites = [], restantDu, charges = null, loyerMensuel = 0,
  horizon = 30, fraisReventePct = plan.achatRP?.fraisReventePct ?? 0, rendement = plan.hypotheses.rendements.bourse,
  valorisation = plan.hypotheses.valorisationImmobiliere, inflation = plan.hypotheses.inflation } = {}) {
  const M = Array.isArray(mensualites) ? mensualites : [];
  const credit = M.some((m) => Number(m) > 0);
  if (credit && typeof restantDu !== "function") throw new Error("acheterOuLouer : restantDu (capital restant dû) est obligatoire quand il y a un crédit.");
  const dette = (/** @type {number} */ k) => {
    if (typeof restantDu !== "function") return 0;
    const v = restantDu(k);
    if (!Number.isFinite(v)) throw new Error(`acheterOuLouer : restantDu(${k}) n'est pas un nombre fini.`);
    return v;
  };
  const num = (/** @type {unknown} */ x) => (Number.isFinite(Number(x)) ? Number(x) : 0);
  const P = Math.max(0, num(prix)), apport = Math.max(0, num(apportInitial)), loyer0 = Math.max(0, num(loyerMensuel));
  const H = Math.max(1, Math.round(num(horizon)));
  const infl = num(inflation) / 100, val = num(valorisation) / 100;
  const rm = Math.pow(1 + num(rendement) / 100, 1 / 12) - 1;
  const tf = num(charges?.taxeFonciere) + num(charges?.copro), ent = num(charges?.entretien);
  const PLAFOND_PEA = PLAFONDS.pea;
  const nouveau = () => ({ pea: { v: 0, c: 0 }, cto: { v: 0, c: 0 } });
  const verser = (/** @type {Portefeuille} */ pf, /** @type {number} */ x) => {
    if (!(x > 0)) return;
    const place = Math.max(0, PLAFOND_PEA - pf.pea.c), dansPea = Math.min(x, place);
    pf.pea.v += dansPea; pf.pea.c += dansPea;
    pf.cto.v += x - dansPea; pf.cto.c += x - dansPea;
  };
  const croitre = (/** @type {Portefeuille} */ pf) => { pf.pea.v *= 1 + rm; pf.cto.v *= 1 + rm; };
  const net = (/** @type {Portefeuille} */ pf, /** @type {number} */ t) => {
    const taxPea = (t >= 5 ? PRELEVEMENTS.PS_CAPITAL : PFU) / 100;
    return pf.pea.v - Math.max(0, pf.pea.v - pf.pea.c) * taxPea + pf.cto.v - Math.max(0, pf.cto.v - pf.cto.c) * (PFU / 100);
  };
  const acheteur = nouveau(), locataire = nouveau();
  verser(locataire, apport);
  const fRev = num(fraisReventePct) / 100;
  const serie = [];
  let versAch = 0, versLoc = 0;
  // Point de départ (t = 0) : l'acheteur détient le bien net de frais de revente et de dette ; le locataire, tout le capital placé
  const dette0 = dette(-1);
  serie.push({ annee: 0, patrimoineAcheteur: P * (1 - fRev) - dette0, patrimoineLocataire: net(locataire, 0), ecart: P * (1 - fRev) - dette0 - net(locataire, 0),
    valeurBien: P, dette: dette0, fraisReventeDeduits: P * fRev, portefeuilleAcheteur: 0, portefeuilleLocataire: net(locataire, 0),
    versementsAcheteurCumules: 0, versementsLocataireCumules: 0, coutProprioMensuelMoyen: num(M[0]) + tf / 12 + ent / 12, loyerMensuel: loyer0 });
  for (let t = 1; t <= H; t++) {
    const k = t - 1, ind = Math.pow(1 + infl, k);
    const valeurDebut = P * Math.pow(1 + val, k);
    let sommeCout = 0;
    for (let m = 0; m < 12; m++) {
      const valeurMois = valeurDebut * Math.pow(1 + val, m / 12);
      const coutProprio = num(M[k]) + (tf / 12) * ind + (P > 0 ? (ent / 12) * (valeurMois / P) : 0);
      const loyer = loyer0 * ind;
      sommeCout += coutProprio;
      croitre(acheteur); croitre(locataire);
      if (coutProprio < loyer) { verser(acheteur, loyer - coutProprio); versAch += loyer - coutProprio; }
      else { verser(locataire, coutProprio - loyer); versLoc += coutProprio - loyer; }
    }
    const valeurBien = P * Math.pow(1 + val, t);
    const detteT = dette(k);
    const portefeuilleAcheteur = net(acheteur, t), portefeuilleLocataire = net(locataire, t);
    const patrimoineAcheteur = valeurBien * (1 - fRev) - detteT + portefeuilleAcheteur;
    const patrimoineLocataire = portefeuilleLocataire;
    serie.push({ annee: t, patrimoineAcheteur, patrimoineLocataire, ecart: patrimoineAcheteur - patrimoineLocataire,
      valeurBien, dette: detteT, fraisReventeDeduits: valeurBien * fRev, portefeuilleAcheteur, portefeuilleLocataire,
      versementsAcheteurCumules: versAch, versementsLocataireCumules: versLoc, coutProprioMensuelMoyen: sommeCout / 12, loyerMensuel: loyer0 * ind });
  }
  // Le point mort se cherche à partir de t = 1 : à t = 0 la perte initiale est visible mais ne compte pas comme un croisement
  const iPM = serie.findIndex((x) => x.annee >= 1 && x.patrimoineAcheteur >= x.patrimoineLocataire);
  const pointMort = iPM >= 0 ? serie[iPM].annee : null;
  const recroise = iPM >= 0 && serie.slice(iPM + 1).some((x) => x.patrimoineLocataire > x.patrimoineAcheteur);
  return { serie, pointMort, recroise, hypotheses: { rendement: num(rendement), valorisation: num(valorisation), inflation: num(inflation), fraisReventePct: num(fraisReventePct), horizon: H } };
}

// Comparaison acheter / louer pour l'achat retenu par la projection : même construction pour l'application et les tests.
// Capital de départ identique : le locataire place tout l'apport requis (frais de notaire compris, aide familiale comprise).
/** @param {Plan} plan @param {ProfilMoteur} profil */
export function comparaisonAchatLocation(plan, profil, { horizon = 30 } = {}) {
  const ap = achatPourProjection(plan, profil);
  if (!ap) return null;
  const A = plan.achatRP;
  const loyer = ap.loyerMarche || profil.loyerMensuel || 0;
  if (!(loyer > 0)) return { ap, loyer: 0, resultat: null };
  const ech = ap.restantDu ? null : echeancier(ap.pret, A.tauxCredit, ap.duree, null);
  const restantDu = ap.restantDu ?? ((/** @type {number} */ k) => ech?.restant(k) ?? 0);
  // Frais annexes du prêt (garantie non restituée + dossier, sur le prêt total PTZ compris) : propres au comparatif.
  // Ils ne modifient ni le financement ni la trajectoire de projection ; le locataire place ce même capital, l'acheteur le perd.
  const fraisAnnexes = Math.max(0, ap.pret) * (A.fraisGarantiePctPret ?? 0) / 100 + (A.fraisDossier ?? 0);
  const fraisNotaire = ap.prix * (A.fraisNotairePourcent?.[profil.projetRP?.type] ?? 0) / 100;
  const apportInitial = Math.max(0, ap.apportRequis) + fraisAnnexes;
  const resultat = acheterOuLouer(plan, { prix: ap.prix, apportInitial, mensualites: ap.mensualites ?? [], restantDu, charges: ap.charges, loyerMensuel: loyer, horizon });
  return { ap, loyer, apportInitial, fraisAnnexes, fraisNotaire, restantDu, resultat };
}

// =====================================================================
//  IMPACT DES FRAIS — même placement (rendement brut), deux niveaux de frais annuels.
//  Fonction pure : capital initial + versements mensuels (fin de mois), capitalisation mensuelle (taux annuel / 12),
//  rendement net = rendement brut − frais (en points de pourcentage par an), en euros courants.
// =====================================================================
export const FRAIS_CHARGE = 2.0;    // % par an : assurance-vie bancaire, fonds actifs « maison »
export const FRAIS_OPTIMISE = 0.2;  // % par an : PEA + ETF
export const RENDEMENT_BRUT_FRAIS = 6; // % par an avant frais (même hypothèse que le tableau de la fiche « Les frais »)

export function comparerFrais({ capital = 0, mensuel = 0, annees = 30, rendementBrut = RENDEMENT_BRUT_FRAIS, fraisCharge = FRAIS_CHARGE, fraisOptimise = FRAIS_OPTIMISE, depensesMensuelles = 0 } = {}) {
  const C = Math.max(0, Number(capital) || 0), M = Math.max(0, Number(mensuel) || 0);
  const N = Math.min(60, Math.max(1, Math.round(Number(annees) || 1)));
  const rb = Number(rendementBrut) || 0;
  const serie = (/** @type {any} */ frais) => {
    const m = (rb - frais) / 100 / 12; // taux mensuel proportionnel, comme le tableau de la fiche
    let v = C;
    const s = [C];
    for (let a = 1; a <= N; a++) {
      for (let i = 0; i < 12; i++) v = v * (1 + m) + M;
      s.push(v);
    }
    return s;
  };
  const charge = serie(fraisCharge), optimise = serie(fraisOptimise);
  const verse = C + M * 12 * N;
  const ecart = Math.max(0, optimise[N] - charge[N]);
  const depenses = Number(depensesMensuelles) > 0 ? Number(depensesMensuelles) : 0;
  return {
    annees: N, verse, charge, optimise,
    capitalCharge: charge[N], capitalOptimise: optimise[N],
    ecart,
    ecartPct: optimise[N] > 0 ? (100 * ecart) / optimise[N] : 0,
    anneesDepenses: depenses > 0 ? ecart / (12 * depenses) : null, // années de dépenses courantes que représente l'écart
    renteMensuelle4pct: (ecart * 0.04) / 12,                         // revenu mensuel perdu selon la règle des 4 %
  };
}
