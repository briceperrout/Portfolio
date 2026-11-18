<div align="center">

<img src="favicon.svg" alt="Logo Plan Patrimoine" width="72" height="72">

# Plan Patrimoine

**Simulateur patrimonial, fiscal, immobilier et retraite pour les épargnants français.**
*Local-first · Privacy-by-design · Zéro dépendance.*

![Version](https://img.shields.io/badge/version-0.4.0-1d5c48)
![Licence MIT](https://img.shields.io/badge/licence-MIT-blue)
![JavaScript ES Modules](https://img.shields.io/badge/JavaScript-ES%20Modules-f7df1e?logo=javascript&logoColor=black)
![Python 3](https://img.shields.io/badge/Python-3-3776ab?logo=python&logoColor=white)
![Zéro dépendance](https://img.shields.io/badge/d%C3%A9pendances-0-success)
![Fiscalité](https://img.shields.io/badge/fiscalit%C3%A9-France%202026-e63946)

</div>

---

## Présentation & vision

**Plan Patrimoine** aide un épargnant français à répondre, chiffres à l'appui, à des questions concrètes :
*Comment répartir mon capital entre PEA, assurance-vie, PER, livrets et immobilier ? Que change l'impôt sur mes arbitrages ? Puis-je acheter ma résidence principale ou investir en locatif ? À quel âge et avec quel revenu pourrai-je partir à la retraite ?*

L'application est pensée selon trois principes :

- **Local-first** : tous les calculs s'exécutent dans votre navigateur. Aucune donnée patrimoniale n'est envoyée à un serveur, sauf si vous activez explicitement l'assistant OpenAI (voir ci-dessous) : il n'envoie alors qu'un profil *anonymisé* (pourcentages et ratios) et votre question, dont les montants sont remplacés par des jetons résolus dans le navigateur et dont les noms, adresses, IBAN, e-mails et établissements sont masqués, puis vérifiés une seconde fois côté serveur. Les règles et leurs limites connues sont testées sur un corpus (`test_anonymisation.json`) : l'anonymisation réduit le risque, elle ne peut pas le supprimer totalement.
- **Privacy-by-design** : un *mode discrétion* masque les montants d'un raccourci clavier, utile en partage d'écran.
- **Transparence** : calculs déterministes et lisibles, sources et dates de vérification affichées dans les fiches.

> ⚠️ Plan Patrimoine est un outil pédagogique de simulation. Il ne constitue ni un conseil en investissement, ni un conseil fiscal personnalisé.

## Fonctionnalités principales

| Domaine | Ce que l'application fait | Module |
|---|---|---|
| **Allocation d'actifs** | Répartition cible par paliers de patrimoine et profil de risque, rééquilibrage entre enveloppes (PEA, CTO, AV, PER, livrets) | `plan.js`, `moteur.js` |
| **Fiscalité France 2026** | Barème progressif de l'IR, décote, quotient familial, décomposition du salaire, taux marginal, plus-values immobilières | `fiscal.js` |
| **Évolution fiscale** | Scénarios de réforme (prélèvements sociaux, PEA, assurance-vie, PER…) comparés au régime actuel | `evolution-fiscale.js` |
| **Résidence principale** | Capacité d'emprunt, endettement, diagnostic d'achat, PTZ | `moteur.js` |
| **Immobilier locatif** | Prix et loyers au m² (DVF, ~35 000 communes), cash-flow, échéancier d'emprunt, micro-foncier / réel, plus-value | `immobilier.js`, `locatif.js` |
| **Trajectoire Monte-Carlo** | Projection long terme probabiliste, backtest sur les crises de 2000, 2008 et 2022, suivi vs trajectoire de référence | `projection.js` |
| **Retraite publique** | Estimation des droits (régime de base + complémentaire), âge de départ, trimestres, décote/surcote | `pension.js` |
| **Épargne salariale** | Barèmes d'abondement PEE / PERECO des grandes entreprises, offres d'actions, primes | `entreprises.js` |
| **Calendrier patrimonial** | Échéancier des rendez-vous financiers et fiscaux, export `.csv` | `calendrier.js` |
| **Bilan** | Bilan patrimonial imprimable / exportable en HTML | `recap.js` |
| **Base pédagogique** | Fiches thématiques sourcées et datées + infobulles automatiques du lexique financier | `fiches.js`, `lexique.js` |
| **Confort** | Thème clair / sombre, mode discrétion (`Alt+H`, `⌥+H` sur Mac), export / import de vos données (`.json`) | `app.js`, `index.html` |

## Niveaux de lecture

Trois niveaux règlent la quantité de détails affichés. Ils ne changent que l'affichage.

| Niveau | Ce que tu vois |
|---|---|
| **Débutant** | L'essentiel : 4 placements regroupés (livrets, assurance-vie, bourse, autres) avec répartition prudente automatique, un plan du mois en 3 actions, « Mon avenir en 3 chiffres », une retraite à 2 réglages avec verdict, et un parcours de 6 fiches « Par où commencer ». Onglets renommés : Ma situation, Mon plan du mois, Mon avenir, Ma retraite. |
| **Intermédiaire** | Le détail des comptes, des impôts, de l'employeur et du foyer, plus l'onglet Suivi. Onglets : Mon profil, Rééquilibrage, Trajectoire, Retraite. |
| **Avancé** | Tous les outils : indépendants, locatif, PTZ, crises historiques, scénarios fiscaux, onglet Mon plan. |

- **Changer de niveau :** sélecteur « Débutant / Intermédiaire / Avancé » en haut de la page, à tout moment. Un écran de choix s'affiche au premier lancement (Avancé présélectionné si des données existent déjà, Débutant sinon) ; la Découverte en 60 s applique Débutant si aucun niveau n'a encore été choisi. Le niveau est mémorisé par appareil, jamais synchronisé.
- **Ce qui ne change jamais :** les calculs, le profil enregistré, les résultats et le bilan imprimable (complet, avec le niveau d'affichage en en-tête). Un champ masqué garde sa valeur ; un badge « réglages avancés actifs » signale ceux qui influencent le plan sans être visibles. Toutes les fiches restent accessibles à tous les niveaux.
- **Assistant IA :** il adapte son ton au niveau (vocabulaire simple et 120 mots maximum en débutant, réponses plus techniques en avancé) ; seul le style change, jamais les règles ni les données envoyées.
- **Ajouter un bloc d'interface :** il doit déclarer `data-min="intermediaire"` ou `data-min="avance"` (ou `data-seul="debutant"`) et figurer dans `MATRICE` de `niveaux.js` ; `node test_niveaux.mjs` vérifie la cohérence avec `index.html` et l'invariance des calculs.

## Architecture technique

```text
Portfolio_Project/
├── index.html            # Structure, onglets, styles (clair/sombre) et point d'entrée
├── favicon.svg           # Icône de l'application
├── manifest.json         # Manifeste PWA (nom, couleurs, icônes)
├── service-worker.js     # Cache hors-ligne (SWR), /api/* jamais intercepté
├── icons/                # Icônes PWA (SVG, 192/512, maskable, apple-touch)
├── app.js                # UI : état global, événements, rendu DOM, exports, mode discrétion
│
├── moteur.js             # Cœur de calcul : capacité d'épargne, prêts, PTZ, enveloppes
├── fiscal.js             # IR 2026, décote, quotient familial, décomposition salariale
├── evolution-fiscale.js  # Scénarios de réforme fiscale
├── plan.js               # Paramètres du plan : paliers et allocation cible
├── projection.js         # Monte-Carlo, crises historiques, trajectoire
├── pension.js            # Droits à la retraite (base + complémentaire)
├── locatif.js            # Cash-flow locatif, emprunt, régimes fiscaux
├── immobilier.js         # Recherche de communes et estimation DVF
├── entreprises.js        # Abondement PEE / PERECO
├── calendrier.js         # Échéancier et export CSV
├── recap.js              # Génération du bilan
├── fiches.js · lexique.js# Contenu pédagogique et infobulles
│
├── prix-m2.json          # Références DVF et loyers (~35 000 communes)
├── assistant.js          # Assistant : RAG léger sur les fiches, profil anonymisé, repli local, widget
├── anonymisation.js      # Anonymisation avant envoi au cloud (règles uniques : anonymisation.json)
├── serveur.py            # Serveur local (stdlib Python) : fichiers statiques + relais /api/chat vers OpenAI
├── worker.js             # Relais équivalent pour Cloudflare Workers (production) + route /api/sync (KV)
├── sync.js               # Synchronisation multi-appareils chiffrée de bout en bout (WebCrypto AES-GCM + PBKDF2)
├── wrangler.toml         # Déploiement Cloudflare (Worker + fichiers statiques)
├── _headers              # Content Security Policy et en-têtes de sécurité (production)
├── .assetsignore         # Fichiers jamais publiés (secrets, sources serveur, tests)
├── .env.example          # Variables d'environnement documentées (aucun secret)
├── LICENSE               # MIT
└── CLAUDE.md             # Conventions techniques du dépôt
```

**Pourquoi « zéro dépendance / Vanilla JS ES Modules » ?**

- **Performance** : pas de bundle, pas de framework à hydrater. Le navigateur charge uniquement les modules nécessaires, nativement.
- **Maintenabilité** : aucun `node_modules`, aucune chaîne de build qui vieillit. Le projet s'ouvre et se lit tel quel, dans cinq ans comme aujourd'hui.
- **Confiance** : pour une application qui manipule des données patrimoniales, une surface de code réduite et auditable (aucune bibliothèque tierce dans les calculs) est un atout.
- **Séparation nette** : les modules métier (`moteur.js`, `fiscal.js`, `projection.js`…) sont des fonctions pures *entrée → sortie*, testables isolément. Seul `app.js` touche au DOM.
- **Déploiement trivial** : l'application tourne en site statique pur (par exemple Cloudflare Pages) ou via le petit serveur Python fourni.

## Installation & lancement en local

Prérequis : **Git** et **Python 3** (aucun autre outil, aucune installation de paquet).

```bash
git clone https://github.com/briceperrout/Portfolio.git && cd Portfolio
python3 serveur.py 8080
```

Ouvrez ensuite **<http://localhost:8080>** dans votre navigateur.

> Les modules ES et le chargement de `prix-m2.json` nécessitent un serveur HTTP : l'ouverture directe de `index.html` (`file://`) ne fonctionne pas. Le serveur écoute uniquement sur `127.0.0.1`.

### Assistant IA (optionnel)

Le bouton **💬 Une question ?** ouvre un assistant qui répond à partir des fiches et de votre plan. Sans configuration, il fonctionne en **mode local** : aucune donnée ne quitte le navigateur.

Pour activer les réponses OpenAI : copiez `.env.example` vers `.env` (ignoré par Git), renseignez `OPENAI_API_KEY`, relancez `python3 serveur.py`, puis acceptez l'envoi anonymisé dans le panneau de l'assistant. La clé reste côté serveur ; elle n'est jamais envoyée au navigateur. En production, `worker.js` joue le même rôle (secrets Cloudflare). Si le serveur ou la clé manque, l'assistant retombe automatiquement sur le mode local.

### Installation (PWA) et hors-ligne

Servie en HTTPS (Cloudflare Pages) ou sur `localhost`, l'application est installable : Dock (Safari/Chrome sur macOS), écran d'accueil (iOS : Partager → « Sur l'écran d'accueil »), Android et Windows. Après la première visite, les simulateurs, graphiques et fiches fonctionnent **sans réseau** ; seul l'assistant IA en ligne est suspendu (un bandeau l'indique et l'assistant répond alors en mode local). `prix-m2.json` est mis en cache à la première estimation immobilière.

> **À chaque déploiement** qui modifie un fichier du shell (HTML, JS, icônes), incrémentez `CACHE_VERSION` dans `service-worker.js` : l'ancien cache est purgé à l'activation.

### Déploiement permanent (Cloudflare) et synchronisation

Un seul déploiement sert le site **et** `/api/*` (même origine : pas de CORS) sur une URL HTTPS fixe, avec la clé OpenAI uniquement côté Cloudflare.

```bash
npx wrangler login
npx wrangler secret put OPENAI_API_KEY        # la clé reste chez Cloudflare, jamais dans le dépôt
npx wrangler deploy                           # → https://plan-patrimoine.<votre-sous-domaine>.workers.dev
```

- `.assetsignore` exclut du déploiement `.env`, `worker.js`, `serveur.py`, les tests, `Prompt/` et `CLAUDE.md` : **tout ce qui n'y figure pas est public**.
- `_headers` applique une CSP stricte (`default-src 'self'`) ; seules les polices Google Fonts (`fonts.googleapis.com`, `fonts.gstatic.com`) sont autorisées en dehors de l'origine.
- Facultatif : `TURNSTILE_SECRET_KEY` (`wrangler secret put`) et, pour deux domaines distincts, `ALLOWED_ORIGIN` dans `wrangler.toml`.
- Après chaque déploiement qui modifie le shell, incrémentez `CACHE_VERSION` (`service-worker.js`).

**Synchronisation entre appareils (facultative)** : panneau « Synchroniser mes appareils » (onglet Mon profil). Les profils enregistrés, relevés de suivi et scénarios sont **chiffrés dans le navigateur** (AES-GCM 256 bits, clé dérivée par PBKDF2 de `code + PIN`) avant l'envoi : le serveur ne stocke qu'un blob illisible, rangé sous un hash du code. Le lien `…/#sync=CODE` met le code dans le fragment d'URL (jamais transmis au serveur ; retiré de la barre d'adresse à l'ouverture). Pour l'activer en production :

```bash
npx wrangler kv namespace create SYNC_KV      # puis décommenter le bloc [[kv_namespaces]] de wrangler.toml avec l'id obtenu
npx wrangler deploy
```

Sans ce namespace, `/api/sync` répond 503 et l'application reste 100 % locale. En local, `python3 serveur.py` offre la même route avec un stockage dans `.sync_local/` (ignoré par Git). Limites assumées : les suppressions de fiches ne se propagent pas entre appareils ; KV est à cohérence éventuelle (la fusion côté client rattrape les écritures simultanées) ; qui possède le lien possède les données, il ne faut l'envoyer qu'à soi-même. Posez une règle de *rate limiting* Cloudflare sur `/api/*` pour un plafond strict.

## Confidentialité

- Vos saisies restent dans le navigateur (`localStorage`) ; vos exports `.json` sont à vous et ignorés par Git (voir `.gitignore`).
- La synchronisation est optionnelle et chiffrée de bout en bout : sans activation, rien ne quitte le navigateur ; une fois activée, le serveur ne voit que des données chiffrées.
- Aucune clé API n'est présente dans le code. Les clés futures resteront strictement côté serveur.

## Feuille de route

| Version | Objectif |
|---|---|
| **v0.1.0** *(actuelle)* | Simulateur complet : allocation, fiscalité 2026, immobilier, Monte-Carlo, retraite, fiches |
| **v0.2** | **Assistant IA contextuel** : questions en langage naturel sur votre plan, avec anonymisation stricte avant tout appel cloud (pourcentages, tickers et types d'enveloppes uniquement) |
| **v0.3** | **Partage de scénarios par URL** : un scénario encodé et compressé dans le lien, sans serveur |
| **v0.4** | **Déploiement Cloudflare** : Pages + Worker, PWA installable, Content Security Policy stricte et bibliothèques hébergées localement |

## Licence

Distribué sous licence [MIT](LICENSE).
