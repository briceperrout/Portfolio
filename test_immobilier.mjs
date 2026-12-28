// Tests de l'immobilier (charges du propriétaire, PTZ, lissage, acheter ou louer) — node test_immobilier.mjs
import { PLAN } from "./plan.js";
import { PFU, PRELEVEMENTS } from "./fiscal.js";
import { normaliserFoyer, chargesProprietaire, pretTauxZero, lisserPTZ, financement, banqueDe, achatResidence } from "./moteur.js";
import { acheterOuLouer, comparaisonAchatLocation, projeterCentral } from "./projection.js";
import { mensualitePret, impotLocatif, impotPlusValue, plusValueImmo, surtaxePlusValue, suiteDeficitsFonciers, resultatMeuble, suiteResultatsMeubles, projetLocatifDe, analyseLocatif, fluxLocatif, dureeCredit, DUREE_CREDIT_SUPPOSEE, TYPES_MEUBLE } from "./locatif.js";
import { validerProfil, incoherencesProfil } from "./ui/commun.js";
import { FICHES } from "./fiches.js";
import { LEXIQUE } from "./lexique.js";
import { comparerTaux, planFiscal } from "./evolution-fiscale.js";
import { readFileSync, readdirSync } from "node:fs";
import { chargerPrix, chargerDepartement, departementCharge, departementDe, definirLecteur, reinitialiser, chercherCommunes, libelleCommune, estimer, estimerLoyer, prixAberrant } from "./immobilier.js";

const FICHES_TEXTE = readFileSync(new URL("./fiches.js", import.meta.url), "utf8");
let ok = 0, ko = 0;
const verifier = (nom, obtenu, attendu, tol = 1) => {
  const bon = typeof attendu === "number" ? Math.abs(obtenu - attendu) <= tol : obtenu === attendu;
  if (bon) ok++; else { ko++; console.log(`ÉCHEC ${nom} : obtenu ${obtenu}, attendu ${attendu}`); }
};

// Charges du propriétaire
let c = chargesProprietaire(PLAN, { prix: 300000, typeLogement: "appartement", surface: 60, loyerMarcheMensuel: 1000 });
verifier("charges appart TF", c.taxeFonciere, 1000);
verifier("charges appart copro", c.copro, 900);
verifier("charges appart entretien", c.entretien, 2400);
verifier("charges appart total", c.totalAnnuel, 4300);
verifier("charges appart mensuel", c.totalMensuel, 358.33);
verifier("charges source marché", c.sourceLoyer, "marche");
c = chargesProprietaire(PLAN, { prix: 300000, typeLogement: "maison", surface: 100, loyerMarcheMensuel: 1200 });
verifier("charges maison TF", c.taxeFonciere, 1200);
verifier("charges maison copro", c.copro, 0);
verifier("charges maison entretien", c.entretien, 3000);
verifier("charges maison total", c.totalAnnuel, 4200);
c = chargesProprietaire(PLAN, { prix: 300000 });
verifier("loyer par défaut", c.loyerMarcheRetenu, 1000);
verifier("source défaut", c.sourceLoyer, "defaut");
verifier("surface par défaut", c.copro, 900);
c = chargesProprietaire(PLAN, { prix: 300000, typeLogement: "appartement", surface: 60, loyerMarcheMensuel: 1000, chargesCoproMensuelles: 100 });
verifier("copro saisie", c.copro, 1200);

// PTZ
let z = pretTauxZero(PLAN, { coutOperation: 300000, pretTotal: 250000, zone: "A", tranche: 1, typeOperation: "collectifNeuf", personnes: 2 });
verifier("ptz éligible", z.eligible, true);
verifier("ptz plafond", z.plafondOperation, 225000);
verifier("ptz quotité", z.quotite, 50);
verifier("ptz montant", z.montant, 112500);
verifier("ptz différé", z.differe, 10);
verifier("ptz remboursement", z.remboursement, 15);
verifier("ptz mensualité", z.mensualiteRemboursement, 625);
z = pretTauxZero(PLAN, { coutOperation: 300000, pretTotal: 200000, zone: "A", tranche: 1, typeOperation: "collectifNeuf", personnes: 2 });
verifier("ptz plafonné au prêt/2", z.montant, 100000);
z = pretTauxZero(PLAN, { coutOperation: 200000, pretTotal: 150000, zone: "A", tranche: 1, typeOperation: "ancienTravaux", personnes: 1, travauxPctCout: 30 });
verifier("ptz ancien zone A", z.eligible, false);
verifier("ptz ancien zone A raison", z.raisons.some((r) => /zone/i.test(r)), true);
z = pretTauxZero(PLAN, { coutOperation: 120000, pretTotal: 120000, zone: "C", tranche: 2, typeOperation: "ancienTravaux", personnes: 1, travauxPctCout: 30 });
verifier("ptz ancien C éligible", z.eligible, true);
verifier("ptz ancien C plafond", z.plafondOperation, 100000);
verifier("ptz ancien C montant", z.montant, 40000);
z = pretTauxZero(PLAN, { coutOperation: 120000, pretTotal: 120000, zone: "C", tranche: 2, typeOperation: "ancienTravaux", personnes: 1, travauxPctCout: 10 });
verifier("ptz travaux insuffisants", z.eligible, false);
z = pretTauxZero(PLAN, { coutOperation: 300000, pretTotal: 250000, zone: "A", tranche: 5, typeOperation: "collectifNeuf", personnes: 2 });
verifier("ptz tranche 5", z.eligible, false);
z = pretTauxZero(PLAN, { coutOperation: 300000, pretTotal: 250000, zone: "Abis", tranche: 1, typeOperation: "collectifNeuf" });
verifier("ptz Abis = A", z.plafondOperation, 150000);

// Lissage du PTZ
const i = 0.035 / 12, act = (k) => (1 - Math.pow(1 + i, -k)) / i;
let L = lisserPTZ({ pretBancaire: 137500, tauxAnnuel: 3.5, dureeMois: 300, ptz: 112500, differeMois: 120, remboursementMois: 180 });
verifier("lissage M", L.mensualiteLissee, 996.97);
verifier("lissage possible", L.lissageImpossible, false);
let pvBanque = 0, sommePtz = 0, ecartMax = 0;
for (let m = 1; m <= 300; m++) {
  pvBanque += L.bancaireParMois(m) * Math.pow(1 + i, -m);
  sommePtz += L.ptzParMois(m);
  ecartMax = Math.max(ecartMax, Math.abs(L.bancaireParMois(m) + L.ptzParMois(m) - L.mensualiteLissee));
}
verifier("lissage valeur actualisée banque", pvBanque, 137500, 0.5);
verifier("lissage somme PTZ", sommePtz, 112500, 0.5);
verifier("lissage total constant", ecartMax, 0, 0.001);
verifier("lissage mensualité annuelle", L.mensualitesAnnuelles[0], L.mensualiteLissee, 0.01);
verifier("lissage restant dû début", L.restantDu(-1), 250000, 0.5);
verifier("lissage restant dû fin", L.restantDu(24), 0, 0.5);
L = lisserPTZ({ pretBancaire: 250000, tauxAnnuel: 3.5, dureeMois: 300, ptz: 0, differeMois: 0, remboursementMois: 0 });
verifier("sans PTZ annuité", L.mensualiteLissee, 1251.6, 0.5);
verifier("sans PTZ = locatif.js", L.mensualiteLissee, mensualitePret(250000, 3.5, 25), 0.01);

// Financement sans PTZ : même sortie qu'avant, plus mensualites et ptz null
for (const [prix, type, age, salaire, autres] of [[320000, "ancien", 30, 4000, 0], [250000, "neuf", 40, 5000, 300], [500000, "ancien", 30, 6000, 0]]) {
  const f = financement(PLAN, prix, type, age, salaire, autres);
  verifier(`financement ptz null (${prix})`, f.ptz, null);
  verifier(`financement mensualites (${prix})`, f.mensualites.length, f.duree, 0);
}
// Financement avec PTZ
{
  const sans = financement(PLAN, 300000, "neuf", 30, 6000, 0);
  const avec = financement(PLAN, 300000, "neuf", 30, 6000, 0, { zone: "B1", tranche: 2, typeOperation: "collectifNeuf", personnes: 2 });
  verifier("financement ptz éligible", avec.ptz?.eligible, true);
  verifier("financement pretBancaire", avec.pretBancaire, sans.pret - avec.ptz.montant, 0.01);
  verifier("financement mensualité plus basse", avec.mensualite < sans.mensualite, true);
  verifier("financement restantDu fin", avec.restantDu(avec.mensualites.length - 1), 0, 0.5);
}

// Acheter ou louer, cas à la main
let r = acheterOuLouer(PLAN, { prix: 100000, apportInitial: 108000, mensualites: [], restantDu: () => 0, charges: { taxeFonciere: 0, copro: 0, entretien: 0 }, loyerMensuel: 500, rendement: 0, valorisation: 0, inflation: 0, horizon: 5, fraisReventePct: 0 });
verifier("AoL acheteur(1)", r.serie[1].patrimoineAcheteur, 106000);
verifier("AoL acheteur(5)", r.serie[5].patrimoineAcheteur, 130000);
verifier("AoL locataire(3)", r.serie[3].patrimoineLocataire, 108000);
verifier("AoL point mort", r.pointMort, 2, 0);
verifier("AoL recroise", r.recroise, false);
// Fiscalité du portefeuille : PFU avant 5 ans, 18,6 % ensuite (PEA)
r = acheterOuLouer(PLAN, { prix: 0, apportInitial: 10000, mensualites: [], restantDu: () => 0, charges: null, loyerMensuel: 0, rendement: 8, valorisation: 0, inflation: 0, horizon: 6, fraisReventePct: 0 });
const brut = (t) => 10000 * Math.pow(1.08, t);
verifier("AoL locataire(4) PFU", r.serie[4].patrimoineLocataire, brut(4) - (brut(4) - 10000) * PFU / 100);
verifier("AoL locataire(5) 18,6 %", r.serie[5].patrimoineLocataire, brut(5) - (brut(5) - 10000) * PRELEVEMENTS.PS_CAPITAL / 100);
// Garde-fous
r = acheterOuLouer(PLAN, { prix: 0, apportInitial: 0, mensualites: [], loyerMensuel: 0, horizon: 3 });
r = acheterOuLouer(PLAN, { prix: 100000, apportInitial: 10000, mensualites: null, restantDu: () => 0, loyerMensuel: 500, horizon: 3 });
verifier("AoL mensualites null", r.serie.every((x) => Number.isFinite(x.patrimoineAcheteur)), true);
verifier("AoL sans NaN", r.serie.every((x) => Number.isFinite(x.patrimoineAcheteur) && Number.isFinite(x.patrimoineLocataire)), true);

// Garde-fous : un crédit sans restantDu valide est une erreur, pas un 0 silencieux
const leve = (f) => { try { f(); return false; } catch { return true; } };
verifier("AoL crédit sans restantDu", leve(() => acheterOuLouer(PLAN, { prix: 100000, apportInitial: 10000, mensualites: [500], loyerMensuel: 500 })), true);
verifier("AoL restantDu NaN", leve(() => acheterOuLouer(PLAN, { prix: 100000, apportInitial: 10000, mensualites: [500], restantDu: () => NaN, loyerMensuel: 500 })), true);

// De bout en bout : même chemin que l'application (achatPourProjection puis comparaisonAchatLocation)
for (const ptz of [false, true]) {
  const profil = normaliserFoyer(PLAN, { age: 30, salaireNetMensuel: 4500, epargneMensuelle: 1500, loyerMensuel: 900, creditsMensuels: 0, placements: { livretA: 40000 }, pea: { ouvert: false, versements: 0 }, assuranceVie: {}, enfants: 0,
    projetRP: { actif: true, prix: 285000, type: "ancien", imperatif: true, horizonAnnees: 1, aideFamiliale: 0, typeLogement: "appartement", surface: 60, loyerEquivalent: 1000, ptz: { actif: ptz, zone: "C", tranche: 2, typeOperation: "ancienTravaux", personnes: 2, travauxPctCout: 30 } } });
  const C = comparaisonAchatLocation(PLAN, profil);
  const nom = `E2E${ptz ? " PTZ" : ""}`;
  verifier(`${nom} calculé`, !!C?.resultat, true);
  if (C?.resultat) {
    const d0 = C.restantDu(0), r1 = C.resultat.serie[1];
    verifier(`${nom} restantDu(0) ≤ prêt`, d0 <= C.ap.pret + 0.5, true);
    verifier(`${nom} restantDu(0) ≥ 0,9 × prêt`, d0 >= 0.9 * C.ap.pret, true);
    verifier(`${nom} acheteur(1) < locataire(1)`, r1.patrimoineAcheteur < r1.patrimoineLocataire, true);
    verifier(`${nom} point mort ≠ 1`, C.resultat.pointMort !== 1, true);
  }
}

// Frais annexes, frais de revente et point de départ t = 0
for (const ptz of [false, true]) {
  const profil = normaliserFoyer(PLAN, { age: 30, salaireNetMensuel: 4500, epargneMensuelle: 1500, loyerMensuel: 900, creditsMensuels: 0, placements: { livretA: 40000 }, pea: { ouvert: false, versements: 0 }, assuranceVie: {}, enfants: 0,
    projetRP: { actif: true, prix: 285000, type: "ancien", imperatif: true, horizonAnnees: 1, aideFamiliale: 0, typeLogement: "appartement", surface: 60, loyerEquivalent: 1000, ptz: { actif: ptz, zone: "C", tranche: 2, typeOperation: "ancienTravaux", personnes: 2, travauxPctCout: 30 } } });
  const C = comparaisonAchatLocation(PLAN, profil);
  const nom = `t=0${ptz ? " PTZ" : ""}`;
  const A = PLAN.achatRP, p0 = C.resultat.serie[0];
  verifier(`${nom} année 0`, p0.annee, 0, 0);
  verifier(`${nom} fraisAnnexes`, C.fraisAnnexes, C.ap.pret * A.fraisGarantiePctPret / 100 + A.fraisDossier, 0.01);
  verifier(`${nom} fraisNotaire`, C.fraisNotaire, C.ap.prix * A.fraisNotairePourcent.ancien / 100, 0.01);
  verifier(`${nom} acheteur = prix × 0,95 − prêt`, p0.patrimoineAcheteur, C.ap.prix * 0.95 - C.ap.pret, 1);
  verifier(`${nom} locataire = apport requis + frais annexes`, p0.patrimoineLocataire, C.ap.apportRequis + C.fraisAnnexes, 1);
}

// Invariant d'effort égal (rendement, inflation et valorisation nuls) : écart des versements = Σ(coût propriétaire − loyer)
{
  const M = Array.from({ length: 20 }, () => 1200), loyer = 900, charges = { taxeFonciere: 1200, copro: 600, entretien: 0 };
  const dette = (k) => 200000 * Math.max(0, 1 - (k + 1) / 20);
  const rr = acheterOuLouer(PLAN, { prix: 250000, apportInitial: 20000, mensualites: M, restantDu: (k) => (k < 0 ? 200000 : dette(k)), charges, loyerMensuel: loyer, rendement: 0, valorisation: 0, inflation: 0, horizon: 25 });
  let somme = 0;
  for (let k = 0; k < 25; k++) somme += 12 * ((M[k] ?? 0) + (charges.taxeFonciere + charges.copro) / 12 - loyer);
  const f = rr.serie[25];
  verifier("effort égal : Δversements = Σ(coût − loyer)", f.versementsLocataireCumules - f.versementsAcheteurCumules, somme, 1);
  verifier("effort égal : t=0 dette initiale", rr.serie[0].dette, 200000, 0.01);
}

// Le point mort ne recule jamais quand on ajoute des frais
{
  const profil = normaliserFoyer(PLAN, { age: 30, salaireNetMensuel: 4500, epargneMensuelle: 1500, loyerMensuel: 900, creditsMensuels: 0, placements: { livretA: 40000 }, pea: { ouvert: false, versements: 0 }, assuranceVie: {}, enfants: 0,
    projetRP: { actif: true, prix: 285000, type: "ancien", imperatif: true, horizonAnnees: 1, aideFamiliale: 0, typeLogement: "appartement", surface: 60, loyerEquivalent: 1000, ptz: { actif: false } } });
  const sans = structuredClone(PLAN); sans.achatRP.fraisReventePct = 0; sans.achatRP.fraisGarantiePctPret = 0; sans.achatRP.fraisDossier = 0;
  const pmSans = comparaisonAchatLocation(sans, profil).resultat.pointMort, pmAvec = comparaisonAchatLocation(PLAN, profil).resultat.pointMort;
  verifier("point mort avec frais ≥ sans frais", pmAvec === null || (pmSans !== null && pmAvec >= pmSans), true);
}

// Fiches et lexique
const ids = new Set(FICHES.map((f) => f.id));
for (const id of ["ptz", "acheter-louer", "independants"]) verifier(`fiche ${id} existe`, ids.has(id), true);
verifier("ids de fiches uniques", ids.size, FICHES.length, 0);
for (const f of FICHES.filter((x) => ["ptz", "acheter-louer", "independants"].includes(x.id))) verifier(`fiche ${f.id} complète`, !!(f.titre && f.accroche && f.role && f.essentiel?.length && f.sections?.length && f.sources?.length), true);
for (const e of LEXIQUE.filter((x) => x.fiche)) verifier(`lexique « ${e.mot} » → fiche ${e.fiche}`, ids.has(e.fiche), true);
for (const mot of ["PTZ", "Point mort", "TNS", "Madelin", "Micro-entreprise"]) verifier(`lexique « ${mot} » lié à une fiche`, !!LEXIQUE.find((e) => e.mot === mot)?.fiche, true);

// Données DVF découpées (dvf/ généré par outils/decouper-dvf.py), chargées à la demande
const lireDisque = (chemin) => Promise.resolve(JSON.parse(readFileSync(new URL(`./${chemin}`, import.meta.url), "utf-8")));
const source = JSON.parse(readFileSync(new URL("./prix-m2.json", import.meta.url), "utf-8"));
const relance = "relance python3 outils/decouper-dvf.py";
{
  const meta = await lireDisque("dvf/meta.json"), index = await lireDisque("dvf/index.json");
  const vues = new Map(); let identiques = true;
  for (const f of readdirSync(new URL("./dvf/", import.meta.url)).filter((n) => n.endsWith(".json") && !["meta.json", "index.json"].includes(n))) {
    const lignes = await lireDisque(`dvf/${f}`);
    for (const [code, l] of Object.entries(lignes)) {
      vues.set(code, (vues.get(code) ?? 0) + 1);
      if (JSON.stringify(l) !== JSON.stringify(source.communes[code]) || l[1] !== f.replace(".json", "")) identiques = false;
    }
  }
  const codes = Object.keys(source.communes);
  verifier(`dvf : chaque commune dans exactement un département (${relance})`, vues.size === codes.length && codes.every((k) => vues.get(k) === 1), true);
  verifier(`dvf : lignes identiques à la source (${relance})`, identiques, true);
  verifier(`dvf : index de même cardinalité (${relance})`, index.length, codes.length, 0);
  verifier(`dvf : index sans doublon (${relance})`, new Set(index.map((e) => e[1])).size, codes.length, 0);
  verifier(`dvf : départements identiques (${relance})`, JSON.stringify(meta.departements) === JSON.stringify(source.departements), true);
  verifier(`dvf : période et source (${relance})`, meta.periode === source.periode && meta.source === source.source, true);
  for (const d of ["57", "67", "68"]) verifier(`dvf : ${d} hors DVF`, meta.horsDvf.includes(d), true);

  reinitialiser(); definirLecteur(lireDisque);
  verifier("recherche avant chargement", chercherCommunes("paris").length, 0, 0);
  await chargerPrix();
  const paris = chercherCommunes("paris");
  verifier("chercherCommunes « paris » sans département chargé", paris.length > 0 && paris.some((r) => r.dep === "75"), true);
  const arr = paris.find((r) => r.dep === "75");
  verifier("libelleCommune sans département chargé", libelleCommune(arr.code).startsWith("Paris"), true);
  verifier("recherche par code postal sans département chargé", chercherCommunes("75008").some((r) => r.dep === "75"), true);
  verifier("departementDe via le code commune", departementDe({ codeInsee: arr.code }), "75");
  verifier("departementDe du département saisi", departementDe({ departement: "33" }), "33");

  const lieu75 = { departement: "75", codeInsee: arr.code, typeLogement: "appartement", surface: 50 };
  verifier("estimer null avant chargerDepartement", estimer(lieu75), null);
  verifier("departementCharge avant", departementCharge("75"), false);
  await chargerDepartement("75");
  verifier("departementCharge après", departementCharge("75"), true);
  const e75 = estimer(lieu75);
  verifier("estimer 75 après chargement", e75 && e75.m2 > 3000 && e75.prix > 0, true);
  verifier("chargerDepartement mémorisé", chargerDepartement("75") === chargerDepartement("75"), true);

  // Prix aberrants d'une commune (une poignée de ventes atypiques) : remplacés par ceux du département, et signalés
  const estimerA = async (codeInsee, typeLogement) => { const departement = source.communes[codeInsee][1]; await chargerDepartement(departement); return estimer({ departement, codeInsee, typeLogement, surface: 100 }); };
  for (const [code, type, nom] of [["18066", "appartement", "Civray, 50 €"], ["88062", "maison", "Blevaincourt, 130 €"], ["55179", "maison", "Erneville-aux-Bois, 16 340 €"], ["60325", "appartement", "Jaux, 18 020 €"]]) {
    const e = await estimerA(code, type), d = source.departements[source.communes[code][1]][type === "maison" ? 2 : 1];
    verifier(`prix aberrant écarté : ${nom}`, e.m2 === d && e.echelle === "departement" && e.ecarte === true, true);
  }
  for (const [code, type, nom] of [["18066", "maison", "Civray"], ["83119", "maison", "Saint-Tropez"], ["06121", "maison", "Saint-Jean-Cap-Ferrat"], ["73304", "maison", "Val-d'Isère"], ["73227", "maison", "Courchevel"], ["06162", "appartement", "La Brigue"]]) {
    const e = await estimerA(code, type);
    verifier(`prix gardé : ${nom}`, e.m2 === source.communes[code][type === "maison" ? 3 : 2] && e.echelle === "commune" && !e.ecarte, true);
  }
  const ecartes = Object.values(source.communes).flatMap((c) => ["appartement", "maison"].filter((t) => prixAberrant(c, source.departements[c[1]], t)));
  verifier("prix aberrants : une poignée, pas une règle qui efface des communes", ecartes.length, 13, 0);

  const c67 = Object.entries(source.communes).find(([, l]) => l[1] === "67" && l[5]);
  const lieu67 = { departement: "67", codeInsee: c67[0], typeLogement: "appartement", surface: 60 };
  verifier("estimer 67 : horsDvf", estimer(lieu67)?.horsDvf === true && estimer(lieu67).introuvable === true, true);
  await chargerDepartement("67");
  verifier("estimer 67 après chargement : horsDvf", estimer(lieu67)?.horsDvf, true);
  const l67 = estimerLoyer(lieu67);
  verifier("estimerLoyer 67 : loyer de la commune", l67 && l67.m2 > 0 && l67.echelle !== "departement", true);

  // Échec réseau : nouvel essai possible
  reinitialiser(); let pannes = 0;
  definirLecteur((c) => (c === "dvf/33.json" && pannes++ === 0 ? Promise.reject(new Error("HTTP 500")) : lireDisque(c)));
  await chargerPrix();
  let echec = false; await chargerDepartement("33").catch(() => { echec = true; });
  verifier("échec de chargement signalé", echec, true);
  await chargerDepartement("33");
  verifier("nouvel essai après échec", departementCharge("33"), true);
  reinitialiser();
}

// ---------------------------------------------------------------------
// Caractérisation de locatif.js : fige le comportement actuel avant le déplacement
// des constantes vers fiscalite/2026.js. Ces valeurs ne doivent pas changer lors
// d'un refactor ; une évolution des règles fiscales se fait dans un commit dédié.
// Les montants dépendent des taux de PRELEVEMENTS (PS 17,2 % foncier et PV immo, IR PV immo 19 %, PS capital 18,6 %).
{
  // impotLocatif : un même jeu d'entrées dans les quatre régimes (TMI 30 % + prélèvements sociaux : 47,2 % en vide, 48,6 % en meublé)
  const E = { loyers: 12000, charges: 2000, interets: 3000, tmi: 30, amortissement: 6000 };
  let r = impotLocatif({ regime: "micro", ...E });
  verifier("loc micro imposable (abattement 30 %)", r.imposable, 8400, 0.01);
  verifier("loc micro impôt", r.impot, 3964.8, 0.01);
  r = impotLocatif({ regime: "reel", ...E });
  verifier("loc réel imposable (loyers − charges − intérêts)", r.imposable, 7000, 0.01);
  verifier("loc réel impôt", r.impot, 3304, 0.01);
  r = impotLocatif({ regime: "lmnp-micro", ...E });
  verifier("loc LMNP micro imposable (abattement 50 %)", r.imposable, 6000, 0.01);
  verifier("loc LMNP micro impôt", r.impot, 2916, 0.01);
  r = impotLocatif({ regime: "lmnp-reel", ...E });
  verifier("loc LMNP réel imposable (− amortissement)", r.imposable, 1000, 0.01);
  verifier("loc LMNP réel impôt", r.impot, 486, 0.01);
  // Depuis la règle du déficit foncier : 1 000 € de déficit hors intérêts imputés sur le revenu global (économie au taux marginal)
  r = impotLocatif({ regime: "reel", loyers: 4000, charges: 3000, interets: 2000, tmi: 30 });
  verifier("loc réel déficitaire ramené à 0", r.imposable, 0, 0);
  verifier("loc réel déficitaire : économie de 1 000 × 30 %", r.impot, -300, 0.01);
  r = impotLocatif({ loyers: 10000, charges: 0, interets: 0, tmi: 11, ps: 18.6 });
  verifier("loc régime par défaut = micro", r.imposable, 7000, 0.01);
  verifier("loc ps personnalisé", r.impot, 2072, 0.01);

  // impotPlusValue : achat 200 000 €, vente 300 000 €, selon la durée de détention
  // Vérifications manuelles (art. 150 VB II 4° et 4° bis, 150 VC, 200 B du CGI ; PS 17,2 %) :
  //  - 3 ans : forfait 7,5 % seul → PV 85 000 ; aucun abattement → 85 000 × (19 % + 17,2 %) = 30 770
  //  - 10 ans : forfaits 7,5 % + 15 % → PV 55 000 ; IR −30 % (6 × 5), PS −8,25 % (1,65 × 5)
  //    → 55 000 × 0,70 × 19 % + 55 000 × 0,9175 × 17,2 % = 7 315 + 8 679,55 = 15 994,55
  //  - 22 ans : IR exonéré (96 % + 4 %), PS −28 % (26,4 % + 1,60 %) → 55 000 × 0,72 × 17,2 % = 6 811,20
  // Surtaxe des plus-values > 50 000 € (art. 1609 nonies G), sur la plus-value imposable à l'IR, comprise depuis son ajout :
  //  - 3 ans : base 85 000 → 2 % = 1 700 → 30 770 + 1 700 = 32 470
  //  - 5 ans pile : pas encore « plus de cinq ans », donc sans le forfait travaux de 15 % → comme à 3 ans
  //  - 6 ans : base 55 000 × 0,94 = 51 700 → 1 034 − 8 300 / 20 = 619 → 19 126,91 + 619 = 19 745,91
  //  - 10 ans et plus : base ≤ 38 500, sous le seuil → inchangé
  const PV = { 3: 32470, 5: 32470, 6: 19745.91, 10: 15994.55, 21: 7380.56, 22: 6811.2, 23: 5959.8, 29: 851.4, 30: 0 };
  for (const [n, attendu] of Object.entries(PV)) verifier(`PV immo ${n} ans`, impotPlusValue(200000, 300000, Number(n)), attendu, 0.01);
  // PV 105 000 (55 000 + 50 000 réintégrés), base IR 73 500 → surtaxe 2 % = 1 470 → 30 535,05 + 1 470
  verifier("PV immo amortissements LMNP réintégrés", impotPlusValue(200000, 300000, 10, 50000), 32005.05, 0.01);
  verifier("PV immo moins-value → 0", impotPlusValue(200000, 180000, 10), 0, 0);

  // analyseLocatif sur un projet simple ; plan figé ici pour ne pas dépendre des hypothèses de plan.js
  const PLAN_LOC = { achatRP: { tauxCredit: 3.5, fraisNotairePourcent: { ancien: 8, neuf: 3 }, tauxAssuranceEmprunteur: 0.3 }, hypotheses: { inflation: 2, valorisationImmobiliere: 2, rendements: { bourse: 8 } } };
  // TMI saisie 30 % (sans salaire, le taux marginal calculé est 0 : la saisie l'emporte)
  const profilProjet = (regime) => ({ age: 40, tmi: 30, tmiEstimee: false, enfants: 0, projetLocatif: { actif: true, age: 40, prix: 200000, type: "ancien", travaux: 0, apport: 20000, duree: 20, loyer: 900, charges: 1500, vacance: 1, regime } });
  let pr = projetLocatifDe(PLAN_LOC, profilProjet("micro"));
  verifier("projet micro taux d'impôt", pr.impot.taux, 30, 0);
  verifier("projet micro mensualité (assurance comprise)", pr.mensualite, 1185.72, 0.01);
  let an = analyseLocatif(PLAN_LOC, pr, 20);
  verifier("analyse micro TRI", an.tri, 0.0407905, 1e-6);
  verifier("analyse micro TRI PEA", an.triPEA, 0.0704269, 1e-6);
  verifier("analyse micro valeur de revente", an.vente, 297189.48, 0.01);
  verifier("analyse micro dette restante", an.dette, 0, 0.01);
  verifier("analyse micro impôt PV", an.impotPV, 7746.48, 0.01);
  verifier("analyse micro final", an.final, 289442.99, 0.01);
  verifier("analyse micro effort total", an.effortTotal, 179950.87, 0.01);
  verifier("analyse micro cash-flow 1re année", an.cashflow1, -9099.61, 0.01);
  verifier("analyse micro PEA net", an.peaNet, 418442.15, 0.01);
  // Depuis les amortissements différés (art. 39 C II) : l'amortissement non déduit des premières années (5 667 € par an,
  // plus que le résultat) n'est plus perdu, il est reporté ; l'impôt reste nul jusqu'à l'année 17 au lieu de 9, d'où un
  // TRI plus élevé et un effort plus faible. Les 20 dotations (113 333 €) sont toutes déduites avant la revente :
  // l'impôt sur la plus-value ne change pas. Prélèvements sociaux du meublé à 18,6 % : + 1,4 % des loyers imposables (195 €).
  pr = projetLocatifDe(PLAN_LOC, profilProjet("lmnp-reel"));
  verifier("projet LMNP réel 1re année imposable", pr.anneeImposable, 17, 0);
  an = analyseLocatif(PLAN_LOC, pr, 20);
  verifier("analyse LMNP réel TRI", an.tri, 0.0714177, 1e-6);
  verifier("analyse LMNP réel TRI PEA", an.triPEA, 0.0706781, 1e-6);
  verifier("analyse LMNP réel amortissements réintégrés (20 × 5 666,67)", an.amortissementsReintegres, 113333.33, 0.01);
  verifier("analyse LMNP réel impôt PV (amortissements réintégrés)", an.impotPV, 24568.55, 0.01);
  verifier("analyse LMNP réel final", an.final, 272620.93, 0.01);
  verifier("analyse LMNP réel effort total", an.effortTotal, 107255.58, 0.01);
  verifier("analyse LMNP réel cash-flow 1re année", an.cashflow1, -5828.65, 0.01);
  verifier("analyse LMNP réel PEA net", an.peaNet, 269856.52, 0.01);
  verifier("analyse sans projet", analyseLocatif(PLAN_LOC, null), null);

  // fluxLocatif : seuil du micro-foncier (15 000 € de loyers annuels)
  const loue = (loyer) => ({ age: 40, tmi: 30, tmiEstimee: false, enfants: 0, proprietaire: true, logement: { usage: "loue", part: 100, valeur: 200000, creditRestant: 0, loyerPercu: loyer, chargesAn: 1000, regime: "micro" } });
  verifier("flux micro 15 120 €/an dépasse le seuil", fluxLocatif(PLAN_LOC, loue(1260)).microDepasse, true);
  verifier("flux micro 15 000 €/an pile : pas de dépassement", fluxLocatif(PLAN_LOC, loue(1250)).microDepasse, false);
  verifier("flux micro 14 400 €/an sous le seuil", fluxLocatif(PLAN_LOC, loue(1200)).microDepasse, false);
  verifier("flux micro impôt", fluxLocatif(PLAN_LOC, loue(1200)).impot, 4757.76, 0.01);

  // Règle : micro-foncier réservé aux foyers dont les loyers bruts annuels ne dépassent pas 15 000 € (art. 32 CGI) ;
  // au-delà, le régime réel s'applique d'office (charges et intérêts déduits, pas d'abattement de 30 %).
  r = impotLocatif({ regime: "micro", loyers: 16000, charges: 2000, interets: 3000, tmi: 30 });
  verifier("micro > 15 000 € : régime réel appliqué", r.regime, "reel");
  verifier("micro > 15 000 € : bascule signalée", r.bascule, true);
  verifier("micro > 15 000 € : imposable au réel (16 000 − 2 000 − 3 000)", r.imposable, 11000, 0.01);
  verifier("micro > 15 000 € : impôt au réel (11 000 × 47,2 %)", r.impot, 5192, 0.01);
  r = impotLocatif({ regime: "micro", loyers: 15000, charges: 2000, interets: 3000, tmi: 30 });
  verifier("micro à 15 000 € pile : reste au micro", r.regime, "micro");
  verifier("micro à 15 000 € pile : abattement de 30 %", r.imposable, 10500, 0.01);
  // Le seuil porte sur tous les loyers nus du foyer (loyersFoyer), pas sur un seul bien
  r = impotLocatif({ regime: "micro", loyers: 9000, loyersFoyer: 18000, charges: 1000, interets: 0, tmi: 30 });
  verifier("micro, foyer > 15 000 € : réel pour ce bien", r.regime, "reel");
  verifier("micro, foyer > 15 000 € : imposable au réel", r.imposable, 8000, 0.01);
  // Bien loué à 1 260 €/mois (15 120 €/an), 1 000 € de charges, sans crédit : au réel → 14 120 × 47,2 % = 6 664,64
  verifier("flux micro > seuil : impôt calculé au réel", fluxLocatif(PLAN_LOC, loue(1260)).impot, 6664.64, 0.01);
  verifier("flux micro > seuil : régime appliqué", fluxLocatif(PLAN_LOC, loue(1260)).regime, "reel");
  verifier("flux micro sous le seuil : régime choisi conservé", fluxLocatif(PLAN_LOC, loue(1200)).regime, "micro");
  // Bien loué 900 €/mois (10 800 €) + projet locatif nu acheté cette année (900 × 11 = 9 900 €) : 20 700 € pour le foyer
  const deuxBiens = { ...loue(900), projetLocatif: { ...profilProjet("micro").projetLocatif } };
  verifier("foyer de deux biens nus > seuil : bien loué au réel", fluxLocatif(PLAN_LOC, deuxBiens).regime, "reel");
  pr = projetLocatifDe(PLAN_LOC, deuxBiens);
  verifier("foyer de deux biens nus > seuil : projet au réel dès la 1re année", pr.flux(0).regime, "reel");
  verifier("foyer de deux biens nus > seuil : 1re année de bascule", pr.anneeBasculeReel, 0);
  // Projet seul sous le seuil : 9 900 €/an la 1re année, relevés de 2 % par an → 15 000 € dépassés la 22e année (k = 21)
  pr = projetLocatifDe(PLAN_LOC, profilProjet("micro"));
  verifier("projet seul : micro la 1re année", pr.flux(0).regime, "micro");
  verifier("projet seul : bascule au réel quand l'inflation fait passer le seuil", pr.anneeBasculeReel, 21);
  // Un meublé n'entre pas dans le seuil du micro-foncier (revenus BIC, pas fonciers)
  const nuEtMeuble = { ...loue(900), projetLocatif: { ...profilProjet("lmnp-micro").projetLocatif } };
  verifier("meublé hors du seuil du micro-foncier", fluxLocatif(PLAN_LOC, nuEtMeuble).regime, "micro");

  // Règle : micro-BIC selon le type de meublé, revenus 2026 (art. 50-0 CGI, loi n° 2024-1039 du 19/11/2024) :
  // longue durée et tourisme classé 50 % jusqu'à 83 600 € ; tourisme non classé 30 % jusqu'à 15 000 € ; abattement d'au moins 305 €.
  // Au-delà du plafond, régime réel (amortissement compris).
  const M = { regime: "lmnp-micro", loyers: 12000, charges: 2000, interets: 3000, tmi: 30, amortissement: 6000 };
  verifier("micro-BIC longue durée par défaut : 50 %", impotLocatif(M).imposable, 6000, 0.01);
  verifier("micro-BIC tourisme classé : 50 %", impotLocatif({ ...M, typeMeuble: "tourismeClasse" }).imposable, 6000, 0.01);
  verifier("micro-BIC tourisme non classé : 30 %", impotLocatif({ ...M, typeMeuble: "tourismeNonClasse" }).imposable, 8400, 0.01);
  verifier("micro-BIC tourisme non classé : impôt", impotLocatif({ ...M, typeMeuble: "tourismeNonClasse" }).impot, 4082.4, 0.01);
  r = impotLocatif({ ...M, loyers: 16000, typeMeuble: "tourismeNonClasse" });
  verifier("tourisme non classé > 15 000 € : réel LMNP", r.regime, "lmnp-reel");
  verifier("tourisme non classé > 15 000 € : bascule signalée", r.bascule, true);
  verifier("tourisme non classé > 15 000 € : imposable au réel (16 000 − 2 000 − 3 000 − 6 000)", r.imposable, 5000, 0.01);
  verifier("tourisme non classé à 15 000 € pile : micro", impotLocatif({ ...M, loyers: 15000, typeMeuble: "tourismeNonClasse" }).regime, "lmnp-micro");
  verifier("longue durée à 83 600 € pile : micro", impotLocatif({ ...M, loyers: 83600 }).regime, "lmnp-micro");
  verifier("longue durée > 83 600 € : réel LMNP", impotLocatif({ ...M, loyers: 83601 }).regime, "lmnp-reel");
  verifier("tourisme classé > 83 600 € : réel LMNP", impotLocatif({ ...M, loyers: 85000, typeMeuble: "tourismeClasse" }).regime, "lmnp-reel");
  verifier("meublés du foyer > 83 600 € : réel pour ce bien", impotLocatif({ ...M, loyers: 40000, loyersFoyer: 85000 }).regime, "lmnp-reel");
  verifier("abattement minimum de 305 € (500 € de loyers → 195 €)", impotLocatif({ ...M, loyers: 500 }).imposable, 195, 0.01);
  verifier("abattement minimum : jamais négatif", impotLocatif({ ...M, loyers: 200 }).imposable, 0, 0);
  verifier("le type de meublé ne change rien à la location vide", impotLocatif({ ...M, regime: "micro", typeMeuble: "tourismeNonClasse" }).imposable, 8400, 0.01);
  // Bien loué meublé de tourisme non classé, 1 000 € de charges, valeur 200 000 € (amortissement 200 000 × 85 % / 30)
  const meuble = (loyer, typeMeuble) => { const p = loue(loyer); p.logement = { ...p.logement, regime: "lmnp-micro", typeMeuble }; return p; };
  verifier("flux non classé 12 000 €/an : impôt micro 30 %", fluxLocatif(PLAN_LOC, meuble(1000, "tourismeNonClasse")).impot, 4082.4, 0.01);
  let fm = fluxLocatif(PLAN_LOC, meuble(1300, "tourismeNonClasse"));
  verifier("flux non classé 15 600 €/an : réel LMNP", fm.regime, "lmnp-reel");
  verifier("flux non classé 15 600 €/an : bascule signalée", fm.microDepasse, true);
  verifier("flux non classé 15 600 €/an : amortissement déduit (15 600 − 1 000 − 5 666,67)", fm.imposable, 8933.33, 0.01);
  verifier("flux non classé : plafond affiché", fm.seuilMicro, 15000);
  verifier("flux longue durée 15 600 €/an : reste au micro", fluxLocatif(PLAN_LOC, meuble(1300, "longueDuree")).regime, "lmnp-micro");
  // Tolérance du micro-BIC (art. 50-0, 1 ; FAQ LMNP impots.gouv 03/2026) : le réel n'est imposé qu'après deux années civiles
  // consécutives de dépassement (le régime de l'année N dépend des recettes de N−1 et N−2). Appelé sans historique,
  // impotLocatif suppose des loyers stables (années passées égales à l'année courante).
  verifier("micro-BIC : un seul dépassement l'an dernier → micro", impotLocatif({ ...M, loyers: 16000, typeMeuble: "tourismeNonClasse", anterieurs: [{ loyersFoyer: 16000 }, { loyersFoyer: 14000 }] }).regime, "lmnp-micro");
  verifier("micro-BIC : deux dépassements consécutifs → réel", impotLocatif({ ...M, loyers: 14000, typeMeuble: "tourismeNonClasse", anterieurs: [{ loyersFoyer: 16000 }, { loyersFoyer: 16000 }] }).regime, "lmnp-reel");
  verifier("micro-foncier : apprécié sur l'année même, sans tolérance", impotLocatif({ regime: "micro", loyers: 16000, charges: 0, interets: 0, tmi: 30, anterieurs: [{ loyersFoyer: 0 }, { loyersFoyer: 0 }] }).regime, "reel");
  // Projet meublé de tourisme non classé à 1 500 €/mois (16 500 €/an) : pas de recettes avant l'achat, donc micro les deux
  // premières années, réel LMNP à partir de la 3e (k = 2), amortissement compris seulement à partir de là
  const projetMeuble = (regime, typeMeuble) => { const p = profilProjet(regime); p.projetLocatif = { ...p.projetLocatif, loyer: 1500, typeMeuble }; return p; };
  pr = projetLocatifDe(PLAN_LOC, projetMeuble("lmnp-micro", "tourismeNonClasse"));
  verifier("projet non classé > 15 000 € : micro la 1re année", pr.flux(0).regime, "lmnp-micro");
  verifier("projet non classé > 15 000 € : micro la 2e année", pr.flux(1).regime, "lmnp-micro");
  verifier("projet non classé > 15 000 € : réel LMNP la 3e année", pr.flux(2).regime, "lmnp-reel");
  verifier("projet non classé > 15 000 € : 1re année de bascule", pr.anneeBasculeReel, 2, 0);
  verifier("projet non classé : plafond affiché", pr.seuilMicro, 15000);
  verifier("projet basculé : pas d'amortissement au micro", pr.flux(1).amortissement, 0, 0);
  verifier("projet basculé : amortissement au réel", pr.flux(2).amortissement, 200000 * 0.85 / 30, 0.01);
  // Bien déjà loué en non classé à 14 400 €/an, relevés de 2 % : 15 000 € dépassés en année 3 (15 281 €), réel en année 5
  const meubleInfl = meuble(1200, "tourismeNonClasse");
  verifier("bien loué : 1er dépassement en année 3, encore micro en année 4", fluxLocatif(PLAN_LOC, meubleInfl, 4).regime, "lmnp-micro");
  verifier("bien loué : deux années de dépassement, réel en année 5", fluxLocatif(PLAN_LOC, meubleInfl, 5).regime, "lmnp-reel");
  pr = projetLocatifDe(PLAN_LOC, projetMeuble("lmnp-micro", "longueDuree"));
  verifier("projet longue durée 16 500 €/an : micro", pr.flux(0).regime, "lmnp-micro");
  // Règle : surtaxe sur les plus-values immobilières imposables > 50 000 € (art. 1609 nonies G CGI), de 2 % à 6 %,
  // lissée sur les 10 000 premiers euros de chaque tranche ; seuil apprécié par cédant (BOI-RFPI-TPVIE-20).
  // Le barème légal saute de 0 à environ 500 € juste au-dessus de 50 000 € (2 % × 50 001 − 9 999 / 20) ; le lissage
  // assure la continuité aux seuils suivants seulement.
  const ST = { 50000: 0, 50001: 500.07, 55000: 850, 60000: 1200, 100000: 2000, 105000: 2650, 110000: 3300, 155000: 5450, 160000: 6400, 205000: 9250, 210000: 10500, 255000: 14050, 260000: 15600, 300000: 18000 };
  for (const [base, attendu] of Object.entries(ST)) verifier(`surtaxe sur ${base} €`, surtaxePlusValue(Number(base)), attendu, 0.01);
  verifier("surtaxe : rien sur une moins-value", surtaxePlusValue(-1000), 0, 0);
  // Continuité : pas de saut de plus d'un euro au passage de chaque seuil, sauf l'entrée dans la taxe à 50 000 €
  for (const L of [60000, 100000, 110000, 150000, 160000, 200000, 210000, 250000, 260000])
    verifier(`surtaxe continue à ${L} €`, Math.abs(surtaxePlusValue(L + 1) - surtaxePlusValue(L)) <= 1, true);
  let d = plusValueImmo(200000, 300000, 3);
  verifier("détail PV : plus-value brute", d.pv, 85000, 0.01);
  verifier("détail PV : base IR", d.baseIR, 85000, 0.01);
  verifier("détail PV : surtaxe", d.surtaxe, 1700, 0.01);
  verifier("détail PV : total = IR + PS + surtaxe", d.total, d.ir + d.ps + d.surtaxe, 1e-9);
  verifier("détail PV : impotPlusValue en est le total", impotPlusValue(200000, 300000, 3), d.total, 1e-9);
  // Deux cédants (couple marié ou pacsé, moitié chacun) : 42 500 € chacun, sous le seuil
  verifier("deux cédants à 85 000 € : pas de surtaxe", plusValueImmo(200000, 300000, 3, 0, 2).surtaxe, 0, 0);
  // 130 000 € de base → 65 000 € chacun → 2 × 1 300
  verifier("deux cédants à 130 000 € : surtaxe de chacun additionnée", plusValueImmo(100000, 237500, 3, 0, 2).surtaxe, 2600, 0.01);
  verifier("un cédant à 130 000 € : 3 % de 130 000", plusValueImmo(100000, 237500, 3).surtaxe, 3900, 0.01);
  // Projet : un couple marié ou pacsé est compté comme deux cédants, des concubins ou une personne seule comme un
  verifier("projet d'une personne seule : un cédant", projetLocatifDe(PLAN_LOC, profilProjet("micro")).cedants, 1);
  verifier("projet d'un couple marié : deux cédants", projetLocatifDe(PLAN_LOC, { ...profilProjet("micro"), couple: true, marie: true }).cedants, 2);
  verifier("projet de concubins : un cédant", projetLocatifDe(PLAN_LOC, { ...profilProjet("micro"), couple: true, marie: false }).cedants, 1);
  // Revente rapide d'un projet très valorisé : la surtaxe entre dans l'impôt sur la plus-value et dans le TRI
  const PLAN_FORT = { ...PLAN_LOC, hypotheses: { ...PLAN_LOC.hypotheses, valorisationImmobiliere: 10 } };
  pr = projetLocatifDe(PLAN_FORT, profilProjet("micro"));
  an = analyseLocatif(PLAN_FORT, pr, 5);
  d = plusValueImmo(pr.prix, an.vente, 5);
  verifier("analyse : surtaxe présente sur une forte plus-value", d.surtaxe > 0, true);
  verifier("analyse : impôt PV avec surtaxe", an.impotPV, d.total, 0.01);
  verifier("analyse : surtaxe exposée", an.surtaxePV, d.surtaxe, 0.01);

  // Règle : déficit foncier (art. 156 I 3° CGI). Les loyers absorbent d'abord les intérêts d'emprunt ; la part du déficit
  // venant des autres charges s'impute sur le revenu global dans la limite de 10 700 € par an (économie au taux marginal,
  // sans prélèvements sociaux) ; la part venant des intérêts et l'excédent se reportent sur les revenus fonciers des 10 années suivantes.
  r = impotLocatif({ regime: "reel", loyers: 3000, charges: 5000, interets: 4000, tmi: 30 });
  verifier("déficit : part des intérêts reportée (4 000 − 3 000)", r.deficitReportable, 1000, 0.01);
  verifier("déficit : autres charges sur le revenu global", r.deficitGlobal, 5000, 0.01);
  verifier("déficit : économie 5 000 × 30 %", r.economieDeficit, 1500, 0.01);
  verifier("déficit : impôt négatif (gain)", r.impot, -1500, 0.01);
  r = impotLocatif({ regime: "reel", loyers: 10000, charges: 25000, interets: 2000, tmi: 41 });
  verifier("déficit plafonné à 10 700 €", r.deficitGlobal, 10700, 0.01);
  verifier("déficit : excédent reporté (17 000 − 10 700)", r.deficitReportable, 6300, 0.01);
  verifier("déficit : économie 10 700 × 41 %", r.impot, -4387, 0.01);
  r = impotLocatif({ regime: "reel", loyers: 12000, charges: 2000, interets: 3000, tmi: 30, reportDisponible: 4000 });
  verifier("report imputé sur un revenu foncier positif", r.imposable, 3000, 0.01);
  verifier("report utilisé", r.reportUtilise, 4000, 0.01);
  verifier("report : impôt 3 000 × 47,2 %", r.impot, 1416, 0.01);
  r = impotLocatif({ regime: "reel", loyers: 12000, charges: 2000, interets: 3000, tmi: 30, reportDisponible: 10000 });
  verifier("report plus grand que le revenu : imposable nul", r.imposable, 0, 0);
  verifier("report plus grand que le revenu : seule la part utile est consommée", r.reportUtilise, 7000, 0.01);
  verifier("pas de déficit au micro-foncier", impotLocatif({ regime: "micro", loyers: 4000, charges: 9000, interets: 0, tmi: 30 }).deficitGlobal, 0, 0);
  verifier("pas de déficit foncier en LMNP", impotLocatif({ regime: "lmnp-reel", loyers: 4000, charges: 9000, interets: 0, tmi: 30 }).impot, 0, 0);
  // Suite pluriannuelle : un déficit de 1 000 € (intérêts) en année 0 reste reportable jusqu'à l'année 10 incluse
  const annee = (loyers, charges, interets) => ({ regime: "reel", loyers, charges, interets });
  const suite = (positifEn) => suiteDeficitsFonciers((k) => (k === 0 ? annee(0, 0, 1000) : k === positifEn ? annee(5000, 0, 0) : annee(1000, 1000, 0)));
  verifier("suite : report disponible l'année suivante", suite(10)(1).reportDisponible, 1000, 0.01);
  verifier("suite : report encore utilisable la 10e année", suite(10)(10).reportUtilise, 1000, 0.01);
  verifier("suite : report expiré la 11e année", suite(11)(11).reportDisponible, 0, 0);
  // Les déficits s'imputent du plus ancien au plus récent
  const s2 = suiteDeficitsFonciers((k) => (k < 2 ? annee(0, 0, 1000) : k === 10 ? annee(1500, 0, 0) : annee(1000, 1000, 0)));
  verifier("suite : deux reports cumulés", s2(2).reportDisponible, 2000, 0.01);
  verifier("suite : 1 500 € imputés, 500 € restent", s2(11).reportDisponible, 500, 0.01);
  verifier("suite : le reste (de l'année 1) expire après l'année 11", s2(12).reportDisponible, 0, 0);
  // Projet au réel dont les intérêts dépassent les loyers la 1re année : charges sur le revenu global, intérêts reportés
  const projetDeficit = () => { const p = profilProjet("reel"); p.projetLocatif = { ...p.projetLocatif, loyer: 500 }; return p; };
  pr = projetLocatifDe(PLAN_LOC, projetDeficit());
  const f0 = pr.flux(0);
  verifier("projet en déficit : intérêts > loyers la 1re année", f0.interets > f0.loyers, true);
  verifier("projet en déficit : charges imputées sur le revenu global", f0.deficitGlobal, f0.charges, 0.01);
  verifier("projet en déficit : économie au taux marginal (30 %)", f0.impot, -0.3 * f0.charges, 0.01);
  verifier("projet en déficit : intérêts non couverts reportés", pr.flux(1).reportDisponible, f0.interets - f0.loyers, 0.01);
  verifier("projet en déficit : cash-flow amélioré par l'économie", f0.cashflow, f0.loyers - f0.charges - f0.paye + 0.3 * f0.charges, 0.01);
  const anDef = analyseLocatif(PLAN_LOC, pr, 20);
  verifier("projet en déficit : cash-flow de l'analyse cohérent", anDef.cashflow1, f0.cashflow, 0.01);
  // Bien loué au réel en déficit : économie la 1re année, sans crédit (charges 6 000 > loyers 4 800)
  const loueReel = { ...loue(400), logement: { ...loue(400).logement, regime: "reel", chargesAn: 6000 } };
  fm = fluxLocatif(PLAN_LOC, loueReel);
  verifier("bien loué en déficit : 1 200 € sur le revenu global", fm.deficitGlobal, 1200, 0.01);
  verifier("bien loué en déficit : économie 1 200 × 30 %", fm.impot, -360, 0.01);
  const loueDef = { ...loue(400), logement: { ...loue(400).logement, regime: "reel", chargesAn: 1000, creditRestant: 150000, finCredit: new Date().getFullYear() + 20, mensualite: 900 } };
  const fl0 = fluxLocatif(PLAN_LOC, loueDef, 0), fl1 = fluxLocatif(PLAN_LOC, loueDef, 1);
  verifier("bien loué : intérêts non couverts reportés l'année suivante", fl1.reportDisponible, Math.max(0, fl0.interets - fl0.loyers), 0.01);

  // Règle : LMNP au réel. L'amortissement ne peut ni créer ni augmenter un déficit (art. 39 C II) : sa part non déduite
  // est différée sans limite de durée. Le déficit (loyers − charges − intérêts < 0) ne s'impute que sur les revenus de
  // location meublée des 10 années suivantes (art. 156 I 1° ter), jamais sur le revenu global.
  // Hypothèse d'ordre (non confirmée par le BOFiP) : amortissements (de l'année puis différés) avant les déficits antérieurs.
  let rm = resultatMeuble({ loyers: 4000, charges: 5000, interets: 1000, amortissement: 3000 });
  verifier("LMNP déficit : imposable nul", rm.imposable, 0, 0);
  verifier("LMNP déficit : reportable (4 000 − 6 000)", rm.deficitReportable, 2000, 0.01);
  verifier("LMNP déficit : amortissement de l'année différé", rm.amortissementsDifferes, 3000, 0.01);
  verifier("LMNP déficit : aucun amortissement déduit", rm.amortissementDeduit, 0, 0);
  rm = resultatMeuble({ loyers: 12000, charges: 2000, interets: 3000, amortissement: 6000, amortissementsDifferes: 3000, deficitsAnterieurs: 1000 });
  verifier("LMNP : amortissement limité au résultat (7 000)", rm.amortissementDeduit, 7000, 0.01);
  verifier("LMNP : reste d'amortissement différé (9 000 − 7 000)", rm.amortissementsDifferes, 2000, 0.01);
  verifier("LMNP : déficit antérieur non utilisé quand l'amortissement suffit", rm.deficitUtilise, 0, 0);
  rm = resultatMeuble({ loyers: 12000, charges: 2000, interets: 3000, amortissement: 2000, amortissementsDifferes: 1000, deficitsAnterieurs: 2500 });
  verifier("LMNP : amortissements de l'année et différés déduits", rm.amortissementDeduit, 3000, 0.01);
  verifier("LMNP : déficit antérieur imputé sur le reste", rm.deficitUtilise, 2500, 0.01);
  verifier("LMNP : imposable (7 000 − 3 000 − 2 500)", rm.imposable, 1500, 0.01);
  r = impotLocatif({ regime: "lmnp-reel", loyers: 12000, charges: 2000, interets: 3000, amortissement: 2000, amortissementsDifferes: 1000, deficitsMeuble: 2500, tmi: 30 });
  verifier("LMNP : impôt sur l'imposable après stocks (1 500 × 48,6 %)", r.impot, 729, 0.01);
  verifier("LMNP : le déficit meublé ne réduit pas l'impôt sur les autres revenus", impotLocatif({ regime: "lmnp-reel", loyers: 4000, charges: 9000, interets: 0, tmi: 30 }).impot, 0, 0);
  // Suite : déficit de 2 000 € l'année 0, puis l'amortissement absorbe chaque année le résultat (1 000 €) : le déficit n'est jamais
  // utilisé et expire après l'année 10, l'amortissement différé s'accumule (3 000 + 10 × 2 000)
  const anM = (k) => (k === 0 ? { regime: "lmnp-reel", loyers: 4000, charges: 5000, interets: 1000, amortissement: 3000 } : { regime: "lmnp-reel", loyers: 4000, charges: 2000, interets: 1000, amortissement: 3000 });
  const sm = suiteResultatsMeubles(anM);
  verifier("suite LMNP : déficit disponible l'année 10", sm(10).deficitsMeuble, 2000, 0.01);
  verifier("suite LMNP : déficit expiré l'année 11", sm(11).deficitsMeuble, 0, 0);
  verifier("suite LMNP : amortissements différés cumulés", sm(11).amortissementsDifferes, 23000, 0.01);
  // Bien loué meublé au réel en déficit : 4 800 € de loyers, 6 000 € de charges
  const meubleReel = { ...loue(400), logement: { ...loue(400).logement, regime: "lmnp-reel", chargesAn: 6000 } };
  verifier("bien loué LMNP : déficit reporté l'année suivante", fluxLocatif(PLAN_LOC, meubleReel, 1).deficitsMeuble, 1200, 0.01);
  verifier("bien loué LMNP : amortissement différé l'année suivante", fluxLocatif(PLAN_LOC, meubleReel, 1).amortissementsDifferes >= 200000 * 0.85 / 30, true);
  // Projet LMNP au réel : l'amortissement non déduit est différé, et seule la part déduite est réintégrée dans la plus-value
  pr = projetLocatifDe(PLAN_LOC, profilProjet("lmnp-reel"));
  an = analyseLocatif(PLAN_LOC, pr, 20);
  let deduits = 0, dotations = 0;
  for (let k = 0; k < 20; k++) { deduits += pr.flux(k).amortissementDeduit; dotations += pr.flux(k).amortissement; }
  verifier("projet LMNP : amortissements déduits ≤ dotations", deduits <= dotations + 1e-6, true);
  verifier("projet LMNP : amortissements réintégrés = déduits", an.amortissementsReintegres, deduits, 0.01);
  verifier("projet LMNP : imposable jamais négatif", Array.from({ length: 30 }, (_, k) => pr.flux(k).imposable).every((x) => x >= 0), true);

  // Le schéma du profil accepte exactement les types de meublé du calcul
  for (const t of TYPES_MEUBLE) for (const base of ["logement", "projetLocatif"])
    verifier(`schéma : ${base}.typeMeuble = ${t} accepté`, validerProfil({ [base]: { typeMeuble: t } }).corrections.length, 0, 0);
  verifier("schéma : type de meublé inconnu corrigé", validerProfil({ logement: { typeMeuble: "saisonnier" } }).corrections.some((c) => c.chemin === "logement.typeMeuble"), true);
}

// Crédit du logement sans année de fin : jamais soldé en un an en silence
{
  const an0 = new Date().getFullYear(), auj = new Date(an0, 5, 15);
  const d = (l) => dureeCredit({ creditRestant: 200000, ...l }, 3.5, auj);
  verifier("crédit : année de fin saisie", d({ finCredit: an0 + 21 }).annees, 21, 0);
  verifier("crédit : fin « AAAA-MM » lue", d({ finCredit: `${an0 + 21}-05` }).annees, 21, 0);
  verifier("crédit : fin saisie prioritaire sur la mensualité", d({ finCredit: an0 + 10, tauxCredit: 2, mensualite: 1000 }).source, "saisie");
  // En juin, 200 000 € à 2 % et 1 000 €/mois : 244 mensualités, donc une fin en octobre, 20 ans plus tard
  verifier("crédit : durée déduite de la mensualité et du taux", d({ tauxCredit: 2, mensualite: 1000 }).annees, 20, 0);
  verifier("crédit : source de la durée déduite", d({ tauxCredit: 2, mensualite: 1000 }).source, "mensualite");
  verifier("crédit à 0 % : capital ÷ mensualité", d({ tauxCredit: 0, mensualite: 1000 }).annees, 17, 0);
  verifier("crédit à 0 % : compte rond, pas d'année en trop", d({ creditRestant: 120000, tauxCredit: 0, mensualite: 1000 }).annees, 10, 0);
  verifier("crédit : taux absent, taux du plan", d({ mensualite: 1000 }).annees, 25, 0);
  verifier("crédit : ni fin ni mensualité, durée supposée", d({}).annees, DUREE_CREDIT_SUPPOSEE, 0);
  verifier("crédit : ni fin ni mensualité, source inconnue", d({}).source, "inconnue");
  verifier("crédit : mensualité sous les intérêts", d({ tauxCredit: 3, mensualite: 400 }).source, "insuffisante");
  verifier("crédit : mensualité sous les intérêts, durée supposée", d({ tauxCredit: 3, mensualite: 400 }).annees, DUREE_CREDIT_SUPPOSEE, 0);
  verifier("crédit : année de fin en cours", d({ finCredit: an0 }).annees, 1, 0);

  // Mêmes résultats avec la fin déduite et avec la même fin saisie, dans tous les calculs qui s'en servent
  const base = (l) => normaliserFoyer(PLAN, { age: 40, salaireNetMensuel: 3500, epargneMensuelle: 500, depensesMensuelles: 2800, pays: "FR", placements: { livretA: 15000, pea: 10000 }, pea: {}, assuranceVie: {}, proprietaire: true,
    logement: { usage: "rp", part: 100, valeur: 300000, creditRestant: 200000, tauxCredit: 2, mensualite: 1000, ...l } });
  const finA = an0 + dureeCredit({ creditRestant: 200000, tauxCredit: 2, mensualite: 1000 }).annees;
  const net = (l) => projeterCentral(PLAN, base(l)).central.map((x) => Math.round(x.net)).join();
  verifier("projection : fin déduite = même fin saisie", net({}), net({ finCredit: finA }));
  const dette = projeterCentral(PLAN, base({})).central;
  verifier("projection : le crédit n'est pas soldé au bout d'un an", dette[1].dette > 180000, true);
  verifier("banque : la mensualité compte encore la 6e année", banqueDe(PLAN, base({}))(5).mensLogement, 1000, 0);
  const achat = (l) => { const p = base({ vendrePourAchat: true, ...l }); p.projetRP = { actif: true, prix: 400000, type: "ancien" }; return achatResidence(PLAN, p).serie.map((x) => Math.round(x.vente)).join(); };
  verifier("revente : crédit restant déduit au bon rythme", achat({}), achat({ finCredit: finA }));
  const loue2 = (l, y) => fluxLocatif(PLAN, base({ usage: "loue", loyerPercu: 900, chargesAn: 1000, regime: "reel", ...l }), y);
  verifier("bien loué : la mensualité court encore la 6e année", loue2({}, 5).mensualiteAn, 12000);
  verifier("bien loué sans fin ni mensualité : pas tout le crédit la 1re année", loue2({ mensualite: null }, 0).mensualiteAn < 20000, true);

  const msg = (l) => incoherencesProfil({ proprietaire: true, salaireNetMensuel: 3500, epargneMensuelle: 500, depensesMensuelles: 3000, logement: { usage: "rp", creditRestant: 200000, ...l } }).filter((i) => i.chemin === "logement.finCredit").length;
  verifier("message : crédit sans fin ni mensualité signalé", msg({}), 1, 0);
  verifier("message : mensualité trop faible signalée", msg({ tauxCredit: 3, mensualite: 400 }), 1, 0);
  verifier("message : fin déductible, rien à signaler", msg({ tauxCredit: 2, mensualite: 1000 }), 0, 0);
  verifier("message : fin saisie, rien à signaler", msg({ finCredit: an0 + 10 }), 0, 0);
  verifier("message : pas de crédit, rien à signaler", msg({ creditRestant: 0 }), 0, 0);
}

// Bien loué : le taux du crédit saisi est utilisé (le taux du plan ne sert que s'il manque)
{
  const an0 = new Date().getFullYear();
  const P = (l) => normaliserFoyer(PLAN, { age: 40, salaireNetMensuel: 3500, epargneMensuelle: 500, depensesMensuelles: 2800, tmi: "30", pays: "FR", placements: { livretA: 15000 }, pea: {}, assuranceVie: {}, proprietaire: true,
    logement: { usage: "loue", part: 100, valeur: 200000, loyerPercu: 900, chargesAn: 1000, regime: "reel", creditRestant: 100000, finCredit: an0 + 15, ...l } });
  const interets = (l) => fluxLocatif(PLAN, P(l), 0).interets;
  verifier("bien loué : taux du crédit absent, taux du plan", interets({ tauxCredit: null }), interets({ tauxCredit: PLAN.achatRP.tauxCredit }), 0.01);
  verifier("bien loué : crédit à 0 %, aucun intérêt", interets({ tauxCredit: 0 }), 0, 0);
  // 100 000 € à 1 % puis 6 % : la 1re année, un peu moins que capital × taux
  verifier("bien loué : crédit à 1 %", interets({ tauxCredit: 1 }), 970, 10);
  verifier("bien loué : crédit à 6 %", interets({ tauxCredit: 6 }), 5885, 30);
  verifier("bien loué : des intérêts plus élevés réduisent l'impôt au réel", fluxLocatif(PLAN, P({ tauxCredit: 6 }), 0).impot < fluxLocatif(PLAN, P({ tauxCredit: 1 }), 0).impot - 2000, true);
}

// Prélèvements sociaux des loyers : 17,2 % en location vide, 18,6 % en location meublée (LFSS 2026, L. 136-8 IV CSS)
{
  const E = { loyers: 12000, charges: 2000, interets: 3000, tmi: 0, amortissement: 0 };
  const ps = (regime, x = {}) => { const r = impotLocatif({ regime, ...E, ...x }); return Math.round((1000 * r.impot) / r.imposable) / 10; };
  verifier("prélèvements : micro-foncier", ps("micro"), PRELEVEMENTS.PS_PATRIMOINE, 0.001);
  verifier("prélèvements : réel foncier", ps("reel"), PRELEVEMENTS.PS_PATRIMOINE, 0.001);
  verifier("prélèvements : micro-BIC", ps("lmnp-micro"), PRELEVEMENTS.PS_CAPITAL, 0.001);
  verifier("prélèvements : LMNP au réel", ps("lmnp-reel"), PRELEVEMENTS.PS_CAPITAL, 0.001);
  verifier("prélèvements : hausse simulée ajoutée (vide)", ps("micro", { dPS: 2 }), PRELEVEMENTS.PS_PATRIMOINE + 2, 0.001);
  verifier("prélèvements : hausse simulée ajoutée (meublé)", ps("lmnp-micro", { dPS: 2 }), PRELEVEMENTS.PS_CAPITAL + 2, 0.001);
  const lignes = comparerTaux(PLAN, { dPS: 1 }).filter((l) => l.e.startsWith("locatif"));
  verifier("comparateur : une ligne par type de location", JSON.stringify(lignes.map((l) => [l.avant, Math.round(l.apres * 10) / 10])), "[[17.2,18.2],[18.6,19.6]]");
  // La simulation d'évolution fiscale s'applique bien au calcul des loyers meublés
  const meuble = normaliserFoyer(PLAN, { age: 40, salaireNetMensuel: 3500, epargneMensuelle: 500, depensesMensuelles: 2800, tmi: "30", pays: "FR", placements: { livretA: 15000 }, pea: {}, assuranceVie: {}, proprietaire: true, logement: { usage: "loue", part: 100, valeur: 200000, loyerPercu: 1000, chargesAn: 0, regime: "lmnp-micro" } });
  const avant = fluxLocatif(PLAN, meuble, 0), apres = fluxLocatif(planFiscal(PLAN, { dPS: 1 }), meuble, 0);
  verifier("évolution fiscale : +1 point sur les loyers meublés", apres.impot - avant.impot, avant.imposable / 100, 0.01);
  // Fiche : le même studio dans les quatre régimes, avec les taux du moteur
  const lignesFiche = FICHES_TEXTE.match(/titre: "Le même studio dans les quatre régimes"[\s\S]*?\] \}/)[0];
  const studio = { loyers: 7800, charges: 1500, interets: 4500, amortissement: 4750, tmi: 30 };
  for (const [nom, regime] of [["Micro-foncier", "micro"], ["Réel foncier", "reel"], ["Micro-BIC", "lmnp-micro"]]) {
    const lu = Number(lignesFiche.match(new RegExp(`"${nom}", "[^"]*", "([\\d \u00a0\u202f]+) €`))[1].replace(/\D/g, ""));
    verifier(`fiche régimes : impôt du studio en ${nom}`, lu, impotLocatif({ regime, ...studio }).impot, 1);
  }
}

console.log(`${ok} tests réussis, ${ko} échecs`);
process.exit(ko ? 1 : 0);
