// Campagne : poser chaque question dans chaque configuration, garder les réponses, reprendre où on s'est arrêté (eval/SPEC.md, section 7).
//   node eval/campagne.mjs <nom> [--max n] [--url http://localhost:8080]
import { execFileSync } from "node:child_process";
import { appendFileSync, existsSync, mkdirSync, readFileSync, rmSync, truncateSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { setTimeout as dormir } from "node:timers/promises";
import { fileURLToPath, pathToFileURL } from "node:url";
import { extraireBalises, nettoyerCitations } from "../assistant.js";
import { envoyer } from "./envoi.mjs";
import { chargerQuestions } from "./questions.mjs";
import { CONFIGURATIONS, construireContexte, empreinte, preparer } from "./requetes.mjs";

const ORDRE = ["local", "normal", "sans-extraits", "approfondi"];
const DELAI_APPLICATION = 45000; // au-delà, l'application affiche la réponse locale
const ARRETS_IMMEDIATS = new Set(["serveur", "no_key", "openai_401", "origine_refusee"]);
const ECHECS_DE_SUITE = 3;

const cle = (l) => `${l.id} ${l.configuration} ${l.passage}`;
/** Dossier d'une campagne : eval/resultats/<nom>, ignoré par Git. */
export function dossierCampagne(nom) {
  if (!/^[a-z0-9][a-z0-9-]*$/i.test(nom ?? "")) throw new Error("nom de campagne attendu : lettres, chiffres et tirets");
  return fileURLToPath(new URL(`./resultats/${nom}`, import.meta.url));
}

/** Réponses enregistrées. Une dernière ligne sans fin (arrêt brutal pendant l'écriture) est laissée de côté. */
export function lireReponses(dossier) {
  const fichier = join(dossier, "reponses.jsonl");
  if (!existsSync(fichier)) return [];
  return readFileSync(fichier, "utf8").split("\n").slice(0, -1).map((l, i) => {
    try { return JSON.parse(l); } catch { throw new Error(`${fichier}, ligne ${i + 1} : illisible`); }
  });
}

function retirerLigneCoupee(fichier) {
  if (!existsSync(fichier)) return;
  const brut = readFileSync(fichier), fin = brut.lastIndexOf(10) + 1;
  if (fin < brut.length) truncateSync(fichier, fin);
}

/** Un seul lancement à la fois par campagne ; le verrou d'un processus disparu est repris. */
function verrouiller(dossier) {
  const verrou = join(dossier, "verrou");
  try { writeFileSync(verrou, String(process.pid), { flag: "wx" }); } catch (e) {
    if (e.code !== "EEXIST") throw e;
    const pid = Number(readFileSync(verrou, "utf8"));
    let vivant = false;
    if (pid > 0) try { process.kill(pid, 0); vivant = true; } catch (x) { vivant = x.code === "EPERM"; }
    if (vivant) throw new Error(`campagne déjà en cours (processus ${pid})`);
    writeFileSync(verrou, String(process.pid));
  }
  const liberer = () => rmSync(verrou, { force: true });
  process.once("exit", liberer);
  return () => { process.off("exit", liberer); liberer(); };
}

function controlerEmpreinte(dossier, questions, ctx, commit) {
  const fichier = join(dossier, "campagne.json"), actuelle = empreinte(questions, ctx);
  if (existsSync(fichier)) {
    const depart = JSON.parse(readFileSync(fichier, "utf8")).empreinte;
    if (depart !== actuelle) throw new Error(`empreinte ${actuelle} au lieu de ${depart} : l'assistant, les fiches, les taux, le profil ou les questions ont changé. Lance une nouvelle campagne.`);
  } else if (lireReponses(dossier).length) throw new Error(`${fichier} manque : impossible de vérifier que les requêtes n'ont pas changé`);
  else writeFileSync(fichier, `${JSON.stringify({ empreinte: actuelle, commit, le: new Date().toISOString() }, null, 2)}\n`);
}

/**
 * Pose les questions restantes, une à la fois, et écrit chaque réponse aussitôt.
 * `arrets` donne la raison par configuration, ou sous `tout` quand la campagne entière s'arrête.
 */
export async function lancerCampagne({ questions, ctx, dossier, base, pause = 2500, max = Infinity, journal = console.log }) {
  mkdirSync(dossier, { recursive: true });
  const liberer = verrouiller(dossier), fichier = join(dossier, "reponses.jsonl");
  try {
    const commit = execFileSync("git", ["rev-parse", "--short", "HEAD"], { cwd: fileURLToPath(new URL(".", import.meta.url)), encoding: "utf8" }).trim();
    retirerLigneCoupee(fichier);
    controlerEmpreinte(dossier, questions, ctx, commit);
    const faites = new Set(lireReponses(dossier).map(cle));
    const aFaire = ORDRE.flatMap((configuration) => Array.from({ length: CONFIGURATIONS[configuration] }, (_, i) => questions.map((q) => ({ q, id: q.id, configuration, passage: i + 1 }))).flat())
      .filter((l) => !faites.has(cle(l)));
    const arrets = {};
    let ecrites = 0, echecs = 0, dernier = null;
    const envoyerApresPause = async (requete, attente) => { if (dernier) await dormir(attente); dernier = await envoyer(base, requete); return dernier; };

    for (const { q, id, configuration, passage } of aFaire) {
      if (ecrites >= max || arrets.tout) break;
      if (arrets[configuration]) continue;
      const { requete = null, montants = {}, texte: local } = preparer(q, configuration, ctx);
      let r = { ok: true, texte: local, modele: "local", duree: 0 };
      if (requete) {
        r = await envoyerApresPause(requete, pause);
        if (!r.ok && r.code !== "quota_journalier" && !ARRETS_IMMEDIATS.has(r.code)) r = await envoyerApresPause(requete, r.code === "trop_de_requetes" ? 24 * pause : pause);
      }
      if (!r.ok) {
        journal(`${configuration} ${passage}  ${id}  pas de réponse (${r.code})`);
        if (r.code === "quota_journalier") arrets[configuration] = "quota du jour atteint (quota_journalier)";
        else if (ARRETS_IMMEDIATS.has(r.code)) arrets.tout = r.code;
        else if (++echecs >= ECHECS_DE_SUITE) arrets.tout = `${echecs} questions de suite sans réponse (${r.code})`;
        continue;
      }
      echecs = 0;
      if (configuration === "approfondi" && r.modele !== "o3") { arrets.approfondi = `réponse de « ${r.modele} » au lieu d'o3, non gardée`; continue; }
      const b = requete ? extraireBalises(r.texte, montants) : { texte: r.texte, suggestions: [] };
      appendFileSync(fichier, `${JSON.stringify({ id, configuration, passage, modele: r.modele, duree: r.duree, lente: r.duree > DELAI_APPLICATION, brut: r.texte, texte: nettoyerCitations(b.texte), suggestions: b.suggestions, requete, montants, commit, le: new Date().toISOString() })}\n`);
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
    const r = await lancerCampagne({ questions: chargerQuestions().filter((q) => q.valide), ctx: construireContexte(), dossier: dossierCampagne(positionals[0]), base: values.url, max });
    console.log(`\n${r.ecrites} réponse(s) enregistrée(s), ${r.restantes} restante(s).`);
    for (const [quoi, raison] of Object.entries(r.arrets)) console.log(`Arrêt (${quoi}) : ${raison}`);
    if (r.restantes) console.log("Relance la même commande pour continuer.");
  } catch (e) { console.error(e.message); process.exitCode = 1; }
}
