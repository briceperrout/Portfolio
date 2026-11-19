// Test de fumée navigateur (Playwright). Lancement :
//   BASE_URL=http://localhost:8090 node e2e_fumee.mjs
// Variables : PLAYWRIGHT_MODULE (chemin du module), E2E_CHANNEL (ex. "chrome"), BASE_URL.
// Le nom ne commence pas par « test_ » : « node --test test_*.mjs » n'en dépend pas.

const { chromium } = await import(process.env.PLAYWRIGHT_MODULE || "playwright");
const BASE = (process.env.BASE_URL || "http://localhost:8090").replace(/\/$/, "");
const NIVEAUX = ["debutant", "intermediaire", "avance"];
const echecs = [];
let verifications = 0;

const estApi = (url) => { try { return new URL(url).pathname.startsWith("/api/"); } catch { return false; } };
const pause = (ms) => new Promise((r) => setTimeout(r, ms));

function verifier(cond, contexte, message) {
  verifications++;
  if (!cond) echecs.push(`[${contexte}] ${message}`);
}

// `stockage` : clés localStorage injectées avant le chargement (valeurs sérialisées en JSON, comme memo.set)
async function nouvellePage(browser, niveau, contexte, viewport, stockage = {}) {
  const ctx = await browser.newContext(viewport ? { viewport } : {});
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
  page.on("pageerror", (e) => echecs.push(`[${contexte}] erreur de page : ${e.message}`));
  page.on("console", (m) => {
    if (m.type() !== "error") return;
    const url = m.location()?.url ?? "";
    if (estApi(url) || /\/api\//.test(m.text())) return;
    if (/Failed to load resource/.test(m.text()) && !url) return; // sans URL : déjà couvert par les événements réseau
    echecs.push(`[${contexte}] console.error : ${m.text()}`);
  });
  page.on("response", (r) => { if (r.status() >= 400 && !estApi(r.url())) echecs.push(`[${contexte}] HTTP ${r.status()} ${r.url()}`); });
  page.on("requestfailed", (rq) => { if (!estApi(rq.url())) echecs.push(`[${contexte}] requête échouée ${rq.url()} (${rq.failure()?.errorText})`); });
  return { ctx, page };
}

async function onglets(page) {
  const ids = await page.$$eval('a[id^="lien-"]', (els) => els.filter((e) => e.offsetParent !== null).map((e) => ({ id: e.id, href: e.getAttribute("href") })));
  return ids;
}
// Vue associée à un lien : « lien-xxx » → « #vue-xxx » (convention de rendreVue)
const vueDe = (id) => `#vue-${id.slice(5)}`;

async function parcourir(page, niveau, ctx, mobile) {
  const liste = await onglets(page);
  verifier(liste.length >= 4, ctx, `au moins 4 onglets visibles (trouvés : ${liste.length})`);
  for (const { id } of liste) {
    await page.click(`#${id}`);
    await pause(400);
    const vue = vueDe(id);
    // Trajectoire et Retraite : les tirages Monte-Carlo tournent dans le Worker ; on attend la fin du calcul (aria-busy)
    await page.waitForFunction((v) => !document.querySelector(`${v} [aria-busy="true"]`), vue, { timeout: 20000 })
      .catch(() => verifier(false, ctx, `${id} : le calcul en cours (aria-busy) ne se termine pas en 20 s`));
    const visible = await page.isVisible(vue);
    verifier(visible, ctx, `${id} : la section ${vue} est visible`);
    if (visible && !mobile) {
      const n = (await page.innerText(vue)).trim().length;
      verifier(n > 200, ctx, `${id} : ${vue} contient du texte (${n} caractères, 200 attendus)`);
    }
    // Tout champ numérique affiché porte des bornes min et max (audit 2.4)
    const sansBornes = await page.$$eval(`${vue} input[type="number"]`, (els) => els.filter((e) => !e.hasAttribute("min") || !e.hasAttribute("max")).map((e) => e.id || e.dataset.p || e.outerHTML.slice(0, 80)));
    verifier(sansBornes.length === 0, ctx, `${id} : champs numériques sans min ou max (${sansBornes.length}) : ${sansBornes.slice(0, 8).join(", ")}`);
    if (mobile) {
      const { sw, cw } = await page.evaluate(() => ({ sw: document.documentElement.scrollWidth, cw: document.documentElement.clientWidth }));
      verifier(sw <= cw + 1, ctx, `${id} : pas de défilement horizontal (scrollWidth ${sw} > clientWidth ${cw})`);
    }
  }
}

const browser = await chromium.launch({ channel: process.env.E2E_CHANNEL || undefined });
try {
  for (const niveau of NIVEAUX) {
    const c = `niveau ${niveau}`;
    const { ctx, page } = await nouvellePage(browser, niveau, c);
    await page.goto(`${BASE}/`, { waitUntil: "load" });
    await page.waitForSelector('a[id^="lien-"]', { state: "visible" });
    await pause(500);
    await parcourir(page, niveau, c, false);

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
      await page.click("#lien-profil");
      await pause(400);
      const coche = page.locator("#p-rp");
      if (await coche.count() && !(await coche.isChecked())) await coche.check({ force: true }).catch(() => {});
      let dvf75 = null;
      const attente75 = page.waitForResponse((r) => /\/dvf\/75\.json$/.test(r.url()), { timeout: 15000 }).then((r) => { dvf75 = r.status(); }).catch(() => {});
      await page.locator("#projetRP-dep").scrollIntoViewIfNeeded();
      await page.selectOption("#projetRP-dep", "75");
      await page.fill("#projetRP-surface", "50");
      await attente75;
      await pause(800);
      const est = (await page.innerText("#est-projetRP")).trim();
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
  }

  // Mobile
  {
    const c = "mobile 375x812 (débutant)";
    const { ctx, page } = await nouvellePage(browser, "debutant", c, { width: 375, height: 812 });
    await page.goto(`${BASE}/`, { waitUntil: "load" });
    await page.waitForSelector('a[id^="lien-"]', { state: "attached" });
    await pause(500);
    await parcourir(page, "debutant", c, true);
    await ctx.close();
  }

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
  for (const [nom, stockage] of Object.entries(PIEGES)) {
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
  }

  // Saisie hors bornes (audit 2.4) : message en ligne accessible, aucune valeur invalide enregistrée
  {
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
    verifier(/0 €/.test(r.message), c, `discrétion : le message d'erreur n'est pas masqué (obtenu : « ${r.message} »)`);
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
    verifier(horsBornes.length === 0, c, `Réglages : valeurs par défaut hors bornes : ${horsBornes.join(", ")}`);
    await ctx.close();
  }

  // Écran de secours : app.js remplacé par un module qui lève une exception au chargement
  {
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
  }
} finally {
  await browser.close();
}

console.log(`\nTest de fumée : ${verifications} vérifications, ${echecs.length} échec(s).`);
if (echecs.length) {
  const uniques = [...new Set(echecs)];
  console.log(uniques.map((e) => `- ${e}`).join("\n"));
  process.exit(1);
}
console.log("OK");
