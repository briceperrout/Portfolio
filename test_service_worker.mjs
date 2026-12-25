// Service worker : une page ne reçoit jamais un mélange de deux versions (node test_service_worker.mjs)
import { readFileSync } from "node:fs";
import { createHash } from "node:crypto";
import vm from "node:vm";
import { cheminsShell, versionsDeclarees, empreintes } from "./outils/empreinte-shell.mjs";

let ok = 0, ko = 0;
const egal = (obtenu, attendu, nom) => { if (JSON.stringify(obtenu) === JSON.stringify(attendu)) ok++; else { ko++; console.log(`ÉCHEC ${nom} : obtenu ${JSON.stringify(obtenu)}, attendu ${JSON.stringify(attendu)}`); } };

const RACINE = "https://exemple.test/app/";
const SOURCE = readFileSync(new URL("./service-worker.js", import.meta.url), "utf8");
const CHEMINS = cheminsShell(SOURCE).filter((c) => c !== "./"); // « ./ » est index.html
const reponse = (corps, status = 200) => { const r = new Response(corps, { status }); Object.defineProperty(r, "type", { value: "basic" }); const clone = r.clone.bind(r); r.clone = () => { const c = clone(); Object.defineProperty(c, "type", { value: "basic" }); return c; }; return r; };

/** Navigateur minimal : caches partagés entre versions, serveur dont on change les fichiers. */
function navigateur() {
  const stock = new Map(), serveur = { fichiers: {}, coupes: new Set(), appels: [] };
  const url = (r) => (typeof r === "string" ? r : r.url);
  const fetch = async (r) => {
    const chemin = url(r).slice(RACINE.length) || "index.html"; serveur.appels.push(chemin);
    if (serveur.coupes.has(chemin)) throw new TypeError("réseau coupé");
    const rep = chemin in serveur.fichiers ? reponse(serveur.fichiers[chemin]) : reponse("absent", 404);
    if (serveur.rediriges?.has(chemin)) Object.defineProperty(rep, "redirected", { value: true });
    return rep;
  };
  const ouvrir = async (nom) => {
    if (!stock.has(nom)) stock.set(nom, new Map());
    const m = stock.get(nom);
    const cache = { match: async (r) => m.get(url(r))?.clone(), put: async (r, rep) => { m.set(url(r), rep); },
      addAll: async (l) => { const reps = await Promise.all(l.map(async (r) => [r, await fetch(r)])); if (reps.some(([, x]) => !x.ok)) throw new TypeError(`addAll : ${reps.filter(([, x]) => !x.ok).map(([r]) => url(r))}`); for (const [r, x] of reps) m.set(url(r), x); } };
    return cache;
  };
  const caches = { open: ouvrir, keys: async () => [...stock.keys()], delete: async (n) => stock.delete(n) };
  /** Installe une version du service worker et rend ses commandes. */
  const worker = (source) => {
    const ecoute = {};
    const self = { registration: { scope: RACINE }, location: new URL(RACINE + "service-worker.js"), clients: { claim: async () => {} }, skipWaiting() {}, addEventListener: (t, f) => { ecoute[t] = f; } };
    class Requete { constructor(u, o = {}) { this.url = String(u); this.method = "GET"; this.mode = o.mode ?? "cors"; this.headers = new Headers(); } }
    vm.runInNewContext(source, { self, caches, fetch, URL, Request: Requete, Response, Headers, crypto, TextEncoder, Uint8Array, Blob, console });
    const attendre = async (type) => { const p = []; ecoute[type]({ waitUntil: (x) => p.push(x) }); await Promise.all(p); };
    const lire = async (chemin, mode) => { let r; const p = []; ecoute.fetch({ request: new Requete(RACINE + chemin, { mode }), respondWith: (x) => { r = x; }, waitUntil: (x) => p.push(x) }); const rep = await r; const t = await rep.text(); await Promise.allSettled(p); return t; };
    return { installer: () => attendre("install"), activer: () => attendre("activate"), lire };
  };
  return { serveur, worker, stock };
}

/** Une version complète du site : chaque fichier porte son numéro, et le service worker la bonne empreinte. */
function version(n) {
  const fichiers = Object.fromEntries(CHEMINS.map((c) => [c, `${c} v${n}`])), h = createHash("sha256");
  for (const c of CHEMINS) { h.update(c); h.update("\0"); h.update(fichiers[c]); h.update("\0"); }
  return { fichiers, source: SOURCE.replace(/const CACHE_VERSION = "[^"]*"/, `const CACHE_VERSION = "plan-patrimoine-${h.digest("hex").slice(0, 12)}"`) };
}
const echoue = async (p) => { try { await p; return false; } catch { return true; } };

const v1 = version(1), v2 = version(2);
{
  const { serveur, worker, stock } = navigateur();
  serveur.fichiers = v1.fichiers;
  const w1 = worker(v1.source); await w1.installer(); await w1.activer();
  egal(await w1.lire("app.js"), "app.js v1", "première version servie");

  // Mise en ligne, avec un fichier injoignable pendant la visite
  serveur.fichiers = v2.fichiers; serveur.coupes.add("fiscal.js");
  for (const visite of [1, 2]) {
    egal([await w1.lire("?x=1", "navigate"), await w1.lire("assistant.js"), await w1.lire("fiscal.js")], ["index.html v1", "assistant.js v1", "fiscal.js v1"], `visite ${visite} pendant la mise en ligne : tout vient de la même version`);
  }
  egal(await echoue(worker(v2.source).installer()), true, "nouvelle version incomplète : installation refusée");
  egal(await w1.lire("assistant.js"), "assistant.js v1", "après l'échec, l'ancienne version reste entière");

  // Le réseau revient : la nouvelle version s'installe, puis remplace l'ancienne d'un bloc
  serveur.coupes.clear();
  const w2 = worker(v2.source); await w2.installer();
  egal(await w1.lire("app.js"), "app.js v1", "nouvelle version en attente : la page garde l'ancienne");
  await w2.activer();
  egal([await w2.lire("", "navigate"), await w2.lire("assistant.js"), await w2.lire("fiscal.js")], ["index.html v2", "assistant.js v2", "fiscal.js v2"], "après « Recharger » : tout vient de la nouvelle version");
  egal([...stock.keys()].filter((n) => !n.includes("dvf")).length, 1, "ancien cache purgé");
}
{
  // Serveur en cours de mise en ligne : service-worker.js déjà neuf, un fichier encore ancien
  const { serveur, worker, stock } = navigateur();
  serveur.fichiers = { ...v2.fichiers, "fiscal.js": "fiscal.js v1" };
  egal(await echoue(worker(v2.source).installer()), true, "fichiers de deux versions sur le serveur : installation refusée");
  egal([...stock.values()].reduce((s, m) => s + m.size, 0), 0, "installation refusée : rien ne reste en cache");
  serveur.fichiers = v2.fichiers;
  egal(await echoue(worker(v2.source).installer()), false, "serveur à jour : l'installation réussit au passage suivant");
}
{
  // Hors ligne, et fichier hors pré-cache
  const { serveur, worker } = navigateur();
  serveur.fichiers = { ...v1.fichiers, "dvf/75.json": "paris", "vendor/fonts/OFL-Inter.txt": "licence" };
  const w = worker(v1.source); await w.installer(); await w.activer();
  egal(await w.lire("dvf/75.json"), "paris", "données DVF lues en ligne");
  egal(await w.lire("vendor/fonts/OFL-Inter.txt"), "licence", "fichier hors pré-cache : lu sur le réseau");
  for (const c of Object.keys(serveur.fichiers)) serveur.coupes.add(c);
  egal([await w.lire("", "navigate"), await w.lire("moteur.js"), await w.lire("dvf/75.json")], ["index.html v1", "moteur.js v1", "paris"], "hors ligne : page, modules et données consultées disponibles");
}
{
  // Hébergeur qui redirige index.html vers « / » : la copie gardée doit rester utilisable pour une navigation
  const { serveur, worker, stock } = navigateur();
  serveur.fichiers = v1.fichiers; serveur.rediriges = new Set(["index.html"]);
  const w = worker(v1.source); await w.installer();
  const page = [...stock.values()][0].get(RACINE + "index.html");
  egal([page.redirected, await page.clone().text()], [false, "index.html v1"], "index.html redirigé : copie simple en cache");
}
{
  // Le calcul de l'empreinte fait par le navigateur est celui de l'outil : les vrais fichiers s'installent
  const { serveur, worker } = navigateur();
  serveur.fichiers = Object.fromEntries(CHEMINS.map((c) => [c, readFileSync(new URL(`./${c}`, import.meta.url))]));
  egal(await echoue(worker(SOURCE).installer()), versionsDeclarees(SOURCE).shell !== empreintes(new URL(".", import.meta.url).pathname).shell, "les fichiers du dépôt passent la vérification à l'installation");
}

console.log(`${ok} tests réussis, ${ko} échecs`);
process.exit(ko ? 1 : 0);
