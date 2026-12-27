// Campagne : poser chaque question dans chaque configuration, garder les réponses, reprendre où on s'est arrêté (eval/SPEC.md, section 7).
//   node eval/campagne.mjs <nom> [--max n] [--url http://localhost:8080]
import { execFileSync } from "node:child_process";
import { appendFileSync, existsSync, mkdirSync, readFileSync, rmSync, truncateSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { setTimeout as dormir } from "node:timers/promises";
import { fileURLToPath, pathToFileURL } from "node:url";
import { extraireBalises, nettoyerCitations } from "../assistant.js";
import { creerEnvoyeur } from "./envoi.mjs";
import { chargerQuestions } from "./questions.mjs";
import { CONFIGURATIONS, construireContexte, empreinte, preparer } from "./requetes.mjs";

const { raisonnement: MODELE_APPROFONDI } = JSON.parse(readFileSync(new URL("../config-ia.json", import.meta.url), "utf8")).modeles;
/** Libellé de serveur.py quand le modèle rapide remplace celui de raisonnement. */
const REMPLACANT = /\(raisonnement élevé ·/;
const ORDRE = ["local", "normal", "sans-extraits", "approfondi"];

/** Nom unique d'une réponse : « pea-plafond normal 1 ». */
export const cle = (l) => `${l.id} ${l.configuration} ${l.passage}`;
/** Dossier d'une campagne : eval/resultats/<nom>, ignoré par Git. */
export function dossierCampagne(nom) {
  if (!/^[a-z0-9][a-z0-9-]*$/i.test(nom ?? "")) throw new Error("nom de campagne attendu : lettres, chiffres et tirets");
  return fileURLToPath(new URL(`./resultats/${nom}`, import.meta.url));
}

/** Lignes d'un fichier JSONL. Une dernière ligne sans fin (arrêt brutal pendant l'écriture) est laissée de côté. */
export function lireLignes(fichier) {
  if (!existsSync(fichier)) return [];
  return readFileSync(fichier, "utf8").split("\n").slice(0, -1).map((l, i) => {
    try { return JSON.parse(l); } catch { throw new Error(`${fichier}, ligne ${i + 1} : illisible`); }
  });
}

export function retirerLigneCoupee(fichier) {
  if (!existsSync(fichier)) return;
  const brut = readFileSync(fichier), fin = brut.lastIndexOf(10) + 1;
  if (fin < brut.length) truncateSync(fichier, fin);
}

/** Réponses enregistrées ; la première seulement si une même question a été posée deux fois. */
export function lireReponses(dossier) {
  const vues = new Set();
  return lireLignes(join(dossier, "reponses.jsonl")).filter((l) => !vues.has(cle(l)) && vues.add(cle(l)));
}
/** Questions restées sans réponse, dans l'ordre : { id, configuration, passage, code, le }. */
export const lireEchecs = (dossier) => lireLignes(join(dossier, "echecs.jsonl"));

/** Un seul lancement à la fois par campagne ; le verrou d'un processus disparu est repris. */
export async function verrouiller(dossier) {
  const verrou = join(dossier, "verrou");
  try { writeFileSync(verrou, String(process.pid), { flag: "wx" }); } catch (e) {
    if (e.code !== "EEXIST") throw e;
    const enCours = (n) => new Error(`campagne déjà en cours (processus ${n}). Si ce n'est pas le cas, supprime ${verrou}`);
    const pid = Number(readFileSync(verrou, "utf8"));
    let vivant = false;
    if (pid > 0) try { process.kill(pid, 0); vivant = true; } catch (x) { vivant = x.code === "EPERM"; }
    if (vivant) throw enCours(pid);
    writeFileSync(verrou, String(process.pid));
    await dormir(200); // deux lancements ont pu le reprendre au même instant : seul le dernier inscrit continue
    const gagnant = Number(readFileSync(verrou, "utf8"));
    if (gagnant !== process.pid) throw enCours(gagnant);
  }
  const liberer = () => rmSync(verrou, { force: true });
  process.once("exit", liberer);
  return () => { process.off("exit", liberer); liberer(); };
}

function controlerEmpreinte(dossier, questions, ctx, commit) {
  const fichier = join(dossier, "campagne.json"), actuelle = empreinte(questions, ctx);
  if (existsSync(fichier)) {
    let depart;
    try { depart = JSON.parse(readFileSync(fichier, "utf8")).empreinte; } catch { throw new Error(`${fichier} : illisible`); }
    if (depart !== actuelle) throw new Error(`empreinte ${actuelle} au lieu de ${depart} : l'assistant, les fiches, les taux, le profil ou les questions ont changé. Lance une nouvelle campagne.`);
  } else if (lireReponses(dossier).length) throw new Error(`${fichier} manque : impossible de vérifier que les requêtes n'ont pas changé`);
  else writeFileSync(fichier, `${JSON.stringify({ empreinte: actuelle, commit, le: new Date().toISOString(), questions: questions.map((q) => q.id) }, null, 2)}\n`);
}

/**
 * Pose les questions validées restantes, une à la fois, et écrit chaque réponse aussitôt.
 * `arrets` donne la raison par configuration, ou sous `tout` quand la campagne entière s'arrête.
 */
export async function lancerCampagne({ questions, ctx, dossier, base, pause = 2500, max = Infinity, journal = console.log }) {
  mkdirSync(dossier, { recursive: true });
  const liberer = await verrouiller(dossier), fichier = join(dossier, "reponses.jsonl"), echecsFichier = join(dossier, "echecs.jsonl");
  try {
    const commit = execFileSync("git", ["rev-parse", "--short", "HEAD"], { cwd: fileURLToPath(new URL(".", import.meta.url)), encoding: "utf8" }).trim();
    const validees = questions.filter((q) => q.valide), maintenant = () => new Date().toISOString();
    retirerLigneCoupee(fichier);
    retirerLigneCoupee(echecsFichier);
    controlerEmpreinte(dossier, validees, ctx, commit);
    const faites = new Set(lireReponses(dossier).map(cle));
    const aFaire = ORDRE.flatMap((configuration) => Array.from({ length: CONFIGURATIONS[configuration] }, (_, i) => validees.map((q) => ({ q, id: q.id, configuration, passage: i + 1 }))).flat())
      .filter((l) => !faites.has(cle(l)));
    const arrets = {}, envoyeur = creerEnvoyeur({ base, pause });
    let ecrites = 0;

    for (const { q, id, configuration, passage } of aFaire) {
      if (ecrites >= max || arrets.tout) break;
      if (arrets[configuration]) continue;
      const { requete = null, montants = {}, texte: local } = preparer(q, configuration, ctx);
      const r = requete ? await envoyeur.demander(requete) : { ok: true, texte: local, modele: "local", duree: 0 };
      if (!r.ok) {
        journal(`${configuration} ${passage}  ${id}  pas de réponse (${r.code})`);
        appendFileSync(echecsFichier, `${JSON.stringify({ id, configuration, passage, code: r.code, le: maintenant() })}\n`);
        if (r.code === "quota_journalier") arrets[configuration] = "quota du jour atteint (quota_journalier)";
        else if (envoyeur.arret) arrets.tout = envoyeur.arret;
        continue;
      }
      if (configuration === "approfondi" && r.modele !== MODELE_APPROFONDI) { arrets.approfondi = `réponse de « ${r.modele} » au lieu de ${MODELE_APPROFONDI}, non gardée`; continue; }
      if (requete && configuration !== "approfondi" && REMPLACANT.test(r.modele)) { // quota du raisonnement épuisé : la question sera refaite
        journal(`${configuration} ${passage}  ${id}  réponse de remplacement non gardée`);
        appendFileSync(echecsFichier, `${JSON.stringify({ id, configuration, passage, code: "repli_rapide", le: maintenant() })}\n`);
        continue;
      }
      const b = requete ? extraireBalises(r.texte, montants) : { texte: r.texte, suggestions: [] };
      appendFileSync(fichier, `${JSON.stringify({ id, configuration, passage, modele: r.modele, duree: r.duree, brut: r.texte, texte: nettoyerCitations(b.texte), suggestions: b.suggestions, requete, montants, commit, le: maintenant() })}\n`);
      ecrites += 1;
      journal(`${configuration} ${passage}  ${id}  ${r.modele}  ${(r.duree / 1000).toFixed(1)} s`);
    }
    return { ecrites, restantes: aFaire.length - ecrites, arrets };
  } finally { liberer(); }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const { parseArgs } = await import("node:util");
  process.on("SIGINT", () => process.exit(130));
  process.on("SIGTERM", () => process.exit(143));
  try {
    const { values, positionals } = parseArgs({ allowPositionals: true, options: { max: { type: "string" }, url: { type: "string", default: "http://localhost:8080" } } });
    const max = values.max === undefined ? Infinity : Number(values.max);
    if (!(max > 0)) throw new Error("--max attend un nombre positif");
    const r = await lancerCampagne({ questions: chargerQuestions(), ctx: construireContexte(), dossier: dossierCampagne(positionals[0]), base: values.url, max });
    console.log(`\n${r.ecrites} réponse(s) enregistrée(s), ${r.restantes} restante(s).`);
    for (const [quoi, raison] of Object.entries(r.arrets)) console.log(`Arrêt (${quoi}) : ${raison}`);
    if (r.restantes) console.log("Relance la même commande pour continuer.");
  } catch (e) { console.error(e.message); process.exitCode = 1; }
}
