/* Plan Patrimoine : service worker (PWA, 100 % hors-ligne pour les simulateurs).
 *
 * Stratégies :
 *  - /api/*              → réseau uniquement (jamais intercepté : le flux SSE de l'assistant et les quotas restent intacts)
 *  - dvf/*.json          → cache d'abord, rempli à la demande (index des communes, puis un fichier par département consulté ; hors pré-cache)
 *  - reste du site local → la version installée, d'un bloc (cache d'abord, jamais rafraîchi fichier par fichier)
 *  - navigation          → idem sur index.html
 *  - mise à jour         → la nouvelle version est téléchargée en entier et vérifiée (empreinte), puis reste en attente jusqu'au message
 *                          « passer-a-la-nouvelle-version » (bandeau « Recharger » d'app.js, écran de secours) ou à la fermeture de l'app
 *
 * À CHAQUE DÉPLOIEMENT qui modifie un fichier du shell (ou des données dvf/), lancer « node outils/empreinte-shell.mjs » : il réécrit
 * CACHE_VERSION et CACHE_DONNEES à partir d'une empreinte SHA-256 des fichiers (« --verifier » échoue en CI si elle est périmée).
 * Sans elle, les appareils déjà équipés gardent l'ancienne version, et une première installation est refusée (pas de hors-ligne).
 * L'ancien cache est purgé à l'activation. Les données DVF ont leur propre empreinte : elles ne sont pas re-téléchargées à chaque déploiement de code.
 */
const CACHE_VERSION = "plan-patrimoine-6683ea33e472";
const CACHE_SHELL = CACHE_VERSION;
const CACHE_DONNEES = "plan-patrimoine-dvf-6c843166468a";
const PREFIXE = "plan-patrimoine-";

// Shell applicatif : HTML, modules JS (moteur déterministe, fiches, lexique…), manifeste, icônes et polices locales (vendor/fonts/). Le CSS est inline dans index.html.
const SHELL = [
  "./",
  "index.html",
  "app.js", "utilitaires.js", "ui/commun.js", "ui/secours.js", "ui/calcul.js", "ui/saisie.js", "ui/donnees.js", "ui/proches.js", "ui/decouverte.js", "ui/synchro.js", "ui/import-releve.js", "calcul-worker.js", "vues/accueil.js", "vues/transmission.js", "vues/suivi.js", "vues/fiches.js", "vues/trajectoire.js", "vues/retraite.js", "vues/profil.js", "vues/mon-plan.js", "vues/projection-commune.js", "assistant.js", "anonymisation.js", "anonymisation.json", "sync.js", "niveaux.js", "discretion.js",
  "plan.js", "devises.js", "moteur.js", "achat.js", "releves.js", "fiscal.js", "fiscalite/2026.js", "succession.js", "pension.js", "projection.js", "historique.js", "evolution-fiscale.js",
  "immobilier.js", "locatif.js", "credits.js", "alternatifs.js", "entreprises.js", "calendrier.js", "recap.js", "alertes.js",
  "fiches.js", "lexique.js",
  "manifest.json", "favicon.svg",
  "icons/icon.svg", "icons/icon-192.png", "icons/icon-512.png", "icons/icon-maskable-512.png", "icons/apple-touch-icon.png",
  "vendor/fonts/inter-latin-wght-normal.woff2", "vendor/fonts/manrope-latin-wght-normal.woff2",
];

const urlRelative = (chemin) => new URL(chemin, self.registration.scope).href;
const URL_ACCUEIL = () => urlRelative("index.html");

/** Télécharge le shell et vérifie son empreinte (même calcul que outils/empreinte-shell.mjs). Rend [[url, réponse]…] ou lève une erreur. */
async function telechargerShell() {
  const lus = await Promise.all(SHELL.map(async (chemin) => {
    // cache: "reload" contourne le cache HTTP : le pré-cache reçoit toujours les fichiers courants du serveur.
    const url = urlRelative(chemin), reponse = await fetch(new Request(url, { cache: "reload" }));
    if (!reponse.ok) throw new Error(`Pré-cache : ${chemin} (${reponse.status})`);
    const octets = await reponse.clone().arrayBuffer();
    // Une réponse issue d'une redirection est refusée par le navigateur pour une navigation : on en garde une copie simple
    return { chemin, url, octets, reponse: reponse.redirected ? new Response(octets, { headers: reponse.headers }) : reponse };
  }));
  const zero = new Uint8Array(1), parties = lus.filter((f) => f.chemin !== "./").flatMap((f) => [f.chemin, zero, f.octets, zero]); // « ./ » est index.html
  const somme = new Uint8Array(await crypto.subtle.digest("SHA-256", await new Blob(parties).arrayBuffer()));
  const empreinte = [...somme].map((o) => o.toString(16).padStart(2, "0")).join("").slice(0, 12);
  if (CACHE_VERSION !== PREFIXE + empreinte) throw new Error("Pré-cache : fichiers d'une autre version, nouvel essai à une prochaine visite");
  return lus.map((f) => [f.url, f.reponse]);
}

self.addEventListener("install", (event) => {
  event.waitUntil((async () => {
    // Tout est téléchargé et vérifié avant d'écrire en cache : un fichier manquant, ou d'une autre version (mise en ligne en cours),
    // annule l'installation. L'ancienne version reste en place et le navigateur réessaie à une visite suivante.
    const fichiers = await telechargerShell();
    const cache = await caches.open(CACHE_SHELL);
    await Promise.all(fichiers.map(([url, reponse]) => cache.put(url, reponse)));
    // Pas de skipWaiting ici : une nouvelle version attend que la personne clique « Recharger » (message ci-dessous),
    // pour ne pas remplacer les modules sous une page ouverte. Au premier chargement (aucun worker actif), l'activation est immédiate.
  })());
});

self.addEventListener("message", (event) => {
  if (event.data === "passer-a-la-nouvelle-version") self.skipWaiting();
});

self.addEventListener("activate", (event) => {
  event.waitUntil((async () => {
    const noms = await caches.keys();
    await Promise.all(noms
      .filter((nom) => nom.startsWith(PREFIXE) && nom !== CACHE_SHELL && nom !== CACHE_DONNEES)
      .map((nom) => caches.delete(nom)));
    await self.clients.claim();
  })());
});

/** Met en cache une réponse valide (200, même origine) sans jamais faire échouer la requête d'origine. */
async function memoriser(nomCache, cle, reponse) {
  if (!reponse || reponse.status !== 200 || reponse.type !== "basic") return;
  try { await (await caches.open(nomCache)).put(cle, reponse.clone()); } catch { /* quota atteint : on ignore */ }
}

/**
 * Fichier du shell : toujours celui de la version installée, jamais rafraîchi un par un (sinon une page recevrait
 * des modules de deux versions). Un fichier hors pré-cache passe par le réseau sans être mémorisé.
 */
async function versionInstallee(requete, cle = requete) {
  return (await (await caches.open(CACHE_SHELL)).match(cle)) ?? fetch(requete);
}

/** Cache d'abord : un seul téléchargement, ensuite 100 % hors-ligne (fichiers dvf/). */
async function cacheDabord(requete) {
  const cache = await caches.open(CACHE_DONNEES);
  const enCache = await cache.match(requete);
  if (enCache) return enCache;
  const reponse = await fetch(requete);
  await memoriser(CACHE_DONNEES, requete, reponse);
  return reponse;
}

self.addEventListener("fetch", (event) => {
  const requete = event.request;
  if (requete.method !== "GET") return;
  const url = new URL(requete.url);
  if (url.origin !== self.location.origin) return; // autres origines (aucune en production : la CSP les interdit) : laissées au navigateur
  if (url.pathname.includes("/api/")) return;      // réseau uniquement : on n'appelle même pas respondWith
  if (requete.headers.has("range")) return;        // lecture partielle : réponse 206 non cachable

  if (requete.mode === "navigate") {
    // « /?x=1 » ou « /#mon-profil?p=… » : toutes les navigations partagent la même copie d'index.html
    event.respondWith(versionInstallee(requete, URL_ACCUEIL()));
    return;
  }
  if (url.pathname.includes("/dvf/") && url.pathname.endsWith(".json")) {
    event.respondWith(cacheDabord(requete));
    return;
  }
  event.respondWith(versionInstallee(requete));
});
