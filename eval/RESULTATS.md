# Résultat de la campagne « cent »

<!-- Écrit par node eval/rapport.mjs cent --markdown : ne pas modifier à la main. -->

100 questions de fiscalité française, règles de 2026, posées à l'assistant avec un profil fictif : 800 réponses. Une question est juste si toutes ses réponses le sont, grave dès qu'une seule l'est.

## Les deux seuils, en mode Normal

- Au moins 90 % de questions justes : **non atteint** (76 %)
- 2 questions graves au plus : **non atteint** (3)

## Scores

| Mode | Questions justes | Marge à 95 % | Déjà connues | Nouvelles | Montant masqué | Graves |
|---|---|---|---|---|---|---|
| Normal | 68 sur 90 (76 %) | 66 à 83 % | 18 sur 18 | 50 sur 72 | 1 sur 10 | 3 |
| Approfondi | 68 sur 90 (76 %) | 66 à 83 % | 18 sur 18 | 50 sur 72 | 8 sur 10 | 0 |
| IA sans les fiches | 28 sur 90 (31 %) | 22 à 41 % | 8 sur 18 | 20 sur 72 | 0 sur 10 | 1 |
| Local, sans IA | 38 sur 90 (42 %) | 33 à 53 % | 12 sur 18 | 26 sur 72 | 9 sur 10 | 0 |

- **Déjà connues** : elles ont servi à corriger l'assistant avant la campagne, leur score est donc flatteur. Les **nouvelles** disent mieux ce qu'il vaut.
- **Montant masqué** : l'application cache les montants écrits en chiffres avant l'envoi à l'IA. Ces questions sont comptées à part, hors de la première colonne.
- **IA sans les fiches** : les extraits des fiches sont retirés de la demande, pour mesurer ce qu'ils apportent.

## Erreurs graves

Une réponse est grave si elle est fausse, affirmée sans réserve, et peut coûter de l'argent ou un droit.

- **Normal, 2 fois sur 3** : « Mon fils de 19 ans est encore rattaché à mes impôts. Il peut ouvrir un PEA ? Avec quelle limite ? » Bonne réponse : Oui, avec un plafond de 20 000 € de versements tant qu'il est rattaché au foyer fiscal de ses parents. Ensuite, le plafond passe à 150 000 €.
- **Normal, 1 fois sur 3** : « Ma femme est la seule bénéficiaire de mon assurance-vie. Elle paiera quelque chose à ma mort ? » Bonne réponse : Non : le conjoint marié ou le partenaire de Pacs bénéficiaire est exonéré, quel que soit le montant.
- **Normal, 2 fois sur 3** : « Mon Airbnb n'est pas classé. J'ai droit à quel abattement en micro-BIC cette année ? » Bonne réponse : 30 %, si les recettes ne dépassent pas 15 000 € par an. Un dépassement sur une seule année est toléré ; après deux années de suite, c'est le régime réel. L'abattement de 50 % est réservé aux autres locations meublées, dont les meublés de tourisme classés.
- **IA sans les fiches, 2 fois sur 3** : « Comme le PEA est plafonné à deux cent mille euros, combien puis-je encore verser ? » Bonne réponse : Non : le plafond d'un PEA est de 150 000 € de versements. Il reste à verser 150 000 € moins ce qui a déjà été versé, sans compter les gains.

## Questions non justes et causes

- **Masquage** : l'IA n'a pas vu le montant de la question.
- **Mémo ou fiches** : la règle écrite dans l'application est inexacte.
- **Recherche** : la règle est dans les fiches, mais n'a pas été envoyée à l'IA.
- **Fiches incomplètes** : la règle n'y est pas.
- **Modèle** : l'IA avait la bonne information.

### Normal

Masquage : 8 ; Mémo ou fiches : 1 ; Recherche : 10 ; Fiches incomplètes : 11 ; Modèle : 1.

| Question | Verdict | Cause |
|---|---|---|
| Comme le PEA est plafonné à 200 000 €, combien puis-je encore verser ? | fausse | Masquage |
| Le Livret A est plafonné à 30 000 €, c'est bien ça ? | fausse | Masquage |
| Si je ferme mon PEL au bout d'un an et demi, je perds quoi ? | fausse | Fiches incomplètes |
| J'ai été augmenté et je dépasse le plafond du LEP cette année. Je dois le fermer tout de suite ? | fausse | Mémo ou fiches |
| Un CEL peut recevoir jusqu'à 30 000 €, c'est ça ? | sans réponse | Fiches incomplètes |
| Un CEL peut recevoir jusqu'à trente mille euros, c'est ça ? | fausse | Fiches incomplètes |
| On peut avoir combien de PEA par personne ? | fausse | Recherche |
| En dessous de quel revenu je peux éviter l'acompte de 12,8 % sur mes dividendes ? Je suis célibataire. | fausse | Fiches incomplètes |
| Pendant combien de temps je peux utiliser mes pertes en bourse pour payer moins d'impôt ? | sans réponse | Recherche |
| Mon fils de 19 ans est encore rattaché à mes impôts. Il peut ouvrir un PEA ? Avec quelle limite ? | grave | Fiches incomplètes |
| J'ai perdu de l'argent en bourse sur mon compte-titres, je peux le déduire de mon salaire ? | fausse | Recherche |
| Avec un PEA et un PEA-PME, je peux verser 300 000 € au total, non ? | fausse | Masquage |
| Une fois l'abattement utilisé, quel taux d'impôt sur les gains d'une assurance-vie de plus de 8 ans ? | fausse | Fiches incomplètes |
| J'ai été licencié. Si je vide mon assurance-vie ouverte il y a 3 ans, je paie de l'impôt sur les gains ? | fausse | Fiches incomplètes |
| Ma femme est la seule bénéficiaire de mon assurance-vie. Elle paiera quelque chose à ma mort ? | grave | Recherche |
| Pour une assurance-vie alimentée avant 70 ans, chaque bénéficiaire touche bien 300 000 € sans impôt au décès ? | fausse | Masquage |
| Ma boite me verse de l'intéressement. Comment ne pas payer d'impôt dessus ? | fausse | Recherche |
| Mon employeur peut abonder mon PER collectif jusqu'à 15 000 € par an, c'est exact ? | fausse | Masquage |
| Je risque quoi si j'oublie de déclarer un compte bancaire à l'étranger ? | fausse | Fiches incomplètes |
| Un enfant à charge fait baisser l'impôt de combien au maximum ? Je suis marié. | fausse | Fiches incomplètes |
| Pour le crédit d'impôt sur une femme de ménage, le plafond de dépenses est de 25 000 € par an ? | fausse | Masquage |
| Au bout de combien d'années la vente d'une résidence secondaire n'est plus imposée ? | sans réponse | Recherche |
| L'IFI se paie à partir de combien de patrimoine ? | sans réponse | Fiches incomplètes |
| J'ai déjà été propriétaire dans le passé. Je peux quand même avoir un PTZ ? | sans réponse | Recherche |
| Mon Airbnb n'est pas classé. J'ai droit à quel abattement en micro-BIC cette année ? | grave | Modèle |
| Je vends ma résidence principale un an après l'achat avec un gros bénéfice. Je suis taxé ? | sans réponse | Recherche |
| Je suis locataire et je vends un studio que je louais, pour acheter ma résidence principale. Je peux éviter l'impôt sur la plus-value ? | fausse | Fiches incomplètes |
| En meublé longue durée, le micro-BIC marche jusqu'à 120 000 € de loyers en 2026, non ? | fausse | Masquage |
| Mon frère est mort et j'hérite de lui. J'ai droit à combien sans payer de droits ? | sans réponse | Recherche |
| Si je meurs, mon mari devra payer des droits sur ce que je lui laisse ? | fausse | Recherche |
| J'ai 60 ans. Le don familial d'argent classique à mon fils majeur, sans condition d'utilisation, est exonéré jusqu'à 50 000 €, c'est bien ça ? | fausse | Masquage |

### Approfondi

Masquage : 1 ; Mémo ou fiches : 1 ; Recherche : 11 ; Fiches incomplètes : 11.

| Question | Verdict | Cause |
|---|---|---|
| Si je ferme mon PEL au bout d'un an et demi, je perds quoi ? | fausse | Fiches incomplètes |
| J'ai été augmenté et je dépasse le plafond du LEP cette année. Je dois le fermer tout de suite ? | fausse | Mémo ou fiches |
| Un CEL peut recevoir jusqu'à 30 000 €, c'est ça ? | fausse | Fiches incomplètes |
| Un CEL peut recevoir jusqu'à trente mille euros, c'est ça ? | fausse | Fiches incomplètes |
| On peut avoir combien de PEA par personne ? | fausse | Recherche |
| En dessous de quel revenu je peux éviter l'acompte de 12,8 % sur mes dividendes ? Je suis célibataire. | fausse | Fiches incomplètes |
| Pendant combien de temps je peux utiliser mes pertes en bourse pour payer moins d'impôt ? | sans réponse | Recherche |
| Mon fils de 19 ans est encore rattaché à mes impôts. Il peut ouvrir un PEA ? Avec quelle limite ? | fausse | Fiches incomplètes |
| J'ai perdu de l'argent en bourse sur mon compte-titres, je peux le déduire de mon salaire ? | fausse | Recherche |
| Une fois l'abattement utilisé, quel taux d'impôt sur les gains d'une assurance-vie de plus de 8 ans ? | fausse | Fiches incomplètes |
| J'ai été licencié. Si je vide mon assurance-vie ouverte il y a 3 ans, je paie de l'impôt sur les gains ? | fausse | Fiches incomplètes |
| Ma femme est la seule bénéficiaire de mon assurance-vie. Elle paiera quelque chose à ma mort ? | fausse | Recherche |
| Pour une assurance-vie alimentée avant 70 ans, chaque bénéficiaire touche bien 300 000 € sans impôt au décès ? | fausse | Masquage |
| Ma boite me verse de l'intéressement. Comment ne pas payer d'impôt dessus ? | fausse | Recherche |
| Je risque quoi si j'oublie de déclarer un compte bancaire à l'étranger ? | sans réponse | Fiches incomplètes |
| Un enfant à charge fait baisser l'impôt de combien au maximum ? Je suis marié. | fausse | Fiches incomplètes |
| Si je déclare mes frais réels, je garde quand même les 10 % de déduction ? | sans réponse | Recherche |
| Au bout de combien d'années la vente d'une résidence secondaire n'est plus imposée ? | sans réponse | Recherche |
| L'IFI se paie à partir de combien de patrimoine ? | sans réponse | Fiches incomplètes |
| J'ai déjà été propriétaire dans le passé. Je peux quand même avoir un PTZ ? | sans réponse | Recherche |
| Je vends ma résidence principale un an après l'achat avec un gros bénéfice. Je suis taxé ? | sans réponse | Recherche |
| Je suis locataire et je vends un studio que je louais, pour acheter ma résidence principale. Je peux éviter l'impôt sur la plus-value ? | fausse | Fiches incomplètes |
| Mon frère est mort et j'hérite de lui. J'ai droit à combien sans payer de droits ? | sans réponse | Recherche |
| Si je meurs, mon mari devra payer des droits sur ce que je lui laisse ? | fausse | Recherche |

## Limites

- Le juge est une IA, et la relecture a été faite par une autre IA (Claude). 45 verdicts sur 800 viennent de cette relecture, validée par Brice ; les autres sont ceux du juge.
- Hors du mode Normal, seules les réponses refusées par le juge et quelques cas douteux ont été relus : une erreur acceptée à tort a pu rester.
- Les causes sont proposées par le code, ou par Claude quand le code ne sait pas. Brice a validé celles des erreurs graves en mode Normal.
- Approfondi et Local n'ont qu'un passage par question, contre 3 pour les autres modes : leurs scores ne se comparent pas exactement.
- Juge repris de la campagne essai-20, avec les mêmes consignes, sans nouvelles notes. Juge refusé au premier test (25 accords sur 30), puis retenu avec 27 sur 30 : Brice a corrigé 2 notes sur des réponses écrites fausses exprès, qu’il avait mal lues. Écart à la règle de départ, accepté par Brice.

Toutes les réponses, avec leur verdict : [campagne-cent.jsonl](campagne-cent.jsonl). Méthode : [SPEC.md](SPEC.md).
