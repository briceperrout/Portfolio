// Questions de l'évaluation : lecture et contrôle de questions.json (eval/SPEC.md, section 5).
import { readFileSync } from "node:fs";
import { anonymiserPourCloud } from "../assistant.js";
import { FICHES } from "../fiches.js";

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

const texte = (v) => typeof v === "string" && v.trim() !== "";
const chiffre = (c) => typeof c?.valeur === "number" && UNITES.includes(c.unite);
const listeDe = (v, ok) => Array.isArray(v) && v.every(ok);
const dateIso = (v) => /^\d{4}-\d{2}-\d{2}$/.test(v) && !Number.isNaN(Date.parse(v));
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
    for (const champ of ["question", "reference", "erreurGrave"]) non(texte(q[champ]), `${champ} vide`);
    non(typeof q.valide === "boolean", "valide doit être true ou false");
    non(listeDe(q.conditions, texte), "conditions : liste de textes attendue");
    non(listeDe(q.chiffresAttendus, chiffre), "chiffresAttendus : liste { valeur, unite } attendue");
    non(q.categorie === "fausse" ? chiffre(q.chiffreFaux) : q.chiffreFaux === null, "chiffreFaux : réservé aux fausses affirmations, où il est obligatoire");
    if (listeDe(q.fiches, texte)) for (const f of q.fiches) non(IDS_FICHES.has(f), `fiche inconnue (${f})`);
    else non(false, "fiches : liste attendue");
    non(q.paire === null || questions.some((x) => x.id === q.paire && x.paire === q.id), `paire introuvable (${q.paire})`);
    if (q.source === null) non(!AVEC_SOURCE.includes(q.categorie), "source officielle manquante");
    else {
      non(hoteOfficiel(q.source?.url), `source non officielle (${q.source?.url})`);
      non(texte(q.source?.passage), "source : passage résumé manquant");
      non(dateIso(q.source?.consulteLe), "source : date de consultation attendue au format AAAA-MM-JJ");
    }
  }
  return erreurs;
}
