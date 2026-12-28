// Tests du routage multi-modèles côté JavaScript : worker.js (miroir de serveur.py) et assistant.js.
// Sans dépendance : `node test_js.mjs` (Node ≥ 18), ou import dynamique depuis un navigateur (retourne `resultats`).
// Aucun appel réseau : le `fetch` vers OpenAI est remplacé par un faux amont.

import { readdirSync, readFileSync } from "node:fs";
import worker, { QuotaIA, MODEL_FAST, MODEL_REASONING, choisirModele, choixRepli, corpsOpenAI, questionComplexe, tokensDuJour } from "./worker.js";
import { CONSIGNE_VOCALE, CONSIGNES_NIVEAU, DELAI_SILENCE_MS, choisirVoixFr, decouperPhrases, apercuRequeteCloud, extraireBalises, libelleModele, construirePromptSysteme, lireHistorique, serialiserHistorique, preparerRequeteCloud, texteParle, resumerProfilPourLLM, memoFiscal, repondreLocal } from "./assistant.js";

import { PLAN } from "./plan.js";
import { echeancesProfil } from "./calendrier.js";
import { planifierRetraits, impotsAuDeces, pensionAutomatique, STRATEGIES_DECUMULATION } from "./pension.js";
import { impotBaremeIndexe, margeTranche } from "./fiscal.js";
import { FICHES, PARCOURS_DEBUTANT } from "./fiches.js";
import { objectifDepuisProjet, FAMILLES_ALLOCATION, grouperAllocation, GROUPES_PLACEMENTS, totalGroupe, groupePersonnalise, repartirGroupe, contratsApresRepartition, repartirCapitalPrudent } from "./moteur.js";
import { HISTORIQUE } from "./historique.js";
import { echapper, coller, premierePhrase, decouperPiste, arrondiLisible, eurArrondi, eurEnviron, formulerChances, pourcentChances, AVERTISSEMENT, libelleMouvement } from "./utilitaires.js";
import { lierTermes } from "./lexique.js";
import { RE_MONTANT, contientMontant, masquerTexte } from "./discretion.js";
import { DEVISES, DEVISES_COMPTES, TAUX_REFERENCE, TYPES_COMPTES_ETRANGERS, analyserTaux, tauxEffectifs, convertir, consoliderEtrangers, avecComptesEtrangers, expositionChange } from "./devises.js";
import { texteDonFamilial, eur, capitalDe, repartirEnEnveloppes, accepteArgentNeuf, consequencesDepart, allocationCible, analyser, profilDepuisDecouverte, recordBitcoinPerime } from "./moteur.js";
import { optionFiscale } from "./evolution-fiscale.js";
import { encoderProfilPartage, decoderProfilPartage, genererRecapHTML } from "./recap.js";
import * as commun from "./ui/commun.js";
import { estCleSynchronisable } from "./sync.js";
import { ouvrirPli, geometrieGraphe, graduation, repereAge, migrerPlan, validerProfil, migrerProfil, VERSION_SCHEMA_PROFIL, SCHEMA_PROFIL, BORNES_PROFIL, PROFIL_EXEMPLE, PROFIL_VIDE, fusion, decrireCorrections, verifierNombre, verifierChamp, bornesDuChemin, incoherencesProfil, mettreDeCoteIllisibles, equilibrerBudget, saisisInitiaux, estExempleIntact } from "./ui/commun.js";
import { BITCOIN_DEBUT, comparerFrais, FRAIS_CHARGE, FRAIS_OPTIMISE, RENDEMENT_BRUT_FRAIS, projeter, projeterCentral, libertePatrimoine, moisPrecaution, capitalNecessaire, generateur, fenetresHistoriques, backtesterHistorique, MATRICES_CORRELATION, REGIMES, cholesky, etalonnerRegimes, preparerCorrelations, rendementsCorreles, SCENARIO_INFLATION, scenarioInflation, executerCalcul, retraitePessimiste, contexteRetraite, evaluerRetraite, resumerScenario, sensibilite, ECARTS_SENSIBILITE } from "./projection.js";
import { calculer, definirFabriqueWorker } from "./ui/calcul.js";

export const resultats = { ok: 0, echecs: [] };
function verifier(condition, message) {
  if (condition) resultats.ok++;
  else resultats.echecs.push(message);
}
const egal = (a, b, message) => verifier(JSON.stringify(a) === JSON.stringify(b), `${message} — obtenu ${JSON.stringify(a)}, attendu ${JSON.stringify(b)}`);

const ENV = { OPENAI_API_KEY: "sk-" + "a".repeat(32) };
const demande = (question, extra = {}) => ({
  systeme: "Consigne.", profil: "", messages: [{ role: "user", content: question }], stream: true, ...extra,
});
const ENTETES_CHAT = { "Content-Type": "application/json", Origin: "https://exemple.test" }; // /api/chat exige l'en-tête Origin
const valider = (question, extra = {}) => ({ ...demande(question, extra), approfondi: extra.modeApprofondi === true, question });

// ---------------------------------------------------------------- worker.js : routage et payload
for (const q of ["Une SASU ou une EURL ?", "Quelle holding", "Démembrement", "Nue-propriété et usufruit", "Ma SUCCESSION", "Des donations", "Suis-je soumis à l'IFI ?", "Ma décumulation", "Fais un audit complet"]) {
  verifier(questionComplexe(q), `mot-clé non détecté : ${q}`);
  egal(choisirModele(valider(q), ENV).modele, "gpt-6.1-sol", `routage de « ${q} »`);
}
for (const q of ["Quel bénéfice espérer ?", "Combien de PEA ?", "audit simple"]) verifier(!questionComplexe(q), `faux positif : ${q}`);
egal(choisirModele(valider("Bonjour"), ENV).modele, "gpt-5.4-mini", "question simple → modèle rapide");
egal(choisirModele(valider("Bonjour", { modeApprofondi: true }), ENV).modele, "gpt-6.1-sol", "mode approfondi → raisonnement");
egal(choisirModele(valider("Bonjour", { modeApprofondi: true }), { ...ENV, OPENAI_ENABLE_REASONING: "0" }).modele, "gpt-5.4-mini", "coupe-circuit");
egal([MODEL_FAST, MODEL_REASONING], ["gpt-5.4-mini", "gpt-6.1-sol"], "constantes");
egal(choisirModele(valider("Bonjour"), ENV).effort, "low", "modèle rapide : effort low");
{
  // Concordance avec config-ia.json (source unique partagée avec serveur.py).
  const CFG = JSON.parse(readFileSync(new URL("./config-ia.json", import.meta.url), "utf-8"));
  egal([MODEL_FAST, MODEL_REASONING], [CFG.modeles.rapide, CFG.modeles.raisonnement], "worker.js : modèles = config-ia.json");
  const rapide = choisirModele(valider("Bonjour"), ENV);
  egal([rapide.modele, rapide.effort, rapide.maxCompletion], [CFG.modeles.rapide, CFG.efforts.rapide, CFG.maxCompletion.rapide], "worker.js : choix rapide = config-ia.json");
  const lourd = choisirModele(valider("IFI"), ENV, { raisonnement: CFG.plafonds.raisonnement - 1 });
  egal([lourd.modele, lourd.effort, lourd.maxCompletion], [CFG.modeles.raisonnement, CFG.efforts.raisonnement, CFG.maxCompletion.raisonnement], "worker.js : choix raisonnement = config-ia.json");
  const repliPlafond = choisirModele(valider("IFI"), ENV, { raisonnement: CFG.plafonds.raisonnement });
  egal([repliPlafond.modele, repliPlafond.effort], [CFG.modeles.rapide, CFG.efforts.repli], "worker.js : plafond raisonnement = config-ia.json");
  let refus = null;
  try { choisirModele(valider("Bonjour"), ENV, { rapide: CFG.plafonds.rapide }); } catch (e) { refus = e; }
  egal(refus?.statut, 429, "worker.js : plafond rapide = config-ia.json");
  for (const statut of [400, 401, 403, 404, 429, 500]) {
    egal(choixRepli(lourd, statut, ENV) !== null, CFG.statutsRepli.includes(statut), `worker.js : statut de repli ${statut} = config-ia.json`);
  }
  for (const mot of CFG.motsComplexes) verifier(questionComplexe(mot), `worker.js : mot-clé de config-ia.json non détecté : ${mot}`);
  const source = readFileSync(new URL("./worker.js", import.meta.url), "utf-8");
  verifier(source.includes('"./config-ia.json"'), "worker.js doit importer config-ia.json");
}
egal(choisirModele(valider("IFI"), { ...ENV, OPENAI_MODEL_REASONING: "gpt-5.6-sol" }).modele, "gpt-5.6-sol", "modèle de raisonnement configurable");
egal(choisirModele(valider("IFI"), ENV, { raisonnement: 224999 }).modele, "gpt-6.1-sol", "pool gpt-6.1-sol juste sous le plafond");
{
  const repli = choisirModele(valider("IFI"), ENV, { raisonnement: 225000 });
  egal([repli.modele, repli.effort, repli.maxCompletion, repli.pool], ["gpt-5.4-mini", "high", 2500, "rapide"], "pool gpt-6.1-sol épuisé → gpt-5.4-mini effort high");
  egal(repli.libelle, "gpt-5.4-mini (raisonnement élevé · quota gpt-6.1-sol préservé)", "libellé du repli");
  egal(choisirModele(valider("Bonjour"), ENV, { raisonnement: 300000 }).libelle, "gpt-5.4-mini", "question simple : libellé normal");
  egal(choisirModele(valider("IFI"), ENV, { rapide: 2400000, raisonnement: 10 }).modele, "gpt-6.1-sol", "pools indépendants");
  for (const [demande, tokens] of [[valider("Bonjour"), { rapide: 2350000 }], [valider("IFI"), { rapide: 2350000, raisonnement: 225000 }]]) {
    let erreur = null;
    try { choisirModele(demande, ENV, tokens); } catch (e) { erreur = e; }
    egal([erreur?.statut, erreur?.code], [429, "quota_journalier"], "plafond du pool rapide : refus 429");
  }
}

{
  const d = valider("Parle-moi de la succession");
  const [corps, modele] = corpsOpenAI(d, ENV);
  egal(modele, "gpt-6.1-sol", "modèle du payload");
  egal(corps.messages[0].role, "developer", "rôle developer");
  verifier(!("temperature" in corps) && !("max_tokens" in corps), "ni temperature ni max_tokens pour gpt-6.1-sol");
  egal(corps.reasoning_effort, "medium", "reasoning_effort");
  egal(corps.max_completion_tokens, 2500, "max_completion_tokens");
  egal(corps.stream_options, { include_usage: true }, "stream_options");
  const [rapide] = corpsOpenAI(valider("Bonjour"), ENV);
  verifier(!("temperature" in rapide) && !("max_tokens" in rapide), "gpt-5.4-mini : paramètres refusés absents");
  egal([rapide.reasoning_effort, rapide.max_completion_tokens], ["low", 1500], "gpt-5.4-mini : effort et plafond");
  const [eleve] = corpsOpenAI(d, ENV, choisirModele(d, ENV, { raisonnement: 225000 }));
  egal([eleve.model, eleve.messages[0].role, eleve.reasoning_effort, eleve.max_completion_tokens], ["gpt-5.4-mini", "developer", "high", 2500], "repli : payload effort high");
  verifier(!("temperature" in eleve) && !("max_tokens" in eleve), "repli : paramètres refusés absents");
}

{
  const phare = choisirModele(valider("IFI"), ENV);
  for (const statut of [400, 403, 404, 429]) {
    const r = choixRepli(phare, statut, ENV);
    egal([r?.modele, r?.effort, r?.maxCompletion, r?.pool, r?.libelle], ["gpt-5.4-mini", "high", 2500, "rapide", "gpt-5.4-mini (raisonnement élevé · gpt-6.1-sol indisponible)"], `repli après un refus ${statut}`);
  }
  egal(choixRepli(phare, 401, ENV), null, "pas de repli sur 401");
  egal(choixRepli(phare, 500, ENV), null, "pas de repli sur 500");
  egal(choixRepli(phare, 404, ENV, { rapide: 2350000 }), null, "pas de repli si le pool rapide est plein");
  egal(choixRepli(choisirModele(valider("Bonjour"), ENV), 404, ENV), null, "pas de repli pour le modèle rapide");
}

// ---------------------------------------------------------------- worker.js : de bout en bout avec un faux amont
const fetchReel = globalThis.fetch;
let recu = null;
let appels = [];
function fauxAmont(usage, refus = {}) { // refus : { modèle: statut HTTP } renvoyé à la place d'une réponse normale
  appels = [];
  globalThis.fetch = async (url, init) => {
    recu = JSON.parse(init.body);
    appels.push(recu.model);
    if (refus[recu.model]) return new Response(JSON.stringify({ error: { message: "refus simulé", code: "model_not_found" } }), { status: refus[recu.model], headers: { "Content-Type": "application/json" } });
    const enc = new TextEncoder();
    const morceaux = [
      { choices: [{ delta: { content: "Voici " } }] },
      { choices: [{ delta: { content: "{M1} [[SUGGESTION:Et ensuite ?]]" } }] },
      { choices: [], usage },
    ];
    const corps = morceaux.map((m) => `data: ${JSON.stringify(m)}\n\n`).join("") + "data: [DONE]\n\n";
    return new Response(new ReadableStream({ start(c) { c.enqueue(enc.encode(corps)); c.close(); } }), { status: 200, headers: { "Content-Type": "text/event-stream" } });
  };
}
async function appeler(charge) {
  const rep = await worker.fetch(new Request("https://exemple.test/api/chat", { method: "POST", headers: ENTETES_CHAT, body: JSON.stringify(demande("Bonjour", charge)) }), ENV);
  const texte = await rep.text();
  return { rep, evenements: texte.split("\n\n").filter((b) => b.startsWith("data:")).map((b) => JSON.parse(b.slice(5))) };
}
try {
  fauxAmont({ prompt_tokens: 1000, completion_tokens: 700, completion_tokens_details: { reasoning_tokens: 500 } });
  let { rep, evenements } = await appeler({ messages: [{ role: "user", content: "La succession" }] });
  egal(recu.model, "gpt-6.1-sol", "e2e : succession → gpt-6.1-sol");
  egal(recu.messages[0].role, "developer", "e2e : rôle developer");
  verifier(!("temperature" in recu), "e2e : pas de temperature");
  egal([recu.reasoning_effort, recu.max_completion_tokens], ["medium", 2500], "e2e : effort et plafond");
  egal(rep.headers.get("X-Model-Used"), "gpt-6.1-sol", "e2e : en-tête X-Model-Used");
  egal(evenements[0], { modele: "gpt-6.1-sol" }, "e2e : premier événement SSE");
  egal(evenements.filter((e) => e.delta).map((e) => e.delta).join(""), "Voici {M1} [[SUGGESTION:Et ensuite ?]]", "e2e : deltas intacts (jetons et balises)");
  egal(evenements.at(-1).fin, true, "e2e : événement fin");
  egal(evenements.at(-1).modele, "gpt-6.1-sol", "e2e : modèle dans fin");
  egal(tokensDuJour(), { rapide: 0, raisonnement: 1700 }, "e2e : prompt + completion crédités au pool raisonnement");

  ({ rep, evenements } = await appeler({ modeApprofondi: true }));
  egal(recu.model, "gpt-6.1-sol", "e2e : modeApprofondi → gpt-6.1-sol");
  ({ rep, evenements } = await appeler({}));
  egal([recu.model, rep.headers.get("X-Model-Used"), evenements[0]], ["gpt-5.4-mini", "gpt-5.4-mini", { modele: "gpt-5.4-mini" }], "e2e : question simple");
  egal(tokensDuJour(), { rapide: 1700, raisonnement: 3400 }, "e2e : pools comptés séparément");

  // gpt-6.1-sol introuvable (404 déprécié) : une seule relance sur gpt-5.4-mini en effort « high », flux complet et pool rapide crédité.
  fauxAmont({ prompt_tokens: 1000, completion_tokens: 700 }, { "gpt-6.1-sol": 404 });
  const avant = tokensDuJour();
  ({ rep, evenements } = await appeler({ modeApprofondi: true }));
  egal(appels, ["gpt-6.1-sol", "gpt-5.4-mini"], "e2e : gpt-6.1-sol refusé puis une relance");
  egal([recu.reasoning_effort, recu.max_completion_tokens, recu.messages[0].role], ["high", 2500, "developer"], "e2e : payload du repli (404)");
  verifier(!("temperature" in recu), "e2e : repli sans temperature");
  egal([rep.headers.get("X-Model-Used"), evenements[0], evenements.at(-1).modele], ["gpt-5.4-mini", { modele: "gpt-5.4-mini (raisonnement élevé · gpt-6.1-sol indisponible)" }, "gpt-5.4-mini (raisonnement élevé · gpt-6.1-sol indisponible)"], "e2e : annonce du repli (404)");
  egal(evenements.filter((e) => e.delta).map((e) => e.delta).join(""), "Voici {M1} [[SUGGESTION:Et ensuite ?]]", "e2e : flux du repli intact");
  egal(tokensDuJour(), { rapide: avant.rapide + 1700, raisonnement: avant.raisonnement }, "e2e : le repli consomme le pool rapide");
  fauxAmont({ prompt_tokens: 1, completion_tokens: 1 }, { "gpt-6.1-sol": 403 });
  ({ evenements } = await appeler({ messages: [{ role: "user", content: "Ma succession ?" }] }));
  egal([appels, evenements[0].modele], [["gpt-6.1-sol", "gpt-5.4-mini"], "gpt-5.4-mini (raisonnement élevé · gpt-6.1-sol indisponible)"], "e2e : repli après un 403");
  for (const [refus, attendu, appelsAttendus, nom] of [
    [{ "gpt-6.1-sol": 401, "gpt-5.4-mini": 401 }, "openai_401", ["gpt-6.1-sol"], "clé refusée : aucune relance"],
    [{ "gpt-6.1-sol": 404, "gpt-5.4-mini": 404 }, "openai_404", ["gpt-6.1-sol", "gpt-5.4-mini"], "repli refusé aussi : une seule relance"],
    [{ "gpt-5.4-mini": 404 }, "openai_404", ["gpt-5.4-mini"], "modèle rapide refusé : aucune relance"],
  ]) {
    fauxAmont({ prompt_tokens: 1, completion_tokens: 1 }, refus);
    const r = await worker.fetch(new Request("https://exemple.test/api/chat", { method: "POST", headers: ENTETES_CHAT, body: JSON.stringify(demande("Bonjour", appelsAttendus[0] === "gpt-6.1-sol" ? { modeApprofondi: true } : {})) }), ENV);
    egal([r.status, (await r.json()).erreur, appels], [502, attendu, appelsAttendus], `e2e : ${nom}`);
  }

  // Pool gpt-6.1-sol (250 k gratuits) : une réponse de 230 000 tokens dépasse le plafond de 225 000 → repli gpt-5.4-mini en effort « high ».
  fauxAmont({ prompt_tokens: 200_000, completion_tokens: 30_000 });
  await appeler({ modeApprofondi: true });
  egal(tokensDuJour("raisonnement"), 233_400, "e2e : pool raisonnement au-delà du plafond");
  ({ rep, evenements } = await appeler({ modeApprofondi: true }));
  egal([recu.model, recu.reasoning_effort, recu.max_completion_tokens], ["gpt-5.4-mini", "high", 2500], "e2e : repli effort élevé");
  egal(rep.headers.get("X-Model-Used"), "gpt-5.4-mini", "e2e : en-tête du repli");
  egal(evenements[0], { modele: "gpt-5.4-mini (raisonnement élevé · quota gpt-6.1-sol préservé)" }, "e2e : libellé du repli");

  // Pool rapide (2,5 M gratuits) : au-delà de 2 350 000, l'appel est refusé (429) et OpenAI n'est pas contacté.
  fauxAmont({ prompt_tokens: 2_000_000, completion_tokens: 400_000 });
  await appeler({});
  recu = null;
  const refus = await worker.fetch(new Request("https://exemple.test/api/chat", { method: "POST", headers: ENTETES_CHAT, body: JSON.stringify(demande("Bonjour")) }), ENV);
  egal([refus.status, await refus.json(), recu], [429, { erreur: "quota_journalier" }, null], "e2e : plafond du pool rapide");
  // Origine obligatoire, limite de débit par IP et quota partagé (Durable Object) : voir worker.js.
  const requeteChat = (entetes = ENTETES_CHAT, extra = {}) => new Request("https://exemple.test/api/chat", { method: "POST", headers: entetes, body: JSON.stringify(demande("Bonjour", extra)) });
  const faussePile = () => { const m = new Map(); return { get: async (k) => m.get(k), put: async (k, v) => { m.set(k, JSON.parse(JSON.stringify(v))); } }; };
  const post = (inst, chemin, corps) => inst.fetch(new Request("https://quota" + chemin, { method: "POST", body: corps === undefined ? undefined : JSON.stringify(corps) }));
  const espaceDO = (inst) => ({ idFromName: () => "id", get: () => ({ fetch: (url, init) => inst.fetch(new Request(url, init)) }) });

  fauxAmont({ prompt_tokens: 10, completion_tokens: 5 });
  recu = null;
  let r = await worker.fetch(requeteChat({ "Content-Type": "application/json" }), ENV);
  egal([r.status, (await r.json()).erreur, recu], [403, "origine_refusee", null], "origine : POST /api/chat sans Origin refusé");
  r = await worker.fetch(requeteChat({ "Content-Type": "application/json", Origin: "https://pirate.test" }), ENV);
  egal([r.status, (await r.json()).erreur], [403, "origine_refusee"], "origine : Origin étranger refusé");

  const instNeuve = () => new QuotaIA({ storage: faussePile() }, {});
  recu = null;
  r = await worker.fetch(requeteChat(), { ...ENV, QUOTA_IA: espaceDO(instNeuve()), LIMITE_CHAT: { limit: async () => ({ success: false }) } });
  egal([r.status, (await r.json()).erreur, recu], [429, "trop_de_requetes", null], "débit : liaison LIMITE_CHAT refuse → 429, OpenAI non appelé");
  let cleLimite = null;
  r = await worker.fetch(requeteChat({ ...ENTETES_CHAT, "CF-Connecting-IP": "203.0.113.7" }), { ...ENV, QUOTA_IA: espaceDO(instNeuve()), LIMITE_CHAT: { limit: async (o) => { cleLimite = o.key; return { success: true }; } } });
  await r.text();
  egal([r.status, cleLimite], [200, "203.0.113.7"], "débit : liaison LIMITE_CHAT acceptée, clé = IP");
  const clesV6 = [];
  for (const ip of ["2001:db8:1:2:aaaa::1", "2001:db8:1:2:bbbb::2"]) await worker.fetch(requeteChat({ ...ENTETES_CHAT, "CF-Connecting-IP": ip }), { ...ENV, QUOTA_IA: espaceDO(instNeuve()), LIMITE_CHAT: { limit: async (o) => { clesV6.push(o.key); return { success: true }; } } });
  egal(clesV6, ["2001:db8:1:2::/64", "2001:db8:1:2::/64"], "débit : deux adresses IPv6 du même réseau partagent la même limite");
  r = await worker.fetch(requeteChat(), { ...ENV, QUOTA_IA: espaceDO(instNeuve()), LIMITE_CHAT: { limit: async () => { throw new Error("panne"); } } });
  await r.text();
  egal(r.status, 200, "débit : liaison défaillante → repli mémoire");

  // Durable Object QuotaIA, stockage factice.
  {
    const inst = instNeuve();
    let t = Date.UTC(2026, 5, 1, 12);
    inst.maintenant = () => t;
    egal(await (await post(inst, "/lire")).json(), { jour: "2026-06-01", tokens: { rapide: 0, raisonnement: 0 }, reserves: { rapide: 0, raisonnement: 0 } }, "QuotaIA : lecture initiale");
    let b = await (await post(inst, "/ajouter", { pool: "rapide", tokens: 1000 })).json();
    egal([b.tokens, b.alerte], [{ rapide: 1000, raisonnement: 0 }, null], "QuotaIA : ajout cumulé");
    b = await (await post(inst, "/ajouter", { pool: "rapide", tokens: 2_199_000 })).json();
    egal(b.alerte, "rapide", "QuotaIA : alerte au franchissement du seuil");
    b = await (await post(inst, "/ajouter", { pool: "rapide", tokens: 10 })).json();
    egal([b.tokens.rapide, b.alerte], [2_200_010, null], "QuotaIA : alerte une seule fois par jour");
    b = await (await post(inst, "/ajouter", { pool: "raisonnement", tokens: 200_000 })).json();
    egal(b.alerte, "raisonnement", "QuotaIA : alerte indépendante par pool");
    egal((await post(inst, "/ajouter", { pool: "autre", tokens: 1 })).status, 400, "QuotaIA : pool invalide → 400");
    egal((await post(inst, "/ajouter", { pool: "rapide", tokens: -1 })).status, 400, "QuotaIA : tokens négatifs → 400");
    t = Date.UTC(2026, 5, 2, 0, 0, 1);
    egal(await (await post(inst, "/lire")).json(), { jour: "2026-06-02", tokens: { rapide: 0, raisonnement: 0 }, reserves: { rapide: 0, raisonnement: 0 } }, "QuotaIA : remise à zéro à minuit UTC");
    b = await (await post(inst, "/ajouter", { pool: "rapide", tokens: 2_300_000 })).json();
    egal(b.alerte, "rapide", "QuotaIA : alerte à nouveau après la remise à zéro");
  }

  // Worker + faux espace de noms : le Durable Object cumule l'usage et pilote le routage.
  {
    const inst = instNeuve();
    const envDO = { ...ENV, QUOTA_IA: espaceDO(inst) };
    fauxAmont({ prompt_tokens: 1000, completion_tokens: 700 });
    r = await worker.fetch(requeteChat(ENTETES_CHAT, { messages: [{ role: "user", content: "La succession" }] }), envDO);
    await r.text();
    egal(await (await post(inst, "/lire")).json().then((x) => x.tokens), { rapide: 0, raisonnement: 1700 }, "DO : usage SSE cumulé dans le pool raisonnement");
    await post(inst, "/ajouter", { pool: "raisonnement", tokens: 225_000 });
    r = await worker.fetch(requeteChat(ENTETES_CHAT, { messages: [{ role: "user", content: "La succession" }] }), envDO);
    const ev = (await r.text()).split("\n\n").filter((x) => x.startsWith("data:")).map((x) => JSON.parse(x.slice(5)));
    egal([recu.model, recu.reasoning_effort, ev[0].modele], ["gpt-5.4-mini", "high", "gpt-5.4-mini (raisonnement élevé · quota gpt-6.1-sol préservé)"], "DO : pool raisonnement plein → modèle rapide");
    await post(inst, "/ajouter", { pool: "rapide", tokens: 2_350_000 });
    recu = null;
    r = await worker.fetch(requeteChat(), envDO);
    egal([r.status, (await r.json()).erreur, recu], [429, "quota_journalier", null], "DO : pool rapide plein → 429");
    // waitUntil : le comptage n'allonge pas la réponse JSON/SSE et est bien lancé.
    const instB = instNeuve(); const attentes = [];
    fauxAmont({ prompt_tokens: 3, completion_tokens: 4 });
    r = await worker.fetch(requeteChat(), { ...ENV, QUOTA_IA: espaceDO(instB) }, { waitUntil: (p) => attentes.push(p) });
    await r.text(); await Promise.all(attentes);
    egal([attentes.length, (await (await post(instB, "/lire")).json()).tokens.rapide], [1, 7], "DO : écriture via ctx.waitUntil");
  }

  // Réservation atomique du quota : avant l'appel à OpenAI, un majorant (entrée estimée + maxCompletion) est réservé ;
  // il est régularisé au réel après la réponse, libéré si OpenAI refuse la requête. consommé + réservé ≤ plafond, toujours.
  {
    const ENVL = { ...ENV, LIMITE_CHAT: { limit: async () => ({ success: true }) } }; // la limite de débit n'est pas le sujet ici
    const RESA = JSON.parse(readFileSync(new URL("./config-ia.json", import.meta.url), "utf8")).reservation;
    const octets = (s) => new TextEncoder().encode(s).length;
    const majorant = (d, maxCompletion) => Math.ceil((octets(d.systeme) + octets(d.profil) + d.messages.reduce((s, m) => s + octets(m.content), 0)) / RESA.octetsParToken)
      + RESA.tokensParMessage * (d.messages.length + 2) + maxCompletion;
    const mRapide = majorant(demande("Bonjour"), 1500);
    const lire = async (inst) => (await post(inst, "/lire")).json();
    const pileLente = () => { // stockage factice aux délais aléatoires : sans file d'attente, les lectures-écritures se croiseraient
      const m = new Map(); const pause = () => new Promise((ok) => setTimeout(ok, Math.random() * 4));
      return { get: async (k) => { await pause(); return m.get(k); }, put: async (k, v) => { await pause(); m.set(k, JSON.parse(JSON.stringify(v))); } };
    };
    const fauxAmontLent = (usage, refus) => { fauxAmont(usage, refus); const f = globalThis.fetch; globalThis.fetch = async (...a) => { await new Promise((ok) => setTimeout(ok, 5)); return f(...a); }; };

    // Durable Object seul : 20 réservations simultanées de 1 000 pour un plafond de 10 000.
    const inst = new QuotaIA({ storage: pileLente() }, { OPENAI_QUOTA_RAPIDE_MAX: "10000" });
    const reps = await Promise.all(Array.from({ length: 20 }, () => post(inst, "/reserver", { pool: "rapide", tokens: 1000 }).then((x) => x.json())));
    const acceptees = reps.filter((x) => x.accepte === true);
    egal([acceptees.length, reps.filter((x) => x.accepte === false).length], [10, 10], "réservation : 20 demandes simultanées, plafond 10 000 → 10 acceptées");
    egal(new Set(acceptees.map((x) => x.id)).size, 10, "réservation : identifiants distincts");
    let l = await lire(inst);
    egal([l.tokens?.rapide, l.reserves?.rapide], [0, 10000], "réservation : 10 000 réservés, rien de consommé");
    await Promise.all(acceptees.slice(0, 5).map((x) => post(inst, "/regulariser", { id: x.id, reel: 300 })));
    await Promise.all(acceptees.slice(5).map((x) => post(inst, "/liberer", { id: x.id })));
    l = await lire(inst);
    egal([l.tokens?.rapide, l.reserves?.rapide], [1500, 0], "réservation : régularisée au réel (5 × 300), libérée sinon");
    await post(inst, "/regulariser", { id: acceptees[0]?.id, reel: 300 });
    egal((await lire(inst)).tokens?.rapide, 1500, "réservation : une réservation soldée n'est pas comptée deux fois");
    for (const [chemin, corps, nom] of [
      ["/reserver", { pool: "autre", tokens: 1 }, "pool invalide"], ["/reserver", { pool: "rapide", tokens: 1.5 }, "tokens non entiers"],
      ["/reserver", { pool: "rapide", tokens: -1 }, "tokens négatifs"], ["/regulariser", { id: "x", reel: -1 }, "réel négatif"], ["/liberer", { id: 3 }, "identifiant non texte"],
    ]) egal((await post(inst, chemin, corps)).status, 400, `réservation : ${nom} → 400`);

    // Réservation orpheline (isolat arrêté en plein appel) : expirée, elle compte pour son majorant.
    const instE = new QuotaIA({ storage: faussePile() }, {});
    let t = Date.UTC(2026, 5, 1, 12); instE.maintenant = () => t;
    const orpheline = await (await post(instE, "/reserver", { pool: "raisonnement", tokens: 4000 })).json();
    t += RESA.expirationSecondes * 1000 - 1;
    egal((await lire(instE)).reserves?.raisonnement, 4000, "expiration : réservation encore active juste avant l'échéance");
    t += 2;
    l = await lire(instE);
    egal([l.tokens?.raisonnement, l.reserves?.raisonnement], [4000, 0], "expiration : réservation orpheline comptée à son majorant");
    await post(instE, "/regulariser", { id: orpheline.id, reel: 100 });
    egal((await lire(instE)).tokens?.raisonnement, 4000, "expiration : régularisation tardive ignorée");

    // Worker + Durable Object : 10 questions simultanées alors qu'il ne reste la place que de 2 majorants.
    const envSerre = { ...ENVL, OPENAI_QUOTA_RAPIDE_MAX: String(Math.floor(2.5 * mRapide)) };
    const instC = new QuotaIA({ storage: pileLente() }, envSerre);
    fauxAmontLent({ prompt_tokens: 10, completion_tokens: 5 });
    let lot = await Promise.all(Array.from({ length: 10 }, () => worker.fetch(requeteChat(), { ...envSerre, QUOTA_IA: espaceDO(instC) }).then(async (x) => [x.status, await x.text()])));
    egal([appels.length, lot.filter(([s]) => s === 200).length, lot.filter(([s, c]) => s === 429 && c.includes("quota_journalier")).length], [2, 2, 8], "concurrence (DO) : 2 appels à OpenAI, 8 refus 429");
    l = await lire(instC);
    egal([l.tokens?.rapide, l.reserves?.rapide], [30, 0], "concurrence (DO) : usage réel compté, aucune réservation restante");

    // Même scénario sans Durable Object : registre mémoire de l'isolat.
    const base = tokensDuJour("rapide");
    const envMem = { ...ENVL, OPENAI_QUOTA_RAPIDE_MAX: String(base + Math.floor(2.5 * mRapide)) };
    fauxAmontLent({ prompt_tokens: 10, completion_tokens: 5 });
    lot = await Promise.all(Array.from({ length: 10 }, () => worker.fetch(requeteChat(), envMem).then(async (x) => [x.status, await x.text()])));
    egal([appels.length, lot.filter(([s]) => s === 200).length], [2, 2], "concurrence (mémoire) : 2 appels à OpenAI");
    egal(tokensDuJour("rapide"), base + 30, "concurrence (mémoire) : usage réel compté");

    // Refus d'OpenAI : réservation libérée, rien n'est compté.
    const instR = instNeuve(); const envR = { ...ENVL, QUOTA_IA: espaceDO(instR) };
    fauxAmont({ prompt_tokens: 1, completion_tokens: 1 }, { "gpt-5.4-mini": 500 });
    r = await worker.fetch(requeteChat(), envR);
    egal([r.status, (await r.json()).erreur], [502, "openai_500"], "refus OpenAI : 502");
    l = await lire(instR);
    egal([l.tokens?.rapide, l.reserves?.rapide], [0, 0], "refus OpenAI : réservation libérée");
    // gpt-6.1-sol refusé (404) : réservation raisonnement libérée, une réservation rapide prend le relais.
    fauxAmont({ prompt_tokens: 1000, completion_tokens: 700 }, { "gpt-6.1-sol": 404 });
    r = await worker.fetch(requeteChat(ENTETES_CHAT, { modeApprofondi: true }), envR);
    await r.text();
    l = await lire(instR);
    egal([appels, l.tokens, l.reserves], [["gpt-6.1-sol", "gpt-5.4-mini"], { rapide: 1700, raisonnement: 0 }, { rapide: 0, raisonnement: 0 }], "repli gpt-6.1-sol → rapide : seul le pool rapide est compté");
    // Erreur réseau : la requête a pu partir chez OpenAI, le majorant reste compté.
    const instN = instNeuve();
    globalThis.fetch = async () => { throw new TypeError("réseau coupé"); };
    r = await worker.fetch(requeteChat(), { ...ENVL, QUOTA_IA: espaceDO(instN) });
    l = await lire(instN);
    egal([r.status, l.tokens?.rapide, l.reserves?.rapide], [504, mRapide, 0], "erreur réseau : 504, majorant compté");

    // Pool gpt-6.1-sol presque plein : le majorant n'y tient plus → modèle rapide en effort « high » (quota gpt-6.1-sol préservé).
    const instP = instNeuve();
    await post(instP, "/ajouter", { pool: "raisonnement", tokens: 225_000 - 100 });
    fauxAmont({ prompt_tokens: 10, completion_tokens: 5 });
    r = await worker.fetch(requeteChat(ENTETES_CHAT, { modeApprofondi: true }), { ...ENVL, QUOTA_IA: espaceDO(instP) });
    const evP = (await r.text()).split("\n\n").filter((x) => x.startsWith("data:")).map((x) => JSON.parse(x.slice(5)));
    egal([appels, evP[0]?.modele], [["gpt-5.4-mini"], "gpt-5.4-mini (raisonnement élevé · quota gpt-6.1-sol préservé)"], "pool gpt-6.1-sol presque plein : repli avant l'appel");
    l = await lire(instP);
    egal([l.tokens, l.reserves], [{ rapide: 15, raisonnement: 224_900 }, { rapide: 0, raisonnement: 0 }], "pool gpt-6.1-sol presque plein : rien de réservé ni de compté sur gpt-6.1-sol");

    // Flux annulé par le navigateur : l'usage réel est inconnu, le majorant reste compté (avant : rien n'était compté).
    const instA = instNeuve(); const attentesA = [];
    globalThis.fetch = async () => new Response(new ReadableStream({ start(c) { c.enqueue(new TextEncoder().encode(`data: ${JSON.stringify({ choices: [{ delta: { content: "Début" } }] })}\n\n`)); } }), { status: 200, headers: { "Content-Type": "text/event-stream" } });
    r = await worker.fetch(requeteChat(), { ...ENVL, QUOTA_IA: espaceDO(instA) }, { waitUntil: (p) => attentesA.push(p) });
    const lecteurA = r.body.getReader();
    await lecteurA.read();
    await lecteurA.cancel();
    await Promise.all(attentesA);
    l = await lire(instA);
    egal([l.tokens?.rapide, l.reserves?.rapide], [mRapide, 0], "flux annulé : majorant compté, réservation soldée");

    // Quota journalier par IP : une seule adresse (ou un seul préfixe IPv6 /64) ne peut pas vider le pool partagé.
    const CFG = JSON.parse(readFileSync(new URL("./config-ia.json", import.meta.url), "utf8"));
    egal(CFG.parIp, { rapide: 250000, raisonnement: 50000 }, "par IP : budgets de config-ia.json");
    const { prefixeReseau } = await import("./worker.js");
    const pref = typeof prefixeReseau === "function" ? prefixeReseau : () => undefined;
    egal([pref("203.0.113.7"), pref("::ffff:203.0.113.7"), pref("2001:DB8::1"), pref("2001:db8:1:2:aaaa::1"), pref("2001:db8:1:2:bbbb:cccc:dddd:eeee")],
      ["203.0.113.7", "203.0.113.7", "2001:db8:0:0::/64", "2001:db8:1:2::/64", "2001:db8:1:2::/64"], "par IP : IPv4 telle quelle, IPv6 ramenée à son préfixe /64");
    const pileComplete = () => { // stockage factice avec list et delete, comme le stockage d'un Durable Object
      const m = new Map();
      return {
        m,
        get: async (k) => m.get(k),
        put: async (k, v) => { m.set(k, JSON.parse(JSON.stringify(v))); },
        delete: async (k) => { for (const x of [].concat(k)) m.delete(x); },
        list: async ({ prefix = "" } = {}) => new Map([...m].filter(([k]) => k.startsWith(prefix))),
      };
    };
    {
      const pile = pileComplete();
      const instI = new QuotaIA({ storage: pile }, { OPENAI_QUOTA_IP_RAPIDE_MAX: "3000" });
      let t = Date.UTC(2026, 5, 1, 12); instI.maintenant = () => t;
      const resA = [];
      for (let i = 0; i < 3; i++) resA.push(await (await post(instI, "/reserver", { pool: "rapide", tokens: 1000, ip: "203.0.113.7" })).json());
      egal(resA.map((x) => x.accepte), [true, true, true], "par IP : 3 × 1 000 acceptés pour un budget de 3 000");
      let x = await (await post(instI, "/reserver", { pool: "rapide", tokens: 1000, ip: "203.0.113.7" })).json();
      egal([x.accepte, x.motif], [false, "ip"], "par IP : budget de l'IP atteint par ses réservations → refus motif « ip »");
      x = await (await post(instI, "/reserver", { pool: "rapide", tokens: 1000, ip: "198.51.100.4" })).json();
      egal(x.accepte, true, "par IP : une autre IP n'est pas touchée");
      x = await (await post(instI, "/reserver", { pool: "rapide", tokens: 1000 })).json();
      egal(x.accepte, true, "par IP : sans IP connue, seul le plafond global s'applique");
      await Promise.all(resA.map((r) => post(instI, "/regulariser", { id: r.id, reel: 500 })));
      x = await (await post(instI, "/reserver", { pool: "rapide", tokens: 1000, ip: "203.0.113.7" })).json();
      egal(x.accepte, true, "par IP : régularisé au réel (1 500 consommés), 1 000 de plus tiennent");
      x = await (await post(instI, "/reserver", { pool: "rapide", tokens: 1000, ip: "203.0.113.7" })).json();
      egal([x.accepte, x.motif], [false, "ip"], "par IP : consommé + réservé de l'IP comptés ensemble");
      const v6 = await Promise.all(["2001:db8:1:2::a", "2001:db8:1:2::b", "2001:db8:1:2::c", "2001:db8:1:2::d"].map((ip) => post(instI, "/reserver", { pool: "rapide", tokens: 1000, ip }).then((r) => r.json())));
      egal(v6.map((r) => r.accepte), [true, true, true, false], "par IP : 4 adresses d'un même /64 partagent un budget");
      const stocke = JSON.stringify([...pile.m]);
      verifier(!stocke.includes("203.0.113") && !stocke.includes("198.51.100") && !stocke.includes("2001:db8"), "par IP : aucune adresse en clair dans le stockage");
      verifier([...pile.m.keys()].some((k) => k.startsWith("ip:")), "par IP : un compteur par empreinte (clé « ip:… »)");
      t = Date.UTC(2026, 5, 2, 0, 0, 1);
      x = await (await post(instI, "/reserver", { pool: "rapide", tokens: 1000, ip: "203.0.113.7" })).json();
      egal(x.accepte, true, "par IP : nouveau jour, budget de l'IP remis à zéro");
      await post(instI, "/regulariser", { id: x.id, reel: 10 }); // le compteur du jour est écrit au solde
      const cles = [...pile.m.keys()].filter((k) => k.startsWith("ip:"));
      egal(cles.length, 1, "par IP : compteurs de la veille effacés (seul celui du jour reste)");
    }

    // Worker + Durable Object : la 3e question d'une même IP dépasse son budget → 429 « quota_ip » ; une autre IP passe.
    {
      const envIp = { ...ENVL, OPENAI_QUOTA_IP_RAPIDE_MAX: String(Math.floor(2.5 * mRapide)) };
      const instW = new QuotaIA({ storage: pileComplete() }, envIp);
      const depuis = (ip, extra) => worker.fetch(requeteChat({ ...ENTETES_CHAT, "CF-Connecting-IP": ip }, extra), { ...envIp, QUOTA_IA: espaceDO(instW) });
      fauxAmont({ prompt_tokens: mRapide, completion_tokens: 0 }); // chaque question consomme environ un majorant
      const statuts = [];
      for (let i = 0; i < 3; i++) { const rep = await depuis("203.0.113.7"); statuts.push([rep.status, rep.status === 200 ? (await rep.text(), "ok") : (await rep.json()).erreur]); }
      egal(statuts, [[200, "ok"], [200, "ok"], [429, "quota_ip"]], "par IP (DO) : 2 questions, puis 429 quota_ip");
      r = await depuis("198.51.100.4"); await r.text();
      egal(r.status, 200, "par IP (DO) : une autre IP passe");
      // Budget gpt-6.1-sol de l'IP épuisé : modèle rapide en effort « high », comme pour le pool gpt-6.1-sol global.
      const envO3 = { ...ENVL, OPENAI_QUOTA_IP_RAISONNEMENT_MAX: "100" };
      const instO = new QuotaIA({ storage: pileComplete() }, envO3);
      fauxAmont({ prompt_tokens: 10, completion_tokens: 5 });
      r = await worker.fetch(requeteChat({ ...ENTETES_CHAT, "CF-Connecting-IP": "203.0.113.7" }, { modeApprofondi: true }), { ...envO3, QUOTA_IA: espaceDO(instO) });
      const evO = (await r.text()).split("\n\n").filter((b) => b.startsWith("data:")).map((b) => JSON.parse(b.slice(5)));
      egal([appels, recu?.reasoning_effort, evO[0]?.modele], [["gpt-5.4-mini"], "high", "gpt-5.4-mini (raisonnement élevé · quota gpt-6.1-sol préservé)"], "par IP : budget gpt-6.1-sol de l'IP épuisé → modèle rapide");
    }

    // Sans Durable Object : même règle dans le registre mémoire de l'isolat.
    {
      const envMemIp = { ...ENVL, OPENAI_QUOTA_RAPIDE_MAX: "1000000000", OPENAI_QUOTA_IP_RAPIDE_MAX: String(Math.floor(2.5 * mRapide)) }; // plafond global hors sujet ici
      fauxAmont({ prompt_tokens: mRapide, completion_tokens: 0 });
      const st = [];
      for (let i = 0; i < 3; i++) { const rep = await worker.fetch(requeteChat({ ...ENTETES_CHAT, "CF-Connecting-IP": "192.0.2.55" }), envMemIp); st.push(rep.status); await rep.text(); }
      egal(st, [200, 200, 429], "par IP (mémoire) : 2 questions, puis 429");
    }
  }
} finally {
  globalThis.fetch = fetchReel;
}

// ---------------------------------------------------------------- assistant.js : requête, libellé, balises
{
  const { requete, montants } = preparerRequeteCloud("Si j'épargne 500 € par mois ?", [], { plan: {} }, { approfondi: true });
  egal(requete.modeApprofondi, true, "requête : modeApprofondi true");
  verifier(!("raisonnement" in requete), "requête : ancien champ `raisonnement` supprimé");
  verifier(!requete.messages.at(-1).content.includes("500"), "requête : montant tokenisé");
  verifier(requete.messages.at(-1).content.includes("{M1}"), "requête : jeton {M1} présent");
  egal(montants.M1, 500, "requête : table des montants gardée en local");
  egal(preparerRequeteCloud("Bonjour", [], { plan: {} }).requete.modeApprofondi, false, "requête : modeApprofondi false par défaut");
}
egal(libelleModele("gpt-6.1-sol"), "gpt-6.1-sol · raisonnement", "libellé gpt-6.1-sol");
egal(libelleModele("o3"), "o3 · raisonnement", "libellé o3 (anciennes conversations enregistrées)");
egal(libelleModele("o4-mini"), "o4-mini · raisonnement", "libellé famille o");
egal(libelleModele("gpt-5.4-mini"), "gpt-5.4-mini", "libellé gpt-5.4-mini");
egal(libelleModele("gpt-5.4-mini (raisonnement élevé · quota gpt-6.1-sol préservé)"), "gpt-5.4-mini (raisonnement élevé · quota gpt-6.1-sol préservé)", "libellé du repli");
egal(libelleModele(undefined), "", "libellé absent");
for (const etat of ["quota gpt-6.1-sol préservé", "gpt-6.1-sol indisponible"]) {
  const modele = `gpt-5.4-mini (raisonnement élevé · ${etat})`;
  egal(lireHistorique(JSON.stringify(serialiserHistorique([{ role: "ia", texte: "Bonjour", source: "openai", modele }])))[0].modele, modele, `historique : libellé relu en entier (${etat})`);
}
{
  const brut = 'Épargner {M1} par mois aide.\n[[ACTION:{"label":"Épargner {M1}/mois","patch":{"epargneMensuelle":"{M1}"}}]]\n[[SUGGESTION:Et après ?]]\n[[SUGGESTION:Autre piste ?]]';
  const b = extraireBalises(brut, { M1: 500 });
  verifier(b.texte.includes("500") && !b.texte.includes("{M1}") && !b.texte.includes("[["), "balises : texte propre, jeton restauré");
  egal(b.actions[0]?.patch, { epargneMensuelle: 500 }, "balises : [[ACTION]] validée");
  egal(b.suggestions, ["Et après ?", "Autre piste ?"], "balises : [[SUGGESTION]]");
}

// ---------------------------------------------------------------- assistant.js : aperçu de ce qui part vers OpenAI
{
  const historique = [{ role: "user", texte: "J'ai 12 000 € sur le livret A" }, { role: "ia", texte: "Avec {M1}, ta précaution est faite.", source: "openai" }];
  const question = "Je place 45 000 € sur mon PEA chez Boursorama ?";
  const prep = preparerRequeteCloud(question, [...historique, { role: "user", texte: question }], { plan: {} }, { approfondi: true });
  const a = apercuRequeteCloud(prep);
  const visible = [a.profil, ...a.messages.map((m) => m.texte), a.options.join(" "), a.jetons.join(" ")].join("\n");
  verifier(visible.includes("{M1}") && visible.includes("{M2}"), "aperçu : jetons {Mn} visibles");
  verifier(!/45|12\s?000|Boursorama/.test(visible), `aperçu : aucun montant résolu ni établissement (${visible})`);
  verifier(!/45\s?000|Boursorama/.test(a.json), "aperçu : JSON exact sans montant ni établissement");
  egal(a.masques, prep.masques, "aperçu : nombre d'éléments masqués repris tel quel");
  verifier(a.masques >= 3, `aperçu : au moins 3 éléments masqués (${a.masques})`);
  egal(a.json, JSON.stringify(prep.requete, null, 2), "aperçu : requête JSON exacte");
  egal(a.systeme, prep.requete.systeme, "aperçu : prompt système séparé");
  egal(a.profil, prep.requete.profil, "aperçu : profil anonymisé exact");
  egal(a.messages.map((m) => m.texte), prep.requete.messages.map((m) => m.content), "aperçu : messages exacts");
  egal(a.messages.map((m) => m.libelle), ["Toi", "Assistant", "Toi (question envoyée)"], "aperçu : libellés des messages");
  verifier(a.options.some((o) => /approfondie/i.test(o)), "aperçu : option analyse approfondie signalée");
  egal(a.jetons, ["M1", "M2"], "aperçu : jetons listés sans valeur");
  verifier(!JSON.stringify(a).includes("45000") && !JSON.stringify(a).includes("12000"), "aperçu : la table des montants n'est jamais lue");
  const vide = apercuRequeteCloud(null);
  verifier(vide.messages.length === 0 && vide.masques === 0 && vide.json === "{}", "aperçu : entrée invalide, aucune exception");
}

// ---------------------------------------------------------------- assistant.js : mode vocal
{
  const md = "## Titre\n- **PEA** : 17,2 % de prélèvements, voir [Le PEA](#fiche-pea).\n- Plafond de 150 000 €\n[[ACTION:{\"label\":\"x\",\"patch\":{}}]]\nTexte `code` et _italique_.";
  const t = texteParle(md);
  verifier(!/[#*_`\[\]|]/.test(t), `voix : aucun symbole Markdown restant — ${t}`);
  verifier(t.includes("Le PEA") && !t.includes("#fiche"), "voix : lien réduit à son titre");
  verifier(!t.includes("ACTION") && !t.includes("patch"), "voix : balise [[ACTION]] supprimée");
  verifier(t.includes("17,2 pour cent") && t.includes("150 000 euros"), "voix : % et € prononçables");
  verifier(!texteParle("Début [[ACTION:{\"label\":\"coupé").includes("ACTION"), "voix : balise ouverte (flux) supprimée");
  const phrases = decouperPhrases("Première phrase. Deuxième phrase ! " + "mot ".repeat(120));
  verifier(phrases.length >= 3 && phrases.every((p) => p.length <= 220), "voix : phrases découpées (≤ 220 caractères)");
  const voix = [
    { name: "Voix EN", lang: "en-US", localService: true },
    { name: "Voix FR basique", lang: "fr-FR", localService: false },
    { name: "Amélie (Premium)", lang: "fr-CA", localService: true },
    { name: "Thomas", lang: "fr-FR", localService: true },
  ];
  egal(choisirVoixFr(voix)?.name, "Thomas", "voix : fr-FR naturelle et locale choisie");
  egal(choisirVoixFr([{ name: "EN", lang: "en-GB" }]), null, "voix : aucune voix française");
  const normal = preparerRequeteCloud("Bonjour", [], { plan: {} }).requete;
  const vocal = preparerRequeteCloud("Bonjour", [], { plan: {} }, { estVocal: true }).requete;
  verifier(!normal.systeme.includes("MODE VOCAL"), "vocal : consigne absente à l'écrit");
  verifier(vocal.systeme.includes(CONSIGNE_VOCALE) && vocal.systeme.length < 24000, "vocal : consigne présente, sous la limite serveur");
  verifier(!vocal.systeme.includes("120 à 200 mots") && normal.systeme.includes("120 à 200 mots"), "vocal : règle 5 remplacée en vocal seulement");
  verifier(vocal.messages.at(-1).content.includes("voix haute") && !normal.messages.at(-1).content.includes("voix haute"), "vocal : rappel sur la dernière question seulement");
  verifier(!/pour cent|en toutes lettres/i.test(CONSIGNE_VOCALE + vocal.messages.at(-1).content), "vocal : le modèle n'écrit pas « pour cent » (conversion faite par texteParle)");
  verifier(CONSIGNE_VOCALE.includes("18,6 %") && CONSIGNE_VOCALE.includes("150 000 €"), "vocal : symboles % et € conservés à l'écran");
  verifier(CONSIGNE_VOCALE.includes("exactement 2 balises [[SUGGESTION:") && vocal.messages.at(-1).content.includes("exactement 2 balises [[SUGGESTION:"), "vocal : 2 balises [[SUGGESTION]] exigées (consigne et rappel)");
  egal(DELAI_SILENCE_MS, 2500, "vocal : délai de silence de 2,5 s");
  verifier(CONSIGNE_VOCALE.includes("[[ACTION") && CONSIGNE_VOCALE.includes("[Titre](#fiche-id)"), "vocal : balises et citation conservées");
}

// ---------------------------------------------------------------- assistant.js : consigne selon le niveau de lecture
{
  const longue = "Explique-moi le PEA, l'assurance-vie, le PER, les livrets, les frais, l'impôt sur les plus-values, la succession et la retraite publique";
  const prompt = (niveau, opts = {}, q = "Bonjour") => preparerRequeteCloud(q, [], { plan: {}, niveau }, opts).requete.systeme;
  const sans = prompt(undefined), deb = prompt("debutant"), inter = prompt("intermediaire"), av = prompt("avance");
  verifier(deb.includes(CONSIGNES_NIVEAU.debutant) && !sans.includes("NIVEAU DÉBUTANT") && !inter.includes("NIVEAU DÉBUTANT") && !av.includes("NIVEAU DÉBUTANT"), "niveau : consigne débutant présente uniquement en débutant");
  verifier(av.includes(CONSIGNES_NIVEAU.avance) && !deb.includes("NIVEAU AVANCÉ") && !inter.includes("NIVEAU AVANCÉ") && !sans.includes("NIVEAU AVANCÉ"), "niveau : consigne avancé présente uniquement en avancé");
  egal(inter, sans, "niveau : intermédiaire = comportement historique (prompt identique)");
  egal(prompt("n'importe quoi"), sans, "niveau : niveau inconnu = comportement historique");
  verifier(!deb.includes("120 à 200 mots") && sans.includes("120 à 200 mots"), "niveau : règle 5 remplacée (et non contredite) en débutant seulement");
  verifier(CONSIGNES_NIVEAU.debutant.includes("120 mots maximum") && CONSIGNES_NIVEAU.debutant.includes("[Titre](#fiche-id)") && /sigle/.test(CONSIGNES_NIVEAU.debutant) && /une seule action/i.test(CONSIGNES_NIVEAU.debutant), "niveau : consigne débutant complète (120 mots, une action, sigles, lien fiche)");
  verifier(/CGI/.test(CONSIGNES_NIVEAU.avance), "niveau : consigne avancé autorise les articles du CGI");
  verifier(Object.values(CONSIGNES_NIVEAU).every((c) => c.length < 700 && !/@|\d{5,}|€|IBAN/.test(c)), "niveau : consignes courtes, sans donnée personnelle ni montant");
  for (const niveau of [undefined, "debutant", "intermediaire", "avance"]) for (const estVocal of [false, true]) for (const q of ["Bonjour", longue]) {
    const r = preparerRequeteCloud(q, [], { plan: {}, niveau }, { estVocal }).requete;
    verifier(r.systeme.length < 24000, `niveau ${niveau} vocal=${estVocal} : systeme sous la limite serveur (${r.systeme.length})`);
    verifier(r.systeme.includes(CONSIGNE_VOCALE) === estVocal && r.messages.at(-1).content.includes("voix haute") === estVocal, `niveau ${niveau} vocal=${estVocal} : mode vocal inchangé`);
    if (estVocal) verifier(!r.systeme.includes("120 à 200 mots") && r.systeme.includes("MODE VOCAL"), `niveau ${niveau} : en vocal, la règle vocale remplace la règle 5`);
  }
}

// ---------------------------------------------------------------- fiches.js : parcours « Par où commencer » (débutant)
{
  egal(PARCOURS_DEBUTANT.map((e) => e.id), ["mode-emploi", "livrets", "frais", "pea", "assurance-vie", "retraite-publique"], "parcours débutant : 6 fiches dans l'ordre");
  verifier(PARCOURS_DEBUTANT.every((e) => FICHES.some((f) => f.id === e.id) && typeof e.phrase === "string" && e.phrase.length > 20), "parcours débutant : ids existants, une phrase par fiche");
}

// ---------------------------------------------------------------- projection.js : comparerFrais (simulateur « Impact des frais »)
{
  const arrondi = (x) => Math.round(x);
  // Cas de référence de la fiche « Les frais » : 100 € par mois pendant 30 ans, 6 % brut, sans capital de départ
  const ref = comparerFrais({ capital: 0, mensuel: 100, annees: 30, fraisCharge: 2, fraisOptimise: 0 });
  egal(arrondi(ref.capitalOptimise), 100452, "frais : 0 % de frais, 100 €/mois, 30 ans (fiche : 100 500 €)");
  egal(arrondi(ref.capitalCharge), 69405, "frais : 2 % de frais, 100 €/mois, 30 ans (fiche : 69 400 €)");
  egal(arrondi(ref.ecart), 31047, "frais : écart 0 % / 2 % (fiche : 31 100 €)");
  egal(ref.verse, 36000, "frais : total versé");
  // Valeurs par défaut du simulateur : 2,0 % contre 0,2 %
  egal([FRAIS_CHARGE, FRAIS_OPTIMISE, RENDEMENT_BRUT_FRAIS], [2, 0.2, 6], "frais : constantes du simulateur");
  const d = comparerFrais({ capital: 40000, mensuel: 700, annees: 30, depensesMensuelles: 2300 });
  verifier(d.capitalOptimise > d.capitalCharge && d.ecart > 0, "frais : l'enveloppe optimisée finit au-dessus du contrat chargé");
  verifier(Math.abs(d.ecart - (d.capitalOptimise - d.capitalCharge)) < 1e-6, "frais : écart = différence des capitaux finaux");
  egal(arrondi(d.capitalOptimise), 903794, "frais : capital optimisé (40 000 € + 700 €/mois, 30 ans)");
  egal(arrondi(d.capitalCharge), 618375, "frais : capital chargé (40 000 € + 700 €/mois, 30 ans)");
  egal(Math.round(d.anneesDepenses * 10) / 10, 10.3, "frais : années de dépenses équivalentes à l'écart");
  egal(arrondi(d.renteMensuelle4pct), 951, "frais : rente mensuelle perdue (règle des 4 %)");
  egal([d.charge.length, d.optimise.length, d.charge[0], d.optimise[0]], [31, 31, 40000, 40000], "frais : séries annuelles de 0 à N, départ = capital");
  // Cas limites
  egal(comparerFrais({ capital: 5000, mensuel: 100, annees: 10, fraisCharge: 1, fraisOptimise: 1 }).ecart, 0, "frais : mêmes frais, aucun écart");
  const zero = comparerFrais({ capital: 0, mensuel: 0, annees: 20 });
  egal([zero.ecart, zero.ecartPct, zero.capitalOptimise], [0, 0, 0], "frais : rien placé, rien perdu");
  egal(comparerFrais({ capital: 1000, mensuel: 0, annees: 5 }).anneesDepenses, null, "frais : sans dépenses connues, pas d'équivalent en années");
  const borne = comparerFrais({ capital: -500, mensuel: -10, annees: 999 });
  egal([borne.annees, borne.verse], [60, 0], "frais : entrées négatives ramenées à 0, horizon plafonné à 60 ans");
  egal(comparerFrais({ capital: 1000, mensuel: 0, annees: 0 }).annees, 1, "frais : horizon minimal d'un an");
}

// ---------------------------------------------------------------- projection.js : scénario central seul (niveau Débutant)
{
  const profils = [
    { age: 35, salaireNet: 3000, epargneMensuelle: 500, depensesMensuelles: 2000, placements: { livretA: 10000, pea: 20000 } },
    { age: 30, salaireNet: 2500, epargneMensuelle: 300, depensesMensuelles: 1800, placements: { livretA: 5000 }, projetRP: { actif: true, prix: 250000 } },
    { age: 55, salaireNet: 4000, epargneMensuelle: 800, depensesMensuelles: 2500, placements: { livretA: 20000, pea: 100000, assuranceVie: 80000 } },
  ];
  for (const p of profils) for (const inclureAchat of [true, false]) {
    const complet = projeter(PLAN, p, { inclureAchat }), central = projeterCentral(PLAN, p, { inclureAchat });
    const nom = `central ${p.age} ans, achat ${inclureAchat}`;
    egal(central.central, complet.central, `${nom} : même scénario central avec ou sans tirages`);
    egal(central.achat, complet.achat, `${nom} : même achat`);
    egal([central.retraite?.age, central.retraite?.revenu, central.retraite?.pension, central.retraite?.agePension], [complet.retraite?.age, complet.retraite?.revenu, complet.retraite?.pension, complet.retraite?.agePension], `${nom} : mêmes hypothèses de retraite`);
    verifier(central.eventail === null && central.simulations === 0 && central.retraite?.probaDure === null, `${nom} : aucun tirage au hasard`);
    const L1 = libertePatrimoine(complet, PLAN.hypotheses), L2 = libertePatrimoine(central, PLAN.hypotheses);
    egal(L2, L1, `${nom} : liberté financière identique`);
  }
  // Verdict Débutant : projection allégée, mêmes tirages donc même probabilité que la projection complète
  for (const p of profils) {
    const complet = projeter(PLAN, p, {}), legere = projeter(PLAN, p, { legere: true });
    const nom = `légère ${p.age} ans`;
    egal(legere.retraite?.probaDure, complet.retraite?.probaDure, `${nom} : même probabilité que la projection complète`);
    egal(legere.central, complet.central, `${nom} : même scénario central`);
    verifier(legere.eventail === null && legere.retraite?.revenuPreserve === null, `${nom} : ni éventail ni recherche de revenus`);
    // Capital nécessaire : celui qu'il faut au départ pour que le scénario central dure ; plus le revenu est élevé, plus il monte
    const cap = capitalNecessaire(PLAN, p), plus = capitalNecessaire(PLAN, { ...p, retraite: { revenu: 6000 } });
    verifier(cap === null || (cap.capital > 0 && plus && plus.capital >= cap.capital), `${nom} : capital nécessaire croissant avec le revenu`);
  }
  // Liberté financière : capital de 25 fois les besoins annuels
  const r = projeterCentral(PLAN, profils[0]), L = libertePatrimoine(r, PLAN.hypotheses);
  egal(L.objectif, Math.max(0, r.retraite.revenu - Math.max(0, r.retraite.pension)) * 12 * 25, "liberté : objectif = 25 × besoins annuels");
  verifier(L.fire === null || L.fire.v >= L.objectif - 1e-6, "liberté : le capital trouvé atteint l'objectif");
  egal(libertePatrimoine({ central: [], retraite: null }, PLAN.hypotheses), null, "liberté : sans retraite, pas de calcul");
  egal([moisPrecaution({ livretA: 6000, ldds: 3000, pea: 50000 }, 1500), moisPrecaution({ livretA: 6000 }, 0), moisPrecaution({}, 2000)], [6, null, 0], "précaution : livrets ÷ dépenses (PEA exclu)");
}

// ---------------------------------------------------------------- moteur.js : groupes de placements (niveau Débutant)
{
  // Toutes les clés des groupes existent dans le plan, sans doublon entre groupes
  const toutes = Object.values(GROUPES_PLACEMENTS).flat();
  verifier(toutes.every((id) => PLAN.enveloppes[id]), "groupes : toutes les clés existent dans PLAN.enveloppes");
  egal(new Set(toutes).size, toutes.length, "groupes : aucun compte dans deux groupes");
  const plafA = PLAN.enveloppes.livretA.plafond, plafL = PLAN.enveloppes.ldds.plafond;
  egal([plafA, plafL, PLAN.enveloppes.pea.plafond], [22950, 12000, 150000], "groupes : plafonds Livret A, LDDS, PEA");

  // Livrets : Livret A, puis LDDS, puis livret bancaire ; LEP et Livret Jeune remis à 0
  const base = { livretA: 1, ldds: 2, lep: 300, livretJeune: 400, livretBancaire: 5, pea: 7000, per: 900 };
  const copieBase = JSON.stringify(base);
  const l = repartirGroupe(PLAN, "livrets", 30000, base);
  egal([l.livretA, l.ldds, l.livretBancaire, l.lep, l.livretJeune], [22950, 7050, 0, 0, 0], "livrets : 30 000 € = Livret A plein + 7 050 € de LDDS");
  egal([l.pea, l.per], [7000, 900], "livrets : les autres groupes sont intacts");
  egal(JSON.stringify(base), copieBase, "repartirGroupe ne mute pas l'entrée");
  const l2 = repartirGroupe(PLAN, "livrets", 50000, base);
  egal([l2.livretA, l2.ldds, l2.livretBancaire], [22950, 12000, 15050], "livrets : au-delà des plafonds, livret bancaire");
  egal(repartirGroupe(PLAN, "livrets", 10000, {}).livretA, 10000, "livrets : sous le plafond, tout sur le Livret A");
  // Couple : plafonds par personne doublés
  const lc = repartirGroupe(PLAN, "livrets", 50000, {}, { foyer: { actif: true, statut: "marie" } });
  egal([lc.livretA, lc.ldds, lc.livretBancaire], [45900, 4100, 0], "livrets : couple, plafonds doublés");
  const conc = repartirGroupe(PLAN, "livrets", 30000, {}, { foyer: { actif: true, statut: "concubin", vue: "moi" } });
  egal(conc.livretA, 22950, "livrets : concubin « pour toi seul » = un plafond");

  // Assurance-vie : tout en fonds euros
  const av = repartirGroupe(PLAN, "assuranceVie", 40000, { assuranceVie: 5000, assuranceVieUC: 9000 });
  egal([av.assuranceVie, av.assuranceVieUC], [40000, 0], "assurance-vie : tout en fonds euros, UC remis à 0");

  // Bourse : PEA jusqu'à 150 000 €, puis CTO
  const b1 = repartirGroupe(PLAN, "bourse", 100000, { pea: 5, cto: 6 });
  egal([b1.pea, b1.cto], [100000, 0], "bourse : sous 150 000 €, tout en PEA");
  const b2 = repartirGroupe(PLAN, "bourse", 180000, {});
  egal([b2.pea, b2.cto], [150000, 30000], "bourse : surplus en CTO");

  // Montants invalides, arrondis, groupe « autres »
  for (const m of [-500, NaN, "abc", undefined, null]) egal(totalGroupe(repartirGroupe(PLAN, "livrets", m, { livretA: 100 }), "livrets"), 0, `montant invalide (${m}) : 0`);
  egal(repartirGroupe(PLAN, "bourse", 1234.6, {}).pea, 1235, "montant arrondi à l'euro");
  egal(repartirGroupe(PLAN, "autres", 5000, { per: 10 }), { per: 10 }, "« autres » : jamais modifié");
  egal(repartirGroupe(PLAN, "inconnu", 5000, { per: 10 }), { per: 10 }, "groupe inconnu : copie inchangée");

  // totalGroupe
  egal(totalGroupe({ livretA: 100, ldds: 50, pea: 999 }, "livrets"), 150, "totalGroupe : somme du groupe");
  egal(totalGroupe({}, "bourse"), 0, "totalGroupe : groupe vide");
  egal(totalGroupe(undefined, "bourse"), 0, "totalGroupe : placements absents");
  egal(totalGroupe({ per: 1, scpi: 2, pel: 3, orPhysique: 4 }, "autres"), 10, "totalGroupe : autres");

  // groupePersonnalise : écart avec la répartition automatique du total
  egal(groupePersonnalise(PLAN, { livretA: 22950, ldds: 7050 }, "livrets"), false, "personnalisé : le résultat du débutant reste modifiable");
  egal(groupePersonnalise(PLAN, { livretA: 22950, ldds: 12000, livretBancaire: 5050 }, "livrets"), false, "personnalisé : profil Exemple (livrets) = répartition automatique");
  egal(groupePersonnalise(PLAN, { livretA: 5000, ldds: 5000 }, "livrets"), true, "personnalisé : Livret A et LDDS à parts égales");
  egal(groupePersonnalise(PLAN, { lep: 4000 }, "livrets"), true, "personnalisé : un LEP seul (pas un Livret A)");
  egal(groupePersonnalise(PLAN, { livretA: 8000 }, "livrets"), false, "personnalisé : un seul Livret A");
  egal(groupePersonnalise(PLAN, { assuranceVie: 20000, assuranceVieUC: 10000 }, "assuranceVie"), true, "personnalisé : assurance-vie avec unités de compte");
  egal(groupePersonnalise(PLAN, { pea: 150000, cto: 20000 }, "bourse"), false, "personnalisé : PEA plein + CTO = automatique");
  egal(groupePersonnalise(PLAN, { pea: 20000, cto: 20000 }, "bourse"), true, "personnalisé : PEA et CTO à parts égales");
  egal(groupePersonnalise(PLAN, {}, "livrets"), false, "personnalisé : groupe vide");
  egal(groupePersonnalise(PLAN, { per: 10 }, "autres"), false, "personnalisé : « autres » n'est jamais réparti");

  // repartirCapitalPrudent : non-régression de la Découverte (34 ans, 3 000 € de salaire, 700 € d'épargne, 40 000 €)
  egal(repartirCapitalPrudent(PLAN, 40000, 2300), { livretA: 13800, ldds: 0, livretBancaire: 0, pea: 26200, cto: 0 }, "Découverte : 6 mois de dépenses en Livret A, le reste en PEA");
  egal(repartirCapitalPrudent(PLAN, 100000, 5000), { livretA: 22950, ldds: 7050, livretBancaire: 0, pea: 70000, cto: 0 }, "Découverte : précaution au-delà du Livret A, LDDS");
  egal(repartirCapitalPrudent(PLAN, 100000, 8000), { livretA: 22950, ldds: 12000, livretBancaire: 13050, pea: 52000, cto: 0 }, "Découverte : précaution au-delà du LDDS, livret bancaire");
  egal(repartirCapitalPrudent(PLAN, 300000, 1000), { livretA: 22950, ldds: 7050, livretBancaire: 0, pea: 150000, cto: 120000 }, "Découverte : précaution du plan (10 % du capital, au-delà de 6 mois de dépenses), PEA plein, surplus en CTO");
  egal(repartirCapitalPrudent(PLAN, 3000, 0), { livretA: 1500, ldds: 0, livretBancaire: 0, pea: 1500, cto: 0 }, "Découverte : petit capital, précaution limitée à la moitié du capital (règle du plan)");
  egal(repartirCapitalPrudent(PLAN, 0, 2000), { livretA: 0, ldds: 0, livretBancaire: 0, pea: 0, cto: 0 }, "Découverte : capital nul");

  // Découverte ↔ plan : la promesse « 6 mois de dépenses en livrets » est exactement la cible de précaution du profil Prudent
  // (aucun « retirer du Livret A » le premier mois). Profil Prudent par défaut.
  const LIVRETS_PRECAUTION = ["lep", "livretJeune", "livretA", "ldds", "livretBancaire"];
  for (const [capital, salaire, epargne] of [[40000, 3200, 500], [40000, 3000, 700], [3000, 1800, 0], [20000, 3500, 500], [100000, 6000, 1000], [300000, 2500, 300], [12000, 1500, 100]]) {
    for (const objectif of ["epargne", "retraite"]) {
      const p = profilDepuisDecouverte(PLAN, { age: 35, salaireNetMensuel: salaire, epargneMensuelle: epargne, capital, objectif }, PROFIL_VIDE, new Date(2026, 10, 19));
      const nom = `Découverte ${capital} €, ${salaire} €/mois, ${epargne} € d'épargne (${objectif})`;
      egal(p.profilRisque, "prudent", `${nom} : profil de risque Prudent par défaut`);
      const res = analyser(PLAN, p);
      const livrets = LIVRETS_PRECAUTION.reduce((s, e) => s + (p.placements[e] ?? 0), 0);
      verifier(Math.abs(livrets - res.alloc.securite) <= 1, `${nom} : livrets de la Découverte (${livrets}) = cible de précaution du plan (${res.alloc.securite})`);
      const retraitsLivrets = res.mouvements.filter((m) => m.sens === "retrait" && LIVRETS_PRECAUTION.includes(m.enveloppe));
      egal(retraitsLivrets.length, 0, `${nom} : aucun retrait des livrets le premier mois`);
    }
  }

  // Profil Prudent : pas de crypto tant que l'épargne de précaution n'est pas complète, puis 5 % du capital au plus
  {
    const CRYPTO = ["plateformeCrypto", "coldWallet"];
    const decouv = (r) => profilDepuisDecouverte(PLAN, { age: 35, objectif: "epargne", ...r }, PROFIL_VIDE, new Date(2026, 10, 19));
    // Cas de l'audit : 35 ans, 3 200 € net, 500 € d'épargne, 40 000 €
    const audit = analyser(PLAN, decouv({ salaireNetMensuel: 3200, epargneMensuelle: 500, capital: 40000 }));
    const cryptoMois = audit.mouvements.filter((m) => m.sens === "versement" && CRYPTO.includes(m.enveloppe)).reduce((s, m) => s + m.montant, 0);
    verifier(cryptoMois <= 0.05 * 40000, `audit : versement crypto du mois ≤ 5 % du capital (obtenu ${Math.round(cryptoMois)} €)`);
    verifier(audit.alloc.bitcoin <= 0.05 * 40000 + 0.01, `audit : cible bitcoin ≤ 5 % du capital (obtenu ${Math.round(audit.alloc.bitcoin)} €)`);
    verifier(audit.alloc.prudent >= 0.3 * 40000 - 0.01, `audit : au moins 30 % en poche prudente (obtenu ${Math.round(audit.alloc.prudent)} €)`);
    verifier(!audit.mouvements.some((m) => m.sens === "retrait"), "audit : aucun retrait le premier mois");
    // Précaution incomplète (2 000 € de livrets pour une cible de 13 800 €) : aucune cible ni aucun versement crypto
    const p = decouv({ salaireNetMensuel: 3000, epargneMensuelle: 700, capital: 40000 });
    p.placements = { livretA: 2000, pea: 38000 };
    p.pea = { ...p.pea, versements: 38000 };
    const r = analyser(PLAN, p);
    egal(r.alloc.bitcoin, 0, "Prudent, précaution incomplète : cible bitcoin nulle");
    verifier(r.etapes.some((t) => /précaution/.test(t) && /[Bb]itcoin/.test(t)), "Prudent, précaution incomplète : l'étape explique pourquoi le bitcoin est à 0");
    egal(r.mouvements.filter((m) => m.sens === "versement" && CRYPTO.includes(m.enveloppe)).length, 0, "Prudent, précaution incomplète : aucun versement crypto ce mois-ci");
    // Une fois la précaution complète, le bitcoin revient (2 % du capital pour Prudent)
    const complet = allocationCible(PLAN, { ...p, capital: 40000, precautionDetenue: 13800 }).alloc;
    verifier(complet.bitcoin > 0 && complet.bitcoin <= 0.05 * 40000, `Prudent, précaution complète : bitcoin entre 0 et 5 % (obtenu ${Math.round(complet.bitcoin)} €)`);
    // Plafond de 5 % même si les paliers du plan visaient plus
    const planFort = { ...PLAN, paliers: PLAN.paliers.map((x) => ({ ...x, cibles: { ...x.cibles, bitcoin: 50 } })), profilsRisque: { ...PLAN.profilsRisque, prudent: { ...PLAN.profilsRisque.prudent, multiplicateurs: { ...PLAN.profilsRisque.prudent.multiplicateurs, bitcoin: 1 } } } };
    const fort = allocationCible(planFort, { ...p, capital: 40000, precautionDetenue: 13800 }).alloc;
    verifier(Math.abs(fort.bitcoin - 0.05 * 40000) < 0.01, `Prudent : bitcoin plafonné à 5 % du capital (obtenu ${Math.round(fort.bitcoin)} €)`);
    verifier(Math.abs(Object.values(fort).reduce((s, x) => s + x, 0) - 40000) < 0.01, "Prudent : le plafond bitcoin ne perd aucun euro (le reste va en bourse)");
    // Le plan Dynamique (celui de l'auteur) n'est pas concerné
    const dyn = allocationCible(PLAN, { ...p, profilRisque: "dynamique", capital: 40000 }).alloc;
    verifier(Math.abs(dyn.bitcoin - 0.1 * 40000) < 0.01, `Dynamique : 10 % de bitcoin même précaution incomplète (obtenu ${Math.round(dyn.bitcoin)} €)`);
  }

  // Record du bitcoin : donnée datée, la condition de cours est suspendue au-delà de validiteRecordMois
  {
    const recent = new Date(2025, 11, 1), ancien = new Date(2027, 6, 1);
    const btc = (x) => ({ ...PLAN, bitcoin: { ...PLAN.bitcoin, ...x } });
    egal(recordBitcoinPerime(PLAN, recent), false, "record du 6 octobre 2025 : à jour le 1er décembre 2025");
    egal(recordBitcoinPerime(PLAN, ancien), true, "record vérifié le 24 décembre 2026 : à revérifier le 1er juillet 2027 (plus de 6 mois)");
    // La péremption part de la dernière vérification : un record ancien mais toujours valable n'est pas « périmé »
    egal(recordBitcoinPerime(btc({ recordVerifieLe: "2026-12-24" }), new Date(2027, 2, 1)), false, "record ancien mais vérifié il y a 2 mois : à jour");
    egal(recordBitcoinPerime(btc({ recordVerifieLe: "" }), new Date(2026, 10, 19)), true, "record jamais revérifié : la date du record compte (plus de 6 mois)");
    egal(recordBitcoinPerime(btc({ recordVerifieLe: "2026-12-24", dateRecord: "2027-05-01" }), ancien), false, "record plus récent que la vérification : la date du record compte");
    egal(recordBitcoinPerime({ ...PLAN, bitcoin: { ...PLAN.bitcoin, dateRecord: "" } }, recent), true, "record sans date : à vérifier");
    egal(recordBitcoinPerime({ ...PLAN, bitcoin: { ...PLAN.bitcoin, dateRecord: "2027-05-01" } }, ancien), false, "record mis à jour il y a 2 mois : à jour");
    const p = { ...profilDepuisDecouverte(PLAN, { age: 30, salaireNetMensuel: 3000, epargneMensuelle: 1500, capital: 40000, objectif: "epargne" }, PROFIL_VIDE, ancien), profilRisque: "dynamique" };
    const crypto = (res) => res.mouvements.find((m) => m.sens === "versement" && ["plateformeCrypto", "coldWallet"].includes(m.enveloppe));
    const resAncien = analyser(PLAN, p, { aujourdhui: ancien }), resRecent = analyser(PLAN, p, { aujourdhui: recent });
    verifier(crypto(resAncien) && crypto(resRecent), "record : le profil de test a bien un versement crypto");
    verifier(/non vérifié depuis plus de 6 mois/.test(crypto(resAncien)?.note ?? ""), `record périmé : la note du versement le signale (${crypto(resAncien)?.note})`);
    verifier(!/88\s200/.test(crypto(resAncien)?.note ?? ""), "record périmé : pas de seuil d'achat calculé sur un record douteux");
    verifier(/88\s200/.test(crypto(resRecent)?.note ?? ""), `record à jour : la note donne le seuil d'achat (${crypto(resRecent)?.note})`);
    verifier(resAncien.consignes.some((c) => c.niveau === "alerte" && /record/.test(c.texte) && /suspendue/.test(c.texte)), "record périmé : une alerte demande de le mettre à jour");
    verifier(!resRecent.consignes.some((c) => /suspendue/.test(c.texte)), "record à jour : pas d'alerte de mise à jour");

    // Formulation : le plan du mois propose une répartition d'exemple, il ne donne pas d'ordre d'achat
    const ordre = /(^|[.:] )[Aa]cheter /;
    for (const [nom, res] of [["record à jour", resRecent], ["exemple", analyser(PLAN, PROFIL_EXEMPLE, { aujourdhui: recent })]]) {
      const notes = res.mouvements.map((m) => m.note ?? "").filter(Boolean);
      for (const n of notes) verifier(!ordre.test(n), `formulation (${nom}) : note sans ordre d'achat — « ${n} »`);
      for (const c of res.consignes) verifier(!ordre.test(c.texte), `formulation (${nom}) : consigne sans ordre d'achat — « ${c.texte.slice(0, 80)} »`);
      if (nom === "exemple") verifier(notes.some((n) => /Exemple de répartition : /.test(n)), `formulation (${nom}) : la part bourse est présentée comme un exemple de répartition`);
    }
    verifier(/Selon le plan : achat seulement si le bitcoin vaut moins de/.test(crypto(resRecent)?.note ?? ""), "formulation : condition bitcoin présentée comme la règle du plan");
  }

  // Conseils sans marque ni ordre : des pistes à étudier, jamais un produit ou un établissement désigné par le site
  {
    const date = new Date(2026, 10, 19);
    const marques = /Trade Republic|Linxea|Lucya|BoursoBank|Boursorama|Fortuneo|Bourse Direct|Saxo|XTB|Placement-direct|Yomoni|Nalo|Amundi|iShares|BNP Paribas/;
    const couple = { foyer: { actif: true, statut: "marie" } };
    const peaChez = (etablissement) => ({ ouvert: true, dateOuverture: "2024-03", versements: 5000, etablissement });
    const conj = (pea) => ({ prenom: "Alix", age: 31, salaireNetMensuel: 2400, pea });
    const base = { ...PROFIL_EXEMPLE, projetRP: { ...PROFIL_EXEMPLE.projetRP, actif: false } };
    const cas = {
      "PEA en banque": base,
      "sans PEA": { ...base, pea: { ouvert: false }, placements: { livretA: 20000 } },
      "sans assurance-vie": { ...base, age: 60, profilRisque: "prudent", assuranceVie: { ouverte: false }, placements: { livretA: 22950, livretBancaire: 90000 } },
      "couple, conjoint sans PEA": { ...base, ...couple, conjoint: conj({ ouvert: false }) },
      "couple, PEA du conjoint en banque": { ...base, ...couple, conjoint: conj(peaChez("Banque traditionnelle")) },
    };
    const textes = {};
    for (const [nom, p] of Object.entries(cas)) {
      const consignes = analyser(PLAN, p, { aujourdhui: date }).consignes;
      textes[nom] = consignes.map((c) => c.texte).join("\n");
      const cite = consignes.filter((c) => marques.test(JSON.stringify(c)));
      verifier(cite.length === 0, `conseils (${nom}) : aucune marque citée — « ${cite.map((c) => c.texte.slice(0, 90)).join(" | ")} »`);
      verifier(!/dès maintenant|le transférer chez/.test(textes[nom]), `conseils (${nom}) : pas de formulation pressante`);
      verifier(!consignes.some((c) => c.video), `conseils (${nom}) : aucune vidéo liée à un établissement`);
      const agenda = JSON.stringify(echeancesProfil(PLAN, p, { aujourdhui: date }));
      verifier(!marques.test(agenda), `calendrier (${nom}) : aucune marque citée`);
    }
    verifier(/PEA dans une banque traditionnelle : comparer ses frais/.test(textes["PEA en banque"]), "PEA en banque : comparer les frais avant d'envisager un transfert");
    verifier(/PEA de Alix dans une banque traditionnelle : comparer ses frais/.test(textes["couple, PEA du conjoint en banque"]), "PEA du conjoint en banque : même piste");
    verifier(/Ouvrir une assurance-vie/.test(textes["sans assurance-vie"]), "le profil sans assurance-vie produit bien la piste d'ouverture");
    // Un établissement choisi par l'utilisateur dans « Mon plan » reste cité, présenté comme son choix
    const planPerso = structuredClone(PLAN); planPerso.etablissements.pea.recommande = "Bourse Direct";
    const perso = analyser(planPerso, cas["sans PEA"], { aujourdhui: date }).consignes.map((c) => c.texte).join("\n");
    verifier(/ton choix dans « Mon plan » : Bourse Direct/.test(perso), "établissement réglé par l'utilisateur : cité comme son choix");

    // Fiches : le rôle, les étapes et les points d'attention ne désignent pas de marque ; les tableaux comparatifs restent
    for (const f of FICHES) {
      const actes = [f.role, ...(f.etapes ?? []), ...(f.attention ?? [])].filter(Boolean);
      const cite = actes.filter((t) => marques.test(t));
      verifier(cite.length === 0, `fiche ${f.id} : étapes et rôle sans marque — « ${cite.map((t) => t.slice(0, 80)).join(" | ")} »`);
      verifier(!/lien de parrainage/i.test(JSON.stringify(f)), `fiche ${f.id} : aucun lien de parrainage`);
    }
    const pea = JSON.stringify(FICHES.find((f) => f.id === "pea"));
    verifier(!/Pourquoi Trade Republic|chez Trade Republic|vers Trade Republic|retenu : Trade/.test(pea), "fiche PEA : aucun courtier désigné");
    for (const f of FICHES) verifier(!/top 3|meilleures assurances-vie/i.test(JSON.stringify({ ...f, sources: null })), `fiche ${f.id} : une comparaison, pas un palmarès`);
    const vue = readFileSync(new URL("./vues/fiches.js", import.meta.url), "utf8");
    verifier(!/Pour ton profil : \$\{echapper\(choix\.nom/.test(vue) && !marques.test(vue), "comparatif d'assurances-vie : pas de contrat désigné « pour ton profil »");
  }

  // Profil d'exemple intact : ni alertes personnelles ni confusion avec une vraie situation
  {
    verifier(estExempleIntact(structuredClone(PROFIL_EXEMPLE)), "exemple intact : reconnu");
    const complete = structuredClone(PROFIL_EXEMPLE); complete.foyer.situation = "seul"; complete.credits = []; complete.simulationDepart = { actif: false };
    verifier(estExempleIntact(complete), "exemple intact : les champs ajoutés au chargement ne comptent pas");
    for (const [nom, change] of [["âge", { age: 33 }], ["livret", { placements: { ...PROFIL_EXEMPLE.placements, livretA: 1 } }], ["événement", { evenements: [{ type: "etudes" }] }], ["crédit", { credits: [{ id: "a", capitalRestant: 100 }] }]])
      verifier(!estExempleIntact({ ...structuredClone(PROFIL_EXEMPLE), ...change }), `exemple modifié (${nom}) : ce n'est plus l'exemple`);
  }

  // « Pourquoi ce conseil ? » : chaque action du plan du mois et de « À faire » s'explique, avec les chiffres de l'action
  {
    const date = new Date(2026, 10, 19), recent = new Date(2025, 11, 1);
    const decouv = (r) => profilDepuisDecouverte(PLAN, { age: 35, objectif: "epargne", ...r }, PROFIL_VIDE, date);
    const debutant = decouv({ salaireNetMensuel: 3200, epargneMensuelle: 500, capital: 40000 });
    const idsFiches = new Set(FICHES.map((f) => f.id));
    const cas = [
      ["exemple", PROFIL_EXEMPLE, date],
      ["débutant", debutant, date],
      // Variantes qui déclenchent les autres actions (abondement, intéressement, LEP, Livret Jeune, bitcoin, PEA du conjoint)
      ["abondement", { ...PROFIL_EXEMPLE, abondement: { ...PROFIL_EXEMPLE.abondement, actif: true, acces: "pee", plan: "pee", taux: 100, plafond: 0, interessement: 1500, placer: true } }, date],
      ["LEP", { ...PROFIL_EXEMPLE, eligibleLEP: true }, date],
      ["jeune", { ...decouv({ age: 22, salaireNetMensuel: 1800, epargneMensuelle: 300, capital: 3000 }), jeune: true }, date],
      ["bitcoin", { ...decouv({ age: 30, salaireNetMensuel: 3000, epargneMensuelle: 1500, capital: 60000 }), profilRisque: "dynamique", placements: { livretA: 15000, pea: 30000, plateformeCrypto: 15000 } }, recent],
      ["couple", { ...PROFIL_EXEMPLE, foyer: { ...PROFIL_EXEMPLE.foyer, actif: true, statut: "marie" }, conjoint: { ...PROFIL_EXEMPLE.conjoint, salaireNetMensuel: 2400, pea: { ouvert: false } } }, date],
    ];
    const valide = (P) => P && typeof P.regle === "string" && P.regle.length > 20 && typeof P.calcul === "string" && P.calcul.length > 5
      && Array.isArray(P.entrees) && P.entrees.length > 0 && P.entrees.every((x) => x.libelle && (x.format === "texte" ? String(x.valeur ?? "").length > 0 : Number.isFinite(x.valeur)))
      && P.source && (P.source.fiche || P.source.article || P.source.reglage) && (!P.source.fiche || idsFiches.has(P.source.fiche));
    const vus = new Set();
    for (const [nom, p, jour] of cas) {
      const res = analyser(PLAN, p, { aujourdhui: jour });
      const actions = res.consignes.filter((c) => c.niveau === "action");
      verifier(actions.length > 0 && res.mouvements.length > 0, `pourquoi (${nom}) : le profil produit des actions et des mouvements`);
      for (const c of actions) {
        const P = c.pourquoi, court = c.texte.slice(0, 50);
        vus.add(c.texte.slice(0, 18));
        verifier(valide(P), `pourquoi (${nom}) : explication complète pour « ${court} »`);
        for (const x of P?.entrees ?? []) if (x.cite) verifier(c.texte.includes(eur(x.valeur)), `pourquoi (${nom}) : « ${x.libelle} » (${eur(x.valeur)}) figure dans « ${court} »`);
        if (P?.resultat != null) verifier(c.texte.includes(eur(P.resultat)) && P.calcul.includes(eur(P.resultat)), `pourquoi (${nom}) : le montant ${eur(P.resultat)} de « ${court} » est celui du calcul`);
      }
      for (const m of res.mouvements) {
        const P = m.pourquoi, quoi = `${m.sens} ${m.enveloppe}`;
        verifier(valide(P), `pourquoi (${nom}) : explication complète pour ${quoi}`);
        verifier(P?.resultat === m.montant && P.calcul.endsWith(eur(m.montant)), `pourquoi (${nom}) : ${quoi}, le calcul aboutit au montant du mouvement (${eur(m.montant)}) — « ${P?.calcul} »`);
        const total = (P?.etapes ?? []).reduce((t, x) => t + x.montant, 0);
        verifier(Math.abs(total - m.montant) <= 1, `pourquoi (${nom}) : ${quoi}, la somme des étapes (${eur(total)}) égale le montant (${eur(m.montant)})`);
      }
      // Même versement PER dans le plan du mois et dans « À faire »
      const perM = res.mouvements.find((m) => m.enveloppe === "per"), perC = actions.find((c) => c.pourquoi?.source?.fiche === "per" && c.pourquoi.resultat != null);
      if (perM || perC) verifier(perM && perC && perM.pourquoi.resultat === perC.pourquoi.resultat, `pourquoi (${nom}) : même montant PER dans le plan du mois et dans « À faire »`);
      // L'explication reste dans le navigateur : rien n'en part vers le cloud
      const envoi = JSON.stringify(preparerRequeteCloud("Pourquoi ce versement ?", [], { plan: PLAN, profil: p, resultat: res }).requete);
      verifier(!envoi.includes(res.mouvements[0].pourquoi.regle) && !/"pourquoi"/.test(envoi), `pourquoi (${nom}) : aucune explication dans la requête vers le cloud`);
    }
    for (const debut of ["Abondement : ", "Intéressement et ", "LEP : y transférer", "Livret Jeune : tu ", "Bitcoin : ", "Bitcoin, selon le p", "Ouvrir aussi un PEA", "Ouvrir un PER", "Comptes à réduire p", "Comptes à alimenter"])
      verifier([...vus].some((v) => debut.startsWith(v) || v.startsWith(debut.slice(0, 18))), `pourquoi : l'action « ${debut}… » est bien couverte par une variante`);
  }

  // contratsApresRepartition : un PEA ou une assurance-vie apparaît ; un contrat déjà ouvert n'est pas touché
  const aujourdhui = new Date(2026, 10, 16);
  const neuf = contratsApresRepartition({ pea: { ouvert: false, versements: 0, etablissement: "" }, assuranceVie: { ouverte: false, type: "" } }, { pea: 26200, assuranceVie: 5000 }, aujourdhui);
  egal(neuf.pea, { ouvert: true, versements: 26200, etablissement: "", dateOuverture: "2026-11" }, "PEA créé : ouvert, versements = montant, mois courant");
  egal(neuf.assuranceVie, { ouverte: true, type: "" }, "assurance-vie créée : ouverte");
  const exist = contratsApresRepartition({ pea: { ouvert: true, versements: 10000, dateOuverture: "2015-03" }, assuranceVie: { ouverte: true } }, { pea: 40000, assuranceVie: 5000 }, aujourdhui);
  egal([exist.pea, exist.assuranceVie], [null, null], "contrats déjà ouverts : versements et dates conservés");
  egal(contratsApresRepartition({}, { pea: 0, assuranceVie: 0 }, aujourdhui), { pea: null, assuranceVie: null }, "aucun montant : aucun contrat créé");
  // Saisie chiffre par chiffre : les versements suivent le solde tant qu'ils lui étaient égaux
  let prof = { pea: { ouvert: false, versements: 0, etablissement: "" } }, pl = {};
  for (const v of [1, 18, 180, 1800, 18000, 180000]) {
    const apres = repartirGroupe(PLAN, "bourse", v, pl, prof), c = contratsApresRepartition(prof, apres, aujourdhui, pl);
    if (c.pea) prof = { ...prof, pea: c.pea }; pl = apres;
  }
  egal([prof.pea.ouvert, prof.pea.versements, pl.pea, pl.cto], [true, 150000, 150000, 30000], "PEA : saisie progressive de 180 000 € = versements 150 000 €");
  const gains = contratsApresRepartition({ pea: { ouvert: true, versements: 10000 } }, { pea: 40000 }, aujourdhui, { pea: 30000 });
  egal(gains.pea, null, "PEA : versements différents du solde (gains réels), conservés");
  egal(contratsApresRepartition({ pea: { ouvert: true, versements: 30000, dateOuverture: "2015-03" } }, { pea: 35000 }, aujourdhui, { pea: 30000 }).pea, { ouvert: true, versements: 35000, dateOuverture: "2015-03" }, "PEA : versements = solde, ils suivent la saisie");
  egal(contratsApresRepartition({ pea: { ouvert: false, dateOuverture: "2020-01" } }, { pea: 100 }, aujourdhui).pea.dateOuverture, "2020-01", "PEA créé : date déjà saisie conservée");
}

// ---------------------------------------------------------------- moteur.js : allocation en 3 familles (niveau Débutant)
{
  const alloc = { securite: 10000, projet: 5000, prudent: 8000, or: 2000, bourse: 30000, bitcoin: 3000, scpi: 2000 };
  const f = grouperAllocation(alloc);
  egal(f.map((x) => [x.id, x.montant]), [["abri", 15000], ["prudent", 10000], ["dynamique", 35000]], "familles : À l'abri / Prudent / Dynamique");
  egal(f.reduce((t, x) => t + x.montant, 0), Object.values(alloc).reduce((t, x) => t + x, 0), "familles : somme conservée");
  egal(f.map((x) => Math.round(x.part)), [25, 17, 58], "familles : parts en %");
  verifier(Math.abs(f.reduce((t, x) => t + x.part, 0) - 100) < 1e-9, "familles : parts = 100 %");
  egal(FAMILLES_ALLOCATION.flatMap((x) => x.classes).sort(), Object.keys(PLAN.classes).sort(), "familles : toutes les classes du plan, une seule fois");
  const vide = grouperAllocation({});
  egal(vide.map((x) => [x.montant, x.part]), [[0, 0], [0, 0], [0, 0]], "familles : allocation vide");
  egal(grouperAllocation(undefined).length, 3, "familles : allocation absente tolérée");
  egal(grouperAllocation({ securite: "1000", bourse: null, inconnu: 99 })[0].montant, 1000, "familles : valeurs textuelles, classes inconnues ignorées");
}

// ---------------------------------------------------------------- décumulation : ordre de retrait optimal
{
  const REG = () => ({ livrets: { valeur: 50000 }, av: { apres70: { valeur: 0, primes: 0 }, avant70: { valeur: 100000, primes: 60000 }, ancien8: true }, pea: { valeur: 80000, versements: 50000, ancien5: true }, cto: { valeur: 40000, base: 30000 }, per: { valeur: 60000, versementsDeduits: 50000 }, autres: [] });
  const CTX = { parts: 1, partsBase: 1, indexation: 1, couple: false, revenuImposableAutre: 18000, anneesRestantesPER: 20, reserveLivrets: 10000, garderOr: false };
  egal(STRATEGIES_DECUMULATION, ["transmettre", "consommer", "prorata"], "décumulation : stratégies");
  for (const strat of STRATEGIES_DECUMULATION) {
    const reg = REG(), avant = JSON.stringify(reg);
    const p = planifierRetraits(reg, 30000, CTX, strat);
    verifier(Math.abs(p.brut - p.impots - (p.net + p.surplus)) < 1e-6, `décumulation ${strat} : brut − impôts = net + surplus`);
    verifier(!p.insuffisant && Math.abs(p.net - 30000) < 1e-6, `décumulation ${strat} : net = besoin (${p.net})`);
    verifier(JSON.stringify(reg) === avant, `décumulation ${strat} : entrée non mutée`);
  }
  // Petit besoin, PER vide : seule l'AV sous abattement, impôt = prélèvements sociaux
  const sansPER = { ...REG(), per: { valeur: 0, versementsDeduits: 0 } };
  const petit = planifierRetraits(sansPER, 2000, CTX, "transmettre");
  verifier(petit.retraits.length === 1 && petit.retraits[0].id === "av_avant70" && petit.retraits[0].etape === 1, "décumulation : petit besoin = AV (étape 1) seule");
  const gPetit = petit.retraits[0].montant * 0.4;
  verifier(Math.abs(petit.impots - gPetit * 0.172) < 1e-6 && petit.abattementUtilise > 0, "décumulation : impôt = PS seuls sous abattement");
  // PER lissé : la TMI reste dans la cible
  const lisse = planifierRetraits({ ...REG(), per: { valeur: 20000, versementsDeduits: 20000 } }, 30000, CTX, "transmettre");
  const e0 = lisse.retraits.find((r) => r.etape === 0);
  const tmi0 = impotBaremeIndexe(18000, 1, 1, 1).tmi;
  verifier(e0 && impotBaremeIndexe(18000 + e0.montant, 1, 1, 1).tmi <= Math.max(tmi0, 11), "décumulation : PER lissé dans la tranche");
  // 'transmettre' : AV avant 70 ans non touchée au-delà de la purge
  // Réserve de transmission : avant70 protégée en 'transmettre' (croissance nulle, 10 ans couverts par les autres poches)
  {
    const reg0 = () => ({ ...REG(), av: { apres70: { valeur: 0, primes: 0 }, avant70: { valeur: 150000, primes: 90000 }, ancien8: true } });
    const fin = (strat) => {
      let reg = reg0();
      for (let a = 0; a < 10; a++) reg = planifierRetraits(reg, 15000, { ...CTX, reserveTransmissionAV: 100000, anneesRestantesPER: Math.max(1, 20 - a) }, strat).registre;
      return reg.av.avant70.valeur;
    };
    const fT = fin("transmettre"), fC = fin("consommer");
    verifier(fT >= 100000 - 1e-6, `décumulation : réserve de transmission respectée en 'transmettre' (${Math.round(fT)})`);
    verifier(fC < fT, `décumulation : 'consommer' ignore la réserve (${Math.round(fC)} < ${Math.round(fT)})`);
  }
  const tr = planifierRetraits(REG(), 30000, CTX, "transmettre");
  verifier(tr.retraits.every((r) => r.id !== "av_avant70" || r.etape === 1), "décumulation : avant70 seulement purgée");
  // 20 années, croissance nulle : 'transmettre' ≤ 'prorata' (besoins de 15 000 € et 30 000 € par an)
  const cumul = (strat, besoin) => {
    let reg = REG(), total = 0;
    for (let a = 0; a < 20; a++) {
      const p = planifierRetraits(reg, besoin, { ...CTX, anneesRestantesPER: Math.max(1, 20 - a) }, strat);
      total += p.impots; reg = p.registre;
    }
    const r = reg;
    return { impots: total, reste: r.livrets.valeur + r.av.apres70.valeur + r.av.avant70.valeur + r.pea.valeur + r.cto.valeur + r.per.valeur };
  };
  for (const besoin of [15000, 30000]) {
    const cT = cumul("transmettre", besoin), cP = cumul("prorata", besoin);
    resultats.decumulation ??= [];
    resultats.decumulation.push({ besoin, transmettre: cT, prorata: cP });
    // Tolérance de 2 % : l'ordre « transmettre » garde l'assurance-vie et lisse le PER, il ne minimise pas à lui seul l'impôt cumulé
    verifier(cT.impots <= cP.impots * 1.02 + 1e-6, `décumulation ${besoin} €/an : impôts transmettre ${Math.round(cT.impots)} ≤ prorata ${Math.round(cP.impots)} + 2 % (reste ${Math.round(cT.reste)} / ${Math.round(cP.reste)})`);
  }
  const vide = planifierRetraits({ livrets: { valeur: 0 }, av: { apres70: { valeur: 0, primes: 0 }, avant70: { valeur: 0, primes: 0 }, ancien8: false }, pea: { valeur: 0, versements: 0, ancien5: false }, cto: { valeur: 0, base: 0 }, per: { valeur: 0, versementsDeduits: 0 }, autres: [] }, 5000, CTX);
  verifier(vide.insuffisant === true && vide.net === 0, "décumulation : registre vide = insuffisant");
  // Ordre de l'étape 3 : PEA d'abord (défaut) ou compte-titres d'abord
  const REG3 = () => ({ livrets: { valeur: 0 }, av: { apres70: { valeur: 0, primes: 0 }, avant70: { valeur: 0, primes: 0 }, ancien8: false }, pea: { valeur: 80000, versements: 50000, ancien5: true }, cto: { valeur: 40000, base: 30000 }, per: { valeur: 0, versementsDeduits: 0 }, autres: [] });
  const CTX3 = { parts: 1, partsBase: 1, indexation: 1, couple: false, revenuImposableAutre: 0, garderOr: false };
  for (const strat of ["transmettre", "consommer"]) {
    const cto = planifierRetraits(REG3(), 10000, { ...CTX3, ordreEtape3: "ctoDabord" }, strat);
    const pea = planifierRetraits(REG3(), 10000, { ...CTX3, ordreEtape3: "peaDabord" }, strat);
    const defaut = planifierRetraits(REG3(), 10000, CTX3, strat);
    verifier(cto.retraits.length === 1 && cto.retraits[0].id === "cto" && cto.registre.pea.valeur === 80000, `décumulation ${strat} : 'ctoDabord' vide le CTO avant le PEA`);
    verifier(pea.retraits.length === 1 && pea.retraits[0].id === "pea" && pea.registre.cto.valeur === 40000, `décumulation ${strat} : 'peaDabord' vide le PEA avant le CTO`);
    egal(JSON.stringify(defaut), JSON.stringify(pea), `décumulation ${strat} : 'peaDabord' est le défaut`);
    const grand = planifierRetraits(REG3(), 60000, { ...CTX3, ordreEtape3: "ctoDabord" }, strat);
    verifier(grand.registre.cto.valeur === 0 && grand.registre.pea.valeur < 80000, `décumulation ${strat} : 'ctoDabord' prend le PEA après le CTO`);
  }
  const prCto = planifierRetraits(REG3(), 10000, { ...CTX3, ordreEtape3: "ctoDabord" }, "prorata");
  egal(JSON.stringify(prCto), JSON.stringify(planifierRetraits(REG3(), 10000, CTX3, "prorata")), "décumulation : 'prorata' ignore l'ordre de l'étape 3");
  // Impôts dus au décès sur les gains latents (hors droits de succession)
  const regD = { livrets: { valeur: 5000 }, av: { apres70: { valeur: 100000, primes: 60000 }, avant70: { valeur: 0, primes: 0 }, ancien8: true }, pea: { valeur: 100000, versements: 60000, ancien5: true }, cto: { valeur: 50000, base: 10000 }, per: { valeur: 30000, versementsDeduits: 30000 }, autres: [{ id: "scpi", valeur: 20000, base: 5000, taux: 30 }] };
  const attendu = (40000 * 18.6) / 100 + (40000 * 17.2) / 100;
  verifier(Math.abs(impotsAuDeces(regD) - attendu) < 1e-6, `impotsAuDeces : PEA 40 000 × 18,6 % + AV 40 000 × 17,2 % (${impotsAuDeces(regD)})`);
  verifier(impotsAuDeces({ ...regD, pea: { valeur: 0, versements: 0 }, av: { apres70: { valeur: 0, primes: 0 }, avant70: { valeur: 0, primes: 0 } } }) === 0, "impotsAuDeces : CTO, autres, PER et livrets = 0");
  verifier(impotsAuDeces({ pea: { valeur: 50000, versements: 80000 } }) === 0, "impotsAuDeces : pas de gain (moins-value) = 0");
}

// ---------------------------------------------------------------- projection.js : décumulation intégrée à la projection
{
  const profils = [
    { age: 35, salaireNet: 3000, epargneMensuelle: 500, depensesMensuelles: 2000, placements: { livretA: 10000, pea: 20000 } },
    { age: 55, salaireNet: 4000, epargneMensuelle: 800, depensesMensuelles: 2500, placements: { livretA: 20000, pea: 100000, assuranceVie: 80000 } },
    { age: 45, salaireNet: 5000, epargneMensuelle: 1500, depensesMensuelles: 3000, placements: { livretA: 20000, pea: 60000, assuranceVie: 90000, cto: 40000, per: 30000 }, verses: { cto: 25000, assuranceVie: 60000 }, assuranceVie: { dateOuverture: "2012-01" }, pea: { versements: 40000, dateOuverture: "2015-01" } },
  ];
  // Plan sans rendement ni inflation : pas d'effet de report d'impôt, la comparaison des impôts est directe
  const PLAN0 = structuredClone(PLAN);
  for (const k of Object.keys(PLAN0.hypotheses.rendements)) PLAN0.hypotheses.rendements[k] = 0;
  PLAN0.hypotheses.inflation = 0;
  // Choix de l'ordre PEA / compte-titres : critère = net après impôts au décès et droits de succession (à égalité d'âge d'épuisement)
  {
    const base = { age: 45, salaireNet: 5000, epargneMensuelle: 1500, depensesMensuelles: 3000, placements: { livretA: 20000, pea: 60000, assuranceVie: 90000, cto: 40000, per: 30000 }, verses: { cto: 20000, assuranceVie: 45000 } };
    const sans = projeterCentral(PLAN, { ...base, enfants: 0 }).decumulation, avec = projeterCentral(PLAN, { ...base, enfants: 2 }).decumulation;
    verifier(sans.ordreEtape3 === "peaDabord" && Math.abs(sans.gainOrdreReel - 69982) < 100, `ordre sans héritier : gain de référence (${sans.ordreEtape3}, gain ${Math.round(sans.gainOrdreReel)})`);
    verifier(avec.ordreEtape3 === "peaDabord" && avec.gainOrdreReel >= -1 && avec.gainOrdreReel < sans.gainOrdreReel - 1000, `ordre avec enfants : écart mesuré après droits de succession (${Math.round(avec.gainOrdreReel)} < ${Math.round(sans.gainOrdreReel)})`);
  }
  // Registre final : même périmètre que `financier` (écart d'un an de revalorisation au plus), remis à l'échelle par droitsPlacementsFinaux
  {
    const c = projeterCentral(PLAN, profils.find((x) => x.age === 45)), f = c.central[c.dernier], r = f.registreFinal;
    const somme = r ? r.livrets.valeur + r.av.apres70.valeur + r.av.avant70.valeur + r.pea.valeur + r.cto.valeur + r.per.valeur + r.autres.reduce((s, a) => s + a.valeur, 0) : 0;
    verifier(!!r && f.financier > 0 && Math.abs(somme - f.financier) / f.financier < 0.25, `registre final : même périmètre que le patrimoine du dernier point (${Math.round(somme)} / ${Math.round(f.financier)})`);
  }
  for (const p of profils) {
    const nom = `décumulation ${p.age} ans`;
    const c = projeterCentral(PLAN, p), complet = projeter(PLAN, p, { legere: true });
    const D = c.decumulation;
    verifier(!!D && !!complet.decumulation, `${nom} : présente dans projeterCentral et projeter`);
    if (!D) continue;
    egal(complet.decumulation, D, `${nom} : identique avec ou sans tirages`);
    verifier(Number.isFinite(D.economie) && D.anneesComparees >= 0 && D.exemples.length >= 1, `${nom} : forme de la décumulation`);
    verifier(D.patrimoineFinalOptimise >= D.patrimoineFinalProrata - 1 || D.patrimoineFinalProrata <= 1, `${nom} : patrimoine final optimisé ≥ prorata (${Math.round(D.patrimoineFinalOptimise)} / ${Math.round(D.patrimoineFinalProrata)})`);
    const pts = c.central.filter((x, i) => i >= c.iR && x.retraits);
    verifier(pts.length > 0 && pts.every((x) => x.impotRetraits >= 0 && Array.isArray(x.retraits)), `${nom} : retraits et impôts sur les points de retraite`);
    verifier(pts.every((x) => x.ecartRegistre == null || x.ecartRegistre < 1), `${nom} : registre cohérent avec les classes (< 1 €)`);
    egal(JSON.stringify(projeterCentral(PLAN, p)), JSON.stringify(c), `${nom} : déterminisme`);
    const cons = projeterCentral(PLAN, { ...p, retraite: { priorite: "consommer" } });
    verifier(cons.decumulation?.strategie === "consommer" && Number.isFinite(cons.decumulation.patrimoineFinalOptimise), `${nom} : stratégie « consommer »`);
    const plus = projeterCentral(PLAN, { ...p, retraite: { revenu: (c.retraite?.revenu ?? 2000) + 500 } });
    verifier(plus.central[plus.dernier].financier <= c.central[c.dernier].financier + 1, `${nom} : +500 €/mois de revenu, patrimoine final plus bas ou égal`);
    verifier(["impotsOptimiseReel", "impotsProrataReel", "economieReel", "patrimoineFinalOptimiseReel", "patrimoineFinalProrataReel", "gainPatrimoineReel", "ageFinal"].every((k) => Number.isFinite(D[k])), `${nom} : champs en euros réels présents`);
    verifier(D.gainPatrimoineReel >= -1, `${nom} : gain de patrimoine réel ≥ 0 (${Math.round(D.gainPatrimoineReel)})`);
    verifier(["peaDabord", "ctoDabord"].includes(D.ordreEtape3) && Number.isFinite(D.gainOrdreReel) && Number.isFinite(D.patrimoineFinalNetReel) && Number.isFinite(D.gainPatrimoineNetReel), `${nom} : ordre de l'étape 3 et patrimoine net des impôts au décès présents`);
    verifier(D.gainOrdreReel >= -1, `${nom} : l'ordre retenu n'est pas moins bon que l'autre (${Math.round(D.gainOrdreReel)})`);
    if (p.age === 45 || p.age === 55) for (const strat of ["transmettre", "consommer"]) {
      const Ds = projeterCentral(PLAN, { ...p, retraite: { priorite: strat } }).decumulation;
      verifier(["peaDabord", "ctoDabord"].includes(Ds?.ordreEtape3) && Ds.gainOrdreReel >= -1, `${nom} « ${strat} » : ordre ${Ds?.ordreEtape3}, gain ${Math.round(Ds?.gainOrdreReel)} ≥ −1`);
      if (p.age === 45) egal(Ds.ordreEtape3, "peaDabord", `${nom} « ${strat} » : PEA d'abord (épargne jamais épuisée)`);
      if (p.age === 55 && strat === "consommer") egal(Ds.ordreEtape3, "ctoDabord", `${nom} « consommer » : compte-titres d'abord (épargne épuisée)`);
    }
    // Droits de succession : champs ajoutés, jamais négatifs, et net après droits ≤ net existant (stratégie choisie et prorata)
    verifier(D.droitsSuccessionOptimise == null || (D.droitsSuccessionOptimise >= 0 && D.patrimoineFinalNetApresDroitsReel <= D.patrimoineFinalNetReel + 1e-6 && Math.abs(D.patrimoineFinalNetReel - D.patrimoineFinalNetApresDroitsReel - D.droitsSuccessionOptimise) < 1e-6), `${nom} : droits de succession (stratégie choisie) ≥ 0 et net après droits ≤ net`);
    verifier(D.droitsSuccessionProrata == null || (D.droitsSuccessionProrata >= 0 && D.patrimoineFinalNetApresDroitsProrataReel <= D.patrimoineFinalNetProrataReel + 1e-6), `${nom} : droits de succession (prorata) ≥ 0 et net après droits ≤ net`);
    verifier("droitsSuccessionOptimise" in D && "patrimoineFinalNetApresDroitsReel" in D, `${nom} : champs droits de succession présents`);
    if (p.placements.assuranceVie && D.ageEpuisementOptimise == null) verifier(D.avAvant70Final > 0, `${nom} : AV avant 70 ans transmissible conservée (${Math.round(D.avAvant70Final)})`);
  }
}

// ---------------------------------------------------------------- projection.js : inflation année par année, backtest, corrélations, inflation persistante
{
  const p = { age: 35, salaireNet: 3000, epargneMensuelle: 500, depensesMensuelles: 2000, placements: { livretA: 10000, pea: 20000 } };
  // Profil plus aisé pour le backtest : le capital ne s'épuise pas, les écarts entre scénarios sont mesurables
  const pr = { age: 40, salaireNet: 4500, epargneMensuelle: 1500, depensesMensuelles: 2500, placements: { livretA: 20000, pea: 150000, assuranceVie: 50000 } };
  const H = PLAN.hypotheses, classes = ["securite", "prudent", "bourse", "or", "bitcoin", "scpi"];
  const centrale = (annee) => ({ annee, ...Object.fromEntries(classes.map((c) => [c, H.rendements[c]])), inflation: H.inflation });
  const proche = (a, b, tol = 1e-6) => Math.abs(a - b) <= tol * Math.max(1, Math.abs(b));
  // 1. Inflation : valeurs de référence du central (capturées avant la modification), puis choc d'inflation égal au central
  // Références capturées avant que les frais d'entrée des SCPI soient comptés : comparées sans ces frais
  const SANS_FRAIS = { ...PLAN, hypotheses: { ...H, rendements: { ...H.rendements, securite: 2, projet: 2 }, fraisEntree: { scpi: 0 }, scpi: { delaiJouissanceMois: 0 } } };
  const c0 = projeterCentral(SANS_FRAIS, p);
  egal([c0.central[10].financier, c0.central[25].financier], [153888.73495987811, 598616.0405694153], "inflation : central sans choc identique à l'ancien calcul (bit à bit)"); // à 25 ans, 615 209 → 598 616 : impôt des ventes de rééquilibrage déduit
  const serieCentrale = Array.from({ length: 45 }, (_, i) => centrale(BITCOIN_DEBUT + i));
  const bt0 = backtesterHistorique(PLAN, pr, { series: serieCentrale, longueur: 30 });
  // 2. Série synthétique = hypothèses centrales : chaque fenêtre reproduit le central
  egal(bt0.fenetres.length, 16, "backtest : 45 − 30 + 1 = 16 fenêtres");
  egal([bt0.longueur, bt0.depart, bt0.ageDepart], [30, "retraite", 64], "backtest : départ à la retraite (64 ans), 30 ans");
  verifier(bt0.fenetres.every((f) => proche(f.capitalReelFinFenetre, bt0.centralReelFinFenetre)), "backtest : chaque fenêtre reproduit le central à 1e-6 près");
  verifier(bt0.fenetres.every((f) => proche(f.inflationMoyenne, H.inflation, 1e-9) && f.trajectoireReelle.length === 31 && !f.bitcoinSubstitue), "backtest : inflation moyenne = centrale, 31 points de trajectoire");
  const cr = projeterCentral(PLAN, pr), succesCentral = cr.central[cr.central.length - 1].financier > 0.5;
  verifier(proche(bt0.centralReelFinFenetre, cr.central[cr.central.length - 1].financier / Math.pow(1 + H.inflation / 100, cr.central.length - 1)) && bt0.centralReelFinFenetre > 1e5, "backtest : le central de référence est bien un capital non épuisé");
  egal([bt0.synthese.nb, bt0.synthese.tauxSucces], [16, succesCentral ? 1 : 0], "backtest : taux de succès cohérent avec le central");
  verifier(bt0.fenetres.every((f) => f.ageEpuisement === null) && bt0.synthese.pire.capitalReelFinFenetre <= bt0.synthese.mediane.capitalReelFinFenetre && bt0.synthese.mediane.capitalReelFinFenetre <= bt0.synthese.meilleure.capitalReelFinFenetre, "backtest : synthèse ordonnée pire ≤ médiane ≤ meilleure");
  const btM = backtesterHistorique(PLAN, pr, { series: serieCentrale, longueur: 30, depart: "maintenant" });
  verifier(btM.ageDepart === 40 && btM.fenetres.every((f) => proche(f.capitalReelFinFenetre, btM.centralReelFinFenetre)), "backtest : départ maintenant = central à 1e-6 près");
  const btLong = backtesterHistorique(PLAN, pr, { series: serieCentrale, longueur: 40, depart: "maintenant" });
  verifier(btLong.longueur === 40 && btLong.fenetres[0].trajectoireReelle.length === 41, "backtest : fenêtre de 40 ans à l'horizon");
  const btTronque = backtesterHistorique(PLAN, pr, { series: serieCentrale, longueur: 40, depart: "retraite" });
  verifier(btTronque.longueur === 30 && btTronque.fenetres.every((f) => f.trajectoireReelle.length === 31), "backtest : fenêtre tronquée à l'horizon de la projection");
  let erreur = null;
  try { backtesterHistorique(PLAN, pr, {}); } catch (e) { erreur = e.message; }
  verifier(/series/.test(erreur ?? ""), "backtest : séries obligatoires (erreur claire)");
  // Un choc dont l'inflation = inflation centrale (via le backtest ci-dessus) donne le même central : déjà vérifié à 1e-6 ; avec 2× l'inflation le réel baisse
  const serieChere = serieCentrale.map((a) => ({ ...a, inflation: 4 }));
  const btChere = backtesterHistorique(PLAN, pr, { series: serieChere, longueur: 30 });
  verifier(btChere.fenetres[0].capitalReelFinFenetre < bt0.fenetres[0].capitalReelFinFenetre && proche(btChere.fenetres[0].inflationMoyenne, 4, 1e-9), "backtest : inflation plus forte → capital réel plus faible");
  // 2 bis. Données historiques réelles (historique.js)
  {
    const A = HISTORIQUE.annees, cles = ["bourse", "or", "scpi", "prudent", "securite", "inflation"];
    egal([A.length, HISTORIQUE.debut, HISTORIQUE.fin, A[0].annee, A[A.length - 1].annee], [56, 1970, 2025, 1970, 2025], "historique : 56 années, bornes 1970–2025");
    verifier(A.every((a, i) => a.annee === 1970 + i), "historique : années contiguës");
    verifier(A.every((a) => cles.every((c) => typeof a[c] === "number" && Number.isFinite(a[c]))), "historique : toutes les séries numériques");
    verifier(A.every((a) => a.annee < 2011 ? a.bitcoin === null : typeof a.bitcoin === "number" && Number.isFinite(a.bitcoin)), "historique : bitcoin null avant 2011, numérique ensuite");
    // SCPI : 1988–2025 mesurées (inchangées), 1970–1987 recalées sur la moyenne géométrique réelle mesurée depuis 1988
    const anS = (y) => A.find((a) => a.annee === y);
    egal([anS(1994).scpi, anS(2008).scpi], [-9.9, 0.5], "historique : SCPI 1994 et 2008 inchangées");
    const gR = (a, b) => { const t = A.filter((x) => x.annee >= a && x.annee <= b); return (Math.exp(t.reduce((p, x) => p + Math.log((1 + x.scpi / 100) / (1 + x.inflation / 100)), 0) / t.length) - 1) * 100; };
    verifier(Math.abs(gR(1970, 1987) - gR(1988, 2025)) <= 0.1, `historique : SCPI réel 1970–1987 recalé = 1988–2025 (${gR(1970, 1987).toFixed(2)} vs ${gR(1988, 2025).toFixed(2)})`);
    egal(HISTORIQUE.estimations, { scpi: { de: 1970, a: 1987, libelle: "de SCPI reconstituées" }, prudent: { de: 1970, a: 1993, libelle: "de fonds euros estimés" } }, "historique : plages estimées");
    egal(BITCOIN_DEBUT, 2018, "BITCOIN_DEBUT = 2018");
    const f73 = fenetresHistoriques(A, 30, { estimations: HISTORIQUE.estimations }), f96 = f73[f73.length - 1], f1973 = f73.find((f) => f.debut === 1973);
    egal([f1973.anneesEstimees, f96.debut, f96.anneesEstimees], [{ scpi: 15, prudent: 21, bitcoin: 30 }, 1996, { bitcoin: 22 }], "fenêtres réelles 30 ans : années estimées 1973–2002 et 1996–2025");
    verifier(f96.annees.every((a) => a.annee < 2018 ? a.bitcoin === a.bourse : a.bitcoin === A.find((x) => x.annee === a.annee).bitcoin), "fenêtres : bitcoin = bourse avant 2018, réel ensuite");
    const dans = (c, lo, hi) => A.every((a) => a[c] >= lo && a[c] <= hi);
    verifier(dans("inflation", -1, 16) && dans("securite", 0, 9) && dans("prudent", 0, 15) && dans("bourse", -50, 60) && dans("or", -40, 130), "historique : bornes plausibles");
    const cumul = A.reduce((p, a) => p * (1 + a.inflation / 100), 1);
    verifier(cumul > 8 && cumul < 9, `historique : inflation cumulée 1970–2025 entre 8 et 9 (${cumul.toFixed(2)})`);
    const an = (y) => A.find((a) => a.annee === y);
    verifier(an(2008).bourse < -30 && an(1974).inflation > 14 && Math.abs(an(2023).securite - 3) < 0.11, "historique : points de repère (bourse 2008, inflation 1974, Livret A 2023)");
    verifier(Object.values(HISTORIQUE.sources).every((v) => v && v.length <= 220) && Object.keys(HISTORIQUE.fiabilite).length === 4, "historique : sources ≤ 220 caractères, fiabilité renseignée");
    const synth = [];
    for (const [longueur, attendu] of [[30, 27], [20, 37]]) for (const depart of ["maintenant", "retraite"]) {
      const t0 = performance.now();
      const bt = backtesterHistorique(PLAN, pr, { series: HISTORIQUE.annees, longueur, depart });
      const ms = performance.now() - t0, S = bt.synthese;
      if (depart === "maintenant") egal(bt.fenetres.length, attendu, `historique : ${longueur} ans → ${attendu} fenêtres`);
      verifier(bt.fenetres.every((f) => Number.isFinite(f.capitalReelFinFenetre) && f.trajectoireReelle.every((t) => Number.isFinite(t.valeur))), `historique ${longueur} ans ${depart} : aucune valeur NaN/Infinity`);
      verifier(S.tauxSucces >= 0 && S.tauxSucces <= 1 && S.pire.capitalReelFinFenetre <= S.mediane.capitalReelFinFenetre && S.mediane.capitalReelFinFenetre <= S.meilleure.capitalReelFinFenetre, `historique ${longueur} ans ${depart} : taux de succès ∈ [0,1], pire ≤ médiane ≤ meilleure`);
      console.log(`  [backtest réel ${longueur} ans, départ ${depart}] ${bt.fenetres.length} fenêtres en ${ms.toFixed(1)} ms${ms > 300 ? " — ATTENTION > 300 ms" : ""} ; succès ${Math.round(100 * S.tauxSucces)} % ; pire ${S.pire.debut}–${S.pire.fin} ; meilleure ${S.meilleure.debut}–${S.meilleure.fin}`);
    }
  }
  // 3. fenetresHistoriques : substitution du bitcoin
  const ser = [{ annee: 2000, bourse: 1, or: 2, bitcoin: null, scpi: 3, prudent: 4, securite: 5, inflation: 2 }, { annee: 2001, bourse: 7, or: 2, bitcoin: null, scpi: 3, prudent: 4, securite: 5, inflation: 2 },
    { annee: 2002, bourse: -9, or: 2, bitcoin: 40, scpi: 3, prudent: 4, securite: 5, inflation: 2 }, { annee: 2003, bourse: 5, or: 2, bitcoin: 50, scpi: 3, prudent: 4, securite: 5, inflation: 2 }];
  const fh = fenetresHistoriques(ser, 2, { bitcoinDebut: 2002 });
  egal([fh.length, fh.map((f) => f.bitcoinSubstitue), fh.map((f) => [f.debut, f.fin])], [3, [true, true, false], [[2000, 2001], [2001, 2002], [2002, 2003]]], "fenêtres : nombre, drapeau bitcoin, bornes");
  egal([fh[0].annees[0].bitcoin, fh[1].annees[1].bitcoin, fh[2].annees[0].bitcoin], [1, 40, 40], "fenêtres : bitcoin absent remplacé par la bourse, valeur réelle conservée");
  const fh2 = fenetresHistoriques(ser, 2, { bitcoinDebut: 2003 });
  egal([fh2[1].annees[1].bitcoin, fh2[1].anneesEstimees, fh2[2].anneesEstimees], [-9, { bitcoin: 2 }, { bitcoin: 1 }], "fenêtres : années < bitcoinDebut substituées même si une valeur existe");
  egal(ser[0].bitcoin, null, "fenêtres : série d'origine non modifiée");
  egal(fenetresHistoriques(ser, 5), [], "fenêtres : série trop courte");
  // 4. Cholesky
  for (const nom of ["normal", "crise"]) {
    const M = MATRICES_CORRELATION[nom], L = cholesky(M), n = M.length;
    let ecart = 0;
    for (let i = 0; i < n; i++) for (let j = 0; j < n; j++) { let t = 0; for (let k = 0; k < n; k++) t += L[i][k] * L[j][k]; ecart = Math.max(ecart, Math.abs(t - M[i][j])); }
    verifier(ecart < 1e-12 && L.every((l, i) => l.every((x, j) => j <= i || x === 0)), `cholesky ${nom} : L·Lᵀ = M (écart ${ecart}), L triangulaire inférieure`);
  }
  let errChol = null;
  try { cholesky([[1, 2], [2, 1]]); } catch (e) { errChol = e.message; }
  verifier(/définie positive/.test(errChol ?? ""), "cholesky : matrice non définie positive refusée");
  // 5. Étalonnage des régimes : moyenne et variance du mélange préservées
  const pi = REGIMES.entree / (REGIMES.entree + 1 - REGIMES.maintien), cal = etalonnerRegimes(H.rendements, H.volatilites);
  for (const c of Object.keys(H.rendements)) {
    const { normal: N, crise: K } = cal[c], m = H.rendements[c], s = H.volatilites[c];
    const mix = (1 - pi) * N.m + pi * K.m;
    const variance = (1 - pi) * (N.s ** 2 + (N.m - mix) ** 2) + pi * (K.s ** 2 + (K.m - mix) ** 2);
    verifier(Math.abs(mix - m) < 1e-9 && Math.abs(variance - s * s) < 1e-9, `régimes ${c} : mélange (m, s²) = (${m}, ${s * s}) (obtenu ${mix}, ${variance})`);
  }
  egal(etalonnerRegimes({ x: 5 }, { x: 10 }).x, { normal: { m: 5, s: 10 }, crise: { m: 5, s: 10 } }, "régimes : classe sans régime de crise inchangée");
  const trop = etalonnerRegimes({ bourse: 8 }, { bourse: 2 }).bourse;
  egal(trop, { normal: { m: 8, s: 2 }, crise: { m: 8, s: 2 } }, "régimes : variance normale négative → (m, s) conservés");
  // Empirique : une longue chaîne d'années tirées avec le générateur seedé
  {
    const corr = preparerCorrelations(H), g = generateur(424242), N = 200000;
    let reg = "normal", somB = 0, somB2 = 0, nc = 0, sx = 0, sy = 0, sxx = 0, syy = 0, sxy = 0;
    for (let i = 0; i < N; i++) {
      const t = rendementsCorreles(corr, g, reg); reg = t.regime;
      somB += t.r.bourse; somB2 += t.r.bourse ** 2;
      if (reg === "crise") { const x = Math.log(1 + t.r.bourse), y = Math.log(1 + t.r.bitcoin); nc++; sx += x; sy += y; sxx += x * x; syy += y * y; sxy += x * y; }
    }
    const mu = somB / N, sd = Math.sqrt(somB2 / N - mu * mu);
    verifier(Math.abs(mu / 0.08 - 1) < 0.05, `corrélations : moyenne empirique de la bourse ${mu.toFixed(4)} ≈ 8 %`);
    verifier(Math.abs(sd / 0.16 - 1) < 0.05, `corrélations : écart-type empirique de la bourse ${sd.toFixed(4)} ≈ 16 %`);
    const rho = (sxy / nc - (sx / nc) * (sy / nc)) / Math.sqrt((sxx / nc - (sx / nc) ** 2) * (syy / nc - (sy / nc) ** 2));
    verifier(Math.abs(rho - 0.85) < 0.05, `corrélations : bourse–bitcoin en régime de crise ${rho.toFixed(3)} ≈ 0,85 (sur les log-rendements gaussiens)`);
    verifier(Math.abs(nc / N - pi) < 0.01, `corrélations : part des années de crise ${(nc / N).toFixed(3)} ≈ ${pi.toFixed(3)}`);
  }
  // 6. Mode « independantes » : même éventail qu'avant l'introduction des corrélations (valeurs capturées avant la modification)
  {
    const ind = projeter({ ...SANS_FRAIS, hypotheses: { ...SANS_FRAIS.hypotheses, correlations: "independantes" } }, p, {});
    const ev = (age) => ind.eventail.find((e) => e.age === age);
    egal([ev(45).p10, ev(45).p50, ev(45).p90, ev(65).p10, ev(65).p50, ev(65).p90, ind.retraite.probaDure],
      [107902.5477680226, 144820.61373759055, 200099.62588990794, 467647.06761091715, 718152.6170692518, 1113648.2582913742, 0.198], "corrélations « independantes » : éventail identique à l'ancien calcul"); // probabilité 0,262 → 0,288 : un PEA rempli reste un PEA, moins d'impôt sur les retraits ; puis 0,198 : impôt des ventes de rééquilibrage déduit
    egal(H.correlations, "dynamiques", "corrélations : réglage « dynamiques » par défaut");
    const dyn = projeter(PLAN, p, {});
    verifier(dyn.eventail.find((e) => e.age === 65).p50 > 0 && JSON.stringify(dyn.eventail) !== JSON.stringify(ind.eventail), "corrélations dynamiques : tirages différents de l'indépendant, éventail valide");
    egal(projeterCentral(SANS_FRAIS, p).central, ind.central, "corrélations : le scénario central ne dépend pas du réglage");
  }
  // 7. Inflation persistante
  {
    const sc = scenarioInflation(PLAN, pr, { taux: 5 });
    egal([sc.taux, sc.duree, sc.hypotheses === SCENARIO_INFLATION], [5, 10, true], "inflation persistante : paramètres par défaut");
    egal(Object.values(sc.indicesReels).map((s) => s.length), [11, 11, 11, 11, 11, 11], "inflation persistante : durée + 1 points par indice");
    verifier(Object.values(sc.indicesReels).every((s) => s[0] === 100), "inflation persistante : base 100");
    const fin = (c) => sc.indicesReels[c][10];
    verifier(fin("securite") < 100 && fin("prudent") < 100, `inflation persistante : livrets (${fin("securite").toFixed(1)}) et prudent (${fin("prudent").toFixed(1)}) perdent du pouvoir d'achat`);
    verifier(fin("or") > fin("securite"), "inflation persistante : l'or protège mieux que le livret");
    verifier(sc.patrimoine.scenarioReel < sc.patrimoine.centralReel && sc.patrimoine.ecart < 0 && sc.patrimoine.ecartPct < 0, `inflation persistante : patrimoine réel inférieur au central (${Math.round(sc.patrimoine.scenarioReel)} < ${Math.round(sc.patrimoine.centralReel)})`);
    egal(scenarioInflation(PLAN, pr, { taux: H.inflation, duree: 0 }).patrimoine.ecart, 0, "inflation persistante : durée nulle = central");
  }
}

// ---------------------------------------------------------------- devises.js : comptes à l'étranger et exposition au change
{
  const T = { EUR: 1, USD: 1.25, CAD: 1.5, CHF: 0.9, GBP: 0.8 };
  egal(convertir(100, "EUR", T), 100, "devises : EUR = identité");
  egal(convertir(125, "USD", T), 100, "devises : USD converti en euros (1 EUR = 1,25 USD)");
  egal([convertir(100, "JPY", T), convertir(100, "USD", {}), convertir(100, "USD", { USD: 0 }), convertir("abc", "USD", T)], [0, 0, 0, 0], "devises : devise inconnue, taux absent ou invalide, montant non numérique = 0");
  verifier(DEVISES_COMPTES.includes("EUR") && DEVISES.includes("JPY") && TAUX_REFERENCE.source === "BCE" && Object.isFrozen(TAUX_REFERENCE.taux), "devises : constantes exportées et figées");
  // Priorité des taux : saisi > du jour > référence
  const jour = { date: "2026-12-01", taux: { USD: 1.1, CAD: 1.6 } };
  const te = tauxEffectifs({ tauxChange: { USD: 1.3, CAD: "", CHF: -2 } }, jour);
  egal([te.taux.USD, te.origine.USD], [1.3, "manuel"], "taux : le taux saisi l'emporte");
  egal([te.taux.CAD, te.origine.CAD], [1.6, "jour"], "taux : à défaut, le taux du jour");
  egal([te.taux.CHF, te.origine.CHF, te.taux.GBP, te.origine.GBP], [TAUX_REFERENCE.taux.CHF, "reference", TAUX_REFERENCE.taux.GBP, "reference"], "taux : à défaut, la référence embarquée (taux saisi négatif ignoré)");
  egal([te.taux.EUR, te.date], [1, "2026-12-01"], "taux : EUR = 1, date des taux du jour");
  egal(tauxEffectifs({}, null).date, TAUX_REFERENCE.date, "taux : sans taux du jour, date de référence");
  // Validation d'une réponse de taux
  egal(analyserTaux({ date: "2026-11-17", taux: { USD: 1.09, EUR: 1, JPY: 160, CAD: 99, CHF: "0.92", GBP: 0.01 } }), { date: "2026-11-17", source: "BCE", taux: { USD: 1.09 } }, "analyserTaux : ne garde que les taux plausibles USD/CAD/CHF/GBP");
  egal([analyserTaux(null), analyserTaux({ date: "17/11/2026", taux: { USD: 1.1 } }), analyserTaux({ date: "2026-13-45", taux: { USD: 1.1 } }), analyserTaux({ date: "2026-11-17", taux: { USD: "x", CAD: NaN } }), analyserTaux({ date: "2026-11-17" })], [null, null, null, null, null], "analyserTaux : rejette date invalide, valeurs non numériques ou absentes");
  // Consolidation
  const comptes = [
    { id: "ce-1", type: "retraiteEtrangere", devise: "USD", solde: 12500, libelle: "401(k)" },
    { id: "ce-2", type: "epargneEtrangere", devise: "CHF", solde: 900 },
    { id: "ce-3", type: "epargneEtrangere", devise: "USD", solde: -5 },
    { id: "ce-4", type: "inconnu", devise: "USD", solde: 100 },
    { id: "ce-5", type: "epargneEtrangere", devise: "JPY", solde: 100 },
    { id: "ce-6", type: "epargneEtrangere", devise: "GBP", solde: NaN },
    null,
  ];
  const profilE = { age: 40, placements: { pea: 1000 }, comptesEtrangers: comptes };
  const co = consoliderEtrangers(profilE, T);
  egal(co.lignes.map((l) => l.id), ["ce-1", "ce-2"], "comptes étrangers : lignes invalides ignorées");
  egal([co.parDevise.USD, co.parDevise.CHF, co.totalEUR], [10000, 1000, 11000], "comptes étrangers : conversion et total");
  egal(consoliderEtrangers({}, T), { totalEUR: 0, parDevise: {}, lignes: [] }, "comptes étrangers : profil sans compte");
  const avant = JSON.stringify(profilE), ap = avecComptesEtrangers(profilE, T);
  egal(JSON.stringify(profilE), avant, "avecComptesEtrangers : l'entrée n'est pas modifiée");
  egal([ap.placements.comptesEtrangers, ap.placements.pea, "comptesEtrangers" in profilE.placements], [11000, 1000, false], "avecComptesEtrangers : total en euros ajouté aux placements");
  verifier(!("comptesEtrangers" in avecComptesEtrangers({ placements: { comptesEtrangers: 5 } }, T).placements), "avecComptesEtrangers : clé absente sans compte, valeur stockée écartée");
  // Invariance : sans compte étranger, mêmes résultats
  const sans = { age: 35, salaireNet: 3000, epargneMensuelle: 500, depensesMensuelles: 2000, placements: { livretA: 10000, pea: 20000 }, comptesEtrangers: [] };
  egal(JSON.stringify(projeter(PLAN, avecComptesEtrangers(sans, T), { legere: true })), JSON.stringify(projeter(PLAN, sans, { legere: true })), "devises : sans compte étranger, projeter est identique");
  // Capital et versements
  const p10k = { ...sans, comptesEtrangers: [{ id: "ce-a", type: "epargneEtrangere", devise: "USD", solde: 10000 }] };
  const dedans = avecComptesEtrangers(p10k, T);
  verifier(Math.abs(capitalDe(dedans) - capitalDe(sans) - 10000 / T.USD) < 1e-6, "devises : 10 000 USD ajoutent 10 000 / taux USD au capital");
  verifier(!accepteArgentNeuf(PLAN, dedans, "comptesEtrangers"), "comptes à l'étranger : n'acceptent pas d'argent neuf");
  const alloc = { securite: 5000, bourse: 60000 };
  const lignes = repartirEnEnveloppes(PLAN, alloc, dedans.placements, dedans);
  const surEtr = lignes.filter((l) => l.enveloppe === "comptesEtrangers").reduce((t, l) => t + l.montant, 0);
  verifier(Math.abs(surEtr - 10000 / T.USD) < 1e-6, `comptes à l'étranger : gardent leur solde, sans versement (${surEtr})`);
  const lignes0 = repartirEnEnveloppes(PLAN, { securite: 5000, bourse: 60000 }, sans.placements, sans);
  verifier(!lignes0.some((l) => l.enveloppe === "comptesEtrangers"), "comptes à l'étranger : aucun versement sans solde existant");
  // Exposition au change
  const x = expositionChange(PLAN, dedans, T);
  verifier(Math.abs(Object.values(x.pourcentages).reduce((a, b) => a + b, 0) - 100) < 1e-9, "exposition : pourcentages sommant à 100");
  verifier(Math.abs(x.totalEUR - capitalDe(dedans)) < 1e-6, "exposition : total = capital en euros");
  verifier(x.parDevise.USD > 10000 / T.USD, "exposition : USD = compte étranger + part des ETF");
  const livrets = expositionChange(PLAN, { placements: { livretA: 1000 } }, T);
  egal([livrets.pourcentages.EUR, livrets.parDevise.EUR], [100, 1000], "exposition : livrets = 100 % euro");
  const choisi = expositionChange(PLAN, { placements: { pea: 1000 }, devisesBourse: { "ETF S&P 500": { EUR: 100 }, "ETF STOXX Europe 600": { EUR: 100 } } }, T);
  egal(choisi.pourcentages.EUR, 100, "exposition : devisesBourse saisies prises en compte");
}

// ---------------------------------------------------------------- départ de France, partage et assistant (comptes étrangers)
{
  const profil = { placements: { lep: 5000, livretA: 10000, per: 8000, pea: 3000, cto: 0, scpi: 0, comptesEtrangers: 20000 } };
  const lignes = consequencesDepart(PLAN, profil, "CH");
  const par = Object.fromEntries(lignes.map((l) => [l.id, l.action]));
  egal([par.lep, par.livretA, par.per, par.pea], ["cloturer", "conserver", "gelerVersements", "conserver"], "départ : LEP clôturé, Livret A conservé, PER gelé, PEA conservé");
  verifier(!("cto" in par) && !("scpi" in par) && !("comptesEtrangers" in par), "départ : enveloppes à 0 et comptes étrangers absents");
  verifier(lignes.every((l) => l.solde > 0 && l.explication.length > 0), "départ : chaque ligne a un solde et une explication");
  const etnc = { ...PLAN, residence: { ...PLAN.residence, pays: { ...PLAN.residence.pays, XX: { libelle: "Pays test", etnc: true } } } };
  egal(consequencesDepart(etnc, profil, "XX").find((l) => l.id === "pea").action, "cloturer", "départ : PEA clôturé vers un État non coopératif");

  const compte = { id: "ce-1", type: "retraiteEtrangere", devise: "USD", solde: 90000, libelle: "Fidelity de Jean Dupont" };
  const code = encoderProfilPartage({ comptesEtrangers: [compte], tauxChange: {}, age: 40 }, {});
  const decode = decoderProfilPartage(code);
  verifier(Array.isArray(decode?.comptesEtrangers) && decode.comptesEtrangers[0].devise === "USD", "partage : comptes étrangers conservés");
  verifier(!JSON.stringify(decode).includes("libelle") && !JSON.stringify(decode).includes("Dupont"), "partage : libellé des comptes étrangers retiré");
  verifier(compte.libelle === "Fidelity de Jean Dupont", "partage : le profil d'origine n'est pas modifié");

  const P = { age: 40, salaireNetMensuel: 3000, epargneMensuelle: 500, depensesMensuelles: 1800, creditsMensuels: 0, pays: "FR",
    placements: { pea: 20000, comptesEtrangers: 90000 }, comptesEtrangers: [compte, { id: "ce-2", type: "epargneEtrangere", devise: "CHF", solde: 5000, libelle: "UBS Zurich" }] };
  const resume = resumerProfilPourLLM({ plan: PLAN, res: { profil: P, capital: 110000 } });
  verifier(!/Dupont|Fidelity|UBS|Zurich/.test(resume), "assistant : aucun libellé de compte étranger");
  verifier(!/\d\s?(€|euros?)/i.test(resume) && !/90\s?000|\b5\s?000\b/.test(resume), "assistant : aucun montant en euros");
  verifier(/Exposition au change[^\n]*USD \d/.test(resume) && /1 de retraite, 1 d'épargne/.test(resume), "assistant : exposition en pourcentages et nombre de comptes par famille");
}

// ---- discretion.js : masquage des montants (pur)
{
  const fr = (devise, n) => new Intl.NumberFormat("fr-FR", { style: "currency", currency: devise }).format(n);
  const cas = [
    ["22 950 €", "•••• €"], ["−1 234,56 €", "•••• €"], ["-1 234,56 €", "•••• €"], ["+500 €", "•••• €"], ["12 k€", "•• k€"], ["1 234 euros", "•••• euros"], ["1 234 Euro", "•••• euro"],
    ["1 234,00 $US", "•••• $US"], ["5 000 CHF", "•••• CHF"], ["3 000 £GB", "•••• £GB"], ["$1,234", "$••••"], ["£1,234", "£••••"], ["1 234 USD", "•••• USD"], ["2 500 CAD", "•••• CAD"],
    ["1\u00a0234,50\u00a0€", "•••• €"], ["1\u202f234,50\u202f€", "•••• €"], ["Livret A (22 950 €) et 100 000 € par enfant", "Livret A (•••• €) et •••• € par enfant"],
    ["en 2026 22 950 €", "en 2026 •••• €"],
    ["1,5 M€", "•••• M€"], ["1,5 M €", "•••• M€"], ["2 Md€", "•••• Md€"], ["12,5 Mds €", "•••• Mds€"], ["100 k €", "•• k€"], ["1,5 M$", "•••• M$"],
    ["5 millions d'euros", "•••• millions d'euros"], ["595 milliards d’euros", "•••• milliards d’euros"], ["2 millions de dollars", "•••• millions de dollars"],
    ["12-20 €", "12-•••• €"]
  ];
  for (const [entree, attendu] of cas) verifier(masquerTexte(entree) === attendu, `discrétion : « ${entree} » -> « ${attendu} » (obtenu « ${masquerTexte(entree)} »)`);
  const intl = [];
  for (const dev of ["EUR", "USD", "CAD", "CHF", "GBP"]) for (const n of [1234, -1234567.5, 0.5]) intl.push(fr(dev, n));
  for (const s of intl) verifier(masquerTexte(s) !== s && !/\d/.test(masquerTexte(s)), `discrétion : sortie Intl fr-FR masquée « ${s} »`);
  for (const [v, att] of [[114574, 115000], [32557, 32600], [147130, 147000], [847, 850], [2345678, 2350000], [-32557, -32600]]) verifier(arrondiLisible(v) === att, `arrondiLisible(${v}) = ${att} (obtenu ${arrondiLisible(v)})`);
  verifier(Number.isNaN(arrondiLisible(NaN)), "arrondiLisible(NaN) = NaN");
  verifier(eurArrondi(114574) === eur(115000), "eurArrondi(114574) = eur(115000)");
  verifier(eurEnviron(0) === eur(0), "eurEnviron(0) sans « ≈ »");
  verifier(eurEnviron(114574) === "≈ " + eur(115000), "eurEnviron(114574) = « ≈ » + eur(115000)");

  // Probabilités d'une simulation : jamais « 100 chances sur 100 », plafond d'affichage « plus de 95 »
  egal(formulerChances(1), "plus de 95 chances sur 100 (simulation, pas une garantie)", "chances : 100 % affiché « plus de 95 »");
  egal(formulerChances(0.99), "plus de 95 chances sur 100 (simulation, pas une garantie)", "chances : 99 % affiché « plus de 95 »");
  egal(formulerChances(0.953), "plus de 95 chances sur 100 (simulation, pas une garantie)", "chances : 95,3 % affiché « plus de 95 »");
  egal(formulerChances(0.95), "95 chances sur 100", "chances : 95 % exactement");
  egal(formulerChances(0.42), "42 chances sur 100", "chances : 42 %");
  egal(formulerChances(0.01), "1 chance sur 100", "chances : singulier");
  egal(formulerChances(0.002), "moins d'une chance sur 100", "chances : presque nul");
  egal(formulerChances(0), "0 chance sur 100", "chances : nul");
  egal(pourcentChances(0.999), "plus de 95 %", "jauge : 99,9 % affiché « plus de 95 % »");
  egal(pourcentChances(0.87), "87 %", "jauge : 87 %");

  // Avertissement global : un seul texte, dans le pied de page, le bilan imprimé et la fiche « À propos » liée depuis l'en-tête
  {
    const html = readFileSync(new URL("./index.html", import.meta.url), "utf8");
    const pied = /<footer[^>]*id="avertissement-global"[^>]*>([\s\S]*?)<\/footer>/.exec(html)?.[1] ?? "";
    verifier(pied.replace(/<[^>]+>/g, "").replace(/\s+/g, " ").includes(AVERTISSEMENT), "avertissement : le pied de page reprend exactement AVERTISSEMENT");
    verifier(!/data-min=/.test(/<footer[^>]*id="avertissement-global"[^>]*>/.exec(html)?.[0] ?? "data-min="), "avertissement : visible à tous les niveaux");
    verifier(/<header class="top">[\s\S]*href="#fiche-a-propos"[\s\S]*<\/header>/.test(html), "avertissement : lien « À propos » dans l'en-tête");
    verifier(/AVERTISSEMENT/.test(readFileSync(new URL("./recap.js", import.meta.url), "utf8")), "avertissement : repris dans le bilan imprimé (recap.js)");
    const apropos = FICHES.find((f) => f.id === "a-propos");
    verifier(apropos && apropos.titre && apropos.accroche && apropos.essentiel?.length && apropos.sections?.length, "avertissement : fiche « À propos » complète");
    verifier(apropos && JSON.stringify(apropos).includes("pas un conseil en investissement personnalisé"), "avertissement : la fiche « À propos » le redit");
    verifier(/pas un conseil en investissement personnalisé/.test(AVERTISSEMENT) && /perte en capital/.test(AVERTISSEMENT), "avertissement : contenu attendu");
  }
  verifier(eurEnviron(4) === eur(0), "eurEnviron(4) arrondi à 0, sans « ≈ »");
  verifier(contientMontant(`≈ ${eurArrondi(114574)}`) && contientMontant("≈ 115 000 €"), "discrétion : « ≈ 115 000 € » détecté");
  const neutres = ["TMI 30 %", "en 2026", "à 64 ans", "4 600", "12,5 %", "tranche 2", "Étape 3 sur 5"];
  for (const s of neutres) verifier(masquerTexte(s) === s && !contientMontant(s), `discrétion : « ${s} » inchangé`);
  for (const s of [...cas.map((c) => c[0]), ...intl, ...neutres]) {
    verifier(masquerTexte(masquerTexte(s)) === masquerTexte(s), `discrétion : idempotence « ${s} »`);
    verifier(contientMontant(masquerTexte(s)) === false, `discrétion : pas de montant après masquage « ${s} » (aucune boucle de l'observer)`);
  }
  verifier(contientMontant("5 000 €") && contientMontant("5 000 €") && contientMontant("5 000 €") && !contientMontant("12 %") && contientMontant("5 000 €"), "discrétion : contientMontant stable sur appels répétés");
  verifier(RE_MONTANT.global, "discrétion : RE_MONTANT est globale");
  // Pas de coût quadratique sur une longue suite de chiffres sans unité (58 s avant correctif)
  const t0 = performance.now(); masquerTexte("1".repeat(200000) + "!"); masquerTexte("1 ".repeat(100000) + "%");
  const duree = performance.now() - t0;
  verifier(duree < 500, `discrétion : 200 000 chiffres traités en ${Math.round(duree)} ms (< 500 ms)`);
}

// ---------------------------------------------------------------- utilitaires.js : ponctuation jamais seule en début de ligne
egal(coller("Dans « Mon plan » : 30 % ou 5 € ? Oui !"), "Dans «\u00a0Mon plan\u00a0»\u00a0: 30\u00a0% ou 5\u00a0€\u00a0? Oui\u00a0!", "coller : guillemets, deux-points, pourcentage, euro, ponctuation double");
egal([coller(" : suite"), coller("cadre « ")], ["\u00a0: suite", "cadre «\u00a0"], "coller : signe au bord d'un texte coupé par une balise");
egal(coller("jusqu'à 15 000 € par an, 1 250 000 € ; en 2026 12 mois, art. 990 I"), "jusqu'à 15\u00a0000\u00a0€ par an, 1\u00a0250\u00a0000\u00a0€\u00a0; en 2026 12 mois, art. 990 I", "coller : milliers jamais coupés en fin de ligne");
egal(coller("fin\n   » et  : deux"), "fin\n   » et  : deux", "coller : les suites d'espaces du code restent réductibles à l'affichage");
egal(coller("et ≈ 217 000 € ; sous 88 200 $."), "et ≈\u00a0217\u00a0000\u00a0€\u00a0; sous 88\u00a0200\u00a0$.", "coller : « ≈ » et le dollar restent avec leur montant");
egal(coller("122 k€ – 445 k€ ou 1,2 M€"), "122\u00a0k€ – 445\u00a0k€ ou 1,2\u00a0M€", "coller : k€ et M€ restent avec leur montant");
{
  const mvt = (sens, enveloppe, x = {}) => libelleMouvement({ sens, enveloppe, ...x }, PLAN);
  egal([mvt("retrait", "livretA"), mvt("versement", "assuranceVieUC"), mvt("versement", "plateformeCrypto"), mvt("retrait", "scpi"), mvt("retrait", "pea", { annuel: true })],
    ["Retirer du Livret A", "Verser sur l'assurance-vie (unités de compte)", "Verser sur la plateforme crypto agréée", "Retirer des SCPI", "Vendre une fois cette année sur le PEA"], "mouvements : phrases avec article");
  egal([mvt("arbitrage", "assuranceVie", { vers: "assuranceVieUC" }), mvt("arbitrage", "cto", { vers: "pea", transfert: true })], ["Arbitrer de l'assurance-vie (fonds euros) vers l'assurance-vie (unités de compte)", "Transférer du compte-titres (CTO) vers le PEA"], "arbitrages : phrases avec article");
  egal(mvt("versement", null), "Verser sur ⚠︎ aucun compte", "mouvement sans compte : signalé");
  for (const id of Object.keys(PLAN.enveloppes)) verifier(/^Retirer (du |de la |de l'|des )\S/.test(mvt("retrait", id)), `article connu pour ${id} (${mvt("retrait", id)})`);
}
egal(coller(coller("à 30 % :")), coller("à 30 % :"), "coller : le refaire ne change rien");

// ---------------------------------------------------------------- utilitaires.js : échappement HTML et liens du lexique
egal(echapper("<a href='x'>&\\\""), "&lt;a href=&#39;x&#39;&gt;&amp;\\&quot;", "echapper : & < > \" et apostrophe");
for (const [libelle, texte] of [["forme brute", "Les frais d'entrée sont variables."], ["forme échappée", echapper("Les frais d'entrée sont variables.")]]) {
  verifier(/<a class="terme"[^>]*>frais d(?:'|&#39;)entrée<\/a>/.test(lierTermes(texte)), `lierTermes lie « frais d'entrée » (${libelle})`);
}

// ---------------------------------------------------------------- personnes déjà à la retraite, ou au-delà de l'âge légal
{
  const retraite = (age, extra = {}) => ({ ...structuredClone(PROFIL_VIDE), age, statutPro: "retraite", salaireNetMensuel: 2200, epargneMensuelle: 200, depensesMensuelles: 2000,
    placements: { livretA: 20000, assuranceVie: 100000, pea: 80000 }, pea: { ouvert: true, dateOuverture: "2010-01", versements: 50000 }, assuranceVie: { ouverte: true, dateOuverture: "2008-01" }, ...extra });
  const avecPension = (p) => ({ ...p, retraite: { ...(p.retraite ?? {}), ...pensionAutomatique(PLAN, p) } });
  const auto = pensionAutomatique(PLAN, retraite(72));
  egal([auto.pension, auto.agePension], [2200, 72], "retraité : le revenu saisi est la pension, versée dès maintenant");
  egal(pensionAutomatique(PLAN, retraite(72, { foyer: { actif: true, statut: "marie" }, conjoint: { ...PROFIL_VIDE.conjoint, age: 70, salaireNetMensuel: 1300 } })).pension, 3500, "couple retraité : les deux pensions comptent");
  egal(pensionAutomatique(PLAN, retraite(72, { foyer: { actif: true, statut: "marie" }, conjoint: { ...PROFIL_VIDE.conjoint, age: 58, salaireNetMensuel: 1300 } })).pension, 2200, "conjoint encore en activité : son salaire n'est pas une pension");
  egal(pensionAutomatique(PLAN, retraite(72, { salaireNetMensuel: 0 })).pension, 0, "retraité sans revenu saisi : 0 €");
  for (const age of [60, 64, 65, 72, 85, 94, 100]) {
    const r = projeterCentral(PLAN, avecPension(retraite(age)));
    verifier(r.retraite?.iR === 0 && r.retraite.age === age && r.retraite.commencee === true, `retraité de ${age} ans : la retraite commence aujourd'hui`);
    verifier(r.retraite?.ageFin >= Math.max(94, age + 5), `retraité de ${age} ans : au moins 5 ans de projection`);
    egal(r.retraite?.revenu, 2000, `retraité de ${age} ans : le revenu visé est celui de ses dépenses`);
    verifier(r.central.at(-1).financier > r.central[0].financier, `retraité de ${age} ans : pension supérieure aux dépenses, le capital n'est pas vidé`);
  }
  const p72 = avecPension(retraite(72));
  verifier(projeterCentral(PLAN, p72).central[0].epargne === 200, "retraité : il continue d'épargner ce que sa pension laisse");
  egal(projeterCentral(PLAN, avecPension(retraite(72, { depensesMensuelles: 2600 }))).central[0].epargne, 0, "retraité qui puise dans son capital : aucune épargne en plus");
  verifier(projeterCentral(PLAN, avecPension(retraite(72, { depensesMensuelles: 2600 }))).central[0].retraitNet === 400, "retraité : seul le manque est pris sur les placements");
  // Actif au-delà de l'âge légal : la retraite commence maintenant, avec une pension estimée
  const actif67 = retraite(67, { statutPro: "stable" }), a67 = pensionAutomatique(PLAN, actif67);
  verifier(a67.pension > 0 && a67.pension < 2200 && a67.agePension === 67, "actif de 67 ans : pension estimée pour un départ maintenant");
  verifier(projeterCentral(PLAN, avecPension(actif67)).retraite?.iR === 0, "actif de 67 ans : la projection de retraite existe");
  // Inchangé avant l'âge légal
  const actif40 = retraite(40, { statutPro: "stable" });
  egal(projeterCentral(PLAN, avecPension(actif40)).retraite.revenu, PLAN.retraite.revenuMensuelDefaut, "actif : revenu visé par défaut inchangé");
  egal([projeterCentral(PLAN, avecPension(actif40)).retraite.commencee, projeterCentral(PLAN, avecPension(actif40)).retraite.age], [false, 64], "actif de 40 ans : départ à 64 ans, inchangé");
  const s72 = sensibilite(PLAN, p72);
  verifier(!s72.leviers.some((l) => l.cle === "age"), "retraité : l'âge de départ n'est plus un levier");
  verifier(s72.age === 94 && Math.abs(s72.leviers.find((l) => l.cle === "rendement").haut.ecart) > 1000, "retraité : l'effet des leviers se mesure en fin de projection, pas aujourd'hui");
  egal(sensibilite(PLAN, avecPension(retraite(40, { statutPro: "stable" }))).age, 64, "actif : les leviers se mesurent à l'âge de départ");
  const depasse = (p) => incoherencesProfil(p).some((i) => i.chemin === "depensesMensuelles");
  verifier(!depasse(retraite(72, { depensesMensuelles: 2600 })), "retraité : dépenser plus que sa pension n'est pas une incohérence");
  verifier(depasse(retraite(40, { statutPro: "stable", depensesMensuelles: 2600 })), "actif : la même situation reste signalée");
  egal(profilDepuisDecouverte(PLAN, { age: 72, salaireNetMensuel: 2000, epargneMensuelle: 100, capital: 50000, objectif: "epargne" }, PROFIL_VIDE).statutPro, "retraite", "découverte à 72 ans : profil retraité");
  egal(profilDepuisDecouverte(PLAN, { age: 60, salaireNetMensuel: 2000, epargneMensuelle: 100, capital: 50000, objectif: "epargne" }, PROFIL_VIDE).statutPro, "stable", "découverte à 60 ans : inchangé");
}

// ---------------------------------------------------------------- ui/commun.js : validerProfil (schéma du profil, fonction pure)
{
  const copie = (x) => JSON.parse(JSON.stringify(x));
  const vide = () => copie(PROFIL_VIDE);
  const corr = (r, chemin) => r.corrections.find((c) => c.chemin === chemin);

  // Cas relevés par l'audit du 18/11/2026
  const r1 = validerProfil({ ...vide(), retraite: 42 });
  egal(r1.profil.retraite, {}, "validerProfil : retraite: 42 → objet vide");
  egal([corr(r1, "retraite")?.avant, corr(r1, "retraite")?.raison], [42, "structure"], "validerProfil : retraite: 42 signalé");
  const r2 = validerProfil({ ...vide(), salaireNetMensuel: -5000 });
  egal([r2.profil.salaireNetMensuel, corr(r2, "salaireNetMensuel")?.raison], [0, "borne"], "validerProfil : salaire négatif ramené à 0");
  const r3 = validerProfil({ ...vide(), epargneMensuelle: 1e12 });
  egal([r3.profil.epargneMensuelle, corr(r3, "epargneMensuelle")?.raison], [BORNES_PROFIL.mensuelMax, "borne"], "validerProfil : épargne de 1e12 plafonnée");
  const r4 = validerProfil({ ...vide(), placements: { pea: -1e9, livretA: 1000 } });
  egal(r4.profil.placements, { pea: 0, livretA: 1000 }, "validerProfil : placements.pea négatif ramené à 0");
  egal(corr(r4, "placements.pea")?.avant, -1e9, "validerProfil : placements.pea signalé avec sa valeur d'origine");
  const r5 = validerProfil({ ...vide(), enfants: -3 });
  egal(r5.profil.enfants, 0, "validerProfil : enfants -3 → 0");
  const r6 = validerProfil({ ...vide(), credits: "pas un tableau" });
  egal([r6.profil.credits, corr(r6, "credits")?.raison], [[], "structure"], "validerProfil : credits non tableau → []");
  const r7 = validerProfil({ ...vide(), placements: { livretA: "NaN", ldds: "1200", pea: "abc", cto: Infinity } });
  egal(r7.profil.placements, { livretA: 0, ldds: 1200, pea: 0, cto: 0 }, "validerProfil : chaînes et infinis dans placements");
  egal(r7.corrections.map((c) => c.raison), ["type", "type", "type", "type"], "validerProfil : 4 corrections de type dans placements");

  // Clés dangereuses : ignorées à toutes les profondeurs, sans toucher aux prototypes
  const piege = JSON.parse('{"__proto__":{"pollue":true},"constructor":{"x":1},"age":40,"placements":{"__proto__":{"pea":5},"pea":10},"retraite":{"prototype":1,"priorite":"consommer"},"inconnu":{"constructor":2,"ok":1}}');
  const r8 = validerProfil(piege);
  verifier(Object.getPrototypeOf(r8.profil) === Object.prototype && !("pollue" in r8.profil), "validerProfil : __proto__ ignoré à la racine");
  verifier(!Object.hasOwn(r8.profil, "constructor") && !Object.hasOwn(r8.profil.retraite, "prototype"), "validerProfil : constructor et prototype ignorés");
  egal(r8.profil.placements, { pea: 10 }, "validerProfil : __proto__ ignoré dans placements");
  egal(r8.profil.inconnu, { ok: 1 }, "validerProfil : clé inconnue conservée, nettoyée");
  egal(r8.corrections.filter((c) => c.raison === "cle-interdite").length, 5, "validerProfil : 5 clés interdites signalées");
  verifier(({}).pollue === undefined && Object.prototype.pollue === undefined, "validerProfil : Object.prototype intact");

  // fusion (ui/commun.js) ne recopie plus les clés dangereuses
  const f = fusion(PROFIL_VIDE, JSON.parse('{"__proto__":{"pollue":true},"constructor":{"x":1},"age":41}'));
  verifier(Object.getPrototypeOf(f) === Object.prototype && f.pollue === undefined, "fusion : __proto__ ignoré");
  verifier(!Object.hasOwn(f, "constructor") && f.age === 41, "fusion : constructor ignoré, autres clés fusionnées");

  // Autres règles : choix, booléens, textes, champs vides, listes, racine
  const r9 = validerProfil({ ...vide(), tmi: "99", foyer: { actif: "true", statut: "marie" }, pays: 33, futur: { ...vide().futur, age: "" } });
  egal([r9.profil.tmi, corr(r9, "tmi")?.raison], [undefined, "choix"], "validerProfil : tmi hors liste retiré (estimé par l'app)");
  egal(r9.profil.foyer.actif, true, "validerProfil : booléen « true » converti");
  egal(r9.profil.pays, "33", "validerProfil : nombre dans un champ texte converti");
  egal(r9.profil.futur.age, null, "validerProfil : champ vide facultatif → null");
  egal(validerProfil({ ...vide(), tmi: 30 }).corrections, [], "validerProfil : tmi numérique accepté tel quel");
  egal(validerProfil({ ...vide(), projetRP: { ...vide().projetRP, ptz: { ...vide().projetRP.ptz, tranche: "3" } } }).corrections, [], "validerProfil : tranche PTZ en chaîne acceptée");
  const r10 = validerProfil({ ...vide(), credits: [{ id: "a", type: "conso", capitalRestant: -10, taux: "x", mensualite: null }, 7, null] });
  egal(r10.profil.credits, [{ id: "a", type: "conso", capitalRestant: 0, taux: null, mensualite: null }], "validerProfil : crédits nettoyés, éléments non objets retirés");
  const r11 = validerProfil({ ...vide(), succession: { ...vide().succession, donationAnterieure: "x" } });
  egal(r11.profil.succession.donationAnterieure, PROFIL_VIDE.succession.donationAnterieure, "validerProfil : sous-objet invalide → valeur de PROFIL_VIDE");
  for (const racine of [42, "texte", [1, 2], true]) {
    const r = validerProfil(racine);
    egal([r.profil, r.corrections.length, r.corrections[0]?.raison], [PROFIL_VIDE, 1, "structure"], `validerProfil : racine ${JSON.stringify(racine)} → PROFIL_VIDE`);
  }
  egal([validerProfil(null).profil, validerProfil(null).corrections], [PROFIL_VIDE, []], "validerProfil : null → PROFIL_VIDE sans correction");
  const brut = { ...vide(), salaireNetMensuel: -1, retraite: 42 }, avant = JSON.stringify(brut);
  validerProfil(brut);
  egal(JSON.stringify(brut), avant, "validerProfil : l'entrée n'est jamais modifiée");

  // Invariance : les profils de référence passent sans aucune correction
  for (const [nom, P] of [["PROFIL_EXEMPLE", PROFIL_EXEMPLE], ["PROFIL_VIDE", PROFIL_VIDE]]) {
    const r = validerProfil(copie(P));
    egal(r.corrections, [], `validerProfil : aucune correction sur ${nom}`);
    egal(r.profil, P, `validerProfil : ${nom} inchangé`);
  }

  // Version du schéma et migration (vide pour l'instant)
  egal(VERSION_SCHEMA_PROFIL, 2, "schéma du profil : version 2 (clé profil-v2, export format 2)");
  egal(migrerProfil(copie(PROFIL_EXEMPLE)), PROFIL_EXEMPLE, "migrerProfil : identité en version 2");
  egal(validerProfil(copie(PROFIL_EXEMPLE), { version: 1 }).corrections, [], "validerProfil : version antérieure acceptée");

  // Test aléatoire : 200 profils aux types faux, jamais d'exception, toujours des nombres finis, résultat stable
  let graine = 20261118;
  const alea = () => { graine = (graine + 0x6d2b79f5) | 0; let t = Math.imul(graine ^ (graine >>> 15), 1 | graine); t ^= t + Math.imul(t ^ (t >>> 7), 61 | t); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
  const PIEGES = [null, undefined, NaN, Infinity, -Infinity, -1e9, 1e15, -3, 0.5, 42, "NaN", "abc", "", "1200", "-5", true, false, [], [1, "x"], {}, { a: 1 }, "true"];
  const piegeAlea = () => copieProfonde(PIEGES[Math.floor(alea() * PIEGES.length)]);
  function copieProfonde(x) { return x && typeof x === "object" ? (Array.isArray(x) ? x.map(copieProfonde) : Object.fromEntries(Object.entries(x).map(([k, v]) => [k, copieProfonde(v)]))) : x; }
  function abimer(noeud, v) {
    if (alea() < 0.15) return piegeAlea();
    if (noeud.t === "objet" && v && typeof v === "object" && !Array.isArray(v)) {
      const r = {};
      for (const k of Object.keys(noeud.champs)) if (alea() < 0.5) r[k] = abimer(noeud.champs[k], v[k]);
      for (const k of Object.keys(v)) if (!(k in r) && !(k in noeud.champs)) r[k] = v[k];
      if (alea() < 0.1) r.constructor = piegeAlea();
      return r;
    }
    if (noeud.t === "liste") return Array.from({ length: Math.floor(alea() * 3) }, () => abimer(noeud.element, alea() < 0.5 ? {} : piegeAlea()));
    if (noeud.t === "carte") return Object.fromEntries(Array.from({ length: Math.floor(alea() * 3) }, (_, i) => [`k${i}`, piegeAlea()]));
    return alea() < 0.5 ? piegeAlea() : v;
  }
  const defauts = [];
  function controler(noeud, v, chemin) {
    if (v === undefined) return;
    if (noeud.t === "objet") { if (!(v && typeof v === "object" && !Array.isArray(v))) defauts.push(`${chemin} n'est pas un objet`); else for (const [k, x] of Object.entries(v)) if (noeud.champs[k]) controler(noeud.champs[k], x, `${chemin}.${k}`); }
    else if (noeud.t === "liste") { if (!Array.isArray(v)) defauts.push(`${chemin} n'est pas un tableau`); else v.forEach((x, i) => controler(noeud.element, x, `${chemin}[${i}]`)); }
    else if (noeud.t === "carte") { if (!(v && typeof v === "object" && !Array.isArray(v))) defauts.push(`${chemin} n'est pas un objet`); else for (const [k, x] of Object.entries(v)) controler(noeud.valeur, x, `${chemin}.${k}`); }
    else if (noeud.t === "nombre") { if (!(v === null && noeud.nul) && !(typeof v === "number" && Number.isFinite(v) && v >= noeud.min && v <= noeud.max)) defauts.push(`${chemin} = ${String(v)}`); }
    else if (noeud.t === "booleen") { if (typeof v !== "boolean") defauts.push(`${chemin} n'est pas un booléen`); }
    else if (noeud.t === "texte") { if (v !== null && typeof v !== "string") defauts.push(`${chemin} n'est pas un texte`); }
    else if (noeud.t === "choix") { if (!(v === null && noeud.nul) && !noeud.valeurs.includes(String(v))) defauts.push(`${chemin} hors liste : ${String(v)}`); }
  }
  let exceptions = 0, instables = 0;
  for (let i = 0; i < 200; i++) {
    const p = abimer(SCHEMA_PROFIL, copie(i % 2 ? PROFIL_EXEMPLE : PROFIL_VIDE));
    try {
      const r = validerProfil(p);
      // Racine objet : un repli global (chemin "") ne peut venir que du filet de sécurité, donc d'une exception masquée
      if (p && typeof p === "object" && !Array.isArray(p) && r.corrections.some((c) => c.chemin === "")) exceptions++;
      controler(SCHEMA_PROFIL, r.profil, "profil");
      if (validerProfil(r.profil).corrections.length) instables++;
    } catch { exceptions++; }
  }
  egal(exceptions, 0, "validerProfil : aucune exception sur 200 profils aléatoires");
  egal(defauts.slice(0, 5), [], "validerProfil : nombres finis et types respectés sur 200 profils aléatoires");
  egal(instables, 0, "validerProfil : un profil validé ne produit plus aucune correction");

  // Concordance avec index.html : chaque champ data-p du formulaire est dans le schéma, avec les mêmes bornes et listes
  const html = readFileSync(new URL("./index.html", import.meta.url), "utf-8");
  const noeudA = (chemin) => chemin.split(".").reduce((n, k) => (!n ? n : n.t === "objet" ? n.champs[k] : n.t === "carte" ? n.valeur : undefined), SCHEMA_PROFIL);
  const EXCEPTIONS_BORNES = { "retraite.ageDepart:max": "l'âge légal dépend des hypothèses du plan" };
  const ecarts = [];
  for (const [, balise, attrs, contenu] of html.matchAll(/<(input|select)\b([^>]*\bdata-p="[^"]+"[^>]*)>(?:([\s\S]*?)<\/select>)?/g)) {
    const chemin = attrs.match(/data-p="([^"]+)"/)[1], n = noeudA(chemin);
    if (!n) { ecarts.push(`${chemin} absent du schéma`); continue; }
    const type = attrs.match(/\btype="([^"]+)"/)?.[1];
    if (balise === "input" && type === "number" && n.t === "nombre") {
      for (const b of ["min", "max"]) {
        const val = attrs.match(new RegExp(`\\b${b}="([^"]*)"`))?.[1];
        if (val != null && Number(val) !== n[b] && !EXCEPTIONS_BORNES[`${chemin}:${b}`]) ecarts.push(`${chemin} : ${b} ${val} dans index.html, ${n[b]} dans le schéma`);
      }
      if (/\bplaceholder=/.test(attrs) && !n.nul) ecarts.push(`${chemin} : champ facultatif (placeholder) mais non nul dans le schéma`);
    } else if (balise === "input" && type === "checkbox" && n.t !== "booleen") ecarts.push(`${chemin} : case à cocher mais ${n.t} dans le schéma`);
    else if (balise === "select" && n.t === "choix") {
      const options = [...(contenu ?? "").matchAll(/<option\b[^>]*\bvalue="([^"]*)"/g)].map((m) => m[1]).sort();
      if (JSON.stringify(options) !== JSON.stringify([...n.valeurs].sort())) ecarts.push(`${chemin} : options ${options} ≠ schéma ${n.valeurs}`);
    }
  }
  egal(ecarts, [], "schéma du profil : concordance avec les champs data-p de index.html");
}

// ---------------------------------------------------------------- ui/commun.js : decrireCorrections (bandeau du profil corrigé)
{
  const { corrections } = validerProfil({ age: 35, retraite: 42, salaireNetMensuel: -5000, enfants: -3, tmi: "99", credits: [{ taux: "abc" }], conjoint: "x" });
  const lignes = decrireCorrections(corrections);
  const ligne = (chemin) => lignes.find((l) => l.chemin === chemin)?.texte ?? "";
  egal(lignes.length, corrections.length, "decrireCorrections : une ligne par correction");
  verifier(/^retraite : 42 → objet \(format invalide\)$/.test(ligne("retraite")), `decrireCorrections : retraite: 42 lisible (${ligne("retraite")})`);
  verifier(/-5\s?000 € → 0 € \(hors des limites\)/.test(ligne("salaireNetMensuel")), `decrireCorrections : montant en euros, donc masqué en mode discrétion (${ligne("salaireNetMensuel")})`);
  verifier(!/€/.test(ligne("enfants")) && /-3 → 0/.test(ligne("enfants")), `decrireCorrections : un nombre d'enfants n'est pas un montant (${ligne("enfants")})`);
  verifier(/« 99 » → retirée \(option inconnue\)/.test(ligne("tmi")), `decrireCorrections : option inconnue (${ligne("tmi")})`);
  verifier(/^credits\[0\]\.taux : « abc » → vide/.test(ligne("credits[0].taux")) && !/€/.test(ligne("credits[0].taux")), `decrireCorrections : chemin dans une liste (${ligne("credits[0].taux")})`);
  egal(decrireCorrections([]), [], "decrireCorrections : aucune correction, aucune ligne");
  egal(decrireCorrections(null), [], "decrireCorrections : entrée invalide, aucune ligne");
  verifier(decrireCorrections([{ chemin: "placements.pea", avant: "x".repeat(200), apres: 0, raison: "type" }])[0].texte.length < 120, "decrireCorrections : texte long tronqué");
}

// ---------------------------------------------------------------- ui/commun.js : saisie d'un champ numérique (verifierChamp) et règles croisées
{
  const U = { unite: "€/mois" };
  // Constat de l'audit : -800 dans « Salaire net après impôt » était enregistré sans message
  const r1 = verifierChamp("salaireNetMensuel", "-800", U);
  egal([r1.ok, r1.differe], [false, false], "verifierChamp : salaire négatif refusé, message immédiat");
  verifier(/négatif/.test(r1.message) && /0 €/.test(r1.message), `verifierChamp : message du salaire négatif (${r1.message})`);
  egal([verifierChamp("salaireNetMensuel", "3250", U).ok, verifierChamp("salaireNetMensuel", "3250", U).valeur], [true, 3250], "verifierChamp : 3 250 accepté (hors du pas de 100, pas une erreur)");
  egal(verifierChamp("salaireNetMensuel", "3250,5", U).valeur, 3250.5, "verifierChamp : virgule décimale acceptée");
  const r2 = verifierChamp("salaireNetMensuel", "abc", U);
  verifier(!r2.ok && /nombre/.test(r2.message), `verifierChamp : texte illisible refusé (${r2.message})`);
  verifier(!verifierChamp("salaireNetMensuel", NaN, U).ok, "verifierChamp : saisie illisible du navigateur (badInput → NaN) refusée");
  egal([verifierNombre(NaN).differe, verifierNombre("-").differe, verifierNombre("1e").differe, verifierNombre("abc").differe], [true, true, true, false],
    "verifierNombre : « - » ou « 1e » en cours de frappe signalés en quittant le champ, « abc » tout de suite");
  const r3 = verifierChamp("epargneMensuelle", "5000000", U);
  verifier(!r3.ok && /zéro de trop/.test(r3.message) && !r3.differe, `verifierChamp : plafond raisonnable dépassé (${r3.message})`);
  const r4 = verifierChamp("age", "4", { unite: "ans" });
  egal([r4.ok, r4.differe], [false, true], "verifierChamp : âge 4 refusé, message différé (on tape peut-être 45)");
  verifier(/18 et 120 ans/.test(r4.message), `verifierChamp : message de l'âge (${r4.message})`);
  egal(verifierChamp("age", "-4", { unite: "ans" }).differe, false, "verifierChamp : âge négatif signalé tout de suite");
  egal(verifierChamp("age", "130", { unite: "ans" }).ok, false, "verifierChamp : âge 130 refusé (plus de correction silencieuse au maximum)");
  egal([verifierChamp("enfants", "2.5").ok, verifierChamp("enfants", "2").valeur], [false, 2], "verifierChamp : nombre d'enfants entier");
  const r5 = verifierChamp("credits[0].taux", "50", { unite: "%" });
  verifier(!r5.ok && /entre 0 et 30 %/.test(r5.message), `verifierChamp : chemin dans une liste (${r5.message})`);
  egal(verifierChamp("placements.pea", "-1", { unite: "€" }).ok, false, "verifierChamp : chemin dans une carte (placements)");
  egal([verifierChamp("salaireDans10Ans", "", U).valeur, verifierChamp("salaireNetMensuel", "", U).valeur], [null, 0], "verifierChamp : champ vidé → null si facultatif, sinon 0");
  egal(verifierChamp("salaireNetMensuel", "", { ...U, vide: null }).valeur, null, "verifierChamp : valeur du champ vide imposée par l'appelant");
  egal(verifierChamp("champInconnu", "-5").ok, true, "verifierChamp : chemin hors schéma accepté tel quel");
  egal(bornesDuChemin("conjoint.age"), { min: 18, max: 120, entier: false, nul: false }, "bornesDuChemin : âge du conjoint");
  egal(bornesDuChemin("credits[3].capitalRestant").max, BORNES_PROFIL.capitalMax, "bornesDuChemin : capital d'un crédit");
  egal(bornesDuChemin("pays"), null, "bornesDuChemin : champ texte → null");
  // Bornes libres (Réglages du plan, simulateurs des vues)
  egal(verifierNombre("-2", { min: -5, max: 30 }, { unite: "%" }).valeur, -2, "verifierNombre : valeur négative permise par les bornes");
  verifier(/entre -5 et 30 %/.test(verifierNombre("40", { min: -5, max: 30 }, { unite: "%" }).message), "verifierNombre : message avec les deux bornes");
  egal(verifierNombre("", { min: 0, max: 10 }).valeur, 0, "verifierNombre : vide → 0 par défaut");
  egal(verifierNombre("7", {}).ok, true, "verifierNombre : sans bornes, tout nombre fini");
  for (const p of ["1e400", "Infinity"]) egal(verifierNombre(p, {}).ok, false, `verifierNombre : « ${p} » refusé`);

  // Règles croisées
  const base = (x = {}) => ({ ...JSON.parse(JSON.stringify(PROFIL_VIDE)), ...x });
  const chemins = (p) => incoherencesProfil(p).map((i) => i.chemin).sort();
  egal(incoherencesProfil(PROFIL_EXEMPLE), [], "incoherencesProfil : profil d'exemple cohérent");
  egal(incoherencesProfil(PROFIL_VIDE), [], "incoherencesProfil : profil vide cohérent");
  egal(incoherencesProfil(null), [], "incoherencesProfil : entrée invalide, aucune incohérence (pas d'exception)");
  egal(chemins(base({ salaireNetMensuel: 2000, epargneMensuelle: 2500 })), ["epargneMensuelle"], "incoherencesProfil : épargne > salaire (seul)");
  egal(chemins(base({ salaireNetMensuel: 3200, epargneMensuelle: 5000, depensesMensuelles: 0, loyerMensuel: 900 })), ["epargneMensuelle"], "incoherencesProfil : pas de message en cascade sur les dépenses calculées à 0");
  verifier(/salaire/.test(incoherencesProfil(base({ salaireNetMensuel: 2000, epargneMensuelle: 2500 }))[0].message), "incoherencesProfil : message tutoyé qui cite le salaire");
  egal(chemins(base({ salaireNetMensuel: 2000, epargneMensuelle: 2500, foyer: { actif: true, statut: "marie" }, conjoint: { age: 30, salaireNetMensuel: 1500 } })), [], "incoherencesProfil : couple marié, épargne ≤ les deux salaires");
  egal(chemins(base({ salaireNetMensuel: 2000, epargneMensuelle: 4000, foyer: { actif: true, statut: "marie" }, conjoint: { age: 30, salaireNetMensuel: 1500 } })), ["epargneMensuelle"], "incoherencesProfil : couple marié, épargne > les deux salaires");
  egal(chemins(base({ salaireNetMensuel: 2000, epargneMensuelle: 2500, foyer: { actif: true, statut: "concubin" }, conjoint: { age: 30, salaireNetMensuel: 1500 } })), ["epargneMensuelle"], "incoherencesProfil : concubins, chacun ses revenus");
  egal(chemins(base({ foyer: { actif: true, statut: "concubin" }, conjoint: { age: 30, salaireNetMensuel: 1500, epargneMensuelle: 2000, depensesMensuelles: 1600 } })), ["conjoint.depensesMensuelles", "conjoint.epargneMensuelle"], "incoherencesProfil : budget du conjoint en concubinage");
  egal(chemins(base({ salaireNetMensuel: 2000, depensesMensuelles: 2500 })), ["depensesMensuelles"], "incoherencesProfil : dépenses > salaire");
  egal(chemins(base({ salaireNetMensuel: 3000, depensesMensuelles: 1000, creditsMensuels: 800, loyerMensuel: 400 })), ["depensesMensuelles"], "incoherencesProfil : loyer + crédits > dépenses");
  egal(chemins(base({ salaireNetMensuel: 3000, depensesMensuelles: 1000, loyerMensuel: 900, proprietaire: true, logement: { usage: "rp", creditRestant: 100000, mensualite: 300, finCredit: 2060 } })), [], "incoherencesProfil : propriétaire chez soi, le loyer saisi ne compte pas");
  egal(chemins(base({ salaireNetMensuel: 3000, depensesMensuelles: 1000, proprietaire: true, logement: { usage: "rp", creditRestant: 100000, mensualite: 1200 } })), ["depensesMensuelles"], "incoherencesProfil : mensualité du logement > dépenses");
  egal(chemins(base({ salaireNetMensuel: 3000, depensesMensuelles: 1000, loyerMensuel: 1500, foyer: { actif: true, statut: "concubin" }, conjoint: { age: 30, salaireNetMensuel: 0 } })), [], "incoherencesProfil : concubins, loyer non comparé (total ou part ?)");
  egal(chemins(base({ age: 50, retraite: { ageDepart: 45 } })), ["retraite.ageDepart"], "incoherencesProfil : âge d'arrêt déjà passé");
  egal(chemins(base({ age: 70, statutPro: "retraite", retraite: { ageDepart: 62 } })), [], "incoherencesProfil : déjà retraité, âge d'arrêt passé normal");
  egal(chemins(base({ age: 40, futur: { actif: true, age: 40 } })), ["futur.age"], "incoherencesProfil : situation future pas plus tard qu'aujourd'hui");
  egal(chemins(base({ age: 40, futur: { actif: false, age: 30 } })), [], "incoherencesProfil : situation future inactive ignorée");
  egal(chemins(base({ age: 40, projetLocatif: { actif: true, age: 35 } })), ["projetLocatif.age"], "incoherencesProfil : achat locatif dans le passé");
  for (const i of incoherencesProfil(base({ age: 50, salaireNetMensuel: 1000, epargneMensuelle: 2000, depensesMensuelles: 3000, retraite: { ageDepart: 45 } }))) {
    verifier(typeof i.message === "string" && /\b(tu|ton|ta|tes|indique|baisse|vérifie|corrige)\b/i.test(i.message), `incoherencesProfil : message tutoyé (${i.message})`);
  }
}

// ---------------------------------------------------------------- ui/commun.js : profils enregistrés illisibles, jamais écrasés
{
  class Stockage {
    constructor(o = {}, refuse = () => false) { this.m = new Map(Object.entries(o)); this.refuse = refuse; }
    get length() { return this.m.size; }
    key(i) { return [...this.m.keys()][i] ?? null; }
    getItem(k) { return this.m.has(k) ? this.m.get(k) : null; }
    setItem(k, v) { if (this.refuse(k)) throw new Error("QuotaExceededError"); this.m.set(k, String(v)); }
    removeItem(k) { this.m.delete(k); }
  }
  const date = new Date("2026-12-24T10:00:00Z"), opts = { date, id: "neuf" };
  const tronque = '{"a1":{"nom":"Maman","profil":{"age":6';
  const copie = "illisible:local-profils:2026-12-24T10:00:00.000Z";

  const s1 = new Stockage({ "local-profils": tronque });
  const r1 = mettreDeCoteIllisibles(s1, opts);
  egal([r1.copies, s1.getItem(copie), s1.getItem("local-profils")], [[copie], tronque, null], "illisible : le texte brut est copié à part, puis la clé libérée");
  egal(r1.recupere, null, "illisible : rien à récupérer sans brouillon de ce profil");

  const sain = { "local-profils": '{"a1":{"nom":"Maman"}}', "scenarios:profils:a1": "[]", theme: "pas du json" };
  const s2 = new Stockage(sain);
  egal([mettreDeCoteIllisibles(s2, opts), Object.fromEntries(s2.m)], [{ copies: [], recupere: null, echec: false }, sain], "illisible : un stockage sain n'est pas touché");

  for (const [nom, brut] of [["tableau", "[1]"], ["texte", '"x"'], ["null", "null"], ["vide", ""]]) {
    const s = new Stockage({ "local-situations": brut });
    egal(mettreDeCoteIllisibles(s, opts).copies.length, 1, `illisible : une liste de profils qui n'est pas un objet est mise de côté (${nom})`);
  }
  const s3 = new Stockage({ "scenarios:profils:a1": '[{"nom":"Loc' });
  egal(mettreDeCoteIllisibles(s3, opts).copies, ["illisible:scenarios:profils:a1:2026-12-24T10:00:00.000Z"], "illisible : scénarios gardés mis de côté aussi");

  // Copie impossible (stockage plein) : l'original reste en place
  const s4 = new Stockage({ "local-profils": tronque }, (k) => k.startsWith("illisible:"));
  egal([mettreDeCoteIllisibles(s4, opts).echec, s4.getItem("local-profils")], [true, tronque], "illisible : copie refusée, l'original n'est jamais effacé");

  // Le profil ouvert a encore son brouillon : il est récupéré sous un nouvel identifiant (la synchro ne l'écrase pas, et inversement)
  const brouillon = { "profil-courant": '{"col":"profils","id":"a1"}', "profil-v2": '{"age":61}', "profil-v2-de": '"profils:a1"' };
  const s5 = new Stockage({ "local-profils": tronque, "scenarios:profils:a1": '[{"nom":"S"}]', ...brouillon });
  const r5 = mettreDeCoteIllisibles(s5, opts);
  egal(r5.recupere, { col: "profils", id: "neuf" }, "illisible : le profil ouvert est récupéré depuis son brouillon");
  egal(JSON.parse(s5.getItem("local-profils")), { neuf: { nom: "Profil récupéré", profil: { age: 61 }, majLe: date.toISOString() } }, "illisible : fiche récupérée");
  egal([s5.getItem("profil-courant"), s5.getItem("profil-v2-de"), s5.getItem("scenarios:profils:neuf")], ['{"col":"profils","id":"neuf"}', '"profils:neuf"', '[{"nom":"S"}]'], "illisible : profil courant, brouillon et scénarios suivent");
  const s6 = new Stockage({ "local-profils": tronque, ...brouillon, "profil-v2-de": '"exemple:exemple"' });
  egal(mettreDeCoteIllisibles(s6, opts).recupere, null, "illisible : le brouillon d'un autre profil n'est pas attribué");
}

// ---------------------------------------------------------------- ui/commun.js : budget (salaire = épargne + dépenses), aucune saisie écrasée
{
  const S = "salaireNetMensuel", E = "epargneMensuelle", D = "depensesMensuelles";
  const b = (salaire, epargne, depenses, conjoint = 0) => ({ [S]: salaire, [E]: epargne, [D]: depenses, conjoint });
  egal(equilibrerBudget(b(3400, 900, 0, 2600), [S, E]), { auto: D, valeur: 5100, ecart: 0 }, "budget : deux montants saisis, les dépenses se calculent (couple)");
  // Constat de l'audit : 3 400 + 2 600, épargne 900, puis dépenses 4 300 ramenaient le salaire à 2 600
  egal(equilibrerBudget(b(3400, 900, 4300, 2600), [S, E, D]), { auto: null, valeur: null, ecart: 800 }, "budget : trois montants saisis, rien n'est modifié et l'écart est donné");
  egal(equilibrerBudget(b(3000, 1000, 2300), [S, E, D]).ecart, -300, "budget : épargne + dépenses au-delà des revenus, écart négatif");
  egal(equilibrerBudget(b(3200, 1000, 2000), [D]), { auto: E, valeur: 1200, ecart: 0 }, "budget : dépenses modifiées, l'épargne se calcule et le salaire ne bouge pas");
  egal(equilibrerBudget(b(3200, 900, 2000), [E, D]), { auto: null, valeur: null, ecart: 300 }, "budget : un salaire déjà connu n'est jamais recalculé");
  egal(equilibrerBudget(b(0, 900, 1500), [E, D]), { auto: S, valeur: 2400, ecart: 0 }, "budget : salaire jamais renseigné, il se calcule");
  egal(equilibrerBudget(b(2400, 1000, 1500), [E, D], S), { auto: S, valeur: 2500, ecart: 0 }, "budget : un salaire calculé continue de suivre");
  egal(equilibrerBudget(b(0, 900, 0), [E]), { auto: null, valeur: null, ecart: 0 }, "budget : un seul montant, rien à calculer");
  egal(equilibrerBudget(b(3000, 4000, 2000), [S, E]), { auto: D, valeur: 0, ecart: 0 }, "budget : épargne au-delà des revenus, déjà signalée par incoherencesProfil");
  egal(saisisInitiaux(b(3200, 1000, 2200)), [], "budget : profil équilibré, rien n'est figé au chargement");
  egal(saisisInitiaux(b(3200, 1000, 1800)), [S, E, D], "budget : un écart enregistré reste signalé après rechargement");
  egal(saisisInitiaux(b(3200, 1000, 0)), [S, E], "budget : un montant absent reste à calculer");
  egal(saisisInitiaux({ ...PROFIL_EXEMPLE, conjoint: 0 }), [], "budget : le profil d'exemple est équilibré");
}

// ---------------------------------------------------------------- recap.js : mêmes euros que l'écran (inflation déduite)
{
  const profil = { age: 35, salaireNet: 3000, epargneMensuelle: 500, depensesMensuelles: 2000, placements: { livretA: 10000, pea: 20000 } };
  const res = analyser(PLAN, profil), proj = projeter(PLAN, profil), C = proj.central, iF = C.length - 1;
  const html = genererRecapHTML({ plan: PLAN, nom: "Test", profil: { ...res.profil, salaireNetMensuel: 3000 }, res, proj, echeances: [], fiches: [], planDate: null, niveauNom: "Débutant" });
  const reel = (v, i) => eur(v / Math.pow(1 + PLAN.hypotheses.inflation / 100, i));
  verifier(html.includes(`<div><span>Patrimoine net à ${C[iF].age} ans</span><b>${reel(C[iF].net, iF)}</b></div>`), "bilan : patrimoine net en euros d'aujourd'hui");
  verifier(html.includes(`<td class="m">${reel(C[iF].apresImpots, iF)}</td></tr>`), "bilan : tableau en euros d'aujourd'hui");
  verifier(/euros d'aujourd'hui/.test(html) && !/euros de l'époque/.test(html), "bilan : unité annoncée");
  // Bilan en Débutant : ni piste ni note ne renvoie vers un réglage masqué
  const q = { ...profil, epargneMensuelle: 1500, profilRisque: "dynamique", abondement: { acces: "?" } };
  const resQ = analyser(PLAN, q, { aujourdhui: new Date(2028, 0, 1) });
  const bilan = (niveau) => genererRecapHTML({ plan: PLAN, nom: "Test", profil: resQ.profil, res: resQ, proj: null, echeances: [], fiches: [], planDate: null, niveau, niveauNom: "" });
  verifier(/dans les réglages du plan/.test(bilan("avance")), "bilan avancé : le record à revérifier renvoie aux réglages");
  verifier(!/dans les réglages du plan/.test(bilan("debutant")) && !/puis indique-le dans/.test(bilan("debutant")), "bilan débutant : aucun renvoi vers un réglage masqué");
}

// ---------------------------------------------------------------- graphiques dessinés à leur largeur réelle
{
  const tel = geometrieGraphe(375), ordi = geometrieGraphe(1280);
  verifier(tel.W < 375 && tel.W >= 280 && tel.H < tel.W, `graphique sur téléphone : tient dans la page (${tel.W} × ${tel.H})`);
  verifier(ordi.W > 1000 && ordi.W < 1180 && ordi.H <= 340, `graphique sur ordinateur : pleine largeur, hauteur limitée (${ordi.W} × ${ordi.H})`);
  egal(geometrieGraphe(2400).W, ordi.W, "graphique : la largeur s'arrête à celle de la page");
  egal(geometrieGraphe(0), geometrieGraphe(undefined), "graphique : largeur inconnue, géométrie par défaut");
  egal([graduation(0), graduation(1500), graduation(400000), graduation(1200000), graduation(2000000)].map((t) => t.replace(/[\u00a0\u202f]/g, " ")), ["0 k€", "1,5 k€", "400 k€", "1,2 M€", "2 M€"], "graduations : k€ puis M€");
  verifier([400000, 1200000].every((v) => contientMontant(graduation(v)) && !/\d/.test(masquerTexte(graduation(v)))), "graduations : masquées par le mode discrétion");
  const ages = Array.from({ length: 63 }, (_, i) => 32 + i);
  const libelles = (pas) => ages.map((a, i) => repereAge(ages, i, pas)).filter(Boolean);
  egal(libelles(10), ["40", "50", "60", "70", "80", "90 ans"], "âges sur téléphone : tous les 10 ans, unité une seule fois");
  egal(libelles(5).slice(0, 3), ["35 ans", "40 ans", "45 ans"], "âges sur ordinateur : tous les 5 ans");
}

// ---------------------------------------------------------------- apport protégé, achat impératif ou non
{
  const jour = new Date(2026, 11, 24);
  const avec = (rp, reste = {}) => ({ ...PROFIL_EXEMPLE, ...reste, projetRP: { ...PROFIL_EXEMPLE.projetRP, ...rp } });
  const calcul = (p) => analyser(PLAN, p, { aujourdhui: jour });
  // Achat visé dans 2 ans au plus : même protection que la case « impératif » cochée pour la même date
  const proche = avec({ prix: 280000 }), r = calcul(proche), n = r.achat.ideal?.annees;
  verifier(n >= 1 && n <= 2, `apport : l'âge idéal du profil de test est dans 1 ou 2 ans (obtenu ${n})`);
  const imperatif = calcul(avec({ prix: 280000, imperatif: true, horizonAnnees: n }));
  verifier(r.alloc.projet > 1000, `apport : achat non impératif dans ${n} an(s), une part est mise à l'abri (obtenu ${Math.round(r.alloc.projet ?? 0)} €)`);
  verifier(Math.abs((r.alloc.projet ?? 0) - imperatif.alloc.projet) < 1, `apport : même montant que pour un achat impératif à la même date (${Math.round(r.alloc.projet ?? 0)} / ${Math.round(imperatif.alloc.projet)} €)`);
  // Entre 3 et 5 ans : la moitié de ce qu'il faudra prendre sur les placements (plan.apport.protection)
  const ex = calcul(PROFIL_EXEMPLE), o = objectifDepuisProjet(PLAN, ex.profil, ex.achat);
  verifier(ex.achat.ideal.annees >= 3 && ex.achat.ideal.annees <= 5, `apport : l'exemple achète dans 3 à 5 ans (obtenu ${ex.achat.ideal.annees})`);
  verifier(o?.montant > 1000 && Math.abs((ex.alloc.projet ?? 0) - o.montant / 2) < 1, `apport : 50 % protégés entre 3 et 5 ans (obtenu ${Math.round(ex.alloc.projet ?? 0)} € pour ${Math.round(o?.montant ?? 0)} €)`);
  // L'âge choisi l'emporte sur l'âge idéal
  const loin = calcul(avec({ prix: 280000, ageChoisi: PROFIL_EXEMPLE.age + 9 }));
  egal([objectifDepuisProjet(PLAN, loin.profil, loin.achat)?.horizonAnnees, Math.round(loin.alloc.projet ?? 0)], [9, 0], "apport : âge choisi dans 9 ans, rien à protéger aujourd'hui");
  // Achat déjà possible : la phrase le dit simplement
  const tout = calcul(avec({ prix: 150000 }));
  egal(tout.achat.ideal?.annees, 0, "apport : profil de test finançable tout de suite");
  verifier(tout.etapes.some((t) => /Apport à protéger.*achat possible dès maintenant/.test(t)) && !tout.etapes.some((t) => /dans 0 an/.test(t)), "apport : pas de « dans 0 an(s) » quand l'achat est déjà possible");
  // Hors de portée ou sans projet : aucune protection, aucune erreur
  egal(Math.round(calcul(avec({ prix: 5_000_000 })).alloc.projet ?? 0), 0, "apport : achat hors de portée, aucune protection");
  egal(objectifDepuisProjet(PLAN, {}, null), null, "apport : sans projet, pas d'objectif");
}

// ---------------------------------------------------------------- plans enregistrés avec une version plus ancienne
{
  const ancien = (x = {}) => fusion({ ...PLAN, version: 11 }, x);
  egal(migrerPlan(ancien({ fiscalite: { gains: { pel: 31.4 } } })).fiscalite.gains.pel, PLAN.fiscalite.gains.pel, "plan v11 : l'ancien taux par défaut du PEL est corrigé");
  egal(migrerPlan(ancien({ fiscalite: { gains: { pel: 25 } } })).fiscalite.gains.pel, 25, "plan v11 : un taux du PEL saisi est conservé");
  egal(migrerPlan({ ...PLAN, fiscalite: { ...PLAN.fiscalite, gains: { ...PLAN.fiscalite.gains, pel: 31.4 } } }).fiscalite.gains.pel, 31.4, "plan à jour : un taux de 31,4 % saisi ensuite est conservé");
  const v11 = (b) => { const p = ancien({ bitcoin: b }); delete p.bitcoin.recordVerifieLe; return migrerPlan(p); };
  egal(v11({}).bitcoin.recordVerifieLe, PLAN.bitcoin.recordVerifieLe, "plan v11 : record par défaut, la vérification du site s'applique");
  egal(v11({ recordDollars: 100000 }).bitcoin.recordVerifieLe, "", "plan v11 : un record saisi n'est pas annoncé comme vérifié par le site");
  egal(migrerPlan(ancien({})).version, PLAN.version, "plan v11 : version mise à jour");
  const v12 = (plusValue) => migrerPlan(fusion({ ...PLAN, version: 12 }, { fiscalite: { or: { plusValue } } })).fiscalite.or.plusValue;
  egal(v12(37.6), 36.2, "plan v12 : l'ancien taux par défaut de l'or est corrigé");
  egal(v12(30), 30, "plan v12 : un taux de l'or saisi est conservé");
  egal(migrerPlan(fusion(PLAN, { fiscalite: { or: { plusValue: 37.6 } } })).fiscalite.or.plusValue, 37.6, "plan à jour : un taux de 37,6 % saisi ensuite est conservé");
}

// ---------------------------------------------------------------- protections du site sans en-têtes (GitHub Pages ignore _headers)
{
  const { readFileSync } = await import("node:fs");
  const lire = (f) => readFileSync(new URL(f, import.meta.url), "utf8");
  const html = lire("./index.html"), csp = lire("./_headers").match(/Content-Security-Policy: (.*)/)[1].trim();
  const balise = html.match(/<meta http-equiv="Content-Security-Policy" content="([^"]*)">/)?.[1] ?? "";
  // frame-ancestors est ignoré dans une balise : seul l'en-tête peut le porter
  egal(balise, csp.split(";").map((d) => d.trim()).filter((d) => !d.startsWith("frame-ancestors")).join("; "), "index.html : mêmes règles que _headers");
  verifier(balise && html.indexOf("Content-Security-Policy") < html.search(/<(link|style|script)\b/), "index.html : règles posées avant toute ressource");
  verifier(/<meta name="referrer" content="no-referrer">/.test(html), "index.html : aucune adresse transmise aux sites ouverts");
}

// ---------------------------------------------------------------- assistant : taux modifiés dans « Mon plan »
{
  const perso = fusion(PLAN, { fiscalite: { gains: { pea: 20, cto: 35 }, or: { plusValue: 40, taxeForfaitaire: 12 } } });
  verifier(!/Mon plan/.test(memoFiscal(PLAN)), "mémo fiscal : rien à signaler avec les taux du site");
  const ligne = memoFiscal(perso).split("\n").find((l) => /Mon plan/.test(l)) ?? "";
  verifier(["PEA 20 % (règle : 18,6 %)", "compte-titres 35 % (règle : 31,4 %)", "or, plus-value 40 % (règle : 36,2 %)", "or, prix de vente 12 % (règle : 11,5 %)"].every((x) => ligne.includes(x)), `mémo fiscal : taux modifiés signalés à côté de la règle (${ligne})`);
  verifier(!/assurance-vie/.test(ligne), "mémo fiscal : les taux inchangés ne sont pas cités");
  verifier(memoFiscal(fusion(PLAN, { fiscalite: { gains: { scpi: 40 } } })).includes("SCPI 40 % (règle : ta tranche d'imposition"), "mémo fiscal : taux des SCPI fixé à la main");
  const or = repondreLocal("Dois-je vendre mon or ou casser mon PEL pour mon apport ?", [], { plan: perso, profil: { ...PROFIL_EXEMPLE, placements: { ...PROFIL_EXEMPLE.placements, orPhysique: 10000, pel: 0 } } });
  const texteOr = typeof or === "string" ? or : or.texte;
  verifier(/\*\*40 %\*\* de la plus-value/.test(texteOr) && /\*\*12 %\*\* du prix \(≈ 1[ \u00a0\u202f]200/.test(texteOr), `réponse locale sur l'or : taux de « Mon plan » (${texteOr.slice(0, 260)})`);
}

// ---------------------------------------------------------------- recherche dans les fiches : la règle demandée part dans le prompt
{
  const extraits = (q) => preparerRequeteCloud(q, [], { plan: {} }).requete.systeme.split("EXTRAITS DE FICHES :\n")[1].replace(/[\u00a0\u202f]/g, " ");
  const contient = (q, texte) => verifier(extraits(q).includes(texte), `recherche : « ${q} » envoie « ${texte} »`);
  for (const q of ["Le Livret A est plafonné à trente mille euros, c'est bien ça ?", "Le Livret A est plafonné à 30 000 €, c'est bien ça ?"]) {
    contient(q, "22 950 €");
    verifier(repondreLocal(q, [], {}).replace(/[\u00a0\u202f]/g, " ").includes("22 950 €"), `réponse locale : « ${q} » affiche le plafond`);
  }
  for (const q of ["Comme le PEA est plafonné à 200 000 €, combien puis-je encore verser ?", "Je veux mettre 180 000 € sur mon PEA, c'est possible ?"]) contient(q, "150 000 € de versements");
  contient("Comment transférer mon PEA chez un courtier en ligne ?", "Un transfert n'est pas un retrait"); // la section la plus précise reste envoyée
  for (const q of ["J'ai 71 ans : que deviennent les sommes que je verse maintenant sur mon assurance-vie à mon décès ?", "Que devient mon assurance-vie si je décède, versements faits à 72 ans ?"]) contient(q, "30 500 € d'abattement");
  const local70 = repondreLocal("J'ai 71 ans : que deviennent les sommes que je verse maintenant sur mon assurance-vie à mon décès ?", [], {}).replace(/[\u00a0\u202f]/g, " ");
  verifier(local70.includes("152 500 €") === local70.includes("30 500 € d'abattement") && local70.includes("30 500 €"), `réponse locale : la règle avant 70 ans n'est jamais montrée sans celle d'après (${local70.slice(-260)})`);
  contient("À ma mort, combien mes enfants touchent de mon assurance-vie sans impôt ?", "152 500 €");
  contient("Quelle taxe paie-t-on quand on revend des pièces d'or ?", "si tu as une facture nominative");
  const depasse = "Mon Livret A dépasse le plafond à cause des intérêts : est-ce autorisé ?";
  for (const q of [depasse, "Mon Livret A est plein, je peux encore y mettre de l'argent ?"]) contient(q, "on ne peut plus déposer d'argent");
  verifier(repondreLocal(depasse, [], {}).includes("on ne peut plus déposer d'argent"), "réponse locale : Livret A au-dessus du plafond, dépôts bloqués");
  for (const q of ["Comme le PEA est plafonné à deux cent mille euros, combien puis-je encore verser ?", "Combien me reste-t-il à verser sur mon PEA ?"]) contient(q, "reste à verser : 150 000 € moins le total des versements déjà faits");
  // Défauts trouvés par l'évaluation de décembre 2026 (eval/RESULTATS.md) : règle absente, ou présente mais jamais envoyée
  for (const [q, texte] of [
    ["Mon mari touchera mon assurance-vie, il aura des impôts ?", "partenaire de PACS sont exonérés"], ["Si je meurs, mon épouse paie des droits ?", "Aucun droit de succession"], ["J'hérite de ma sœur, combien sans impôt ?", "15 932 €"],
    ["Ma fille étudiante, rattachée à mon foyer, veut un PEA : quel plafond ?", "20 000 €"],
    ["Mes pertes en bourse, je peux les utiliser combien d'années ?", "10 années suivantes"], ["Une moins-value se déduit-elle de mon salaire ?", "jamais de ton salaire"],
    ["Que faire de ma prime d'intéressement pour éviter l'impôt ?", "15 jours"], ["J'ai eu un appartement il y a longtemps, ai-je droit au prêt à taux zéro ?", "2 dernières années"], ["Le PTZ, c'est pour qui ?", "2 dernières années"],
    ["Je vends ma résidence secondaire après 25 ans, quel impôt ?", "après 22 ans"], ["Je revends mon logement principal avec un gain, c'est taxé ?", "aucune durée minimale"], ["Je loue mon logement et je vends un appartement hérité pour acheter ma résidence principale : plus-value taxée ?", "4 dernières années"],
    ["Frais réels et abattement de 10 %, on peut cumuler ?", "jamais les deux"], ["Assurance-vie de 9 ans, gros versements : quel taux d'impôt ?", "12,8 % au lieu de 7,5 %"], ["Licencié, je retire mon assurance-vie : quel impôt ?", "licenciement"],
    ["Quel abattement pour un meublé de tourisme non classé ?", "abattement de 30 %"], ["Je loue sur Airbnb sans classement, quel abattement ?", "abattement de 30 %"], ["Je casse mon PEL après un an, quelles conséquences ?", "taux du CEL"],
    ["Je gagne trop pour le LEP cette année, il est fermé ?", "deux années de suite"], ["Quel est le plafond du CEL ?", "15 300 €"], ["Comment éviter l'acompte sur les dividendes ?", "50 000 €"], ["J'ai oublié de déclarer mon compte à l'étranger", "1 500 €"],
    ["Combien rapporte une demi-part pour un enfant ?", "1 807 €"], ["À partir de quel patrimoine paie-t-on l'IFI ?", "1 300 000 €"], ["Le crédit d'impôt pour une femme de ménage ?", "12 000 €"],
  ]) contient(q, texte);
  // Seconde relecture des réponses : règle juste, mais écrite de façon ambiguë ou dans une section qui n'est pas envoyée
  for (const [q, texte] of [
    ["Peut-on ouvrir deux PEA ?", "Un PEA et, en plus, un PEA-PME"], ["Mon troisième enfant vient de naître, combien de parts en plus ?", "à partir du troisième, une part entière chacun"],
    ["Mon mari touchera mon assurance-vie, il aura des impôts ?", "les retraits de ton vivant restent imposés"], ["J'ai 25 ans, mon Livret Jeune va fermer quand ?", "31 décembre de l'année de tes 25 ans"],
    ["Combien d'années mon épargne reste-t-elle coincée sur un PEE ?", "sauf cas de déblocage anticipé"], ["Quel abondement maximum sur un PERECO ?", "peut fixer moins, jamais plus"], ["Mon intéressement arrive, je le mets où ?", "versé sur ton compte bancaire, il est imposable"],
    ["Quel don d'argent mes parents peuvent-ils me faire sans impôt ?", "31 865 € par parent tous les 15 ans"], ["Quel abattement en micro-BIC pour un meublé de tourisme classé ?", "en longue durée comme en meublé de tourisme classé"],
  ]) contient(q, texte);
  // 30 questions neuves (eval/RESULTATS-30.md) : règle absente des fiches, puis règle écrite mais jamais envoyée ; chaque cas avec d'autres mots
  for (const [q, texte] of [
    ["À partir de quel âge on peut toucher la pension de réversion de son mari ? Il était salarié du privé.", "dès 55 ans"], ["La réversion de la retraite de base d'un salarié, c'est 60 % de sa pension, c'est bien ça ?", "54 %"], ["Mon mari est décédé, est-ce que je touche une partie de sa retraite ?", "54 %"], ["On est pacsés : aurai-je droit à la réversion ?", "le PACS et la vie en couple ne donnent aucun droit"],
    ["Mes heures sup sont exonérées d'impôt jusqu'à combien par an ?", "7 500 €"], ["Je fais des heures supplémentaires, elles sont imposables ?", "7 500 €"],
    ["On se marie cette année. On doit forcément faire une seule déclaration de revenus ?", "deux déclarations séparées"], ["On s'est pacsés en mai, comment on déclare nos revenus ?", "deux déclarations séparées"],
    ["Mon fils étudiant fait sa propre déclaration. Je peux déduire jusqu'à 10 000 € par an pour l'aider, c'est ça ?", "6 855 €"], ["J'aide ma fille majeure qui n'est plus à ma charge, est-ce déductible de mes impôts ?", "6 855 €"],
    ["Si on fait construire sa maison, on est dispensé de taxe foncière pendant combien de temps ?", "pendant 2 ans"], ["J'achète un appartement neuf, je paie la taxe foncière tout de suite ?", "pendant 2 ans"],
    ["Mon frère me prête de l'argent. À partir de quelle somme il faut le dire aux impôts ?", "5 000 €"], ["Je prête de l'argent à un ami, dois-je le déclarer ?", "5 000 €"],
    ["Si je meurs, il se passe quoi pour mon PEA ? Mes enfants paieront de l'impôt sur les gains ?", "la banque retient seulement les prélèvements sociaux"], ["Que devient un PEA au décès de son titulaire ?", "la banque retient seulement les prélèvements sociaux"],
    ["Mes parents m'ont donné de l'argent. J'ai 6 mois pour le déclarer aux impôts, non ?", "dans le mois"], ["J'ai reçu un don de ma grand-mère, comment le déclarer ?", "dans le mois"],
    ["La crèche de ma fille de 2 ans me fait gagner combien d'impôt au maximum ?", "1 750 €"], ["Quel crédit d'impôt pour une assistante maternelle ?", "1 750 €"], ["Je paie une nounou pour mon bébé, j'ai droit à une aide des impôts ?", "1 750 €"],
    ["Pour un prêt immobilier, les banques acceptent quel taux d'endettement au maximum ?", "35 % des revenus"], ["Quelle mensualité maximum la banque accepte-t-elle par rapport à mon salaire ?", "35 % des revenus"],
    ["Quelle pénalité maximum la banque peut demander si on rembourse un prêt immobilier en avance ?", "3 % du capital restant dû"], ["Je veux solder mon crédit maison plus tôt, ça me coûte quoi ?", "3 % du capital restant dû"],
    ["On peut changer l'assurance d'un prêt immobilier en cours de route, ou il faut attendre une date précise ?", "à tout moment"], ["Mon assurance de crédit est trop chère, je peux en prendre une autre ?", "à tout moment"],
    ["À 65 ans, l'usufruit d'un bien compte pour 50 % de sa valeur aux yeux des impôts, non ?", "40 % pour l'usufruit"], ["Je donne la nue-propriété de ma maison à 75 ans, elle est évaluée à combien ?", "70 %"],
    ["Une grand-mère peut donner combien à son petit-fils sans droits à payer ? Je parle de l'abattement normal.", "31 865 € par grand-parent"], ["Combien puis-je donner à mes petits-enfants sans impôt ?", "31 865 € par grand-parent"],
    ["De mon vivant, je peux donner jusqu'à 150 000 € à ma femme sans droits à payer, c'est exact ?", "80 724 €"], ["Je veux faire un don à mon mari, quel montant sans impôt ?", "80 724 €"], ["Combien puis-je donner à mon neveu sans droits ?", "7 967 €"], ["Quel montant donner à ma sœur sans payer de droits ?", "15 932 €"],
    ["Mon oncle est mort avec plus de dettes que de biens et j'hérite de lui. Je suis obligé de payer ?", "à concurrence de l'actif net"], ["Mon père laisse des crédits à sa mort, est-ce que je dois les rembourser ?", "à concurrence de l'actif net"],
  ]) contient(q, texte);
  verifier(!extraits("Quel abattement pour un Airbnb non classé ?").includes("non classé : 70 %)"), "fiche des régimes : la part imposée n'est plus écrite comme un abattement");
}

// ---------------------------------------------------------------- consignes de l'IA : calcul donné même sans montant, refus net du hors-sujet
{
  const variantes = [{}, { niveau: "debutant" }, { niveau: "avance" }, { estVocal: true }, { estVocal: true, niveau: "debutant" }];
  for (const options of variantes) {
    const regle = (n) => construirePromptSysteme(PLAN, [], options).split("\n").find((l) => l.startsWith(`${n}. `)) ?? "", nom = JSON.stringify(options);
    verifier(/donne quand même le calcul/.test(regle(4)), `règle 4 ${nom} : un montant inconnu n'empêche pas de donner le calcul`);
    verifier(/ne réponds ni « oui » ni « non »/.test(regle(4)) && /\{M1\}/.test(regle(4)), `règle 4 ${nom} : un montant masqué n'est jamais confirmé`);
    verifier(/« oui, mais »/.test(regle(4)) && /si \{M1\} correspond/.test(regle(4)), `règle 4 ${nom} : ni « oui, mais » ni montant masqué présenté comme peut-être juste`);
    verifier(/première phrase/.test(regle(1)) && /compte à l'étranger/.test(regle(1)), `règle 1 ${nom} : un compte absent, même à l'étranger, est signalé dès la première phrase`);
    verifier(/sans donner la réponse, même si tu la connais/.test(regle(7)), `règle 7 ${nom} : le hors-sujet est refusé sans donner la réponse`);
    verifier(/épargne/.test(regle(7)) && /cette application/.test(regle(7)), `règle 7 ${nom} : l'épargne et l'application restent dans le sujet`);
  }
  const MAX_SYSTEME = Number(readFileSync(new URL("./worker.js", import.meta.url), "utf8").match(/MAX_SYSTEME = (\d+)/)[1]);
  const longues = FICHES.flatMap((f) => [`${f.titre} : quel plafond ?`, `Comment ça marche, ${f.titre} ?`]).map((q) => preparerRequeteCloud(q, [], { plan: PLAN, niveau: "debutant" }, { estVocal: true }).requete.systeme.length);
  verifier(Math.max(...longues) < MAX_SYSTEME, `consignes : la plus longue (${Math.max(...longues)} caractères) reste sous la limite du serveur (${MAX_SYSTEME})`);
}

// ---------------------------------------------------------------- don familial : l'exonération temporaire n'est annoncée que tant qu'elle existe
{
  const don = (date) => texteDonFamilial(20000, new Date(date));
  verifier(/20[ \u00a0\u202f]000/.test(don("2026-12-31T12:00:00")) && /logement neuf/.test(don("2026-12-31T12:00:00")), "don : exonération du logement neuf annoncée jusqu'au 31 décembre 2026");
  verifier(!/logement neuf|2026/.test(don("2027-01-01T00:30:00")) && /31[ \u00a0\u202f]865/.test(don("2027-01-01T00:30:00")), "don : plus annoncée à partir du 1er janvier 2027");
}

// ---------------------------------------------------------------- pistes à étudier : une phrase d'abord, le reste à la demande, aucun mot perdu
{
  const mots = (t) => t.toLowerCase().replace(/[\s:;.]+/g, " ").trim();
  const recoller = (d) => [d.titre, d.phrase, d.points.join(" ; "), d.reste].filter(Boolean).join(" ");
  const es = decouperPiste("Épargne salariale : vérifie si ton entreprise propose un PEE. C'est souvent le meilleur placement. Demande aux RH.");
  egal(es, { titre: "Épargne salariale", phrase: "Vérifie si ton entreprise propose un PEE.", points: [], reste: "C'est souvent le meilleur placement. Demande aux RH." }, "piste : titre, phrase, reste");
  egal(decouperPiste("Comptes à réduire sur 4 ans : Livret A (−5 544 €) ; LDDS (−12 000 €) ; PEL (−1 €).").points, ["Livret A (−5 544 €)", "LDDS (−12 000 €)", "PEL (−1 €)"], "piste : une énumération devient une liste");
  egal(decouperPiste("Continue comme ça."), { titre: "", phrase: "Continue comme ça.", points: [], reste: "" }, "piste sans titre");
  egal(decouperPiste("Compare (frais : courtage) les offres.").titre, "", "piste : deux-points entre parenthèses, pas un titre");
  for (const [nom, p] of [["exemple", PROFIL_EXEMPLE], ["PEE", { ...PROFIL_EXEMPLE, age: 55, eligibleLEP: true, abondement: { actif: true, taux: 100, plafond: 1000, acces: "pee" } }]])
    for (const c of analyser(PLAN, { ...p, capital: capitalDe(p) }).consignes.filter((x) => x.niveau === "action")) {
      const d = decouperPiste(c.texte);
      verifier(mots(recoller(d)) === mots(c.texte), `piste (${nom}) : aucun mot perdu (« ${c.texte.slice(0, 50)} »)`);
      verifier(d.titre.length <= 60 && (d.points.length > 0 || d.phrase.length <= 190), `piste (${nom}) : début court (${d.phrase.length} caractères, « ${d.phrase.slice(0, 40)} »)`);
    }
}

// ---------------------------------------------------------------- suivi des sauvegardes et stockage durable
{
  const garde = { localStorage: globalThis.localStorage, navigator: Object.getOwnPropertyDescriptor(globalThis, "navigator") };
  const m = new Map();
  globalThis.localStorage = { getItem: (k) => m.get(k) ?? null, setItem: (k, v) => void m.set(k, String(v)), removeItem: (k) => void m.delete(k), key: (i) => [...m.keys()][i] ?? null, get length() { return m.size; } };
  const courant = commun.proches.courant;
  commun.proches.courant = { col: "exemple", id: "exemple" };
  egal(commun.suivreSauvegarde(new Date("2027-01-10T10:00:00Z")), null, "sauvegarde : rien à suivre sur l'exemple");
  commun.proches.courant = { col: "situations", id: "moi" };
  egal(commun.suivreSauvegarde(new Date("2027-01-10T10:00:00Z")), { depuis: "2027-01-10T10:00:00.000Z", derniere: null }, "sauvegarde : le suivi commence au premier passage");
  egal(commun.suivreSauvegarde(new Date("2027-02-10T10:00:00Z")).depuis, "2027-01-10T10:00:00.000Z", "sauvegarde : la date de départ ne bouge plus");
  commun.noterSauvegarde(new Date("2027-02-11T10:00:00Z"));
  egal(commun.suivreSauvegarde(new Date("2027-02-12T10:00:00Z")).derniere, "2027-02-11T10:00:00.000Z", "sauvegarde : date du dernier export retenue");
  commun.noterSauvegarde(new Date("2026-12-01T10:00:00Z"));
  egal(commun.suivreSauvegarde(new Date("2027-02-12T10:00:00Z")).derniere, "2027-02-11T10:00:00.000Z", "sauvegarde : un vieux fichier importé ne fait pas reculer la date");
  commun.noterSauvegarde(new Date("illisible"));
  egal(commun.suivreSauvegarde(new Date("2027-02-12T10:00:00Z")).derniere, "2027-02-11T10:00:00.000Z", "sauvegarde : date illisible ignorée");
  commun.proches.courant = { col: "profils", id: "p2" };
  egal(commun.suivreSauvegarde(new Date("2027-02-12T10:00:00Z")).derniere, null, "sauvegarde : suivi séparé pour chaque profil");
  verifier([...m.keys()].every((k) => !estCleSynchronisable(k)), "sauvegarde : dates propres à cet appareil, jamais synchronisées");

  let appels = 0, durable = false;
  const poser = (storage) => Object.defineProperty(globalThis, "navigator", { value: { storage }, configurable: true, writable: true });
  poser({ persisted: async () => durable, persist: async () => { appels++; return false; } });
  await commun.demanderStockageDurable(new Date("2027-01-01T00:00:00Z"));
  await commun.demanderStockageDurable(new Date("2027-01-02T00:00:00Z"));
  egal(appels, 1, "stockage durable : pas redemandé le lendemain d'un refus");
  await commun.demanderStockageDurable(new Date("2027-02-15T00:00:00Z"));
  egal(appels, 2, "stockage durable : redemandé un mois plus tard");
  durable = true;
  await commun.demanderStockageDurable(new Date("2027-06-01T00:00:00Z"));
  egal(appels, 2, "stockage durable : déjà accordé, rien à demander");
  poser(undefined);
  await commun.demanderStockageDurable(new Date("2028-01-01T00:00:00Z")); // navigateur sans cette fonction : aucune erreur

  commun.proches.courant = courant;
  if (garde.localStorage === undefined) delete globalThis.localStorage; else globalThis.localStorage = garde.localStorage;
  if (garde.navigator) Object.defineProperty(globalThis, "navigator", garde.navigator); else delete globalThis.navigator;
}

// ---------------------------------------------------------------- performance de la projection sans changement de résultat
{
  // allocationCible en mode rapide (tirages Monte-Carlo) : même allocation, aucune phrase construite
  const base = { ...PROFIL_EXEMPLE, capital: capitalDe(PROFIL_EXEMPLE) };
  const variantes = [base, { ...base, age: 58 }, { ...base, capital: 2_500_000 }, { ...base, objectifApport: { montant: 60000, horizonAnnees: 3, imperatif: true } }, { ...base, capital: 0 }];
  for (const [i, p] of variantes.entries()) {
    const n = allocationCible(PLAN, p), r = allocationCible(PLAN, p, { rapide: true });
    egal(r.alloc, n.alloc, `allocationCible rapide ${i} : même allocation`);
    egal(r.etapes, [], `allocationCible rapide ${i} : aucune phrase`);
    verifier(n.etapes.length >= 2 && n.etapes.every((t) => typeof t === "string" && t.length > 0), `allocationCible normal ${i} : phrases toujours produites`);
  }
  // Taux d'impôt mémorisés par simulation : règles actuelles et réforme gardent chacune leur taux (SCPI au barème du foyer + prélèvements sociaux relevés)
  const p = { ...PROFIL_EXEMPLE, placements: { ...PROFIL_EXEMPLE.placements, scpi: 40000 } };
  const r = projeter(PLAN, p, { inclureAchat: true, fiscF: optionFiscale(PLAN, { dPS: 5 }, 0), tirages: 50, legere: true });
  const pts = r.central.filter((pt) => pt.impotAvant != null && pt.impotApres != null);
  verifier(pts.length > 0 && pts.every((pt) => pt.impotApres >= pt.impotAvant - 0.01) && pts.some((pt) => pt.impotApres > pt.impotAvant + 1), "projeter : taux mémorisés distincts entre règles actuelles et réforme fiscale");
  egal(JSON.stringify(projeter(PLAN, p, { inclureAchat: true, tirages: 50 })), JSON.stringify(projeter(PLAN, p, { inclureAchat: true, tirages: 50 })), "projeter : déterministe d'un appel à l'autre (mémos sans état partagé)");
}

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

// ---------------------------------------------------------------- charte : tailles de texte, bordures des champs, icônes
{
  const lireSource = (f) => readFileSync(new URL(`./${f}`, import.meta.url), "utf8");
  const dossiers = ["ui", "vues"].flatMap((d) => readdirSync(new URL(`./${d}/`, import.meta.url)).filter((f) => f.endsWith(".js") && !/ \d+\.js$/.test(f)).map((f) => `${d}/${f}`));
  const page = lireSource("index.html"), sources = ["index.html", "app.js", "assistant.js", "fiches.js", ...dossiers].map((f) => [f, lireSource(f)]);
  // Huit crans, définis une fois ; ailleurs, uniquement var(--t-…) (hors impression, en points)
  const crans = [...page.matchAll(/--(t-[a-z0-9]+): [\d.]+rem/g)].map((m) => m[1]);
  egal(crans.length, 8, "charte : huit tailles de texte");
  const hors = sources.flatMap(([f, s]) => [...s.matchAll(/font-size: *([\d.]+(?:rem|em|px))/g)].filter((m) => !(f === "index.html" && m[1] === "12px")).map((m) => `${f} ${m[1]}`));
  egal(hors, [], "charte : aucune taille de texte hors des huit crans");
  // Bordure des champs : 3:1 au moins sur chaque fond, dans chaque thème (WCAG 1.4.11)
  const lum = (h) => { const [r, v, b] = [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16) / 255).map((c) => (c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4)); return 0.2126 * r + 0.7152 * v + 0.0722 * b; };
  const contraste = (a, b) => { const [x, y] = [lum(a), lum(b)].sort((m, n) => n - m); return (x + 0.05) / (y + 0.05); };
  const themes = page.split("--bg:").slice(1).map((t) => `--bg:${t.slice(0, 900)}`);
  egal(themes.length, 4, "charte : clair, sombre (deux déclarations) et impression");
  for (const [i, t] of themes.entries()) {
    const v = (n) => t.match(new RegExp(`--${n}: (#[0-9a-f]{6})`))?.[1];
    const pires = ["bg", "surface", "accent-soft"].map((n) => (v("bord-champ") ? contraste(v("bord-champ"), v(n)) : 0));
    verifier(Math.min(...pires) >= 3, `charte : bordure des champs à 3:1 au moins, thème ${i + 1} (${Math.min(...pires).toFixed(2)})`);
  }
  // Icônes : chaque référence pointe vers un symbole défini, et aucun emoji ne reste dans l'interface
  const symboles = new Set([...page.matchAll(/<symbol id="i-([a-z-]+)"/g)].map((m) => m[1]));
  const refs = sources.flatMap(([f, s]) => [...s.matchAll(/#i-([a-z-]+)|icone\("([a-z-]+)"\)/g)].map((m) => [f, m[1] ?? m[2]]));
  verifier(symboles.size >= 10 && refs.length >= 10, `charte : jeu d'icônes présent (${symboles.size} symboles, ${refs.length} usages)`);
  egal(refs.filter(([, n]) => !symboles.has(n)), [], "charte : aucune icône sans symbole");
  egal(sources.flatMap(([f, s]) => [...s.matchAll(/[\u{1F300}-\u{1FAFF}\u26A1\u2600\u2699\u2715]|\u26A0(?!\uFE0E)/gu)].map((m) => `${f} ${m[0]}`)), [], "charte : aucun emoji dans l'interface");
}

// ---------------------------------------------------------------- sections repliables (ouvrirPli)
{
  const h = ouvrirPli("essai", "Titre", "940 083 € à 64 ans");
  verifier(/^<details class="pli" data-pli="essai"><summary><h3>Titre<\/h3>/.test(h), "section repliable : fermée au départ, titre dans le résumé");
  verifier(h.includes('id="cle-essai">940 083\u00a0€ à 64\u00a0ans</span></summary>'), "section repliable : chiffre clé dans le résumé, unité jamais séparée du nombre");
  verifier(ouvrirPli("vide", "Titre").includes('id="cle-vide"></span>'), "section repliable : sans chiffre clé, l'emplacement reste prêt");
}

// ---------------------------------------------------------------- première phrase d'une piste (accueil)
{
  verifier(premierePhrase("Verse 100 € (ex. PEA). Puis attends.") === "Verse 100 € (ex. PEA).", "première phrase : une abréviation suivie d'une majuscule entre parenthèses ne coupe pas");
  verifier(premierePhrase("Vise 1.5 % env. par an. Ensuite, vérifie.") === "Vise 1.5 % env. par an.", "première phrase : ni un nombre ni une abréviation ne coupent");
  verifier(premierePhrase("Une seule phrase") === "Une seule phrase", "première phrase : texte sans point rendu tel quel");
}

if (typeof process !== "undefined" && process.argv?.[1]?.endsWith("test_js.mjs")) {
  console.log(`${resultats.ok} vérifications réussies, ${resultats.echecs.length} échec(s)`);
  for (const e of resultats.echecs) console.error(" ✗", e);
  if (resultats.echecs.length) process.exitCode = 1;
}
