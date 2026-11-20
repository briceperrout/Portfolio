# ADR 0003 — Anonymisation par jetons avant tout appel au LLM

- **Statut** : accepté
- **Portée** : `anonymisation.js`, `anonymisation.json`, `assistant.js`, `worker.js`, `serveur.py`

## Contexte

L'assistant peut répondre avec un modèle OpenAI. Les questions et le profil contiennent des montants, parfois des noms, des
établissements ou des IBAN. Ces données ne doivent pas arriver au fournisseur. Il faut aussi que la réponse reste utile : « combien
puis-je investir ? » demande de parler de chiffres.

## Décision

- **Deux lignes de défense.** Le navigateur anonymise le profil et chaque message. Le Worker (`worker.js`) et le serveur local
  (`serveur.py`) réappliquent les mêmes règles en mode strict, sans faire confiance au client.
- **Jetons de montants.** Côté navigateur, chaque montant devient un jeton `{M1}`, `{M2}`… Le modèle raisonne sur les jetons ; la
  table jeton → valeur reste en mémoire locale et sert à résoudre la réponse. Côté serveur, un montant qui subsiste devient `[montant]`.
- **Le profil envoyé est exprimé en pourcentages, tickers et types d'enveloppes**, jamais en soldes bruts.
- **Source unique des règles** : `anonymisation.json` (motifs, exceptions, établissements), appliqué par `anonymisation.js` (navigateur et Worker),
  et lu par le moteur équivalent de `serveur.py`. Les motifs restent dans le sous-ensemble commun JS / Python.
- **Corpus de non-régression** : `test_anonymisation.json` (75 cas : fuites à masquer et phrases neutres à ne pas altérer), rejoué en JS
  (navigateur et Worker), en Python et par un test de concordance.
- **Transparence** : l'utilisateur voit le nombre d'éléments masqués, et peut inspecter la requête avant envoi.

## Alternatives rejetées

- **Masquer sans jeton (`[montant]` partout)** : la réponse perd tout lien avec les chiffres de l'utilisateur.
- **Envoyer en clair avec un contrat de confidentialité** : contraire au principe local-first.
- **Modèle local (Ollama, WebLLM)** : meilleur pour la vie privée, mais trop lourd pour un navigateur grand public ; l'assistant garde un mode local sans modèle (réponses fondées sur les fiches).
- **Bibliothèque de détection d'entités nommées** : dépendance lourde, pas de garantie ; contraire au « zéro dépendance ».

## Conséquences

- (+) Même sans confiance dans le client, le serveur ne laisse passer que des données masquées.
- (+) Une règle ajoutée au corpus est testée partout ; les limites connues sont documentées dans le corpus.
- (−) L'anonymisation réduit le risque, elle ne le supprime pas : un prénom seul en début de phrase, une ville seule ou un montant à deux chiffres sans unité peuvent passer.
- (−) Deux moteurs (JS et Python) à garder équivalents ; le test de concordance sert de garde-fou.
