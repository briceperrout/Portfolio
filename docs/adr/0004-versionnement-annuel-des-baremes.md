# ADR 0004 — Versionnement annuel des barèmes fiscaux

- **Statut** : accepté
- **Portée** : `fiscalite/2026.js`, `fiscal.js`, `outils/comparer-millesimes.mjs`, `test_fiscal.mjs`

## Contexte

Barèmes, plafonds et taux changent chaque année avec la loi de finances. Les recopier dans plusieurs modules provoque des
divergences silencieuses (un plafond mis à jour à un endroit, pas à l'autre) et rend toute relecture annuelle pénible.

## Décision

- Un fichier de données par millésime : `fiscalite/<année>.js` exporte un objet figé en profondeur (`deepFreeze`) avec la loi de finances,
  l'année de revenus et la date de dernière vérification.
- `fiscal.js` n'importe qu'un seul millésime et réexporte ses valeurs sous des noms stables (`BAREME`, `PRELEVEMENTS`, `PLAFONDS`, `DECOTE`…).
  **Aucun barème, plafond ou taux réglementaire n'est codé en dur ailleurs.**
- Mise à jour annuelle : copier le fichier en `2027.js`, changer l'import de `fiscal.js`, lancer
  `node outils/comparer-millesimes.mjs 2026 2027` pour relire chaque écart, puis les tests. `2027.js` n'est jamais créé avant le vote de la loi de finances.
- `alerteMillesime` affiche un bandeau quand la loi de finances de l'année en cours est plus récente que les barèmes embarqués.
- `test_fiscal.mjs` vérifie la cohérence millésime / loi de finances / revenus et qu'un seul millésime est importé.

## Alternatives rejetées

- **Constantes réparties dans les modules métier** : plus rapide à écrire, impossible à relire d'un coup.
- **Barèmes chargés depuis une API** : ajoute une dépendance réseau et un point de défaillance, incompatible avec le fonctionnement hors ligne.
- **Un seul fichier modifié sur place** : on perd l'historique lisible et la comparaison automatique entre années.

## Conséquences

- (+) Une relecture annuelle se résume à un diff ciblé entre deux fichiers, avec l'article de loi à côté de chaque valeur.
- (+) Les anciens millésimes restent disponibles pour rejouer un calcul.
- (−) La règle « rien en dur » repose sur la discipline de relecture : une constante recodée dans un module contournerait le mécanisme (les taux de `locatif.js` ont dû y être déplacés après coup, protégés par des tests de caractérisation).
- (−) Le projet reste exact tant qu'un mainteneur met les barèmes à jour : l'application ne le fait pas seule.
