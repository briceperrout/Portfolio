# ADR 0001 — JavaScript natif (ES Modules), sans framework ni bundler

- **Statut** : accepté
- **Portée** : tout le code navigateur (`app.js`, `vues/`, `ui/`, modules métier)

## Contexte

Plan Patrimoine manipule des données patrimoniales et fiscales : on veut une surface de code auditable, qui reste lisible et
exécutable dans plusieurs années, et un déploiement qui se réduit à servir des fichiers. L'application doit aussi tourner en
statique pur (Cloudflare) ou derrière un petit serveur Python local, sans étape de build.

## Décision

- JavaScript natif en ES Modules (`type="module"`), imports statiques uniquement.
- Aucun framework, aucun bundler, aucun `package.json`, aucun `node_modules` dans le dépôt.
- Les calculs sont des fonctions pures (entrée → sortie) dans des modules sans DOM ; seuls `app.js`, `vues/` et `ui/` touchent au DOM.
- Les polices sont hébergées dans `vendor/fonts/` ; aucune bibliothèque JS n'est utilisée (le chiffrement passe par WebCrypto natif).
- Les outils de test hors dépôt (Playwright, axe-core) s'installent à la volée en CI avec `npm install --no-save`.

## Alternatives rejetées

- **React / Vue + Vite** : productivité d'interface plus élevée, mais une chaîne de build et des centaines de dépendances transitives
  à maintenir, et une CSP plus difficile à tenir sans `unsafe-inline`.
- **Bundler seul (esbuild, Rollup)** : gain de chargement faible face à HTTP/2 et au cache du service worker, pour un coût de
  configuration et de dépendance non nul.
- **TypeScript compilé** : retardé ; la vérification de types passera par JSDoc et `tsc --noEmit` en CI, sans build.

## Conséquences

- (+) Le dépôt s'ouvre et se lit tel quel ; la CSP reste `script-src 'self'` sans script inline.
- (+) Les modules métier se testent directement avec `node --test`, sans transpilation.
- (−) Pas de réactivité déclarative : le rendu des vues est écrit à la main, et `app.js` a grossi (son découpage est prévu).
- (−) Le contrôle des imports est manuel : tout fichier chargé au démarrage doit figurer dans le `SHELL` du service worker
  (vérifié par `test_sync.mjs`).
