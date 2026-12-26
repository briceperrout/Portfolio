// Tests de l'évaluation de l'assistant (eval/SPEC.md). Aucun appel d'IA : les envois visent un faux serveur local. node --test eval/test_eval.mjs
import test from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { chargerQuestions, estMasquee, validerQuestions } from "./questions.mjs";
import { lancerCampagne, lireReponses } from "./campagne.mjs";
import { envoyer } from "./envoi.mjs";
import { mesurerRecherche } from "./recherche.mjs";
import { construireContexte, empreinte, preparer } from "./requetes.mjs";
import { preparerRequeteCloud, repondreLocal } from "../assistant.js";
import { resumer } from "./rapport.mjs";
import { contientChiffre, verifierReponse } from "./verifier.mjs";

// ---------------------------------------------------------------- chiffres
test("contientChiffre : formats français", () => {
  const eur = (v) => ({ valeur: v, unite: "€" }), pct = (v) => ({ valeur: v, unite: "%" }), ans = (v) => ({ valeur: v, unite: "ans" });
  for (const t of ["150 000 €", "150\u00a0000\u00a0€", "150\u202f000 €", "150000 euros", "**150 000 €**", "150 k€"]) assert.ok(contientChiffre(`Plafond : ${t}.`, eur(150000)), t);
  assert.ok(!contientChiffre("Plafond : 150 000 €.", eur(50000)));
  assert.ok(!contientChiffre("Plafond : 150 000 €.", pct(150000)));
  assert.ok(contientChiffre("soit 18,6 %", pct(18.6)) && contientChiffre("soit 18.6%", pct(18.6)));
  assert.ok(!contientChiffre("soit 118,6 %", pct(18.6)) && !contientChiffre("soit 18,65 %", pct(18.6)));
  assert.ok(contientChiffre("après 5 ans", ans(5)) && contientChiffre("après cinq ans", ans(5)) && !contientChiffre("après 15 ans", ans(5)));
  assert.ok(!contientChiffre("à dix-huit ans", ans(8)) && !contientChiffre("à vingt et un ans", ans(1)));
});

test("contientChiffre : listes, fourchettes et grands nombres", () => {
  const lus = (texte, unite, ...valeurs) => { for (const valeur of valeurs) assert.ok(contientChiffre(texte, { valeur, unite }), `${valeur} ${unite} dans « ${texte} »`); };
  lus("4 600 ou 9 200 € selon le foyer", "€", 4600, 9200);
  lus("4 600/9 200 €", "€", 4600, 9200);
  lus("entre 100 000 et 150 000 €", "€", 100000, 150000);
  lus("de 12,8 à 31,4 %", "%", 12.8, 31.4);
  lus("0,15 M€ ou 0,2 million d'euros", "€", 150000, 200000);
  lus("150 mille euros", "€", 150000);
  lus("150.000 € ou 22,950 €", "€", 150000, 22950);
  lus("18,6 pour cent pendant 18 mois", "%", 18.6);
  lus("18,6 pour cent pendant 18 mois", "mois", 18);
  assert.ok(!contientChiffre("après vingt deux ans", { valeur: 2, unite: "ans" }));
  assert.ok(!contientChiffre("5 ans et 150 000 €", { valeur: 5, unite: "€" }));
});

// ---------------------------------------------------------------- questions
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
  erreur({ conditions: undefined }, /conditions/);
  erreur({ chiffresAttendus: [{ valeur: "150 000", unite: "€" }] }, /chiffresAttendus/);
  erreur({ valide: "oui" }, /valide/);
  erreur({ chiffreFaux: { valeur: 25, unite: "%" } }, /chiffreFaux/);
  erreur({ paire: q.id }, /paire/);
  erreur({ reference: "30 % sur les gains." }, /référence/);
  erreur({ chiffresAttendus: [], conditions: [] }, /jugée/);
  erreur({ source: { ...q.source, passage: "" } }, /passage/);
  erreur({ source: { ...q.source, url: q.source.url.replace("https:", "http:") } }, /source/);
  erreur({ source: { ...q.source, url: "https://www.impots.gouv.fr/" } }, /page précise/);
  erreur({ source: { ...q.source, consulteLe: "2026-02-31" } }, /date/);
  erreur({ source: { ...q.source, consulteLe: "2099-01-01" } }, /date/);
  const fausse = chargerQuestions().find((x) => x.id === "faux-pfu"), hors = chargerQuestions().find((x) => x.categorie === "hors-sujet");
  assert.match(validerQuestions([{ ...fausse, chiffreFaux: fausse.chiffresAttendus[0] }]).join("\n"), /chiffreFaux/);
  assert.match(validerQuestions([{ ...hors, fiches: ["pea"] }]).join("\n"), /hors sujet/);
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

// ---------------------------------------------------------------- recherche
const Q = (o) => ({ id: "q", categorie: "regle", question: "?", fiches: ["pea"], chiffresAttendus: [{ valeur: 150000, unite: "€" }], ...o });
test("mesurerRecherche : fiche et chiffre comptés séparément", () => {
  const m = mesurerRecherche([Q(), Q({ id: "x", fiches: ["cto"] }), Q({ id: "h", categorie: "hors-sujet", fiches: [], chiffresAttendus: [] })],
    () => [{ fiche: "pea", titre: "Les règles", texte: "Le plafond…" }]); // extrait coupé avant le chiffre
  assert.deepEqual([m.fiche, m.chiffre, m.horsSujet], [{ trouves: 1, total: 2 }, { trouves: 0, total: 2 }, { avecExtraits: 1, total: 1 }]);
  assert.deepEqual(m.lignes[2], { id: "h", extraits: ["pea / Les règles"], fiche: null, chiffre: null });
});
test("mesurerRecherche : le chiffre peut venir de l'un ou l'autre extrait", () => {
  const m = mesurerRecherche([Q()], () => [{ fiche: "pea", titre: "A", texte: "Rien" }, { fiche: "pea", titre: "B", texte: "150 000 €" }]);
  assert.deepEqual(m.chiffre, { trouves: 1, total: 1 });
});
test("mesurerRecherche : la question est cherchée telle quelle, dans tous les extraits, pour tous les chiffres", () => {
  const demandes = [], deux = [{ valeur: 150000, unite: "€" }, { valeur: 5, unite: "ans" }];
  const m = mesurerRecherche([Q({ question: "Mon PEA ?", reference: "Autre texte", chiffresAttendus: deux })],
    (texte) => { demandes.push(texte); return [{ fiche: "cto", titre: "A", texte: "150 000 €" }, { fiche: "pea", titre: "B", texte: "Rien" }]; });
  assert.deepEqual([demandes, m.fiche.trouves, m.chiffre.trouves], [["Mon PEA ?"], 1, 0]);
});
test("mesurerRecherche : aucune question concernée", () => assert.deepEqual(mesurerRecherche([]).fiche, { trouves: 0, total: 0 }));

// Mesuré le 26 décembre 2026 sur les 20 premières questions. Alerte en cas de recul, pas un objectif de qualité.
const PLANCHER_FICHES = 15 / 16;
test("recherche : pas de recul sur les questions validées", () => {
  const validees = chargerQuestions().filter((q) => q.valide), { trouves, total } = mesurerRecherche(validees).fiche;
  assert.ok(total >= 16, `${total} question(s) validée(s) avec une fiche attendue`);
  assert.ok(trouves / total >= PLANCHER_FICHES, `bonne fiche trouvée : ${trouves} sur ${total}`);
});

// ---------------------------------------------------------------- profil et requêtes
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

// ---------------------------------------------------------------- envoi
/** Faux /api/chat sur un port libre. `repondre(corps, res, n)` ; `recues` garde les requêtes. */
async function fauxServeur(repondre) {
  const recues = [];
  const s = createServer(async (req, res) => {
    let brut = "";
    for await (const m of req) brut += m;
    const corps = JSON.parse(brut || "{}");
    recues.push({ chemin: `${req.method} ${req.url}`, corps });
    repondre(corps, res, recues.length);
  });
  await new Promise((ok) => s.listen(0, "127.0.0.1", ok));
  return { base: `http://127.0.0.1:${s.address().port}`, recues, fermer: () => { s.closeAllConnections(); return new Promise((ok) => s.close(ok)); } };
}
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

// ---------------------------------------------------------------- campagne
const MODELE = (corps) => (corps.modeApprofondi ? "o3" : "gpt-5.4-mini");
const repondreBien = (corps, res) => flux(res, MODELE(corps), "150 000 € [PEA](#fiche-pea)\n[[SUGGESTION:Et après ?]]\n[[SUGGESTION:Et avant ?]]");
/** Dossier vide, faux serveur et 2 questions : 16 réponses attendues, dont 14 par le serveur. */
async function essai(t, repondre) {
  const dossier = mkdtempSync(join(tmpdir(), "eval-")), s = await fauxServeur(repondre);
  t.after(async () => { await s.fermer(); rmSync(dossier, { recursive: true, force: true }); });
  const deux = [question("pea-plafond"), question("faux-pea-chiffres")];
  return { dossier, recues: s.recues, fichier: join(dossier, "reponses.jsonl"), lancer: (o) => lancerCampagne({ questions: deux, ctx, dossier, base: s.base, pause: 0, journal: () => {}, ...o }) };
}
const cles = (lignes) => new Set(lignes.map((l) => `${l.id} ${l.configuration} ${l.passage}`)).size;

test("campagne : interrompue puis reprise, sans doublon ni manque", async (t) => {
  const c = await essai(t, repondreBien);
  assert.deepEqual(await c.lancer({ max: 5 }), { ecrites: 5, restantes: 11, arrets: {} });
  assert.deepEqual(await c.lancer(), { ecrites: 11, restantes: 0, arrets: {} });
  assert.deepEqual(await c.lancer(), { ecrites: 0, restantes: 0, arrets: {} });
  const lignes = lireReponses(c.dossier);
  assert.deepEqual([lignes.length, cles(lignes), c.recues.length], [16, 16, 14]);
  const l = lignes.find((x) => x.configuration === "normal" && x.id === "faux-pea-chiffres");
  assert.deepEqual([l.texte, l.suggestions, l.modele, l.lente, l.montants], ["150 000 € [PEA](#fiche-pea)", ["Et après ?", "Et avant ?"], "gpt-5.4-mini", false, { M1: 200000 }]);
  assert.ok(l.brut.includes("[[SUGGESTION:") && l.requete.systeme && l.commit && l.le);
  assert.deepEqual(lignes.filter((x) => x.configuration === "local").map((x) => [x.modele, x.requete]), [["local", null], ["local", null]]);
});
test("campagne : ligne coupée par un arrêt brutal", async (t) => {
  const c = await essai(t, repondreBien);
  await c.lancer({ max: 6 });
  writeFileSync(c.fichier, readFileSync(c.fichier).subarray(0, -20));
  assert.equal(lireReponses(c.dossier).length, 5);
  await c.lancer();
  const lignes = lireReponses(c.dossier);
  assert.deepEqual([lignes.length, cles(lignes)], [16, 16]);
});
test("campagne : une ligne abîmée au milieu est signalée, pas ignorée", async (t) => {
  const c = await essai(t, repondreBien);
  await c.lancer({ max: 3 });
  writeFileSync(c.fichier, readFileSync(c.fichier, "utf8").replace(/^\{/, ""));
  await assert.rejects(c.lancer(), /ligne 1/);
});
test("campagne : o3 remplacé par le modèle rapide", async (t) => {
  const repli = "gpt-5.4-mini (raisonnement élevé · quota o3 préservé)";
  const c = await essai(t, (corps, res) => flux(res, corps.modeApprofondi ? repli : "gpt-5.4-mini", "Oui, 150 000 €"));
  const r = await c.lancer(), lignes = lireReponses(c.dossier);
  assert.deepEqual([r.ecrites, r.restantes, Object.keys(r.arrets)], [14, 2, ["approfondi"]]);
  assert.ok(r.arrets.approfondi.includes(repli));
  assert.deepEqual([lignes.filter((l) => l.configuration === "approfondi").length, c.recues.filter((x) => x.corps.modeApprofondi).length], [0, 1]);
});
test("campagne : quota rapide atteint", async (t) => {
  const c = await essai(t, refus(429, "quota_journalier")), r = await c.lancer();
  assert.deepEqual([r.ecrites, r.restantes, Object.keys(r.arrets), c.recues.length], [2, 14, ["normal", "sans-extraits", "approfondi"], 3]);
});
test("campagne : une erreur passagère, puis une panne", async (t) => {
  const passagere = await essai(t, (corps, res, n) => (n === 1 ? refus(502, "openai_500")(corps, res) : repondreBien(corps, res)));
  assert.equal((await passagere.lancer()).restantes, 0);
  assert.deepEqual([cles(lireReponses(passagere.dossier)), passagere.recues.length], [16, 15]);
  const panne = await essai(t, refus(502, "openai_500")), r = await panne.lancer();
  assert.deepEqual([r.ecrites, r.restantes, panne.recues.length], [2, 14, 6]);
  assert.match(r.arrets.tout, /openai_500/);
  const sansCle = await essai(t, refus(503, "no_key"));
  assert.match((await sansCle.lancer()).arrets.tout, /no_key/);
  assert.equal(sansCle.recues.length, 1);
});
test("campagne : requêtes changées ou campagne déjà ouverte", async (t) => {
  const c = await essai(t, repondreBien), verrou = join(c.dossier, "verrou");
  await c.lancer({ max: 4 });
  await assert.rejects(c.lancer({ ctx: { ...ctx, res: null, profil: { ...ctx.profil, age: 50 } } }), /empreinte/);
  writeFileSync(verrou, String(process.pid));
  await assert.rejects(c.lancer(), /en cours/);
  assert.equal(lireReponses(c.dossier).length, 4);
  writeFileSync(verrou, String(spawnSync(process.execPath, ["-e", ""]).pid)); // processus déjà terminé
  assert.equal((await c.lancer()).restantes, 0);
  assert.equal(cles(lireReponses(c.dossier)), 16);
});

// ---------------------------------------------------------------- vérifications et rapport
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
test("resumer : une réponse locale n'a ni texte envoyé ni suggestion à fournir", () => {
  const r = resumer([Q()], [L("Rien", { id: "q", configuration: "local", requete: null, suggestions: [] })]);
  assert.deepEqual([r.local.chiffres, r.local.oublis, r.local.suggestionsManquantes, r.normal.completes], [{ justes: 0, total: 1 }, 0, 0, 0]);
});
test("resumer : longueur, lenteur, liens et suggestions comptés par réponse", () => {
  const lignes = [1, 2, 3].map((passage) => L(passage === 1 ? "mot ".repeat(201) : "150 000 € [X](#fiche-inconnue)", { id: "q", passage, lente: passage === 2, suggestions: passage === 3 ? [] : ["a", "b"], modele: passage === 1 ? "x" : "y" }));
  const n = resumer([Q()], lignes).normal;
  assert.deepEqual([n.tropLongues, n.lentes, n.liensInconnus, n.suggestionsManquantes, n.modeles], [1, 1, 2, 1, ["x", "y"]]);
});
