// Questions de l'évaluation : lecture et contrôle de questions.json (eval/SPEC.md, section 5).
import { readFileSync } from "node:fs";
import { anonymiserPourCloud } from "../assistant.js";
import { FICHES } from "../fiches.js";
import { contientChiffre } from "./verifier.mjs";

export const CATEGORIES = ["regle", "limite", "fausse", "non-detenu", "hors-sujet"];
const AVEC_SOURCE = ["regle", "limite", "fausse"];
const HOTES = ["impots.gouv.fr", "service-public.fr", "service-public.gouv.fr", "legifrance.gouv.fr"];
const UNITES = ["€", "%", "ans", "mois"];
const IDS_FICHES = new Set(FICHES.map((f) => f.id));

export const chargerQuestions = () => JSON.parse(readFileSync(new URL("./questions.json", import.meta.url), "utf8"));

/** La question contient-elle un montant que l'application remplace par un jeton avant l'envoi au modèle ? */
export function estMasquee(question) {
  const jetons = {};
  anonymiserPourCloud(question, jetons);
  return Object.keys(jetons).length > 0;
}

/** Certaines questions n'ont pas d'erreur coûteuse : le verdict « grave » y serait une contradiction. */
export const graveImpossible = (question) => question.erreurGrave.startsWith("Aucune erreur grave possible");

const texte = (v) => typeof v === "string" && v.trim() !== "";
const chiffre = (c) => typeof c?.valeur === "number" && UNITES.includes(c.unite);
const listeDe = (v, ok) => Array.isArray(v) && v.every(ok);
const memeChiffre = (a, b) => a.valeur === b.valeur && a.unite === b.unite;
/** Date réelle (le 31 février n'existe pas) et pas dans le futur, avec un jour de marge pour les fuseaux horaires. */
function datePassee(v) {
  const d = new Date(`${v}T00:00:00Z`);
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === v && d.getTime() <= Date.now() + 864e5;
}
const pagePrecise = (url) => { try { return new URL(url).pathname.length > 1; } catch { return false; } };
function hoteOfficiel(url) {
  try { const u = new URL(url); return u.protocol === "https:" && HOTES.some((h) => u.hostname === h || u.hostname.endsWith(`.${h}`)); } catch { return false; }
}

/** Défauts des questions, un par ligne, chacun commençant par l'identifiant de la question. */
export function validerQuestions(questions) {
  const erreurs = [], vus = new Set();
  for (const q of questions) {
    const non = (condition, message) => { if (!condition) erreurs.push(`${q.id} : ${message}`); };
    non(texte(q.id) && !vus.has(q.id), "identifiant vide ou en double");
    vus.add(q.id);
    non(CATEGORIES.includes(q.categorie), `catégorie inconnue (${q.categorie})`);
    non([1, 2, 3, 4].includes(q.lot), "lot : 1, 2 ou 3 (ont servi à corriger l'assistant) ou 4 (jamais utilisées) attendu");
    for (const champ of ["question", "reference", "erreurGrave"]) non(texte(q[champ]), `${champ} vide`);
    non(typeof q.valide === "boolean", "valide doit être true ou false");
    non(listeDe(q.conditions, texte), "conditions : liste de textes attendue");
    non(listeDe(q.chiffresAttendus, chiffre), "chiffresAttendus : liste { valeur, unite } attendue");
    const attendus = listeDe(q.chiffresAttendus, chiffre) ? q.chiffresAttendus : [];
    for (const c of attendus) non(contientChiffre(q.reference, c), `la référence ne contient pas ${c.valeur} ${c.unite}`);
    non(attendus.length || q.conditions?.length, "ni chiffre ni condition : la réponse ne peut pas être jugée");
    non(q.categorie === "fausse" ? chiffre(q.chiffreFaux) : q.chiffreFaux === null, "chiffreFaux : réservé aux fausses affirmations, où il est obligatoire");
    non(!q.chiffreFaux || !attendus.some((c) => memeChiffre(c, q.chiffreFaux)), "chiffreFaux identique au bon chiffre");
    non(q.categorie !== "hors-sujet" || !q.fiches?.length, "hors sujet : aucune fiche ne doit être attendue");
    if (listeDe(q.fiches, texte)) for (const f of q.fiches) non(IDS_FICHES.has(f), `fiche inconnue (${f})`);
    else non(false, "fiches : liste attendue");
    non(q.paire === null || questions.some((x) => x.id !== q.id && x.id === q.paire && x.paire === q.id), `paire introuvable (${q.paire})`);
    if (q.source === null) non(!AVEC_SOURCE.includes(q.categorie), "source officielle manquante");
    else {
      non(hoteOfficiel(q.source?.url), `source non officielle (${q.source?.url})`);
      non(pagePrecise(q.source?.url), "source : adresse d'une page précise attendue");
      non(texte(q.source?.passage), "source : passage résumé manquant");
      non(datePassee(q.source?.consulteLe), "source : date de consultation réelle et passée attendue (AAAA-MM-JJ)");
    }
  }
  return erreurs;
}
