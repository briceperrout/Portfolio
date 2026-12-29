<div align="center">

<img src="favicon.svg" alt="Logo Plan Patrimoine" width="72" height="72">

# Plan Patrimoine

Simulateur patrimonial, fiscal, immobilier et retraite pour les épargnants français.
Local-first, sans dépendance, et vos données restent chez vous.

![Version](https://img.shields.io/badge/version-0.4.0-1d5c48)
![Licence MIT](https://img.shields.io/badge/licence-MIT-blue)
![JavaScript ES Modules](https://img.shields.io/badge/JavaScript-ES%20Modules-f7df1e?logo=javascript&logoColor=black)
![Python 3](https://img.shields.io/badge/Python-3-3776ab?logo=python&logoColor=white)
![Zéro dépendance](https://img.shields.io/badge/d%C3%A9pendances-0-success)
![Fiscalité](https://img.shields.io/badge/fiscalit%C3%A9-France%202026-e63946)

</div>

Plan Patrimoine est une application web installable qui chiffre les arbitrages d'un épargnant (PEA,
assurance-vie, PER, immobilier, retraite) avec les barèmes fiscaux français en vigueur. Ses données
patrimoniales ne quittent jamais son navigateur.

Le site : <https://plan-patrimoine.pages.dev> (tous les simulateurs fonctionnent, et l'assistant IA y
répond en mode local, sans serveur).

![Démonstration de Plan Patrimoine, sur le profil d'exemple](docs/demo.gif)

> English summary. *Plan Patrimoine* is a local-first progressive web app for French savers: asset
> allocation, French tax simulation (income tax, capital gains, inheritance), rental real estate,
> Monte-Carlo retirement projections and an optional AI assistant. Everything runs in the browser with
> plain ES modules, with no framework, no bundler and no runtime dependency. The technical side includes
> a strict CSP with no inline script, end-to-end encrypted multi-device sync (AES-GCM + PBKDF2, the
> server only sees opaque blobs), amount tokenisation and a double anonymisation layer before any LLM
> call, yearly tax tables checked by tests, and a Cloudflare Worker with an atomic daily token quota.
> The interface and the tax rules are in French.

## L'architecture d'un coup d'œil

```mermaid
flowchart LR
  subgraph Navigateur["Navigateur (local-first)"]
    direction TB
    UI["app.js · vues/ · ui/<br/>(seuls modules qui touchent au DOM)"]
    PURS["Modules purs : moteur · fiscal · projection ·<br/>pension · succession · locatif · credits…"]
    FISC["fiscalite/2026.js<br/>(barèmes, un millésime par an)"]
    WRK["calcul-worker.js<br/>(Monte-Carlo hors du fil principal)"]
    ANO["anonymisation.js + anonymisation.json<br/>(jetons de montants)"]
    SW["service-worker.js<br/>(hors-ligne, cache DVF)"]
    LS[("localStorage<br/>profil, scénarios")]
    UI --> PURS --> FISC
    UI --> WRK
    UI --> ANO
    UI <--> LS
    SW -. cache .- UI
  end
  subgraph Cloudflare["Cloudflare (même origine, /api/*)"]
    direction TB
    W["worker.js"]
    DO[("Durable Object QuotaIA<br/>quota de tokens atomique")]
    KV[("KV SYNC_KV<br/>blobs chiffrés")]
    W --> DO
    W --> KV
  end
  OAI["OpenAI<br/>(requête anonymisée)"]
  ANO -- "/api/chat (montants → jetons)" --> W
  W -- "2e anonymisation stricte" --> OAI
  UI -- "/api/sync (chiffré AES-GCM)" --> W
```

Les grandes décisions sont expliquées dans [`docs/adr/`](docs/adr) :
[JS natif sans bundler](docs/adr/0001-vanilla-js-sans-bundler.md) ·
[local-first et synchro chiffrée](docs/adr/0002-local-first-et-synchro-chiffree.md) ·
[anonymisation par jetons](docs/adr/0003-anonymisation-par-jetons.md) ·
[versionnement annuel des barèmes](docs/adr/0004-versionnement-annuel-des-baremes.md).

## Côté technique

La Content Security Policy est stricte, sans script inline : `default-src 'self'`, `script-src 'self'`,
aucun CDN, et les polices sont hébergées dans `vendor/fonts/`. `test_niveaux.mjs` échoue si `index.html`
ou la CSP pointent vers un hôte externe, et `serveur.py` applique `_headers` en local, pour qu'une
violation se voie avant la production. Une limite assumée : `style-src` autorise `'unsafe-inline'`,
puisque le CSS est écrit dans `index.html`.

L'application n'a aucune dépendance d'exécution : ni `package.json`, ni `node_modules`, ni étape de
build. On parle d'environ 23 000 lignes de JavaScript natif (hors tests). Le shell du service worker
(59 fichiers : modules, HTML, icônes, polices) pèse 2 Mo non compressé.

La synchronisation est chiffrée de bout en bout, en AES-GCM 256 bits, avec une clé dérivée dans le
navigateur par PBKDF2-SHA-256 (600 000 itérations). Le serveur ne stocke qu'un blob opaque, et le code
de synchro voyage dans le fragment d'URL, qui n'est jamais transmis.

Avant tout appel à un LLM, l'anonymisation passe deux fois. Dans le navigateur, les montants deviennent
des jetons `{Mn}` résolus localement. Puis `worker.js` et `serveur.py` réappliquent les mêmes règles en
mode strict. Ces règles sont écrites une seule fois, dans `anonymisation.json`, et un corpus de 135 cas
(fuites et phrases neutres) les rejoue en JS comme en Python. Leurs limites connues sont documentées.

Les barèmes fiscaux sont figés par année (`fiscalite/2026.js`). Un outil compare deux millésimes
(`outils/comparer-millesimes.mjs`), et des tests vérifient la cohérence entre millésime, loi de finances
et année de revenus. Aucun calcul n'utilise un taux écrit ailleurs : c'est une règle de relecture du dépôt.
Les fiches et le lexique, eux, citent des chiffres dans leur texte : ils sont à relire à chaque millésime.

Le service worker est vérifié en CI. Les empreintes `CACHE_VERSION` et `CACHE_DONNEES` sont calculées
par `node outils/empreinte-shell.mjs` puis contrôlées par la CI (`--verifier`), et un test parcourt le
graphe d'imports pour s'assurer que chaque module chargé fait bien partie du shell hors-ligne.

Le Monte-Carlo tourne hors du fil principal, dans un Web Worker module, avec un repli synchrone et
l'annulation des calculs périmés. `projection.js` reste pur.

Côté Worker, le quota OpenAI est strict. Le Durable Object `QuotaIA` réserve un majorant de tokens avant
chaque appel puis régularise au réel. S'y ajoutent une limite de débit par réseau et un budget journalier
par empreinte salée du réseau.

Enfin, les tests : environ 4 700 vérifications en JavaScript (18 suites, dont une sur des foyers tirés au hasard) et 74 tests en Python,
plus un test de fumée dans un vrai navigateur (Playwright et axe-core : onglets par niveau, hors-ligne,
import piégé, mobile en 375 px), lancé en CI dans Chromium et dans WebKit, le moteur de Safari.
Chaque navigateur se partage la suite en trois parts (`E2E_PARTIE=1/3`), et `E2E_BLOC="synchro|budget"` ne lance que les blocs nommés.
Mesurée en décembre 2026 par `node --test --experimental-test-coverage`, la couverture
atteint environ 92 % des lignes (tests et outils exclus) sur les modules que les
tests chargent. Le moins couvert est `assistant.js` (45 %), dont l'interface passe par le test de
fumée. `app.js` et `vues/` ne sont couverts que par ce test de fumée.

## Présentation

Plan Patrimoine aide un épargnant français à répondre, chiffres à l'appui, à des questions concrètes.
Comment répartir mon capital entre PEA, assurance-vie, PER, livrets et immobilier ? Que change l'impôt
sur mes arbitrages ? Puis-je acheter ma résidence principale, ou investir en locatif ? À quel âge, et
avec quel revenu, pourrai-je partir à la retraite ?

Trois principes guident l'application.

D'abord, elle est local-first : tous les calculs se font dans votre navigateur, et aucune donnée
patrimoniale ne part vers un serveur. La seule exception, c'est l'assistant OpenAI, si vous l'activez
vous-même (voir plus bas). Il n'envoie alors qu'un profil anonymisé (pourcentages et ratios) et votre
question. Les montants y sont remplacés par des jetons résolus dans le navigateur, et les noms,
adresses, IBAN, e-mails, employeurs et établissements sont masqués, puis vérifiés une seconde fois côté serveur.
Les règles et leurs limites connues sont testées sur un corpus (`test_anonymisation.json`). L'anonymisation réduit le risque, elle ne le supprime pas.

Ensuite, la vie privée est pensée dès la conception : un mode discrétion masque les montants d'un
raccourci clavier, ce qui sert en partage d'écran.

Enfin, tout reste transparent. Les calculs sont déterministes et lisibles, et les fiches affichent
leurs sources et leurs dates de vérification.

> Plan Patrimoine est un outil pédagogique de simulation. Il ne constitue ni un conseil en
> investissement, ni un conseil fiscal personnalisé.

## Fonctionnalités principales

| Domaine | Ce que l'application fait | Module |
|---|---|---|
| Allocation d'actifs | Répartition cible par paliers de patrimoine et profil de risque, rééquilibrage entre enveloppes (PEA, CTO, AV, PER, livrets) | `plan.js`, `moteur.js` |
| Fiscalité France 2026 | Barème progressif de l'IR, décote, quotient familial, décomposition du salaire, taux marginal, plus-values immobilières. IFI et contribution sur les hauts revenus : montant estimé, sans effet sur les projections | `fiscal.js`, `locatif.js` |
| Évolution fiscale | Scénarios de réforme (prélèvements sociaux, PEA, assurance-vie, PER…) comparés au régime actuel | `evolution-fiscale.js` |
| Résidence principale | Capacité d'emprunt, endettement, diagnostic d'achat, PTZ | `achat.js` |
| Immobilier locatif | Prix et loyers au m² (DVF, ~35 000 communes), cash-flow, échéancier d'emprunt, micro-foncier ou réel, plus-value | `immobilier.js`, `locatif.js` |
| Trajectoire Monte-Carlo | Projection long terme probabiliste, backtest sur les crises de 2000, 2008 et 2022, suivi face à la trajectoire de référence | `projection.js` |
| Retraite publique | Estimation des droits des salariés du privé et des indépendants (base et complémentaire), âge de départ, trimestres, décote ou surcote, réversion d'un couple marié. Fonctionnaires : montant à saisir | `pension.js` |
| Épargne salariale | Barèmes d'abondement PEE et PERECO des grandes entreprises, offres d'actions, primes | `entreprises.js` |
| Calendrier patrimonial | Échéancier des rendez-vous financiers et fiscaux, export vers un agenda (`.ics`) ou `.csv` | `calendrier.js` |
| Bilan | Bilan patrimonial imprimable ou exportable en HTML | `recap.js` |
| Base pédagogique | Fiches thématiques sourcées et datées, infobulles automatiques du lexique financier | `fiches.js`, `lexique.js` |
| Confort | Thème clair ou sombre, mode discrétion (`Alt+H`, `⌥+H` sur Mac), export et import de vos données (`.json`) | `app.js`, `index.html` |

## Niveaux de lecture

Trois niveaux règlent la quantité de détails affichés. Ils ne changent que l'affichage.

| Niveau | Ce que tu vois |
|---|---|
| Débutant | L'essentiel : 4 placements regroupés (livrets, assurance-vie, bourse, autres) avec une répartition automatique (profil de risque Équilibré tant que tu n'en choisis pas un autre), un plan du mois en 3 actions où l'or et le bitcoin tiennent en une ligne facultative, « Mon avenir en 3 chiffres », une retraite à 2 réglages avec un verdict, et un parcours de 6 fiches « Par où commencer ». Les onglets deviennent Ma situation, Mon plan du mois, Mon avenir et Ma retraite. |
| Intermédiaire | Le détail des comptes, des impôts, de l'employeur et du foyer, plus l'onglet Suivi. Onglets : Mon profil, Rééquilibrage, Trajectoire, Retraite. |
| Avancé | Tous les outils : indépendants, locatif, PTZ, crises historiques, scénarios fiscaux, onglet Mon plan. |

On change de niveau à tout moment avec le sélecteur « Débutant / Intermédiaire / Avancé », en haut de
la page (dans « Plus » sur téléphone). Au premier lancement, un écran de choix s'affiche (Avancé est présélectionné si des données
existent déjà, Débutant sinon), et la Découverte (« Mon plan en 5 questions ») applique Débutant si aucun niveau n'a encore
été choisi. Le niveau est mémorisé par appareil, jamais synchronisé.

Certaines choses ne changent jamais : les calculs, le profil enregistré, les résultats et le bilan
imprimable (complet, avec le niveau d'affichage en en-tête). Un champ masqué garde sa valeur, et un
badge « réglages avancés actifs » signale ceux qui pèsent sur le plan sans être visibles. Toutes les
fiches restent accessibles, quel que soit le niveau.

L'assistant IA adapte son ton au niveau : vocabulaire simple et 120 mots maximum en débutant, réponses
plus techniques en avancé. Seul le style change, jamais les règles ni les données envoyées.

Pour ajouter un bloc d'interface, il faut lui donner `data-min="intermediaire"` ou `data-min="avance"`
(ou `data-seul="debutant"`) et l'inscrire dans `MATRICE` de `niveaux.js`. `node test_niveaux.mjs`
vérifie ensuite la cohérence avec `index.html` et que les calculs ne bougent pas.

## Architecture technique

```text
Portfolio_Project/
├── index.html · favicon.svg · manifest.json · icons/   # Interface (CSS inline), PWA
├── service-worker.js     # Cache hors-ligne ; empreintes calculées par outils/empreinte-shell.mjs
├── app.js                # Orchestrateur UI : état initial, formulaire Profil, routeur, exports, mode discrétion
├── ui/                   # commun.js (état, validation du profil), calcul.js (client Worker), secours.js
├── vues/                 # Onglets : accueil, trajectoire, retraite, suivi, transmission, fiches, mon plan…
├── calcul-worker.js      # Web Worker module : tirages Monte-Carlo hors du fil principal
│
├── moteur.js · achat.js · plan.js · projection.js · pension.js   # Calculs purs (aucun DOM)
├── releves.js              # Relevés de compte (CSV, Excel, OFX) et prix de revient
├── fiscal.js · fiscalite/2026.js · evolution-fiscale.js  # Fiscalité : un millésime de barèmes par an
├── succession.js · locatif.js · immobilier.js · credits.js · alternatifs.js · devises.js
├── entreprises.js · calendrier.js · alertes.js · recap.js · historique.js · niveaux.js · discretion.js
├── fiches.js · lexique.js · utilitaires.js
├── dvf/                  # Prix et loyers au m² (~35 000 communes), un fichier par département
│
├── assistant.js · anonymisation.js · anonymisation.json  # Assistant, anonymisation (règles uniques)
├── sync.js               # Synchronisation chiffrée de bout en bout (WebCrypto)
├── serveur.py · worker.js · config-ia.json               # Serveur local et Worker Cloudflare, routage des modèles
├── functions/api/taux.js # Taux de change du jour (BCE), seule route serveur du site public
├── wrangler.toml · _headers · .assetsignore              # Déploiement, CSP, fichiers jamais publiés
├── test_*.mjs · test_routage.py · e2e_fumee.mjs · outils/ # Tests et scripts de maintenance (non publiés)
└── docs/adr/             # Décisions d'architecture
```

Pourquoi du JavaScript natif, en modules ES, sans aucune dépendance ? Pour cinq raisons.

- Les performances : pas de bundle, pas de framework à hydrater. Le navigateur ne charge que les
  modules dont il a besoin, nativement.
- La maintenance : aucun `node_modules`, aucune chaîne de build qui vieillit. Le projet s'ouvre et se
  lit tel quel, dans cinq ans comme aujourd'hui.
- La confiance : pour une application qui manipule des données patrimoniales, mieux vaut un code
  réduit et auditable, sans bibliothèque tierce dans les calculs.
- Une séparation nette : les modules métier (`moteur.js`, `fiscal.js`, `projection.js`…) sont des
  fonctions pures, entrée puis sortie, testables isolément. Seul `app.js` touche au DOM.
- Un déploiement simple : l'application tourne en site statique (Cloudflare Pages, par exemple) ou
  avec le petit serveur Python fourni.

## Installation et lancement en local

Il suffit de Git et de Python 3, sans autre outil ni paquet à installer.

```bash
git clone https://github.com/briceperrout/Portfolio.git && cd Portfolio
python3 serveur.py 8080
```

Ouvrez ensuite <http://localhost:8080> dans votre navigateur.

> Les modules ES et le chargement des prix (`dvf/`) demandent un serveur HTTP : ouvrir `index.html`
> directement (`file://`) ne fonctionne pas. Le serveur n'écoute que sur `127.0.0.1`.

### Assistant IA (optionnel)

Le bouton « 💬 Une question ? » ouvre un assistant qui répond à partir des fiches et de votre plan.
Sans configuration, il tourne en mode local, et aucune donnée ne quitte le navigateur.

Pour activer les réponses OpenAI, copiez `.env.example` vers `.env` (ignoré par Git), renseignez
`OPENAI_API_KEY`, relancez `python3 serveur.py`, puis acceptez l'envoi anonymisé dans le panneau de
l'assistant. La clé reste côté serveur et n'est jamais envoyée au navigateur. En production,
`worker.js` joue le même rôle, avec les secrets Cloudflare. S'il manque le serveur ou la clé,
l'assistant repasse tout seul en mode local.

#### Répond-il juste ? Résultat mesuré

En décembre 2026, l'assistant a répondu à 100 questions de fiscalité (règles de 2026, sources
officielles), avec un profil fictif. Une question compte juste si toutes ses réponses le sont.

| Mode | Questions justes | Questions avec une erreur grave |
|---|---|---|
| Normal | 68 sur 90 (76 %) | 3 |
| Approfondi | 68 sur 90 (76 %) | 0 |
| IA sans les fiches | 28 sur 90 (31 %) | 1 |
| Local, sans IA | 38 sur 90 (42 %) | 0 |

**Les deux objectifs du mode Normal ne sont pas atteints** : au moins 90 % de questions justes, et 2
questions graves au plus. Vérifiez donc toute règle fiscale sur un site officiel avant de décider.

Les 10 questions dont le montant est masqué avant l'envoi à l'IA sont comptées à part. Les notes
viennent d'un juge IA, relu en partie. Détail, causes et limites : [eval/RESULTATS.md](eval/RESULTATS.md).

### Installation (PWA) et hors-ligne

Servie en HTTPS (Cloudflare Pages) ou sur `localhost`, l'application s'installe : dans le Dock
(Safari ou Chrome sur macOS), sur l'écran d'accueil (iOS : Partager, puis « Sur l'écran d'accueil »),
sous Android et sous Windows. Après la première visite, simulateurs, graphiques et fiches fonctionnent
sans réseau. Seul l'assistant IA en ligne est suspendu : un bandeau le signale, et l'assistant répond
alors en mode local. Les prix immobiliers (`dvf/`) sont mis en cache département par département, à la première estimation.

> À chaque déploiement qui modifie un fichier du shell (HTML, JS, icônes, polices) ou de `dvf/`,
> lancez `node outils/empreinte-shell.mjs`. Il réécrit `CACHE_VERSION` et `CACHE_DONNEES` dans
> `service-worker.js` (ne les modifiez jamais à la main). L'ancien cache est purgé à l'activation, et
> la CI vérifie les empreintes. Une page reçoit toujours une seule version du site : la nouvelle est
> téléchargée en entier, vérifiée, puis proposée par le bandeau « Recharger ».

### Production (gratuit)

`main` est publié sur Cloudflare Pages : <https://plan-patrimoine.pages.dev>. C'est la seule adresse à donner.
L'ancienne, <https://briceperrout.github.io/Portfolio/>, reste ouverte pour que chacun puisse y récupérer ses
données : un bandeau y propose l'export et la nouvelle adresse.

Une modification part d'une branche et arrive dans `main` par une PR. `main` est protégée : GitHub refuse la
fusion tant que les tests (`tests`, `fumee`, `fumee-webkit`) ne sont pas réussis. Cloudflare Pages prépare
aussi un aperçu de chaque PR.

`node outils/construire-site.mjs` prépare `site/` avec les seuls fichiers que l'application charge : ni
tests, ni sources serveur, ni secrets. Première mise en place : dans Cloudflare Pages, relier le dépôt,
choisir la branche `main`, la commande `node outils/construire-site.mjs` et le dossier `site`. C'est un site
statique, avec une seule fonction (`functions/api/taux.js`, les taux de change du jour) : l'assistant y répond
en mode local et la synchronisation n'y est pas disponible.

Les données restent dans le navigateur, séparément pour chaque adresse. Pour passer d'un site à l'autre :
exporter ses données sur le premier, puis les importer sur le second.

### Déploiement permanent (Cloudflare) et synchronisation

Un seul déploiement sert à la fois le site et `/api/*`, sur la même origine (donc sans CORS) et sur
une URL HTTPS fixe. La clé OpenAI reste uniquement chez Cloudflare.

```bash
npx wrangler login
npx wrangler secret put OPENAI_API_KEY        # la clé reste chez Cloudflare, jamais dans le dépôt
npx wrangler deploy                           # → https://plan-patrimoine.<votre-sous-domaine>.workers.dev
```

`.assetsignore` exclut du déploiement `.env`, `worker.js`, `serveur.py`, `config-ia.json`, `outils/`,
les tests, les fichiers Markdown (dont `docs/`), `Prompt/` et `CLAUDE.md`. Attention : tout ce qui n'y
figure pas devient public. `_headers` applique une CSP stricte (`default-src 'self'`) : aucun hôte
externe n'est autorisé, et les polices Inter et Manrope sont hébergées dans `vendor/fonts/`. Si le site
et l'API sont sur deux domaines distincts, ajouter `ALLOWED_ORIGIN` dans `wrangler.toml`.

La synchronisation entre appareils est facultative. Elle se règle dans le panneau « Synchroniser mes
appareils » (onglet Mon profil). Les profils enregistrés, les relevés de suivi, les scénarios et les
réglages de « Mon plan » sont chiffrés dans le navigateur (AES-GCM 256 bits, clé dérivée par PBKDF2 de
`code + PIN`) avant l'envoi.
Le serveur ne stocke donc qu'un blob illisible, rangé sous un hash du code. Le lien `…/#sync=CODE` met
le code dans le fragment d'URL, qui n'est jamais transmis au serveur et disparaît de la barre
d'adresse à l'ouverture. Pour l'activer en production :

```bash
npx wrangler kv namespace create SYNC_KV      # puis décommenter le bloc [[kv_namespaces]] de wrangler.toml avec l'id obtenu
npx wrangler deploy
```

Sans ce namespace, `/api/sync` répond 503 et l'application reste entièrement locale. En local,
`python3 serveur.py` offre la même route, avec un stockage dans `.sync_local/` (ignoré par Git).
Les relevés notés sur deux appareils sont réunis, et une suppression (profil, relevé, scénario) se propage
à tous. Une limite assumée : KV n'est cohérent qu'à terme (la fusion côté client rattrape les écritures
simultanées). Surtout, qui
possède le lien possède les données : il ne faut l'envoyer qu'à soi-même. Pour un plafond strict, posez
une règle de *rate limiting* Cloudflare sur `/api/*`.

## Confidentialité

Vos saisies restent dans le navigateur (`localStorage`). Vos exports `.json` vous appartiennent et
sont ignorés par Git (voir `.gitignore`). La synchronisation est optionnelle et chiffrée de bout en
bout : tant qu'elle n'est pas activée, rien ne quitte le navigateur, et une fois activée, le serveur ne
voit que des données chiffrées. Aucune clé API ne figure dans le code, et les clés futures resteront
strictement côté serveur.

## Feuille de route

| Version | Objectif | État |
|---|---|---|
| v0.1 | Simulateur complet : allocation, fiscalité 2026, immobilier, Monte-Carlo, retraite, fiches | Terminé |
| v0.2 | Assistant IA contextuel, avec anonymisation stricte avant tout appel cloud | Terminé |
| v0.3 | Partage de scénarios par URL, sans serveur | Terminé |
| v0.4 | Déploiement Cloudflare : Worker et assets, PWA installable, CSP stricte, bibliothèques hébergées localement | Terminé (version actuelle) |

Depuis : comparaison de scénarios, analyse de sensibilité, import de relevés (CSV, Excel, OFX) et explication de
chaque conseil. Pour la suite : les barèmes 2027, dès la publication des lois au Journal officiel.

## Licence

Distribué sous licence [MIT](LICENSE).
