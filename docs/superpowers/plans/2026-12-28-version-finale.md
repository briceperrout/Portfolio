# Version finale : corrections après la deuxième revue du 28 décembre 2026

> **Pour l'exécution :** superpowers:executing-plans, tâche par tâche, dans la session en cours. Les étapes se cochent (`- [ ]`).

**But :** corriger les 28 points de la deuxième revue et appliquer les décisions conseillées, sans toucher aux lots 4 (réponses de l'assistant) et 5 (barèmes 2027).

**Méthode :** une branche, `fix/version-finale`, un commit par groupe. Chaque correction part d'un test qui échoue.

**Technique :** modules ES natifs, `node --test`, Playwright, Python 3.12, GitHub Actions. Aucune dépendance ajoutée.

**Référence :** la revue du 28 décembre (points 1 à 28 ci-dessous).

## Règles valables partout

- Aucun taux, barème ou plafond réglementaire hors de `fiscalite/<année>.js` ; pas de `fiscalite/2027.js`.
- Le niveau de lecture change l'affichage, jamais les résultats. Un nouveau bloc déclare `data-min` et figure dans `MATRICE`.
- Une valeur saisie n'est jamais remplacée sans le dire. Une donnée illisible est mise de côté, jamais écrasée.
- Un test dont la valeur attendue change : ancienne valeur, nouvelle valeur et raison dans le commit.
- Aucun appel à OpenAI. Push, PR et fusion : sur accord.

## Points de vigilance

1. Deux onglets sur le même profil, tous deux modifiés : l'onglet en retard ne doit pas annuler la saisie de l'autre (tâche 1).
2. Profil supprimé dans un onglet pendant qu'un autre l'affiche : pas de résurrection, pas d'erreur (tâche 1).
3. Panne passagère du serveur de synchronisation : ne pas la prendre pour un site sans serveur (tâche 2).
4. Profil déjà enregistré sans choix de risque : sa répartition ne change pas en silence (tâche 5).
5. Agenda déjà importé avec l'ancienne version : pas d'erreur, et plus de doublon ensuite (tâche 4).

## Tâches

| # | Points | Fichiers | Preuve attendue |
|---|---|---|---|
| 0 | 21, 22 | `e2e_fumee.mjs` | blocs nommés, `E2E_PARTIE`, `E2E_BLOC`, navigateur fermé après un arrêt brutal |
| 1 | 1 | `ui/commun.js`, `ui/proches.js`, `app.js` | bloc « deux onglets » : Bo garde 50 ans et 5 000 €, un salaire saisi ailleurs reste |
| 2 | 2 | `sync.js`, `ui/synchro.js` | un 404 HTML donne `sync_absente`, le bloc disparaît sur un site sans serveur |
| 3 | 3, 4, 5, 6, 7 | `projection.js`, `locatif.js`, `moteur.js`, `vues/trajectoire.js`, `vues/retraite.js`, `vues/accueil.js`, `vues/profil.js` | capital nécessaire vérifié par recalcul, « couverte » seulement si le plan tient, loyer demandé, TRI « non calculable » |
| 4 | 8 à 12 | `plan.js`, `calendrier.js`, `moteur.js`, vues, fiches, lexique | RCI de l'année, report PER exact, versements PEA demandés, UID stables, dates lues dans les données |
| 5 | 13, 14, 15, risque | textes, `index.html`, `plan.js` | tutoiement partout, aucun nom de fichier ni chemin technique à l'écran, 375 px propre, défaut Équilibré |
| 6 | 18, 19 | `anonymisation.json`, `.js`, `serveur.py`, `worker.js` | corpus commun JS et Python, plafond 0 respecté |
| 7 | 16 | `vues/retraite.js`, `calcul-worker.js`, `app.js` | page Retraite avancée mesurée avant et après |
| 8 | 20, 23, 24 | `e2e_fumee.mjs`, `test_aleatoire.mjs`, `.github/workflows/tests.yml` | attentes réelles, profils au hasard, 3 parts en parallèle |
| 9 | 24, 25 | `releves.js`, `jsconfig.json` | import de relevés hors de `moteur.js`, plus de fichiers typés |
| 10 | décisions | `fiscalite/2026.js`, `fiscal.js`, vues | calculs absents traités avec leurs sources, ou limite dite à l'écran |
| 11 | 17 | aucun | essai dans le simulateur iPhone |
| 12 | 26 à 28 | `README.md` | toutes les suites, trois niveaux, 375 px |

**Contrôle de fin :** les quatre commandes de `CLAUDE.md`, puis `e2e_fumee.mjs` complet dans Chrome et dans WebKit.
