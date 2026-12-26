// Tests de l'évaluation de l'assistant (eval/SPEC.md). Aucun appel réseau. node --test eval/test_eval.mjs
import test from "node:test";
import assert from "node:assert/strict";
import { chargerQuestions, estMasquee, validerQuestions } from "./questions.mjs";
import { mesurerRecherche } from "./recherche.mjs";
import { contientChiffre } from "./verifier.mjs";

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
test("mesurerRecherche : aucune question concernée", () => assert.deepEqual(mesurerRecherche([]).fiche, { trouves: 0, total: 0 }));
