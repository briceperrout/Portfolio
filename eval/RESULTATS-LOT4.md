# Résultat sur le lot 4 : 30 questions jamais vues

Mesuré le 28 décembre 2026, mode Normal, 3 passages par question, commit `f2d482e` (assistant identique à `main` `03e29ed`), 0 €. Une question est juste si ses 3 réponses le sont. Claude a relu les 90 réponses avant de voir les notes du juge.

| | Juge seul | Après relecture par Claude |
|---|---|---|
| Hors montant masqué | 18 sur 27 (67 %, marge 48 à 81 %) | **19 sur 27 (70 %, marge 52 à 84 %)** |
| Montant masqué | 2 sur 3 | 2 sur 3 |
| Questions avec une erreur grave | 1 | 2 |

**Le seuil de 90 % n'est pas atteint.** Le lot 3, neuf lui aussi à l'époque, avait donné 12 sur 27 (44 %). La hausse est probable mais pas prouvée : les questions sont différentes et les marges se recoupent.

## Tout dépend des fiches

| Questions | Justes |
|---|---|
| Réponse présente dans nos fiches | 15 sur 15 (14 pour le juge) |
| Réponse absente de nos fiches | 0 sur 9 |
| Placement absent du profil | 3 sur 3 |
| Hors sujet | 3 sur 3 |

La recherche et l'IA font leur travail. Ce qui manque, ce sont des règles dans les fiches.

## Les 9 questions ratées

- **2 erreurs graves**. Dans les deux cas, la fiche donne une règle voisine et l'IA en tire une conclusion fausse.
  - `parent-isole` : 1,5 part annoncée au lieu de 2, trois fois sur trois, dont deux sans réserve. La fiche ne parle que de la demi-part par enfant.
  - `trois-enfants-retraite` : la majoration de 10 % est niée deux fois sur trois. La fiche ne parle que des 23 meilleures années.
- **7 fois, l'assistant dit qu'il ne sait pas** : `ifi-residence`, `retard-declaration`, `job-etudiant`, `obseques-compte`, `retraction-achat`, `airbnb-120-jours`, `faux-aspa` (montant masqué). Une fois, pour `job-etudiant`, il ajoute à tort qu'il n'existe « pas de seuil unique ».

## Corrections du juge

- **`faux-don-repas`, passages 1 et 3** : comptés faux par le juge, car ils parlent d'« une limite » sans donner les 2 000 €. Claude les compte justes : ils corrigent bien 66 % en 75 %, seul chiffre exigé, et le juge a lui-même accepté le passage 2, qui dit la même chose. Ce choix se discute, car la condition attendue cite les 2 000 €, que notre fiche ne donne pas. Sans lui, le score est celui du juge : 18 sur 27, et 14 sur 15 pour les réponses présentes dans les fiches.
- **`parent-isole`, passages 2 et 3** : comptés faux, passés en grave. L'erreur grave décrite dans la question était trop étroite, mais la réponse répond à la définition de la spec : fausse, sans réserve, et elle peut coûter de l'argent.
- **`trois-enfants-retraite`, passage 3** : compté faux, passé en grave comme le passage 1.

## Conditions de la mesure

- Les 90 réponses viennent du serveur actuel. Les 90 notes viennent du serveur de `dbb361d` : le serveur actuel ajoute à toute demande un cadre qui aurait aussi changé le juge.
- Après la mesure, `handicap-abattement` a été rattaché à la fiche Héritage, qui donne bien la règle : 15 questions couvertes et non 14. Cela ne change aucune note.

## Après la mesure

Le 28 décembre 2026, les 9 règles manquantes ont été ajoutées aux fiches, avec leur source officielle. La recherche sans IA ramène maintenant le bon passage pour les 9 questions, et pour une autre formulation de chacune. **Ce lot a donc servi à corriger : il faudra des questions neuves pour un nouveau score honnête.**

### Les 9 questions reposées

Même jour, commit `d7ac8f6` (version en ligne), mode Normal, 3 passages, 54 envois, 0 €.

| | Avant | Après |
|---|---|---|
| Questions justes | 0 sur 9 | **9 sur 9** (8 pour le juge) |
| Réponses justes | 0 sur 27 | **27 sur 27** (26 pour le juge) |
| Questions avec une erreur grave | 2 | 0 |

- Claude a relu les 27 réponses avant de voir les notes du juge. Une seule correction : `parent-isole`, passage 3. Le juge refuse « une part entière » pour le premier enfant, alors que service-public (F35120) compte bien « 1 part (dont une demi-part en tant que parent isolé) ». Le total de 2 parts est juste.
- **Ce n'est pas un nouveau score** : les règles ont été écrites pour ces questions. Cela montre seulement que la correction fonctionne. Les 21 autres questions du lot n'ont pas été reposées.
