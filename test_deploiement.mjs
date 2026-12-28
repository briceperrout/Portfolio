// Site publié sur Render (render.yaml) : fichiers construits par outils/construire-site.mjs, mêmes en-têtes que _headers.
import test from "node:test";
import assert from "node:assert/strict";
import { existsSync, mkdtempSync, readFileSync, readdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { cheminsShell } from "./outils/empreinte-shell.mjs";
import { construire } from "./outils/construire-site.mjs";

const lire = (f) => readFileSync(new URL(f, import.meta.url), "utf8");
const dossier = mkdtempSync(join(tmpdir(), "site-"));
construire(dossier);
const fichiers = readdirSync(dossier, { recursive: true, withFileTypes: true }).filter((f) => f.isFile()).map((f) => join(f.parentPath, f.name).slice(dossier.length + 1));
test.after(() => rmSync(dossier, { recursive: true, force: true }));

test("site construit : tout ce que le service worker met en cache est présent", () => {
  const shell = cheminsShell(lire("service-worker.js")).filter((c) => c !== "./");
  assert.ok(shell.length > 30, `${shell.length} fichiers du shell lus`);
  for (const f of [...shell, "index.html", "service-worker.js", "manifest.json", "dvf/index.json"]) assert.ok(existsSync(join(dossier, f)), `${f} manque`);
});
test("site construit : ni secret, ni test, ni source serveur", () => {
  const interdit = /(^|\/)(\.|test_|e2e_|CLAUDE|README|LICENSE|worker\.js$|serveur\.py|config-ia\.json|wrangler\.toml|render\.yaml|prix-m2\.json|docs\/|outils\/|types\.d\.ts|jsconfig\.json)|\.(md|py|key|pem)$/;
  assert.deepEqual(fichiers.filter((f) => interdit.test(f)), []);
});
test("render.yaml : branche main, déploiement après les tests, mêmes en-têtes que _headers", () => {
  const r = lire("render.yaml");
  for (const l of ["runtime: static", "branch: main", "autoDeployTrigger: checksPass", "buildCommand: node outils/construire-site.mjs", "staticPublishPath: ./site"]) assert.ok(r.includes(l), l);
  const attendus = []; let chemin = null;
  for (const l of lire("_headers").split("\n")) {
    if (!l.trim() || l.startsWith("#")) continue;
    if (!/^\s/.test(l)) { chemin = l.trim(); continue; }
    const i = l.indexOf(":"); attendus.push([chemin, l.slice(0, i).trim(), l.slice(i + 1).trim()]);
  }
  const lus = [...r.matchAll(/- path: (.+)\n\s+name: (.+)\n\s+value: "(.+)"/g)].map((m) => m.slice(1, 4));
  assert.deepEqual(lus, attendus);
});
test("manifeste : l'application installée s'ouvre dans son dossier, à la racine (Render) comme sous /Portfolio/ (GitHub Pages)", () => {
  const m = JSON.parse(lire("manifest.json"));
  for (const base of ["https://exemple.onrender.com/", "https://exemple.github.io/Portfolio/"]) for (const c of ["start_url", "scope"]) assert.equal(new URL(m[c], `${base}manifest.json`).href, base, c);
});
