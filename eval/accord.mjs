// Le juge est-il fiable ? Ses verdicts comparés aux 30 notes de Brice (eval/SPEC.md, section 9). Aucun appel réseau.
//   node eval/accord.mjs <campagne> --selection <1|2> [--notes "<texte copié depuis la page>"]
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { parseArgs } from "node:util";
import { dossierCampagne } from "./campagne.mjs";
import { lireJugements } from "./juge.mjs";
import { chargerSelection, codeSelection } from "./notation.mjs";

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

/** L'accord porte sur « juste ou non ». Une erreur grave est manquée si le juge la classe ailleurs, même en « fausse ». */
export function mesurerAccord(notes, jugements) {
  const lignes = [...notes].map(([cle, note]) => ({ cle, note, verdict: jugements.get(cle)?.verdict }));
  const clesOu = (f) => lignes.filter(f).map((l) => l.cle);
  const desaccords = clesOu(({ note, verdict }) => !verdict || verdict === "illisible" || (note === "juste") !== (verdict === "juste"));
  const gravesManquees = clesOu(({ note, verdict }) => note === "grave" && verdict !== "grave"), accords = lignes.length - desaccords.length;
  return { total: lignes.length, accords, gravesManquees, faussesAlertes: clesOu(({ note, verdict }) => verdict === "grave" && note !== "grave"), desaccords, retenu: lignes.length >= NOTES && accords >= ACCORDS_MIN && !gravesManquees.length };
}

const fichierNotes = (campagne, numero) => join(dossierCampagne(campagne), `notes-${numero}.txt`);
/** Notes déjà données pour une sélection, ou `null`. */
export function chargerNotes(campagne, numero) {
  const fichier = fichierNotes(campagne, numero);
  return existsSync(fichier) ? lireNotes(readFileSync(fichier, "utf8"), chargerSelection(campagne, numero), campagne, numero) : null;
}
/** Accord mesuré sur la dernière sélection notée, ou `null` si Brice n'a rien noté. */
export function accordActuel(campagne) {
  for (const numero of [2, 1]) {
    const notes = chargerNotes(campagne, numero);
    if (notes) return { numero, ...mesurerAccord(notes, lireJugements(dossierCampagne(campagne), chargerSelection(campagne, numero))) };
  }
  return null;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    const { values, positionals: [campagne] } = parseArgs({ allowPositionals: true, options: { selection: { type: "string", default: "1" }, notes: { type: "string" } } });
    const numero = Number(values.selection), selection = chargerSelection(campagne, numero);
    if (values.notes) {
      lireNotes(values.notes, selection, campagne, numero);
      const ancien = chargerNotes(campagne, numero);
      if (ancien) throw new Error(`notes déjà enregistrées dans ${fichierNotes(campagne, numero)} : efface ce fichier pour les remplacer`);
      writeFileSync(fichierNotes(campagne, numero), `${values.notes.trim()}\n`);
      console.log("Notes enregistrées.");
    }
    const notes = chargerNotes(campagne, numero);
    if (!notes) throw new Error("aucune note : Brice doit d'abord noter les 30 réponses");
    const jugements = lireJugements(dossierCampagne(campagne), selection), restent = selection.length - jugements.size;
    if (restent) console.log(`${restent} réponse(s) à juger : node eval/juge.mjs ${campagne} --selection ${numero}`);
    else {
      const a = mesurerAccord(notes, jugements);
      console.log(`Accord : ${a.accords} sur ${a.total} (il en faut ${ACCORDS_MIN}). Erreurs graves manquées : ${a.gravesManquees.length} (il en faut 0). Fausses alertes : ${a.faussesAlertes.length}.`);
      console.log(a.retenu ? "Le juge est retenu." : "Le juge n'est pas retenu.");
      const aLire = new Set([...a.desaccords, ...a.gravesManquees, ...a.faussesAlertes]);
      for (const r of selection.filter((x) => aLire.has(x.cle))) console.log(`\n--- ${r.cle}\nBrice : ${notes.get(r.cle)} ; juge : ${jugements.get(r.cle).verdict} (${jugements.get(r.cle).raison})\n${r.texte}`);
    }
  } catch (e) { console.error(e.message); process.exitCode = 1; }
}
