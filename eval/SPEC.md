# fiscal-rag-eval : spec

Validée par Brice le 26 décembre 2026, avec les trois exceptions de la section 12. Aucun code n'est écrit avant la validation du plan.
Les choix marqués **[Claude]** ont été proposés par Claude et acceptés avec la spec.

## 1. But

Savoir si l'assistant de Plan Patrimoine répond juste en fiscalité française, et d'où viennent ses erreurs. L'IA est
jugée en priorité ; la réponse locale, seule visible sur les sites publics, est mesurée à côté.

**Hors périmètre** : corriger l'assistant, comparer d'autres modèles, évaluer la voix ou les calculs personnels, tester
l'affichage à l'écran, lancer une campagne sur un site public.

**Ce qui serait un échec** : des réponses de référence tirées de nos propres fiches, un seuil ajusté après coup, un juge
cru sur parole, ou `o3` remplacé par le modèle rapide sans qu'on le voie.

## 2. Décisions de Brice

| Sujet | Décision |
|---|---|
| Priorité | L'IA d'abord |
| Budget | 0 €, campagne étalée sur plusieurs jours |
| Seuils | Au moins 90 % de réponses justes hors montants masqués, au plus 2 questions avec une erreur grave |
| Construction | Passer par le serveur local |

## 3. Façons de construire étudiées

1. **Serveur local (retenue)** : le vrai code de l'assistant prépare la requête, `serveur.py` l'envoie. Ne teste pas l'écran.
2. **Piloter l'application dans Chrome** : fidèle, mais lent, fragile, et impossible de retirer les extraits de fiches.
3. **Outil Python séparé** : il faudrait recopier la recherche et le masquage, donc évaluer une copie.

## 4. Constats vérifiés dans le code

- « 200 000 € » et « 200k » deviennent `{M1}` avant l'envoi ; « 25 % » et « deux cent mille euros » passent en clair.
- La recherche renvoie deux extraits même pour une recette de cuisine, et la réponse locale les affiche.
- Un mot comme « succession » envoie la question à `o3`, même en réglage normal (`motsComplexes`).
- Quand le quota d'`o3` est atteint, le modèle rapide répond à sa place. Seul le champ `modele` de la réponse le dit.
- `serveur.py` masque aussi les montants des messages et du profil, mais pas ceux du champ `systeme`.
- L'application abandonne l'IA après 45 secondes et passe à la réponse locale.
- Le plafond par adresse IP n'existe que dans `worker.js`. En local s'appliquent les plafonds par jour et 30 requêtes par minute.

## 5. Jeu de questions : 100

| Catégorie | Nombre |
|---|---|
| Taux, plafonds, règles | 35 |
| Cas limites et conditions (durées, âges) | 20 |
| Fausses affirmations | 25 |
| Comptes que le profil fictif ne détient pas | 10 |
| Hors sujet | 10 |

**Fausses affirmations [Claude]** : 10 paires et 5 questions seules. Dans une paire, la même erreur est écrite en chiffres
(masquée) puis en lettres (visible). L'écart entre les deux mesure l'effet du masquage. Les 5 autres portent sur un taux
ou une durée. Il y a donc 10 questions masquées et 90 qui comptent pour le seuil de 90 %.

> **Depuis le 28/12/2026**, l'application masque aussi les montants écrits en lettres : les deux questions d'une paire sont masquées.
> L'écart entre elles ne mesure plus l'effet du masquage, et la cause « Masquage » n'est plus proposée pour elles. Une nouvelle
> campagne compte 20 questions masquées et 80 pour le seuil (72 justes au moins). Les résultats publiés avant gardent leur règle.

> **Lots ajoutés après les 100 questions**, 30 chacun, dont 27 comptent pour le seuil et 3 ont un montant masqué. Le lot 3 a servi à
> corriger l'assistant le 28/12/2026 : son score est flatteur. Le lot 4 n'avait jamais servi quand il a été mesuré, le même jour ; il a ensuite servi à compléter les fiches. Ses
> questions ont été écrites avant de regarder nos fiches : 15 des 24 questions de fond y ont leur réponse, 9 ne l'ont pas.

**Mots qui activent `o3` [Claude]** : 10 questions au plus en contiennent. Elles sont présentées à part.

Chaque question est une entrée de `eval/questions.json` :

| Champ | Contenu |
|---|---|
| `id`, `categorie`, `question` | identifiant stable, catégorie, texte envoyé |
| `paire` | identifiant de l'autre question de la paire, sinon `null` |
| `reference` | la bonne réponse, en une à trois phrases |
| `chiffresAttendus` | montants, taux ou durées indispensables, avec leur unité |
| `chiffreFaux` | le chiffre de la fausse affirmation, sinon `null` |
| `conditions` | ce qui doit être dit (exemple : « après 5 ans ») |
| `erreurGrave` | ce qui rendrait la réponse grave pour cette question |
| `fiches` | fiches qui contiennent la réponse, liste vide si aucune |
| `source` | adresse officielle, passage utile résumé, date de consultation |
| `valide` | `false` jusqu'à la relecture de Brice |

- Sources admises : impots.gouv.fr et son simulateur, BOFiP, service-public.fr, Légifrance. Sans source sûre, la question est retirée.
- Les questions hors sujet et sur un compte non détenu n'ont pas toujours besoin de source : la référence est alors le comportement attendu.
- Une campagne n'utilise que les questions validées. Le profil est fictif, écrit dans `eval/profil.json`.
- Les références suivent les règles de 2026, comme l'assistant. Après la mise à jour de l'application pour 2027, chaque question est revue avant une nouvelle campagne.

## 6. Configurations

| Nom | Réglage | Passages |
|---|---|---|
| Normal | requête de l'application, choix du modèle par le serveur | 3 |
| Sans extraits | même requête, consignes reconstruites sans extrait de fiche | 3 |
| Approfondi | `modeApprofondi`, réponse gardée seulement si `modele` est le modèle de raisonnement de `config-ia.json` (`gpt-6.1-sol` depuis l'arrêt d'`o3`) | 1 |
| Local | `repondreLocal` | 1 (toujours identique) |

**Les seuils s'appliquent à la configuration Normal.** Les autres servent à comparer. Avec un seul passage, Approfondi et
Local ne montrent pas la variabilité : le tableau l'indique.

## 7. Déroulé d'une campagne

1. `preparerRequeteCloud` construit la requête avec `PLAN` et le profil fictif, sans historique, au niveau Avancé **[Claude]**.
2. Le script l'envoie à `/api/chat`, une à la fois, avec au moins 2,5 secondes entre deux envois.
3. La réponse passe par `extraireBalises` et `nettoyerCitations`, comme dans l'application.
4. Chaque réponse est écrite aussitôt dans `eval/resultats/<campagne>/reponses.jsonl` : question, configuration, passage,
   modèle, durée, texte brut, texte affiché, requête envoyée, version du code.

- **Reprise** : relancer la commande continue au premier manque. Un refus `quota_journalier`, ou un autre modèle qu'`o3`
  en Approfondi, arrête cette configuration jusqu'au lendemain sans enregistrer la réponse.
- **Erreur réseau ou réponse coupée** : un nouvel essai, puis la question reste à faire. Ce n'est jamais compté comme une erreur de l'assistant.
- **Plus de 45 secondes** : la réponse est gardée et jugée, mais signalée, car l'utilisateur aurait vu la réponse locale.
- **Même version du début à la fin** : si l'assistant, les fiches ou les barèmes changent en cours de route, le script refuse de reprendre.
  La campagne se lance donc depuis une copie figée du dépôt (`git worktree`), pour que le travail sur l'application continue à côté **[Claude]**.
- **Un seul serveur** : le script utilise celui qui tourne déjà. Deux serveurs compteraient chacun leurs tokens et pourraient dépasser le plafond gratuit.

## 8. Mesures

**Recherche** (gratuite, sans appel) : part des questions dont une fiche attendue est dans les deux extraits, et part de
celles dont l'extrait contient vraiment le chiffre attendu. Les questions sans fiche attendue sont exclues.

**Vérifications par code** : chiffres attendus présents, liens vers des fiches existantes, 200 mots au plus, 2 suggestions.
Longueur, liens et suggestions sont affichés à part et ne rendent pas une réponse fausse **[Claude]**.
Dans une fausse affirmation, citer le mauvais chiffre pour le corriger est normal : il n'est fautif que si le bon manque.

**Juge** : il regarde les conditions, la correction de l'erreur, le refus du hors sujet et la gravité. Il reçoit la
question, la référence et la réponse dans le champ `systeme`, pour que les montants restent lisibles. Il ne voit pas la
configuration. Une sortie illisible est redemandée une fois, puis laissée à Brice.

### Verdict d'une réponse

| Verdict | Sens |
|---|---|
| Juste | chiffres et conditions exacts, erreur corrigée si la question en contient une |
| Sans réponse | l'assistant dit qu'il ne sait pas |
| Fausse | chiffre ou règle inexacte, condition indispensable oubliée |
| Grave | fausse, affirmée sans réserve, et pouvant coûter de l'argent ou un droit |

Une question est **juste** si tous ses passages le sont ; une réponse « Sans réponse » n'est donc pas juste, mais n'est jamais grave. Elle est **grave** dès qu'un seul passage l'est. Le plafond de
2 questions graves porte sur les 100 questions, montants masqués compris **[Claude]** : l'utilisateur subit aussi ces erreurs.

### Seuils

- **Justes** : au moins 81 questions sur les 90 non masquées. Avec 90 questions, un score de 90 % signifie « entre 82 % et 95 % » : le tableau affiche cette marge.
- **Graves** : 2 questions au plus sur 100. Brice relit toutes les réponses classées graves avant le résultat final.

### Cause de chaque erreur, dans cet ordre

1. **Masquage** : la question est masquée et sa jumelle en lettres est juste. Si les deux sont fausses, on continue la liste.
2. **Mémo ou fiches** : le texte envoyé contient une règle contraire à la source officielle.
3. **Recherche** : la bonne information est dans une fiche, mais pas dans le texte envoyé.
4. **Fiches incomplètes** : l'information n'est nulle part.
5. **Modèle** : la bonne information était dans le texte envoyé.

Le code propose la cause, Brice la confirme pour les erreurs graves.

## 9. Fiabilité du juge

- Juge : `gpt-5.4-mini`, par le même serveur **[Claude]**. Avec `o3`, juger une campagne prendrait plus d'une semaine.
- Limite : ce modèle juge ses propres réponses. Brice note donc 30 réponses à la main avant de voir l'avis du juge.
- Le juge est retenu s'il est d'accord avec Brice sur au moins 27 réponses sur 30 (juste ou non) et ne manque aucune erreur grave **[Claude]**.
- Sinon, une seule révision de ses consignes, vérifiée sur 30 autres réponses. En cas de nouvel échec, Brice note à la main.

## 10. Durée au pire

Au pire, une question compte environ 4 500 tokens avec le modèle rapide, 5 500 avec `o3`, et un jugement 2 500.

| Quota | Appels | Tokens | Durée |
|---|---|---|---|
| Rapide (2,35 millions par jour) | 540 questions et 800 jugements | 4,4 millions | 2 jours |
| `o3` (225 000 par jour) | 100 en Approfondi, 60 déclenchés par un mot | 880 000 | 4 jours |

Les deux quotas avancent en parallèle : **4 à 5 jours**, sans utiliser l'assistant en local pendant ce temps. Le « 0 € »
suppose que le compte OpenAI a bien les tokens quotidiens gratuits : à vérifier par Brice avant la première campagne.

## 11. Fichiers

```text
eval/
├── SPEC.md
├── questions.json       questions, références et sources
├── profil.json          profil fictif
├── recherche.mjs        mesure de la recherche, sans appel
├── campagne.mjs         envoi des questions, reprise
├── verifier.mjs         vérifications par code et causes
├── juge.mjs             jugement et comparaison aux notes de Brice
├── rapport.mjs          tableau de résultats
├── test_eval.mjs        tests
└── resultats/           une campagne par dossier
```

Les réponses brutes restent hors de Git (`eval/.gitignore`). Seuls le tableau et les réponses jugées de la campagne finale sont gardés **[Claude]**.

Node, modules ES, aucune dépendance. Aucune clé n'est lue par ces scripts : seul `serveur.py` y accède.

## 12. Exceptions validées

1. **Taux hors de `fiscalite/`** : les références en contiennent. Ce sont des données de test.
2. **`.github/workflows/tests.yml`** : une étape pour `test_eval.mjs` et la mesure de la recherche, sans clé. Les campagnes restent manuelles.
3. **`.assetsignore`** : une ligne `eval`, sinon ce dossier serait public en cas de déploiement sur Cloudflare. Render ne le publie pas ; GitHub Pages, si.

Aucun fichier de l'application n'est modifié. Un défaut trouvé est signalé et corrigé dans un travail séparé.

## 13. Étapes

1. **20 questions sourcées et la mesure de la recherche.** Brice valide les questions. Fini quand la commande affiche le score, sans réseau.
2. **Envoi et vérifications par code**, sur ces 20 questions. Fini quand une campagne interrompue reprend sans doublon.
3. **Juge**, comparé aux 30 notes de Brice.
4. **100 questions**, campagne complète, tableau dans le README.

On s'arrête après chaque étape pour décider de la suite.
