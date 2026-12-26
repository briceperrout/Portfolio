// Tests de l'évaluation de l'assistant (eval/SPEC.md). Aucun appel réseau. node --test eval/test_eval.mjs
import test from "node:test";
import assert from "node:assert/strict";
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
