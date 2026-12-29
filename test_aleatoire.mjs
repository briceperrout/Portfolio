// Profils tirés au hasard : quel que soit le foyer, les calculs aboutissent et respectent quelques règles qui ne dépendent pas des barèmes.
// La graine est fixe : un échec se rejoue à l'identique. Série plus longue : `GRAINE=7 PROFILS=500 node test_aleatoire.mjs`.
// Sans dépendance ni réseau.

import { PLAN } from "./plan.js";
import { analyser, capitalDe, normaliserFoyer } from "./moteur.js";
import { generateur, projeter, projeterCentral } from "./projection.js";
import { pensionAutomatique } from "./pension.js";
import { simulerSuccession, entreeDepuisProfil } from "./succession.js";
import { PROFIL_VIDE, validerProfil, incoherencesProfil } from "./ui/commun.js";
import { verifier, bilan } from "./outils/verifier.mjs";

const GRAINE = Number(process.env.GRAINE) || 20261228, PROFILS = Number(process.env.PROFILS) || 60;
const hasard = generateur(GRAINE);
const choix = (liste) => liste[Math.floor(hasard.uniforme() * liste.length)];
const entre = (a, b) => Math.round(a + hasard.uniforme() * (b - a));
const parfois = (p, valeur, sinon = 0) => (hasard.uniforme() < p ? valeur : sinon);

// Montant le plus courant de chaque compte ; multiplié jusqu'à 30 pour les gros patrimoines
const COMPTES = { livretA: 22950, ldds: 12000, lep: 10000, livretBancaire: 40000, pel: 30000, pea: 150000, cto: 100000, assuranceVie: 150000, assuranceVieUC: 90000, per: 60000, scpi: 50000, orPhysique: 30000, plateformeCrypto: 20000, coldWallet: 20000, epargneSalariale: 30000 };

function tirerProfil() {
  const age = choix([18, 22, 25, 26, 30, 35, 40, 45, 50, 55, 60, 62, 63, 64, 65, 68, 70, 75, 85, 95]), aisance = choix([0, 1, 1, 1, 5, 30]);
  const p = structuredClone(PROFIL_VIDE);
  Object.assign(p, {
    age, tmi: null,
    salaireNetMensuel: parfois(0.92, entre(600, 3500 * (1 + aisance / 5))), depensesMensuelles: parfois(0.9, entre(400, 3500)),
    epargneMensuelle: parfois(0.85, entre(0, 1500)), loyerMensuel: parfois(0.5, entre(300, 1500)),
    statutPro: age >= 60 && hasard.uniforme() < 0.5 ? "retraite" : choix(["stable", "stable", "precaire", "independant", "etudiant"]),
    enfants: choix([0, 0, 1, 2, 3, 5]), nombreEnfants: choix([null, null, 1, 3]), parentIsole: hasard.uniforme() < 0.2,
    profilRisque: choix(["prudent", "equilibre", "dynamique"]), refusPER: hasard.uniforme() < 0.3,
  });
  for (const [compte, max] of Object.entries(COMPTES)) p.placements[compte] = parfois(0.4, entre(0, max * Math.max(0.05, aisance)));
  if (p.placements.pea > 0) p.pea = { ouvert: true, dateOuverture: choix(["2010-01", "2024-06", ""]), versements: Math.min(150000, entre(0, p.placements.pea * 1.2)), etablissement: "" };
  if (p.placements.assuranceVie + p.placements.assuranceVieUC > 0) p.assuranceVie = { ...p.assuranceVie, dateOuverture: choix(["2008-03", "2023-01", ""]) };
  if (hasard.uniforme() < 0.45) {
    const statut = choix(["marie", "concubin"]);
    p.foyer = { actif: true, statut, situation: statut, vue: choix(["moi", "foyer"]) };
    p.conjoint = { ...p.conjoint, age: Math.max(18, age + entre(-15, 15)), salaireNetMensuel: parfois(0.8, entre(500, 4000)), epargneMensuelle: entre(0, 500), depensesMensuelles: entre(0, 1500) };
  }
  if (hasard.uniforme() < 0.35) {
    p.proprietaire = true;
    p.logement = { ...p.logement, usage: choix(["rp", "rp", "secondaire", "loue"]), valeur: entre(60000, 700000), part: choix([null, 50, 100]), creditRestant: parfois(0.6, entre(1000, 300000)), tauxCredit: choix([null, 0, 1.2, 4]),
      finCredit: choix([null, "2030-06", "2045-01"]), mensualite: parfois(0.7, entre(100, 1800), null), loyerPercu: entre(0, 1500), chargesAn: entre(0, 4000), vendrePourAchat: hasard.uniforme() < 0.4 };
  }
  if (hasard.uniforme() < 0.35) p.projetRP = { ...p.projetRP, actif: true, prix: entre(80000, 600000), type: choix(["ancien", "neuf"]), imperatif: hasard.uniforme() < 0.4, horizonAnnees: choix([0, 1, 3, 5, 10, 25]), aideFamiliale: parfois(0.3, entre(0, 80000)) };
  if (hasard.uniforme() < 0.2) p.projetLocatif = { ...p.projetLocatif, actif: true, prix: entre(60000, 300000), loyer: entre(300, 1400), apport: choix([0, entre(0, 50000)]), age: age + entre(0, 10), duree: choix([10, 15, 20, 25]), charges: entre(0, 3000), regime: choix(["micro", "reel", "lmnp-micro", "lmnp-reel"]) };
  if (p.statutPro === "independant") p.independant = { ...p.independant, forme: choix(["microBnc", "microBicServices", "microBicVente", "sasu", "eurl"]), ca: entre(5000, 150000), resultat: entre(0, 150000), remunerationNette: entre(0, 60000), capital: entre(0, 50000), distribution: choix([0, 50, 100]) };
  p.evenements = hasard.uniforme() < 0.3 ? [{ type: choix(["entree", "depense", "pause"]), age: age + entre(0, 30), montant: entre(0, 90000), annees: entre(1, 4), libelle: "x" }] : [];
  p.retraite = { ...p.retraite, ageDepart: choix([null, null, 55, 60, 64, 67, 70]), revenu: choix([null, null, 1200, 2500, 6000]), priorite: choix(["transmettre", "consommer"]) };
  return p;
}

/** Chemin du premier nombre impossible (NaN), ou null. L'infini est permis : il veut dire « sans plafond ». */
function nombreImpossible(objet, chemin = "", profondeur = 0) {
  if (typeof objet === "number") return Number.isNaN(objet) ? chemin : null;
  if (!objet || typeof objet !== "object" || profondeur > 6) return null;
  for (const [cle, valeur] of Object.entries(objet)) { const trouve = nombreImpossible(valeur, `${chemin}.${/^\d+$/.test(cle) ? "#" : cle}`, profondeur + 1); if (trouve) return trouve; }
  return null;
}

const plan = { ...PLAN, hypotheses: { ...PLAN.hypotheses, simulations: 30 } };
/** @type {Map<string, string[]>} */
const fautes = new Map();
const REGLES = ["validation", "analyse", "répartition", "projection", "tirages", "succession", "incohérences"];
for (const r of REGLES) fautes.set(r, []);

for (let n = 1; n <= PROFILS; n++) {
  const saisi = tirerProfil();
  /** Fait tourner une étape ; `verifie` renvoie la liste de ce qui ne va pas */
  const etape = (regle, verifie) => { try { for (const f of verifie().filter(Boolean)) fautes.get(regle).push(`profil ${n} : ${f}`); } catch (e) { fautes.get(regle).push(`profil ${n} : ${e.message}`); } };
  let p = saisi;
  etape("validation", () => {
    p = validerProfil(saisi).profil;
    const encore = validerProfil(structuredClone(p));
    p.retraite = { ...p.retraite, ...pensionAutomatique(PLAN, normaliserFoyer(PLAN, structuredClone(p))) };
    return [encore.corrections.length && `un profil déjà validé est encore corrigé (${JSON.stringify(encore.corrections[0])})`];
  });
  etape("analyse", () => [nombreImpossible(analyser(plan, p))]);
  etape("répartition", () => {
    const { alloc = {} } = analyser(plan, p), total = Object.values(alloc).reduce((a, b) => a + b, 0);
    return [Math.abs(total - capitalDe(p)) > 2 && `répartition de ${total} € pour ${capitalDe(p)} €`, ...Object.entries(alloc).map(([c, v]) => v < -0.5 && `${c} négatif`)];
  });
  etape("projection", () => {
    const { central, retraite } = projeterCentral(plan, p);
    const fautesPoints = central.flatMap((x) => [x.financier < -1 && `${x.age} ans : placements négatifs`, x.dette < -1 && `${x.age} ans : dette négative`, x.impotPlacements > x.financier + 1 && `${x.age} ans : impôt plus grand que les placements`]).filter(Boolean);
    const fin = (q) => projeterCentral(plan, q).central.at(-1).net;
    // Plus d'argent donne plus à la fin. Sans projet immobilier : il avancerait l'achat, donc réduirait les placements.
    const compare = !p.projetRP?.actif && !p.projetLocatif?.actif, avant = central.at(-1).net;
    const riche = structuredClone(p); riche.placements.livretA = (riche.placements.livretA ?? 0) + 5000;
    const econome = structuredClone(p); econome.epargneMensuelle = (econome.epargneMensuelle ?? 0) + 100;
    const actif = p.statutPro !== "retraite" && normaliserFoyer(plan, econome).age < (retraite?.age ?? 64);
    return [nombreImpossible(central), fautesPoints[0], compare && fin(riche) < avant * 0.98 - 1000 && "5 000 € de plus au départ donnent moins à la fin", compare && actif && fin(econome) < avant * 0.98 - 1000 && "100 € d'épargne de plus par mois donnent moins à la fin"];
  });
  if (n % 6 === 0) etape("tirages", () => {
    const r = projeter(plan, p);
    return [nombreImpossible(r), r.eventail?.some((x) => x.p10 > x.p50 + 1 || x.p50 > x.p90 + 1) && "scénario bas au-dessus du scénario haut"];
  });
  etape("succession", () => [nombreImpossible(simulerSuccession(entreeDepuisProfil(p, choix([2026, 2030, 2045]))))]);
  etape("incohérences", () => [nombreImpossible(incoherencesProfil(p))]);
}
for (const [regle, liste] of fautes) verifier(!liste.length, `${regle} : ${PROFILS} profils tirés au hasard (graine ${GRAINE})${liste.length ? ` — ${liste.length} faute(s), ${liste.slice(0, 3).join(" ; ")}` : ""}`);

bilan();
