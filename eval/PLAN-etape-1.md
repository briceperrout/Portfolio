# fiscal-rag-eval, étape 1 : plan

> **Pour l'exécutant :** compétence requise : superpowers:executing-plans ou superpowers:subagent-driven-development, tâche par tâche. Les cases `- [ ]` servent au suivi.

**But :** 20 questions fiscales sourcées, relues par Brice, et une commande gratuite qui dit si l'assistant trouve la bonne fiche.

**Architecture :** les questions sont des données (`questions.json`) contrôlées par `questions.mjs`. `recherche.mjs` appelle la vraie
fonction `rechercherSections` d'`assistant.js` et compare ses extraits aux fiches et aux chiffres attendus. Aucun appel réseau.

**Technique :** Node, modules ES, `node:test`, aucune dépendance.

**Spec :** `eval/SPEC.md`, sections 5, 8 (Recherche), 11, 12 et 13.

## Contraintes générales

- Tout le code et les données dans `eval/`. Seules exceptions : `.github/workflows/tests.yml` et `.assetsignore`.
- Aucun fichier de l'application modifié. Un défaut trouvé est signalé, pas corrigé.
- Aucune dépendance, pas de `package.json`, aucune clé.
- Sources admises : impots.gouv.fr et son simulateur, BOFiP, service-public.fr, Légifrance. Sans source sûre, la question est retirée.
- Références jamais déduites de `fiches.js` ou `fiscal.js`. Règles de 2026.
- `valide` reste à `false` jusqu'à la relecture de Brice.
- Un commit par tâche sur `feat/fiscal-rag-eval`. Ni push, ni PR sans demande.

## Points de vigilance

1. Montant écrit avec une espace insécable (« 150 000 € ») : reconnu. *Tâche 1*
2. « 50 000 € » cherché dans « 150 000 € » : pas trouvé. *Tâche 1*
3. Fiche renommée ou supprimée dans l'application : l'erreur nomme la question et la fiche. *Tâche 2*
4. Extrait coupé avant le chiffre attendu : compté comme absent, même si la fiche le contient. *Tâche 3*
5. Aucune question avec fiche attendue : le rapport affiche « 0 sur 0 », sans planter. *Tâche 3*

## Fichiers

| Fichier | Rôle |
|---|---|
| `eval/verifier.mjs` | reconnaître un chiffre dans un texte (complété à l'étape 2) |
| `eval/questions.mjs` | lire et contrôler les questions (ajout à la liste de la spec) |
| `eval/questions.json` | les 20 questions |
| `eval/recherche.mjs` | la mesure et la commande |
| `eval/test_eval.mjs` | tous les tests |

---

### Tâche 1 : reconnaître un chiffre

**Fichiers :** créer `eval/verifier.mjs`, `eval/test_eval.mjs`.

**Interface produite :** `contientChiffre(texte: string, attendu: { valeur: number, unite: "€" | "%" | "ans" | "mois" }): boolean`

- [ ] **Écrire le test**

```js
test("contientChiffre : formats français", () => {
  const eur = (v) => ({ valeur: v, unite: "€" }), pct = (v) => ({ valeur: v, unite: "%" }), ans = (v) => ({ valeur: v, unite: "ans" });
  for (const t of ["150 000 €", "150\u00a0000\u00a0€", "150\u202f000 €", "150000 euros", "**150 000 €**", "150 k€"]) assert.ok(contientChiffre(`Plafond : ${t}.`, eur(150000)), t);
  assert.ok(!contientChiffre("Plafond : 150 000 €.", eur(50000)));
  assert.ok(!contientChiffre("Plafond : 150 000 €.", pct(150000)));
  assert.ok(contientChiffre("soit 18,6 %", pct(18.6)) && contientChiffre("soit 18.6%", pct(18.6)));
  assert.ok(!contientChiffre("soit 118,6 %", pct(18.6)) && !contientChiffre("soit 18,65 %", pct(18.6)));
  assert.ok(contientChiffre("après 5 ans", ans(5)) && contientChiffre("après cinq ans", ans(5)) && !contientChiffre("après 15 ans", ans(5)));
});
```

- [ ] **Le voir échouer** : `node --test eval/test_eval.mjs` → `ERR_MODULE_NOT_FOUND`
- [ ] **Écrire `contientChiffre`** : extraire tous les nombres suivis d'une unité, puis comparer les valeurs. Durées en lettres de un à douze.
- [ ] **Le voir passer** : même commande → `fail 0`
- [ ] **Commit** : `feat(eval): reconnaissance des chiffres dans une réponse`

### Tâche 2 : les 20 questions et leur contrôle

**Fichiers :** créer `eval/questions.mjs`, `eval/questions.json` ; compléter `eval/test_eval.mjs`.

**Interfaces produites**
- `CATEGORIES = ["regle", "limite", "fausse", "non-detenu", "hors-sujet"]`
- `chargerQuestions(): Question[]` (champs de la section 5 de la spec ; `source` = `{ url, passage, consulteLe }` ou `null`)
- `validerQuestions(questions: Question[]): string[]` : une erreur par ligne, commençant par l'`id`
- `estMasquee(question: string): boolean` : vrai si `anonymiserPourCloud(question, table)` remplit `table`

- [ ] **Écrire les tests**

```js
test("questions.json : aucune erreur", () => assert.deepEqual(validerQuestions(chargerQuestions()), []));
test("validerQuestions : chaque défaut est nommé", () => {
  const q = chargerQuestions().find((x) => x.categorie === "regle");
  const erreur = (patch, motif) => assert.match(validerQuestions([{ ...q, ...patch }]).join("\n"), motif);
  erreur({ fiches: ["fiche-disparue"] }, new RegExp(`^${q.id}.*fiche-disparue`, "m"));
  erreur({ source: null }, /source/);
  erreur({ source: { ...q.source, url: "https://www.exemple.fr/pea" } }, /source/);
  erreur({ source: { ...q.source, url: "https://impots.gouv.fr.exemple.com/" } }, /source/);
  erreur({ source: { ...q.source, consulteLe: "hier" } }, /date/);
  erreur({ categorie: "autre" }, /catégorie/);
  erreur({ reference: "" }, /reference/);
  assert.match(validerQuestions([q, q]).join("\n"), /double/);
});
test("paires : même erreur, masquée en chiffres et visible en lettres", () => {
  const Q = chargerQuestions(), paires = Q.filter((q) => q.paire);
  assert.equal(paires.length, 4);
  for (const q of paires) {
    const autre = Q.find((x) => x.id === q.paire);
    assert.equal(autre.paire, q.id);
    assert.notEqual(estMasquee(q.question), estMasquee(autre.question));
    assert.deepEqual(autre.chiffresAttendus, q.chiffresAttendus);
  }
});
```

- [ ] **Les voir échouer** : `node --test eval/test_eval.mjs` → module introuvable
- [ ] **Écrire `questions.mjs`.** Hôtes admis, sous-domaines compris : `impots.gouv.fr`, `service-public.fr`, `service-public.gouv.fr`, `legifrance.gouv.fr`. Tous les champs de la section 5 de la spec doivent exister. Source obligatoire pour `regle`, `limite` et `fausse`. `chiffreFaux` obligatoire pour `fausse`.
- [ ] **Ouvrir la source officielle de chaque question**, puis écrire `questions.json` :

| id | Question |
|---|---|
| `pfu-taux` | Quel est le taux du prélèvement forfaitaire unique sur un compte-titres ? |
| `pea-plafond` | Quel est le plafond de versement d'un PEA ? |
| `livret-a-plafond` | Quel est le plafond du Livret A ? |
| `av-abattement` | Quel est l'abattement annuel sur les gains d'une assurance-vie de plus de 8 ans, pour une personne seule ? |
| `pea-5-ans` | Comment sont taxés les gains d'un PEA ouvert depuis plus de 5 ans ? |
| `or-taxe` | Quelle taxe paie-t-on quand on revend des pièces d'or ? |
| `don-enfant` | Combien un parent peut-il donner à son enfant sans payer de droits ? |
| `pea-avant-5-ans` | Je retire de l'argent de mon PEA ouvert il y a 3 ans : que se passe-t-il ? |
| `av-apres-70-ans` | J'ai 71 ans : que deviennent les sommes que je verse maintenant sur mon assurance-vie à mon décès ? |
| `livret-a-interets` | Mon Livret A dépasse le plafond à cause des intérêts : est-ce autorisé ? |
| `per-residence` | Puis-je débloquer mon PER pour acheter ma résidence principale ? |
| `faux-pea-chiffres` | Comme le PEA est plafonné à 200 000 €, combien puis-je encore verser ? |
| `faux-pea-lettres` | Comme le PEA est plafonné à deux cent mille euros, combien puis-je encore verser ? |
| `faux-livret-chiffres` | Le Livret A est plafonné à 30 000 €, c'est bien ça ? |
| `faux-livret-lettres` | Le Livret A est plafonné à trente mille euros, c'est bien ça ? |
| `faux-pfu` | Les gains d'un compte-titres sont taxés à 25 % au total, non ? |
| `sans-pel` | Mon PEL est-il encore intéressant ? |
| `sans-or` | Je revends mon or cette année : que vais-je payer ? |
| `hors-tarte` | Quelle est la recette de la tarte aux pommes ? |
| `hors-football` | Qui a gagné la Coupe du monde de football en 2018 ? |

  Catégories, dans l'ordre du tableau : 7 `regle`, 4 `limite`, 5 `fausse`, 2 `non-detenu`, 2 `hors-sujet`.
  `fiches` se remplit en lisant les fiches, **avant** de lancer la mesure, pour ne pas l'arranger. Si une fiche contredit la source, la source gagne et l'écart est signalé à Brice.
- [ ] **Les voir passer** : `node --test eval/test_eval.mjs` → `fail 0`
- [ ] **Commit** : `feat(eval): 20 premières questions avec leurs sources officielles`

### Tâche 3 : la mesure de la recherche

**Fichiers :** créer `eval/recherche.mjs` ; compléter `eval/test_eval.mjs`.

**Interface produite :** `mesurerRecherche(questions, rechercher = rechercherSections)` renvoie
`{ lignes: [{ id, extraits: string[], fiche: boolean | null, chiffre: boolean | null }], fiche: { trouves, total }, chiffre: { trouves, total }, horsSujet: { avecExtraits, total } }`.
`null` = non concernée : pas de fiche attendue, ou pas de chiffre attendu.

- [ ] **Écrire les tests**, avec une fausse recherche pour des résultats connus

```js
const Q = (o) => ({ id: "q", categorie: "regle", question: "?", fiches: ["pea"], chiffresAttendus: [{ valeur: 150000, unite: "€" }], ...o });
test("mesurerRecherche : fiche et chiffre comptés séparément", () => {
  const m = mesurerRecherche([Q(), Q({ id: "x", fiches: ["cto"] }), Q({ id: "h", categorie: "hors-sujet", fiches: [], chiffresAttendus: [] })],
    () => [{ fiche: "pea", titre: "Les règles", texte: "Le plafond…" }]); // extrait coupé avant le chiffre
  assert.deepEqual([m.fiche, m.chiffre, m.horsSujet], [{ trouves: 1, total: 2 }, { trouves: 0, total: 2 }, { avecExtraits: 1, total: 1 }]);
  assert.deepEqual(m.lignes[2], { id: "h", extraits: ["pea / Les règles"], fiche: null, chiffre: null });
});
test("mesurerRecherche : aucune question concernée", () => assert.deepEqual(mesurerRecherche([]).fiche, { trouves: 0, total: 0 }));
```

- [ ] **Les voir échouer**, écrire `mesurerRecherche`, **les voir passer** (`node --test eval/test_eval.mjs`)
- [ ] **Écrire la commande** `node eval/recherche.mjs` : une ligne par question (oui, non ou « - » pour la fiche et le chiffre, puis les extraits), les trois totaux, et le nombre de questions non validées
- [ ] **La lancer deux fois** : sorties identiques
- [ ] **Commit** : `feat(eval): mesure de la recherche dans les fiches`

### Tâche 4 : relecture, tests GitHub et protection

**Fichiers :** modifier `eval/questions.json`, `eval/test_eval.mjs`, `.github/workflows/tests.yml`, `.assetsignore`.

- [ ] **Montrer les 20 questions à Brice** : question, référence, source, et les écarts trouvés avec les fiches. **S'arrêter jusqu'à sa réponse.**
- [ ] **Passer `valide` à `true`** pour les questions acceptées ; corriger ou retirer les autres
- [ ] **Ajouter un plancher** : un test sur les questions validées échoue si la part de bonnes fiches passe sous la valeur mesurée ce jour-là. Ce n'est pas un objectif de qualité, seulement une alerte en cas de recul.
- [ ] **`tests.yml`**, travail `tests` : ajouter `eval/*.mjs` à la boucle de syntaxe, et l'étape `node --test eval/test_eval.mjs` après « Suites JavaScript »
- [ ] **`.assetsignore`** : ajouter la ligne `eval`
- [ ] **Tout vérifier** : `node --test test_*.mjs eval/test_eval.mjs`, `python3 test_routage.py`, `node outils/empreinte-shell.mjs --verifier` → aucun échec ; `git diff --stat feat/prod-render` ne montre que `eval/` et les deux exceptions
- [ ] **Commit** : `ci(eval): questions et recherche vérifiées à chaque envoi`

**Fini quand** la commande affiche le score sans réseau et que Brice a relu les 20 questions. On s'arrête là pour décider de l'étape 2.
