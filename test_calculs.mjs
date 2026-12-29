// Calculs hors du fil principal (calcul-worker.js, ui/calcul.js), comparaison de scénarios, sensibilité.
// Sans dépendance ni réseau : `node test_calculs.mjs`.

import worker from "./worker.js";
import { PLAN } from "./plan.js";
import { optionFiscale } from "./evolution-fiscale.js";
import { PROFIL_EXEMPLE } from "./ui/commun.js";
import { projeter, projeterCentral, executerCalcul, resumerScenario, sensibilite, ECARTS_SENSIBILITE } from "./projection.js";
import { calculer, definirFabriqueWorker } from "./ui/calcul.js";
import { verifier, egal, bilan } from "./outils/verifier.mjs";

// ---------------------------------------------------------------- calculs hors du fil principal (calcul-worker.js, ui/calcul.js)
{
  // Aller-retour comme un postMessage (structuredClone des deux côtés) : résultat strictement identique à l'appel direct
  const viaClone = (demande) => structuredClone(executerCalcul(structuredClone(demande)));
  const p = structuredClone(PROFIL_EXEMPLE), fiscF = optionFiscale(PLAN, { dPS: 1.4 }, 1);
  for (const [lib, fn, opts] of [["complet", "projeter", { inclureAchat: true }], ["allégé", "projeter", { inclureAchat: true, legere: true }], ["sans achat", "projeter", { inclureAchat: false }],
    ["réforme fiscale", "projeter", { inclureAchat: true, fiscF }], ["central", "projeterCentral", { inclureAchat: true }]]) {
    const direct = fn === "projeter" ? projeter(PLAN, p, opts) : projeterCentral(PLAN, p, opts);
    egal(JSON.stringify(viaClone({ fn, args: [PLAN, p, opts] })), JSON.stringify(direct), `executerCalcul ${lib} : identique à l'appel direct après clonage`);
  }
  const lot = viaClone({ fn: "lot", args: [[{ fn: "projeterCentral", args: [PLAN, p, {}] }, { fn: "projeter", args: [PLAN, p, { tirages: 50, legere: true }] }]] });
  egal(JSON.stringify(lot), JSON.stringify([projeterCentral(PLAN, p, {}), projeter(PLAN, p, { tirages: 50, legere: true })]), "executerCalcul lot : chaque calcul identique");
  let erreur = null; try { executerCalcul({ fn: "constructor" }); } catch (e) { erreur = e.message; }
  verifier(/calcul inconnu/.test(erreur ?? ""), "executerCalcul : liste fermée (constructor refusé)");

  // Comparaison de scénarios : indicateurs lus dans la projection, sans nouveau calcul
  {
    const pE = structuredClone(PROFIL_EXEMPLE), r = projeter(PLAN, pE, { tirages: 60 }), infl = PLAN.hypotheses.inflation;
    const ind = resumerScenario(r, { inflation: infl, agePossible: 60 }), iR = r.retraite.iR;
    egal(ind.ageDepart, r.retraite.age, "resumerScenario : âge de départ de la projection");
    verifier(Math.abs(ind.patrimoineRetraite - r.central[iR].financier / Math.pow(1 + infl / 100, r.central[iR].annees)) < 1e-6, "resumerScenario : placements à l'âge de départ, en euros d'aujourd'hui");
    egal(ind.probaDure, r.retraite.probaDure, "resumerScenario : probabilité de tenir reprise des tirages");
    verifier(Number.isFinite(ind.impotCumule) && ind.impotCumule >= 0, "resumerScenario : impôt cumulé fini et positif");
    egal(ind.agePossible, 60, "resumerScenario : âge possible injecté");
    const c = resumerScenario(projeterCentral(PLAN, pE, {}), { inflation: infl });
    egal([c.probaDure, c.agePossible, c.patrimoineRetraite], [null, null, ind.patrimoineRetraite], "resumerScenario : central seul, même patrimoine, sans probabilité");
    verifier(resumerScenario(projeter(PLAN, pE, { tirages: 60 }), { inflation: 0 }).impotCumule >= ind.impotCumule, "resumerScenario : sans déflation, impôt cumulé au moins égal");
    egal(resumerScenario(null), null, "resumerScenario : résultat absent → null");
    egal(resumerScenario({ central: r.central, retraite: null }), null, "resumerScenario : sans phase de retraite → null");

    // Sensibilité « tornade »
    const avant = JSON.stringify([PLAN, pE]);
    const s = sensibilite(PLAN, pE);
    egal(JSON.stringify([PLAN, pE]), avant, "sensibilite : plan et profil intacts");
    verifier(Math.abs(s.base - c.patrimoineRetraite) < 1e-6, "sensibilite : base = patrimoine du scénario central");
    egal(s.leviers.map((l) => l.cle).sort(), ["age", "epargne", "inflation", "rendement"], "sensibilite : quatre leviers");
    egal(s.ecarts, { ...ECARTS_SENSIBILITE }, "sensibilite : écarts par défaut");
    const amp = s.leviers.map((l) => Math.abs(l.haut.valeur - l.bas.valeur));
    verifier(amp.every((a, k) => k === 0 || amp[k - 1] >= a), "sensibilite : leviers triés par amplitude décroissante");
    const L = Object.fromEntries(s.leviers.map((l) => [l.cle, l]));
    for (const k of ["rendement", "epargne", "age"]) verifier(L[k].haut.valeur > s.base && s.base > L[k].bas.valeur, `sensibilite : ${k} monotone (− < base < +)`);
    verifier(L.inflation.haut.valeur < s.base, "sensibilite : plus d'inflation, moins de patrimoine en euros d'aujourd'hui");
    for (const l of s.leviers) for (const cote of [l.bas, l.haut]) verifier(Math.abs(cote.ecart - (cote.valeur - s.base)) < 1e-6, `sensibilite : écart ${l.cle} = valeur − base`);
    const nul = sensibilite(PLAN, pE, { ecarts: { rendement: 0, inflation: 0, epargne: 0, age: 0 } });
    verifier(nul.leviers.every((l) => Math.abs(l.bas.ecart) < 1e-6 && Math.abs(l.haut.ecart) < 1e-6), "sensibilite : écart nul → base");
    // Au-delà de l'âge légal : départ un an plus tard, même fin de projection
    const H = PLAN.hypotheses, legal = H.ageRetraite ?? 64;
    const plus = sensibilite(PLAN, { ...pE, retraite: { ...(pE.retraite ?? {}), ageDepart: legal } }, { ecarts: { age: 1 } });
    verifier(plus.leviers.find((l) => l.cle === "age").haut.valeur > plus.base, "sensibilite : départ après l'âge légal possible (+1 an)");
    egal(JSON.stringify(viaClone({ fn: "sensibilite", args: [PLAN, pE, {}] })), JSON.stringify(s), "executerCalcul sensibilite : identique à l'appel direct après clonage");
  }

  // Adaptateur ui/calcul.js avec un faux Worker : messages clonés, réponse asynchrone, terminate compté
  const journal = { crees: 0, termines: 0, messages: 0 };
  class FauxWorker {
    constructor() { journal.crees++; this.arrete = false; }
    postMessage(msg) {
      const copie = structuredClone(msg); journal.messages++;
      setTimeout(() => {
        if (this.arrete) return;
        let rep; try { rep = { id: copie.id, resultat: executerCalcul(copie.demande) }; } catch (e) { rep = { id: copie.id, erreur: e.message }; }
        this.onmessage?.({ data: structuredClone(rep) });
      }, 5);
    }
    terminate() { this.arrete = true; journal.termines++; }
  }
  const demande = (tirages) => ({ fn: "projeter", args: [PLAN, p, { inclureAchat: true, legere: true, tirages }] });
  const attendu = (tirages) => JSON.stringify(projeter(PLAN, p, { inclureAchat: true, legere: true, tirages }));
  definirFabriqueWorker(() => new FauxWorker());
  const r1 = await calculer("t", "a", demande(50));
  egal(JSON.stringify(r1), attendu(50), "calculer : résultat du Worker identique au calcul direct");
  const x = calculer("t", "b", demande(60)), y = calculer("t", "b", demande(60));
  verifier(x === y, "calculer : même canal et même clé, la promesse en cours est réutilisée");
  await x;
  const avant = { ...journal };
  const ancien = calculer("t", "c", demande(70)).then(() => "résolu", (e) => e.message);
  const nouveau = calculer("t", "d", demande(80));
  egal(await ancien, "annulé", "calculer : une demande plus récente sur le canal annule l'ancienne");
  verifier(journal.termines === avant.termines + 1 && journal.crees === avant.crees + 1, "calculer : le Worker périmé est arrêté puis remplacé");
  egal(JSON.stringify(await nouveau), attendu(80), "calculer : la demande récente aboutit après l'annulation");
  const autreCanal = calculer("u", "a", demande(50));
  const memeCanal = calculer("t", "e", demande(50));
  egal([JSON.stringify(await autreCanal), JSON.stringify(await memeCanal)], [attendu(50), attendu(50)], "calculer : deux canaux ne s'annulent pas");
  egal(await calculer("t", "f", { fn: "inexistant" }).then(() => "résolu", (e) => e.message), "calcul inconnu : inexistant", "calculer : l'erreur du calcul est transmise");
  // Données non clonables (une fonction) : postMessage échoue, le même calcul est fait sur le fil principal
  egal(JSON.stringify(await calculer("t", "g", { fn: "projeter", args: [PLAN, p, { inclureAchat: true, legere: true, tirages: 50, f: () => 0 }] })), attendu(50), "calculer : données non clonables, repli sur le fil principal, même résultat");
  // Sans Worker du tout : repli synchrone, même résultat
  definirFabriqueWorker(() => null);
  egal(JSON.stringify(await calculer("t", "a", demande(50))), attendu(50), "calculer : sans Worker, repli sur le fil principal, même résultat");
  // Worker qui échoue au chargement : repli, puis plus de Worker pour la session
  let tentatives = 0;
  definirFabriqueWorker(() => { tentatives++; const w = { postMessage() { setTimeout(() => w.onerror?.({ preventDefault() {} }), 1); }, terminate() {} }; return w; });
  egal(JSON.stringify(await calculer("t", "a", demande(50))), attendu(50), "calculer : Worker en erreur, repli sur le fil principal");
  await calculer("v", "a", demande(50));
  egal(tentatives, 1, "calculer : après une erreur de chargement, aucun nouveau Worker n'est créé");
  definirFabriqueWorker(null);
}

bilan();
