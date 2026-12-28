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
