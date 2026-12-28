# Plan de correction après la revue du 28 décembre 2026

> **Pour l'exécution :** sous-compétence requise : superpowers:executing-plans ou superpowers:subagent-driven-development, tâche par tâche. Les étapes se cochent (`- [ ]`).

**But :** corriger les 25 défauts de la revue, du plus urgent au moins urgent, sans jamais laisser `main` en échec.

**Méthode :** 7 lots, un lot = une branche = une PR. Chaque tâche commence par un test qui échoue. Les 3 fonctions nouvelles (IFI, réversion, Jeanbrun) auront chacune leur propre plan.

**Technique :** modules ES natifs, `node --test`, Playwright, Python 3.12, GitHub Actions. Aucune dépendance ajoutée.

**Référence :** la revue du 28 décembre (numéros R1 à R28 ci-dessous).

## Règles valables pour toutes les tâches

- Aucun taux, barème ou plafond réglementaire hors de `fiscalite/<année>.js`.
- `fiscalite/2027.js` n'est créé qu'après la promulgation de la loi de finances.
- Pas de CDN, de `package.json` ni de `node_modules`.
- Une valeur saisie n'est jamais remplacée sans le dire.
- Le niveau de lecture change l'affichage, jamais les résultats.
- Un nouveau bloc déclare `data-min` et figure dans `MATRICE` (`niveaux.js`).
- Un test existant dont la valeur attendue change : écrire dans le commit l'ancienne valeur, la nouvelle et la raison. Jamais d'ajustement muet.
- `CACHE_VERSION` ne se modifie pas à la main : `node outils/empreinte-shell.mjs` avant chaque commit qui touche un fichier servi.
- Push, PR, fusion et réglages GitHub : seulement avec l'accord de Brice.

**Contrôle de fin de tâche** (appelé « Contrôle » plus bas) :

```bash
node --test test_*.mjs
python3 test_routage.py
node outils/empreinte-shell.mjs --verifier
npx -y -p typescript@7.0.2 tsc -p jsconfig.json --noEmit
```

Attendu : 0 échec partout. **Contrôle d'écran** en fin de lot : test Playwright complet, puis l'écran modifié aux trois niveaux et en 375 px.

## Points de vigilance

Cas que la revue ne teste pas et qui gêneraient le plus une vraie personne. Chacun a son test dans la tâche indiquée.

1. Prêt immobilier sans taux ni date de fin : la dette doit quand même descendre jusqu'à 0, sans `NaN` (tâche 5).
2. Profil enregistré avant la correction de l'âge : il ne doit pas vieillir d'un coup d'un nombre d'années inventé (tâche 11).
3. Fichier importé contenant un plan piégé (`<img onerror=…>` dans un libellé) : refusé, jamais affiché (tâche 12).
4. Deux appareils qui règlent le même conflit chacun de leur côté : une seule copie, pas deux (tâche 14).
5. Téléphone avec une ancienne version de l'appli dans le groupe de synchronisation : il ne doit pas effacer le plan des autres (tâche 13).

## Vue d'ensemble

| Lot | Branche | Tâches | Points de la revue | Dépend de |
|---|---|---|---|---|
| 0. Sauvegarde et CI | `feat/eval-30-questions`, puis `fix/safari-ci` | 1 à 4 | R1, R2, R3, R23 | rien |
| 1. Calculs | `fix/calculs-projection` | 5 à 11 | R5 à R11 | lot 0 |
| 2. Données | `fix/donnees-confidentialite` | 12 à 16 | R12 à R15 | lot 0 |
| 3. Expérience | `fix/parcours-debutant` | 17 à 19 | R16 à R19 | tâche 11 |
| 4. Assistant | `feat/eval-remesure` | 20 | R20 | tâches 1 et 15 |
| 5. Barèmes 2027 | `feat/fiscalite-2027` | 21 | R4 | promulgation ; passe devant tout le reste dès ce jour |
| 6. Ménage | `chore/menage` | 22 à 25 | R21, R22, R24, R25 | lots 1 et 2 |

## Décisions à confirmer

| Sujet | Choix proposé | Pourquoi |
|---|---|---|
| Turnstile (tâche 16) | le retirer | la règle `script-src 'self'` et l'interdiction des CDN empêchent de charger son script ; quotas et limites de débit protègent déjà l'API |
| Livrets (tâche 10) | hypothèse = taux réel du Livret A (1,7 %) | une seule source, mise à jour avec le millésime |
| Âge (tâche 11) | dater l'âge saisi, sans demander la naissance | rien de nouveau à saisir, aucune donnée personnelle de plus |
| Hébergement (tâche 4) | Cloudflare (PR 16) | Render demande une carte bancaire |
| Or et bitcoin en Débutant (tâche 19) | une seule ligne « facultatif » | les montants du plan ne changent pas |

---

# Lot 0. Sauvegarde et CI

### Tâche 1 : mettre les 50 commits à l'abri (R1)

**Fichiers :** `service-worker.js` (seul conflit avec `origin/main`).

- [ ] Relire ce qui deviendrait public : `git ls-files eval` (25 fichiers, 1,2 Mo). Vérifier que `eval/profil.json` est bien un profil inventé.
- [ ] `git merge origin/main`, garder l'une des deux lignes de version, puis `node outils/empreinte-shell.mjs`.
- [ ] Contrôle, plus `node --test eval/test_eval.mjs` (69 tests).
- [ ] Commit de fusion, puis **avec accord** : push et PR vers `main`.

### Tâche 2 : section repliée sur Safari 16.4 à 17.3 (R2)

**Fichiers :** `ui/commun.js` (`estAffiche`) ; test existant dans `e2e_fumee.mjs`, ligne 1146.

**Cause probable :** sans `checkVisibility`, il ne reste que `getClientRects()`, et WebKit donne une place aux éléments d'un `<details>` fermé.

- [ ] Le test qui échoue existe déjà : `true,true,true` au lieu de `false,true,true`.
- [ ] Ajouter `dansSectionRepliee(el): boolean` : vrai si un ancêtre `<details>` sans `open` contient `el` hors de son `<summary>` direct. Remonter tous les ancêtres, pour les sections imbriquées.
- [ ] `estAffiche(el)` devient : a une place, **et** n'est pas dans une section repliée, **et** `checkVisibility()` si elle existe.
- [ ] Étendre le test e2e à une section ouverte dans une section fermée : attendu `false`.
- [ ] Retirer la condition `WEBKIT || !ancien` : le résultat doit maintenant être le même dans Chrome.
- [ ] Contrôle, commit `fix(safari): champ d'une section repliée jamais jugé visible`.

### Tâche 3 : `projection.js` qui ne se charge pas dans WebKit (R2)

**Fichiers :** `ui/calcul.js`, `calcul-worker.js`, `test_js.mjs`.

**Hypothèse à prouver d'abord :** quand le profil change, `annuler()` arrête un Worker qui charge encore ses modules, et WebKit signale ce chargement coupé comme une erreur.

- [ ] Prouver la cause : installer WebKit pour Playwright en local (**téléchargement, avec accord**), ou lancer une branche de diagnostic en CI qui date `new Worker`, `terminate` et l'erreur. Si l'erreur n'arrive pas juste après un `terminate`, s'arrêter et revoir l'hypothèse.
- [ ] Test avec `definirFabriqueWorker` : un Worker qui n'a pas encore envoyé `{ pret: true }` n'est **pas** arrêté quand la clé change ; son ancienne promesse est rejetée avec `annulé` ; la nouvelle demande reçoit le bon résultat.
- [ ] `calcul-worker.js` envoie `{ pret: true }` une fois ses modules chargés.
- [ ] `ui/calcul.js` : `annuler()` n'appelle `terminate()` que si le Worker est prêt. Sinon il le garde, et la réponse périmée est ignorée grâce à son `id`.
- [ ] Contrôle. En CI, `fumee-webkit` doit réussir **trois fois de suite** avant de conclure.
- [ ] Ne pas élargir la tolérance `coupures` du test : elle cacherait une vraie panne.

### Tâche 4 : protéger `main`, choisir l'hébergement, corriger le README (R3, R23)

**Fichiers :** `README.md` (lignes 268 à 285), PR 16.

- [ ] Une fois `fumee-webkit` au vert sur `main` : rendre obligatoires `tests`, `fumee` et `fumee-webkit` avant fusion (**réglage GitHub, avec accord**). Indispensable avant Cloudflare, qui publie `main` sans attendre les tests.
- [ ] Mettre la PR 16 à jour depuis `main`, attendre les trois contrôles, puis la fusionner **avec accord**.
- [ ] README : GitHub Pages publie `main`. Retirer la branche `dev`, qui n'existe pas, et le trajet `dev` vers `main`.
- [ ] Après la première mise en ligne : vérifier les en-têtes avec `curl -I`, une adresse inconnue (404), l'installation et l'ouverture hors connexion.

---

# Lot 1. Calculs

### Tâche 5 : dette du prêt immobilier en cours (R6)

**Fichiers :** `locatif.js` (à côté de `dureeCredit`), `projection.js` lignes 419 à 421 et 641, `moteur.js` lignes 736 à 738, `test_revue.mjs`.

**Produit :** `capitalRestantLogement(logement, tauxParDefaut = 3.5, aujourdhui = new Date()): (annees: number) => number`.

- [ ] Test, avec 250 000 € à 3,5 % sur 20 ans :

```js
const du = capitalRestantLogement({ creditRestant: 250000, tauxCredit: 3.5, finCredit: "2046-12" }, 3.5, new Date(2026, 11, 15));
assert.deepEqual([0, 5, 10, 15, 20].map((a) => Math.round(du(a))), [250000, 202816, 146624, 79701, 0]);
```

- [ ] Autres tests : taux 0 (ligne droite) ; taux et fin absents (valeurs finies, décroissantes, 0 à la fin de `dureeCredit`) ; aucun crédit (toujours 0).
- [ ] Formule : annuité constante sur `dureeCredit(...).annees`. La date de fin saisie fait foi, pas la mensualité.
- [ ] `projection.js` : `detteEx` prend `du(y + 1)` en fin d'année, et reste à 0 après la revente. Supprimer `remboursementEx`.
- [ ] `moteur.js` : `venteA(y)` retire `du(y)`.
- [ ] Test de bout en bout : `projeterCentral` donne une dette de 146 624 € à 55 ans pour un profil de 45 ans.
- [ ] Contrôle, commit `fix(projection): dette du logement selon l'échéancier réel`.

### Tâche 6 : crédit à la consommation qui se termine (R7)

**Fichiers :** `credits.js`, `moteur.js` ligne 650 (`banqueDe`), `test_credits.mjs`, `test_revue.mjs`.

**Produit :** `mensualitesConsoAn(profil, annees, aujourdhui = new Date()): number`.

- [ ] Test : crédit auto de 390 € par mois qui finit en décembre 2027, vu de décembre 2026. `mensualitesConsoAn` vaut 390 pour 0 an et 0 pour 1 an. Sans liste de crédits, `creditsMensuels` saisi reste compté toutes les années (fin inconnue).
- [ ] Test : dans `achatResidence`, `banqueCharges` est identique avec et sans ce crédit pour tout point à partir de 1 an.
- [ ] Ne compter que les crédits dont `moisRestants > 12 × annees`, ou dont la fin est inconnue.
- [ ] `banqueDe` appelle cette fonction pour l'année `y`. `credits.js` importe déjà `moteur.js` : n'utiliser l'import qu'à l'intérieur de la fonction.
- [ ] La mensualité libérée n'est pas ajoutée à l'épargne : l'écran le dit en une phrase sous « Ton taux d'endettement ».
- [ ] Contrôle, commit `fix(achat): un crédit terminé ne pèse plus sur l'emprunt`.

### Tâche 7 : plafond du Livret Jeune en couple (R8)

**Fichiers :** `moteur.js` lignes 59, 68, 119 et 447, `test_js.mjs`.

**Produit :** `nbJeunes: 0 | 1 | 2` dans le résultat de `normaliserFoyer`.

- [ ] Test : plafond de 1 600 € pour un couple 40 et 24 ans, 3 200 € pour 24 et 23 ans, 1 600 € pour une personne de 22 ans.
- [ ] Le nombre de personnes d'une enveloppe `condition: "jeune"` est `nbJeunes`. Les autres enveloppes ne changent pas.
- [ ] `projection.js` ligne 702 (`situationFuture`) recalcule aussi `nbJeunes`.
- [ ] Contrôle, commit `fix(plan): Livret Jeune plafonné par personne de 25 ans ou moins`.

### Tâche 8 : impôt sur les retraites d'un couple (R10)

**Fichiers :** `pension.js` lignes 155 à 180, `fiscal.js`, `vues/profil.js` ligne 959, `vues/retraite.js` ligne 414, `test_fiscal.mjs`.

**Produit :** `pensionsApresImpot(pensionsNettesMensuelles: number[], { commun: boolean }): number[]` dans `fiscal.js`.

**Attention :** passer 2 parts à `apresImpot` ne corrige rien, car elle multiplie aussi le revenu par le nombre de parts. Il faut additionner les deux pensions.

- [ ] Test : `[3000, 0]` en commun laisse plus de net que `[3000]` seul ; `[2000, 2000]` en commun égale `impotBareme(revenuImposablePension(48000, { pensionnes: 2 }), 2)` réparti par moitié ; pour des concubins, chacun est calculé seul.
- [ ] L'impôt commun est réparti au prorata des pensions. Les enfants ne sont pas comptés : ils ne sont en général plus à charge.
- [ ] Brancher la fonction sur l'estimation automatique et sur les deux écrans, pour qu'ils affichent le même montant.
- [ ] Contrôle, commit `fix(retraite): impôt des pensions calculé pour le foyer`.

### Tâche 9 : impôt payé lors des rééquilibrages (R5)

La plus délicate du lot : elle change presque tous les montants à long terme. La faire après les tâches 5 à 8.

**Fichiers :** `projection.js` lignes 643 à 680, `vues/trajectoire.js` ligne 226, `fiches.js`, `test_revue.mjs`.

**Produit :** `impotsReequilibrage(plan, v, base, cible, profil, tauxDe, comptes): number`, exportée.

- [ ] Tests :
  - 100 000 € en PEA dont 50 000 € versés, cible à 80 000 € : 20 000 × 50 % × taux du PEA du plan (18,6 %), soit 1 860 € ;
  - passage du fonds euros aux unités de compte dans la même assurance-vie : 0 € ;
  - vente de livrets : 0 € ;
  - classe sans gain : 0 € ;
  - rendements nuls : la projection conserve toujours l'argent à l'euro près.
- [ ] Calcul : comparer `repartirEnEnveloppes` avant et après. Pour chaque compte dont le montant baisse, impôt = baisse × part de gain de la classe × `tauxDe(compte)`. Les deux assurances-vie comptent pour une seule enveloppe.
- [ ] Prélever l'impôt sur la cible, au prorata, sans toucher à l'or gardé. Ne rien calculer si aucune classe imposable ne baisse.
- [ ] Ne pas appliquer l'abattement annuel de l'assurance-vie : même convention prudente que `impotsSortie`. L'écrire dans « Comment c'est calculé ».
- [ ] Exposer `point.impotReequilibrage`, l'afficher en Avancé dans le détail, et corriger la note qui dit que cet impôt est ignoré.
- [ ] Comparer avant et après sur les 3 profils de la revue. Attendu : environ −3 à −5 %, et −10 à −12,5 % pour 303 000 € sans épargne. Un écart très différent veut dire que le calcul est à revoir.
- [ ] Performance : le Monte-Carlo complet prend 1 074 ms aujourd'hui sur ce Mac. Maximum accepté : 1 600 ms.
- [ ] Contrôle, commit `fix(projection): impôt des ventes de rééquilibrage déduit`.

### Tâche 10 : rendement des livrets (R11)

**Fichiers :** `plan.js` ligne 302, `test_js.mjs`.

- [ ] Test : `PLAN.hypotheses.rendements.securite` et `.projet` valent `TAUX_LIVRETS.livretA`.
- [ ] Importer `TAUX_LIVRETS` depuis `fiscal.js`. Un plan personnalisé garde sa valeur.
- [ ] Contrôle, commit `fix(plan): rendement des livrets aligné sur le Livret A`.

### Tâche 11 : un âge qui avance (R9)

**Fichiers :** `ui/commun.js` (schéma, `PROFIL_VIDE`), `app.js` (`entrerProfil`), `vues/profil.js`, `types.d.ts`, `test_revue.mjs`.

**Produit :** champs `ageSaisiLe` et `conjoint.ageSaisiLe` (`"AAAA-MM"`), et `vieillirProfil(profil, aujourdhui): { profil, changements: { qui: "toi" | "conjoint", avant: number, apres: number }[] }`.

- [ ] Tests :
  - 41 ans saisis en 2026-12 : 41 en novembre 2027, 42 en décembre 2027, 44 en janvier 2030 ;
  - ouvrir deux fois le même jour ne vieillit qu'une fois ;
  - ancien profil sans date : date de dernière modification de la fiche, sinon le mois courant, et aucun vieillissement inventé ;
  - date future ou illisible : aucun changement ;
  - le résultat passe `validerProfil` sans correction.
- [ ] Changer l'âge à l'écran remet `ageSaisiLe` au mois courant.
- [ ] Prévenir : « Ton âge est passé de 41 à 42 ans. Corrige-le si ton anniversaire n'est pas encore passé. »
- [ ] Le profil d'exemple et les liens partagés ne vieillissent pas.
- [ ] Contrôle, contrôle d'écran du lot, commit `feat(profil): l'âge avance avec le temps`.

---

# Lot 2. Données et confidentialité

### Tâche 12 : « Mon plan » dans la sauvegarde (R12)

**Fichiers :** `ui/commun.js`, `ui/donnees.js`, `app.js`, `test_revue.mjs`.

**Produit :** `validerPlan(brut, reference = PLAN): { plan, corrections }`.

- [ ] Tests : aller-retour export puis import identique ; clé inconnue retirée ; nombre remplacé par du texte : valeur par défaut et correction signalée ; texte contenant `<` ou `>` refusé ; `__proto__` écarté ; ancien fichier sans plan accepté.
- [ ] L'export ajoute `plan: { plan, majLe }` si un plan personnalisé existe. Le format du fichier reste 2.
- [ ] L'import annonce « Ce fichier contient aussi un plan personnalisé » et demande s'il faut remplacer le plan actuel.
- [ ] Passer aussi par `validerPlan` à la lecture de `planLocal`. Un plan illisible est mis de côté, jamais écrasé.
- [ ] Échapper les libellés de plan insérés en HTML.
- [ ] Contrôle, commit `feat(donnees): plan personnalisé dans la sauvegarde`.

### Tâche 13 : « Mon plan » dans la synchronisation (R12)

**Fichiers :** `sync.js` lignes 139 à 235, `ui/synchro.js`, `test_sync.mjs`. Lire d'abord la partie synchronisation de `git show 2bddc39:CLAUDE.md`.

**Utilise :** `validerPlan` (tâche 12).

- [ ] Tests : le plan le plus récent (`majLe`) l'emporte ; plan présent d'un seul côté : gardé ; plan distant invalide : ignoré ; une ancienne version réécrit le groupe sans plan : l'appareil à jour garde le sien et le republie.
- [ ] Ajouter `planLocal` aux clés synchronisables et à `assainirInstantane`. Revenir au plan par défaut enregistre `{ plan: null, majLe }`, pour que le retour se propage.
- [ ] Après réception, recalculer et afficher « Plan mis à jour depuis un autre appareil ».
- [ ] Contrôle, commit `feat(sync): plan personnalisé synchronisé`.

### Tâche 14 : conflit de synchronisation visible (R13)

**Fichiers :** `sync.js` (`fusionnerInstantanes`, `synchroniser`), `ui/synchro.js`, `test_sync.mjs`.

**Produit :** `fusionnerInstantanes(local, distant, { depuis = "" } = {})`, qui renvoie aussi `conflits: { id, nom, copie }[]`. `depuis` est la date `derniere` de l'appareil.

- [ ] Tests : fiche modifiée des deux côtés après `depuis` : la plus récente garde sa place, l'autre devient « Nom (copie du 28/12) » ; modifiée d'un seul côté : aucune copie ; seuls les relevés diffèrent : fusion actuelle, aucune copie ; deux appareils règlent le même conflit : une seule copie.
- [ ] L'identifiant de la copie se déduit de l'identifiant et de la date de la version perdante. C'est ce qui évite les doublons.
- [ ] Message : « Ce profil a été modifié sur deux appareils. Les deux versions sont gardées. »
- [ ] Contrôle, commit `fix(sync): aucune version perdue en cas de conflit`.

### Tâche 15 : anonymisation (R14)

**Fichiers :** `anonymisation.json`, `anonymisation.js`, `serveur.py` (portage exact), `test_anonymisation.mjs`, `test_routage.py`. Lire d'abord la partie anonymisation de l'ancien CLAUDE.md.

**Produit :** `chiffrerLettres(texte): string` : « trois cent mille euros » devient « 300000 euros », puis suit le chemin normal des montants.

- [ ] Ajouter au corpus commun, avec les mêmes résultats en JavaScript et en Python :
  - « trois cent mille euros », « cent mille balles », « quatre-vingt-dix mille € », « un million d'euros » : montant masqué ;
  - « je suis Paul », « je m'appelle Paul Martin » : `[nom]` ;
  - « je travaille chez Airbus », « salarié de Thales » : `[employeur]` ;
  - inchangés : « je suis marié », « je suis Français », « deux enfants », « dans dix ans ».
- [ ] Ne convertir les nombres en lettres que devant euro(s), € ou balles.
- [ ] La recherche locale dans les fiches garde le texte d'origine : vérifier qu'une question sur l'abondement d'une entreprise trouve toujours sa fiche.
- [ ] Contrôle, commit `fix(anonymisation): montants en lettres, prénoms et employeurs masqués`.

### Tâche 16 : retirer Turnstile (R15)

**Fichiers :** `worker.js` (`turnstileOk` et ses appels), `sync.js` ligne 294, `README.md` ligne 320, `test_sync.mjs` ligne 198.

- [ ] Remplacer le test ligne 198 : avec `TURNSTILE_SECRET_KEY` définie, une écriture valide est acceptée.
- [ ] Retirer le code, l'option `jetonTurnstile` et la mention du README. Garder le conseil de limite de débit Cloudflare.
- [ ] Contrôle, contrôle d'écran du lot, commit `refactor(worker): retrait de Turnstile, incompatible avec la CSP`.

---

# Lot 3. Expérience utilisateur

### Tâche 17 : « Mon plan en 5 questions » cohérent (R16, R17)

**Fichiers :** `ui/decouverte.js`, `moteur.js` (`profilDepuisDecouverte`), `vues/profil.js` lignes 57 à 63, `test_js.mjs`, `e2e_fumee.mjs`.

**Produit :** `conseilRisque(age): { ok: string[], texte: string }` dans `moteur.js`, sorti de `vues/profil.js`.

- [ ] Tests : le profil de risque créé est toujours dans `conseilRisque(age).ok`, de 18 à 80 ans ; les placements créés sont exactement ceux saisis.
- [ ] Risque par défaut : le premier choix conseillé, soit Dynamique avant 40 ans et Équilibré ensuite. À partir de 40 ans, mettre `equilibre` en tête de `ok`.
- [ ] La question 4 demande trois montants : livrets, bourse (PEA, compte-titres), assurance-vie. Ils passent par `repartirGroupe`. Il reste 5 questions.
- [ ] Le texte d'aide utilise `libelleOnglet("profil", niveau)` au lieu de « Mon profil » écrit en dur. Le message affiché après la création fait déjà ainsi : prendre le niveau du moment à l'affichage, pas celui de la création.
- [ ] Refaire le parcours à l'écran avec 41 ans, 2 600 €, 300 € et 60 000 € : aucun avertissement sur le risque.
- [ ] Contrôle, commit `fix(decouverte): placements réels et risque conforme au conseil`.

### Tâche 18 : formulaire plus court sur téléphone (R18)

**Fichiers :** `index.html`, `vues/profil.js`, `e2e_fumee.mjs`.

- [ ] Test e2e en 375 × 812 : à l'ouverture, 3 écrans au plus en Débutant et 5 au plus en Avancé (aujourd'hui 4,8 et 8,1).
- [ ] Sous 700 px, chaque bloc devient une section repliable avec un résumé (« Placements : 60 000 € »). « Toi » est ouvert, les autres sont fermés. Réutiliser `ouvrirPli` et `suivrePlis`, qui retiennent l'état.
- [ ] Une section qui contient une erreur s'ouvre et l'indique dans son titre. Un lien vers un champ ouvre sa section.
- [ ] Les montants du résumé sont masqués par le mode discrétion.
- [ ] Contrôle, axe-core sans violation, commit `feat(profil): sections repliables sur téléphone`.

### Tâche 19 : or et bitcoin au niveau Débutant (R19)

**Fichiers :** `vues/accueil.js` (`blocMois`), `niveaux.js`, `test_niveaux.mjs`.

- [ ] Test : en Débutant, les versements sur l'or et le bitcoin forment une seule ligne « Or et bitcoin (facultatif) » dont le montant est leur somme. Aux autres niveaux, rien ne change. Le total versé est le même partout.
- [ ] La ligne mène à la fiche et dit : « Ces placements peuvent beaucoup baisser. Tu peux les laisser de côté. »
- [ ] Contrôle, contrôle d'écran du lot, commit `feat(accueil): or et bitcoin regroupés pour les débutants`.

---

# Lot 4. Assistant

### Tâche 20 : nouvelle mesure de l'IA (R20)

**Fichiers :** `eval/` (campagne existante), `eval/RESULTATS-30.md`.

- [ ] Annoncer le coût estimé de la campagne et attendre l'accord de Brice : elle utilise sa clé OpenAI.
- [ ] Relancer les 30 questions avec les mêmes règles de notation, puis faire relire les réponses à Brice.
- [ ] Publier le résultat à côté de l'ancien (12 sur 27), même s'il est moins bon. Ces 30 questions ayant servi à corriger, le dire dans la page.
- [ ] Classer les erreurs restantes : fiche manquante, recherche, ou modèle. Seules les deux premières se corrigent dans le projet.

---

# Lot 5. Barèmes 2027

### Tâche 21 : `fiscalite/2027.js` (R4)

**Démarre** le jour où la loi de finances et la loi de financement de la Sécurité sociale paraissent au Journal officiel. Passe alors devant les autres lots.

**Fichiers :** `fiscalite/2027.js`, `fiscal.js` lignes 18 et 19, `plan.js`, `fiches.js`, `jsconfig.json`, `service-worker.js` (liste SHELL), `test_fiscal.mjs`. Suivre `docs/adr/0004-versionnement-annuel-des-baremes.md`.

- [ ] Lire le texte promulgué et la décision du Conseil constitutionnel. Aucun chiffre ne vient d'un article de presse.
- [ ] Vérifier un par un : tranches et décote, plafond du quotient familial, abattement de 10 % des pensions, prélèvements sociaux, assurance-vie, dons familiaux, PASS, PER, seuils micro, exit tax.
- [ ] `DON_LOGEMENT_NEUF` se termine le 31 décembre 2026 : retirer ou prolonger selon le texte.
- [ ] Écrire d'abord les tests avec des exemples officiels (impots.gouv.fr ou BOFiP), puis le fichier.
- [ ] `node outils/comparer-millesimes.mjs 2026 2027` : relire chaque ligne modifiée avec sa source.
- [ ] 1er février 2027 : taux du Livret A et du LEP. Puis la date de vérification des fiches.
- [ ] Contrôle, commit `feat(fiscalite): barèmes 2027`.

---

# Lot 6. Ménage

### Tâche 22 : prix au m² aberrants (R25)

**Fichiers :** `outils/decouper-dvf.py`, `dvf/`, `immobilier.js`, `test_immobilier.mjs`.

- [ ] Test : Civray (18066) à 50 € et Blevaincourt (88062) à 130 € ne sont plus proposés ; Saint-Tropez, Saint-Jean-Cap-Ferrat et Val-d'Isère gardent leur prix.
- [ ] Règle : un prix sous 25 % de celui du département est remplacé par le prix du département, et l'écran le dit (« estimation du département »).
- [ ] Compter les communes touchées avant d'écrire. Au-delà de 100, revoir le seuil avec Brice.
- [ ] Contrôle, commit `fix(immobilier): prix aberrants remplacés par ceux du département`.

### Tâche 23 : doublons et vieilles branches (R24)

- [ ] Comparer chaque fichier `… 2.json` à l'original et montrer les différences à Brice. Supprimer **après son accord** (4 fichiers et le dossier vide `docs/adr 2`).
- [ ] Lister les branches locales et distantes déjà fusionnées dans `main`, puis supprimer **après accord**. Ne pas toucher aux branches ouvertes dans un worktree.

### Tâche 24 : vérification des types (R22)

**Fichiers :** `jsconfig.json`, `types.d.ts`, un module à la fois.

- [ ] Ajouter `// @ts-check` et corriger, un commit par module, dans cet ordre : `locatif.js`, `pension.js`, `projection.js`, `sync.js`, `anonymisation.js`.
- [ ] Aucun changement de comportement : les tests restent identiques.

### Tâche 25 : découper les gros fichiers (R21)

En dernier : ce travail déplace les lignes citées dans tout ce plan.

- [ ] `moteur.js` : sortir le bloc achat (`banqueDe`, `locatifFinancable`, `financement`, `achatResidence`) dans `achat.js`. `moteur.js` réexporte ces fonctions, donc aucun import ne change ailleurs. Mettre à jour SHELL et la table de CLAUDE.md.
- [ ] `app.js` : sortir les réglages de « Mon plan » dans `vues/mon-plan.js`, avec `rendreMonPlan()` et `monterMonPlan()`.
- [ ] Déplacement pur, un commit par fichier, aucun test modifié. `index.html` reste tel quel : son CSS dans la page est une règle du projet.
- [ ] Contrôle et test navigateur complet.

---

# Hors de ce plan

Chaque fonction nouvelle demande une étude des règles, puis son propre plan, après le lot 5 :

1. **Pension de réversion (R27)** : la plus utile aux couples.
2. **IFI et contributions sur les hauts revenus (R26)** : concerne moins de monde.
3. **Régime Jeanbrun (R28)** : attendre le texte de 2027.

Constaté et laissé de côté : « acheter dans 5 ans » (`projetRP.horizonAnnees`) ne se rapproche pas non plus avec le temps. À traiter après la tâche 11 si elle convient.

**Zones non lues pendant la revue**, à relire avant de déclarer le projet propre : `ui/import-releve.js`, `vues/suivi.js`, le reste de `vues/profil.js` et de `app.js`, `devises.js`, `recap.js`, `historique.js`, le contenu des fiches. Prévoir aussi un essai sur un vrai iPhone.
