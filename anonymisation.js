// =====================================================================
//  anonymisation.js — masquage des données personnelles avant tout envoi au cloud. Pur, aucun DOM.
//  Règles : anonymisation.json (source unique, aussi lue par serveur.py, qui en porte le même moteur).
//  Utilisé par assistant.js (navigateur, première ligne de défense : montants → jetons {Mn} résolus en local)
//  et par worker.js (production, seconde ligne, mode strict : montants → « [montant] »).
//
//  Déroulé : 1. règles « avant » (identifiants : e-mail, IBAN, téléphone, carte, puis noms, adresses, dates de naissance) ;
//            2. « exceptions » : passages protégés (pourcentages, durées, années, articles de loi, indices boursiers,
//               jetons {Mn}), remplacés le temps du traitement par un caractère d'usage privé (U+E000…) ;
//            3. règles « apres » (établissements, montants), puis restauration des passages protégés.
//  Concordance avec serveur.py vérifiée sur le corpus test_anonymisation.json (test_anonymisation.mjs).
// =====================================================================

import REGLES from "./anonymisation.json" with { type: "json" };

const PRIVE = /[-]/gu;
const echapperMotif = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/** Liste de termes → motif alterné, du plus long au plus court, apostrophes droite et courbe confondues. */
function motifListe(termes, bordure) {
  const alternatives = [...termes].sort((a, b) => b.length - a.length).map((t) => echapperMotif(t).replace(/['’]/g, "['’]"));
  return `(?<![${bordure}])(?:${alternatives.join("|")})(?![${bordure}])`;
}

/** Compile un jeu de règles (même forme qu'anonymisation.json). */
export function compilerRegles(R = REGLES) {
  const compiler = (r) => ({ ...r, re: new RegExp(r.liste ? motifListe(R[r.liste], R.bordureListe) : r.motif, r.i ? "giu" : "gu") });
  return { avant: R.avant.map(compiler), exceptions: R.exceptions.map(compiler), apres: R.apres.map(compiler) };
}
const DEFAUT = compilerRegles();

/**
 * Masque les données personnelles de `texte`. `strict` (contenu de l'utilisateur) ajoute noms, adresses, dates,
 * établissements et montants ; sans `strict` (prompt système public) seuls les identifiants sont masqués.
 * `montant(texte)` (facultatif) fournit le remplaçant d'un montant (jeton {Mn} côté navigateur) ; null → remplacement par défaut.
 * @returns {{ texte: string, masques: number }}
 */
export function anonymiser(texte, { strict = true, montant = null } = {}, regles = DEFAUT) {
  let t = String(texte ?? "").replace(PRIVE, ""), masques = 0;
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
  const gardes = [];
  for (const ex of regles.exceptions) t = t.replace(ex.re, (m) => { gardes.push(m); return String.fromCharCode(0xE000 + gardes.length - 1); });
  regles.apres.forEach(appliquer);
  t = t.replace(PRIVE, (c) => gardes[c.charCodeAt(0) - 0xE000] ?? "");
  return { texte: t, masques };
}
