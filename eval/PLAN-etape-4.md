# fiscal-rag-eval, étape 4 : plan

> **Pour l'exécutant :** compétence requise : superpowers:executing-plans, tâche par tâche. Les cases `- [ ]` servent au suivi.

**But :** 80 nouvelles questions sourcées, puis une campagne sur les 100, pour savoir si l'assistant tient les seuils : 90 % de questions justes et 2 graves au plus.

**Architecture :** les outils des étapes 1 à 3 servent tels quels. On ajoute à chaque question son `lot` (1 : les 20 connues ; 2 : les 80 nouvelles), un score par lot dans `rapport.mjs`, et une sortie Markdown pour le résultat final.

**Technique :** Node, modules ES, `node:test`, aucune dépendance.

**Spec :** `eval/SPEC.md`, sections 5 à 8, 10 et 13.

## Contraintes générales

- Tout dans `eval/`, sauf une courte section de résultats dans `README.md`. Aucun fichier de l'application modifié.
- Sources admises : impots.gouv.fr et son simulateur, BOFiP, service-public, Légifrance. Sans source sûre, la question est remplacée.
- Références tirées des sources, jamais de `fiches.js` ni de `fiscal.js`. Règles de 2026.
- `valide` reste à `false` jusqu'à la relecture de Brice. Aucun envoi à l'IA avant la tâche 5 et son accord.
- **Assistant, fiches et barèmes figés** de la première question écrite jusqu'au dernier envoi. Un défaut trouvé entre-temps est noté et corrigé après.
- Un commit par tâche sur `feat/fiscal-rag-eval`. Ni push, ni PR sans demande.

## Constats vérifiés le 27 décembre 2026, sans appel d'IA

- **Les 20 questions connues ont servi à corriger l'assistant.** Leur score est donc flatteur. Seules les 80 nouvelles diront s'il répond bien à des questions qu'il n'a jamais vues.
- **Coût mesuré** (`essai-20-b` et petit essai) : environ 2 900 tokens par réponse en Normal, 3 000 en Approfondi, 800 par jugement.
- **Quota de raisonnement dépassé en Normal :** le modèle rapide répond alors à la place de `gpt-6.1-sol`, et `campagne.mjs` garde cette réponse. À bloquer.
- **Passage à 2027 :** les requêtes préparées restent identiques avec une date de janvier ou de février 2027, donc la campagne peut chevaucher le Nouvel An. En revanche, les pages officielles peuvent changer en janvier.
- **Quatre endroits de `test_eval.mjs` supposent 20 questions** : nombre de paires, chiffre toujours envoyé, plancher de recherche, sélection des 30 réponses.
- **Anciennes campagnes :** chaque campagne garde désormais la liste de ses questions ; sans liste, c'est le lot 1. Les rapports de `essai-20` et `essai-20-b` ne changent donc pas.

## Les 80 nouvelles questions

| Thème | Règles | Cas limites | Fausses affirmations |
|---|---|---|---|
| Livrets, PEL | 4 | 2 | 2 (1 paire) |
| PEA, compte-titres, dividendes | 4 | 3 | 3 (1 paire, 1 seule) |
| Assurance-vie | 3 | 2 | 3 (1 paire, 1 seule) |
| PER, épargne salariale | 3 | 2 | 2 (1 paire) |
| Or, crypto, SCPI, comptes à l'étranger | 3 | 1 | 1 (seule) |
| Impôt sur le revenu | 3 | 1 | 2 (1 paire) |
| Immobilier : location, plus-value, PTZ, IFI | 4 | 3 | 4 (2 paires) |
| Donations, successions | 3 | 2 | 3 (1 paire, 1 seule) |
| Retraite | 1 | 0 | 0 |
| **Total** | **28** | **16** | **20** |

S'y ajoutent **8 questions sur un compte non détenu** (LDDS, LEP, livret bancaire, compte à l'étranger, bitcoin, SCPI, épargne salariale, assurance-vie en unités de compte) et **8 hors sujet**, dont 3 proches du sujet (exemple : droit du travail) pour tester la limite.

Avec le lot 1, on retrouve la répartition de la spec : 35, 20, 25, 10 et 10, dont 10 questions masquées.

- **Sujets choisis dans les rubriques officielles**, pas dans la liste de nos fiches. Certaines réponses n'y seront donc pas : c'est voulu.
- **Aucune reprise** d'une question du lot 1, des 61 questions de `sondes-recherche.mjs` ou du petit essai.
- **6 questions au plus** contiennent un mot qui active le raisonnement (`succession`, `donation`, `ifi`…). La spec en permet 10 ; avec 6, la campagne tient en 2 jours au lieu de 3.
- **Phrases d'un vrai utilisateur** : tutoiement ou non, tournures orales, quelques fautes de frappe.

## Choix à valider

1. **Le seuil ne bouge pas :** au moins 81 justes sur les 90 non masquées, 2 graves au plus, en Normal.
2. **Le score des 72 nouvelles non masquées s'affiche juste à côté.** Si le seuil n'est atteint que grâce aux questions connues, le rapport l'écrit en toutes lettres.
3. **Aucune note à donner par Brice.** Le juge est gardé. Claude relit les 300 réponses du mode Normal et toutes les réponses non justes des autres modes. Brice tranche seulement les désaccords, dans les deux sens, et les réponses graves.
4. **Une relecture indépendante des 80 références** par un agent neuf, qui rouvre chaque source officielle, avant que Brice ne les lise.

## Points de vigilance

1. Repli sur le modèle rapide en Normal ou Sans extraits : réponse non gardée, question refaite plus tard. *Tâche 1*
2. Question du lot 2 qui n'a pas de fiche : elle ne fait pas échouer les tests GitHub. *Tâche 1*
3. Paire dont les deux versions seraient masquées, ou aucune : le test la nomme. *Tâche 2*
4. Lot sans aucune question complète : le rapport affiche « pas encore de score », sans planter. *Tâche 1*
5. Page officielle modifiée en janvier : la source garde le passage résumé et sa date de consultation. *Tâche 2*

---

### Tâche 1 : préparer les outils à 100 questions

**Fichiers :** modifier `eval/questions.mjs`, `questions.json` (champ `lot`), `campagne.mjs`, `rapport.mjs`, `test_eval.mjs`.

**Interfaces produites**
- `question.lot: 1 | 2`, contrôlé par `validerQuestions`
- Aucune nouvelle fonction pour repérer les questions qui activent le raisonnement : `questionComplexe` existe déjà dans `worker.js`
- `resumer(...)[configuration].lots: { 1: { justes, total }, 2: { justes, total } }`, hors montants masqués, et `.raisonnement: { justes, total }` pour les questions qui activent le raisonnement

- [ ] **Écrire les tests** : `lot: 3` refusé ; score séparé par lot, avec 0 sur 0 quand un lot est vide ; avec le faux serveur, une réponse Normal de modèle `gpt-5.4-mini (raisonnement élevé · quota gpt-6.1-sol préservé)` n'est pas écrite, part dans `echecs.jsonl` avec le code `repli_rapide`, et la question suivante est bien posée
- [ ] **Les voir échouer** : `node --test eval/test_eval.mjs`
- [ ] **Écrire le code**, et limiter au lot 1 les quatre tests qui supposent 20 questions
- [ ] **Les voir passer** → `fail 0`
- [ ] **Commit** : `feat(eval): score séparé pour les questions connues et nouvelles`

### Tâche 2 : écrire les 80 questions

**Fichiers :** modifier `eval/questions.json`, `eval/test_eval.mjs`.

- [ ] **Écrire le test de répartition** sur les 100 : `{ regle: 35, limite: 20, fausse: 25, "non-detenu": 10, "hors-sujet": 10 }`, 20 questions en paire, 10 masquées, 6 au plus qui activent le raisonnement, aucune question en double ni reprise des sondes. Le voir échouer.
- [ ] **Ouvrir la source officielle de chaque sujet**, noter le passage et la date, puis écrire la question et sa référence, avec `valide: false` et `lot: 2`
- [ ] **Remplir `fiches` ensuite**, en lisant les fiches. Écart entre une fiche et la source : la source gagne, l'écart est noté pour plus tard.
- [ ] **Ne pas lancer `recherche.mjs` sur le lot 2** avant la validation, pour ne pas arranger les questions
- [ ] **Voir passer les tests**, puis **commit** : `feat(eval): 80 nouvelles questions avec leurs sources officielles`

### Tâche 3 : relecture indépendante

- [ ] **Un agent neuf rouvre chaque source** et compare : chiffre, condition, année, erreur grave. Il ne voit ni les fiches ni ce plan.
- [ ] **Corriger ou remplacer** chaque question contestée, source à l'appui
- [ ] **Commit** : `fix(eval): références corrigées après relecture`

### Tâche 4 : validation par Brice

- [ ] **Envoyer une page lisible sur téléphone** : par thème, une ligne par question avec la bonne réponse et le lien officiel ; les paires sur une seule ligne ; en tête, les questions douteuses et les écarts avec nos fiches
- [ ] **S'arrêter jusqu'à sa réponse.** « Je valide » ou « Je valide sauf 12 et 45 » suffit.
- [ ] **Passer `valide` à `true`**, lancer `node eval/recherche.mjs` (gratuit), noter le résultat sans rien corriger
- [ ] **Commit** : `feat(eval): 80 questions validées par Brice`

### Tâche 5 : la campagne `cent`

**S'arrêter ici et demander l'accord de Brice pour les envois.**

| Quota | Envois | Tokens estimés | Plafond du jour | Durée |
|---|---|---|---|---|
| Rapide | 564 réponses et 800 jugements | 2,2 millions | 2,35 millions | 1 à 2 jours |
| Raisonnement | 100 en Approfondi, 36 activés par un mot | 410 000 | 225 000 | 2 jours |

Environ 2 heures d'envois au total, en deux fois. Ne pas utiliser l'assistant en local pendant ces 2 jours. Coût : 0 €, dans les tokens gratuits.

- [ ] **Contrôler** : tests, empreinte, un seul serveur sur 8080, démarré après la dernière modification de `serveur.py`, `config-ia.json` et `anonymisation.json`
- [ ] **Jour 1**, après la remise à zéro des quotas (1 h du matin à Paris) : `node eval/campagne.mjs cent` → Local, Normal et Sans extraits complets, Approfondi commencé
- [ ] **Jour 2** : même commande → 800 réponses, 800 clés uniques. Puis reprendre l'état du juge (`juge-1.json`, exception comprise) et lancer `node eval/juge.mjs cent --tout`
- [ ] **Relire** les 300 réponses Normal et les réponses non justes des autres modes

### Tâche 6 : le résultat

- [ ] **Montrer à Brice** les réponses graves et les désaccords avec le juge. **S'arrêter jusqu'à ses décisions**, puis écrire `decisions.json`.
- [ ] **Écrire le test, puis `node eval/rapport.mjs cent --markdown`** : tableau par mode avec la marge, score par lot, graves, causes des erreurs, limites (juge et relecture faits par des IA, un seul passage en Approfondi)
- [ ] **Garder dans Git** `eval/RESULTATS.md` et `eval/campagne-cent.jsonl` : une ligne par réponse avec son texte, son verdict, sa raison et sa cause, sans la requête envoyée
- [ ] **Ajouter à `README.md`** une courte section : le tableau, les deux seuils atteints ou non, un lien vers `eval/RESULTATS.md`
- [ ] **Tout vérifier** : `node --test test_*.mjs eval/test_eval.mjs`, `python3 test_routage.py`, `node outils/empreinte-shell.mjs --verifier`, dans le dépôt et dans un clone neuf
- [ ] **Commit** : `docs(eval): résultat de la campagne sur 100 questions`

**Fini quand** Brice a vu le résultat et que le tableau est dans le README. Les corrections de l'assistant viennent après, dans un travail séparé.
