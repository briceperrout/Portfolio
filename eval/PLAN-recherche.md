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
- Le vrai score de l'IA : il faudra une nouvelle campagne, avec l'accord de Brice.
