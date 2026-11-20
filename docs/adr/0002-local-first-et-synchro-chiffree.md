# ADR 0002 — Local-first et synchronisation chiffrée de bout en bout

- **Statut** : accepté
- **Portée** : stockage du profil, `sync.js`, routes `/api/sync` (`worker.js`, `serveur.py`)

## Contexte

Un profil patrimonial (revenus, comptes, crédits) est une donnée très sensible. Les utilisateurs veulent pourtant retrouver leur
profil sur plusieurs appareils. Un compte utilisateur avec base de données serveur ferait du serveur un dépositaire de données en clair.

## Décision

- Tous les calculs et le stockage se font dans le navigateur (`localStorage`). Sans action de l'utilisateur, rien ne quitte l'appareil.
- La synchronisation est facultative. Les profils, relevés et scénarios sont chiffrés dans le navigateur avant l'envoi :
  AES-GCM 256 bits, clé dérivée par PBKDF2-SHA-256 (600 000 itérations, sel aléatoire) à partir de `code:PIN`.
- Le serveur ne stocke qu'un blob opaque, rangé sous un hash du code (Cloudflare KV, liaison `SYNC_KV`). Le lien de partage
  place le code dans le fragment d'URL (`#sync=CODE`), jamais transmis au serveur.
- La fusion se fait côté client, fiche par fiche ; il n'y a pas de compte, pas d'e-mail, pas de mot de passe à stocker.

## Alternatives rejetées

- **Comptes et base serveur** : plus simple pour la synchro, mais le serveur verrait les données en clair et deviendrait une cible.
- **Pas de synchro** : plus sûr, mais l'export / import manuel de fichiers est pénible entre téléphone et ordinateur.
- **CRDT** : pertinent pour l'édition simultanée, disproportionné ici ; la fusion par fiche suffit.

## Conséquences

- (+) Une fuite du stockage serveur n'expose que des blobs chiffrés.
- (+) L'application reste 100 % fonctionnelle sans réseau ni synchro.
- (−) Qui possède le lien (et le PIN) possède les données ; il n'y a pas de récupération en cas de perte du code.
- (−) Les suppressions de fiches ne se propagent pas ; KV est à cohérence éventuelle (la fusion côté client rattrape les écritures concurrentes).
- (−) Le code et le PIN sont conservés en clair dans `localStorage` sur l'appareil ; le durcissement est prévu (PIN par session ou clé non exportable).
