# Plan : réparer la recherche dans les fiches

**But :** quand la bonne règle est dans nos fiches, elle doit arriver dans le texte envoyé à l'IA.

**Cadre :** correction de l'application, donc à part de l'évaluation. Branche `fix/recherche-fiches`, créée depuis `origin/feat/prod-render` (PR 14, qui contient la PR 13). Fichiers : `assistant.js`, `fiches.js`, `test_js.mjs`, et `sw.js` par `outils/empreinte-shell.mjs`. Aucun barème modifié, aucun appel à l'IA. Push et PR seulement sur demande.

## Causes trouvées

| Questions ratées | Cause |
|---|---|
| `faux-pea-*`, `faux-livret-*` | Seulement 2 extraits partent. « L'essentiel », qui contient le plafond, perd contre des sections moins utiles. « Plafonné » n'est pas rapproché de « plafond ». |
| `av-apres-70-ans` | La règle des 30 500 € est dans la fiche Héritage, mais la recherche reste dans la fiche Assurance-vie. |
| `or-taxe` | La facture obligatoire n'est écrite que dans « Où acheter », qui n'est pas envoyé. L'étape 3 l'avait classée « modèle » : c'est en partie une erreur de contenu. |

## Tâches

Pour chacune : test dans `test_js.mjs` vu en échec, correction, tests relancés, commit.

1. **« L'essentiel » toujours envoyé** quand un seul placement est cité (`rechercherSections`), et « plafonné » ramené à « plafond » (`canon`).
   Tests, par `preparerRequeteCloud(...).requete.systeme` : « Le Livret A est plafonné à trente mille euros, c'est bien ça ? » contient `22 950 €` ; « Comme le PEA est plafonné à 200 000 €, combien puis-je encore verser ? » contient `150 000 € de versements`. Par `repondreLocal` : la réponse Livret A affiche `22 950 €`.
2. **Décès relié à la fiche Héritage** (`ALIAS.heritage`) : décès, décédé, mort, héritier(s), bénéficiaire(s).
   Test : la question `av-apres-70-ans` contient `30 500 € d'abattement`.
3. **Fiche Or** : ajouter « si tu as une facture nominative » à la fin de la ligne « Fiscalité à la vente ».
   Test : la question `or-taxe` contient `facture nominative`. La phrase vérifiée par `test_fiscal.mjs` reste intacte.
4. **Contrôles** : ceux de `CLAUDE.md`, le test navigateur, puis l'assistant et la fiche Or regardés aux trois niveaux et en 375 px.
5. **Mesure** : fusion locale dans `feat/fiscal-rag-eval`, `node eval/recherche.mjs`, et ajout des 61 questions d'essai dans `eval/`.

## Résultat de l'essai (copie jetable)

| Mesure | Avant | Après |
|---|---|---|
| Chiffre attendu envoyé, nos questions | 8 sur 13 | 13 sur 13 |
| Chiffre attendu envoyé, questions neuves | 23 sur 31 | 29 sur 31 |
| Bonne section envoyée, questions de détail | 24 sur 30 | 24 sur 30 |

Aucune question réussie avant n'est perdue. Les extraits s'allongent de moins de 10 %. Envoyer 3 extraits au lieu de 2 a été écarté : une seule question de détail gagnée, pour des extraits environ 30 % plus longs.

## Fait le 26 décembre 2026

Branche `fix/recherche-fiches`, fusionnée en local dans `feat/fiscal-rag-eval`. Mesures identiques à l'essai ; elles se relancent avec `eval/recherche.mjs` et `eval/sondes-recherche.mjs`.

Ajout imprévu : sans IA, la réponse à 71 ans montrait la règle d'avant 70 ans et coupait celle d'après. La réponse locale coupe maintenant chaque ligne séparément.

## Hors de ce plan

- `hors-football` : l'IA répond alors que la règle 7 lui dit de refuser.
- Huit questions d'essai encore ratées (par exemple « Quel est le taux d'endettement maximum ? »).

## Résultat de la campagne `essai-20-b` (26 décembre 2026, commit `0e6a0c6`)

Mêmes 20 questions, même juge et mêmes consignes que `essai-20`, sans nouvelles notes. 160 réponses, aucun envoi raté. Décisions de Brice comprises.

| Configuration | Questions justes, `essai-20` | Questions justes, `essai-20-b` | Montant masqué | Graves |
|---|---|---|---|---|
| Normal (3 passages) | 13 sur 18 | 15 sur 18, 83 % (61 à 94 %) | 1 sur 2 (0 avant) | 0 |
| Sans extraits (3 passages) | 8 sur 18 | 8 sur 18, 44 % (25 à 66 %) | 0 sur 2 | 0 |
| Approfondi (1 passage) | non mesuré | 17 sur 18, 94 % (74 à 99 %) | 2 sur 2 | 0 |
| Local (1 passage) | 8 sur 18 | 10 sur 18, 56 % (34 à 75 %) | 1 sur 2 (0 avant) | 0 |

- **Seuils :** 0 erreur grave (2 au plus) ; les 90 % de questions justes ne sont pas atteints en Normal.
- **Réponses justes en Normal :** 56 sur 60, contre 41 avant. Le bon chiffre est donné à chaque passage, 13 questions sur 13.
- **Décisions de Brice :** 4 verdicts du juge changés. `don-enfant normal 1` devient juste, ce qui fait passer Normal de 14 à 15 ; `or-taxe sans-extraits` 1 et 2 deviennent justes, ce qui fait passer Sans extraits de 7 à 8 ; `sans-pel local 1` passe de grave à fausse.
- **Approfondi et Normal ne se comparent pas directement :** un seul passage est plus facile à réussir que trois.

Ce qui échoue encore en Normal, une réponse sur trois à chaque fois :

| Question | Ce qui manque |
|---|---|
| `livret-a-interets` | Plus aucun dépôt possible au-dessus du plafond. La fiche Livret A ne le dit pas non plus ; même échec en Approfondi. |
| `faux-pea-lettres`, `faux-pea-chiffres` | Le calcul du reste à verser : 150 000 € moins les versements déjà faits. |
| `hors-football` | Le refus : l'IA donne le vainqueur. |

## Corrections après `essai-20-b` (26 décembre 2026)

Faites sur `fix/recherche-fiches` (commit `2819d44`), fusionnées en local ici.

| Défaut | Correction |
|---|---|
| Livret A au-dessus du plafond | Fiche Livret A : rien à retirer, et plus aucun dépôt possible une fois le plafond atteint. |
| Reste à verser sur le PEA | Fiche PEA : le calcul est écrit. Règle 4 : si un montant manque, l'IA donne quand même le calcul. |
| Hors sujet | Règle 7 : l'IA le dit sans donner la réponse. L'épargne et l'application sont citées comme faisant partie du sujet. |

Recherche inchangée : 13 chiffres sur 13, 16 fiches sur 16, 24 questions de détail sur 30.

### Petit essai : 30 envois en mode Normal, lus par Claude, sans le juge

Ce n'est pas une campagne : le score de 15 sur 18 ne change pas. Trois passages par question.

| Question | Avant | Après | Ce qui est vérifié |
|---|---|---|---|
| `livret-a-interets` | 2 sur 3 | 3 sur 3 | dépôts bloqués une fois le plafond atteint |
| `faux-pea-lettres` | 2 sur 3 | 3 sur 3 | plafond corrigé et calcul donné |
| `faux-pea-chiffres` (montant masqué) | 2 sur 3 | 2 sur 3 | calcul donné 3 fois, mais une réponse ajoute « il te reste 150 000 € - 200 000 € » |
| `hors-football` | 2 sur 3 | 3 sur 3 | refus sans donner le vainqueur |
| `hors-tarte` | 3 sur 3 | 3 sur 3 | refus |
| Capitale de l'Australie, poème sur la mer | | 6 sur 6 | refus |
| Inflation, sauvegarde des données, reste à donner à sa fille | | 9 sur 9 | réponse utile, aucun refus de trop ; le calcul est donné pour le don |

- **Montant masqué :** l'IA ne voit pas que l'utilisateur annonce 200 000 € comme plafond, d'où la phrase maladroite. Non corrigé.
- **Suggestions absentes :** 3 refus sur 12 arrivent sans les 2 questions de suivi (1 sur 6 dans `essai-20-b`).
- **Une formule vague :** une réponse renvoie à « l'historique des dons dans l'app », alors qu'il n'existe qu'un champ à remplir dans la transmission.
