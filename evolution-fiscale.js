// @ts-check
// =====================================================================
//  ÉVOLUTION DE LA FISCALITÉ — « et si les règles changeaient ? »
//  Des scénarios de changement (pistes réellement débattues à l'automne
//  2026 pour le budget 2027, et quelques cas extrêmes) appliqués à partir
//  d'une année choisie. Ce ne sont pas des prévisions : ils servent à voir
//  à quel point ton plan dépend de la fiscalité d'aujourd'hui.
// =====================================================================

import { PRELEVEMENTS, PFU as PFU_ACTUEL, enTaux } from "./fiscal.js";
import { psLoyers } from "./locatif.js";
/** @typedef {Record<string, any>} Plan */
/** Profil passé au moteur : ramené au foyer, champs calculés compris. @typedef {Record<string, any>} ProfilMoteur */

// Réglages d'un changement :
//  dPS     : prélèvements sociaux, en points (18,6 % aujourd'hui sur la plupart des placements, 17,2 % sur l'assurance-vie et les loyers d'une location vide)
//  dIR     : part « impôt sur le revenu » de la flat tax, en points (12,8 % aujourd'hui)
//  peaIR   : le PEA de plus de 5 ans paie aussi l'impôt sur le revenu (comme un compte-titres)
//  avFin   : l'assurance-vie de plus de 8 ans perd son taux réduit (7,5 %) et paie la flat tax entière
//  livrets : Livret A, LDDS, LEP et Livret Jeune deviennent imposés comme les autres intérêts
//  perDed  : part de l'économie d'impôt du PER qui reste (100 % = inchangée)
//  perSortie : tranche d'imposition appliquée à la sortie du PER (null = celle du plan)
//  lmnp    : l'amortissement en location meublée (LMNP au réel) reste possible
export const NEUTRE = { dPS: 0, dIR: 0, peaIR: false, avFin: false, livrets: false, perDed: 100, perSortie: null, lmnp: true };

const plus = (/** @type {number} */ taux, /** @type {number} */ d) => enTaux(Math.round((taux + d) * 10) / 10); // taux actuel et variation simulée, écrits « 32,8 % »
export const SCENARIOS_FISCAUX = [
  { id: "ps", nom: "Prélèvements sociaux +1,4 point", court: "CSG +1,4 pt",
    texte: `Piste évoquée pour 2027, mais absente des budgets votés en décembre 2026 : flat tax à ${plus(PFU_ACTUEL, 1.4)} au lieu de ${enTaux(PFU_ACTUEL)}, sur tous les placements et les loyers.`,
    h: { dPS: 1.4 } },
  { id: "pfu", nom: `Flat tax à ${plus(PFU_ACTUEL, 3)}`, court: `Flat tax ${plus(PFU_ACTUEL, 3)}`,
    texte: `Amendement déposé à l'automne 2026 (sur les dividendes), étendu ici à tous les gains : la part impôt passe de ${enTaux(PRELEVEMENTS.IR_PFU)} à ${plus(PRELEVEMENTS.IR_PFU, 3)}.`,
    h: { dIR: 3 } },
  { id: "av", nom: "Assurance-vie moins avantageuse", court: "Assurance-vie",
    texte: `Après 8 ans, plus de taux réduit de ${enTaux(PRELEVEMENTS.IR_AV_8ANS)} : les gains paient la flat tax entière, comme un compte-titres. Souvent évoqué, jamais voté.`,
    h: { avFin: true } },
  { id: "pea", nom: "PEA imposé comme un compte-titres", court: "PEA",
    texte: `Après 5 ans, les gains paieraient aussi l'impôt sur le revenu (${enTaux(PRELEVEMENTS.IR_PFU)}) en plus des prélèvements sociaux. Cas extrême, jamais proposé sérieusement.`,
    h: { peaIR: true } },
  { id: "livrets", nom: "Livrets imposés", court: "Livrets",
    texte: "Les intérêts du Livret A, du LDDS et du LEP seraient imposés comme ceux d'un livret bancaire. Cas extrême.",
    h: { livrets: true } },
  { id: "per", nom: "PER moins avantageux", court: "PER",
    texte: "Économie d'impôt réduite de moitié (déduction plafonnée) et sortie taxée à 30 % au lieu de ta tranche prévue à la retraite.",
    h: { perDed: 50, perSortie: 30 } },
  { id: "lmnp", nom: "Fin de l'amortissement en meublé (LMNP)", court: "LMNP",
    texte: "Le budget 2027 voté en décembre 2026 plafonne cet amortissement. Ici, il disparaît complètement : c'est plus sévère que le texte voté.",
    h: { lmnp: false } },
  { id: "noir", nom: "Scénario noir : tout à la fois", court: "Tout à la fois",
    texte: "Hausse des prélèvements sociaux et de la flat tax, assurance-vie, PEA, livrets et PER moins avantageux, fin de l'amortissement en meublé.",
    h: { dPS: 1.4, dIR: 3, avFin: true, peaIR: true, livrets: true, perDed: 50, perSortie: 30, lmnp: false } },
  { id: "baisse", nom: `Retour à la flat tax de ${plus(PFU_ACTUEL, -1.4)}`, court: "Baisse",
    texte: `Les prélèvements sociaux reviennent à ${plus(PRELEVEMENTS.PS_CAPITAL, -1.4)}, comme de 2018 à 2025 : flat tax à ${plus(PFU_ACTUEL, -1.4)}.`,
    h: { dPS: -1.4 } },
];

const PFU = ["livretBancaire", "pel", "cto", "plateformeCrypto", "coldWallet", "per"];
const AV = ["assuranceVie", "assuranceVieUC"];
const LIVRETS = ["livretA", "ldds", "lep", "livretJeune"];
const ECART_PS = Math.round((PRELEVEMENTS.PS_CAPITAL - PRELEVEMENTS.PS_PATRIMOINE) * 10) / 10; // 1,4 point
export const IR_PFU = PRELEVEMENTS.IR_PFU;

// Le plan avec les nouvelles règles (copie : le plan d'origine n'est pas modifié)
export function planFiscal(/** @type {Plan} */ plan, /** @type {any} */ hSaisi) {
  const h = { ...NEUTRE, ...hSaisi };
  const F = plan.fiscalite ?? {}, G = F.gains ?? {};
  const pfu = (G.cto ?? PFU_ACTUEL) + h.dPS + h.dIR;
  const gains = { ...G };
  for (const e of Object.keys(G)) {
    if (PFU.includes(e)) gains[e] = G[e] + h.dPS + h.dIR;
    else if (AV.includes(e)) gains[e] = h.avFin ? pfu - ECART_PS /* prélèvements de l'assurance-vie : 17,2 % */ : G[e] + h.dPS;
    else if (e === "pea") gains[e] = G[e] + h.dPS + (h.peaIR ? IR_PFU + h.dIR : 0);
    else if (LIVRETS.includes(e)) gains[e] = h.livrets ? pfu : G[e];
    else if (G[e] > 0) gains[e] = G[e] + h.dPS;   // SCPI, autres
  }
  const ajustementScpi = G.scpi == null ? h.dPS : undefined; // SCPI suivant la tranche du foyer : seule la variation des prélèvements sociaux s'ajoute (moteur.js, tauxGains)
  const or = F.or ? { ...F.or, plusValue: F.or.plusValue + h.dPS } : F.or;
  const locatif = { dPS: (F.locatif?.dPS ?? 0) + h.dPS, amortissementLMNP: h.lmnp };
  const per = { ...(plan.per ?? {}), ...(h.perSortie != null ? { tmiRetraite: h.perSortie } : {}) };
  return { ...plan, fiscalite: { ...F, gains, or, locatif, ...(ajustementScpi !== undefined ? { ajustementScpi } : {}) }, per };
}

// Option à passer à la projection : nouvelles règles à partir de l'année « annee » (0 = cette année)
export function optionFiscale(/** @type {Plan} */ plan, /** @type {any} */ hSaisi, /** @type {number} */ annee) {
  const h = { ...NEUTRE, ...hSaisi };
  const p = planFiscal(plan, h);
  return { annee: Math.max(0, Math.round(annee)), plan: p, perDeduction: h.perDed / 100, tauxLivrets: h.livrets ? (p.fiscalite.gains.livretA ?? 0) / 100 : 0, h };
}

// Taux sur les gains, produit par produit : aujourd'hui et dans le scénario
// tauxScpi : taux actuel des SCPI du foyer (moteur.js, tauxGains), utilisé quand le plan ne fixe pas de taux (gains.scpi null)
export function comparerTaux(/** @type {Plan} */ plan, /** @type {any} */ hSaisi, tauxScpi = 0) {
  const h = { ...NEUTRE, ...hSaisi };
  const a = plan.fiscalite?.gains ?? {}, b = planFiscal(plan, h).fiscalite.gains;
  const lignes = [
    ["Livret A, LDDS, LEP", "livretA"], ["Livret bancaire", "livretBancaire"], ["PEL", "pel"], ["PEA (après 5 ans)", "pea"],
    ["Assurance-vie (après 8 ans)", "assuranceVie"], ["Compte-titres, bitcoin", "cto"], ["PER (gains à la sortie)", "per"], ["SCPI (loyers et gains)", "scpi"],
  ].map(([nom, e]) => e === "scpi" && a.scpi == null ? { nom, e, avant: tauxScpi, apres: tauxScpi + h.dPS } : { nom, e, avant: a[e] ?? 0, apres: b[e] ?? 0 });
  const dLoyers = plan.fiscalite?.locatif?.dPS ?? 0;
  for (const [nom, e, regime] of [["Loyers d'une location vide (prélèvements sociaux)", "locatif-vide", "micro"], ["Loyers d'une location meublée (prélèvements sociaux)", "locatif-meuble", "lmnp-micro"]]) {
    lignes.push({ nom, e, avant: psLoyers(regime) + dLoyers, apres: psLoyers(regime) + dLoyers + h.dPS });
  }
  return lignes;
}
export const estNeutre = (/** @type {any} */ h) => JSON.stringify({ ...NEUTRE, ...h }) === JSON.stringify(NEUTRE);
