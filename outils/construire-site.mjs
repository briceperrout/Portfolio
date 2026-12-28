// =====================================================================
//  Construit le site publié en production (Cloudflare Pages, voir README.md), sans dépendance.
//
//   node outils/construire-site.mjs           copie le site dans site/ (ignoré par Git)
//
//  Liste blanche : uniquement les fichiers que l'application charge (tableau SHELL du service worker), le service
//  worker, les licences des polices, les en-têtes de sécurité (_headers), une page 404 et les données dvf/*.json. Tout le reste (secrets, tests, sources serveur,
//  documentation) n'est jamais publié, même si on oublie de l'exclure.
// =====================================================================

import { copyFileSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { cheminsShell } from "./empreinte-shell.mjs";

const RACINE = join(dirname(fileURLToPath(import.meta.url)), "..");

// Sans 404.html, Cloudflare Pages répond à toute adresse inconnue (dont /api/statut) par la page d'accueil, avec un code 200.
const PAGE_404 = `<!DOCTYPE html>
<html lang="fr">
<head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>Page introuvable · Plan Patrimoine</title></head>
<body style="font-family: system-ui, sans-serif; margin: 3rem auto; max-width: 32rem; padding: 0 1rem"><h1>Page introuvable</h1><p><a href="/">Ouvrir Plan Patrimoine</a></p></body>
</html>
`;

/** Copie le site dans `sortie` et renvoie la liste des fichiers copiés. Un fichier manquant arrête la construction. */
export function construire(sortie, racine = RACINE) {
  const shell = cheminsShell(readFileSync(join(racine, "service-worker.js"), "utf8")).map((c) => (c === "./" ? "index.html" : c));
  const dans = (dossier, extension) => readdirSync(join(racine, dossier)).filter((n) => n.endsWith(extension)).map((n) => `${dossier}/${n}`);
  const fichiers = [...new Set([...shell, "service-worker.js", "_headers", ...dans("vendor/fonts", ".txt"), ...dans("dvf", ".json")])];
  for (const f of fichiers) { mkdirSync(dirname(join(sortie, f)), { recursive: true }); copyFileSync(join(racine, f), join(sortie, f)); }
  writeFileSync(join(sortie, "404.html"), PAGE_404);
  return [...fichiers, "404.html"];
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const sortie = join(RACINE, "site");
  rmSync(sortie, { recursive: true, force: true });
  console.log(`${construire(sortie).length} fichiers dans site/`);
}
