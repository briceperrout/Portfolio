// @ts-check
// =====================================================================
//  anonymisation.js — masquage des données personnelles avant tout envoi au cloud. Pur, aucun DOM.
//  Règles : anonymisation.json (source unique, aussi lue par serveur.py, qui en porte le même moteur).
//  Utilisé par assistant.js (navigateur, première ligne de défense : montants → jetons {Mn} résolus en local)
//  et par worker.js (production, seconde ligne, mode strict : montants → « [montant] »).
//
//  Déroulé : 0. en mode strict, montants en lettres convertis en chiffres (« trois cent mille euros ») ;
//            1. règles « avant » (identifiants : e-mail, IBAN, téléphone, carte, puis noms, adresses, dates de naissance) ;
//            2. « exceptions » : passages protégés (pourcentages, durées, années, articles de loi, indices boursiers,
//               jetons {Mn}), remplacés le temps du traitement par un caractère d'usage privé (U+E000…) ;
//            3. règles « apres » (établissements, montants), puis restauration des passages protégés.
//  Concordance avec serveur.py vérifiée sur le corpus test_anonymisation.json (test_anonymisation.mjs).
// =====================================================================

import REGLES from "./anonymisation.json" with { type: "json" };

/**
 * Règle d'anonymisation.json : un motif, ou le nom d'une liste de termes.
 * @typedef {{ liste?: string, motif?: string, i?: boolean, strict?: boolean, montant?: boolean, remplacement?: string }} Regle
 * @typedef {Regle & { re: RegExp }} RegleCompilee
 * @typedef {{ bordureListe: string, nombres: Record<string, number>, avant: Regle[], exceptions: Regle[], apres: Regle[] }} Regles
 */

const PRIVE = /[-]/gu;
/** @param {string} s */
const echapperMotif = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/** Liste de termes → motif alterné, du plus long au plus court, apostrophes droite et courbe confondues.
 * @param {string[]} termes @param {string} bordure */
function motifListe(termes, bordure) {
  const alternatives = [...termes].sort((a, b) => b.length - a.length).map((t) => echapperMotif(t).replace(/['’]/g, "['’]"));
  return `(?<![${bordure}])(?:${alternatives.join("|")})(?![${bordure}])`;
}

/** Compile un jeu de règles (même forme qu'anonymisation.json).
 * @param {Regles} R */
export function compilerRegles(R = REGLES) {
  const listes = /** @type {Record<string, any>} */ (R);
  /** @param {Regle} r @returns {RegleCompilee} */
  const compiler = (r) => ({ ...r, re: new RegExp(r.liste ? motifListe(listes[r.liste], R.bordureListe) : r.motif ?? "", r.i ? "giu" : "gu") });
  return { avant: R.avant.map(compiler), exceptions: R.exceptions.map(compiler), apres: R.apres.map(compiler) };
}
const DEFAUT = compilerRegles();

const ESPACE = "[ \\u00a0\\u202f\\u2011-]+", NOMBRE_MAX = 1e12;
/** Motif d'un montant en lettres : nombres (g. 1), « et demi » (g. 2), puis euro(s), € ou balles (g. 3).
 * L'unité est facultative dans le motif : une suite de nombres sans unité est lue une seule fois, le temps reste proportionnel au texte.
 * @param {Regles} R */
function motifLettres(R) {
  const L = R.bordureListe, mots = Object.keys(R.nombres).sort((a, b) => b.length - a.length).join("|");
  const nombre = `(?:(?:${mots})(?![${L}])|[0-9]{1,3}(?=${ESPACE}(?:mille|millions?|milliards?)(?![${L}])))`;
  return `(?<![${L}])(?<![0-9][.,])(${nombre}(?:${ESPACE}(?:et${ESPACE})?${nombre})*)(?:(${ESPACE}et${ESPACE}demie?)?(?:${ESPACE}(?:d['’][ ]?|de${ESPACE})?)?(euros?|€|balles)(?![${L}]))?`;
}
const RE_LETTRES = new RegExp(motifLettres(REGLES), "giu");
/** @type {Record<string, number>} */
const NOMBRES = REGLES.nombres;
/** « trois cent mille euros » → « 300000 euros », « trois cent mille » → « 300000 ». « un euro » seul (exemple général) reste tel quel.
 * @param {unknown} texte */
export function chiffrerLettres(texte) {
  return String(texte ?? "").replace(RE_LETTRES, (m, suite, demi, unite) => {
    const mots = suite.toLowerCase().split(/[ \u00a0\u202f\u2011-]+/).filter((/** @type {string} */ x) => x !== "et");
    if ((mots.length === 1 && NOMBRES[mots[0]] === 1 && !demi) || /^(?:millions?|milliards?)$/.test(mots[0])) return m; // « des millions d'euros » : aucun nombre ; « 1,2 million » : le nombre est écrit en chiffres
    if (!unite && !(mots.length > 1 && mots.some((/** @type {string} */ x) => (NOMBRES[x] ?? 0) >= 1000))) return m; // sans unité : seulement à partir de mille (« deux enfants », « trois cents mois » restent lisibles)
    let total = 0, cours = 0, rang = 1, avant = 0;
    for (const mot of mots) {
      const v = NOMBRES[mot] ?? Number(mot);
      if (v === 100) cours = (cours || 1) * 100;
      else if (v >= 1000) { total += (cours || 1) * v; cours = 0; rang = v; }
      else cours += v === 20 && avant === 4 ? 76 : v; // quatre-vingt
      avant = v; total = Math.min(total, NOMBRE_MAX); cours = Math.min(cours, NOMBRE_MAX);
    }
    return `${Math.min(total + cours + (demi ? Math.floor(rang / 2) : 0), NOMBRE_MAX)}${unite ? " euros" : ""}`;
  });
}

/**
 * Masque les données personnelles de `texte`. `strict` (contenu de l'utilisateur) ajoute noms, adresses, dates,
 * établissements et montants ; sans `strict` (prompt système public) seuls les identifiants sont masqués.
 * `montant(texte)` (facultatif) fournit le remplaçant d'un montant (jeton {Mn} côté navigateur) ; null → remplacement par défaut.
 * @param {unknown} texte
 * @param {{ strict?: boolean, montant?: ((texte: string) => string | null) | null }} [options]
 * @returns {{ texte: string, masques: number }}
 */
export function anonymiser(texte, { strict = true, montant = null } = {}, regles = DEFAUT) {
  let t = String(texte ?? "").replace(PRIVE, ""), masques = 0;
  if (strict) t = chiffrerLettres(t);
  /** @param {RegleCompilee} r */
  const appliquer = (r) => {
    if (r.strict && !strict) return;
    t = t.replace(r.re, (m, ...args) => {
      const prefixe = typeof args[0] === "string" ? args[0] : ""; // groupe n° 1 conservé, s'il existe et a participé
      const remplacant = r.montant && montant ? montant(m.slice(prefixe.length)) : null;
      masques++;
      return prefixe + (remplacant ?? r.remplacement);
    });
  };
  regles.avant.forEach(appliquer);
  /** @type {string[]} */
  const gardes = [];
  for (const ex of regles.exceptions) t = t.replace(ex.re, (m) => { gardes.push(m); return String.fromCharCode(0xE000 + gardes.length - 1); });
  regles.apres.forEach(appliquer);
  t = t.replace(PRIVE, (c) => gardes[c.charCodeAt(0) - 0xE000] ?? "");
  return { texte: t, masques };
}
