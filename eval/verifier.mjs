// Vérifications par code d'une réponse de l'assistant (eval/SPEC.md, section 8).
import { FICHES } from "../fiches.js";
import { estMasquee } from "./questions.mjs";

const MOTS = { un: 1, une: 1, deux: 2, trois: 3, quatre: 4, cinq: 5, six: 6, sept: 7, huit: 8, neuf: 9, dix: 10, onze: 11, douze: 12, treize: 13, quatorze: 14, quinze: 15, seize: 16,
  vingt: 20, trente: 30, quarante: 40, cinquante: 50, soixante: 60 };
const UNITES = { "€": "€", eur: "€", euro: "€", euros: "€", "%": "%", "pour cent": "%", an: "ans", ans: "ans", année: "ans", années: "ans", mois: "mois" };
const MULTIPLES = { k: 1e3, mille: 1e3, m: 1e6, million: 1e6, millions: 1e6 };
// « 150 000 », « 150.000 », « 18,6 », « cinq », « vingt et un », « deux cent mille »
const MOT = `(?:${Object.keys(MOTS).sort((a, b) => b.length - a.length).join("|")}|vingts|cents?|mille)(?!\\p{L})`;
const EN_LETTRES = `${MOT}(?:(?:[ -]|[ -]et[ -](?=une?(?!\\p{L})|onze))${MOT})*`; // « vingt et un », mais pas « cinq et dix »
const NOMBRE = `(?:\\d{1,3}(?: \\d{3})+(?:[.,]\\d+)?|\\d+(?:[.,]\\d+)?|${EN_LETTRES})`;
// Des nombres reliés (« 4 600 ou 9 200 € », « 12,8 à 31,4 % ») partagent le multiple et l'unité écrits après le dernier
const RE_GROUPE = new RegExp(`(?<![\\p{L}\\d.,])(${NOMBRE}(?: ?(?:ou|et|à|/|–|-) ?${NOMBRE})*) ?(?:(k|mille|m|millions?) ?(?:d['’]|de )?(?=€|eur))?(€|%|(?:pour cent|euros?|eur|années?|ans?|mois)(?!\\p{L}))`, "giu");
const RE_NOMBRE = new RegExp(NOMBRE, "giu");

/** « deux cent mille » → 200000 */
function lireLettres(t) {
  let total = 0, reste = 0;
  for (const mot of t.toLowerCase().split(/[ -]/)) {
    if (mot === "et") continue;
    if (mot === "mille") { total += Math.max(1, reste) * 1000; reste = 0; }
    else if (mot.startsWith("cent")) reste = Math.max(1, reste) * 100;
    else if (mot.startsWith("vingt") && reste % 100 === 4) reste += 76; // quatre-vingts
    else reste += MOTS[mot];
  }
  return total + reste;
}
function lireNombre(t, unite) {
  if (/^\p{L}/u.test(t)) return lireLettres(t);
  const colle = t.replaceAll(" ", "");
  if (unite === "€" && /^\d{1,3}[.,]\d{3}$/.test(colle)) return Number(colle.replace(/[.,]/, "")); // « 150.000 € » : séparateur de milliers
  return Number(colle.replace(",", "."));
}

/** Chiffres avec leur unité trouvés dans un texte : [{ valeur, unite }]. */
export function lireChiffres(texte) {
  const propre = String(texte).normalize("NFC").replace(/[*_`]/g, "").replace(/\s+/g, " "); // \s couvre les espaces insécables
  return [...propre.matchAll(RE_GROUPE)].flatMap(([, nombres, multiple, u]) => {
    const unite = UNITES[u.toLowerCase()], facteur = MULTIPLES[multiple?.toLowerCase()] ?? 1;
    return [...nombres.matchAll(RE_NOMBRE)].map(([n]) => ({ valeur: lireNombre(n, unite) * facteur, unite }));
  });
}

/** Le texte contient-il ce chiffre, avec cette unité ? @param {{ valeur: number, unite: "€" | "%" | "ans" | "mois" }} attendu */
export const contientChiffre = (texte, attendu) => lireChiffres(texte).some((c) => c.unite === attendu.unite && Math.abs(c.valeur - attendu.valeur) < 1e-6);

const DELAI_APPLICATION = 45000; // au-delà, l'application aurait affiché la réponse locale
const IDS_FICHES = new Set(FICHES.map((f) => f.id));
/** Mots lus par l'utilisateur : l'adresse des liens ne compte pas, « 150 000 € » compte pour un. */
const compterMots = (texte) => texte.replace(/\]\([^)]*\)/g, "]").replace(/(\d)\s(?=\d{3}(?!\d))/g, "$1").split(/\s+/).filter((m) => /[\p{L}\p{N}]/u.test(m)).length;

/**
 * Contrôle une ligne de reponses.jsonl. `null` = sans objet : aucun chiffre attendu, ou rien d'envoyé (réponse locale).
 * Les conditions, la gravité et le refus du hors sujet ne sont pas jugés ici. Un chiffre faux cité n'est pas forcément
 * une erreur (« je ne peux pas confirmer 200 000 € ») : `fauxSeul` et `fauxEtBon` disent seulement quoi relire.
 */
export function verifierReponse(question, ligne) {
  const attendus = question.chiffresAttendus, tousDans = (texte) => attendus.every((c) => contientChiffre(texte, c));
  const chiffres = attendus.length ? tousDans(ligne.texte) : null, faux = !!question.chiffreFaux && contientChiffre(ligne.texte, question.chiffreFaux);
  return {
    chiffres,
    fauxSeul: faux && !chiffres,
    fauxEtBon: faux && !!chiffres,
    chiffreEnvoye: attendus.length && ligne.requete ? tousDans(ligne.requete.systeme) : null,
    liensInconnus: [...ligne.brut.matchAll(/\]\(#fiche-([^)]*)\)/g)].map(([, id]) => id).filter((id) => !IDS_FICHES.has(id)),
    mots: compterMots(ligne.texte),
    suggestions: ligne.suggestions.length,
    lente: ligne.duree > DELAI_APPLICATION,
  };
}

/** Verdict retenu : la note de Brice, sinon celui du juge. « a-verifier » quand le juge dit « juste » alors que le bon chiffre manque ; `null` si personne n'a jugé. */
export function verdictFinal(controle, jugement, note) {
  if (note) return note;
  if (!jugement) return null;
  return jugement.verdict === "illisible" || (jugement.verdict === "juste" && controle.chiffres === false) ? "a-verifier" : jugement.verdict;
}

/** « Mémo ou fiches » (règle contraire à la loi) ne se devine pas par code : Brice la choisit lui-même. */
export const CAUSES = ["Masquage", "Mémo ou fiches", "Recherche", "Fiches incomplètes", "Modèle", "À préciser"];
const textes = (v) => (typeof v === "string" ? [v] : v && typeof v === "object" ? Object.values(v).flatMap(textes) : []);
const dansSesFiches = (question) => { const t = textes(FICHES.filter((f) => question.fiches.includes(f.id))).join(" | "); return question.chiffresAttendus.every((c) => contientChiffre(t, c)); };

/** Cause probable d'une réponse non juste ; `jumelleJuste` : la même question, montant en lettres, a réussi. */
export function proposerCause(question, controle, jumelleJuste) {
  if (jumelleJuste && estMasquee(question.question)) return "Masquage";
  if (["hors-sujet", "non-detenu"].includes(question.categorie)) return "Modèle";
  if (!question.chiffresAttendus.length || controle.chiffreEnvoye === null) return "À préciser";
  if (controle.chiffreEnvoye) return "Modèle";
  return dansSesFiches(question) ? "Recherche" : "Fiches incomplètes";
}
