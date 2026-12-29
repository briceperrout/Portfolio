// Test de fumée navigateur (Playwright + axe-core). Lancement :
//   BASE_URL=http://localhost:8090 node e2e_fumee.mjs
// Variables : PLAYWRIGHT_MODULE (chemin du module), AXE_CORE (chemin de axe.min.js), E2E_CHANNEL (ex. "chrome"), BASE_URL,
// E2E_MOTEUR=webkit (moteur de Safari, téléphone simulé sur les petits écrans ; sinon Chromium).
// Playwright et axe-core sont installés hors du dépôt (aucun package.json ni node_modules suivi) ; à défaut d'AXE_CORE,
// axe-core est cherché à côté du dépôt (CI : npm install --no-save) puis à côté de PLAYWRIGHT_MODULE.
// Pour aller plus vite : E2E_PARTIE=1/3 ne lance que la 1re des 3 parts (la CI les lance en parallèle) ; E2E_BLOC="synchro|budget"
// ne lance que les blocs dont le nom correspond. Chaque bloc fini affiche son nom et sa durée.
// Le nom ne commence pas par « test_ » : « node --test test_*.mjs » n'en dépend pas.
import { createRequire } from "node:module";
import { execFileSync, spawn } from "node:child_process";
import { readFileSync } from "node:fs";
import { pathToFileURL } from "node:url";

const { chromium, webkit } = await import(process.env.PLAYWRIGHT_MODULE || "playwright");
const WEBKIT = process.env.E2E_MOTEUR === "webkit";
const BASE = (process.env.BASE_URL || "http://localhost:8090").replace(/\/$/, "");
const NIVEAUX = ["debutant", "intermediaire", "avance"];
const echecs = [];
let verifications = 0;

function cheminAxe() {
  if (process.env.AXE_CORE) return process.env.AXE_CORE;
  const bases = [import.meta.url, process.env.PLAYWRIGHT_MODULE && pathToFileURL(process.env.PLAYWRIGHT_MODULE).href].filter(Boolean);
  for (const b of bases) { try { return createRequire(b).resolve("axe-core/axe.min.js"); } catch {} }
  return null;
}
const CHEMIN_AXE = cheminAxe();
const AXE_SOURCE = CHEMIN_AXE ? readFileSync(CHEMIN_AXE, "utf8") : null;

const estApi = (url) => { try { return new URL(url).pathname.startsWith("/api/"); } catch { return false; } };
const pause = (ms) => new Promise((r) => setTimeout(r, ms));
// Écran redessiné : le navigateur ne signale un défilement ou un changement de largeur qu'à l'image suivante, parfois bien
// après une pause fixe sur la CI (Safari surtout). Sans cette attente, le signal arrive au milieu de l'action suivante du test.
const redessine = (page) => page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(() => r(true)))));

function verifier(cond, contexte, message) {
  verifications++;
  if (!cond) echecs.push(`[${contexte}] ${message}`);
}

// `stockage` : clés localStorage injectées avant le chargement (valeurs sérialisées en JSON, comme memo.set)
// Page trop large : descend jusqu'au plus petit élément dont le retrait suffit à la faire rentrer (dans un tableau qui défile, une simple
// comparaison des positions ne dit rien). Rend son chemin, ses dimensions et son début de code.
const coupableLargeur = (page) => page.evaluate(() => {
  const d = document.documentElement, trop = () => d.scrollWidth > d.clientWidth, chemin = [];
  let e = document.body;
  for (;;) {
    const suivant = [...e.children].find((x) => { const s = x.getAttribute("style"); x.style.setProperty("display", "none", "important"); const guerit = !trop(); if (s === null) x.removeAttribute("style"); else x.setAttribute("style", s); return guerit; });
    if (!suivant) break;
    e = suivant; const r = e.getBoundingClientRect(), s = getComputedStyle(e);
    chemin.push(`${e.tagName.toLowerCase()}${e.id ? `#${e.id}` : ""}${typeof e.className === "string" && e.className ? `.${e.className.replace(/ /g, ".")}` : ""} [${Math.round(r.left)}–${Math.round(r.right)}, contenu ${e.scrollWidth}, ${s.display} ${s.position} ${s.overflowX}]`);
  }
  return `${chemin.slice(-6).join(" > ")} : ${e.outerHTML.replace(/\s+/g, " ").slice(0, 300)}`;
});
async function nouvellePage(browser, niveau, contexte, viewport, stockage = {}, options = {}) {
  const ctx = await browser.newContext({ ...(viewport ? { viewport, ...(WEBKIT && viewport.width < 700 ? { isMobile: true, hasTouch: true } : {}) } : {}), ...options });
  await ctx.addInitScript(([n, s]) => {
    try {
      localStorage.setItem("niveau", JSON.stringify(n));
      if (!sessionStorage.getItem("e2e-stockage")) { // une seule fois : un rechargement garde ce que l'app a écrit
        for (const [k, v] of Object.entries(s)) localStorage.setItem(k, JSON.stringify(v));
        sessionStorage.setItem("e2e-stockage", "1");
      }
    } catch {}
  }, [niveau, stockage]);
  const page = await ctx.newPage();
  // WebKit signale le calcul en arrière-plan coupé par la page qu'on quitte. Oublié seulement si l'erreur tombe entre le départ de la
  // page (demande de navigation, à 200 ms près) et l'arrivée de la suivante, ou dans la seconde avant sa fermeture : sur une page qui
  // reste ouverte, ou sur la nouvelle page, c'est une vraie panne. Le temps que met la nouvelle page à arriver ne compte pas.
  const coupures = [];
  let depart = Infinity;
  const signaler = (texte) => {
    const m = `[${contexte}] ${texte}`; echecs.push(m);
    if (WEBKIT && /Importing a module script failed|due to access control checks/.test(texte)) coupures.push({ m, t: Date.now() });
  };
  const oublier = (depuis) => { for (const { m, t } of coupures.splice(0)) if (t >= depuis) echecs.splice(echecs.indexOf(m), 1); };
  page.on("request", (rq) => { if (rq.isNavigationRequest() && rq.frame() === page.mainFrame()) depart = Date.now(); });
  page.on("framenavigated", (f) => { if (f !== page.mainFrame() || depart === Infinity) return; oublier(depart - 200); depart = Infinity; }); // un simple changement d'onglet (#) n'a pas de demande
  page.on("close", () => oublier(Date.now() - 1000));
  page.on("pageerror", (e) => signaler(`erreur de page : ${e.message}`));
  page.on("console", (m) => {
    if (m.type() !== "error") return;
    const url = m.location()?.url ?? "";
    if (estApi(url) || /\/api\//.test(m.text())) return;
    if (/Failed to load resource/.test(m.text()) && !url) return; // sans URL : déjà couvert par les événements réseau
    signaler(`console.error : ${m.text()}`);
  });
  page.on("response", (r) => { if (r.status() >= 400 && !estApi(r.url())) echecs.push(`[${contexte}] HTTP ${r.status()} ${r.url()}`); });
  // WebKit signale « annulée » une requête interrompue par la fin d'un calcul en arrière-plan : ce n'est pas un échec
  page.on("requestfailed", (rq) => { if (!estApi(rq.url()) && !(WEBKIT && /annul|cancel/i.test(rq.failure()?.errorText ?? ""))) echecs.push(`[${contexte}] requête échouée ${rq.url()} (${rq.failure()?.errorText})`); });
  return { ctx, page };
}

// Attente d'une condition dans la page. Pas de page.waitForFunction : Playwright y évalue le prédicat comme une chaîne dans la
// page, ce que la CSP stricte appliquée par serveur.py (script-src 'self', sans 'unsafe-eval') refuse. page.evaluate passe par
// le protocole de débogage, hors CSP : la CSP reste active pour l'app, et ses violations restent signalées (console.error).
async function attendre(page, predicat, arg, { timeout = 20000, pas = 100 } = {}) {
  const fin = Date.now() + timeout;
  for (;;) {
    try { if (await page.evaluate(predicat, arg)) return true; } catch { /* navigation en cours : nouvel essai */ }
    if (Date.now() >= fin) return false;
    await new Promise((r) => setTimeout(r, pas));
  }
}

async function onglets(page) {
  // Onglets proposés au niveau courant : tous visibles sur ordinateur, répartis entre la barre du bas et « Plus » sur téléphone
  return page.$$eval('a[id^="lien-"]', (els) => { const R = ["debutant", "intermediaire", "avance"], n = R.indexOf(document.documentElement.dataset.niveau); return els.filter((e) => n >= R.indexOf(e.dataset.min ?? "debutant")).map((e) => ({ id: e.id, href: e.getAttribute("href") })); });
}
// Ouvre un onglet comme le ferait l'utilisateur : lien visible, sinon barre du bas, sinon menu « Plus »
async function aller(page, id) {
  if (await page.isVisible(`#${id}`)) return page.click(`#${id}`);
  const barre = `.barre-bas a[data-vue="${id.slice(5)}"]`;
  if (await page.isVisible(barre)) return page.click(barre);
  await page.click("#btn-menu"); await page.click(`#${id}`);
}
// Vue associée à un lien : « lien-xxx » → « #vue-xxx » (convention de rendreVue)
const vueDe = (id) => `#vue-${id.slice(5)}`;

// Accessibilité (axe-core) : échec sur les violations « serious » et « critical », avertissement pour les autres.
// Une violation est regroupée par règle et par cible, avec la liste des contextes (niveau, onglet) où elle apparaît.
const AXE_TAGS = ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"];
const violationsAxe = new Map();
async function controlerAxe(page, contexte) {
  if (!AXE_SOURCE) return;
  if (!(await page.evaluate(() => typeof window.axe === "object"))) await page.evaluate(AXE_SOURCE); // évalué par le protocole : la CSP ne s'applique pas
  // Un fondu en cours fausse les contrastes : attendre la fin des animations (1 s au plus)
  await page.evaluate(() => Promise.race([Promise.allSettled(document.getAnimations().map((a) => a.finished)), new Promise((f) => setTimeout(f, 1000))]).then(() => {}));
  const violations = await page.evaluate(async (tags) => {
    const r = await window.axe.run(document, { runOnly: { type: "tag", values: tags }, resultTypes: ["violations"] });
    return r.violations.map((v) => ({ id: v.id, impact: v.impact, aide: v.help, cibles: v.nodes.map((n) => n.target.join(" ")) }));
  }, AXE_TAGS);
  verifications++;
  for (const v of violations) {
    for (const cible of v.cibles) {
      const cle = `${v.id} | ${cible}`;
      const e = violationsAxe.get(cle) ?? { ...v, cible, contextes: new Set() };
      e.contextes.add(contexte);
      violationsAxe.set(cle, e);
    }
  }
}
const graves = (impact) => impact === "serious" || impact === "critical";

// Mobile : aucun élément interactif ne doit rester sous la barre de navigation du bas, même amené au plus près
// du centre de l'écran (un élément en bas de page ne peut pas remonter : c'est le cas visé). Critère : le centre de
// l'élément est couvert par la barre.
const masquesParBarre = (vue) => {
  const bouton = document.querySelector(".barre-bas");
  if (!bouton || !bouton.checkVisibility()) return [];
  const html = document.documentElement, avant = html.style.scrollBehavior, x0 = scrollX, y0 = scrollY;
  html.style.scrollBehavior = "auto";
  const sel = 'a[href], button, input:not([type="hidden"]), select, textarea, summary, [tabindex]:not([tabindex="-1"])';
  const zones = [document.querySelector("header"), document.querySelector(vue), document.querySelector("footer")].filter(Boolean);
  const masques = [];
  for (const el of zones.flatMap((z) => [...z.querySelectorAll(sel)])) {
    if (el.closest(".assistant") || !el.checkVisibility({ visibilityProperty: true, opacityProperty: true })) continue;
    if (!el.getClientRects().length) continue;
    el.scrollIntoView({ block: "center", inline: "nearest", behavior: "instant" });
    const r = el.getBoundingClientRect(), b = bouton.getBoundingClientRect();
    const cx = r.left + r.width / 2, cy = r.top + r.height / 2;
    if (cx >= b.left && cx <= b.right && cy >= b.top && cy <= b.bottom) {
      masques.push(el.id ? `#${el.id}` : `${el.tagName.toLowerCase()} « ${(el.textContent || el.getAttribute("aria-label") || "").trim().slice(0, 40)} »`);
    }
  }
  scrollTo(x0, y0);
  html.style.scrollBehavior = avant;
  return masques;
};

// Graphiques : texte lisible (11 à 14 px réels), sans chevauchement ni coupure, à toutes les largeurs
async function verifierGraphes(page, vue, ctx) {
  const L = await page.$$eval(`${vue} svg.graphe`, (els) => els.filter((s) => s.checkVisibility()).map((s) => {
    const T = [...s.querySelectorAll("text")], B = T.map((t) => t.getBoundingClientRect()), k = s.getBoundingClientRect();
    const tailles = T.map((t) => parseFloat(getComputedStyle(t).fontSize) * (t.getScreenCTM()?.a ?? 1));
    let chevauchements = 0;
    for (let i = 0; i < B.length; i++) for (let j = i + 1; j < B.length; j++)
      if (B[i].left < B[j].right - 1 && B[j].left < B[i].right - 1 && B[i].top < B[j].bottom - 3 && B[j].top < B[i].bottom - 3) chevauchements++;
    // Graduation ronde : deux chiffres significatifs au plus (« 240 k€ », « 1,5 M€ », jamais « 758 k€ »)
    const nonRondes = T.map((t) => t.textContent.trim()).filter((t) => /^[\d,]+\s[kM]€$/.test(t) && t.replace(/\D/g, "").replace(/^0+|0+$/g, "").length > 2);
    // Repère vertical pointillé qui barre un texte
    const barres = [...s.querySelectorAll("line[stroke-dasharray]")].map((l) => l.getBoundingClientRect()).filter((l) => l.width < 3);
    const nbBarres = B.filter((t) => barres.some((l) => l.left > t.left + 1 && l.left < t.right - 1 && l.top < t.bottom - 3 && l.bottom > t.top + 3)).length;
    return { nonRondes, barres: nbBarres, nom: s.getAttribute("aria-label").slice(0, 50), min: Math.min(...tailles), max: Math.max(...tailles), chevauchements, coupes: B.filter((b) => b.left < k.left - 1 || b.right > k.right + 1).length };
  }));
  for (const g of L) {
    verifier(g.min >= 11 && g.max <= 14, ctx, `${vue} « ${g.nom} » : texte de ${g.min.toFixed(1)} à ${g.max.toFixed(1)} px (11 à 14 attendus)`);
    verifier(!g.chevauchements && !g.coupes, ctx, `${vue} « ${g.nom} » : ${g.chevauchements} chevauchement(s), ${g.coupes} texte(s) coupé(s)`);
    verifier(!g.nonRondes.length && !g.barres, ctx, `${vue} « ${g.nom} » : graduations non rondes (${g.nonRondes.join(", ")}), ${g.barres} texte(s) barré(s) par un repère`);
  }
  return L.length;
}

// Charte : huit tailles de texte, icônes réellement dessinées, pas de défilement horizontal de la page
async function verifierCharte(page, vue, ctx) {
  const r = await page.evaluate((v) => {
    const tailles = new Set(), marche = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
    while (marche.nextNode()) { const e = marche.currentNode.parentElement; if (marche.currentNode.data.trim() && e.checkVisibility()) tailles.add(parseFloat(getComputedStyle(e).fontSize)); }
    const vides = [...document.querySelectorAll("svg.icone")].filter((i) => i.checkVisibility() && !i.querySelector("use").getBBox().width).length;
    const coupes = [...document.querySelectorAll(`${v} select`)].filter((e) => e.checkVisibility() && e.clientWidth).filter((e) => { const c = document.createElement("canvas").getContext("2d"), g = getComputedStyle(e); c.font = `${g.fontWeight} ${g.fontSize} ${g.fontFamily}`; return c.measureText(e.selectedOptions[0]?.text ?? "").width > e.clientWidth - parseFloat(g.paddingLeft) - 20; }).map((e) => e.id || e.dataset.p || e.className);
    return { coupes, hors: [...tailles].filter((t) => ![12, 14, 15, 16, 18, 22, 28, 36].includes(t)), icones: document.querySelectorAll("svg.icone").length, vides, debord: document.documentElement.scrollWidth - innerWidth };
  }, vue);
  verifier(!r.hors.length, ctx, `${vue} : tailles de texte hors charte (${r.hors.join(", ")} px)`);
  verifier(r.icones > 0 && !r.vides, ctx, `${vue} : ${r.icones} icône(s), dont ${r.vides} non dessinée(s)`);
  verifier(!r.coupes.length, ctx, `${vue} : listes dont le choix affiché est coupé (${r.coupes.join(", ")})`);
  verifier(r.debord <= 0, ctx, `${vue} : la page déborde de ${r.debord} px en largeur`);
}

// Sections repliables : tout ouvrir, pour que les contrôles portent aussi sur leur contenu
const deplier = async (page, vue) => { await page.$$eval(`${vue} details.pli:not([open])`, (els) => els.forEach((d) => { d.open = true; })); await pause(100); };
// Une section du profil, repliée au téléphone et déjà ouverte sur grand écran
const ouvrirSection = async (page, id) => { if (!(await page.$eval(`[data-pli="${id}"]`, (d) => d.open))) await page.click(`[data-pli="${id}"] > summary`); };

async function parcourir(page, niveau, ctx, mobile, { axe = false } = {}) {
  const liste = await onglets(page);
  verifier(liste.length >= 4, ctx, `au moins 4 onglets visibles (trouvés : ${liste.length})`);
  for (const { id } of liste) {
    await aller(page, id);
    await pause(400);
    const vue = vueDe(id);
    // Trajectoire et Retraite : les tirages Monte-Carlo tournent dans le Worker ; on attend la fin du calcul (aria-busy)
    if (!(await attendre(page, (v) => !document.querySelector(`${v} [aria-busy="true"]`), vue)))
      verifier(false, ctx, `${id} : le calcul en cours (aria-busy) ne se termine pas en 20 s`);
    const visible = await page.isVisible(vue);
    verifier(visible, ctx, `${id} : la section ${vue} est visible`);
    if (visible && !mobile) {
      const n = (await page.innerText(vue)).trim().length;
      const minimum = (await page.$(`${vue} #ac-situation a[href="#mon-profil"].principal`)) ? 100 : 200; // accueil d'un profil vide : une phrase et un bouton
      verifier(n > minimum, ctx, `${id} : ${vue} contient du texte (${n} caractères, ${minimum} attendus)`);
    }
    await deplier(page, vue);
    await verifierGraphes(page, vue, ctx);
    await verifierCharte(page, vue, ctx);
    // Tout champ numérique affiché porte des bornes min et max (audit 2.4)
    const sansBornes = await page.$$eval(`${vue} input[type="number"]`, (els) => els.filter((e) => !e.hasAttribute("min") || !e.hasAttribute("max")).map((e) => e.id || e.dataset.p || e.outerHTML.slice(0, 80)));
    verifier(sansBornes.length === 0, ctx, `${id} : champs numériques sans min ou max (${sansBornes.length}) : ${sansBornes.slice(0, 8).join(", ")}`);
    if (axe) await controlerAxe(page, `${ctx} / ${id}`);
    if (mobile) {
      const { sw, cw } = await page.evaluate(() => ({ sw: document.documentElement.scrollWidth, cw: document.documentElement.clientWidth }));
      verifier(sw <= cw + 1, ctx, `${id} : pas de défilement horizontal (scrollWidth ${sw} > clientWidth ${cw})`);
      const masques = await page.evaluate(masquesParBarre, vue);
      verifier(masques.length === 0, ctx, `${id} : éléments interactifs masqués par la barre du bas (${masques.length}) : ${masques.slice(0, 6).join(", ")}`);
    }
  }
}

// Projet d'achat à Paris, 50 m² (onglet Profil, niveau avancé) : statut de dvf/75.json (null s'il n'est pas redemandé) et estimation affichée
async function estimerParis(page, attente = 15000) {
  await page.click("#lien-profil");
  await pause(400);
  const coche = page.locator("#p-rp");
  if (await coche.count() && !(await coche.isChecked())) await coche.check({ force: true }).catch(() => {});
  await deplier(page, "#vue-profil");
  let dvf75 = null;
  const attente75 = page.waitForResponse((r) => /\/dvf\/75\.json$/.test(r.url()), { timeout: attente }).then((r) => { dvf75 = r.status(); }).catch(() => {});
  await page.locator("#projetRP-dep").scrollIntoViewIfNeeded();
  await page.selectOption("#projetRP-dep", "75");
  await page.fill("#projetRP-surface", "50");
  await attente75;
  await pause(800);
  return { est: (await page.innerText("#est-projetRP")).trim(), dvf75 };
}

// Blocs indépendants, lancés l'un après l'autre par lancerBlocs(). La part de chacun suit la longueur de son code, bon ordre de grandeur
// de sa durée : les blocs les plus longs sont répartis d'abord, chacun dans la part la moins chargée.
const blocs = [];
function bloc(nom, corps) { blocs.push({ nom, corps, poids: corps.toString().length + 4000 }); }
function choisirBlocs(partie = process.env.E2E_PARTIE, motif = process.env.E2E_BLOC) {
  if (motif) return blocs.filter((b) => new RegExp(motif, "i").test(b.nom));
  if (!partie) return blocs;
  const [k, n] = partie.split("/").map(Number);
  if (!(Number.isInteger(k) && Number.isInteger(n) && k >= 1 && k <= n)) throw new Error(`E2E_PARTIE attendu sous la forme 1/3 (reçu : ${partie})`);
  const parts = Array.from({ length: n }, () => ({ poids: 0, blocs: new Set() }));
  for (const b of [...blocs].sort((x, y) => y.poids - x.poids)) { const p = parts.reduce((m, x) => (x.poids < m.poids ? x : m)); p.poids += b.poids; p.blocs.add(b); }
  return blocs.filter((b) => parts[k - 1].blocs.has(b));
}
async function lancerBlocs() {
  const choisis = choisirBlocs();
  if (!choisis.length) throw new Error("aucun bloc ne correspond à E2E_BLOC");
  for (const [i, { nom, corps }] of choisis.entries()) {
    const debut = Date.now(), avant = echecs.length;
    // Un bloc bloqué arrête tout au bout de 5 min, avec son nom, au lieu d'attendre la limite de la CI
    let minuteur;
    const limite = new Promise((_, refuser) => { minuteur = setTimeout(() => refuser(new Error("bloqué depuis 5 min")), 300_000); });
    try { await Promise.race([corps(), limite]); }
    catch (e) { echecs.push(`[${nom}] interrompu : ${e?.message ?? e}`); }
    clearTimeout(minuteur);
    console.log(`[${i + 1}/${choisis.length}] ${echecs.length > avant ? "ÉCHEC" : "ok"} ${nom} (${Math.round((Date.now() - debut) / 1000)} s)`);
  }
}

const browser = await (WEBKIT ? webkit.launch() : chromium.launch({ channel: process.env.E2E_CHANNEL || undefined }));
// Test tué net (SIGKILL, terminal fermé) : le navigateur resterait ouvert, sans fenêtre, à occuper la mémoire. Un veilleur le ferme.
if (process.platform !== "win32") {
  const enfants = () => { try { return execFileSync("pgrep", ["-P", String(process.pid)], { encoding: "utf8" }).trim().split("\n").filter(Boolean); } catch { return []; } };
  const navigateurs = enfants().filter((pid) => { try { return !/pgrep/.test(execFileSync("ps", ["-o", "command=", "-p", pid], { encoding: "utf8" })); } catch { return false; } });
  if (navigateurs.length) spawn("sh", ["-c", `while kill -0 ${process.pid} 2>/dev/null; do sleep 2; done; kill ${navigateurs.join(" ")} 2>/dev/null`], { detached: true, stdio: "ignore" }).unref();
}
try {
  for (const niveau of NIVEAUX) bloc(`onglets et accessibilité ${niveau}`, async () => {
    const c = `niveau ${niveau}`;
    const { ctx, page } = await nouvellePage(browser, niveau, c);
    await page.goto(`${BASE}/`, { waitUntil: "load" });
    await page.waitForSelector('a[id^="lien-"]', { state: "visible" });
    await pause(500);
    await parcourir(page, niveau, c, false, { axe: true });

    // Worker de calcul : sur le profil d'exemple, sa sortie est strictement identique au calcul synchrone
    if (niveau === "intermediaire") {
      const w = await page.evaluate(async () => {
        const url = (f) => new URL(f, document.baseURI).href;
        const [P, C, A, K] = await Promise.all(["projection.js", "ui/commun.js", "app.js", "ui/calcul.js"].map((f) => import(url(f))));
        const plan = C.etat.brouillon, prof = A.profilPourMoteur();
        const viaWorker = await K.calculer("e2e", "1", { fn: "projeter", args: [plan, prof, { inclureAchat: true }] });
        return {
          identique: JSON.stringify(viaWorker) === JSON.stringify(P.projeter(plan, prof, { inclureAchat: true })),
          charge: performance.getEntriesByType("resource").some((e) => e.name.endsWith("/calcul-worker.js")),
        };
      });
      verifier(w.charge, c, "Worker de calcul : calcul-worker.js est bien chargé (pas de repli sur le fil principal)");
      verifier(w.identique, c, "Worker de calcul : sortie identique au calcul synchrone (projeter, profil d'exemple)");
    }

    // Fiche pédagogique
    await page.goto(`${BASE}/#fiche-pea`, { waitUntil: "load" });
    await pause(500);
    const fiche = await page.isVisible("#vue-fiches") ? (await page.innerText("#vue-fiches")) : "";
    verifier(/PEA/.test(fiche) && fiche.length > 200, c, "#fiche-pea : la fiche s'affiche");

    // Mode discrétion
    await page.click("#lien-reequilibrage");
    await pause(400);
    await page.keyboard.press("Alt+H");
    await pause(500);
    const texte = await page.innerText("#vue-reequilibrage");
    const fuite = texte.match(/\d[\d\s  ]*\s?€/);
    verifier(!fuite, c, `discrétion : montant visible dans Rééquilibrage (« ${fuite?.[0]?.trim()} »)`);
    await page.keyboard.press("Alt+H");
    await pause(300);

    // Immobilier (niveau avancé)
    if (niveau === "avance") {
      const { est, dvf75 } = await estimerParis(page);
      verifier(dvf75 === 200, c, `dvf/75.json a répondu ${dvf75}`);
      verifier(/\d/.test(est) && /€/.test(est), c, `estimation chiffrée pour 75 / 50 m² (obtenu : « ${est.slice(0, 120)} »)`);
      await page.selectOption("#projetRP-dep", "67");
      await pause(1200);
      const est67 = (await page.innerText("#est-projetRP")).trim();
      verifier(/Pas de prix DVF pour ce département/.test(est67), c, `département 67 : message attendu (obtenu : « ${est67.slice(0, 120)} »)`);
    }
    // Un profil écrit par l'app elle-même (brouillon profil-v2) ne doit déclencher aucune correction au rechargement
    await page.reload({ waitUntil: "load" });
    await page.waitForSelector('a[id^="lien-"]', { state: "visible" });
    await pause(500);
    const brouillon = await page.evaluate(() => localStorage.getItem("profil-v2") !== null);
    const corr = (await page.isVisible("#bandeau-corrections")) ? await page.innerText("#bandeau-corrections") : "";
    verifier(!corr, c, `aucune correction sur le profil de l'app${brouillon ? " (brouillon relu)" : ""} (obtenu : « ${corr.slice(0, 160)} »)`);
    await ctx.close();
  });

  // Mobile
  bloc("mobile", async () => {
    const c = "mobile 375x812 (débutant)";
    const { ctx, page } = await nouvellePage(browser, "debutant", c, { width: 375, height: 812 });
    await page.goto(`${BASE}/`, { waitUntil: "load" });
    await page.waitForSelector('a[id^="lien-"]', { state: "attached" });
    await pause(500);
    await parcourir(page, "debutant", c, true);
    // En-tête compact, barre du bas à six entrées, le reste dans « Plus »
    await aller(page, "lien-accueil"); await pause(300);
    const bas = await page.evaluate(() => document.querySelector("header.top").getBoundingClientRect().bottom + scrollY);
    verifier(bas <= 80, c, `en-tête : finit à ${Math.round(bas)} px (80 au plus)`);
    const menuOuvert = () => page.evaluate(() => document.querySelector("#btn-menu")?.getAttribute("aria-expanded") === "true" && document.querySelector("#btn-theme").checkVisibility());
    const barre = await page.$$eval(".barre-bas a, .barre-bas button", (L) => L.filter((e) => e.checkVisibility()).map((e) => ({ t: e.textContent.trim(), h: e.offsetHeight, l: e.offsetWidth, coupe: e.scrollWidth > e.clientWidth })));
    verifier(barre.map((x) => x.t).join() === "Accueil,Ce mois-ci,Avenir,Retraite,Situation,Plus", c, `barre du bas : six entrées (${barre.map((x) => x.t).join()})`);
    verifier(barre.length === 6 && barre.every((x) => x.h >= 44 && x.l >= 44 && !x.coupe), c, `barre du bas : cibles de 44 px, noms entiers (${JSON.stringify(barre)})`);
    verifier(!(await page.isVisible("#btn-theme")) && !(await page.isVisible("#selecteur-niveau")), c, "menu fermé au départ");
    for (const nom of ["Masquer les montants", "Une question ?"]) verifier(await page.getByRole("button", { name: nom }).isVisible(), c, `en-tête : « ${nom} » garde son nom accessible`);
    if (await page.isVisible("#btn-menu")) {
      await page.click("#btn-menu");
      verifier((await menuOuvert()) && (await page.isVisible("#selecteur-niveau")), c, "le menu « Plus » s'ouvre, avec le niveau de lecture");
      const petites = await page.$$eval("header.top button, header.top a", (els) => els.filter((e) => e.checkVisibility() && e.getBoundingClientRect().height < 44).map((e) => e.id || e.textContent));
      verifier(petites.length === 0, c, `en-tête et menu : cibles de 44 px au moins (trop petites : ${petites.join(", ")})`);
      verifier(await page.evaluate(() => !!document.activeElement.closest("#menu-entete")), c, "le focus passe dans le menu ouvert");
      await controlerAxe(page, `${c} / menu`);
      await page.keyboard.press("Escape");
      verifier(!(await menuOuvert()) && (await page.evaluate(() => document.activeElement?.id)) === "btn-menu", c, "Échap ferme le menu et rend le focus au bouton");
      await page.click("#btn-menu");
      await page.mouse.click(180, 160); await pause(200); // zone assombrie, au-dessus d'un bouton de la page
      verifier(!(await menuOuvert()) && (await page.isVisible("#vue-accueil")) && !(await page.$("dialog[open]")), c, "toucher à côté ferme le menu sans rien activer derrière");
      await page.click("#btn-menu");
      await page.click('header.top a[href="#fiche-mode-emploi"]');
      await pause(300);
      verifier(!(await menuOuvert()) && (await page.isVisible("#vue-fiches")), c, "choisir une entrée ferme le menu");
      verifier(await page.evaluate(() => document.querySelector("#titre-vue").textContent === "Fiches" && document.querySelector("#btn-menu").classList.contains("ici")), c, "le titre et la barre indiquent où l'on est");
      await page.click("#btn-menu"); await page.click("#btn-question-menu"); await pause(300);
      verifier(!(await menuOuvert()) && (await page.isVisible("#assistant-panneau")), c, "« Poser une question » ouvre l'assistant");
    }
    await ctx.close();
  });

  // Graphiques du niveau Avancé sur téléphone, puis après rotation de l'écran
  bloc("graphiques sur téléphone", async () => {
    const c = "graphiques 375 px (avancé)";
    const { ctx, page } = await nouvellePage(browser, "avance", c, { width: 375, height: 812 });
    await page.goto(`${BASE}/#trajectoire`, { waitUntil: "load" });
    const calcule = () => attendre(page, () => document.querySelectorAll("#vue-trajectoire svg.graphe").length >= 6 && !document.querySelector('#vue-trajectoire [aria-busy="true"]'));
    await calcule();
    await deplier(page, "#vue-trajectoire");
    verifier((await verifierGraphes(page, "#vue-trajectoire", c)) >= 6, c, "au moins 6 graphiques vérifiés");
    await page.setViewportSize({ width: 812, height: 375 }); await redessine(page);
    await pause(600); await calcule();
    verifier((await verifierGraphes(page, "#vue-trajectoire", `${c}, écran tourné`)) >= 6, c, "écran tourné : les sections ouvertes le restent");
    await page.setViewportSize({ width: 375, height: 812 }); await redessine(page);
    for (const { id } of await onglets(page)) {
      await page.evaluate((i) => document.getElementById(i).click(), id);
      await pause(300);
      await deplier(page, vueDe(id));
      await verifierCharte(page, vueDe(id), c);
    }
    for (const [lien, vue] of [["#suivi", "#vue-suivi"], ["#fiche-frais", "#vue-fiches"]]) {
      await page.evaluate((h) => { location.hash = h; }, lien);
      await pause(600);
      verifier((await verifierGraphes(page, vue, c)) >= 1, c, `${lien} : au moins un graphique vérifié`);
    }
    await ctx.close();
  });

  // renvois vers une page : le nom affiché au niveau choisi (Débutant : « Ma situation », pas « Mon profil »)
  bloc("noms des pages", async () => {
    const c = "noms des pages (debutant, 375 px)";
    const { ctx, page } = await nouvellePage(browser, "debutant", c, { width: 375, height: 812 });
    await page.goto(`${BASE}/#epargne-ideale`, { waitUntil: "load" });
    await attendre(page, () => /argent offert/.test(document.querySelector("#ideale")?.textContent ?? ""));
    for (const h of ["epargne-ideale", "fiche-per", "fiche-epargne-salariale", "fiche-residence", "fiche-livrets"]) {
      await page.evaluate((x) => { location.hash = x; }, h); await pause(400);
      const t = await page.evaluate(() => [...document.querySelectorAll('[id^="vue-"]')].find((v) => v.getClientRects().length)?.textContent ?? "");
      const faux = t.match(/.{0,20}(«\s?(Mon profil|Trajectoire|Rééquilibrage|Retraite)\s?»|onglet (Trajectoire|Rééquilibrage|Retraite)).{0,10}/);
      verifier(t.length > 300 && !faux, c, `${h} : renvoi vers une page qui a un autre nom (${faux?.[0] ?? `${t.length} caractères`})`);
    }
    verifier(/« ?Ma situation ?» \(au niveau Intermédiaire\)/.test((await page.textContent("#ideale")).replace(/\u00a0/g, " ")), c, "Épargne idéale : un réglage absent du niveau Débutant dit à quel niveau il se trouve");
    await page.evaluate(() => { location.hash = "fiche-mode-emploi"; }); await pause(400);
    verifier(/«\s?Mon profil\s?»/.test(await page.textContent("#contenu-fiches")), c, "le mode d'emploi garde les deux noms, puisqu'il les explique");
    await ctx.close();
  });
  // tableaux des fiches sur téléphone : aucun texte long dans une colonne cachée hors de l'écran, première colonne fixe quand on glisse
  bloc("tableaux des fiches", async () => {
    const c = "tableaux des fiches (avance, 375 px)";
    const { ctx, page } = await nouvellePage(browser, "avance", c, { width: 375, height: 812 });
    await page.goto(`${BASE}/#fiches`, { waitUntil: "load" });
    await attendre(page, () => document.querySelectorAll('#contenu-fiches a[href^="#fiche-"]').length > 20);
    const ids = await page.evaluate(() => [...new Set([...document.querySelectorAll('#contenu-fiches a[href^="#fiche-"]')].map((x) => x.getAttribute("href")))]);
    const caches = [], larges = []; let vus = 0;
    for (const h of ids) {
      await page.evaluate((x) => { location.hash = x; }, h); await pause(90);
      const r = await page.evaluate(() => [...document.querySelectorAll("#contenu-fiches table")].map((t) => {
        const w = t.closest(".table-wrap") ?? t.parentElement, bord = w.getBoundingClientRect().right + 2, glisse = w.scrollWidth - w.clientWidth > 8;
        const long = [...t.querySelectorAll("tbody td")].find((d) => d.textContent.trim().length > 40 && d.getBoundingClientRect().right > bord);
        const un = t.querySelector("tbody td");
        return { long: glisse && long ? long.textContent.trim().slice(0, 40) : null, fixe: !glisse || (getComputedStyle(un).position === "sticky" && un.getBoundingClientRect().width < w.clientWidth * 0.6), titre: t.textContent.trim().slice(0, 30) };
      }));
      vus += r.length; for (const x of r) { if (x.long) caches.push(`${h} : ${x.long}`); if (!x.fixe) larges.push(`${h} : ${x.titre}`); }
    }
    verifier(ids.length > 20 && vus > 30 && caches.length === 0, c, `${vus} tableaux, texte caché hors de l'écran : ${caches.join(" | ") || "aucun"}`);
    verifier(larges.length === 0, c, `tableaux qui glissent sans première colonne fixe : ${larges.join(" | ") || "aucun"}`);
    await ctx.close();
  });
  // Accueil : première page, mêmes chiffres à tous les niveaux et que dans les autres onglets
  // nom du profil dès le premier affichage, et personne déjà à la retraite (72 ans, pension de 2 200 €) aux trois niveaux
  for (const niveau of NIVEAUX) bloc(`accueil ${niveau}`, async () => {
    const c = `déjà à la retraite (${niveau}, 375 px)`;
    const profil = { age: 72, statutPro: "retraite", salaireNetMensuel: 2200, depensesMensuelles: 2400, epargneMensuelle: 0, placements: { livretA: 20000, assuranceVie: 60000, pea: 40000 } };
    const { ctx, page } = await nouvellePage(browser, niveau, c, { width: 375, height: 812 }, {
      "local-profils": { r: { nom: "Camille", profil, majLe: "2026-11-01T00:00:00Z" } }, "profil-courant": { col: "profils", id: "r" }, "profil-v2": profil, "profil-v2-de": "profils:r" });
    await page.goto(`${BASE}/`, { waitUntil: "load" });
    await attendre(page, () => document.querySelectorAll("#ac-lignes .ac-ligne").length >= 2);
    verifier(/Camille · 72 ans/.test(await page.innerText("#ac-situation")), c, "le nom du profil est affiché dès l'ouverture");
    const vue = async (hash, pretQuand) => { await page.evaluate((h) => { location.hash = h; }, hash); await attendre(page, pretQuand); return (await page.innerText(`main > section:not([hidden])`)).replace(/[\u202f\u00a0]/g, " "); };
    const ret = await vue("#retraite", () => /94 ans/.test(document.querySelector("#contenu-retraite")?.innerText ?? ""));
    verifier(/tient/i.test(ret) && /94 ans/.test(ret) && /2 200 €/.test(ret), c, "la page Retraite répond, avec la pension saisie");
    verifier(!/Tu arrêtes de travailler|arrêter de travailler|à partir de \d+ ans|partir plus tard|undefined|NaN/i.test(ret), c, `aucun départ futur proposé (${ret.match(/.{30}(arrêt\w* de travailler|à partir de \d+ ans|partir plus tard).{20}/i)?.[0] ?? ""})`);
    const avenir = await vue("#trajectoire", () => !!document.querySelector("#tr-ligne-retraite"));
    verifier(/À 94 ans :/.test(avenir) && !/à la retraite\b.*≈|\(retraite\)/.test(avenir), c, "Trajectoire : repère en fin de projection, pas à un départ passé");
    verifier(!/milliers de scénarios/.test(ret) && /\b500 scénarios\b/.test(ret), c, "Retraite : le nombre de scénarios annoncé est celui du calcul");
    const ideale = await vue("#epargne-ideale", () => /argent offert/.test(document.querySelector("#ideale")?.innerText ?? ""));
    verifier(!/Demande à ton employeur|auprès de ton employeur/.test(ideale), c, "Épargne idéale : rien à demander à un employeur");
    await vue("#mon-profil", () => !!document.querySelector("#p-statut-pro")?.checkVisibility());
    verifier(await page.isVisible("#p-statut-pro") && /pension/i.test(await page.textContent('label[for="p-salaire"]')), c, "Mon profil : la situation « Retraité » se règle à tous les niveaux et le salaire devient la pension");
    await ouvrirSection(page, "p-retraite");
    verifier(await page.isVisible("#r0-revenu") && !(await page.locator("#r0-age").isVisible()), c, "Mon profil : plus d'âge de départ à choisir");
    await ctx.close();
  });
  bloc("accueil, suite", async () => {
    const vus = [];
    for (const niveau of NIVEAUX) {
      const c = `accueil (${niveau}, 375 px)`;
      const { ctx, page } = await nouvellePage(browser, niveau, c, { width: 375, height: 812 });
      await page.goto(`${BASE}/`, { waitUntil: "load" });
      const pret = await attendre(page, () => document.querySelectorAll("#ac-lignes .ac-ligne").length >= 3 && !document.querySelector("#ac-lignes .calcul-en-cours"));
      verifier(pret && (await page.isVisible("#vue-accueil")), c, "l'accueil s'ouvre en premier, calculs terminés");
      if (!pret) { await ctx.close(); continue; }
      const t = (await page.innerText("#vue-accueil")).replace(/[\u202f\u00a0]/g, " ");
      vus.push(t);
      verifier(!/undefined|NaN|\[object|an\(s\)/.test(t), c, `texte propre (${t.slice(0, 200)})`);
      verifier(/100 000 €/.test(t) && /1 000 € d'épargne/.test(t), c, "le total placé et l'épargne du mois sont affichés");
      verifier((await page.$$("#ac-mois .ac-liste li")).length === 3, c, "trois mouvements au plus");
      const petites = await page.$$eval("#vue-accueil a, #vue-accueil button", (L) => L.filter((e) => e.checkVisibility() && e.getBoundingClientRect().height < 44).map((e) => e.textContent.trim().slice(0, 40)));
      verifier(!petites.length, c, `cibles de 44 px au moins (${petites.join(", ")})`);
      const placements = t.match(/Tes placements à 64 ans\s+(≈ [\d ]+€)/)?.[1], total = t.match(/et (≈ [\d ]+€) en comptant l'immobilier/)?.[1];
      await controlerAxe(page, c);
      await page.keyboard.press("Alt+H"); await pause(400);
      const fuite = (await page.innerText("#vue-accueil")).match(/\d[\d\s]*\s?€/);
      verifier(!fuite, c, `discrétion : montant visible (« ${fuite?.[0]} »)`);
      await page.keyboard.press("Alt+H"); await pause(300);
      // Premier passage sur Trajectoire : la page s'ouvre en haut (l'ancre ne doit pas faire défiler jusqu'au contenu)
      await aller(page, "lien-trajectoire");
      await attendre(page, () => document.querySelector("#vue-trajectoire svg.graphe") && !document.querySelector('#vue-trajectoire [aria-busy="true"]'));
      await pause(1200);
      const y = await page.evaluate(() => scrollY);
      const liens = await page.$$eval("#vue-trajectoire a.bouton", (L) => L.filter((e) => e.checkVisibility()).map((e) => { const g = getComputedStyle(e); return { t: e.textContent.trim(), h: Math.round(e.getBoundingClientRect().height), colle: /^← /.test(e.textContent.trim()) && g.display.includes("flex") && e.childNodes.length > 1 && !(parseFloat(g.columnGap) > 0) }; }));
      verifier(liens.length > 0 && liens.every((x) => x.h >= 44 && x.h <= 50 && !x.colle), c, `liens-boutons : 44 à 50 px de haut, flèche détachée du texte (${JSON.stringify(liens)})`);
      verifier(y === 0, c, `Trajectoire s'ouvre en haut de page (défilée de ${y} px)`);
      if (niveau === "debutant") {
        const lire = async (v) => (await page.innerText(v)).replace(/[\u202f\u00a0]/g, " ");
        const avenir = await lire("#tr-avenir");
        verifier(total && avenir.includes(total) && avenir.includes(placements), c, `Mon avenir explique ${total} avec ${placements} de placements (${avenir.slice(0, 160)})`);
        await aller(page, "lien-retraite"); await attendre(page, () => document.querySelector("#ret-verdict"));
        verifier(placements && (await lire("#ret-verdict-bloc")).includes(placements), c, "Ma retraite affiche le même montant de placements");
      }
      await page.evaluate(() => { location.hash = "inconnu"; }); await pause(300);
      verifier(await page.isVisible("#vue-accueil"), c, "une adresse inconnue mène à l'accueil");
      await ctx.close();
    }
    // Débutant : seule la ligne « Or et bitcoin (facultatif) » peut différer
    const propre = (t) => t.replace(/\s+/g, " ").replace(/Ce mois-ci .*?(?=Voir )/, "").replace(/\d autres? mouvements? et|\d autres? mouvements?/, "");
    verifier(vus.length === 3 && vus[1] === vus[2] && propre(vus[0]) === propre(vus[1]), "accueil", "même contenu aux trois niveaux, or et bitcoin à part");
  });
  // Accueil : profils moins simples que l'exemple (le profil est modifié en mémoire, puis recalculé)
  bloc("accueil, profils moins simples", async () => {
    const zero = Object.fromEntries(["livretA", "ldds", "lep", "assuranceVieEuros", "assuranceVieUC", "pea", "cto", "per"].map((k) => [k, 0]));
    const CAS = {
      vide: [{ age: 30, epargneMensuelle: 0, salaireNetMensuel: 0, depensesMensuelles: 0, placements: zero }, false, /Ton profil est encore vide/, /Ce mois-ci|Et plus tard/],
      modeste: [{ age: 28, salaireNetMensuel: 1500, epargneMensuelle: 50, depensesMensuelles: 1450, placements: { ...zero, livretA: 800 } }, true, /Hors de portée avant/, null],
      retraité: [{ age: 70, salaireNetMensuel: 0, epargneMensuelle: 0 }, false, /points à surveiller/, /Achat de ta résidence|Tes placements à 70 ans/],
    };
    for (const [nom, [p, rp, attendu, interdit]] of Object.entries(CAS)) {
      const c = `accueil, profil ${nom}`;
      const { ctx, page } = await nouvellePage(browser, "debutant", c, { width: 375, height: 812 });
      await page.goto(`${BASE}/`, { waitUntil: "load" });
      await attendre(page, () => document.documentElement.dataset.demarre === "1");
      await page.evaluate(async ([p, rp]) => { const url = (f) => new URL(f, document.baseURI).href, { etat } = await import(url("ui/commun.js")); Object.assign(etat.profil, p); etat.profil.projetRP.actif = rp; (await import(url("app.js"))).rendreResultats(); }, [p, rp]);
      await attendre(page, () => !document.querySelector("#vue-accueil .calcul-en-cours")); await pause(200);
      const t = await page.innerText("#vue-accueil");
      verifier(attendu.test(t) && !interdit?.test(t) && !/undefined|NaN/.test(t), c, `textes attendus (${t.replace(/\s+/g, " ").slice(0, 700)})`);
      verifier(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), c, "pas de défilement horizontal");
      if (nom === "retraité") {
        verifier(!(await page.isVisible("#bloc-alertes")), c, "les alertes sont repliées");
        await page.click("#ac-alertes-titre");
        verifier((await page.isVisible("#bloc-alertes")) && (await page.$$("#bloc-alertes .alerte-carte")).length >= 2, c, "un toucher déplie les alertes");
      }
      await ctx.close();
    }
  });

  // Trajectoire : sections repliées avec leur chiffre clé, ouvertes au clavier, conservées d'un rendu à l'autre, dépliées à l'impression
  for (const [niveau, nb, hauteur] of [["debutant", 0, 2500], ["intermediaire", 8, 7000], ["avance", 13, 7500]]) bloc(`trajectoire repliée ${niveau}`, async () => {
    const c = `sections repliées (${niveau}, 375 px)`;
    const { ctx, page } = await nouvellePage(browser, niveau, c, { width: 375, height: 812 });
    await page.goto(`${BASE}/#trajectoire`, { waitUntil: "load" });
    const V = "#vue-trajectoire", calcule = () => attendre(page, () => document.querySelector("#vue-trajectoire svg.graphe") && !document.querySelector('#vue-trajectoire [aria-busy="true"]'));
    const ouverts = () => page.$$eval(`${V} details.pli[open]`, (els) => els.map((d) => d.dataset.pli));
    await calcule(); await pause(300);
    const plis = await page.$$eval(`${V} details.pli`, (els) => els.map((d) => ({ id: d.dataset.pli, ouvert: d.open, cle: d.querySelector(".pli-cle").textContent.trim(), h: d.querySelector("summary").offsetHeight })));
    verifier(plis.length === nb && plis.every((x) => !x.ouvert), c, `${nb} sections repliées attendues (${plis.map((x) => x.id).join(", ")})`);
    verifier(plis.every((x) => x.cle && !/Calcul en cours|undefined|NaN/.test(x.cle) && x.h >= 44), c, `chaque titre replié donne son chiffre clé et mesure 44 px au moins (${JSON.stringify(plis.filter((x) => !x.cle || x.h < 44 || /Calcul/.test(x.cle)))})`);
    const h = await page.evaluate(() => document.documentElement.scrollHeight);
    verifier(h < hauteur, c, `page de ${h} px (moins de ${hauteur} attendus)`);
    if (nb && plis.length) {
      await page.focus(`${V} details[data-pli="tr-rapporte"] > summary`);
      await page.keyboard.press("Enter"); await pause(100);
      verifier((await ouverts()).join() === "tr-rapporte", c, "la touche Entrée ouvre la section");
      const colonne = await page.evaluate(() => {
        const w = document.querySelector("#tr-rapporte .table-wrap"); w.scrollLeft = 200;
        return { glisse: w.scrollLeft, ecart: Math.round(w.querySelector("tbody td").getBoundingClientRect().left - w.getBoundingClientRect().left) };
      });
      verifier(colonne.glisse > 100 && colonne.ecart === 0, c, `l'âge reste visible quand on fait glisser le tableau (${JSON.stringify(colonne)})`);
      await page.click("#t-reel"); await pause(300); await calcule();
      verifier((await ouverts()).join() === "tr-rapporte", c, "la section ouverte le reste après un nouveau rendu");
      await page.evaluate(() => dispatchEvent(new Event("beforeprint")));
      verifier((await ouverts()).length === nb, c, "impression : toutes les sections sont dépliées");
      await page.evaluate(() => dispatchEvent(new Event("afterprint")));
      verifier((await ouverts()).join() === "tr-rapporte", c, "après l'impression, l'état d'avant revient");
      await page.keyboard.press("Alt+H"); await pause(500);
      const montants = await page.$$eval(`${V} .pli-cle`, (els) => els.map((e) => e.textContent).filter((t) => /\d[\d\s]*\s(k€|€)/.test(t)));
      verifier(!montants.length, c, `mode discrétion : aucun montant dans les titres repliés (${montants.join(" | ")})`);
    }
    if (niveau === "avance") {
      await deplier(page, V);
      const coupes = await page.$$eval('[data-pli="achat-ages"] tbody tr', (els) => els.filter((l) => l.cells[1].getBoundingClientRect().right > l.closest(".table-wrap").getBoundingClientRect().right).length);
      verifier(coupes === 0, c, `âge d'achat : le verdict se lit en entier sans faire glisser (${coupes} ligne(s) coupée(s))`);
      const cleCrise = async (id) => { await page.selectOption("#crise-choix", id); await pause(200); return page.$$eval("#cle-bloc-crise", (e) => e[0]?.textContent); };
      verifier((await cleCrise("2000")) !== (await cleCrise("2008")), c, "le chiffre clé suit la crise choisie");
      await page.evaluate(() => document.getElementById("lien-transmission").click());
      await attendre(page, () => document.querySelectorAll("#dp-resultat table").length > 0); await pause(300);
      const t = await page.$$eval("#dp-resultat .table-wrap", (els) => els.map((w) => w.scrollWidth - w.clientWidth));
      verifier(t.length > 0 && t.every((d) => d <= 0), c, `« Quitter la France » : aucune colonne cachée (${t.join(", ")})`);
    }
    await ctx.close();
  });

  // Profil, Rééquilibrage, Retraite : l'essentiel ouvert, le reste replié avec un résumé (niveaux Intermédiaire et Avancé)
  for (const [niveau, attendus] of [["debutant", { "mon-profil": [7, 3 * 812], reequilibrage: [0, 4200], retraite: [0, 1700] }], ["intermediaire", { "mon-profil": [14, 4 * 812], reequilibrage: [4, 4800], retraite: [2, 4600] }], ["avance", { "mon-profil": [20, 5 * 812], reequilibrage: [5, 4900], retraite: [4, 4900] }]]) bloc(`pages repliées ${niveau}`, async () => {
    const c = `pages raccourcies (${niveau}, 375 px)`;
    const { ctx, page } = await nouvellePage(browser, niveau, c, { width: 375, height: 812 });
    await page.goto(`${BASE}/`, { waitUntil: "load" });
    await attendre(page, () => document.documentElement.dataset.demarre === "1");
    const etats = (v) => page.$$eval(`${v} details.pli`, (L) => L.filter((d) => d.checkVisibility()).map((d) => ({ id: d.dataset.pli, ouvert: d.open, cle: d.querySelector(".pli-cle").textContent.trim(), h: d.querySelector("summary").offsetHeight })));
    for (const [ancre, [nb, max]] of Object.entries(attendus)) {
      const V = ancre === "mon-profil" ? "#vue-profil" : `#vue-${ancre}`;
      await page.evaluate((a) => { location.hash = a; }, ancre);
      await attendre(page, () => !document.querySelector('section:not([hidden]) [aria-busy="true"], section:not([hidden]) > .calcul-en-cours')); await pause(ancre === "retraite" ? 1500 : 500);
      const L = await etats(V), replies = L.filter((x) => !x.ouvert), h = await page.evaluate(() => document.documentElement.scrollHeight);
      verifier(replies.length === nb, c, `${ancre} : ${nb} sections repliées attendues (${replies.map((x) => x.id).join(", ")})`);
      verifier(replies.every((x) => x.cle && !/undefined|NaN|\[object/.test(x.cle) && x.h >= 44), c, `${ancre} : chaque titre replié a son résumé et mesure 44 px au moins (${JSON.stringify(replies.filter((x) => !x.cle || x.h < 44))})`);
      verifier(h < max, c, `${ancre} : page de ${h} px (moins de ${max} attendus)`);
    }
    if (niveau === "debutant") {
      await page.evaluate(() => { location.hash = "mon-profil"; }); await pause(400);
      verifier(await page.isVisible("#p-age") && !(await page.isVisible("#p-epargne")), c, "« Toi » est ouvert, « Ton budget » est replié");
      await controlerAxe(page, `${c} / sections repliées`);
      const cle = (id) => page.evaluate((i) => document.querySelector(`#cle-${i}`).textContent.replace(/[\u00a0\u202f]/g, " "), id);
      const total = await page.evaluate(() => document.querySelector("#total-capital-debutant").textContent.replace(/[\u00a0\u202f]/g, " "));
      verifier((await cle("p-placements-debutant")) === total && /\d €/.test(total), c, `placements repliés : le total est dans le titre (${await cle("p-placements-debutant")})`);
      // Loyer plus élevé que les dépenses : le message est dans « Ton budget », replié. Il s'ouvre, sans déplacer le champ où l'on écrit
      const ouvert = (id) => page.evaluate((i) => document.querySelector(`[data-pli="${i}"]`).open, id);
      await page.click('[data-pli="p-logement"] > summary'); await page.focus("#p-loyer"); await pause(200);
      const haut = () => page.evaluate(() => Math.round(document.querySelector("#p-loyer").getBoundingClientRect().top));
      const avant = await haut();
      await page.fill("#p-loyer", "9000"); await pause(600);
      verifier((await ouvert("p-budget")) && /À corriger/.test(await cle("p-budget")), c, `erreur dans « Ton budget » : section ouverte et titre signalé (« ${await cle("p-budget")} »)`);
      verifier(Math.abs((await haut()) - avant) <= 2, c, `le champ en cours de saisie ne bouge pas (${avant} px, puis ${await haut()} px)`);
      await page.click('[data-pli="p-budget"] > summary'); await page.fill("#p-loyer", "9100"); await pause(600);
      verifier(!(await ouvert("p-budget")) && /À corriger/.test(await cle("p-budget")), c, "section refermée par la personne : elle ne se rouvre pas à chaque saisie");
      await page.click('[data-pli="p-placements-debutant"] > summary');
      const versInter = page.locator('#bloc-placements-debutant [data-aller-niveau="intermediaire"]:visible').first();
      if (await versInter.count()) { await versInter.click(); await pause(400); verifier(await page.isVisible("#placements input"), c, "« Passer en Intermédiaire » depuis les placements ouvre le détail des comptes"); }
      // Téléphone tourné ou fenêtre élargie : tout redevient ouvert
      await page.setViewportSize({ width: 1024, height: 800 }); await redessine(page);
      const ouvertes = await Promise.all(["#p-epargne", "#btn-export-json"].map((s) => page.waitForSelector(s, { state: "visible", timeout: 5000 }).then(() => true, () => false)));
      verifier(ouvertes.every(Boolean), c, "écran élargi : les sections principales sont ouvertes");
    }
    if (niveau === "avance") {
      // Une section ouverte le reste quand la page se recalcule, et son résumé suit la saisie
      await page.evaluate(() => { location.hash = "mon-profil"; }); await pause(400);
      await page.click('[data-pli="p-achat"] > summary');
      await page.fill("#p-rp-prix", "400000"); await page.press("#p-rp-prix", "Tab"); await pause(600);
      verifier((await etats("#vue-profil")).some((x) => x.id === "p-achat" && x.ouvert && /400\s000/.test(x.cle)), c, "achat : section toujours ouverte, résumé à jour");
      // Une erreur dans une section repliée se voit dans son titre
      await page.click('[data-pli="p-futur"] > summary');
      await page.check('[data-p="futur.actif"]'); await page.fill('[data-p="futur.age"]', "20"); await page.press('[data-p="futur.age"]', "Tab"); await pause(500);
      await page.click('[data-pli="p-futur"] > summary');
      verifier(/À corriger/.test(await page.textContent("#cle-p-futur")), c, `erreur signalée dans le titre replié (« ${await page.textContent("#cle-p-futur")} »)`);
      await page.check('[data-p="futur.actif"]', { force: true }).catch(() => {});
      await page.evaluate(async () => { const { etat } = await import(new URL("ui/commun.js", document.baseURI).href); etat.profil.futur.actif = false; });
      for (const [ancre, V, id] of [["reequilibrage", "#vue-reequilibrage", "res-montants"], ["retraite", "#vue-retraite", "bloc-pension"]]) {
        await page.evaluate((a) => { location.hash = a; }, ancre); await page.waitForSelector(`[data-pli="${id}"] > summary`, { timeout: 15000 }); await pause(1500);
        await page.focus(`[data-pli="${id}"] > summary`); await page.keyboard.press("Enter"); await pause(150);
        await page.evaluate(async () => { (await import(new URL("app.js", document.baseURI).href)).rendreResultats(); (await import(new URL("vues/retraite.js", document.baseURI).href)).rendreRetraite(); }); await pause(1500);
        verifier((await etats(V)).some((x) => x.id === id && x.ouvert), c, `${ancre} : la section ouverte au clavier le reste après un nouveau rendu`);
        await deplier(page, V);
        verifier(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), c, `${ancre} : tout ouvert, pas de défilement horizontal`);
        await controlerAxe(page, `${c} / ${ancre} déplié`);
      }
      await page.keyboard.press("Alt+H"); await pause(400);
      const vus = await page.$$eval(".pli-cle", (L) => L.map((e) => e.textContent).filter((t) => /\d[\d\s]*\s(k€|€)/.test(t)));
      verifier(!vus.length, c, `discrétion : aucun montant dans les titres (${vus.join(" | ")})`);
      await page.keyboard.press("Alt+H");
      // Changer de niveau : Débutant ouvre tout, Avancé replie
      await page.evaluate(() => { location.hash = "mon-profil"; });
      await page.click("#btn-menu"); await page.click('#selecteur-niveau [data-niveau="debutant"]'); await pause(400);
      verifier((await etats("#vue-profil")).every((x) => x.ouvert === (x.id === "p-toi")), c, "retour en Débutant : « Toi » ouvert, le reste replié");
      await page.click('#selecteur-niveau [data-niveau="avance"]'); await pause(400);
      verifier((await etats("#vue-profil")).every((x) => x.ouvert === (x.id === "p-toi")), c, "retour en Avancé : seul « Toi » reste ouvert");
    }
    await ctx.close();
  });
  // Une entreprise choisie dans la fiche « Épargne salariale » mène à la section « Ton employeur », ouverte ; « Bon à savoir » reste ouvert sur grand écran
  bloc("sections repliées, ordinateur", async () => {
    const c = "sections repliées, ordinateur";
    { // Sur grand écran, les blocs principaux restent ouverts, sans chevron : seul le téléphone les replie
      const { ctx, page } = await nouvellePage(browser, "debutant", c);
      await page.goto(`${BASE}/#mon-profil`, { waitUntil: "load" });
      await attendre(page, () => document.documentElement.dataset.demarre === "1"); await pause(400);
      const L = await page.$$eval("#profil details.pli", (L) => L.filter((d) => d.checkVisibility()).map((d) => d.open && d.querySelector("summary").tabIndex === -1 && !d.querySelector(".pli-cle").checkVisibility()));
      verifier(L.length === 8 && L.every(Boolean), c, `Débutant : ${L.length} sections toutes ouvertes, sans résumé ni arrêt au clavier`);
      await page.click('[data-pli="p-toi"] > summary', { force: true });
      verifier(await page.isVisible("#p-age"), c, "un clic sur le titre « Toi » ne la referme pas");
      await ctx.close();
    }
    const { ctx, page } = await nouvellePage(browser, "avance", c);
    await page.goto(`${BASE}/#fiche-epargne-salariale`, { waitUntil: "load" });
    await page.click("[data-entreprise]"); await pause(500);
    verifier(await page.isVisible("#ab-acces"), c, "choisir une entreprise ouvre « Ton employeur »");
    await page.evaluate(() => { location.hash = "reequilibrage"; }); await pause(600);
    verifier(await page.isVisible("#res-infos li"), c, "« Bon à savoir » est lisible sans clic dans la colonne de droite");
    await ctx.close();
  });

  // Toucher et clavier : champs lisibles, zones assez grandes, tableaux et contenu atteignables sans souris
  for (const [niveau, vues] of [["debutant", ["mon-profil", "reequilibrage", "fiches", "fiche-pea"]], ["avance", ["mon-profil", "reequilibrage", "trajectoire", "retraite", "transmission", "suivi", "mon-plan", "fiche-pea"]]]) bloc(`toucher et clavier ${niveau}`, async () => {
    const c = `toucher et clavier (${niveau}, 375 px)`;
    const { ctx, page } = await nouvellePage(browser, niveau, c, { width: 375, height: 812 });
    await page.goto(`${BASE}/`, { waitUntil: "load" });
    await attendre(page, () => document.documentElement.dataset.demarre === "1");
    for (const v of vues) {
      await page.evaluate((h) => { location.hash = h; }, v); await pause(500);
      await attendre(page, () => !document.querySelector('section:not([hidden]) [aria-busy="true"], section:not([hidden]) .calcul-en-cours')); await pause(v === "trajectoire" || v === "retraite" ? 1200 : 200);
      await deplier(page, "section:not([hidden])"); await pause(150);
      const m = await page.evaluate(() => {
        const vus = (sel) => [...document.querySelectorAll(`section:not([hidden]) ${sel}`)].filter((e) => e.checkVisibility() && e.offsetWidth > 0);
        return {
          etroits: vus('input[type="number"]').filter((e) => e.offsetWidth < 60 || e.offsetHeight < 30).map((e) => `${e.id || e.getAttribute("aria-label")} ${e.offsetWidth}x${e.offsetHeight}`),
          petits: vus("details > summary").filter((e) => e.offsetHeight < 44 && getComputedStyle(e).pointerEvents !== "none").map((e) => `${e.textContent.trim().slice(0, 30)} ${e.offsetHeight}`),
          fiches: vus(":is(ol.a-faire, ul.infos) .fiche .lien-fiche, a.retour").filter((e) => e.getBoundingClientRect().height < 44).length,
          tableaux: vus(".table-wrap").filter((t) => t.scrollWidth > t.clientWidth && t.tabIndex !== 0).length,
        };
      });
      verifier(!m.etroits.length, c, `${v} : champs trop petits pour lire la saisie (${m.etroits.slice(0, 5).join(" ; ")})`);
      verifier(!m.petits.length, c, `${v} : titres à déplier de moins de 44 px (${m.petits.slice(0, 4).join(" ; ")})`);
      verifier(!m.fiches, c, `${v} : ${m.fiches} lien(s) de fiche de moins de 44 px`);
      verifier(!m.tableaux, c, `${v} : ${m.tableaux} tableau(x) à faire glisser hors d'atteinte du clavier`);
      if (AXE_SOURCE) {
        if (!(await page.evaluate(() => typeof window.axe === "object"))) await page.evaluate(AXE_SOURCE);
        const r = await page.evaluate(async () => (await window.axe.run(document, { runOnly: { type: "rule", values: ["landmark-one-main", "region", "empty-table-header", "heading-order", "scrollable-region-focusable"] }, resultTypes: ["violations"] })).violations.map((x) => `${x.id} ×${x.nodes.length} ${x.nodes[0].target.join(" ")}`));
        verifier(!r.length, c, `${v} : repères, titres et tableaux (${r.join(" ; ")})`);
      }
    }
    await ctx.close();
  });
  // Poche bourse : montant et prix lisibles, rien de caché à droite, à toutes les largeurs
  for (const width of [320, 375, 820, 1000, 1280]) bloc(`poche bourse ${width} px`, async () => {
    const c = `poche bourse (${width} px)`;
    const { ctx, page } = await nouvellePage(browser, "avance", c, { width, height: 812 });
    await page.goto(`${BASE}/#reequilibrage`, { waitUntil: "load" });
    await attendre(page, () => document.querySelector("[data-ligne-bourse]")); await deplier(page, "#vue-reequilibrage");
    for (const [sel, val] of [["[data-ligne-bourse]", "12500"], ["[data-prix-etf]", "52.35"]]) {
      await page.locator(sel).first().fill(val); await page.keyboard.press("Tab"); await pause(400);
      const e = await page.locator(sel).first().evaluate((x) => ({ v: x.value, entier: x.scrollWidth <= x.clientWidth + 1, l: x.offsetWidth }));
      verifier(e.v === val && e.entier && e.l >= 60, c, `${sel} : saisie gardée et lisible en entier (${JSON.stringify(e)})`);
    }
    const reste = await page.locator("[data-ligne-bourse]").first().evaluate((x) => { const t = x.closest(".table-wrap"); return t.scrollWidth - t.clientWidth; });
    verifier(reste <= 0, c, `tableau entier visible (${reste} px cachés à droite)`);
    await ctx.close();
  });
  // Lien d'évitement : premier arrêt au clavier, il mène au contenu sans changer de vue
  bloc("lien d'évitement", async () => {
    const c = "lien d'évitement", tab = WEBKIT ? "Alt+Tab" : "Tab"; // Safari : Option+Tab passe aussi par les liens
    const { ctx, page } = await nouvellePage(browser, "avance", c);
    await page.goto(`${BASE}/#reequilibrage`, { waitUntil: "load" });
    await attendre(page, () => document.documentElement.dataset.demarre === "1");
    await page.keyboard.press(tab);
    verifier(await page.evaluate(() => document.activeElement.textContent.trim()) === "Aller au contenu", c, "premier élément atteint avec Tab");
    await page.keyboard.press("Enter");
    verifier(await page.evaluate(() => document.activeElement.id === "contenu" && location.hash === "#reequilibrage" && !document.getElementById("vue-reequilibrage").hidden), c, "le focus passe au contenu, la vue reste la même");
    await page.keyboard.press(tab);
    verifier(await page.evaluate(() => !!document.activeElement.closest("#contenu section")), c, "l'arrêt suivant est dans la vue");
    await ctx.close();
  });

  // Hors ligne : après un premier chargement (service worker actif, Paris consulté), l'app redémarre et calcule sans réseau
  // (pas dans WebKit : la coupure simulée par Playwright y bloque aussi le service worker)
  if (!WEBKIT) bloc("hors ligne", async () => {
    const c = "hors-ligne";
    const { ctx, page } = await nouvellePage(browser, "avance", c);
    await page.goto(`${BASE}/`, { waitUntil: "load" });
    await page.waitForSelector('a[id^="lien-"]', { state: "visible" });
    const actif = await attendre(page, () => navigator.serviceWorker?.controller?.state === "activated");
    verifier(actif, c, "le service worker est actif et contrôle la page");
    const enLigne = await estimerParis(page);
    verifier(enLigne.dvf75 === 200 && /€/.test(enLigne.est), c, `Paris consulté en ligne (dvf/75.json : ${enLigne.dvf75}, « ${enLigne.est.slice(0, 80)} »)`);
    await ctx.setOffline(true);
    const rep = await page.reload({ waitUntil: "load" }).catch((e) => { verifier(false, c, `rechargement hors ligne : ${e.message.split("\n")[0]}`); return null; });
    verifier(!!rep?.fromServiceWorker(), c, "la page rechargée vient du service worker");
    const demarre = await page.waitForSelector('a[id^="lien-"]', { state: "visible", timeout: 10000 }).then(() => true, () => false);
    verifier(demarre && !(await page.isVisible("#ecran-secours")), c, "l'app s'affiche sans réseau");
    if (demarre) {
      const reseau = await page.evaluate(() => ({ etat: document.documentElement.dataset.reseau, pastille: document.querySelector("#indicateur-horsligne")?.checkVisibility() ?? null }));
      verifier(reseau.etat === "hors-ligne" && reseau.pastille !== false, c, `indicateur hors ligne affiché (${JSON.stringify(reseau)})`);
      await page.click("#lien-trajectoire");
      const calcule = await attendre(page, () => !document.querySelector('#vue-trajectoire [aria-busy="true"]'));
      const n = (await page.innerText("#vue-trajectoire")).trim().length;
      verifier(calcule && n > 200, c, `Trajectoire calculée hors ligne (${calcule ? "calcul terminé" : "calcul bloqué"}, ${n} caractères)`);
      const horsLigne = await estimerParis(page, 3000);
      verifier(/\d/.test(horsLigne.est) && /€/.test(horsLigne.est), c, `Paris toujours estimé hors ligne (« ${horsLigne.est.slice(0, 120)} »)`);
    }
    await ctx.setOffline(false);
    await ctx.close();
  });

  // Import d'un fichier JSON piégé : message clair, aucun plantage, aucune pollution de prototype
  bloc("import piégé", async () => {
    const c = "import piégé";
    const { ctx, page } = await nouvellePage(browser, "intermediaire", c);
    await page.goto(`${BASE}/`, { waitUntil: "load" });
    await page.waitForSelector('a[id^="lien-"]', { state: "visible" });
    await page.click("#lien-profil");
    await pause(400);
    const importer = async (nom, contenu) => {
      await page.setInputFiles("#fichier-import", { name: nom, mimeType: "application/json", buffer: Buffer.from(contenu) });
      await pause(300);
      return (await page.textContent("#msg-donnees"))?.trim() ?? "";
    };
    const REFUS = [
      ["vide.json", ""],
      ["pas-du-json.json", "{ ceci n'est pas du JSON"],
      ["tableau.json", "[1, 2, 3]"],
      ["autre-app.json", JSON.stringify({ app: "autre", profil: { age: 30 } })],
      ["profil-null.json", JSON.stringify({ app: "plan-patrimoine", profil: null })],
      ["profil-chaine.json", JSON.stringify({ app: "plan-patrimoine", profil: "42" })],
    ];
    for (const [nom, contenu] of REFUS) {
      const msg = await importer(nom, contenu);
      verifier(/^Import impossible\s: .+\.$/.test(msg), c, `${nom} : refus expliqué (obtenu : « ${msg.slice(0, 120)} »)`);
    }
    // Fichier de l'app, mais profil et annexes mal formés : accepté, champs corrigés et signalés
    const piege = '{"app":"plan-patrimoine","version":2,"nom":"<img src=x onerror=alert(1)>","exporteLe":"pas une date",' +
      '"profil":{"__proto__":{"pollue":1},"constructor":{"prototype":{"pollue":1}},"age":"NaN","salaireNetMensuel":-5000,"retraite":42,"credits":"pas un tableau","placements":{"pea":-1e9}},' +
      '"suivi":{"releves":"pas un tableau"},"scenarios":"pas un tableau"}';
    const msg = await importer("piege.json", piege);
    verifier(/champs? invalides? y ser(a|ont) corrigés?/.test(msg), c, `fichier piégé : corrections annoncées avant import (obtenu : « ${msg.slice(0, 160)} »)`);
    verifier(!(await page.$("#msg-donnees img")), c, "fichier piégé : le nom du profil est échappé (aucune balise injectée)");
    verifier(/Suivi est illisible\s: il sera ignoré/.test(msg), c, `fichier piégé : Suivi mal formé annoncé comme ignoré (obtenu : « ${msg.slice(0, 200)} »)`);
    if (await page.isVisible("#btn-import-ok")) {
      await page.click("#btn-import-ok");
      await pause(600);
      const apres = (await page.textContent("#msg-donnees"))?.trim() ?? "";
      verifier(/^Données importées/.test(apres), c, `fichier piégé : import terminé (obtenu : « ${apres.slice(0, 120)} »)`);
      const bandeau = (await page.isVisible("#bandeau-corrections")) ? await page.innerText("#bandeau-corrections") : "";
      verifier(/\d+ champs? corrigés?/.test(bandeau), c, `fichier piégé : bandeau des corrections visible (obtenu : « ${bandeau.slice(0, 120)} »)`);
      const etatApres = await page.evaluate(async () => {
        const { etat } = await import(new URL("ui/commun.js", document.baseURI).href);
        const p = etat.profil;
        return { pollue: ({}).pollue ?? Object.prototype.pollue ?? null, salaire: p.salaireNetMensuel, pea: p.placements?.pea, retraite: typeof p.retraite, credits: Array.isArray(p.credits) };
      });
      verifier(etatApres.pollue === null, c, "fichier piégé : Object.prototype n'est pas pollué");
      verifier(etatApres.salaire >= 0 && !(etatApres.pea < 0) && etatApres.retraite === "object" && etatApres.credits, c, `fichier piégé : profil assaini (${JSON.stringify(etatApres)})`);
      await parcourir(page, "intermediaire", c, false);
    }
    // Événements de vie mal formés : l'application démarre encore, et rien du fichier n'est lu comme du HTML
    const html = '"><img class="pirate" src="x">';
    for (const [cas, evenements] of [["texte", "n'importe quoi"], ["liste de vides", [null]], ["HTML", [{ libelle: html, type: html, age: html, montant: html, annees: html }]]]) {
      await importer("evenements.json", JSON.stringify({ app: "plan-patrimoine", version: 2, nom: `Événements ${cas}`, profil: { age: 40, salaireNetMensuel: 2500, evenements } }));
      if (await page.isVisible("#btn-import-ok")) await page.click("#btn-import-ok");
      await pause(600);
      await page.reload({ waitUntil: "load" });
      const demarre = await page.waitForSelector('a[id^="lien-"]', { state: "visible", timeout: 8000 }).then(() => true, () => false);
      const vu = await page.evaluate(() => ({ secours: !!document.querySelector("#ecran-secours:not([hidden])"), pirate: document.querySelectorAll("img.pirate").length, lignes: document.querySelectorAll("#liste-evenements .evenement").length }));
      verifier(demarre && !vu.secours && vu.pirate === 0 && vu.lignes === (cas === "HTML" ? 1 : 0), c, `événements « ${cas} » : application démarrée, fichier assaini (${JSON.stringify({ demarre, ...vu })})`);
      if (await page.isVisible("#lien-profil")) await page.click("#lien-profil");
    }
    await ctx.close();
  });

  // « Mon plan » personnalisé : dans la sauvegarde, et repris à l'import seulement si on le demande
  bloc("plan sauvegardé", async () => {
    const c = "plan sauvegardé";
    const { ctx, page } = await nouvellePage(browser, "avance", c);
    await page.goto(`${BASE}/#mon-plan`, { waitUntil: "load" });
    await page.waitForSelector("#lien-plan", { state: "visible" });
    const lirePlan = () => page.evaluate(async () => {
      const { etat, memo } = await import(new URL("ui/commun.js", document.baseURI).href);
      return { ecran: etat.brouillon.hypotheses.rendements.bourse, enregistre: memo.get("planLocal")?.plan?.hypotheses.rendements.bourse ?? null, libelle: etat.brouillon.classes.bourse.libelle };
    });
    const defaut = (await lirePlan()).ecran;
    await page.click("#lien-plan");
    await page.click("#btn-deplier-plan");
    await page.fill("#rd-bourse", "4.2");
    await page.dispatchEvent("#rd-bourse", "change");
    await page.click("#btn-enregistrer");
    await pause(300);
    verifier((await lirePlan()).enregistre === 4.2, c, `réglage enregistré (${JSON.stringify(await lirePlan())})`);
    await page.click("#lien-profil");
    const [telechargement] = await Promise.all([page.waitForEvent("download"), page.click("#btn-export-json")]);
    const morceaux = [];
    for await (const m of await telechargement.createReadStream()) morceaux.push(m);
    const fichier = JSON.parse(Buffer.concat(morceaux).toString("utf8"));
    verifier(fichier.plan?.plan?.hypotheses?.rendements?.bourse === 4.2 && fichier.format === 2, c, "le fichier exporté contient le plan personnalisé");
    // Retour au plan par défaut, puis import d'un fichier dont un libellé est piégé
    await page.click("#lien-plan");
    await page.click("#btn-defaut");
    await page.click("#defaut-oui");
    await page.click("#btn-enregistrer");
    await pause(300);
    verifier((await lirePlan()).ecran === defaut && (await lirePlan()).enregistre === null, c, "retour au plan par défaut enregistré");
    fichier.suivi = null; // ce que l'app écrit pour un profil sans relevé
    fichier.plan.plan.classes.bourse.libelle = "<img src=x onerror=alert(1)>";
    const importer = async (remplacer) => {
      await page.click("#lien-profil");
      await page.setInputFiles("#fichier-import", { name: "plan.json", mimeType: "application/json", buffer: Buffer.from(JSON.stringify(fichier)) });
      await page.waitForSelector("#import-plan");
      if (remplacer) await page.check("#import-plan");
      else verifier(!/illisible/.test((await page.textContent("#msg-donnees")) ?? ""), c, "sauvegarde sans relevé : son Suivi n'est pas dit illisible");
      await page.click("#btn-import-ok");
      await pause(500);
      return (await page.textContent("#msg-donnees")) ?? "";
    };
    const sans = await importer(false);
    verifier((await lirePlan()).ecran === defaut && /n'ont pas changé/.test(sans), c, `case non cochée : le plan actuel est gardé (« ${sans} »)`);
    const avec = await importer(true), apres = await lirePlan();
    verifier(apres.ecran === 4.2 && apres.enregistre === 4.2 && /réglages du plan aussi/.test(avec), c, `case cochée : le plan du fichier est repris (« ${avec} », ${JSON.stringify(apres)})`);
    verifier(!apres.libelle.includes("<"), c, `libellé piégé remplacé (« ${apres.libelle} »)`);
    await page.click("#lien-plan");
    verifier(/1 réglage illisible/.test(await page.innerText("#plan-corrections")), c, "réglage remplacé annoncé dans « Mon plan »");
    await page.reload({ waitUntil: "load" });
    await page.waitForSelector("#lien-plan", { state: "visible" });
    await pause(300);
    verifier((await lirePlan()).ecran === 4.2, c, "le plan importé est relu à l'ouverture suivante");
    await ctx.close();
  });

  // Import d'un relevé (ui/import-releve.js) : Suivi (fichier OFX, libellé à rattacher, mois du relevé) puis Profil (CSV de néobanque,
  // réglage mémorisé, application puis annulation). Le fichier ne quitte pas le navigateur : aucune requête pendant l'import.
  bloc("import de relevé", async () => {
    const c = "import de relevé";
    const { ctx, page } = await nouvellePage(browser, "intermediaire", c);
    const requetes = [];
    await page.goto(`${BASE}/`, { waitUntil: "load" });
    await page.waitForSelector('a[id^="lien-"]', { state: "visible" });
    await page.click("#lien-suivi");
    await page.waitForSelector("#import-suivi-fichier", { state: "attached" });
    page.on("request", (rq) => requetes.push(rq.url()));
    const OFX = "OFXHEADER:100\nDATA:OFXSGML\n\n<OFX><BANKMSGSRSV1><STMTTRNRS><STMTRS><CURDEF>EUR<BANKACCTFROM><ACCTID>00098765432<ACCTTYPE>SAVINGS</BANKACCTFROM>" +
      "<LEDGERBAL><BALAMT>12000,00<DTASOF>20261031</LEDGERBAL></STMTRS></STMTTRNRS></BANKMSGSRSV1></OFX>";
    verifier(await page.evaluate(() => { const d = new DataTransfer(); d.items.add(new File(["x"], "r.csv")); const e = new DragEvent("drop", { bubbles: true, cancelable: true, dataTransfer: d }); document.querySelector("#contenu-suivi").dispatchEvent(e); return e.defaultPrevented; }), c, "import replié : un fichier lâché sur la page ne fait pas quitter l'appli");
    await page.click('[data-pli="suivi-import"] > summary');
    await page.setInputFiles("#import-suivi-fichier", { name: "releve.ofx", mimeType: "application/x-ofx", buffer: Buffer.from(OFX) });
    await page.waitForSelector("#import-suivi-panneau select[data-imp-libelle]");
    const texteOfx = await page.innerText("#import-suivi-panneau");
    verifier(/OFX/.test(texteOfx) && /Épargne ••5432/.test(texteOfx) && !/00098765432/.test(texteOfx), c, `OFX lu, numéro de compte tronqué (« ${texteOfx.slice(0, 160)} »)`);
    await controlerAxe(page, `${c} / réglage des colonnes`);
    await page.selectOption("#import-suivi-panneau select[data-imp-libelle]", "livretA");
    await page.click('#import-suivi-panneau [data-imp-action="appliquer"]');
    await pause(300);
    const suivi = await page.evaluate(() => ({ mois: document.querySelector("#suivi-mois")?.value, livretA: document.querySelector('[data-releve="livretA"]')?.value, message: document.querySelector("#import-suivi-panneau")?.innerText ?? "" }));
    verifier(suivi.mois === "2026-10" && Number(suivi.livretA) === 12000, c, `Suivi : relevé pré-rempli depuis l'OFX (${JSON.stringify(suivi)})`);

    await page.click("#lien-profil");
    await page.waitForSelector("#import-profil-fichier", { state: "attached" });
    const NEO = "Account,Balance,Currency,Date\nMain,-12.50,EUR,2026-10-30\nCoffre Vacances,1500.00,EUR,2026-10-31\nUSD Pocket,300.00,USD,2026-10-31";
    const avant = await page.evaluate(async () => (await import(new URL("ui/commun.js", document.baseURI).href)).etat.profil.placements?.livretBancaire ?? null);
    await page.setInputFiles("#import-profil-fichier", { name: "neobanque.csv", mimeType: "text/csv", buffer: Buffer.from(NEO) });
    await page.waitForSelector('#import-profil-panneau select[data-imp-libelle="coffre vacances"]');
    await page.selectOption('#import-profil-panneau select[data-imp-libelle="coffre vacances"]', "livretBancaire");
    verifier(/USD écartées/.test(await page.innerText("#import-profil-panneau")), c, "Profil : ligne en dollars écartée et signalée");
    await page.setInputFiles("#import-profil-fichier", { name: "neobanque-2.csv", mimeType: "text/csv", buffer: Buffer.from(NEO.replace("1500.00", "1600.00")) });
    await pause(300);
    verifier(/réglage mémorisé/.test(await page.innerText("#import-profil-panneau")), c, "Profil : réglage du format mémorisé au fichier suivant");
    await page.click('#import-profil-panneau [data-imp-action="appliquer"]');
    await pause(300);
    const lire = () => page.evaluate(async () => (await import(new URL("ui/commun.js", document.baseURI).href)).etat.profil.placements?.livretBancaire ?? null);
    const applique = await lire();
    verifier(applique === 1600 && Number(await page.inputValue("#pl-livretBancaire")) === 1600, c, `Profil : placements mis à jour (${applique})`);
    await page.click('#import-profil-panneau [data-imp-action="defaire"]');
    await pause(300);
    verifier((await lire()) === avant, c, `Profil : import annulé, montant d'avant rétabli (${await lire()} au lieu de ${avant})`);
    const stockage = await page.evaluate(() => ({ reglages: JSON.stringify(Object.values(JSON.parse(localStorage.getItem("import-formats") ?? "{}")).map((f) => f.c)), profil: localStorage.getItem("profil-v2") ?? "" }));
    verifier(!/Coffre/i.test(stockage.profil) && !/1600|1500/.test(stockage.reglages), c, `aucun libellé du fichier dans le profil, aucun montant dans le réglage mémorisé (${stockage.reglages.slice(0, 200)})`);
    verifier(!requetes.some((u) => /\/api\//.test(u)), c, `aucun appel à l'API pendant l'import (${requetes.filter((u) => /\/api\//.test(u)).join(", ")})`);
    await ctx.close();
  });

  // Stockage piégé : un profil mal formé ne doit jamais empêcher le démarrage (validerProfil, via entrerProfil de app.js)
  const PIEGES = {
    "brouillon profil-v2 (retraite: 42)": {
      "profil-v2": { age: 35, salaireNetMensuel: 3200, retraite: 42 },
      "profil-courant": { col: "exemple", id: "exemple" },
    },
    "profil local reçu par synchro": {
      "local-profils": { p1: { nom: "Piège", profil: { age: 40, salaireNetMensuel: 2500, retraite: 42, conjoint: "x", credits: "pas un tableau" }, majLe: "2026-11-01T00:00:00Z" } },
      "profil-courant": { col: "profils", id: "p1" },
    },
  };
  for (const [nom, stockage] of Object.entries(PIEGES)) bloc(`stockage piégé : ${nom}`, async () => {
    const c = `stockage piégé : ${nom}`;
    const { ctx, page } = await nouvellePage(browser, "intermediaire", c, null, stockage);
    await page.goto(`${BASE}/`, { waitUntil: "load" });
    await page.waitForSelector('a[id^="lien-"]', { state: "visible", timeout: 10000 }).catch(() => {});
    await pause(800);
    verifier(!(await page.isVisible("#ecran-secours")), c, "l'app démarre sans écran de secours");
    const bandeau = (await page.isVisible("#bandeau-corrections")) ? await page.innerText("#bandeau-corrections") : "";
    verifier(/\d+ champs? corrigés?/.test(bandeau), c, `bandeau des corrections visible (obtenu : « ${bandeau.slice(0, 120)} »)`);
    if (bandeau) await parcourir(page, "intermediaire", c, false);
    await ctx.close();
  });

  // Profils enregistrés illisibles : mis de côté, signalés, jamais écrasés
  bloc("profils illisibles", async () => {
    const c = "profils illisibles";
    const { ctx, page } = await nouvellePage(browser, "intermediaire", c, null, {
      "profil-courant": { col: "profils", id: "a1" }, "profil-v2": { age: 61 }, "profil-v2-de": "profils:a1",
    });
    const brut = '{"a1":{"nom":"Maman","profil":{"age":6';
    await page.addInitScript((b) => { if (!sessionStorage.getItem("e2e-brut")) { sessionStorage.setItem("e2e-brut", "1"); localStorage.setItem("local-profils", b); } }, brut);
    await page.goto(`${BASE}/#mon-profil`, { waitUntil: "load" });
    await page.waitForSelector("#act-nouveau", { state: "visible", timeout: 10000 }).catch(() => {});
    const copie = () => page.evaluate(() => Object.entries(localStorage).filter(([k]) => k.startsWith("illisible:")).map(([, v]) => v));
    verifier(await page.isVisible("#bandeau-illisible"), c, "un bandeau prévient que les profils sont illisibles");
    verifier((await copie())[0] === brut, c, "le texte brut est gardé");
    verifier((await page.inputValue("#p-age")) === "61", c, "le profil ouvert est récupéré depuis son brouillon");
    if (await page.isVisible("#act-nouveau")) {
      await page.click("#act-nouveau");
      await page.fill("#nom-profil", "Test");
      await page.click("#nom-ok");
      await pause(500);
    }
    const noms = await page.evaluate(() => Object.values(JSON.parse(localStorage.getItem("local-profils"))).map((d) => d.nom).sort());
    verifier(JSON.stringify(noms) === '["Profil récupéré","Test"]' && (await copie())[0] === brut, c, `créer un proche n'écrase rien (profils : ${noms})`);
    if (await page.isVisible("#btn-illisible-copie")) {
      const [dl] = await Promise.all([page.waitForEvent("download", { timeout: 5000 }).catch(() => null), page.click("#btn-illisible-copie")]);
      const contenu = dl ? readFileSync(await dl.path(), "utf8") : "";
      verifier(contenu.includes("Maman"), c, "la copie se télécharge");
      await page.click("#btn-illisible-masquer");
      await page.reload({ waitUntil: "load" });
      await pause(800);
      verifier(!(await page.isVisible("#bandeau-illisible")) && (await copie())[0] === brut, c, "bandeau masqué pour de bon, copie toujours là");
    }
    await ctx.close();
  });

  // Un même profil donne les mêmes montants à tous les niveaux (euros d'aujourd'hui)
  bloc("mêmes montants à tous les niveaux", async () => {
    const lus = {};
    for (const niveau of NIVEAUX) {
      const { ctx, page } = await nouvellePage(browser, niveau, `montants ${niveau}`);
      await page.goto(`${BASE}/#trajectoire`, { waitUntil: "load" });
      const lire = () => (document.querySelector("#contenu-trajectoire")?.innerText.match(/\(retraite\)\s: patrimoine net ([^€]*€)/) ?? [])[1];
      await attendre(page, lire);
      lus[niveau] = await page.evaluate(lire);
      await ctx.close();
    }
    verifier(!!lus.debutant && lus.debutant === lus.intermediaire && lus.debutant === lus.avance, "montants par niveau", `même patrimoine à la retraite (obtenu : ${JSON.stringify(lus)})`);
  });

  // Budget : trois montants saisis qui ne s'équilibrent pas → écart signalé, rien n'est modifié
  bloc("budget", async () => {
    const c = "budget";
    const { ctx, page } = await nouvellePage(browser, "intermediaire", c);
    await page.goto(`${BASE}/#mon-profil`, { waitUntil: "load" });
    await page.waitForSelector("#p-salaire", { state: "visible", timeout: 10000 });
    verifier(!(await page.isVisible("#note-budget")), c, "profil d'exemple équilibré : aucun écart affiché");
    await page.selectOption("#p-situation", "marie");
    await page.fill("#p-salaire", "3400");
    await page.fill("#c-salaire", "2600");
    await page.fill("#p-epargne", "900");
    verifier((await page.inputValue("#p-depenses")) === "5100", c, "dépenses du couple calculées");
    await page.fill("#p-depenses", "4300");
    verifier((await page.inputValue("#p-salaire")) === "3400" && (await page.inputValue("#p-epargne")) === "900", c, `ni le salaire ni l'épargne ne bougent (salaire : ${await page.inputValue("#p-salaire")})`);
    const note = (await page.isVisible("#note-budget")) ? await page.innerText("#note-budget") : "";
    verifier(/800/.test(note), c, `écart de 800 € signalé (obtenu : « ${note} »)`);
    if (note) {
      await controlerAxe(page, c);
      await page.reload({ waitUntil: "load" });
      await page.waitForSelector("#p-salaire", { state: "visible", timeout: 10000 });
      verifier(await page.isVisible("#note-budget"), c, "écart toujours signalé après rechargement");
      await page.click('#note-budget [data-ecart="epargneMensuelle"]');
      verifier((await page.inputValue("#p-epargne")) === "1700" && !(await page.isVisible("#note-budget")), c, "un clic ajoute l'écart à l'épargne");
    }
    await ctx.close();
  });

  // Le résultat du profil arrive deux secondes après une saisie : s'il change de hauteur, tout le formulaire glisse sous le doigt.
  // Chrome compense ce glissement, Safari non : on mesure donc la hauteur du bandeau, pas la position des champs.
  for (const [taille, viewport] of [["grand écran", undefined], ["375 px", { width: 375, height: 812 }]]) bloc(`hauteur du résultat ${taille}`, async () => {
    const c = `Bandeau du résultat (${taille})`;
    const { ctx, page } = await nouvellePage(browser, "intermediaire", c, viewport);
    await page.goto(`${BASE}/#mon-profil`, { waitUntil: "load" });
    await page.waitForSelector("#profil-resultat", { state: "visible", timeout: 10000 });
    const hauteurs = await page.evaluate(async () => {
      const B = document.querySelector("#profil-resultat"), H = {};
      const noter = (etat) => { H[etat] = Math.round(B.getBoundingClientRect().height); };
      const contenu = B.innerHTML;
      B.innerHTML = ""; noter("vide");
      B.innerHTML = "<p>Calcul du résultat…</p>"; noter("calcul");
      B.innerHTML = "<p>Indique ton épargne ou tes placements : le résultat s'affichera ici.</p>"; noter("rien à calculer");
      B.innerHTML = contenu;
      return H;
    });
    await page.locator("#profil-resultat b.num").waitFor({ timeout: 10000 }).catch(() => {});
    hauteurs["résultat"] = await page.$eval("#profil-resultat", (B) => Math.round(B.getBoundingClientRect().height));
    verifier(await page.locator("#profil-resultat b.num").count() === 1, c, "le résultat s'affiche");
    verifier(new Set(Object.values(hauteurs)).size === 1, c, `même hauteur dans tous les états (${JSON.stringify(hauteurs)})`);
    await ctx.close();
  });

  // PEA du conjoint : tout se saisit au niveau Intermédiaire, et le solde attendu est expliqué
  bloc("PEA du conjoint", async () => {
    const c = "PEA du conjoint";
    const { ctx, page } = await nouvellePage(browser, "intermediaire", c);
    await page.goto(`${BASE}/#mon-profil`, { waitUntil: "load" });
    await page.waitForSelector("#p-salaire", { state: "visible", timeout: 10000 });
    await page.selectOption("#p-situation", "marie");
    verifier(await page.isVisible("#c-pea"), c, "passer en couple ouvre la section du foyer, où se saisit le conjoint");
    await deplier(page, "#vue-profil");
    await page.check("#c-pea");
    for (const id of ["#c-pea-date", "#c-pea-etab", "#c-pea-vers"]) verifier(await page.isVisible(id) && await page.isEnabled(id), c, `${id} visible et modifiable`);
    if (await page.isVisible("#c-pea-vers")) {
      await page.fill("#c-pea-date", "2022-05");
      await page.selectOption("#c-pea-etab", "Banque traditionnelle");
      await page.fill("#c-pea-vers", "12000");
      await pause(300);
      const pea = await page.evaluate(() => JSON.parse(localStorage.getItem("profil-v2"))?.conjoint?.pea);
      verifier(pea?.ouvert && pea.dateOuverture === "2022-05" && pea.versements === 12000 && pea.etablissement === "Banque traditionnelle", c, `saisie enregistrée (${JSON.stringify(pea)})`);
    }
    verifier(/vos deux PEA/.test(await page.innerText("#note-pl-pea").catch(() => "")), c, "sous le solde du PEA : additionner les deux PEA");
    await page.selectOption("#p-situation", "seul");
    verifier(!(await page.isVisible("#note-pl-pea")), c, "seul : pas de consigne de couple");
    await ctx.close();
  });

  // Titre de la page et annonce du changement d'onglet ; Mon profil tient à 320 px, champs de mois compris
  bloc("titres et petits écrans", async () => {
    const c = "titres et petits écrans";
    const { ctx, page } = await nouvellePage(browser, "avance", c, { width: 320, height: 700 });
    await page.goto(`${BASE}/`, { waitUntil: "load" });
    await attendre(page, () => document.documentElement.dataset.demarre === "1");
    verifier(await page.title() === "Plan Patrimoine" && await page.textContent("#annonce-vue") === "", c, "accueil : nom de l'app, rien d'annoncé à l'ouverture");
    for (const [ancre, nom] of [["trajectoire", "Trajectoire"], ["mon-profil", "Mon profil"]]) {
      await page.evaluate((h) => { location.hash = h; }, ancre);
      await attendre(page, (n) => document.title === `${n} · Plan Patrimoine`, nom);
      verifier(await page.title() === `${nom} · Plan Patrimoine` && await page.textContent("#annonce-vue") === `Page ${nom}`, c, `${nom} : titre et annonce (${await page.title()})`);
    }
    await deplier(page, "#vue-profil");
    await page.selectOption("#p-situation", "marie");
    const large = await page.evaluate(() => ({ page: document.documentElement.scrollWidth - innerWidth,
      mois: [...document.querySelectorAll("#vue-profil input[type=month]")].filter((e) => e.offsetWidth).map((e) => { const p = e.closest(".panneau"), s = getComputedStyle(p); return Math.round(e.getBoundingClientRect().right - p.getBoundingClientRect().right + parseFloat(s.paddingRight)); }) }));
    verifier(large.page <= 0 && large.mois.length >= 3 && large.mois.every((x) => x <= 1), c, `Mon profil à 320 px : rien ne déborde (${JSON.stringify(large)})`);
    await ctx.close();
  });

  // Échéances : fichier d'agenda téléchargé
  bloc("agenda", async () => {
    const c = "agenda";
    const { ctx, page } = await nouvellePage(browser, "avance", c);
    await page.goto(`${BASE}/#suivi`, { waitUntil: "load" });
    await deplier(page, "#vue-suivi");
    const [fichier] = await Promise.all([page.waitForEvent("download"), page.click("#cal-ics")]);
    const texte = readFileSync(await fichier.path(), "utf8");
    verifier(fichier.suggestedFilename() === "echeances-plan-patrimoine.ics" && texte.startsWith("BEGIN:VCALENDAR") && texte.split("BEGIN:VEVENT").length > 3, c, "fichier .ics avec les échéances");
    await ctx.close();
  });

  // App laissée ouverte : une nouvelle version est cherchée au retour, une fois par heure au plus
  bloc("recherche de mise à jour", async () => {
    const c = "recherche de mise à jour";
    const { ctx, page } = await nouvellePage(browser, "avance", c);
    await ctx.addInitScript(() => {
      window.recherches = 0; window.decalage = 0;
      const vrai = Date.now; Date.now = () => vrai() + window.decalage;
      if (window.ServiceWorkerRegistration) ServiceWorkerRegistration.prototype.update = async () => { window.recherches++; };
    });
    await page.goto(`${BASE}/`, { waitUntil: "load" });
    if (await page.evaluate(() => "serviceWorker" in navigator)) {
      await page.evaluate(() => navigator.serviceWorker.ready.then(() => new Promise((r) => setTimeout(r, 300))));
      const revenir = () => page.evaluate(() => { document.dispatchEvent(new Event("visibilitychange")); return window.recherches; });
      verifier(await revenir() === 0, c, "rien juste après l'ouverture");
      await page.evaluate(() => { window.decalage = 2 * 3600 * 1000; });
      verifier(await revenir() === 1 && await revenir() === 1, c, "une seule recherche deux heures plus tard");
    }
    await ctx.close();
  });

  // Passage à la nouvelle année : tout s'affiche, et les barèmes sont signalés comme ceux de l'année d'avant
  bloc("nouvelle année", async () => {
    const c = "nouvelle année", { ctx, page } = await nouvellePage(browser, "avance", c);
    const an = Number((await (await fetch(`${BASE}/fiscal.js`)).text()).match(/fiscalite\/(\d{4})\.js/)[1]);
    await page.clock.setFixedTime(new Date(an + 1, 0, 2, 9, 0, 0));
    for (const h of ["accueil", "mon-profil", "reequilibrage", "trajectoire", "retraite", "transmission", "suivi", "fiches", "mon-plan"]) {
      await page.goto(`${BASE}/#${h}`, { waitUntil: "load" });
      const t = await page.innerText("main");
      verifier(t.length > 200 && !/NaN|undefined|Invalid Date/.test(t), c, `${h} : affiché, sans valeur illisible`);
    }
    verifier(new RegExp(`loi de finances ${an + 1}`).test(await page.innerText("#alerte-millesime").catch(() => "")), c, "barèmes de l'année d'avant signalés");
    await ctx.close();
  });

  // Ancienne adresse (GitHub Pages) : la nouvelle est proposée, avec l'export des données ; jamais ailleurs
  bloc("ancienne adresse", async () => {
    const c = "ancienne adresse", ANCIENNE = "https://exemple.github.io/Portfolio/";
    const { ctx, page } = await nouvellePage(browser, "debutant", c);
    await ctx.addInitScript(() => { delete Navigator.prototype.serviceWorker; }); // il se téléchargerait hors de la page, donc sur le vrai github.io
    // Fichiers lus sur le disque : une requête relayée vers le serveur local pouvait être coupée et bloquer le chargement
    const TYPES = { js: "text/javascript", mjs: "text/javascript", css: "text/css", json: "application/json", html: "text/html", svg: "image/svg+xml", png: "image/png", woff2: "font/woff2", webmanifest: "application/manifest+json" };
    await page.route(`${ANCIENNE}**`, (r) => {
      const chemin = decodeURIComponent(new URL(r.request().url()).pathname.slice("/Portfolio/".length)) || "index.html";
      let body = null; try { body = readFileSync(new URL(chemin, import.meta.url)); } catch { /* absent : 404 */ }
      return r.fulfill(body ? { status: 200, contentType: TYPES[chemin.split(".").pop()] ?? "text/plain", body } : { status: 404, body: "" });
    });
    await page.goto(`${BASE}/`, { waitUntil: "load" });
    await attendre(page, () => document.documentElement.dataset.demarre === "1");
    verifier(!(await page.isVisible("#bandeau-adresse")), c, "rien sur la bonne adresse");
    await page.goto(ANCIENNE, { waitUntil: "load" });
    await page.waitForSelector("#bandeau-adresse", { state: "visible", timeout: 15000 }).catch(() => {});
    verifier(await page.isVisible("#bandeau-adresse a[href='https://plan-patrimoine.pages.dev/']"), c, "lien vers la nouvelle adresse");
    const [fichier] = await Promise.all([page.waitForEvent("download"), page.click("#btn-adresse-export")]);
    verifier(/^plan-patrimoine-.*\.json$/.test(fichier.suggestedFilename()), c, "données téléchargées");
    await ctx.close();
  });

  // Or et bitcoin : une seule ligne facultative au niveau Débutant, sur l'accueil et dans le plan du mois ; même total partout
  bloc("or et bitcoin facultatifs", async () => {
    const c = "or et bitcoin facultatifs", totaux = [];
    for (const niveau of NIVEAUX) {
      const { ctx, page } = await nouvellePage(browser, niveau, c, { width: 375, height: 812 });
      await page.goto(`${BASE}/`, { waitUntil: "load" });
      await attendre(page, () => document.documentElement.dataset.demarre === "1");
      await page.evaluate(async () => { const { etat } = await import(new URL("ui/commun.js", document.baseURI).href), app = await import(new URL("app.js", document.baseURI).href);
        Object.assign(etat.profil, { age: 30, profilRisque: "dynamique", epargneMensuelle: 2000, salaireNetMensuel: 4000, depensesMensuelles: 2000, placements: { livretA: 20000, pea: 70000, orPhysique: 100, plateformeCrypto: 1000 } }); app.rendreResultats(); });
      await pause(500);
      const lire = (s) => page.$$eval(s, (L) => L.map((e) => e.innerText.replace(/[\u202f\u00a0]/g, " ").replace(/\s+/g, " ")));
      const accueil = (await lire("#ac-mois .ac-liste li")).filter((t) => /or physique|crypto|cold|facultatif/i.test(t));
      if (niveau === "debutant") {
        verifier(accueil.length === 1 && /^Or et bitcoin \(facultatif\) Ces placements peuvent beaucoup baisser\. Tu peux les laisser de côté\. Fiche or ?Fiche bitcoin \+\d/.test(accueil[0]), c, `accueil : une ligne facultative (${accueil.join(" | ")})`);
        verifier((await page.$$eval("#ac-mois .ac-liens a", (L) => L.map((a) => a.getAttribute("href")))).join() === "#fiche-or,#fiche-bitcoin", c, "la ligne mène aux deux fiches");
        verifier(await page.$$eval("#ac-mois .ac-liens a", (L) => L.every((a) => a.getBoundingClientRect().height >= 44)), c, "liens de 44 px au moins");
        await controlerAxe(page, `${c} / accueil`);
      } else verifier(!accueil.some((t) => /facultatif/.test(t)), c, `${niveau} : accueil inchangé`);
      await page.evaluate(() => { location.hash = "reequilibrage"; }); await pause(700);
      const mois = (await lire("#res-mois .mvts > li")).filter((t) => /or physique|crypto|cold|facultatif/i.test(t));
      verifier(niveau === "debutant" ? mois.length === 1 && /facultatif/.test(mois[0]) : mois.length >= 2 && !mois.some((t) => /facultatif/.test(t)), c, `${niveau} : plan du mois (${mois.join(" | ")})`);
      totaux.push(await page.$$eval("#res-mois .mvt-montant.ecart-plus", (L) => L.reduce((s, e) => s + Number(e.textContent.replace(/[^\d]/g, "")), 0)));
      if (niveau === "debutant") {
        await page.click("#res-mois details.mvt:has(.mvt-nom:text('facultatif')) > summary"); await pause(200);
        const d = (await lire("#res-mois details.mvt[open] .mvt-detail")).join(" ");
        verifier(/Or physique.*: \d+ €/.test(d) && /(crypto|cold).*: \d+ €/i.test(d), c, `le détail garde les deux montants (${d.slice(0, 200)})`);
        await controlerAxe(page, `${c} / plan du mois`);
        await page.screenshot({ path: process.env.CAPTURE || "/dev/null", fullPage: true }).catch(() => {});
        await page.keyboard.press("Alt+H"); await pause(300);
        verifier(!/\d[\d\s]*€/.test(await page.innerText("#res-mois")), c, "discrétion : montants masqués");
      }
      await ctx.close();
    }
    verifier(Math.max(...totaux) - Math.min(...totaux) <= 3, c, `même total versé aux trois niveaux, à l'arrondi près (${totaux.join(", ")})`);
  });

  // Accueil et plan du mois : le résultat d'abord, la répartition en image, des pistes courtes sans rien perdre
  for (const niveau of ["debutant", "avance"]) bloc(`plan du mois ${niveau}`, async () => {
    const c = `résultat d'abord (${niveau}, 375 px)`;
    const { ctx, page } = await nouvellePage(browser, niveau, c, { width: 375, height: 812 });
    await page.goto(`${BASE}/`, { waitUntil: "load" });
    await attendre(page, () => document.documentElement.dataset.demarre === "1"); await pause(500);
    const barres = await page.$$eval("#ac-repartition [role=img]", (L) => L.map((e) => `${e.getAttribute("aria-label")} | ${e.querySelectorAll("i").length}`));
    verifier(barres.length === 2 && /^Aujourd'hui : .*%.* \| [123]$/.test(barres[0]) && /^Visé par le plan : .*%.* \| [123]$/.test(barres[1]), c, `accueil : répartition d'aujourd'hui et visée en image (${barres.join(" ; ")})`);
    await page.evaluate(() => { location.hash = "reequilibrage"; }); await pause(700);
    const m = await page.evaluate(() => {
      const V = document.querySelector("#vue-reequilibrage"), haut = (s) => { const e = V.querySelector(s); return e ? Math.round(e.getBoundingClientRect().top + scrollY) : 9999; };
      return { total: haut("#res-mois .ac-total b"), mois: haut("#res-mois"), pistes: haut("#res-pistes"), h: Math.round(V.getBoundingClientRect().height),
        longues: [...V.querySelectorAll("#res-pistes .piste")].filter((e) => !e.querySelector("ul") && e.textContent.length > 260).map((e) => e.textContent.slice(0, 40)),
        rtm: [...V.querySelectorAll("#res-mois details.mvt > summary")].map((e) => e.innerText.replace(/\s+/g, " ")) };
    });
    verifier(m.total <= 420, c, `plan du mois : le montant du mois est visible sans défiler (${m.total} px)`);
    verifier(m.mois < m.pistes, c, "plan du mois : le mois avant les pistes");
    const compteurs = await page.$$eval("#res-pistes .piste li", (L) => L.map((e) => getComputedStyle(e).counterIncrement));
    verifier(compteurs.length >= 3 && compteurs.every((x) => x === "none"), c, `les sous-listes ne comptent pas dans la numérotation des pistes (${[...new Set(compteurs)].join(", ")})`);
    verifier(m.longues.length === 0, c, `pistes courtes (${m.longues.join(" ; ")})`);
    verifier(m.rtm.length >= 5 && m.rtm.some((t) => /seulement si le bitcoin/.test(t)), c, `la condition d'achat du bitcoin reste visible (${m.rtm.join(" | ").slice(0, 300)})`);
    verifier(m.h <= (niveau === "debutant" ? 3350 : 3550), c, `plan du mois : ${m.h} px de haut`);
    const cache = page.locator("#res-pistes details.piste-plus").first();
    if (await cache.count()) {
      await cache.locator("summary").focus(); await page.keyboard.press("Enter"); await pause(150);
      verifier(/RH/.test(await cache.innerText()), c, "la suite de la piste s'ouvre au clavier");
      await page.keyboard.press("Enter"); await page.evaluate(() => dispatchEvent(new Event("beforeprint")));
      verifier(await cache.evaluate((d) => d.open), c, "à l'impression, la suite des pistes est dépliée");
      await page.evaluate(() => dispatchEvent(new Event("afterprint")));
    } else verifier(false, c, "suite des pistes repliée");
    verifier(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), c, "pas de défilement horizontal");
    await controlerAxe(page, c);
    await ctx.close();
  });

  // Finitions : graphiques au doigt et au clavier, Retraite à un geste, confirmations, transitions, mode sombre, alignements
  for (const [niveau, largeur] of [["debutant", 375], ["avance", 375], ["avance", 1280]]) bloc(`finitions ${niveau} ${largeur} px`, async () => {
    const c = `finitions (${niveau}, ${largeur} px)`;
    const { ctx, page } = await nouvellePage(browser, niveau, c, { width: largeur, height: 812 });
    const cdp = WEBKIT ? null : await ctx.newCDPSession(page), mobile = largeur < 700;
    if (mobile && cdp) await cdp.send("Emulation.setTouchEmulationEnabled", { enabled: true, maxTouchPoints: 1 });
    // WebKit n'a pas de geste tactile réel ici : mêmes événements, envoyés à l'élément sous le doigt
    const doigt = (type, x, y) => !cdp ? page.evaluate(([t, X, Y]) => {
      const d = (window.doigtTest ??= {}); if (X != null) { d.x = X; d.y = Y; }
      if (t === "touchStart") d.el = document.elementFromPoint(d.x, d.y);
      const o = { bubbles: true, cancelable: true, composed: true, clientX: d.x, clientY: d.y, pointerType: "touch", pointerId: 7, isPrimary: true };
      for (const n of { touchStart: ["pointerover", "pointerdown"], touchMove: ["pointermove"], touchEnd: ["pointerup", "pointerout"] }[t]) d.el?.dispatchEvent(new PointerEvent(n, o));
      if (t === "touchEnd") d.el?.dispatchEvent(new MouseEvent("click", o));
    }, [type, x ?? null, y ?? null]) : cdp.send("Input.dispatchTouchEvent", { type, touchPoints: type === "touchEnd" ? [] : [{ x, y }] });
    await page.goto(`${BASE}/`, { waitUntil: "load" });
    await attendre(page, () => document.documentElement.dataset.demarre === "1"); await pause(500);
    if (mobile) {
      for (const l of [320, 375]) {
        await page.setViewportSize({ width: l, height: 812 }); await redessine(page); await pause(150);
        const B = await page.$$eval(".barre-bas a, .barre-bas button", (L) => L.map((e) => ({ t: e.textContent.trim(), l: e.offsetWidth, h: e.offsetHeight, ok: e.scrollWidth <= e.clientWidth && e.getBoundingClientRect().right <= innerWidth && e.querySelector("span").getClientRects().length === 1 })));
        verifier(B.some((x) => x.t === "Retraite") && B.every((x) => x.ok && x.l >= 44 && x.h >= 44), c, `barre du bas à ${l} px, avec Retraite (${B.map((x) => `${x.t} ${x.l}${x.ok ? "" : " COUPÉ"}`).join(", ")})`);
      }
      await page.click('.barre-bas a[data-vue="retraite"]', { timeout: 8000 }).catch(() => {});
      await page.locator('.barre-bas a[data-vue="retraite"][aria-current]').waitFor({ timeout: 8000 }).catch(() => {}); // les calculs du démarrage peuvent encore occuper la page
      verifier(await page.isVisible("#vue-retraite") && await page.evaluate(() => document.querySelector('.barre-bas a[aria-current]')?.dataset.vue === "retraite" && !document.querySelector("#btn-menu").classList.contains("ici")), c, "un geste ouvre Retraite, et la barre l'indique");
    }
    // Graphique : au doigt, la valeur suit ; au-dessus du doigt, jamais hors de l'écran
    await page.evaluate(() => { location.hash = "trajectoire"; });
    const sel = 'svg.graphe:has([data-curseur="curseur-traj"])';
    await page.locator(sel).first().waitFor({ timeout: 15000 }).catch(() => {}); await pause(1200);
    const cadrer = async () => {
      await page.evaluate((s) => { document.documentElement.style.scrollBehavior = "auto"; document.querySelector(s).scrollIntoView({ block: "center" }); }, sel); await redessine(page);
      return page.evaluate((s) => { const r = document.querySelector(s).getBoundingClientRect(); return { x: r.left, y: r.top, l: r.width, h: r.height }; }, sel);
    };
    const bulle = () => page.evaluate(() => { const b = document.querySelector("#bulle"), r = b.getBoundingClientRect(), l = document.querySelector("#curseur-traj"); return { v: !b.hidden, t: b.textContent, age: Number(/(\d+) ans/.exec(b.textContent)?.[1]), haut: r.top, bas: r.bottom, dedans: r.left >= 0 && r.right <= innerWidth && r.top >= 0 && r.bottom <= innerHeight, trait: l?.getAttribute("visibility") === "visible" }; });
    if (mobile) {
      const g = await cadrer(), y = g.y + g.h * 0.6; await pause(200);
      await doigt("touchStart", g.x + g.l * 0.35, y); await pause(80); const a = await bulle();
      for (let k = 1; k <= 8; k++) await doigt("touchMove", g.x + g.l * (0.35 + 0.05 * k), y);
      await pause(80); const b = await bulle();
      verifier(a.v && a.dedans && a.bas <= y - 12, c, `toucher : la valeur s'affiche au-dessus du doigt (${JSON.stringify(a)}, doigt à ${Math.round(y)})`);
      verifier(b.v && b.age >= a.age + 15 && b.trait && b.dedans && b.bas <= y - 12, c, `glisser : la valeur suit le doigt (${a.age} puis ${b.age} ans, ${JSON.stringify(b)})`);
      for (let k = 1; k <= 4; k++) await doigt("touchMove", g.x + g.l * 0.75 + k * 40, y);
      await pause(80); const fin = await bulle();
      verifier(fin.v && fin.age > b.age && fin.dedans, c, `doigt au bord : dernier âge, bulle entière (${JSON.stringify(fin)})`);
      await doigt("touchEnd"); await pause(200);
      verifier((await bulle()).v, c, "doigt levé : la valeur reste lisible");
      const h2 = await page.evaluate(() => { const r = [...document.querySelectorAll("#vue-trajectoire h2")].find((e) => e.checkVisibility() && e.getBoundingClientRect().top > 60 && e.getBoundingClientRect().bottom < 700)?.getBoundingClientRect(); return r ? { x: r.left + 5, y: r.top + 5 } : { x: 5, y: 120 }; });
      await doigt("touchStart", h2.x, h2.y); await doigt("touchEnd"); await pause(150);
      const apres = await bulle(); verifier(!apres.v && !apres.trait, c, "toucher ailleurs efface la valeur");
      if (cdp) {
        // Deux gestes possibles : celui du navigateur, puis des événements tactiles bruts si le premier ne bouge rien (Chromium sans écran de la CI).
        // Les deux passent par touch-action : si le graphique bloquait le défilement, aucun ne ferait bouger la page.
        const glisserHaut = async (x, y) => {
          const s0 = await page.evaluate(() => scrollY), ecart = async () => { await pause(300); return Math.round(await page.evaluate(() => scrollY) - s0); };
          if (!process.env.E2E_GESTE_BRUT) await cdp.send("Input.synthesizeScrollGesture", { x, y, yDistance: -200, speed: 1200, gestureSourceType: "touch" });
          const d = await ecart(); if (d > 100) return d;
          await doigt("touchStart", x, y); for (let k = 1; k <= 12; k++) { await doigt("touchMove", x, y - 20 * k); await pause(16); } await doigt("touchEnd");
          return ecart();
        };
        const g2 = await cadrer(); await pause(200);
        const px = await glisserHaut(g2.x + g2.l / 2, g2.y + g2.h / 2), sansBulle = !(await bulle()).v;
        const temoin = px > 100 ? "" : `, ${await (async () => { await page.evaluate(() => scrollTo(0, 0)); await redessine(page); return glisserHaut(20, 420); })()} px hors du graphique`;
        verifier(px > 100 && sansBulle, c, `glisser vers le haut sur le graphique fait défiler la page (${px} px${temoin})`);
      }
      // Page tout en haut quand le graphique y est visible : aucun défilement n'aide à effacer la bulle
      let g3 = await cadrer(); if (niveau === "debutant") await page.evaluate(() => scrollTo(0, 0)), await redessine(page), g3 = await page.evaluate((s) => { const r = document.querySelector(s).getBoundingClientRect(); return { x: r.left, y: r.top - r.height / 2 + 60, l: r.width, h: r.height }; }, sel);
      await pause(200); await doigt("touchStart", g3.x + g3.l / 2, g3.y + g3.h / 2); await doigt("touchEnd"); await pause(100);
      verifier((await bulle()).v, c, "toucher le graphique, haut de page : la valeur s'affiche");
      await page.evaluate(() => { location.hash = "retraite"; }); await pause(500);
      verifier(!(await bulle()).v, c, "changer de page efface la valeur");
      await page.evaluate(() => { location.hash = "trajectoire"; }); await page.locator(sel).first().waitFor({ timeout: 15000 }).catch(() => {}); await pause(800);
    } else {
      const g = await cadrer(); await page.mouse.move(g.x + g.l * 0.5, g.y + g.h * 0.5); await page.mouse.move(g.x + g.l * 0.52, g.y + g.h * 0.5);
      let vue = await bulle(); for (let i = 0; i < 20 && !(vue.v && vue.trait); i++) { await pause(100); await page.mouse.move(g.x + g.l * (0.5 + (i % 5) / 100), g.y + g.h * 0.5); vue = await bulle(); } // machine lente ou graphique redessiné sous la souris : 2 s au plus
      verifier(vue.v && vue.trait, c, "souris : la valeur s'affiche au passage");
      await page.mouse.move(5, 5);
    }
    // Au clavier : flèches d'un âge à l'autre, Échap pour effacer
    await cadrer(); await page.keyboard.press("Tab"); await page.evaluate((s) => document.querySelector(s).focus(), sel); await page.keyboard.press("Home"); const k0 = await bulle();
    await page.keyboard.press("ArrowRight"); const k1 = await bulle(); await page.keyboard.press("End"); const k2 = await bulle(); await page.keyboard.press("Escape");
    verifier(k0.v && k1.age === k0.age + 1 && k2.age > 80 && k2.dedans && k2.trait && !(await bulle()).v, c, `clavier : ${k0.age}, ${k1.age}, ${k2.age} ans, puis Échap`);
    // Alignements
    if (niveau === "avance") {
      const hautes = await page.$$eval("#tr-tranches tbody tr", (L) => L.map((e) => [e.offsetHeight, e.cells[0].getClientRects()[0].width, (() => { const r = document.createRange(); r.selectNodeContents(e.cells[0]); return r.getClientRects().length; })()]));
      verifier(hautes.length > 3 && hautes.every(([h, , n]) => h <= 100 && n === 1), c, `« Tous les 5 ans » : lignes régulières (${hautes.map((x) => `${x[0]}/${x[2]}`).join()})`);
      await page.evaluate(() => { location.hash = "retraite"; });
      await page.locator("#ret-reponse").waitFor({ timeout: 15000 }).catch(() => {}); await pause(800);
      const longs = await page.$$eval("#vue-retraite .tuile b", (L) => L.filter((e) => e.checkVisibility() && e.textContent.length > 26).map((e) => e.textContent));
      verifier(!longs.length, c, `tuiles : un chiffre court en grand (${longs.join(" ; ")})`);
    }
    await page.evaluate(() => { location.hash = "mon-profil"; }); await pause(700);
    const seuls = await page.$$eval("#vue-profil label .aide-lien", (L) => L.filter((e) => e.checkVisibility()).flatMap((e) => { const r = document.createRange(); r.setStart(e.parentNode, 0); r.setEndBefore(e); const t = [...r.getClientRects()].filter((x) => x.width > 1).at(-1), q = e.getBoundingClientRect(); return t && q.top >= t.bottom - 2 ? [e.parentNode.textContent] : []; }));
    verifier(!seuls.length, c, `« ? » jamais seul à la ligne (${seuls.join(" ; ")})`);
    // Confirmations : visibles au-dessus de la barre, dites aux lecteurs d'écran, puis effacées
    const conf = () => page.evaluate(() => { const e = document.querySelector("#confirmation"), r = e?.getBoundingClientRect(), b = document.querySelector(".barre-bas"); return { t: e?.textContent ?? "", role: e?.getAttribute("role"), visible: !!e && getComputedStyle(e).opacity > 0.9 && r.top >= 0 && r.left >= 8 && r.right <= innerWidth - 8 && r.bottom <= (b.checkVisibility() ? b.getBoundingClientRect().top : innerHeight) }; });
    if (niveau === "avance") {
      await page.evaluate(() => { location.hash = "suivi"; }); await page.locator("#btn-releve").waitFor({ timeout: 8000 }).catch(() => {});
      await page.click("#btn-releve"); await pause(400);
      const r = await conf(); verifier(/^Relevé .*noté/.test(r.t) && r.role === "status" && r.visible, c, `relevé noté : confirmation visible (${JSON.stringify(r)})`);
      verifier(await attendre(page, () => document.querySelector("#confirmation")?.textContent === "", null, { timeout: 8000 }), c, "la confirmation s'efface seule");
      await page.evaluate(() => { location.hash = "mon-profil"; }); await pause(500);
      const [dl] = await Promise.all([page.waitForEvent("download", { timeout: 5000 }).catch(() => null), page.evaluate(() => document.querySelector("#btn-export-json").click())]); await pause(300);
      const x = await conf(); verifier(dl && /téléchargée/.test(x.t) && x.visible, c, `sauvegarde téléchargée : confirmation visible (${JSON.stringify(x)})`);
    }
    // Transitions douces, et aucune si l'appareil demande moins de mouvement
    const anim = () => page.evaluate(() => getComputedStyle([...document.querySelectorAll("main > section")].find((e) => e.checkVisibility())).animationName);
    const avec = await anim(); await page.emulateMedia({ reducedMotion: "reduce" }); const sans = await anim();
    verifier(avec !== "none" && sans === "none", c, `changement de page en douceur (${avec}), sans mouvement si demandé (${sans})`);
    // Mode sombre : couleur de la barre du téléphone et contrastes de toutes les pages
    const teinte = () => page.evaluate(() => [...document.querySelectorAll('meta[name="theme-color"]')].filter((m) => !m.media || matchMedia(m.media).matches).map((m) => m.content).join());
    const claire = await teinte(); await page.evaluate(() => document.querySelector("#btn-theme").click()); await pause(300);
    verifier(claire === "#1d5c48" && (await teinte()) === "#0f1312", c, `bouton « Mode sombre » : barre du téléphone assortie (${claire} puis ${await teinte()})`);
    for (const h of ["accueil", "mon-profil", "reequilibrage", "trajectoire", "retraite", "epargne-ideale", "fiches", ...(niveau === "avance" ? ["transmission", "suivi", "mon-plan"] : [])]) {
      await page.evaluate((x) => { location.hash = x; }, h); await pause(700); await attendre(page, () => !document.querySelector('[aria-busy="true"]'), null, { timeout: 15000 }); await controlerAxe(page, `${c}, sombre, ${h}`);
    }
    await ctx.close();
  });

  // Ponctuation : aucun « » », « : » ou « % » seul en début de ligne, sur toutes les pages, sections dépliées
  for (const niveau of ["debutant", "avance"]) bloc(`ponctuation ${niveau}`, async () => {
    const c = `ponctuation (${niveau}, 375 px)`;
    const { ctx, page } = await nouvellePage(browser, niveau, c, { width: 375, height: 812 });
    await page.goto(`${BASE}/`, { waitUntil: "load" });
    await attendre(page, () => document.documentElement.dataset.demarre === "1"); await pause(500);
    for (const h of ["accueil", "mon-profil", "reequilibrage", "trajectoire", "retraite", "epargne-ideale", "fiches", ...(niveau === "avance" ? ["transmission", "suivi", "mon-plan"] : [])]) {
      await page.evaluate((x) => { location.hash = x; }, h); await pause(700); await attendre(page, () => !document.querySelector('[aria-busy="true"]'), null, { timeout: 15000 });
      await page.evaluate(() => document.querySelectorAll("details").forEach((d) => { d.open = true; })); await pause(300);
      const r = await page.evaluate(() => {
        const coupes = [], w = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT), zone = document.createRange(); let vus = 0;
        const haut = (n, i) => { zone.setStart(n, i); zone.setEnd(n, i + 1); return zone.getClientRects()[0]?.top; };
        while (w.nextNode()) {
          const n = w.currentNode, t = n.nodeValue;
          if (!n.parentElement.checkVisibility() || n.parentElement.closest("script, style, option, textarea")) continue;
          for (const m of t.matchAll(/«\s(?=\S)|\S\s(?=[»:;!?%€])/g)) {
            vus++;
            const a = haut(n, m.index), b = haut(n, m.index + 2);
            if (b > a + 6) coupes.push(t.slice(Math.max(0, m.index - 20), m.index + 14).replace(/\s+/g, " "));
          }
        }
        return { vus, coupes };
      });
      verifier(r.vus > 5 && !r.coupes.length, c, `${h} : signes seuls en début de ligne sur ${r.vus} (${r.coupes.length} : ${r.coupes.slice(0, 4).join(" | ")})`);
      const coupees = await page.$$eval("select", (L) => L.filter((e) => e.getClientRects().length).filter((e) => {
        const crayon = document.createElement("canvas").getContext("2d"), g = getComputedStyle(e); crayon.font = `${g.fontWeight} ${g.fontSize} ${g.fontFamily}`;
        return crayon.measureText(e.selectedOptions[0]?.text ?? "").width > e.clientWidth - 28;
      }).map((e) => e.id || e.className));
      verifier(!coupees.length, c, `${h} : listes dont le choix affiché est coupé (${coupees.join(", ")})`);
      const large = await page.evaluate(() => document.documentElement.scrollWidth - innerWidth);
      verifier(large <= 0, c, `${h} : la page ne dépasse pas de l'écran (${large} px)`);
    }
    // Montants masqués puis affichés : les textes reviennent à l'identique
    await page.evaluate(() => { location.hash = "accueil"; }); await pause(900);
    const lire = () => page.evaluate(() => document.querySelector("#contenu").innerText), avant = await lire();
    await page.evaluate(() => document.querySelector("#btn-discret").click()); await pause(500); const cache = await lire();
    await page.evaluate(() => document.querySelector("#btn-discret").click()); await pause(900); const apres = await lire();
    verifier(cache !== avant && !/\d[\d\s\u202f]*\s€/.test(cache) && apres === avant, c, "mode discrétion : montants masqués, puis textes rendus à l'identique");
    await ctx.close();
  });

  // Navigateur sans checkVisibility (Safari 16.4 à 17.3) : menu, changement de niveau et retour du focus marchent sans erreur
  for (const ancien of [true, false]) bloc(`sans checkVisibility ${ancien}`, async () => {
    const c = `Safari ${ancien ? "16.4 à 17.3" : "récent"} (avancé, 375 px)`;
    const { ctx, page } = await nouvellePage(browser, "avance", c, { width: 375, height: 812 });
    if (ancien) await ctx.addInitScript(() => { delete Element.prototype.checkVisibility; });
    await page.goto(`${BASE}/`, { waitUntil: "load" });
    await attendre(page, () => document.documentElement.dataset.demarre === "1"); await pause(500);
    await page.click("#btn-menu"); await pause(300);
    verifier(await page.evaluate((a) => (typeof Element.prototype.checkVisibility === "undefined") === a && !!document.activeElement.closest("#menu-entete"), ancien), c, "le menu s'ouvre sur son premier lien");
    await page.keyboard.press("Escape"); await pause(200);
    // Bloc redessiné pendant qu'on y est : le focus revient au même champ
    await page.evaluate(() => { location.hash = "mon-profil"; }); await pause(800);
    await ouvrirSection(page, "p-budget");
    const suivi = await page.evaluate(async () => {
      const e = document.querySelector("#p-salaire"), b = e.closest(".saisie"); e.focus();
      b.replaceWith(b.cloneNode(true)); await new Promise((r) => setTimeout(r, 100));
      return document.activeElement.id;
    });
    verifier(suivi === "p-salaire", c, `le focus revient au champ redessiné (obtenu : « ${suivi} »)`);
    // Section repliée : ses champs ne comptent pas comme affichés (Safari 18 répond l'inverse, et leur donnerait le focus)
    const plie = await page.evaluate(async () => {
      const { estAffiche } = await import("./ui/commun.js"), d = document.createElement("details");
      d.innerHTML = "<summary>Titre</summary><button>Dedans</button>"; document.querySelector("#contenu").append(d);
      const b = d.querySelector("button"), ferme = estAffiche(b), titre = estAffiche(d.firstChild); d.open = true;
      const ouvert = estAffiche(b), dehors = document.createElement("details");
      dehors.innerHTML = "<summary>Dehors</summary>"; d.replaceWith(dehors); dehors.append(d); // section ouverte dans une section repliée
      const r = [ferme, titre, ouvert, estAffiche(b)].join(); dehors.remove(); return r;
    });
    verifier(plie === "false,true,true,false", c, `champ d'une section repliée : caché, puis affiché une fois ouverte, sauf dans une autre repliée (${plie})`);
    // Taille du texte des champs : sous 16 px, un iPhone agrandit la page dès qu'on touche le champ
    for (const h of ["mon-profil", "reequilibrage", "trajectoire", "retraite", "transmission", "suivi", "mon-plan"]) {
      await page.evaluate((x) => { location.hash = x; }, h); await pause(700); await attendre(page, () => !document.querySelector('[aria-busy="true"]'), null, { timeout: 15000 });
      await page.evaluate(() => document.querySelectorAll("details").forEach((d) => { d.open = true; })); await pause(200);
      const [vus, petits] = await page.$$eval("input:not([type=checkbox], [type=radio], [type=range], [type=file], [type=hidden]), select, textarea", (L) => {
        const affiches = L.filter((e) => e.getClientRects().length);
        return [affiches.length, affiches.filter((e) => parseFloat(getComputedStyle(e).fontSize) < 16).map((e) => `${e.id || e.getAttribute("aria-label")} ${getComputedStyle(e).fontSize}`)];
      });
      verifier(vus > 0 && !petits.length, c, `${h} : ${vus} champs d'au moins 16 px sur téléphone (${petits.length} trop petits : ${petits.slice(0, 4).join(", ")})`);
    }
    await ctx.close();
  });

  // Mois tapés à la main : Safari sur Mac n'a pas de sélecteur de mois, le champ y est un texte libre (simulé ici par type="text")
  bloc("mois tapés", async () => {
    const c = "mois tapés (Safari sur Mac)", ici = new Date(), mm = String(ici.getMonth() + 1).padStart(2, "0"), an = ici.getFullYear();
    const profil = { age: 42, statutPro: "stable", salaireNetMensuel: 3000, epargneMensuelle: 500, depensesMensuelles: 2500, placements: { livretA: 10000, pea: 20000 }, pea: { ouvert: true, versements: 10000 }, credits: [{ id: "k", type: "conso", capitalRestant: 5000, taux: 4, finCredit: null }] };
    const { ctx, page } = await nouvellePage(browser, "avance", c, null, {
      "local-profils": { e2e: { nom: "Mois", profil, majLe: "2026-11-01T00:00:00Z" } }, "profil-courant": { col: "profils", id: "e2e" }, "profil-v2": profil, "profil-v2-de": "profils:e2e" });
    await page.goto(`${BASE}/#mon-profil`, { waitUntil: "load" });
    await attendre(page, () => document.documentElement.dataset.demarre === "1"); await pause(500);
    const taper = async (sel, texte) => {
      await page.evaluate((s) => { const e = document.querySelector(s); for (let d = e.closest("details"); d; d = d.parentElement.closest("details")) d.open = true; e.type = "text"; }, sel);
      await page.locator(sel).selectText(); await page.locator(sel).pressSequentially(texte); // tapé par-dessus la date
      await page.press(sel, "Tab"); await pause(250);
      return page.evaluate((s) => { const e = document.querySelector(s); return { valeur: e.value, erreur: e.getAttribute("aria-invalid") === "true", message: document.getElementById(e.dataset.erreurId ?? "")?.textContent ?? "" }; }, sel);
    };
    const lu = () => page.evaluate(async () => { const { etat } = await import("./ui/commun.js"); return { pea: etat.profil.pea.dateOuverture ?? null, credit: etat.profil.credits[0].finCredit }; });
    const bon = await taper("#p-pea-date", "03/2012");
    verifier(bon.valeur === "2012-03" && !bon.erreur && (await lu()).pea === "2012-03", c, `« 03/2012 » compris comme mars 2012 (${JSON.stringify([bon, await lu()])})`);
    const mauvais = await taper("#p-pea-date", "en mars");
    verifier(mauvais.erreur && /03\/2012/.test(mauvais.message) && (await lu()).pea === "2012-03", c, `mois illisible : message sous le champ, date d'avant gardée (${JSON.stringify([mauvais, await lu()])})`);
    const credit = await taper('[data-cr="finCredit"]', "05/2031");
    verifier(!credit.erreur && (await lu()).credit === "2031-05", c, `fin de crédit « 05/2031 » enregistrée (${JSON.stringify([credit, await lu()])})`);
    await pause(2000); // profil enregistré : plus aucun nouveau rendu en attente
    await page.evaluate(() => { location.hash = "suivi"; }); await pause(700);
    const releves = () => page.evaluate(() => (JSON.parse(localStorage.getItem("local-profils")).e2e.suivi?.releves ?? []).map((r) => r.date).join());
    await taper("#suivi-mois", "le mois dernier"); await page.click("#btn-releve"); await pause(500);
    verifier((await releves()) === "" && /03\/2012/.test(await page.innerText("#contenu-suivi")), c, `mois du relevé illisible : rien n'est noté, et c'est dit (${await releves()})`);
    await taper("#suivi-mois", `${mm}/${an}`); await page.click("#btn-releve"); await pause(700);
    const texte = await page.innerText("#contenu-suivi");
    verifier((await releves()) === `${an}-${mm}` && !/Invalid|NaN/.test(texte), c, `relevé du ${mm}/${an} noté au bon mois (${await releves()})`);
    await ctx.close();
  });

  // Saisie agréable : montants lisibles hors saisie, curseurs, résultat visible pendant qu'on remplit le profil
  for (const [niveau, largeur] of [["debutant", 375], ["avance", 375], ["avance", 1280]]) bloc(`saisie agréable ${niveau} ${largeur} px`, async () => {
    const c = `saisie agréable (${niveau}, ${largeur} px)`;
    const { ctx, page } = await nouvellePage(browser, niveau, c, { width: largeur, height: 812 });
    await page.goto(`${BASE}/#mon-profil`, { waitUntil: "load" });
    await attendre(page, () => document.documentElement.dataset.demarre === "1"); await pause(600);
    await ouvrirSection(page, "p-budget");
    const lu = (sel) => page.evaluate((s) => { const e = document.querySelector(s), b = getComputedStyle(e.closest(".saisie"), "::before"); return b.display === "none" ? "" : b.content.split(" / ")[0].replace(/["\s\u202f\u00a0]/g, (x) => (x === '"' ? "" : " ")).replace("none", ""); }, sel);
    // Montant affiché avec espaces et montant du champ : toujours le même nombre, sur toutes les pages
    const ecarts = () => page.evaluate(() => [...document.querySelectorAll('.saisie > input[type="number"]')].filter((e) => e.checkVisibility() && e !== document.activeElement && e.closest(".saisie").querySelector(":scope > span")?.textContent.includes("€")).flatMap((e) => {
      const t = getComputedStyle(e.closest(".saisie"), "::before").content, n = t === "none" || t === "normal" ? null : Number(t.split('"')[1].replace(/\s/g, "").replace(",", "."));
      return (Math.abs(Number(e.value)) >= 1000 ? n === Number(e.value) : n === null) ? [] : [`${e.id || e.getAttribute("aria-label")} : ${e.value} affiché ${t}`]; }));
    verifier((await lu("#p-salaire")) === "3 200" && (await page.inputValue("#p-salaire")) === "3200", c, `salaire lisible (« ${await lu("#p-salaire")} »)`);
    await page.focus("#p-salaire");
    verifier((await lu("#p-salaire")) === "" && await page.evaluate(() => getComputedStyle(document.querySelector("#p-salaire")).color !== "rgba(0, 0, 0, 0)"), c, "pendant la saisie, le champ montre ce qu'on tape");
    await page.fill("#p-salaire", "4200"); await page.press("#p-salaire", "Tab"); await pause(300);
    verifier((await lu("#p-salaire")) === "4 200" && (await lu("#p-depenses")) === "3 200", c, `montant calculé remis à jour (« ${await lu("#p-depenses")} »)`);
    // Résultat sous les yeux : bandeau collé en haut, qui bouge quand l'épargne change
    const bandeau = page.locator("#profil-resultat"), texte = async () => (await bandeau.innerText({ timeout: 3000 }).catch(() => "")).replace(/\s+/g, " ");
    await page.locator("#profil-resultat b.num").waitFor({ timeout: 6000 }).catch(() => {}); await pause(700);
    const avant = await texte();
    verifier(/Placements à \d+ ans ≈ [\d ]+€/.test(avant) && /Elle/.test(avant), c, `résultat affiché sur le profil (« ${avant} »)`);
    // Curseur d'épargne : relié au champ dans les deux sens
    const curseur = page.locator("#cur-epargne");
    if (await curseur.count()) {
      verifier((await curseur.inputValue()) === "1000" && Number(await curseur.getAttribute("max")) >= 4200, c, `curseur d'épargne à sa place (${await curseur.inputValue()} sur ${await curseur.getAttribute("max")})`);
      await curseur.focus(); await page.keyboard.press("ArrowRight"); await pause(200);
      verifier((await page.inputValue("#p-epargne")) === "1050", c, `flèche droite : 50 € de plus (${await page.inputValue("#p-epargne")})`);
      await curseur.fill("2000"); await pause(200);
      verifier((await page.inputValue("#p-epargne")) === "2000" && (await lu("#p-epargne")) === "2 000" && (await page.inputValue("#p-depenses")) === "2200", c, `le curseur remplit l'épargne et ajuste les dépenses (${await page.inputValue("#p-depenses")})`);
      verifier(await page.evaluate(() => { const B = document.querySelector("#profil-resultat"), avait = B.getAttribute("aria-busy"); B.setAttribute("aria-busy", "true"); const o = Math.min(...[...B.children].map((e) => Number(getComputedStyle(e).opacity))); if (!avait) B.removeAttribute("aria-busy"); return o === 1; }), c, "le bandeau reste net pendant le recalcul");
      await attendre(page, () => /de plus/.test(document.querySelector("#profil-resultat").innerText), null, { timeout: 8000 }).catch(() => {});
      verifier(/€ de plus/.test(await texte()), c, `le résultat suit le curseur (« ${await texte()} »)`);
      await page.fill("#p-epargne", "500"); await pause(200);
      verifier((await curseur.inputValue()) === "500", c, "le champ déplace le curseur");
    } else verifier(false, c, "curseur d'épargne");
    await page.evaluate(() => scrollTo(0, 1600)); await redessine(page); await pause(200);
    const b = await bandeau.boundingBox({ timeout: 2000 }).catch(() => null);
    verifier(b && b.y >= 0 && b.y <= 12 && b.height <= 90, c, `le résultat reste visible en descendant (${b ? `${Math.round(b.y)} px, haut de ${Math.round(b.height)}` : "absent"})`);
    verifier(await page.evaluate(() => { const B = document.querySelector("#profil-resultat"), e = [...document.querySelectorAll("#profil input")].filter((x) => x.checkVisibility() && x.getBoundingClientRect().height > 0 && x.getBoundingClientRect().top + scrollY < 1500).at(-1); if (!B || !e) return false; e.focus(); e.scrollIntoView({ block: "start" }); return e.getBoundingClientRect().top >= B.getBoundingClientRect().bottom - 1; }), c, "le bandeau ne recouvre pas le champ en cours de saisie");
    await page.evaluate(() => document.activeElement.blur());
    const faux = await ecarts();
    for (const h of ["trajectoire", "retraite", "reequilibrage", ...(niveau === "avance" ? ["suivi", "transmission", "mon-plan"] : [])]) { await page.evaluate((x) => { location.hash = x; }, h); await pause(900); faux.push(...(await ecarts()).map((x) => `${h}, ${x}`)); }
    verifier(!faux.length, c, `montants affichés différents du champ : ${faux.slice(0, 4).join(" ; ")}`);
    await page.evaluate(() => document.documentElement.classList.add("discret"));
    await page.evaluate(() => { location.hash = "mon-profil"; }); await pause(500);
    verifier(await page.evaluate(() => getComputedStyle(document.querySelector("#p-salaire").closest(".saisie"), "::before").filter.includes("blur")), c, "mode discrétion : montant avec espaces masqué lui aussi");
    await page.evaluate(() => document.documentElement.classList.remove("discret"));
    await controlerAxe(page, `${c}, profil`);
    // Âge de départ : curseur, aperçu pendant le geste, page recalculée quand on relâche
    await page.evaluate(() => { location.hash = "retraite"; });
    const age = page.locator('#r-age[type="range"]'); await age.waitFor({ timeout: 6000 }).catch(() => {}); await pause(500);
    if (await age.count()) {
      const geste = await page.evaluate(async () => {
        const e = document.querySelector("#r-age"); e.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true }));
        e.value = "50"; e.dispatchEvent(new Event("input", { bubbles: true }));
        const t = document.querySelector("#r-age-txt").textContent;
        for (let k = 0; k < 150 && !/À 50 ans/.test(document.querySelector("#r-age-apercu")?.textContent); k++) await new Promise((r) => setTimeout(r, 100));
        const r = { t, apercu: document.querySelector("#r-age-apercu")?.textContent, meme: e.isConnected, profil: JSON.parse(localStorage.getItem("profil-v2") ?? "{}").retraite?.ageDepart ?? null };
        e.value = "64"; e.dispatchEvent(new Event("input", { bubbles: true })); document.dispatchEvent(new PointerEvent("pointerup", { bubbles: true })); return r;
      });
      verifier(/50 ans/.test(geste.t) && /À 50 ans.*[Ee]lle/.test(geste.apercu) && geste.meme && geste.profil !== 50, c, `aperçu pendant le geste, profil inchangé (${JSON.stringify(geste)})`);
      await age.focus(); for (let k = 0; k < 4; k++) await page.keyboard.press("ArrowLeft");
      await attendre(page, () => /arrêt à 60 ans|nécessaire à 60 ans/.test(document.querySelector("#contenu-retraite").innerText) && !document.querySelector("#contenu-retraite").getAttribute("aria-busy"), null, { timeout: 15000 }).catch(() => {}); await pause(300);
      const apres = await page.evaluate(() => ({ v: document.querySelector("#r-age")?.value, focus: document.activeElement?.id, p: JSON.parse(localStorage.getItem("profil-v2")).retraite?.ageDepart, dit: document.querySelector("#r-age")?.getAttribute("aria-valuetext") }));
      verifier(apres.v === "60" && apres.p === 60 && apres.focus === "r-age" && apres.dit === "60 ans", c, `quatre flèches : départ à 60 ans, le curseur garde la main (${JSON.stringify(apres)})`);
    } else verifier(false, c, "curseur d'âge de départ");
    verifier(await page.evaluate(() => [...document.querySelectorAll('input[type="range"]')].filter((e) => e.checkVisibility()).every((e) => e.offsetHeight >= 40)), c, "curseurs assez hauts pour le doigt");
    verifier(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), c, "pas de débordement");
    await controlerAxe(page, `${c}, retraite`);
    await ctx.close();
  });

  // Toutes les pages : en-tête court, une ligne d'introduction, la réponse en haut, texte de 14 px au moins, méthode repliée
  for (const [niveau, largeur] of [["debutant", 375], ["avance", 375], ["avance", 1280]]) bloc(`toutes les pages ${niveau} ${largeur} px`, async () => {
    const c = `pages claires (${niveau}, ${largeur} px)`;
    const { ctx, page } = await nouvellePage(browser, niveau, c, { width: largeur, height: 812 });
    await page.goto(`${BASE}/`, { waitUntil: "load" });
    await attendre(page, () => document.documentElement.dataset.demarre === "1");
    const REPONSE = { trajectoire: niveau === "debutant" ? "#tr-avenir .tuile.cle b" : "#achat-trajectoire .tuile.cle b", retraite: niveau === "debutant" ? "#ret-verdict-bloc .ac-total b" : "#ret-reponse .ac-total b", transmission: "#tm-synthese h2", "epargne-ideale": "#ideale .score b", suivi: "#suivi-bilan .tuile.cle b" };
    const pages = ["mon-profil", "trajectoire", "retraite", "epargne-ideale", "fiches", ...(niveau === "avance" ? ["transmission", "suivi", "mon-plan"] : [])];
    for (const p of pages) {
      await page.evaluate((h) => { location.hash = h; }, p);
      if (REPONSE[p]) await page.locator(REPONSE[p]).first().waitFor({ timeout: 15000 }).catch(() => {}); await pause(600);
      const m = await page.evaluate((sel) => {
        const V = [...document.querySelectorAll("main > section")].find((e) => e.checkVisibility()), vis = (e) => e.checkVisibility(), haut = (e) => Math.round(e.getBoundingClientRect().top + scrollY);
        const intro = [...V.querySelectorAll(".intro")].filter(vis), rep = sel && V.querySelector(sel);
        const petits = [...V.querySelectorAll("p, li, small, label, .tuile span, .note")].filter((e) => vis(e) && e.textContent.trim() && !e.closest(".etiquette, .etat-pt, .niveau, svg, th, .carte > .etiquette") && parseFloat(getComputedStyle(e).fontSize) < 13.9 && !/etiquette|etat-pt|niveau/.test(e.className));
        return { debut: haut(V), intro: intro.map((e) => e.innerText.trim()), rep: rep ? haut(rep) : null, petits: petits.length, petit: petits[0]?.textContent.trim().slice(0, 50), h: Math.round(V.getBoundingClientRect().height), deborde: document.documentElement.scrollWidth - innerWidth, survole: /survole/i.test(V.innerText) };
      }, REPONSE[p] ?? null);
      if (largeur === 1280) verifier(m.debut <= 180, c, `${p} : le contenu commence à ${m.debut} px`);
      verifier(m.intro.length === 1 && m.intro[0].length <= 100, c, `${p} : une introduction d'une ligne (${m.intro.map((x) => `${x.length} car. « ${x.slice(0, 60)} »`).join(" ; ")})`);
      if (REPONSE[p]) verifier(m.rep !== null && m.rep <= (largeur === 375 ? 330 : 420), c, `${p} : la réponse en haut (${m.rep} px)`);
      verifier(m.petits === 0, c, `${p} : texte de 14 px au moins (${m.petits} plus petits, « ${m.petit} »)`);
      verifier(m.deborde <= 0, c, `${p} : pas de défilement horizontal`);
      if (p === "suivi" && largeur === 375) verifier(await page.evaluate(() => { const t = document.querySelector(".saisie-releve").closest(".table-wrap"); return t.scrollWidth <= t.clientWidth; }), c, "suivi : le tableau de saisie tient dans l'écran");
      if (p === "suivi") {
        const n = await page.evaluate(() => { const e = document.querySelector("#releve-note"), s = getComputedStyle(e), x = document.createElement("canvas").getContext("2d"); x.font = `${s.fontWeight} ${s.fontSize} ${s.fontFamily}`; return { texte: Math.ceil(x.measureText(e.placeholder).width), place: Math.floor(e.clientWidth - parseFloat(s.paddingLeft) - parseFloat(s.paddingRight)) }; });
        verifier(n.texte <= n.place, c, `suivi : l'exemple de la note se lit en entier (${n.texte} px pour ${n.place})`);
      }
      if (p === "retraite") verifier(await page.evaluate(() => { const n = (t) => Number(t.replace(/\D/g, "")), m = /Avec ([\d\s]+)€ par mois.*?dont ([\d\s]+)€ de retraite publique/.exec(document.querySelector("#ret-reponse, #ret-verdict-bloc").innerText); return !m || n(m[2]) < n(m[1]); }), c, "retraite : la retraite publique n'est jamais une « part » plus grande que le revenu");
      verifier(!m.survole, c, `${p} : pas de « survole » (rien à survoler au doigt)`);
      if (p === "epargne-ideale" && largeur === 375) {
        verifier(m.h <= 3200, c, `épargne idéale : ${m.h} px de haut`);
        const fiche = page.locator("#ideale details.produit").first();
        await fiche.locator("summary").focus(); await page.keyboard.press("Enter"); await pause(150);
        verifier(await fiche.evaluate((d) => d.open && d.querySelector(".pour-toi")?.checkVisibility() && !!d.querySelector("a.lien-fiche")), c, "un placement s'ouvre au clavier : explication, ta situation, fiche");
      }
      if (["retraite", "epargne-ideale", "suivi"].includes(p)) await controlerAxe(page, `${c} / ${p}`);
      if (p === "trajectoire") {
        // Déplié et lu dans le même geste, comme le fait le navigateur : un calcul qui finit entre les deux redessine la page
        const m = await page.evaluate(() => { dispatchEvent(new Event("beforeprint")); const L = [...document.querySelectorAll("#vue-trajectoire details.methode")]; return `${L.filter((d) => d.open).length} sur ${L.length}`; });
        verifier(/^([1-9]\d*) sur \1$/.test(m), c, `à l'impression, « Comment c'est calculé » est déplié (${m})`);
        await page.evaluate(() => dispatchEvent(new Event("afterprint")));
      }
    }
    await ctx.close();
  });

  // Pages longues : sections repliées, résumé dans le titre, rien de perdu au clavier ni au lecteur d'écran
  bloc("pages longues", async () => {
    const c = "pages longues (avancé, 375 px)";
    const { ctx, page } = await nouvellePage(browser, "avance", c, { width: 375, height: 812 });
    await page.goto(`${BASE}/`, { waitUntil: "load" });
    await attendre(page, () => document.documentElement.dataset.demarre === "1");
    for (const [ancre, max] of [["mon-plan", 2800], ["suivi", 4600], ["fiches", 5100]]) {
      await page.evaluate((h) => { location.hash = h; }, ancre); await pause(900);
      const h = await page.evaluate(() => Math.round([...document.querySelectorAll("main > section")].find((e) => e.checkVisibility()).getBoundingClientRect().height));
      verifier(h <= max, c, `${ancre} : ${h} px de haut (au plus ${max})`);
    }
    await page.evaluate(() => { location.hash = "mon-plan"; }); await pause(500);
    const plis = await page.$$eval("#reglages > section", (L) => L.map((s) => ({ t: s.querySelector("h2")?.textContent, cle: s.querySelector("details.pli:not([open]) > summary > .pli-cle")?.textContent.trim() ?? "" })));
    verifier(plis.length >= 18 && plis.every((p) => p.t && p.cle && !/undefined|NaN|null/.test(p.cle)), c, `réglages repliés avec leur valeur (${plis.filter((p) => !p.cle || /undefined|NaN|null/.test(p.cle)).map((p) => p.t).join(" ; ")})`);
    const securite = page.locator('details[data-pli="plan-securite"]'), paliers = page.locator('details[data-pli="plan-paliers"]');
    verifier((await securite.count()) === 1 && (await paliers.count()) === 1, c, "sections du plan présentes");
    if (await securite.count()) {
      await securite.locator("summary").focus(); await page.keyboard.press("Enter"); await pause(150);
      verifier(await securite.evaluate((d) => d.open), c, "une section s'ouvre au clavier");
      const min = page.locator('[data-chemin="securite.minimum"]');
      await min.fill("12000"); await pause(300);
      verifier(/12\s000/.test(await securite.locator(".pli-cle").innerText()), c, "le résumé suit la valeur saisie");
      await min.fill("-5"); await min.blur(); await pause(300);
      verifier(/À corriger/.test(await securite.locator(".pli-cle").innerText()), c, "une valeur refusée se signale dans le titre");
      await min.fill("10000"); await min.blur(); await pause(300);
      verifier(!/À corriger/.test(await securite.locator(".pli-cle").innerText()), c, "le signal disparaît après correction");
      await paliers.locator("summary").click(); await pause(150);
      const n = await page.locator("[data-suppr-palier]").count();
      await page.click("#ajout-palier"); await pause(300);
      verifier(await paliers.evaluate((d) => d.open) && (await page.evaluate(() => document.activeElement?.id)) === `pal-${n}-capital`, c, "palier ajouté : section ouverte, curseur dans le nouveau palier");
      await page.click(`[data-suppr-palier="${n}"]`); await pause(300);
      verifier((await page.evaluate(() => document.activeElement?.id)) === "ajout-palier", c, "palier supprimé : le curseur reste dans la section");
      await page.click("#btn-deplier-plan"); await pause(200);
      verifier(!(await page.locator("#reglages details.pli:not([open])").count()) && /replier/i.test(await page.innerText("#btn-deplier-plan")), c, "« Tout déplier » ouvre toutes les sections");
      await page.click("#btn-deplier-plan"); await pause(200);
      verifier(!(await page.locator("#reglages details.pli[open]").count()), c, "« Tout replier » les referme");
    }
    await page.evaluate(() => { location.hash = "suivi"; }); await pause(700);
    const suivi = await page.$$eval("#contenu-suivi details.pli:not([open]) > summary", (L) => L.map((s) => `${s.querySelector("h2, h3")?.textContent}=${s.querySelector(".pli-cle")?.textContent.trim()}`));
    verifier(suivi.length >= 5 && suivi.every((x) => !/^undefined|undefined$|NaN|=$/.test(x)), c, `Suivi : sections repliées avec leur résumé (${suivi.join(" ; ")})`);
    verifier(await page.isVisible("#contenu-suivi .mode-test"), c, "Suivi : l'avertissement « Mode test » reste visible");
    // Page redessinée après un clic : le clavier (et le lecteur d'écran) garde sa place
    const actif = () => page.evaluate(() => { const e = document.activeElement; return e.id || e.closest("[data-pli]")?.dataset.pli || e.tagName; });
    await page.locator("#releve-tous").focus(); await page.keyboard.press("Enter"); await pause(300);
    verifier((await actif()) === "releve-tous", c, `« Afficher tous les comptes » : le clavier reste sur le bouton (${await actif()})`);
    await page.locator('details[data-pli="suivi-releves"] > summary').click(); await pause(150);
    await page.locator("[data-suppr-releve]").first().focus(); await page.keyboard.press("Enter"); await pause(400);
    verifier((await actif()) === "suivi-releves", c, `relevé supprimé : le clavier revient au titre de la section (${await actif()})`);
    await page.locator("#btn-releve").focus(); await page.keyboard.press("Enter"); await pause(400);
    verifier((await actif()) === "btn-releve" && /noté/.test(await page.evaluate(() => document.getElementById(document.activeElement.getAttribute("aria-describedby") ?? "")?.textContent ?? "")), c, "relevé noté : la confirmation est lue avec le bouton");
    await page.evaluate(() => { location.hash = "mon-plan"; }); await pause(400);
    await page.locator("#btn-defaut").focus(); await page.keyboard.press("Enter"); await pause(300);
    verifier((await actif()) !== "BODY", c, `« Revenir au plan par défaut » : le clavier reste près de la question (${await actif()})`);
    await ctx.close();
  });

  bloc("niveau au clavier", async () => {
    const c = "changer de niveau au clavier (débutant, 375 px)";
    const { ctx, page } = await nouvellePage(browser, "debutant", c, { width: 375, height: 812 });
    await page.goto(`${BASE}/#mon-profil`, { waitUntil: "load" });
    await attendre(page, () => document.documentElement.dataset.demarre === "1"); await pause(600);
    await ouvrirSection(page, "p-placements-debutant");
    const bouton = page.locator("#vue-profil [data-aller-niveau]:visible").first();
    verifier((await bouton.count()) === 1, c, "bouton « Passer en Intermédiaire » présent");
    await bouton.focus(); await page.keyboard.press("Enter"); await pause(500);
    verifier(await page.evaluate(() => document.activeElement !== document.body && document.activeElement.checkVisibility() && !!document.activeElement.closest("#vue-profil")), c, "le clavier passe au bloc détaillé qui remplace celui du bouton");
    await ctx.close();
  });

  // Première ouverture lente : un message d'attente, retiré au démarrage ; montants des textes fixes lus dans le barème
  bloc("première ouverture lente", async () => {
    const c = "première ouverture lente (375 px)";
    const { ctx, page } = await nouvellePage(browser, "avance", c, { width: 375, height: 812 });
    let liberer; const retenu = new Promise((r) => { liberer = r; });
    await page.route("**/app.js", async (route) => { await retenu; await route.continue(); });
    await page.goto(`${BASE}/`, { waitUntil: "commit" });
    await page.locator("#chargement").waitFor({ state: "visible", timeout: 5000 }).catch(() => {});
    verifier(await page.isVisible("#chargement"), c, "message d'attente affiché");
    verifier(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), c, "pas de défilement horizontal");
    liberer();
    await attendre(page, () => document.documentElement.dataset.demarre === "1");
    verifier(!(await page.isVisible("#chargement")), c, "message retiré une fois l'app prête");
    const textes = await page.$$eval("[data-bareme]", (L) => L.map((e) => e.textContent));
    verifier(textes.length >= 6 && textes.every((x) => /^\d[\d\s\u202f\u00a0]*(€)?$/.test(x)), c, `montants des textes fixes remplis (${textes.join(" ; ")})`);
    await ctx.close();
  });

  // Rappel de sauvegarde : visible aux trois niveaux, il disparaît une fois le fichier téléchargé
  for (const niveau of NIVEAUX) bloc(`rappel de sauvegarde ${niveau}`, async () => {
    const c = `rappel de sauvegarde (${niveau}, 375 px)`;
    const { ctx, page } = await nouvellePage(browser, niveau, c, { width: 375, height: 812 }, {
      "profil-courant": { col: "situations", id: "moi" },
      "local-situations": { moi: { nom: "Test", profil: { age: 35, salaireNetMensuel: 2500, epargneMensuelle: 300, depensesMensuelles: 2200, placements: { livretA: 30000, orPhysique: 10000 } }, majLe: "2026-01-01T00:00:00.000Z" } },
      "sauvegarde:situations:moi": { depuis: "2026-01-01T00:00:00.000Z", derniere: null },
    });
    await page.goto(`${BASE}/`, { waitUntil: "load" });
    await attendre(page, () => document.documentElement.dataset.demarre === "1");
    await page.click("#ac-alertes-titre");
    const rappel = page.locator("#bloc-alertes .alerte-carte", { hasText: "Pense à sauvegarder tes données" });
    verifier(await rappel.isVisible(), c, "rappel affiché");
    const lisibles = await page.locator("#bloc-alertes .alerte-carte:visible").count(), titre = await page.innerText("#ac-alertes-titre");
    verifier(lisibles > 1 ? titre.startsWith(`${lisibles} points`) : !/points à surveiller/.test(titre), c, `le titre compte les points lisibles à ce niveau (${titre}, ${lisibles} visibles)`);
    verifier(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), c, "pas de défilement horizontal");
    await controlerAxe(page, c);
    verifier(/jamais été sauvegardé/.test(await page.textContent("#etat-sauvegarde")), c, "« Tes données » : aucune sauvegarde");
    const [fichier] = await Promise.all([page.waitForEvent("download"), rappel.getByRole("button", { name: "Exporter mes données" }).click()]);
    verifier(/^plan-patrimoine-test-.*\.json$/.test(fichier.suggestedFilename()), c, `fichier téléchargé (${fichier.suggestedFilename()})`);
    await attendre(page, () => !/Pense à sauvegarder/.test(document.querySelector("#bloc-alertes").textContent));
    verifier(/Dernière sauvegarde de ce profil/.test(await page.textContent("#etat-sauvegarde")), c, "« Tes données » : date de la sauvegarde");
    await page.reload({ waitUntil: "load" });
    await attendre(page, () => document.documentElement.dataset.demarre === "1");
    verifier(!/Pense à sauvegarder/.test(await page.textContent("#bloc-alertes")), c, "pas de rappel à la visite suivante");
    await ctx.close();
  });

  // Chiffres saisis dans « Exemple » : jamais perdus en créant un profil ou en changeant de profil
  for (const garder of [true, false]) bloc(`exemple modifié, garder ${garder}`, async () => {
    const c = `saisie dans Exemple, ${garder ? "gardée" : "profil à zéro"}`;
    const { ctx, page } = await nouvellePage(browser, "intermediaire", c, { width: 375, height: 812 });
    await page.goto(`${BASE}/#mon-profil`, { waitUntil: "load" });
    await attendre(page, () => document.documentElement.dataset.demarre === "1"); await pause(500);
    const lire = () => page.evaluate(async () => { const { etat } = await import("./ui/commun.js"); return [etat.profil.age, etat.profil.salaireNetMensuel].join(); });
    verifier(!(await page.isVisible("#act-exemple-origine")), c, "exemple intact : rien à remettre à zéro");
    await page.evaluate(() => { for (const [s, v] of [["#p-age", "51"], ["#p-salaire", "4321"]]) { const e = document.querySelector(s); e.value = v; e.dispatchEvent(new Event("input", { bubbles: true })); } }); await pause(500);
    verifier(/Nouveau profil/.test(await page.innerText("#etat-profil")), c, `exemple modifié : comment garder ses chiffres (${await page.innerText("#etat-profil")})`);
    await page.click("#act-nouveau"); await page.fill("#nom-profil", "Moi");
    const propose = await page.isVisible("#nom-garder");
    verifier(propose && (await page.isChecked("#nom-garder")), c, "création : garder les chiffres saisis est proposé d'office");
    await controlerAxe(page, c);
    if (propose && !garder) await page.uncheck("#nom-garder");
    await page.click("#nom-ok"); await pause(700);
    verifier((await lire()) === (garder ? "51,4321" : "30,0"), c, `profil « Moi » : ${garder ? "chiffres repris" : "à zéro"} (${await lire()})`);
    await page.selectOption("#sel-profil", "exemple:exemple"); await pause(500);
    if (garder) verifier((await lire()) !== "51,4321" && !(await page.isVisible("#act-exemple-origine")), c, `l'exemple est redevenu l'exemple (${await lire()})`);
    else {
      verifier((await lire()) === "51,4321", c, `retour sur Exemple : la saisie est toujours là (${await lire()})`);
      if (await page.isVisible("#act-exemple-origine")) { await page.click("#act-exemple-origine"); await page.click("#origine-oui"); await pause(500); }
      verifier((await lire()) !== "51,4321" && (await page.evaluate(() => localStorage.getItem("exemple-brouillon"))) === null, c, `l'exemple d'origine revient sur demande (${await lire()})`);
    }
    await ctx.close();
  });

  // Couple d'âges différents : le tableau « Tous les 5 ans » donne ton âge, et l'écart avec l'âge du calcul est dit
  bloc("âges du couple", async () => {
    const c = "âges du couple";
    const profil = { age: 50, statutPro: "stable", salaireNetMensuel: 3000, epargneMensuelle: 800, depensesMensuelles: 3700, placements: { livretA: 30000 }, foyer: { actif: true, statut: "marie", situation: "marie" }, conjoint: { age: 40, salaireNetMensuel: 1500 }, evenements: [{ libelle: "Don de mes parents", type: "entree", age: 55, montant: 100000, annees: 1 }] };
    const { ctx, page } = await nouvellePage(browser, "avance", c, null, { "profil-v2": profil });
    await page.goto(`${BASE}/#trajectoire`, { waitUntil: "load" });
    await attendre(page, () => document.querySelector("#tr-tranches tbody tr") && !document.querySelector('#vue-trajectoire [aria-busy="true"]'));
    const T = await page.evaluate(() => { const t = document.querySelector("#tr-tranches"); return { ages: [...t.querySelectorAll("tbody tr")].slice(0, 3).map((e) => e.cells[1].textContent).join(), texte: t.textContent.replace(/\s+/g, " ") }; });
    verifier(T.ages === "50 ans,55 ans,60 ans" && /55 ans : Don de mes parents/.test(T.texte) && /tiens/.test(T.texte), c, `tableau « Tous les 5 ans » à ton âge (${T.ages})`);
    await page.evaluate(() => { location.hash = "retraite"; });
    await attendre(page, () => document.querySelector("#r-age-apercu")?.textContent && !document.querySelector('#vue-retraite [aria-busy="true"]'));
    const note = (await page.textContent("#r-age-apercu")).replace(/\s+/g, " ");
    verifier(/moyenne de vos deux âges : tu auras alors 69 ans/.test(note), c, `âge de départ : écart annoncé (« ${note} »)`);
    await ctx.close();
  });

  // Premier lancement : une seule fenêtre, et aucune alerte calculée sur le profil d'exemple
  for (const viewport of [null, { width: 375, height: 812 }]) bloc(`premier lancement ${viewport ? viewport.width : "ordinateur"}`, async () => {
    const c = `premier lancement${viewport ? " 375 px" : ""}`;
    const ctx = await browser.newContext(viewport ? { viewport } : {});
    const page = await ctx.newPage();
    page.on("pageerror", (e) => echecs.push(`[${c}] erreur de page : ${e.message}`));
    const niveau = () => page.evaluate(() => localStorage.getItem("niveau"));
    const fenetres = () => page.$$eval("dialog[open]", (L) => L.map((d) => d.id).join(","));
    await page.goto(`${BASE}/`, { waitUntil: "load" });
    await attendre(page, () => document.documentElement.dataset.demarre === "1");
    verifier((await fenetres()) === "decouverte", c, `une seule fenêtre, la Découverte (obtenu : ${await fenetres()})`);
    verifier(!(await page.isVisible("#bloc-alertes")), c, "aucune alerte sur le profil d'exemple");
    if ((await fenetres()) === "decouverte") {
      await controlerAxe(page, c);
      verifier(await page.isVisible("#decouverte-exemple"), c, "bouton « Voir d'abord un exemple »");
      if (await page.isVisible("#decouverte-exemple")) {
        await page.click("#decouverte-exemple");
        await pause(300);
        verifier((await fenetres()) === "" && (await niveau()) === '"debutant"', c, `exemple : fenêtre fermée, niveau Débutant (${await niveau()})`);
        verifier(/exemple/i.test(await page.innerText("#ac-exemple").catch(() => "")), c, "le plan affiché est signalé comme un exemple");
        await page.reload({ waitUntil: "load" });
        await attendre(page, () => document.documentElement.dataset.demarre === "1");
        verifier((await fenetres()) === "", c, "rien ne s'ouvre à la visite suivante");
        await page.click("#ac-decouverte");
      }
      for (const v of ["41", "2600", "300"]) { await page.fill("#dec-champ", v); await page.click("#decouverte-suivant"); }
      await page.fill("#dec-livrets", "-5");
      await page.click("#decouverte-suivant");
      verifier(/^Livrets.*indique une valeur/.test(await page.innerText("#dec-erreur")), c, `montant négatif refusé (« ${await page.innerText("#dec-erreur")} »)`);
      verifier(/«\sMa situation\s»/.test(await page.innerText("#decouverte-corps")), c, "l'aide nomme l'onglet comme au niveau Débutant");
      await controlerAxe(page, `${c} / placements`);
      await page.fill("#dec-livrets", "20000");
      await page.fill("#dec-bourse", "40000");
      await page.click("#decouverte-suivant");
      await page.click("#decouverte-retour");
      verifier((await page.inputValue("#dec-bourse")) === "40000", c, "retour en arrière : les montants sont gardés");
      await page.click("#decouverte-suivant");
      await page.check('#decouverte-corps input[value="epargne"]');
      await page.click("#decouverte-suivant");
      await pause(600);
      verifier((await fenetres()) === "" && (await page.isVisible("#ac-situation")) && !(await page.isVisible("#ac-exemple")), c, "après les 5 questions : l'accueil avec son propre plan, sans mention d'exemple");
      const noms = await page.evaluate(() => Object.values(JSON.parse(localStorage.getItem("local-profils") ?? "{}")).map((d) => d.nom).join());
      verifier(noms === "Découverte", c, `un seul profil créé (${noms})`);
      const cree = await page.evaluate(() => Object.values(JSON.parse(localStorage.getItem("local-profils")))[0].profil);
      verifier(cree.placements.livretA === 20000 && cree.placements.pea === 40000 && !cree.placements.assuranceVie, c, `placements repris tels quels (${JSON.stringify(cree.placements)})`);
      verifier(/dans « Ma situation »/.test(await page.evaluate(() => document.querySelector("#etat-profil").textContent.replace(/\u00a0/g, " "))), c, "message de création : nom de l'onglet du niveau Débutant");
      await page.evaluate(() => document.querySelector('#selecteur-niveau [data-niveau="intermediaire"]').click());
      await pause(300);
      verifier(/dans « Mon profil »/.test(await page.evaluate(() => document.querySelector("#etat-profil").textContent.replace(/\u00a0/g, " "))), c, "message de création : nom de l'onglet suivi au changement de niveau");
      verifier(!(await page.evaluate(() => document.querySelector("#conseil-risque").classList.contains("attention"))), c, "aucun avertissement sur le profil de risque créé");
    }
    await ctx.close();
  });

  // Des données déjà là mais aucun niveau choisi : on demande seulement le niveau
  bloc("niveau à choisir", async () => {
    const c = "niveau à choisir";
    const { ctx, page } = await nouvellePage(browser, "", c, null, { "profil-v2": { ...{ age: 44, salaireNetMensuel: 2800, epargneMensuelle: 300 } } });
    await page.goto(`${BASE}/`, { waitUntil: "load" });
    await attendre(page, () => document.documentElement.dataset.demarre === "1");
    verifier((await page.$$eval("dialog[open]", (L) => L.map((d) => d.id).join(","))) === "choix-niveau", c, "données existantes : choix du niveau seul");
    await ctx.close();
  });

  // Saisie hors bornes (audit 2.4) : message en ligne accessible, aucune valeur invalide enregistrée
  bloc("saisie hors bornes", async () => {
    const c = "saisie hors bornes";
    const { ctx, page } = await nouvellePage(browser, "avance", c); // avancé : le simulateur de nue-propriété est affiché
    await page.goto(`${BASE}/#mon-profil`, { waitUntil: "load" });
    await page.waitForSelector("#p-salaire", { state: "visible", timeout: 10000 });
    // aria-invalid, message relié par aria-describedby et visible, valeur enregistrée dans profil-v2
    const lireChamp = (sel, chemin) => page.evaluate(async ([s, ch]) => {
      const { etat } = await import(new URL("ui/commun.js", document.baseURI).href);
      const el = document.querySelector(s);
      const ids = (el.getAttribute("aria-describedby") ?? "").split(/\s+/).filter(Boolean);
      const m = ids.map((i) => document.getElementById(i)).find((x) => x?.classList.contains("erreur-champ"));
      const p = JSON.parse(localStorage.getItem("profil-v2") ?? "{}");
      const val = (o) => ch.split(".").reduce((a, k) => a?.[k], o);
      return { invalide: el.getAttribute("aria-invalid"), message: m && !m.hidden && m.offsetParent !== null ? m.textContent : "", stocke: val(p), memoire: val(etat.profil) };
    }, [sel, chemin]);
    await page.fill("#p-salaire", "-800");
    await pause(200);
    let r = await lireChamp("#p-salaire", "salaireNetMensuel");
    verifier(r.invalide === "true", c, `-800 : aria-invalid="true" sur #p-salaire (obtenu : ${r.invalide})`);
    verifier(/négatif/.test(r.message), c, `-800 : message visible sous le champ (obtenu : « ${r.message} »)`);
    // profil-v2 peut être absent : la saisie refusée n'est jamais écrite, donc rien n'a encore été enregistré
    verifier(r.memoire >= 0 && !(r.stocke < 0), c, `-800 : aucune valeur négative dans le profil (mémoire : ${r.memoire}, profil-v2 : ${r.stocke})`);
    const couleur = await page.$eval("#p-salaire", (el) => getComputedStyle(el.closest(".saisie") ?? el).borderColor);
    // Mode discrétion : le message ne cite qu'une borne générique (« 0 € »), il reste lisible
    await page.keyboard.press("Alt+H");
    await pause(300);
    r = await lireChamp("#p-salaire", "salaireNetMensuel");
    verifier(/0\s€/.test(r.message), c, `discrétion : le message d'erreur n'est pas masqué (obtenu : « ${r.message} »)`);
    await page.keyboard.press("Alt+H");
    await pause(300);
    await page.fill("#p-salaire", "3000");
    await pause(200);
    r = await lireChamp("#p-salaire", "salaireNetMensuel");
    verifier(r.invalide !== "true" && !r.message && r.stocke === 3000 && r.memoire === 3000, c, `valeur corrigée : message retiré et 3000 enregistré (obtenu : ${JSON.stringify(r)})`);
    const couleurOk = await page.$eval("#p-salaire", (el) => getComputedStyle(el.closest(".saisie") ?? el).borderColor);
    verifier(couleur !== couleurOk, c, `style d'erreur visible sur le champ (bordure ${couleur} contre ${couleurOk})`);
    // « - » seul (début d'un nombre négatif) : pas de message pendant la frappe, message en quittant le champ
    await page.focus("#p-salaire");
    await page.keyboard.press("ControlOrMeta+A");
    await page.keyboard.type("-"); // remplace 3000 : le navigateur signale une saisie illisible (badInput)
    await pause(200);
    r = await lireChamp("#p-salaire", "salaireNetMensuel");
    verifier(!r.message && r.memoire === 3000, c, `« - » en cours de frappe : pas de message, salaire inchangé (obtenu : ${JSON.stringify(r)})`);
    await page.locator("#p-salaire").blur();
    await pause(200);
    r = await lireChamp("#p-salaire", "salaireNetMensuel");
    verifier(/nombre/.test(r.message) && r.memoire === 3000, c, `« - » en quittant le champ : message (obtenu : « ${r.message} »)`);
    await page.fill("#p-salaire", "3000");
    await pause(200);
    // Simulateur qui relit le DOM (nue-propriété) : une saisie refusée ne change pas le résultat
    await deplier(page, "#vue-profil");
    const np = page.locator("#np-montant");
    verifier(await np.isVisible(), c, "nue-propriété : simulateur affiché au niveau avancé");
    if (await np.isVisible()) {
      // Texte du bloc hors messages d'erreur
      const texteNP = () => page.$eval("#bloc-nue-propriete", (b) => { const x = b.cloneNode(true); x.querySelectorAll(".erreur-champ").forEach((m) => m.remove()); return x.textContent.replace(/\s+/g, " "); });
      const avant = await texteNP();
      await np.fill("-5000");
      await pause(300);
      const message = (await lireChamp("#np-montant", "")).message;
      verifier(/négatif/.test(message) && (await texteNP()) === avant, c, `nue-propriété : -5000 refusé (« ${message} »), résultat inchangé`);
      await np.fill("");
    }
    // Règle croisée : épargne supérieure au salaire
    await page.fill("#p-epargne", "4000");
    await pause(200);
    r = await lireChamp("#p-epargne", "epargneMensuelle");
    verifier(r.invalide === "true" && /salaire/.test(r.message), c, `épargne > salaire : message sur #p-epargne (obtenu : « ${r.message} »)`);
    await page.fill("#p-epargne", "500");
    await pause(200);
    r = await lireChamp("#p-epargne", "epargneMensuelle");
    verifier(r.invalide !== "true" && !r.message, c, `épargne corrigée : message retiré (obtenu : « ${r.message} »)`);
    // Âge : un minimum non atteint n'est signalé qu'en quittant le champ (on tape peut-être « 45 »)
    await page.fill("#p-age", "4");
    await pause(200);
    r = await lireChamp("#p-age", "age");
    verifier(!r.message && r.memoire >= 18 && !(r.stocke < 18), c, `âge 4 en cours de saisie : pas encore de message, âge enregistré ≥ 18 (obtenu : ${JSON.stringify(r)})`);
    await page.locator("#p-age").blur();
    await pause(200);
    r = await lireChamp("#p-age", "age");
    verifier(r.invalide === "true" && /18/.test(r.message), c, `âge 4 en quittant le champ : message (obtenu : « ${r.message} »)`);
    // Réglages du plan : aucune valeur par défaut hors de ses bornes
    const horsBornes = await page.$$eval('#reglages input[type="number"]', (els) => els.filter((e) => e.validity.rangeUnderflow || e.validity.rangeOverflow).map((e) => `${e.id}=${e.value} [${e.min}, ${e.max}]`));
    verifier(await page.getAttribute('[data-chemin="hypotheses.simulations"]', "max") === "2000", c, "Réglages : pas plus de scénarios que le calcul n'en tire");
    verifier(horsBornes.length === 0, c, `Réglages : valeurs par défaut hors bornes : ${horsBornes.join(", ")}`);
    await ctx.close();
  });

  // Site publié sans serveur (Cloudflare Pages, GitHub Pages) : la synchronisation n'est pas proposée, et ne se dit jamais active
  bloc("synchro sans serveur", async () => {
    const c = "synchro sans serveur";
    const ouvrir = async (stockage, hash = "") => {
      // Sans service worker : dès qu'il est aux commandes, WebKit n'appelle plus page.route et le vrai serveur répond à la place
      const { ctx, page } = await nouvellePage(browser, "debutant", c, undefined, stockage, { serviceWorkers: "block" });
      const perdue = { status: 404, contentType: "text/html; charset=utf-8", body: "<!doctype html><title>Page introuvable</title>" };
      await page.route("**/api/statut", (r) => r.fulfill(perdue));
      await page.route("**/api/sync/**", (r) => r.fulfill(r.request().method() === "GET" ? perdue : { status: 405, body: "" }));
      await page.goto(`${BASE}/${hash || "#mon-profil"}`, { waitUntil: "load" });
      await attendre(page, () => document.documentElement.dataset.demarre === "1");
      return { ctx, page };
    };
    const A = await ouvrir({});
    await pause(800);
    verifier(!(await A.page.isVisible("#bloc-synchro")), c, "le bloc « Synchroniser mes appareils » n'apparaît pas");
    await A.ctx.close();
    const B = await ouvrir({}, "#sync=ABCD-EFGH-JKMN-PQRS-TVWX-YZ23-45"); // lien reçu d'une installation avec serveur
    const texte = () => B.page.innerText("#bloc-synchro");
    if (await B.page.isVisible("#btn-sync-rejoindre")) await B.page.click("#btn-sync-rejoindre");
    await attendre(B.page, () => /pas disponible/.test(document.querySelector("#msg-synchro")?.textContent || ""), null, { timeout: 4000 });
    const t = await texte();
    verifier(/pas disponible sur ce site/.test(t) && !/http_|KV|active sur cet appareil/.test(t), c, `un lien de synchronisation donne un message clair (« ${t.replace(/\s+/g, " ").slice(-160)} »)`);
    verifier(await B.page.evaluate(() => JSON.parse(localStorage.getItem("sync-config"))) === null, c, "aucun réglage de synchronisation n'est gardé");
    await B.ctx.close();
  });

  // Deux onglets du même navigateur : chacun garde son profil, et une saisie faite dans l'un n'efface jamais celle de l'autre
  bloc("deux onglets", async () => {
    const c = "deux onglets", mois = new Date().toISOString().slice(0, 7);
    const fiche = (nom, age, salaire) => ({ nom, majLe: "2026-12-01T10:00:00.000Z", profil: { age, ageSaisiLe: mois, salaireNetMensuel: salaire, epargneMensuelle: 300, depensesMensuelles: salaire - 300, placements: { livretA: 1000 } } });
    const ouvrir = async (fiches) => {
      const { ctx, page } = await nouvellePage(browser, "avance", c, undefined, { "local-profils": fiches, "profil-courant": { col: "profils", id: "a" } });
      const autre = await ctx.newPage(); // ouvert avant toute saisie : le jeu de données injecté n'écrase rien
      autre.on("pageerror", (e) => verifier(false, c, `erreur dans le second onglet : ${e.message}`));
      for (const p of [page, autre]) { await p.goto(`${BASE}/#mon-profil`, { waitUntil: "load" }); await attendre(p, () => document.documentElement.dataset.demarre === "1"); }
      return { ctx, page, autre };
    };
    const fiches = (p) => p.evaluate(() => JSON.parse(localStorage.getItem("local-profils")));
    const enregistre = (p, id, champ, valeur) => attendre(p, ([i, k, v]) => JSON.parse(localStorage.getItem("local-profils"))[i]?.profil[k] === v, [id, champ, valeur], { timeout: 6000 });

    { // un profil différent dans chaque onglet
      const { ctx, page, autre } = await ouvrir({ a: fiche("Alix", 30, 2000), b: fiche("Bo", 50, 5000) });
      await autre.selectOption("#sel-profil", "profils:b");
      await page.fill("#p-salaire", "2100");
      verifier(await enregistre(page, "a", "salaireNetMensuel", 2100), c, "la saisie sur Alix est enregistrée chez Alix");
      await autre.reload(); await attendre(autre, () => document.documentElement.dataset.demarre === "1");
      verifier(await autre.inputValue("#sel-profil") === "profils:b" && await autre.inputValue("#p-age") === "50", c, `l'onglet de Bo, rechargé, affiche Bo (${await autre.inputValue("#p-age")} ans)`);
      await autre.fill("#p-epargne", "350");
      await enregistre(autre, "b", "epargneMensuelle", 350);
      const f = await fiches(autre);
      verifier(f.b.profil.age === 50 && f.b.profil.salaireNetMensuel === 5000 && f.b.profil.epargneMensuelle === 350, c, `Bo garde ses chiffres (${f.b.profil.age} ans, ${f.b.profil.salaireNetMensuel} €)`);
      verifier(f.a.profil.age === 30 && f.a.profil.salaireNetMensuel === 2100, c, `Alix garde les siens (${f.a.profil.age} ans, ${f.a.profil.salaireNetMensuel} €)`);
      await ctx.close();
    }
    { // le même profil dans les deux onglets
      const { ctx, page, autre } = await ouvrir({ a: fiche("Alix", 30, 2000) });
      await page.fill("#p-salaire", "2600");
      await enregistre(page, "a", "salaireNetMensuel", 2600);
      verifier(await attendre(autre, () => document.querySelector("#p-salaire").value.replace(/\D/g, "") === "2600", null, { timeout: 3000 }), c, "la saisie d'un onglet apparaît dans l'autre");
      // deux saisies au même moment, sur des champs différents : les deux restent
      await Promise.all([page.fill("#p-epargne", "410"), autre.fill("#p-age", "31")]);
      await enregistre(page, "a", "epargneMensuelle", 410); await enregistre(page, "a", "age", 31); await pause(1500);
      const p = (await fiches(page)).a.profil;
      verifier(p.salaireNetMensuel === 2600 && p.epargneMensuelle === 410 && p.age === 31, c, `deux saisies simultanées sont gardées (${p.salaireNetMensuel} €, ${p.epargneMensuelle} €, ${p.age} ans)`);
      // Course perdue, rejouée à coup sûr : l'autre onglet a écrit au même instant, en partant de la fiche d'avant notre saisie
      const ecraser = (salaire, id, champ, valeur) => page.evaluate(([n, i, k, v]) => new Promise((fin) => {
        const avant = localStorage.getItem("local-profils"), e = document.querySelector("#p-salaire");
        e.value = n; e.dispatchEvent(new Event("input", { bubbles: true }));
        const guet = setInterval(() => {
          if (localStorage.getItem("local-profils") === avant) return;
          clearInterval(guet);
          const l = JSON.parse(avant); l[i] = { ...(l[i] ?? { nom: "Bo" }), profil: { ...l.a.profil, [k]: v }, majLe: new Date().toISOString() };
          localStorage.setItem("local-profils", JSON.stringify(l)); dispatchEvent(new StorageEvent("storage", { key: "local-profils" })); fin();
        }, 5);
      }), [salaire, id, champ, valeur]);
      await ecraser("2700", "a", "age", 32); await enregistre(page, "a", "salaireNetMensuel", 2700); await pause(300);
      let q = (await fiches(page)).a.profil;
      verifier(q.salaireNetMensuel === 2700 && q.age === 32, c, `écriture au même instant ailleurs : les deux saisies restent (${q.salaireNetMensuel} €, ${q.age} ans)`);
      await ecraser("2800", "b", "age", 50); await enregistre(page, "a", "salaireNetMensuel", 2800); await pause(300);
      const deux = await fiches(page);
      verifier(deux.a.profil.salaireNetMensuel === 2800 && deux.b?.profil.age === 50, c, `autre profil enregistré au même instant : rien n'est perdu (${deux.a.profil.salaireNetMensuel} €, ${deux.b?.profil.age} ans)`);
      await ecraser("2900", "a", "salaireNetMensuel", 3000); await pause(4000);
      q = (await fiches(page)).a.profil;
      verifier(q.salaireNetMensuel === 3000, c, `même champ changé au même instant : la version enregistrée reste, sans va-et-vient (${q.salaireNetMensuel} €)`);
      // un relevé noté dans un onglet survit à une saisie dans l'autre
      await page.evaluate(() => { const l = JSON.parse(localStorage.getItem("local-profils")); l.a.suivi = { reference: null, releves: [{ date: "2026-11", placements: { livretA: 900 }, total: 900 }] }; localStorage.setItem("local-profils", JSON.stringify(l)); });
      await autre.fill("#p-epargne", "420");
      await enregistre(autre, "a", "epargneMensuelle", 420);
      verifier((await fiches(autre)).a.suivi?.releves?.length === 1, c, "un relevé noté dans un onglet reste après une saisie dans l'autre");
      // profil supprimé dans un onglet : l'autre ne le fait pas revenir
      page.on("dialog", (d) => d.accept());
      await page.click("#act-supprimer"); await page.click("#suppr-oui");
      verifier(await attendre(autre, () => document.querySelector("#sel-profil").value === "exemple:exemple", null, { timeout: 3000 }), c, "profil supprimé ailleurs : l'onglet revient à l'exemple");
      await autre.fill("#p-epargne", "430"); await pause(1800);
      verifier(!(await fiches(autre))?.a, c, "un profil supprimé ne revient pas");
      await ctx.close();
    }
  });

  // Deux appareils : « Mon plan » suit, et un profil modifié des deux côtés garde ses deux versions
  bloc("synchro : deux appareils", async () => {
    const c = "synchro : deux appareils";
    const ouvrir = async (niveau, donnees) => {
      const { ctx, page } = await nouvellePage(browser, niveau, c, null, donnees);
      await page.goto(`${BASE}/#mon-profil`, { waitUntil: "load" });
      await page.waitForSelector("#bloc-synchro button", { state: "visible" });
      const synchroniser = async () => { await page.click("#lien-profil"); await page.evaluate(() => { document.querySelector("#msg-synchro").textContent = ""; }); await page.click("#btn-sync-maintenant"); await attendre(page, () => /Synchronisé|impossible|Trop|Limite|Serveur/.test(document.querySelector("#msg-synchro")?.textContent || "")); };
      const changerAge = async (age) => { await page.fill('[data-p="age"]', String(age)); await page.dispatchEvent('[data-p="age"]', "change"); await pause(1600); };
      return { ctx, page, synchroniser, changerAge };
    };
    const A = await ouvrir("avance", { "local-profils": { e2e: { nom: "Alice", profil: { age: 40, ageSaisiLe: new Date().toISOString().slice(0, 7) }, majLe: "2026-11-01T00:00:00Z" } }, "profil-courant": { col: "profils", id: "e2e" } });
    await A.page.click("#btn-sync-activer");
    await A.page.waitForSelector("#sync-lien-copie");
    const lien = await A.page.inputValue("#sync-lien-copie");
    await A.page.click("#lien-plan");
    await A.page.click("#btn-deplier-plan");
    await A.page.fill("#rd-bourse", "4.2");
    await A.page.dispatchEvent("#rd-bourse", "change");
    await A.page.click("#btn-enregistrer");
    await A.synchroniser();
    const B = await ouvrir("intermediaire", {});
    await B.page.fill("#sync-lien", lien);
    await B.page.click("#btn-sync-rejoindre");
    const rendement = () => B.page.evaluate(async () => (await import(new URL("ui/commun.js", document.baseURI).href)).etat.brouillon.hypotheses.rendements.bourse);
    await B.page.waitForSelector("#btn-sync-maintenant");
    for (const fin = Date.now() + 15000; Date.now() < fin && (await rendement()) !== 4.2;) await pause(100); // le plan arrive après la première synchro
    verifier((await rendement()) === 4.2, c, `le plan de l'autre appareil est repris et appliqué (${await rendement()})`);
    await B.page.selectOption("#sel-profil", "profils:e2e");
    await A.changerAge(41);
    await B.changerAge(42);
    await A.synchroniser();
    await B.synchroniser();
    const avis = (await B.page.isVisible("#avis-synchro")) ? await B.page.innerText("#avis-synchro") : "";
    verifier(/sur deux appareils/.test(avis) && /Alice \(copie du \d\d\/\d\d\)/.test(avis), c, `conflit annoncé (« ${avis} »)`);
    await controlerAxe(B.page, `${c} / conflit`);
    await A.synchroniser();
    for (const [nom, X] of [["A", A], ["B", B]]) {
      const noms = (await X.page.locator("#sel-profil option").allInnerTexts()).filter((t) => /Alice/.test(t));
      const age = await X.page.inputValue('[data-p="age"]');
      verifier(noms.length === 2 && age === "42", c, `appareil ${nom} : deux versions, la plus récente ouverte (${JSON.stringify(noms)}, ${age} ans)`);
    }
    await B.page.click("#btn-sync-avis");
    verifier(!(await B.page.isVisible("#avis-synchro")), c, "avis masqué une fois lu");
    await B.synchroniser();
    verifier(!(await B.page.isVisible("#avis-synchro")), c, "avis non répété à la synchronisation suivante");
    const code = lien.split("#sync=")[1];
    await A.page.evaluate(async (k) => { const m = await import(new URL("sync.js", document.baseURI).href); await m.effacerDistant(k); }, code);
    await A.ctx.close();
    await B.ctx.close();
  });

  // Transmission ouverte directement ou pendant qu'un autre profil arrive : toujours les chiffres du profil affiché, réversion comprise
  bloc("transmission : profil chargé ensuite, réversion", async () => {
    const c = "transmission : réversion";
    const couple = (salaire, union) => ({ age: 45, ageSaisiLe: new Date().toISOString().slice(0, 7), salaireNetMensuel: salaire, statutPro: "stable", foyer: { actif: true, statut: "marie" }, conjoint: { prenom: "Sam", age: 44, salaireNetMensuel: 1700 }, ...(union ? { succession: { union } } : {}) });
    const retraites = { ...couple(2100), age: 68, statutPro: "retraite", conjoint: { prenom: "Marie-Christine", age: 67, salaireNetMensuel: 1000 } };
    const { ctx, page } = await nouvellePage(browser, "intermediaire", c, { width: 375, height: 812 }, { "local-profils": { m: { nom: "Mariés", profil: couple(3800), majLe: "2026-11-01T00:00:00Z" }, s: { nom: "Pacsés", profil: couple(3800, "pacs"), majLe: "2026-11-01T00:00:00Z" }, r: { nom: "Retraités", profil: retraites, majLe: "2026-11-01T00:00:00Z" } }, "profil-courant": { col: "profils", id: "m" } });
    const texte = async () => (await page.innerText("#tm-reversion")).replace(/[\u202f\u00a0]/g, " ");
    await page.goto(`${BASE}/#transmission`, { waitUntil: "load" });
    await attendre(page, () => document.documentElement.dataset.demarre === "1");
    await attendre(page, () => /Marié/.test(document.querySelector("#tm-rappel").innerText), null, { timeout: 5000 });
    verifier(/Marié/.test(await page.innerText("#tm-rappel")), c, "ouverture directe : la situation du profil enregistré");
    const t = await texte();
    verifier(/Si tu décèdes/.test(t) && /Si Sam décède/.test(t) && /ta retraite/.test(t) && /sa retraite/.test(t), c, `les deux cas sont chiffrés (« ${t.slice(0, 160)} »)`);
    const mesurer = () => page.evaluate(() => { const d = document.documentElement; return { page: d.scrollWidth, place: d.clientWidth, fenetre: innerWidth, qui: [...document.querySelectorAll("body *")].filter((e) => e.checkVisibility() && !e.closest(".table-wrap > *") && e.getBoundingClientRect().right > d.clientWidth + 0.5).slice(0, 5).map((e) => `${e.tagName}#${e.id}.${e.className?.baseVal ?? e.className}`) }; });
    const large = async (quoi) => { const l = await mesurer(); verifier(l.page <= l.place, c, `${quoi} : rien ne dépasse sur téléphone (${l.page <= l.place ? "" : `${JSON.stringify(l)}, responsable : ${await coupableLargeur(page)}`})`); };
    await large("profil d'un couple");
    // Safari sous Linux compte dans la largeur de la page le texte du choix affiché, même coupé par la liste
    await page.evaluate(() => { const o = new Option("Un choix très long, ".repeat(6), "essai"); document.querySelector("#tm-regime").add(o); o.selected = true; });
    await large("choix de 120 caractères dans une liste");
    await page.evaluate(() => document.querySelector('#tm-regime option[value="essai"]').remove());
    // Choix affiché lisible en entier : 24 px pour la flèche de la liste
    const listes = await page.evaluate(() => [...document.querySelectorAll("#vue-transmission select")].filter((e) => e.checkVisibility()).map((e) => { const s = getComputedStyle(e), x = document.createElement("canvas").getContext("2d"); x.font = `${s.fontWeight} ${s.fontSize} ${s.fontFamily}`; const t = e.selectedOptions[0]?.text ?? ""; return { t, manque: Math.ceil(x.measureText(t).width - (e.clientWidth - parseFloat(s.paddingLeft) - 24)) }; }).filter((x) => x.manque > 0));
    verifier(listes.length === 0, c, `choix des listes lisibles en entier (${listes.map((x) => `« ${x.t} » : ${x.manque} px de trop`).join(" ; ")})`);
    const coupe = () => page.evaluate(() => [...document.querySelectorAll("#tm-reversion .table-wrap")].map((x) => x.scrollWidth - x.clientWidth).filter((x) => x > 0));
    verifier((await coupe()).length === 0, c, `aucune colonne coupée en 375 px (${await coupe()} px de trop)`);
    await controlerAxe(page, c);
    await page.evaluate(async () => { const m = await import(new URL("ui/proches.js", document.baseURI).href); m.choisirProfil({ col: "profils", id: "r" }); });
    await attendre(page, () => /Marie-Christine/.test(document.querySelector("#tm-reversion").innerText), null, { timeout: 5000 });
    verifier(/ € à /.test(await texte()) && (await coupe()).length === 0, c, `retraités : une fourchette, sans colonne coupée (${await coupe()} px de trop, « ${(await texte()).slice(0, 200)} »)`);
    await page.evaluate(async () => { const m = await import(new URL("ui/proches.js", document.baseURI).href); m.choisirProfil({ col: "profils", id: "s" }); });
    await attendre(page, () => /Avec un PACS/.test(document.querySelector("#tm-reversion").innerText), null, { timeout: 5000 });
    verifier(/réservée aux couples mariés/.test(await texte()), c, `autre profil choisi : la page suit (« ${(await texte()).slice(0, 120)} »)`);
    await ctx.close();
  });

  // « Dans ton plan, pour ce profil » : seulement si la fiche parle d'un compte ou a quelque chose à dire du profil
  bloc("fiches : bloc du plan", async () => {
    const c = "fiches : bloc du plan";
    const { ctx, page } = await nouvellePage(browser, "debutant", c, { width: 375, height: 812 });
    const lire = async (id) => { await page.goto(`${BASE}/#fiche-${id}`, { waitUntil: "load" }); await attendre(page, () => document.documentElement.dataset.demarre === "1"); await attendre(page, (x) => location.hash === `#fiche-${x}` && !!document.querySelector("#contenu-fiches article"), id); return (await page.textContent("#contenu-fiches article")).replace(/[\u202f\u00a0]/g, " "); }; // textContent : les parties repliées comptent aussi
    for (const id of ["retraite-publique", "optimisation-fiscale", "independants"]) verifier(!/Ce placement n'apparaît pas/.test(await lire(id)), c, `${id} : ce n'est pas un placement`);
    verifier(/Dans ton plan, pour ce profil/.test(await lire("scpi")), c, "un compte garde son bloc");
    verifier(/Montant que j'indique »/.test(await lire("retraite-publique")) && /Ne pas la compter »/.test(await lire("retraite-publique")), c, "la fiche cite les deux réglages");
    verifier(!/(Montant que j'indique|Ne pas la compter) »(?! \(niveau Intermédiaire\))/.test(await lire("retraite-publique")), c, "réglage absent au niveau Débutant : la fiche dit où il se trouve");
    await ctx.close();
  });

  // Synchro avec PIN (audit 4.7) : le PIN n'est jamais écrit dans localStorage ; la clé dérivée, non exportable et gardée
  // dans IndexedDB, suffit après un rechargement ; un ancien réglage { code, pin } perd son PIN à la première synchro réussie
  bloc("synchro : PIN", async () => {
    const c = "synchro : PIN jamais stocké";
    const msgSync = () => document.querySelector("#msg-synchro")?.textContent || "";
    const finie = () => /Synchronisé|impossible|incorrect|PIN|Trop|Limite|Serveur/.test(document.querySelector("#msg-synchro")?.textContent || "");
    const { ctx, page } = await nouvellePage(browser, "intermediaire", c, null, { "local-profils": { e2e: { nom: "E2E synchro", profil: { age: 40 }, majLe: "2026-11-01T00:00:00Z" } } });
    await page.goto(`${BASE}/#mon-profil`, { waitUntil: "load" });
    const pret = await page.waitForSelector("#sync-pin", { state: "visible", timeout: 10000 }).then(() => true, () => false);
    verifier(pret, c, "bloc Synchronisation affiché");
    let code = null;
    if (pret) {
      await page.fill("#sync-pin", "2468");
      await page.click("#btn-sync-activer");
      await attendre(page, finie);
      verifier(/Synchronisé/.test(await page.evaluate(msgSync)), c, `activation avec PIN (message : « ${await page.evaluate(msgSync)} »)`);
      const etatSync = await page.evaluate(async () => {
        const brut = localStorage.getItem("sync-config") || "";
        const entree = await new Promise((ok) => {
          const r = indexedDB.open("plan-patrimoine-sync");
          r.onsuccess = () => { const g = r.result.transaction("cles").objectStore("cles").get("groupe"); g.onsuccess = () => { ok(g.result); r.result.close(); }; g.onerror = () => ok(null); };
          r.onerror = () => ok(null);
        });
        return { brut, cfg: JSON.parse(brut || "null"), extractable: entree?.key?.extractable, alg: entree?.key?.algorithm?.name, champs: entree ? Object.keys(entree).sort().join(",") : "" };
      });
      code = etatSync.cfg?.code ?? null;
      verifier(etatSync.cfg?.avecPin === true && !("pin" in (etatSync.cfg || {})) && !etatSync.brut.includes("2468"), c, "sync-config ne contient pas le PIN");
      verifier(etatSync.alg === "AES-GCM" && etatSync.extractable === false, c, `IndexedDB : clé AES-GCM non exportable (obtenu ${etatSync.alg}/${etatSync.extractable})`);
      verifier(etatSync.champs === "id,iter,key,sel", c, `IndexedDB : ni code ni PIN dans l'entrée (champs ${etatSync.champs})`);
      await page.reload({ waitUntil: "load" });
      await page.waitForSelector("#btn-sync-maintenant", { state: "visible", timeout: 10000 }).catch(() => {});
      await pause(2500); // synchro automatique du démarrage
      verifier(!(await page.isVisible("#sync-pin3")), c, "après rechargement : aucun PIN demandé");
      await page.click("#btn-sync-maintenant");
      await attendre(page, finie);
      verifier(/Synchronisé/.test(await page.evaluate(msgSync)), c, `après rechargement : synchro avec la clé gardée (message : « ${await page.evaluate(msgSync)} »)`);
    }
    await ctx.close();
    if (code) {
      const c2 = "synchro : migration de l'ancien réglage";
      const { ctx: ctx2, page: p2 } = await nouvellePage(browser, "intermediaire", c2, null, { "sync-config": { code, pin: "2468", rev: 0, modifieLe: "", derniere: null } });
      await p2.goto(`${BASE}/#mon-profil`, { waitUntil: "load" });
      await attendre(p2, finie);
      verifier(/Synchronisé/.test(await p2.evaluate(msgSync)), c2, `synchro automatique avec l'ancien PIN (message : « ${await p2.evaluate(msgSync)} »)`);
      const cfg2 = await p2.evaluate(() => localStorage.getItem("sync-config") || "");
      verifier(!cfg2.includes("2468") && /"avecPin":true/.test(cfg2), c2, "l'ancien PIN en clair a disparu de sync-config");
      verifier(await p2.evaluate(() => !!JSON.parse(localStorage.getItem("local-profils") || "{}").e2e), c2, "profil reçu depuis le groupe");
      p2.once("dialog", (d) => d.accept());
      await p2.click("#btn-sync-effacer"); // nettoyage : rien ne reste dans .sync_local/
      await attendre(p2, () => /effacées/.test(document.querySelector("#msg-synchro")?.textContent || ""), undefined, { timeout: 5000 });
      await ctx2.close();
    }
  });

  // Synchronisation : deux appareils, un relevé noté sur chacun, puis un profil supprimé sur l'un
  bloc("synchro à deux appareils", async () => {
    const c = "synchro à deux appareils", { genererCode } = await import(new URL("./sync.js", import.meta.url));
    const code = genererCode(), profil = { age: 40, salaireNetMensuel: 2500, placements: { livretA: 9000 } };
    const releve = (d, t) => ({ date: d, placements: { livretA: t }, total: t });
    const fiche = (nom, dates) => ({ nom, profil, suivi: { reference: null, releves: dates.map((d) => releve(d, 9000)) }, majLe: "2026-10-01T00:00:00Z" });
    const base = (dates) => ({ "local-profils": { p1: fiche("Alix", dates), p2: fiche("Charlie", []) }, "scenarios:profils:p2": [{ nom: "Essai", date: "2026-10-01T00:00:00Z" }], "profil-courant": { col: "profils", id: "p2" }, "profil-v2": profil, "profil-v2-de": "profils:p2",
      "sync-config": { code, pin: "2468", rev: 0, modifieLe: "2026-10-01T00:00:00Z", derniere: null } });
    const A = await nouvellePage(browser, "intermediaire", c, null, base(["2026-07", "2026-08"])), B = await nouvellePage(browser, "intermediaire", c, null, base(["2026-07", "2026-09"]));
    const lire = (p) => p.evaluate(() => ({ profils: JSON.parse(localStorage.getItem("local-profils") ?? "{}"), scenarios: localStorage.getItem("scenarios:profils:p2") }));
    const synchroniser = async (p) => { await p.evaluate(() => { document.querySelectorAll("#profil details").forEach((d) => { d.open = true; }); }); await p.click("#btn-sync-maintenant"); await pause(400); await attendre(p, () => !document.querySelector("#btn-sync-maintenant")?.disabled); await pause(1200); };
    for (const x of [A, B]) { await x.page.goto(`${BASE}/#mon-profil`, { waitUntil: "load" }); await x.page.waitForSelector("#btn-sync-maintenant", { state: "attached", timeout: 15000 }); await synchroniser(x.page); }
    await synchroniser(A.page);
    for (const [nom, x] of [["A", A], ["B", B]]) verifier((await lire(x.page)).profils.p1?.suivi.releves.map((r) => r.date).join() === "2026-07,2026-08,2026-09", c, `appareil ${nom} : les relevés des deux appareils sont réunis`);
    // Le profil ouvert, que personne n'a touché, garde sa date : sinon il reviendrait après sa suppression, ou en copie
    for (const [nom, x] of [["A", A], ["B", B]]) { const { profils } = await lire(x.page); verifier(profils.p2?.majLe === "2026-10-01T00:00:00Z" && Object.keys(profils).length === 2, c, `appareil ${nom} : profil ouvert sans y toucher, date inchangée et aucune copie (${profils.p2?.majLe}, ${Object.keys(profils).join()})`); }
    // Une vraie saisie, elle, est enregistrée et arrive sur l'autre appareil, où le profil est ouvert aussi
    await B.page.fill("#p-age", "41"); await B.page.press("#p-age", "Tab"); await synchroniser(B.page); await synchroniser(A.page);
    verifier((await lire(A.page)).profils.p2?.profil.age === 41 && (await A.page.inputValue("#p-age")) === "41", c, `âge changé sur B, affiché sur A (${await A.page.inputValue("#p-age")})`);
    await A.page.click("#act-supprimer"); await A.page.click("#suppr-oui"); await pause(500);
    verifier(!(await lire(A.page)).profils.p2, c, "profil supprimé sur l'appareil A");
    await synchroniser(A.page); await synchroniser(B.page); await synchroniser(A.page);
    for (const [nom, x] of [["A", A], ["B", B]]) { const l = await lire(x.page); verifier(!l.profils.p2 && !l.scenarios && !!l.profils.p1, c, `appareil ${nom} : le profil supprimé et ses scénarios ne reviennent pas`); }
    B.page.once("dialog", (d) => d.accept());
    await B.page.click("#btn-sync-effacer"); // nettoyage : rien ne reste dans .sync_local/
    await attendre(B.page, () => /effacées/.test(document.querySelector("#msg-synchro")?.textContent || ""), undefined, { timeout: 5000 });
    await A.ctx.close(); await B.ctx.close();
  });

  // Écran de secours : app.js remplacé par un module qui lève une exception au chargement
  bloc("écran de secours", async () => {
    const c = "écran de secours";
    const ctx = await browser.newContext({ acceptDownloads: true });
    await ctx.addInitScript(() => {
      try { localStorage.setItem("profil-v2", JSON.stringify({ age: 50 })); localStorage.setItem("sync-config", JSON.stringify({ code: "SECRET-E2E", pin: "1234" })); } catch {}
    });
    const page = await ctx.newPage();
    await page.route(/\/app\.js(\?.*)?$/, (r) => r.fulfill({ status: 200, contentType: "text/javascript", body: 'throw new Error("panne simulée");' }));
    await page.goto(`${BASE}/`, { waitUntil: "load" });
    const visible = await page.waitForSelector("#ecran-secours", { state: "visible", timeout: 5000 }).then(() => true, () => false);
    verifier(visible, c, "l'écran de secours s'affiche");
    if (visible) {
      for (const libelle of ["Exporter mes données brutes", "Réinitialiser ce profil", "Recharger"]) {
        verifier(await page.getByRole("button", { name: libelle }).isVisible(), c, `bouton « ${libelle} » visible`);
      }
      verifier(await page.evaluate(() => !!document.activeElement?.closest("#ecran-secours")), c, "le focus est dans l'écran de secours");
      const [dl] = await Promise.all([page.waitForEvent("download", { timeout: 5000 }).catch(() => null), page.getByRole("button", { name: "Exporter mes données brutes" }).click()]);
      verifier(!!dl && /\.json$/.test(dl.suggestedFilename()), c, `export brut téléchargé (${dl?.suggestedFilename()})`);
      if (dl) {
        const contenu = await (await import("node:fs/promises")).readFile(await dl.path(), "utf8");
        verifier(contenu.includes("profil-v2") && !contenu.includes("SECRET-E2E"), c, "l'export contient le brouillon mais pas la configuration de synchro");
      }
    }
    await ctx.close();
  });
  // Corrections de la revue : vente de l'année, parent isolé, départ jusqu'à 70 ans, retraite du couple, relevés et scénarios annulables
  bloc("revue", async () => {
    const c = "revue (Avancé, 375 px)", mois = new Date().toISOString().slice(0, 7);
    const profil = { age: 45, statutPro: "stable", salaireNetMensuel: 3500, depensesMensuelles: 2300, epargneMensuelle: 600, enfants: 2, retraite: { revenu: 2500 },
      placements: { livretA: 15000, pea: 20000, plateformeCrypto: 40000 }, pea: { ouvert: true, annee: 2015 } };
    const autre = { ...profil, age: 50, foyer: { actif: true, statut: "marie", situation: "marie" }, conjoint: { age: 48, salaireNetMensuel: 2600 } };
    const suivi = { reference: null, releves: [{ date: "2026-01", placements: { livretA: 14000, pea: 18000 }, total: 32000 }] };
    const { ctx, page } = await nouvellePage(browser, "avance", c, { width: 375, height: 812 }, {
      "local-profils": { r: { nom: "Camille", profil, suivi, majLe: "2026-11-01T00:00:00Z" }, s: { nom: "Sacha", profil: autre, majLe: "2026-11-01T00:00:00Z" } }, "profil-courant": { col: "profils", id: "r" }, "profil-v2": profil, "profil-v2-de": "profils:r" });
    const enregistre = (id = "r") => page.evaluate((i) => JSON.parse(localStorage.getItem("local-profils"))[i], id);
    const vue = (h) => page.evaluate((x) => { location.hash = x; }, h);
    const texte = async (sel) => (await page.innerText(sel).catch(() => "")).replace(/[\u202f\u00a0]/g, " ");
    // Vente de l'année
    await page.goto(`${BASE}/#reequilibrage`, { waitUntil: "load" });
    verifier(await attendre(page, () => !!document.querySelector('[data-vente-faite="plateformeCrypto"]')), c, "« Transfert fait » ou « Vente faite » proposé pour une opération annuelle");
    await page.click('[data-vente-faite="plateformeCrypto"]');
    verifier(await attendre(page, () => !document.querySelector('[data-vente-faite="plateformeCrypto"]') && !!document.querySelector('[data-vente-annuler="plateformeCrypto"]')), c, "opération marquée faite : plus proposée, et annulable");
    verifier(await page.isVisible('[data-vente-faite="transfert-plateformeCrypto"]'), c, "le transfert du même compte, pas encore fait, reste proposé");
    await page.waitForTimeout(1500);
    verifier((await enregistre()).profil.ventesGroupees?.plateformeCrypto === mois, c, "le mois de l'opération est enregistré dans le profil");
    await controlerAxe(page, c);
    verifier(/dans « Suivi »/.test(await texte("#res-ventes-faites")), c, "le rappel renvoie vers l'onglet où noter les soldes");
    await page.click('[data-vente-annuler="plateformeCrypto"]');
    verifier(await attendre(page, () => !!document.querySelector('[data-vente-faite="plateformeCrypto"]')), c, "« Annuler » propose à nouveau l'opération");
    // Montant du mois saisi pour un profil : pas repris pour un autre
    await page.evaluate(() => { const e = document.querySelector("#dca-montant"); e.closest("details") && (e.closest("details").open = true); e.value = "1234"; e.dispatchEvent(new Event("input", { bubbles: true })); e.dispatchEvent(new Event("change", { bubbles: true })); });
    await page.evaluate(() => { const s = document.querySelector("#sel-profil"); s.value = "profils:s"; s.dispatchEvent(new Event("change", { bubbles: true })); });
    await attendre(page, () => document.querySelector("#p-age").value === "50");
    verifier((await page.inputValue("#dca-montant")) !== "1234", c, "le montant du mois saisi pour un profil n'est pas repris pour un autre");
    // Couple : retraite des deux
    await vue("#retraite");
    await attendre(page, () => /pour ton conjoint/.test(document.querySelector("#contenu-retraite")?.innerText ?? ""));
    verifier(/total pour vous deux/.test(await texte("#contenu-retraite")), c, "la retraite publique du couple est détaillée (toi, ton conjoint)");
    await vue("#mon-profil");
    verifier(await page.evaluate(() => document.querySelector("#ligne-parent-isole").hidden), c, "parent isolé : pas proposé à un couple");
    // Parent isolé
    await page.evaluate(() => { const s = document.querySelector("#sel-profil"); s.value = "profils:r"; s.dispatchEvent(new Event("change", { bubbles: true })); });
    await attendre(page, () => document.querySelector("#p-age").value === "45");
    await page.evaluate(() => document.querySelectorAll("#profil details").forEach((d) => { d.open = true; }));
    verifier(await page.isVisible("#p-parent-isole"), c, "parent isolé : proposé à une personne seule avec enfants");
    await page.click("#p-parent-isole");
    await page.waitForTimeout(1500);
    verifier((await enregistre()).profil.parentIsole === true, c, "parent isolé enregistré");
    // Départ après 64 ans
    await vue("#retraite");
    await attendre(page, () => !!document.querySelector("#r-age"));
    verifier((await page.getAttribute("#r-age", "max")) === "70", c, "âge de départ réglable jusqu'à 70 ans");
    await page.evaluate(() => { const e = document.querySelector("#r-age"); e.value = "68"; e.dispatchEvent(new Event("input", { bubbles: true })); e.dispatchEvent(new Event("change", { bubbles: true })); });
    await page.waitForTimeout(1500);
    verifier((await enregistre()).profil.retraite.ageDepart === 68, c, "départ à 68 ans enregistré");
    await vue("#trajectoire");
    verifier(await attendre(page, () => /68 ans \(retraite\)/.test((document.querySelector("#tr-ligne-retraite")?.innerText ?? "").replace(/\s/g, " "))), c, "Trajectoire : repère à l'âge choisi (68 ans)");
    // Scénarios : suppression annulable
    await attendre(page, () => !!document.querySelector("#ab-figer"));
    await page.evaluate(() => document.querySelectorAll("#vue-trajectoire details").forEach((d) => { d.open = true; }));
    await page.fill("#ab-nom", "Essai"); await page.click("#ab-figer");
    await attendre(page, () => !!document.querySelector("[data-suppr-sc]"));
    await page.click("[data-suppr-sc]");
    verifier(await attendre(page, () => !!document.querySelector("#ab-annuler") && !document.querySelector("[data-suppr-sc]")), c, "scénario supprimé, « Annuler » proposé");
    await page.click("#ab-annuler");
    verifier(await attendre(page, () => !!document.querySelector("[data-suppr-sc]")), c, "scénario remis");
    // Suivi
    await vue("#suivi");
    await attendre(page, () => !!document.querySelector("#btn-releve"));
    await page.evaluate(() => document.querySelectorAll("#vue-suivi details").forEach((d) => { d.open = true; }));
    await page.fill("#releve-note", "Prime de mars");
    await page.evaluate(() => { const m = document.querySelector("#suivi-mois"); m.value = "2099-01"; m.dispatchEvent(new Event("change", { bubbles: true })); });
    await page.click("#btn-releve");
    verifier(await attendre(page, () => /dans le futur/.test(document.querySelector("#suivi-message")?.textContent ?? "")), c, "un relevé daté dans le futur est refusé");
    verifier((await enregistre()).suivi.releves.length === 1, c, "relevé futur : rien d'enregistré");
    verifier((await page.inputValue("#releve-note")) === "Prime de mars", c, "la note saisie est gardée quand la page se redessine");
    await page.evaluate((m) => { const e = document.querySelector("#suivi-mois"); e.value = m; e.dispatchEvent(new Event("change", { bubbles: true })); }, mois);
    // Stockage plein : rien n'est annoncé comme noté, la saisie reste
    await page.evaluate(() => { window.__set = Storage.prototype.setItem; Storage.prototype.setItem = function (k, v) { if (k === "local-profils") throw new DOMException("plein", "QuotaExceededError"); return window.__set.call(this, k, v); }; });
    await page.click("#btn-releve");
    verifier(await attendre(page, () => /Enregistrement impossible/.test(document.querySelector("#suivi-message")?.textContent ?? "")), c, "échec d'enregistrement annoncé");
    verifier((await page.inputValue("#releve-note")) === "Prime de mars" && (await enregistre()).suivi.releves.length === 1, c, "après un échec : saisie gardée, aucun relevé en plus");
    await page.evaluate(() => { Storage.prototype.setItem = window.__set; });
    await page.click("#btn-releve");
    verifier(await attendre(page, () => document.querySelectorAll("[data-suppr-releve]").length === 2), c, "relevé noté");
    await page.evaluate(() => document.querySelectorAll("#vue-suivi details").forEach((d) => { d.open = true; }));
    await page.click('[data-suppr-releve="2026-01"]');
    verifier(await attendre(page, () => !!document.querySelector("#btn-annuler-releve")), c, "relevé supprimé, « Annuler » proposé");
    verifier((await enregistre()).suivi.releves.length === 1, c, "suppression enregistrée");
    await controlerAxe(page, c);
    await page.click("#btn-annuler-releve");
    await page.waitForTimeout(500);
    verifier((await enregistre()).suivi.releves.map((r) => r.date).join() === `2026-01,${mois}`, c, "« Annuler » remet le relevé");
    await ctx.close();
  });

  await lancerBlocs();
} finally {
  await browser.close();
}

// axe-core : bilan regroupé par règle et par cible
if (!AXE_SOURCE) echecs.push("[axe] axe-core introuvable : installe-le hors du dépôt (npm install --no-save axe-core) ou indique AXE_CORE=…/axe.min.js");
const resume = (v) => `${v.impact} ${v.id} : ${v.aide} — ${v.cible} (${[...v.contextes].slice(0, 3).join(" ; ")}${v.contextes.size > 3 ? ` ; +${v.contextes.size - 3}` : ""})`;
const [axeGraves, axeMineures] = [[...violationsAxe.values()].filter((v) => graves(v.impact)), [...violationsAxe.values()].filter((v) => !graves(v.impact))];
for (const v of axeGraves) echecs.push(`[axe] ${resume(v)}`);
if (axeMineures.length) console.log(`\nAccessibilité, avertissements (${axeMineures.length}, non bloquants) :\n${axeMineures.map((v) => `- ${resume(v)}`).join("\n")}`);

console.log(`\nTest de fumée${process.env.E2E_PARTIE ? `, part ${process.env.E2E_PARTIE}` : ""} : ${verifications} vérifications, ${echecs.length} échec(s).`);
if (echecs.length) {
  const uniques = [...new Set(echecs)];
  console.log(uniques.map((e) => `- ${e}`).join("\n"));
  process.exit(1);
}
console.log("OK");
process.exit(0); // Chrome fermé, Node reste parfois en attente : la sortie est explicite, comme en cas d'échec
