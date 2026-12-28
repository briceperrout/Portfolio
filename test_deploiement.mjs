// Site publié sur Cloudflare Pages : fichiers construits par outils/construire-site.mjs, en-têtes de _headers et page 404 compris.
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
  const interdit = /(^|\/)(\.|test_|e2e_|CLAUDE|README|LICENSE|worker\.js$|serveur\.py|config-ia\.json|wrangler\.toml|prix-m2\.json|functions\/|docs\/|outils\/|types\.d\.ts|jsconfig\.json)|\.(md|py|key|pem)$/;
  assert.deepEqual(fichiers.filter((f) => interdit.test(f)), []);
});
test("site construit : les en-têtes de sécurité (_headers) sont publiés tels quels", () => {
  assert.equal(readFileSync(join(dossier, "_headers"), "utf8"), lire("_headers"));
});
test("site construit : une adresse inconnue donne une vraie page 404 (sans 404.html, Cloudflare Pages renvoie l'accueil avec un code 200)", () => {
  const page = readFileSync(join(dossier, "404.html"), "utf8");
  assert.match(page, /<html lang="fr">/);
  assert.match(page, /Page introuvable/);
  assert.match(page, /href="\/"/);
  assert.doesNotMatch(page, /<script|https?:/);
});
test("Render abandonné : ni render.yaml, ni mention dans le README", () => {
  assert.ok(!existsSync(new URL("render.yaml", import.meta.url)));
  assert.doesNotMatch(lire("README.md"), /\bRender\b/);
});
test("manifeste : l'application installée s'ouvre dans son dossier, à la racine (Cloudflare Pages) comme sous /Portfolio/ (GitHub Pages)", () => {
  const m = JSON.parse(lire("manifest.json"));
  for (const base of ["https://exemple.pages.dev/", "https://exemple.github.io/Portfolio/"]) for (const c of ["start_url", "scope"]) assert.equal(new URL(m[c], `${base}manifest.json`).href, base, c);
});
