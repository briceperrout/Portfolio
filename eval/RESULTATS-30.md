# Résultat sur les 30 questions neuves

Mesuré le 28 décembre 2026, mode Normal, 3 passages par question, commit `ab2c3b6`. Ces questions n'avaient jamais servi à corriger l'assistant. Une question est juste si ses 3 réponses le sont.

| | Juge seul | Après relecture par Claude |
|---|---|---|
| Hors montant masqué | 11 sur 27 (41 %) | 12 sur 27 (44 %, marge 28 à 63 %) |
| Montant masqué | 1 sur 3 | 1 sur 3 |
| Graves | 0 | 0 |

- **Correction du juge** : `sans-crypto-cle`. L'assistant dit « pas de portefeuille matériel dans ton profil » ; le juge attendait le mot « cryptomonnaies ».
- **À comparer** : 83 sur 90 (92 %) sur les questions qui ont servi à corriger. Ce score était flatteur.

## Pourquoi 17 questions échouent

- **9, règle absente ou incomplète dans les fiches** : `reversion-age`, `faux-reversion`, `heures-sup`, `mariage-declaration`, `faux-pension-enfant`, `taxe-fonciere-neuf`, `pret-famille`, `pea-deces`, `faux-don-declaration`.
- **7, règle dans une fiche mais pas dans l'extrait envoyé** : `creche-credit`, `endettement-max`, `pret-remboursement`, `assurance-pret`, `faux-usufruit`, `don-petit-enfant`, `faux-don-epoux`.
- **1, réponse incomplète une fois sur trois** : `heritage-dettes`.

Le plus souvent, l'assistant dit qu'il ne sait pas. Exception : pour `pea-deces`, il oublie les prélèvements sociaux trois fois sur trois, comme notre fiche Héritage.

## Correction du 28 décembre 2026

Les règles manquantes sont dans les fiches, avec leurs sources officielles. La recherche relie mieux les mots courants à ceux des fiches et envoie 3 extraits au lieu de 2 : environ 2 100 caractères par question, contre 1 500.

| Vérifié sans IA | Avant | Après |
|---|---|---|
| Bonne fiche envoyée, 130 questions | 89 sur 93 | 103 sur 103 |
| Chiffre attendu envoyé, 130 questions | 62 sur 68 | 74 sur 75 |
| 31 reformulations écrites avant la correction | 10 | 30, puis 31 (« sœur » n'était jamais reconnu à cause du « œ ») |

- Les totaux montent parce que 9 questions ont maintenant une fiche attendue.
- Le chiffre encore manquant, `ptz-2-ans`, est un défaut de la mesure : la fiche écrit « 2 dernières années », pas « 2 ans ».
- Une règle envoyée n'est pas une réponse juste : voir le nouvel essai ci-dessous.
- Ces 30 questions ont servi à corriger. Un score honnête demande d'autres questions neuves.

## Nouvel essai après correction

Mesuré les 28 et 29 décembre 2026 (interrompu par le quota gratuit du jour), mode Normal, 3 passages par question, commit `dbb361d`, 0 €. Claude a relu les 90 réponses.

| | Avant (`ab2c3b6`) | Après, juge seul | Après, relecture |
|---|---|---|---|
| Hors montant masqué | 12 sur 27 (44 %) | 25 sur 27 (93 %) | 25 sur 27 (93 %, marge 77 à 98 %) |
| Montant masqué | 1 sur 3 | 3 sur 3 | 3 sur 3 |
| Réponses justes | | 86 sur 90 | 88 sur 90 |
| Graves | 0 | 0 | 0 |

**Ce score est flatteur** : ces 30 questions ont servi à corriger. Il dit que les corrections marchent, pas ce que vaut l'assistant sur une question jamais vue. Pour cela, le seul chiffre reste 12 sur 27, mesuré avant correction.

- **Version mesurée** : `dbb361d`, pas la version actuelle. Depuis, le serveur ajoute un cadre devant la consigne et les montants écrits en lettres sont masqués.

### Les 2 questions encore ratées

- **`pea-deces`, 1 réponse sur 3** : elle écrit que les gains « n'échappent pas à l'impôt sur le revenu », puis que la banque ne retient que les prélèvements sociaux. La fiche envoyée est juste, l'IA l'a mal reformulée.
- **`sans-crypto-cle`, 1 réponse sur 3** : elle donne la bonne règle, sans dire que le profil n'a pas de cryptomonnaies.

### Corrections du juge

- **`sans-crypto-cle`, passages 1 et 2** : comptés faux, ils sont justes. Ils disent « pas de portefeuille matériel dans ton profil », accepté comme au premier essai. Le passage 3 ne le dit pas : la question reste ratée et le score ne change pas.
- **Cas limite laissé juste, `meuble-professionnel`, passage 2** : la réponse commence par « Oui, mais seulement si », alors que sa conclusion est non.
