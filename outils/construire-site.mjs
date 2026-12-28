// =====================================================================
//  Construit le site publié en production (Render, voir render.yaml), sans dépendance.
//
//   node outils/construire-site.mjs           copie le site dans site/ (ignoré par Git)
//
//  Liste blanche : uniquement les fichiers que l'application charge (tableau SHELL du service worker), le service
//  worker, les licences des polices et les données dvf/*.json. Tout le reste (secrets, tests, sources serveur,
//  documentation) n'est jamais publié, même si on oublie de l'exclure.
// =====================================================================

import { copyFileSync, mkdirSync, readFileSync, readdirSync, rmSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { cheminsShell } from "./empreinte-shell.mjs";

const RACINE = join(dirname(fileURLToPath(import.meta.url)), "..");

/** Copie le site dans `sortie` et renvoie la liste des fichiers copiés. Un fichier manquant arrête la construction. */
export function construire(sortie, racine = RACINE) {
  const shell = cheminsShell(readFileSync(join(racine, "service-worker.js"), "utf8")).map((c) => (c === "./" ? "index.html" : c));
  const dans = (dossier, extension) => readdirSync(join(racine, dossier)).filter((n) => n.endsWith(extension)).map((n) => `${dossier}/${n}`);
  const fichiers = [...new Set([...shell, "service-worker.js", ...dans("vendor/fonts", ".txt"), ...dans("dvf", ".json")])];
  for (const f of fichiers) { mkdirSync(dirname(join(sortie, f)), { recursive: true }); copyFileSync(join(racine, f), join(sortie, f)); }
  return fichiers;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const sortie = join(RACINE, "site");
  rmSync(sortie, { recursive: true, force: true });
  console.log(`${construire(sortie).length} fichiers copiés dans site/`);
}
