// Retraite pessimiste : la recherche optimisée rend les mêmes réponses que la recherche d'origine (long : à part pour tourner en parallèle).
// Sans dépendance ni réseau : `node test_pessimiste.mjs`.

import { PLAN } from "./plan.js";
import { PROFIL_EXEMPLE } from "./ui/commun.js";
import { executerCalcul, retraitePessimiste, contexteRetraite, evaluerRetraite } from "./projection.js";
import { verifier, egal, bilan } from "./outils/verifier.mjs";

{
  const viaClone = (demande) => structuredClone(executerCalcul(structuredClone(demande)));
  // retraitePessimiste : mêmes réponses que l'ancienne recherche de la vue Retraite (un seul contexte partagé)
  for (const prof of [PROFIL_EXEMPLE, { ...PROFIL_EXEMPLE, age: 52, retraite: { revenu: 2500 } }]) {
    const ctx = contexteRetraite(PLAN, prof), { PR, profil } = ctx, N = 60;
    const ok = (a, revenu, critere) => !!evaluerRetraite(ctx, { age: a, revenu, scenarios: N })?.[critere];
    let age = null;
    const de = Math.ceil(profil.age), a = PR.ageLegal;
    if (a >= de && ok(a, PR.revenu, "preserve")) { let bas = de, haut = a; while (bas < haut) { const m = Math.floor((bas + haut) / 2); if (ok(m, PR.revenu, "preserve")) haut = m; else bas = m + 1; } age = haut; }
    const chercher = (critere) => { let bas = 0, haut = 20000; for (let k = 0; k < 13; k++) { const m = (bas + haut) / 2; if (ok(PR.age, m, critere)) bas = m; else haut = m; } return bas; };
    egal([viaClone({ fn: "retraitePessimiste", args: [PLAN, prof, { etape: "age", scenarios: N }] }), viaClone({ fn: "retraitePessimiste", args: [PLAN, prof, { etape: "preserve", scenarios: N }] }), viaClone({ fn: "retraitePessimiste", args: [PLAN, prof, { etape: "dure", scenarios: N }] })],
      [age, chercher("preserve"), chercher("dure")], `retraitePessimiste (${prof.age} ans) : mêmes résultats que la recherche d'origine`);
  }
}

bilan();
