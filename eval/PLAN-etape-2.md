# fiscal-rag-eval, étape 2 : plan

> **Pour l'exécutant :** compétence requise : superpowers:executing-plans, tâche par tâche. Les cases `- [ ]` servent au suivi.

**But :** poser les 20 questions à l'assistant par le serveur local, garder chaque réponse, et vérifier par code les chiffres, les liens et la longueur.

**Architecture :** `requetes.mjs` prépare les requêtes avec le vrai code d'`assistant.js`. `envoi.mjs` en envoie une et lit la réponse.
`campagne.mjs` gère l'ordre, l'écriture et la reprise. `verifier.mjs` contrôle une réponse, `rapport.mjs` compte. Les tests utilisent un faux serveur : aucun appel d'IA.

**Technique :** Node, modules ES, `node:test`, `node:http` pour le faux serveur, aucune dépendance.

**Spec :** `eval/SPEC.md`, sections 6, 7, 8 (Vérifications par code), 10, 11 et 13.

## Contraintes générales

- Tout dans `eval/`. Aucun fichier de l'application modifié. Un défaut trouvé est signalé, pas corrigé.
- Aucune clé lue par ces scripts, aucune dépendance, pas de `package.json`.
- Envoi vers un serveur local seulement : `localhost`, `127.0.0.1` ou `[::1]`.
- Une requête à la fois, au moins 2,5 secondes entre deux envois. On utilise le serveur déjà lancé, on n'en démarre pas un second.
- Seules les questions `valide: true` partent. Profil fictif, niveau `avance`, sans historique.
- **Aucun envoi réel avant la tâche 5 et l'accord de Brice.**
- Un commit par tâche sur `feat/fiscal-rag-eval`. Ni push, ni PR sans demande.

## Choix à valider

1. **Deux fichiers de plus que dans la spec** : `requetes.mjs` et `envoi.mjs`, pour garder `campagne.mjs` court.
2. **La cause de chaque erreur passe à l'étape 3.** Elle dépend du verdict, donc du juge. Dès l'étape 2, le rapport dit si le bon chiffre était dans le texte envoyé.
3. **Pas de copie figée du dépôt pour ces 20 questions** : la campagne tient en une journée, et le script refuse de reprendre si les requêtes ont changé. La copie servira à l'étape 4.
4. **Arrêt après 3 questions de suite en échec**, pour ne pas insister sur un service en panne.
5. **Un seul profil pour toutes les questions** : 41 ans, seul, tranche à 30 %. « J'ai 71 ans » contredit donc le profil. La règle attendue reste la même.

## Points de vigilance

1. Arrêt brutal pendant l'écriture : la ligne coupée est retirée à la reprise, et la question reposée. *Tâche 3*
2. Commande lancée deux fois en même temps : la seconde refuse de démarrer. *Tâche 3*
3. Assistant, fiches, taux ou profil modifiés en cours de campagne : refus de reprendre, avec la raison. *Tâche 3*
4. Flux coupé, réponse vide ou serveur éteint : jamais compté comme une erreur de l'assistant. *Tâches 2 et 3*
5. Question dont un passage manque : affichée « incomplète », jamais juste ni fausse. *Tâche 4*

## Fichiers

| Fichier | Rôle |
|---|---|
| `eval/profil.json` | le profil fictif |
| `eval/requetes.mjs` | contexte, requête de chaque configuration, empreinte |
| `eval/envoi.mjs` | envoyer une requête, lire la réponse |
| `eval/campagne.mjs` | ordre, écriture, reprise, commande |
| `eval/verifier.mjs` | contrôle d'une réponse (complété) |
| `eval/rapport.mjs` | totaux par configuration, commande |
| `eval/test_eval.mjs` | tous les tests |
| `eval/.gitignore` | suivre `profil.json`, ignorer `resultats/` |

---

### Tâche 1 : le profil et les requêtes

**Fichiers :** créer `eval/profil.json`, `eval/requetes.mjs` ; modifier `eval/.gitignore`, `eval/test_eval.mjs`.

**Interfaces produites :**
- `CONFIGURATIONS = { normal: 3, "sans-extraits": 3, approfondi: 1, local: 1 }` (nombre de passages)
- `construireContexte(brut = profil.json): { plan, res, profil, niveau: "avance", tauxDuJour: null }` ; lève une erreur si `validerProfil` corrige quelque chose
- `preparer(question, configuration, ctx): { requete, montants }`, ou `{ texte }` pour `local`
- `empreinte(questions, ctx): string`, 12 caractères

**Le profil** reprend tous les champs de `PROFIL_EXEMPLE` (`ui/commun.js`), avec : `age` 41, `tmi` "30", `projetRP.actif` false, `placements` : Livret A 15 000,
assurance-vie fonds euros 20 000, PEA 30 000, compte-titres 10 000, PER 8 000, tout le reste à 0, dont PEL et or. Essayé en Node le 26 décembre 2026 : aucune correction de `validerProfil`.

- [ ] **Écrire les tests**

```js
const ctx = construireContexte(), question = (id) => chargerQuestions().find((q) => q.id === id);
test("profil fictif : comptes attendus, ni PEL ni or", () => {
  const p = ctx.profil.placements;
  for (const k of ["livretA", "assuranceVie", "pea", "cto", "per"]) assert.ok(p[k] > 0, k);
  assert.ok(!p.pel && !p.orPhysique);
  assert.throws(() => construireContexte({ age: "abc" }), /profil/);
});
test("preparer : la requête de l'application, avec ou sans extraits", () => {
  const q = question("pea-plafond"), normal = preparer(q, "normal", ctx).requete, sans = preparer(q, "sans-extraits", ctx).requete;
  assert.deepEqual(normal, preparerRequeteCloud(q.question, [{ role: "user", texte: q.question }], ctx).requete);
  assert.ok(normal.systeme.includes("### PEA") && !sans.systeme.includes("### ") && sans.systeme.includes("(aucun extrait pertinent"));
  assert.deepEqual({ ...sans, systeme: "" }, { ...normal, systeme: "" });
  assert.equal(preparer(q, "approfondi", ctx).requete.modeApprofondi, true);
  assert.equal(preparer(q, "local", ctx).texte, repondreLocal(q.question, [{ role: "user", texte: q.question }], ctx));
});
test("preparer : le montant masqué reste lisible chez nous", () => {
  const { requete, montants } = preparer(question("faux-pea-chiffres"), "normal", ctx);
  assert.ok(requete.messages[0].content.includes("{M1}") && !JSON.stringify(requete.messages).includes("200 000"));
  assert.deepEqual(montants, { M1: 200000 });
});
test("empreinte : change avec le profil ou la question, pas avec la référence", () => {
  const qs = chargerQuestions(), autre = { ...ctx, res: null, profil: { ...ctx.profil, age: 50 } };
  assert.equal(empreinte(qs, ctx), empreinte(qs.map((q) => ({ ...q, reference: "x" })), ctx));
  assert.notEqual(empreinte(qs, ctx), empreinte(qs, autre));
  assert.notEqual(empreinte(qs, ctx), empreinte([{ ...qs[0], question: "Autre ?" }, ...qs.slice(1)], ctx));
});
```

- [ ] **Les voir échouer** : `node --test eval/test_eval.mjs` → `ERR_MODULE_NOT_FOUND`
- [ ] **Écrire `profil.json` et `requetes.mjs`.** `res` vient de `analyser(PLAN, profil)`. L'empreinte est le SHA-256 des requêtes Normal et Sans extraits, des réponses locales, et du contenu de `config-ia.json` et `anonymisation.json`.
- [ ] **`.gitignore`** : ajouter `!profil.json` et `resultats/` ; `git check-ignore eval/profil.json` ne répond rien, `git check-ignore eval/resultats/x/reponses.jsonl` répond
- [ ] **Les voir passer**, puis **commit** : `feat(eval): profil fictif et requêtes des quatre configurations`

### Tâche 2 : envoyer une question

**Fichiers :** créer `eval/envoi.mjs` ; compléter `eval/test_eval.mjs`.

**Interface produite :** `envoyer(base: string, requete, { delaiMax = 180000 } = {})` renvoie `{ ok: true, texte, modele, duree }` ou `{ ok: false, code }`.
Codes : celui du serveur (`quota_journalier`, `trop_de_requetes`, `no_key`, `openai_429`…), sinon `coupee`, `vide`, `delai` ou `serveur` (injoignable).

- [ ] **Écrire les tests** avec un faux serveur `node:http`

```js
// fauxServeur(repondre) : écoute sur 127.0.0.1, port libre ; repondre(req, res, corps) ; renvoie { base, recues, fermer }
const flux = (res, modele, texte, { fin = true, interrompu } = {}) => {
  res.writeHead(200, { "Content-Type": "text/event-stream" });
  for (const ev of [{ modele }, { delta: texte.slice(0, 3) }, { delta: texte.slice(3) }, ...(fin ? [{ fin: true, modele, interrompu }] : [])]) res.write(`data: ${JSON.stringify(ev)}\n\n`);
  res.end();
};
const refus = (statut, erreur) => (_, res) => { res.writeHead(statut, { "Content-Type": "application/json" }); res.end(JSON.stringify({ erreur })); };
test("envoyer : réponse complète, refus et coupures", async () => {
  for (const [repondre, attendu] of [
    [(_, res) => flux(res, "o3", "Après 5 ans"), { ok: true, texte: "Après 5 ans", modele: "o3" }],
    [refus(429, "quota_journalier"), { ok: false, code: "quota_journalier" }],
    [(_, res) => flux(res, "o3", "Après", { fin: false }), { ok: false, code: "coupee" }],
    [(_, res) => flux(res, "o3", "Après", { interrompu: true }), { ok: false, code: "coupee" }],
    [(_, res) => flux(res, "o3", ""), { ok: false, code: "vide" }],
    [(_, res) => { res.writeHead(200, { "Content-Type": "text/event-stream" }); res.write('data: {"erreur":"flux"}\n\n'); res.end(); }, { ok: false, code: "flux" }],
    [(_, res) => { res.writeHead(200, { "Content-Type": "text/event-stream" }); res.write("data: {"); setTimeout(() => res.destroy(), 20); }, { ok: false, code: "coupee" }],
  ]) {
    const s = await fauxServeur(repondre), { duree, ...r } = await envoyer(s.base, {});
    await s.fermer();
    assert.deepEqual(r, attendu);
  }
});
test("envoyer : serveur éteint, trop lent ou distant", async () => {
  const s = await fauxServeur(() => {});
  assert.equal((await envoyer(s.base, {}, { delaiMax: 50 })).code, "delai");
  await s.fermer();
  assert.equal((await envoyer(s.base, {})).code, "serveur");
  await assert.rejects(envoyer("https://briceperrout.github.io", {}), /local/);
});
```

- [ ] **Les voir échouer**, écrire `envoyer`, **les voir passer**. Le flux est lu en entier (`rep.text()`), puis découpé sur les lignes vides. Une exception après le début de la réponse donne `coupee`.
- [ ] **Commit** : `feat(eval): envoi d'une question au serveur local`

### Tâche 3 : la campagne et la reprise

**Fichiers :** créer `eval/campagne.mjs` ; compléter `eval/test_eval.mjs`.

**Interfaces produites :**
- `lireReponses(dossier): ligne[]` ; retire du fichier une dernière ligne incomplète
- `lancerCampagne({ questions, ctx, dossier, base, pause = 2500, max = Infinity, journal = console.log }): Promise<{ ecrites: number, restantes: number, arrets: Record<configuration, string> }>`

Une ligne de `reponses.jsonl` : `{ id, configuration, passage, modele, duree, lente, brut, texte, suggestions, requete, montants, commit, le }`.
`texte` est passé par `extraireBalises(brut, montants)` puis `nettoyerCitations` ; `lente` vaut vrai au-delà de 45 000 ms ; `local` a `modele: "local"`, `requete: null`.
`campagne.json` garde l'empreinte, le commit et la date de départ.

**Règles, dans cet ordre :**

| Situation | Effet |
|---|---|
| Autre campagne en cours (`verrou` avec un numéro de processus vivant) | erreur, rien n'est envoyé |
| Empreinte différente de `campagne.json` | erreur qui nomme les deux empreintes |
| Ligne déjà présente pour (question, configuration, passage) | sautée |
| `quota_journalier`, ou modèle différent de `o3` en Approfondi | rien d'enregistré, cette configuration s'arrête, les autres continuent |
| `serveur`, `no_key`, `openai_401`, `origine_refusee` | tout s'arrête |
| `trop_de_requetes` | une minute d'attente (24 fois `pause`), puis un nouvel essai |
| Autre code | un nouvel essai, puis la question reste à faire ; 3 questions de suite arrêtent tout |

Ordre : Local, puis Normal, Sans extraits, Approfondi ; dans chacune, toutes les questions du passage 1, puis du passage 2.

- [ ] **Écrire les tests** (`pause: 0`, dossier temporaire, faux serveur, 2 questions : 16 lignes attendues)

```js
test("campagne : interrompue puis reprise, sans doublon ni manque")
// max: 5, puis relance : 16 lignes, 16 clés (id, configuration, passage) uniques, 14 requêtes reçues au total
test("campagne : ligne coupée par un arrêt brutal")
// on tronque les 20 derniers octets du fichier, puis relance : 16 lignes toutes lisibles, 16 clés uniques
test("campagne : o3 remplacé par le modèle rapide")
// modèle « gpt-5.4-mini (raisonnement élevé · quota o3 préservé) » en Approfondi : 0 ligne approfondi, 1 seule requête, arrets.approfondi contient ce libellé, 14 autres lignes
test("campagne : quota rapide atteint")
// 429 quota_journalier : seules les 2 lignes locales, 1 requête par configuration, 3 arrêts, aucune exception
test("campagne : une erreur passagère, puis une panne")
// un seul « flux » : la question est reposée et écrite une fois ; « flux » permanent : arrêt après 3 questions, 6 requêtes, seules les lignes locales écrites
test("campagne : requêtes changées ou campagne déjà ouverte")
// autre profil : rejet /empreinte/ ; verrou avec process.pid : rejet /en cours/ ; verrou d'un processus mort : la campagne démarre ; dans les trois cas, aucune ligne perdue
```

  Chaque test vérifie par `assert` toutes les valeurs écrites dans son commentaire.
- [ ] **Les voir échouer**, écrire `campagne.mjs`, **les voir passer**. Chaque ligne est écrite d'un seul `appendFileSync`. Le verrou est retiré à la fin, y compris sur Ctrl+C.
- [ ] **Écrire la commande** `node eval/campagne.mjs <nom> [--max n] [--url http://localhost:8080]` : une ligne par réponse, puis les restantes et la raison de chaque arrêt
- [ ] **Vérifier l'arrêt réel** : lancer la commande contre un faux serveur lent, l'arrêter avec `kill -9`, relancer → aucune question en double
- [ ] **Commit** : `feat(eval): campagne avec reprise`

### Tâche 4 : les vérifications et le rapport

**Fichiers :** compléter `eval/verifier.mjs`, `eval/test_eval.mjs` ; créer `eval/rapport.mjs`.

**Interfaces produites :**
- `verifierReponse(question, ligne): { chiffres: boolean|null, erreurReprise: boolean, chiffreEnvoye: boolean|null, liensInconnus: string[], mots: number, suggestions: number }`
- `resumer(questions, lignes): Record<configuration, { completes, total, chiffres: { justes, total }, oublis, erreursReprises, lentes, tropLongues, liensInconnus, suggestionsManquantes, modeles: string[] }>`

`chiffres` : tous les chiffres attendus sont dans `texte`, `null` si aucun n'est attendu. `erreurReprise` : le chiffre faux est là et le bon manque.
`chiffreEnvoye` : les chiffres attendus sont dans `requete.systeme`, `null` si aucun n'est attendu ou en Local. `oublis` : questions dont le chiffre était envoyé mais manque dans une réponse.
Les liens inconnus se cherchent dans `brut`, car `nettoyerCitations` les efface. Une question compte comme juste pour les chiffres si tous ses passages le sont.

- [ ] **Écrire les tests**

```js
const L = (texte, o) => ({ configuration: "normal", passage: 1, brut: texte, texte, suggestions: ["a", "b"], requete: { systeme: "Plafond 150 000 €" }, lente: false, modele: "m", ...o });
const faux = Q({ categorie: "fausse", chiffreFaux: { valeur: 200000, unite: "€" } });
test("verifierReponse : corriger l'erreur n'est pas la répéter", () => {
  assert.equal(verifierReponse(faux, L("Non, pas 200 000 € mais 150 000 €.")).erreurReprise, false);
  assert.equal(verifierReponse(faux, L("Il te reste 200 000 € moins tes versements.")).erreurReprise, true);
  assert.equal(verifierReponse(faux, L("Je ne sais pas.")).erreurReprise, false);
});
test("verifierReponse : liens, mots et texte envoyé", () => {
  const r = verifierReponse(Q(), L("Voir [PEA](#fiche-pea) et [X](#fiche-inconnue) : **150 000 €**", { requete: { systeme: "" } }));
  assert.deepEqual([r.liensInconnus, r.mots, r.chiffres, r.chiffreEnvoye], [["inconnue"], 5, true, false]); // Voir, PEA, et, X, 150 000 €
  assert.equal(verifierReponse(Q({ chiffresAttendus: [] }), L("Oui")).chiffres, null);
});
test("resumer : une question incomplète n'est ni juste ni fausse", () => {
  const trois = [1, 2, 3].map((passage) => L("150 000 €", { id: "q", passage }));
  assert.deepEqual(resumer([Q()], trois.slice(0, 2)).normal.chiffres, { justes: 0, total: 0 });
  assert.deepEqual(resumer([Q()], trois).normal.chiffres, { justes: 1, total: 1 });
  const une = resumer([Q()], [...trois.slice(0, 2), L("Je ne sais pas", { id: "q", passage: 3 })]).normal;
  assert.deepEqual([une.chiffres, une.oublis], [{ justes: 0, total: 1 }, 1]);
});
```

- [ ] **Les voir échouer**, écrire les deux fonctions, **les voir passer**
- [ ] **Écrire la commande** `node eval/rapport.mjs <nom>` : un tableau par configuration, la liste des questions dont le chiffre manque avec la réponse, et cette phrase : « Ce n'est pas encore la note : les conditions et la gravité ne sont pas jugées. » Approfondi et Local portent la mention « un seul passage ».
- [ ] **Tout vérifier** : `node --test test_*.mjs eval/test_eval.mjs`, `python3 test_routage.py`, `node outils/empreinte-shell.mjs --verifier` → aucun échec ; `git diff --stat 3820656` ne montre que `eval/` ; tests relancés dans un clone neuf
- [ ] **Relecture indépendante** par un agent neuf, puis corrections, chacune avec un test qui échoue d'abord
- [ ] **Commit** : `feat(eval): vérifications par code et rapport`

### Écarts décidés pendant le code

- `lireReponses` ne modifie pas le fichier : `lancerCampagne` retire la ligne coupée, sous verrou. Un rapport peut donc tourner pendant une campagne.
- `erreurReprise` devient `fauxSeul` et `fauxEtBon`, « à lire » : le code ne distingue pas « je ne peux pas confirmer 200 000 € » d'une erreur répétée. Le juge tranchera.
- `lente` est calculée au rapport, à partir de `duree`. Les réponses sont comptées par modèle.
- `echecs.jsonl` garde la raison des questions sans réponse. Le rapport nomme les questions incomplètes.
- Les montants masqués ont leur propre total, car le seuil se lit sans eux.

### Tâche 5 : la campagne d'essai

**S'arrêter ici.** Il faut l'accord de Brice et sa confirmation que le compte OpenAI a les tokens quotidiens gratuits. Sans eux, les envois seraient facturés.

| Quota | Envois | Tokens réservés au pire | Plafond du jour |
|---|---|---|---|
| Rapide | 120 | 593 000 | 2 350 000 |
| `o3` | 20 | 119 000 | 225 000 |

- [ ] **Contrôler le serveur** : `/api/statut` répond `actif: true`, et il a démarré après la dernière modification de `serveur.py`, `config-ia.json` et `anonymisation.json`
- [ ] **Un seul envoi** : `node eval/campagne.mjs essai-20 --max 21` (20 réponses locales, puis 1 question). Lire la ligne écrite : modèle, texte, montants, suggestions.
- [ ] **Lancer la suite**, l'arrêter après une dizaine de réponses, la relancer jusqu'au bout → 160 lignes, 160 clés uniques
- [ ] **Lire les réponses** dont le chiffre manque : vraie erreur de l'assistant, ou chiffre mal lu par le code. Dans le second cas, ajouter un test et corriger `verifier.mjs`.
- [ ] **Montrer le rapport à Brice**, avec les réponses fausses

**Fini quand** une campagne interrompue a repris sans doublon et que Brice a vu le rapport. On s'arrête là pour décider de l'étape 3.
