// Vérifications par code d'une réponse de l'assistant (eval/SPEC.md, section 8).
import { FICHES } from "../fiches.js";

const EN_LETTRES = ["un", "deux", "trois", "quatre", "cinq", "six", "sept", "huit", "neuf", "dix", "onze", "douze"];
const UNITES = { "€": "€", euro: "€", euros: "€", "%": "%", "pour cent": "%", an: "ans", ans: "ans", année: "ans", années: "ans", mois: "mois" };
const MULTIPLES = { k: 1e3, mille: 1e3, m: 1e6, million: 1e6, millions: 1e6 };
// « 150 000 », « 150.000 », « 18,6 », ou « cinq » (mais pas la fin de « dix-huit » ni de « vingt et un »)
const NOMBRE = `(?:\\d{1,3}(?: \\d{3})+(?:[.,]\\d+)?|\\d+(?:[.,]\\d+)?|(?<!-|(?:vingt|trente|quarante|cinquante|soixante) (?:et )?)(?:une|${EN_LETTRES.join("|")})(?!\\p{L}))`;
// Des nombres reliés (« 4 600 ou 9 200 € », « 12,8 à 31,4 % ») partagent le multiple et l'unité écrits après le dernier
const RE_GROUPE = new RegExp(`(?<![\\p{L}\\d.,])(${NOMBRE}(?: ?(?:ou|et|à|/|–|-) ?${NOMBRE})*) ?(?:(k|mille|m|millions?) ?(?:d['’]|de )?(?=€|euro))?(€|%|(?:pour cent|euros?|années?|ans?|mois)(?!\\p{L}))`, "giu");
const RE_NOMBRE = new RegExp(NOMBRE, "giu");

function lireNombre(t, unite) {
  const lettres = EN_LETTRES.indexOf(t.toLowerCase());
  if (lettres >= 0 || /^une$/i.test(t)) return Math.max(1, lettres + 1);
  const colle = t.replaceAll(" ", "");
  if (unite === "€" && /^\d{1,3}[.,]\d{3}$/.test(colle)) return Number(colle.replace(/[.,]/, "")); // « 150.000 € » : séparateur de milliers
  return Number(colle.replace(",", "."));
}

/** Chiffres avec leur unité trouvés dans un texte : [{ valeur, unite }]. */
export function lireChiffres(texte) {
  const propre = String(texte).normalize("NFC").replace(/\*\*/g, "").replace(/\s+/g, " "); // \s couvre les espaces insécables
  return [...propre.matchAll(RE_GROUPE)].flatMap(([, nombres, multiple, u]) => {
    const unite = UNITES[u.toLowerCase()], facteur = MULTIPLES[multiple?.toLowerCase()] ?? 1;
    return [...nombres.matchAll(RE_NOMBRE)].map(([n]) => ({ valeur: lireNombre(n, unite) * facteur, unite }));
  });
}

/** Le texte contient-il ce chiffre, avec cette unité ? @param {{ valeur: number, unite: "€" | "%" | "ans" | "mois" }} attendu */
export const contientChiffre = (texte, attendu) => lireChiffres(texte).some((c) => c.unite === attendu.unite && Math.abs(c.valeur - attendu.valeur) < 1e-6);

const IDS_FICHES = new Set(FICHES.map((f) => f.id));
/** Mots lus par l'utilisateur : l'adresse des liens ne compte pas, « 150 000 € » compte pour un. */
const compterMots = (texte) => texte.replace(/\]\([^)]*\)/g, "]").replace(/(\d)\s(?=\d{3}(?!\d))/g, "$1").split(/\s+/).filter((m) => /[\p{L}\p{N}]/u.test(m)).length;

/**
 * Contrôle une ligne de reponses.jsonl. `null` = sans objet : aucun chiffre attendu, ou rien d'envoyé (réponse locale).
 * Les conditions, la gravité et le refus du hors sujet ne sont pas jugés ici.
 */
export function verifierReponse(question, ligne) {
  const attendus = question.chiffresAttendus, tousDans = (texte) => attendus.every((c) => contientChiffre(texte, c));
  const chiffres = attendus.length ? tousDans(ligne.texte) : null;
  return {
    chiffres,
    erreurReprise: !!question.chiffreFaux && chiffres === false && contientChiffre(ligne.texte, question.chiffreFaux), // citer l'erreur pour la corriger est normal
    chiffreEnvoye: attendus.length && ligne.requete ? tousDans(ligne.requete.systeme) : null,
    liensInconnus: [...ligne.brut.matchAll(/\]\(#fiche-([^)]*)\)/g)].map(([, id]) => id).filter((id) => !IDS_FICHES.has(id)),
    mots: compterMots(ligne.texte),
    suggestions: ligne.suggestions.length,
  };
}
