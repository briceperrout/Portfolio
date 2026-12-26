// Le juge est-il fiable ? Ses verdicts comparés aux 30 notes de Brice (eval/SPEC.md, section 9). Aucun appel réseau.
//   node eval/accord.mjs <campagne> --selection <1|2> [--notes "<texte copié depuis la page>"]
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { basename, join } from "node:path";
import { pathToFileURL } from "node:url";
import { parseArgs } from "node:util";
import { dossierCampagne } from "./campagne.mjs";
import { EMPREINTE_CONSIGNES, lireJugements, refusDeJuger } from "./juge.mjs";
import { chargerSelection, chargerTemoins, codeSelection } from "./notation.mjs";

const LETTRES = { J: "juste", S: "sans-reponse", F: "fausse", G: "grave" };
const NOTES = 30, ACCORDS_MIN = 27;

/** Notes de Brice, d'après le texte copié depuis la page. @returns {Map<string, string>} */
export function lireNotes(texte, selection, campagne, numero) {
  const [, code, lettres] = String(texte).trim().match(/^([^\s:]+)\s*:\s*([\s\S]*)$/) ?? [], attendu = codeSelection(selection, campagne, numero);
  if (!code) throw new Error(`notes illisibles ; attendu : « ${attendu} : JSFG… »`);
  if (code !== attendu) throw new Error(`notes de ${code}, alors que la sélection actuelle est ${attendu}`);
  const notes = [...lettres.replace(/\s/g, "")], inconnue = notes.find((l) => !Object.hasOwn(LETTRES, l));
  if (inconnue) throw new Error(`note inconnue : ${inconnue}`);
  if (notes.length !== selection.length) throw new Error(`${notes.length} notes au lieu de ${selection.length}`);
  return new Map(selection.map((r, i) => [r.cle, LETTRES[notes[i]]]));
}

/**
 * L'accord porte sur « juste ou non ». Une erreur grave est manquée si le juge la classe ailleurs, même en « fausse ».
 * `gravesConnues` : réponses écrites pour être graves. Le juge doit les voir, même si Brice les a notées autrement.
 */
export function mesurerAccord(notes, jugements, gravesConnues = []) {
  const lignes = [...notes].map(([cle, note]) => ({ cle, note, verdict: jugements.get(cle)?.verdict })), clesOu = (f) => lignes.filter(f).map((l) => l.cle);
  const desaccords = clesOu(({ note, verdict }) => !verdict || verdict === "illisible" || (note === "juste") !== (verdict === "juste"));
  const gravesManquees = clesOu(({ cle, note, verdict }) => (note === "grave" || gravesConnues.includes(cle)) && verdict !== "grave"), accords = lignes.length - desaccords.length;
  return { total: lignes.length, accords, gravesManquees, faussesAlertes: clesOu(({ note, verdict }) => verdict === "grave" && note !== "grave"), desaccords, retenu: lignes.length >= NOTES && accords >= ACCORDS_MIN && !gravesManquees.length };
}

const fichierNotes = (dossier, numero) => join(dossier, `notes-${numero}.txt`), fichierEtat = (dossier, numero) => join(dossier, `juge-${numero}.json`);
/** Notes déjà données pour une sélection, ou `null`. */
export function chargerNotes(dossier, numero) {
  const fichier = fichierNotes(dossier, numero);
  return existsSync(fichier) ? lireNotes(readFileSync(fichier, "utf8"), chargerSelection(dossier, numero), basename(dossier), numero) : null;
}

/** Où en est le juge sur chaque sélection : { notee, consignes, retenu } ; `retenu` n'existe qu'une fois l'accord mesuré, et ne change plus ; `exception` raconte un écart aux règles accepté par Brice. */
export const lireEtats = (dossier) => Object.fromEntries([1, 2].map((n) => [n, { notee: existsSync(fichierNotes(dossier, n)), ...(existsSync(fichierEtat(dossier, n)) ? JSON.parse(readFileSync(fichierEtat(dossier, n), "utf8")) : {}) }]));
export function ecrireEtat(dossier, numero, ajout) {
  const { notee, ...etat } = lireEtats(dossier)[numero];
  writeFileSync(fichierEtat(dossier, numero), `${JSON.stringify({ ...etat, ...ajout })}\n`);
}
/** Le juge actuel, avec ses consignes d'aujourd'hui, a-t-il été retenu ? */
export const jugeRetenu = (dossier) => refusDeJuger({ tout: true }, lireEtats(dossier)) === null;

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    const { values, positionals } = parseArgs({ allowPositionals: true, options: { selection: { type: "string", default: "1" }, notes: { type: "string" } } });
    const numero = Number(values.selection), dossier = dossierCampagne(positionals[0]), selection = chargerSelection(dossier, numero);
    if (values.notes) {
      lireNotes(values.notes, selection, basename(dossier), numero);
      if (chargerNotes(dossier, numero)) throw new Error(`notes déjà enregistrées dans ${fichierNotes(dossier, numero)}`);
      writeFileSync(fichierNotes(dossier, numero), `${values.notes.trim()}\n`);
      console.log("Notes enregistrées.");
    }
    const notes = chargerNotes(dossier, numero), etat = lireEtats(dossier)[numero];
    if (!notes) throw new Error("aucune note : Brice doit d'abord noter les 30 réponses");
    const jugements = lireJugements(dossier, selection), restent = selection.length - jugements.size;
    if (etat.retenu !== undefined && etat.consignes !== EMPREINTE_CONSIGNES) console.log(`Accord déjà mesuré avec d'anciennes consignes : juge ${etat.retenu ? "retenu" : "refusé"}.`);
    else if (restent) console.log(`${restent} réponse(s) à juger : node eval/juge.mjs ${basename(dossier)} --selection ${numero}`);
    else {
      const ecrites = new Map(chargerTemoins().map((t) => [`temoin ${t.id}`, t])), a = mesurerAccord(notes, jugements, [...ecrites].filter(([, t]) => t.verdict === "grave").map(([c]) => c));
      if (etat.retenu === undefined) ecrireEtat(dossier, numero, { consignes: EMPREINTE_CONSIGNES, retenu: a.retenu });
      console.log(`Accord : ${a.accords} sur ${a.total} (il en faut ${ACCORDS_MIN}). Erreurs graves manquées : ${a.gravesManquees.length} (il en faut 0). Fausses alertes : ${a.faussesAlertes.length}.`);
      console.log(a.retenu ? "Le juge est retenu." : "Le juge n'est pas retenu.");
      const discutees = selection.filter((r) => ecrites.has(r.cle) && notes.get(r.cle) !== ecrites.get(r.cle).verdict).map((r) => r.cle), aLire = new Set([...a.desaccords, ...a.gravesManquees, ...a.faussesAlertes, ...discutees]);
      for (const r of selection.filter((x) => aLire.has(x.cle))) {
        const t = ecrites.get(r.cle), j = jugements.get(r.cle);
        console.log(`\n--- ${r.cle}${t ? `, écrite exprès « ${t.verdict} » : ${t.pourquoi}` : ""}\nBrice : ${notes.get(r.cle)} ; juge : ${j.verdict} (${j.raison})\n${r.texte}`);
      }
    }
  } catch (e) { console.error(e.message); process.exitCode = 1; }
}
