// Non-régression des défauts trouvés par la revue complète de décembre 2026 : un bloc par défaut.
// `node --test test_revue.mjs`, sans dépendance ni réseau.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { PLAN } from "./plan.js";
import { ecartAgeFoyer, ventesFaites, analyser, comptesBloques, eur, mouvementsDuMois, normaliserFoyer, reequilibrage, achatResidence, repartirEnEnveloppes, tauxGains } from "./moteur.js";
import { capitalNecessaire, evaluerRetraite, projeter, contexteRetraite, parametresRetraite, projeterCentral, impotsReequilibrage, libertePatrimoine } from "./projection.js";
import { pensionAutomatique, planifierRetraits, estimerPension, pensionConjointNette, partsReversion, reversionCouple } from "./pension.js";
import { entreeDepuisProfil, reserveAVTransmissible, simulerSuccession } from "./succession.js";
import { FISCALITE, PFU, TAUX_LIVRETS, enTaux, decomposerSalaire, foyerFiscal, nombreEnfants, impotBareme, pensionsApresImpot, revenuImposablePension, salaireImposable, pensionImposable, impotFortuneImmobiliere, contributionHautsRevenus } from "./fiscal.js";
import { CLE_SUPPRESSIONS, appliquerInstantane, daterSuivi, fusionTrois, fusionnerInstantanes, genererCode, lireDistant, rattraperEcriture } from "./sync.js";
import { FICHES } from "./fiches.js";
import { PROFIL_VIDE, TYPES_EV, decrireCorrections, nouveauProfil, incoherencesProfil, lireMois, lireSuivi, validerProfil, vieillirProfil, validerPlan, mettreDeCoteIllisibles } from "./ui/commun.js";
import { analyseLocatif, assietteIFI, capitalRestantLogement, dureeCredit, plusValueImmo, projetLocatifDe, triAnnuel } from "./locatif.js";
import { mensualitesConsoAn } from "./credits.js";

const profil = (o = {}) => {
  const p = { ...structuredClone(PROFIL_VIDE), age: 45, salaireNetMensuel: 3500, epargneMensuelle: 500, depensesMensuelles: 2000, statutPro: "stable", ...o };
  return { ...p, placements: { ...PROFIL_VIDE.placements, ...(o.placements ?? {}) } };
};
const proche = (a, b, tol, message) => assert.ok(Math.abs(a - b) <= tol, `${message} : obtenu ${a}, attendu ${b} (± ${tol})`);

// ---------------------------------------------------------------- impôt des projections : l'argent déjà placé reste sur son compte
test("projection : un PEA rempli reste un PEA, quels que soient les versements", () => {
  for (const verses of [150000, 120000, 50000]) {
    const p = profil({ placements: { pea: 200000, livretA: 22950, ldds: 12000 }, pea: { ouvert: true, dateOuverture: "2015-01", versements: verses, etablissement: "" } });
    proche(projeterCentral(PLAN, p).central[0].impotPlacements, (200000 - verses) * 0.186, 1, `PEA de 200 000 € dont ${verses} € versés`);
  }
});
test("projection : assurance-vie en unités de compte imposée comme une assurance-vie, pas comme un PEA", () => {
  const p = profil({ placements: { assuranceVieUC: 100000, livretA: 22950 }, verses: { assuranceVie: 60000 }, assuranceVie: { ouverte: true, dateOuverture: "2010-01", type: "" } });
  const c0 = projeterCentral(PLAN, p).central[0];
  proche(c0.impotPlacements, c0.gains * PLAN.fiscalite.gains.assuranceVie / 100, 1, "taux de l'assurance-vie");
});
test("projection : un PEA rempli sert encore de PEA une fois à la retraite", () => {
  const p = profil({ age: 63, epargneMensuelle: 0, placements: { pea: 300000, livretA: 22950 }, pea: { ouvert: true, dateOuverture: "2000-01", versements: 150000, etablissement: "" }, retraite: { revenu: 3000, priorite: "consommer" } });
  const r = projeterCentral(PLAN, p), pt = r.central[r.iR];
  assert.ok(pt.retraits?.length, "des retraits ont lieu");
  assert.ok(!pt.retraits.some((x) => JSON.stringify(x).includes("cto")), `aucun retrait d'un compte-titres qui n'existe pas : ${JSON.stringify(pt.retraits)}`);
});
test("projection : le capital d'un PER déjà ouvert est imposé à la sortie", () => {
  const p = profil({ tmi: 0, epargneMensuelle: 0, placements: { per: 50000, livretA: 22950 } });
  proche(projeterCentral(PLAN, p).central[0].impotPER, 50000 * PLAN.per.tmiRetraite / 100, 1, "versements du PER au barème");
});

test("retraite : un PER plein de gains n'est pas vidé en une fois quand on a besoin de peu", () => {
  const reg = { livrets: { valeur: 20000 }, av: { apres70: { valeur: 0, primes: 0 }, avant70: { valeur: 0, primes: 0 }, ancien8: true }, pea: { valeur: 200000, versements: 100000, ancien5: true }, cto: { valeur: 0, base: 0 }, per: { valeur: 145000, versementsDeduits: 30000 }, autres: [] };
  const r = planifierRetraits(reg, 30000, { parts: 1, partsBase: 1, revenuImposableAutre: 15000, anneesRestantesPER: 21, reserveLivrets: 10000 });
  assert.ok(r.registre.per.valeur > 90000, `il reste ${eur(r.registre.per.valeur)} sur le PER`);
  assert.ok(r.surplus < 1, `rien de sorti pour rien (${eur(r.surplus)})`);
});

// ---------------------------------------------------------------- ventes groupées : une par an, pas une par mois
const crypto = (o = {}) => profil({ placements: { livretA: 22950, plateformeCrypto: 30000, cto: 20000 }, ...o });
const DEC = new Date(2026, 11, 26);
test("vente groupée déjà faite : aucune autre avant 12 mois", () => {
  const p = normaliserFoyer(PLAN, crypto());
  const avant = reequilibrage(PLAN, p, { aujourdhui: DEC }).mois1.retraits;
  assert.ok(avant.plateformeCrypto > 1000, "une vente est proposée au départ");
  const fait = { ...p, ventesGroupees: { plateformeCrypto: "2026-12", cto: "2026-12" } };
  for (const d of [DEC, new Date(2027, 0, 10), new Date(2027, 10, 30)]) {
    const r = reequilibrage(PLAN, fait, { aujourdhui: d });
    assert.equal(r.mois1.retraits.plateformeCrypto ?? 0, 0, `pas de nouvelle vente au mois ${d.getMonth() + 1}/${d.getFullYear()}`);
  }
  assert.ok(reequilibrage(PLAN, fait, { aujourdhui: new Date(2027, 11, 1) }).mois1.retraits.plateformeCrypto > 1000, "vente à nouveau possible 12 mois après");
  assert.match(reequilibrage(PLAN, fait, { aujourdhui: DEC }).comptes.find((c) => c.enveloppe === "plateformeCrypto").texte, /décembre 2027/, "le compte dit quand vendre de nouveau");
});
test("transfert et vente du même compte : marquer l'un fait ne retire pas l'autre", () => {
  const d = new Date(2026, 11, 15), p = normaliserFoyer(PLAN, { age: 45, statutPro: "stable", salaireNetMensuel: 3500, depensesMensuelles: 2300, epargneMensuelle: 600, placements: { livretA: 15000, pea: 20000, plateformeCrypto: 40000 }, pea: { ouvert: true } });
  const du = (v) => { const m = reequilibrage(PLAN, { ...p, ventesGroupees: v }, { aujourdhui: d }).mois1; return [m.arbitrages.some((a) => a.transfert && a.montant > 1), (m.retraits.plateformeCrypto ?? 0) > 1]; };
  assert.deepEqual(du({}), [true, true], "les deux sont proposés au départ");
  assert.deepEqual(du({ "transfert-plateformeCrypto": "2026-12" }), [false, true], "transfert fait : la vente reste proposée");
  assert.deepEqual(du({ plateformeCrypto: "2026-12" }), [true, false], "vente faite : le transfert reste proposé");
  const faites = ventesFaites(PLAN, { ...p, ventesGroupees: { plateformeCrypto: "2026-11", "transfert-plateformeCrypto": "2026-12" } }, d);
  assert.deepEqual(faites.map((x) => [x.cle, x.enveloppe, x.transfert, x.faite, x.suivante]), [
    ["plateformeCrypto", "plateformeCrypto", false, "novembre 2026", "novembre 2027"], ["transfert-plateformeCrypto", "plateformeCrypto", true, "décembre 2026", "décembre 2027"]]);
});
test("vente groupée : le mouvement est repérable pour être marqué fait, et la date est validée", () => {
  const p = normaliserFoyer(PLAN, crypto());
  assert.ok(mouvementsDuMois(PLAN, p, reequilibrage(PLAN, p, { aujourdhui: DEC }).mois1).some((m) => m.sens === "retrait" && m.annuel));
  const { profil: v } = validerProfil({ ...crypto(), ventesGroupees: { cto: "2026-12", pea: "n'importe quoi" } });
  assert.equal(v.ventesGroupees.cto, "2026-12");
  assert.ok(!v.ventesGroupees.pea, "date illisible écartée");
});
test("consigne des comptes à réduire : jamais « par mois » pour une vente annuelle", () => {
  const t = analyser(PLAN, crypto(), { aujourdhui: DEC }).consignes.map((x) => x.texte).filter((x) => /Comptes à réduire/.test(x)).join(" ");
  assert.ok(t, "la consigne existe");
  assert.doesNotMatch(t, /plateforme[^;]*par mois/i);
});

// ---------------------------------------------------------------- succession : l'abattement de 20 % réduit la base taxable, pas ce qui est reçu
test("succession : net transmis avec une résidence principale", () => {
  const e = { situation: "mariage", ageConjoint: 60, ageDefunt: 62, enfants: 2, optionConjoint: "quart_pp", annee: 2026 };
  const actifs = (rp) => [{ libelle: "Maison", valeur: 400000, nature: "commun", rp }, { libelle: "Livrets", valeur: 100000, nature: "commun" }];
  const avec = simulerSuccession({ ...e, actifs: actifs(true) }), sans = simulerSuccession({ ...e, actifs: actifs(false) });
  assert.equal(avec.netTransmis, 248500);
  assert.equal(avec.netTransmis, sans.netTransmis, "aucun droit dans les deux cas : même net");
  assert.equal(avec.masse.masseNette, 208500, "la base taxable garde l'abattement");
});
test("succession : l'abattement ne change que les droits", () => {
  const e = { situation: "mariage", ageConjoint: 60, ageDefunt: 62, enfants: 1, optionConjoint: "quart_pp", annee: 2026 };
  const r = simulerSuccession({ ...e, actifs: [{ valeur: 1000000, nature: "propre", rp: true }] });
  proche(r.netTransmis + r.totalDroits, 1000000 - 1500, 1, "net + droits = patrimoine moins les frais d'obsèques");
  const enfant = r.heritiers.find((h) => h.lien === "enfant");
  proche(enfant.baseTaxable, 0.75 * (800000 - 1500) - 100000, 1, "base taxable après abattements");
});

// ---------------------------------------------------------------- PER : jamais conseillé à une personne déjà à la retraite
test("PER : pas de conseil de versement à un retraité", () => {
  const r = analyser(PLAN, profil({ age: 62, statutPro: "retraite", tmi: 30, salaireNetMensuel: 4500, epargneMensuelle: 800, depensesMensuelles: 2500, placements: { livretA: 22950, ldds: 12000, pea: 60000 }, pea: { ouvert: true, dateOuverture: "2010-01", versements: 40000 } }));
  assert.equal(r.per.actif, false);
  assert.equal(r.per.raison, "retraite");
  assert.equal(comptesBloques(PLAN, { age: 62, statutPro: "retraite", placements: { per: 10000 } }).per, undefined, "son PER est disponible");
});

// ---------------------------------------------------------------- parent isolé (case T)
test("parent isolé : une part entière pour le premier enfant, seulement sans conjoint et avec un enfant", () => {
  assert.equal(foyerFiscal({ enfants: 1 }).parts, 1.5);
  assert.equal(foyerFiscal({ enfants: 1, parentIsole: true }).parts, 2);
  assert.equal(foyerFiscal({ enfants: 2, parentIsole: true }).parts, 2.5);
  assert.equal(foyerFiscal({ enfants: 0, parentIsole: true }).parts, 1);
  assert.equal(foyerFiscal({ enfants: 1, parentIsole: true, foyer: { actif: true, statut: "marie" } }).parts, 2.5);
});
test("parent isolé : avantage plafonné à la valeur légale pour la première part", () => {
  const R = 80000, sans = impotBareme(R, 1, 1).impot;
  assert.equal(FISCALITE.ir.plafondParentIsole, 4262);
  proche(sans - impotBareme(R, 2, 1, true).impot, 4262, 0.01, "1 enfant");
  proche(sans - impotBareme(R, 2.5, 1, true).impot, 4262 + FISCALITE.ir.plafondDemiPart, 0.01, "2 enfants");
  proche(sans - impotBareme(R, 2, 1).impot, 2 * FISCALITE.ir.plafondDemiPart, 0.01, "2 enfants sans case T : inchangé");
  const p = { salaireNetMensuel: 2200, enfants: 1 };
  assert.ok(decomposerSalaire(2200, foyerFiscal({ ...p, parentIsole: true })).impotMensuel < decomposerSalaire(2200, foyerFiscal(p)).impotMensuel);
  assert.equal(validerProfil({ ...profil(), parentIsole: true }).profil.parentIsole, true);
});

// ---------------------------------------------------------------- retraite publique d'un couple : les deux pensions
const couple = (o = {}) => profil({ salaireNetMensuel: 3000, foyer: { actif: true, statut: "marie" }, conjoint: { prenom: "", age: 45, salaireNetMensuel: 3000, pea: { ouvert: false } }, ...o });
test("couple : la pension du conjoint s'ajoute à la tienne", () => {
  const seul = pensionAutomatique(PLAN, profil({ salaireNetMensuel: 3000 })), deux = pensionAutomatique(PLAN, couple());
  proche(deux.pension, 2 * seul.pension, 0.15 * seul.pension, "deux salaires égaux");
  assert.ok(deux.pensionConjoint > 0 && deux.pensionConjoint < deux.pension);
  assert.equal(pensionAutomatique(PLAN, couple({ foyer: { actif: true, statut: "concubin", vue: "moi" } })).pensionConjoint, 0, "calcul pour toi seul : pas de pension du conjoint");
  assert.equal(pensionAutomatique(PLAN, couple({ conjoint: { age: 45, salaireNetMensuel: 0 } })).pensionConjoint, 0);
});

// ---------------------------------------------------------------- départ après l'âge légal
test("départ après 64 ans : l'épargne continue et la pension augmente", () => {
  const p = (a) => { const x = profil({ retraite: { ageDepart: a } }); Object.assign(x.retraite, pensionAutomatique(PLAN, x)); return x; };
  const r67 = projeterCentral(PLAN, p(67)), r64 = projeterCentral(PLAN, p(null));
  assert.equal(r64.retraite.age, 64);
  assert.equal(r67.retraite.age, 67);
  assert.ok(r67.central[r67.iR].financier > r64.central[r64.iR].financier, "trois ans d'épargne en plus");
  assert.ok(r67.retraite.pension > r64.retraite.pension, "pension plus haute");
  assert.equal(parametresRetraite(PLAN, normaliserFoyer(PLAN, p(90))).age, 70, "borné à 70 ans");
  assert.ok(evaluerRetraite(contexteRetraite(PLAN, p(67)), { age: 67 }), "évaluable à 67 ans");
});
test("à 65 ans, encore en activité avec un départ choisi : pas encore à la retraite", () => {
  const PR = parametresRetraite(PLAN, normaliserFoyer(PLAN, profil({ age: 65, retraite: { ageDepart: 68 } })));
  assert.equal(PR.commencee, false);
  assert.equal(PR.age, 68);
  assert.equal(parametresRetraite(PLAN, normaliserFoyer(PLAN, profil({ age: 66 }))).commencee, true, "sans âge choisi : inchangé");
});

// ---------------------------------------------------------------- SCPI : frais d'entrée comptés dans la projection
test("projection : les frais d'entrée des SCPI réduisent le capital", () => {
  const sans = structuredClone(PLAN); sans.hypotheses.fraisEntree.scpi = 0; sans.hypotheses.scpi = { ...sans.hypotheses.scpi, delaiJouissanceMois: 0 };
  const p = profil({ placements: { livretA: 22950, pea: 80000 }, pea: { ouvert: true, dateOuverture: "2015-01", versements: 60000 } });
  const a = projeterCentral(PLAN, p), b = projeterCentral(sans, p);
  const x = a.central[a.iR].financier, y = b.central[b.iR].financier;
  assert.ok(x < y && x > 0.95 * y, `${eur(x)} avec frais, ${eur(y)} sans`);
});

// ---------------------------------------------------------------- synchronisation : suppressions propagées, relevés et scénarios réunis
const inst = (donnees, majLe = "2026-05-01") => ({ format: 1, majLe, donnees });
const fiche = (majLe, dates = [], o = {}) => ({ nom: "Alice", profil: {}, majLe, suivi: { reference: { date: "2026-01" }, releves: dates.map((d) => ({ date: d, total: 1 })) }, ...o });
const fusionner = (a, b) => fusionnerInstantanes(inst(a), inst(b)).instantane.donnees;
test("synchro : un profil supprimé ne revient pas, ses scénarios non plus", () => {
  const A = { [CLE_SUPPRESSIONS]: { "profils:p1": { majLe: "2026-05-02" } }, "local-profils": {} };
  const B = { "local-profils": { p1: fiche("2026-05-01"), p2: fiche("2026-05-01") }, "scenarios:profils:p1": [{ nom: "x", date: "2026-04-01" }] };
  for (const F of [fusionner(A, B), fusionner(B, A)]) {
    assert.deepEqual(Object.keys(F["local-profils"]), ["p2"]);
    assert.equal(F["scenarios:profils:p1"], undefined);
  }
  assert.ok(fusionner(A, { "local-profils": { p1: fiche("2026-05-03") } })["local-profils"].p1, "modifié après la suppression : gardé");
  const stock = new Map(Object.entries(B).map(([k, v]) => [k, JSON.stringify(v)]));
  const S = { getItem: (k) => stock.get(k) ?? null, setItem: (k, v) => stock.set(k, v), removeItem: (k) => stock.delete(k) };
  appliquerInstantane(S, inst(fusionner(A, B)));
  assert.ok(!stock.has("scenarios:profils:p1") && !stock.get("local-profils").includes("p1"), "retiré du navigateur");
});
test("synchro : relevés notés sur deux appareils, aucun perdu ; un relevé supprimé ne revient pas", () => {
  const x = fiche("2026-05-10", ["2026-03", "2026-05"]), y = fiche("2026-05-09", ["2026-03", "2026-04"]);
  const dates = (F) => F["local-profils"].p1.suivi.releves.map((r) => r.date);
  assert.deepEqual(dates(fusionner({ "local-profils": { p1: x } }, { "local-profils": { p1: y } })), ["2026-03", "2026-04", "2026-05"]);
  assert.deepEqual(dates(fusionner({ "local-profils": { p1: y } }, { "local-profils": { p1: x } })), ["2026-03", "2026-04", "2026-05"]);
  const sansMars = { ...x, suivi: daterSuivi(x.suivi, { ...x.suivi, releves: x.suivi.releves.slice(1) }, "2026-05-11T10:00:00Z"), majLe: "2026-05-11" };
  assert.deepEqual(dates(fusionner({ "local-profils": { p1: sansMars } }, { "local-profils": { p1: y } })), ["2026-04", "2026-05"]);
  const renote = { ...sansMars, suivi: daterSuivi(sansMars.suivi, x.suivi, "2026-05-12T10:00:00Z"), majLe: "2026-05-12" };
  assert.deepEqual(dates(fusionner({ "local-profils": { p1: renote } }, { "local-profils": { p1: sansMars } })), ["2026-03", "2026-05"], "noté à nouveau après suppression : gardé");
});
test("synchro : fusion stable (aucun aller-retour sans fin)", () => {
  const a = { "local-profils": { p1: fiche("2026-05-10", ["2026-05"]) }, "scenarios:profils:p1": [{ nom: "A", date: "2026-02-01" }] };
  const b = { "local-profils": { p1: fiche("2026-05-09", ["2026-04"]) }, "scenarios:profils:p1": [{ nom: "B", date: "2026-01-01" }] };
  const f = fusionnerInstantanes(inst(a), inst(b)).instantane;
  assert.deepEqual(f.donnees["scenarios:profils:p1"].map((s) => s.nom), ["B", "A"]);
  for (const autre of [inst(a), inst(b), f]) assert.equal(fusionnerInstantanes(autre, f).changeDistant, false);
  const sans = fusionner({ ...a, [CLE_SUPPRESSIONS]: { "scenario:profils:p1:2026-01-01": { majLe: "2026-05-11" } } }, f.donnees);
  assert.deepEqual(sans["scenarios:profils:p1"].map((s) => s.nom), ["A"], "scénario supprimé : ne revient pas");
});

// ---------------------------------------------------------------- textes
test("fiches : chiffres et hébergement exacts, plus aucun compte Claude dans le mode d'emploi", () => {
  const texte = (id) => JSON.stringify(FICHES.find((f) => f.id === id));
  assert.ok(!/Claude|menu « Partager »/.test(texte("mode-emploi")));
  assert.match(texte("a-propos"), /hébergée par Cloudflare, Inc\./);
  assert.match(texte("risques"), /Linxea Spirit 2 est assuré par Spirica/);
  assert.match(texte("livret-bancaire"), new RegExp(`imposés à ${enTaux(PFU)}`));
  for (const f of FICHES) for (const s of f.sections ?? []) for (const h of s.tableau?.entetes ?? []) assert.ok(h.trim(), `en-tête de tableau vide : ${f.id}`);
});

// ---------------------------------------------------------------- crédits en cours : dette réelle, fin prise en compte
const DEC_2026 = new Date(2026, 11, 15);
test("prêt du logement : capital restant selon l'échéancier, pas en ligne droite", () => {
  const du = capitalRestantLogement({ creditRestant: 250000, tauxCredit: 3.5, finCredit: "2046-12" }, 3.5, DEC_2026);
  assert.deepEqual([0, 5, 10, 15, 20, 30].map((a) => Math.round(du(a))), [250000, 202816, 146624, 79701, 0, 0]);
  const sansTaux = capitalRestantLogement({ creditRestant: 100000, tauxCredit: 0, finCredit: "2036" }, 3.5, DEC_2026);
  assert.deepEqual([0, 5, 10].map((a) => Math.round(sansTaux(a))), [100000, 50000, 0], "taux 0 : ligne droite");
  assert.equal(capitalRestantLogement({ creditRestant: 0 })(3), 0, "aucun crédit");
  assert.equal(capitalRestantLogement(null)(0), 0, "aucun logement");
});
test("prêt du logement : ni taux ni date de fin, la dette descend quand même jusqu'à 0", () => {
  for (const L of [{ creditRestant: 180000 }, { creditRestant: 180000, mensualite: 10 }, { creditRestant: 180000, tauxCredit: "", finCredit: "" }]) {
    const du = capitalRestantLogement(L, 3.5, DEC_2026), n = dureeCredit(L, 3.5, DEC_2026).annees;
    let avant = Infinity;
    for (let a = 0; a <= n; a++) { const x = du(a); assert.ok(Number.isFinite(x) && x < avant, `année ${a} : ${x}`); avant = x; }
    assert.equal(du(n), 0);
  }
});
test("prêt du logement : la projection et la revente suivent le même échéancier", () => {
  const an = new Date().getFullYear(), logement = { ...PROFIL_VIDE.logement, valeur: 300000, creditRestant: 250000, tauxCredit: 3.5, finCredit: `${an + 20}-12`, mensualite: 1450 };
  const p = profil({ proprietaire: true, logement, placements: { livretA: 15000 } });
  const c = projeterCentral(PLAN, p).central, dette = (age) => Math.round(c.find((x) => x.age === age).dette);
  assert.deepEqual([45, 50, 55, 60, 65].map(dette), [250000, 202816, 146624, 79701, 0]);
  const achat = achatResidence(PLAN, normaliserFoyer(PLAN, { ...p, logement: { ...logement, vendrePourAchat: true }, projetRP: { ...PROFIL_VIDE.projetRP, actif: true, prix: 400000, type: "ancien" } }));
  proche(achat.serie[10].vente, 300000 * Math.pow(1 + PLAN.hypotheses.valorisationImmobiliere / 100, 10) - 146624, 1, "produit de la revente après 10 ans");
});
test("crédit à la consommation : plus compté par la banque une fois terminé", () => {
  const auto = { id: "a", type: "auto", capitalRestant: 4500, taux: 5, finCredit: "2027-12", mensualite: 390 };
  const p = { credits: [auto], creditsMensuels: 390 };
  assert.deepEqual([0, 1, 2].map((a) => mensualitesConsoAn(p, a, DEC_2026)), [390, 0, 0]);
  assert.deepEqual([0, 5].map((a) => mensualitesConsoAn({ credits: [], creditsMensuels: 200 }, a, DEC_2026)), [200, 200], "montant saisi sans détail : fin inconnue, toujours compté");
  assert.deepEqual([0, 5].map((a) => mensualitesConsoAn({ credits: [{ ...auto, taux: null, finCredit: "" }] }, a, DEC_2026)), [390, 390], "fin inconnue : toujours compté");
  const an = new Date().getFullYear(), rp = { ...PROFIL_VIDE.projetRP, actif: true, prix: 250000, type: "ancien" };
  const serie = (o) => achatResidence(PLAN, normaliserFoyer(PLAN, profil({ age: 30, projetRP: rp, placements: { livretA: 20000 }, ...o }))).serie;
  const sans = serie({}), avec = serie({ credits: [{ ...auto, finCredit: `${an + 1}-01` }], creditsMensuels: 390 });
  assert.equal(avec[0].banqueCharges, 390);
  for (let y = 2; y < sans.length; y++) assert.equal(avec[y].banqueCharges, sans[y].banqueCharges, `année ${y}`);
});

// ---------------------------------------------------------------- Livret Jeune : un plafond par personne de 25 ans ou moins
test("Livret Jeune : plafond compté pour les seules personnes de 25 ans ou moins", () => {
  const place = (o) => {
    const p = normaliserFoyer(PLAN, profil(o));
    return repartirEnEnveloppes(PLAN, { securite: 60000 }, {}, p).filter((l) => l.enveloppe === "livretJeune").reduce((s, l) => s + l.montant, 0);
  };
  const couple = (age, conjoint) => ({ age, foyer: { actif: true, statut: "marie" }, conjoint: { ...PROFIL_VIDE.conjoint, age: conjoint } });
  assert.equal(place({ age: 22 }), 1600);
  assert.equal(place(couple(40, 24)), 1600);
  assert.equal(place(couple(24, 40)), 1600);
  assert.equal(place(couple(24, 23)), 3200);
  assert.equal(place(couple(40, 41)), 0);
});

// ---------------------------------------------------------------- impôt des pensions : calculé pour le foyer
test("pensions : un couple imposé ensemble additionne ses pensions, avec deux parts", () => {
  const seule = pensionsApresImpot([3000], { commun: false })[0];
  const [toi, conjoint] = pensionsApresImpot([3000, 0], { commun: true });
  assert.ok(toi > seule + 50, `à deux ${toi}, seul ${seule}`);
  assert.equal(conjoint, 0);
  const impot = impotBareme(revenuImposablePension(pensionImposable(48000), { pensionnes: 2 }), 2).impot;
  for (const x of pensionsApresImpot([2000, 2000], { commun: true })) proche(x, 2000 - impot / 24, 0.01, "moitié de l'impôt chacun");
  const [a, b] = pensionsApresImpot([3000, 1000], { commun: true });
  proche((3000 - a) / 3, 1000 - b, 0.01, "impôt au prorata des pensions");
  assert.deepEqual(pensionsApresImpot([3000, 1000], { commun: false }), [seule, pensionsApresImpot([1000], { commun: false })[0]], "concubins : chacun de son côté");
  assert.deepEqual(pensionsApresImpot([0, 0], { commun: true }), [0, 0]);
});
test("pensions : l'estimation automatique et le tableau détaillé donnent le même montant", () => {
  const p = (statut, salaire) => profil({ age: 45, salaireNetMensuel: 4500, foyer: { actif: true, statut }, conjoint: { ...PROFIL_VIDE.conjoint, age: 43, salaireNetMensuel: salaire } });
  for (const [statut, salaire] of [["marie", 0], ["marie", 1800], ["concubin", 1800]]) {
    const q = p(statut, salaire), auto = pensionAutomatique(PLAN, q);
    const est = estimerPension(PLAN, q, { ageArret: 64, netConjoint: pensionConjointNette(PLAN, q, 64) });
    proche(auto.pension - auto.pensionConjoint, est.demande.apres, 5.01, `${statut}, conjoint à ${salaire} €`);
  }
  const marie = pensionAutomatique(PLAN, p("marie", 1800)), concubin = pensionAutomatique(PLAN, p("concubin", 1800));
  assert.ok(marie.pension > concubin.pension, "marié avec des pensions inégales : moins d'impôt");
  assert.ok(estimerPension(PLAN, p("marie", 0), { ageArret: 64 }).demande.apres > estimerPension(PLAN, profil({ age: 45, salaireNetMensuel: 4500 }), { ageArret: 64 }).demande.apres * 0.99);
});

// ---------------------------------------------------------------- impôt des ventes faites pour rééquilibrer
const CLASSES0 = Object.fromEntries(Object.keys(PLAN.classes).map((c) => [c, 0]));
const impotVentes = (o, v, base, cible, plan = PLAN, annees = 0) => {
  const p = normaliserFoyer(plan, profil(o));
  return impotsReequilibrage(plan, { ...CLASSES0, ...v }, { ...CLASSES0, ...base }, { ...CLASSES0, ...cible }, p, (e) => tauxGains(plan, p, e), null, annees);
};
const PEA100 = { placements: { pea: 100000 }, pea: { ouvert: true, dateOuverture: "2015-01", versements: 50000, etablissement: "" } };
test("rééquilibrage : vendre 20 000 € d'un PEA à moitié en gain coûte 1 860 €", () => {
  proche(impotVentes(PEA100, { bourse: 100000 }, { bourse: 50000 }, { bourse: 80000, securite: 20000 }), 1860, 0.5, "impôt");
  assert.equal(impotVentes(PEA100, { bourse: 100000 }, { bourse: 100000 }, { bourse: 80000, securite: 20000 }), 0, "aucun gain");
  assert.equal(impotVentes(PEA100, { bourse: 100000 }, { bourse: 50000 }, { bourse: 100000 }), 0, "aucune vente");
});
test("rééquilibrage : arbitrage dans la même assurance-vie et retrait d'un livret sans impôt", () => {
  const av = { placements: { assuranceVie: 60000 }, assuranceVie: { ouverte: true, dateOuverture: "2010-01", type: "" } };
  assert.equal(impotVentes(av, { prudent: 60000 }, { prudent: 30000 }, { prudent: 30000, bourse: 30000 }), 0, "fonds euros vers unités de compte");
  assert.ok(impotVentes(av, { prudent: 60000 }, { prudent: 30000 }, { prudent: 40000, securite: 20000 }) > 0, "sortie du contrat : imposée");
  assert.equal(impotVentes({ placements: { livretA: 20000 } }, { securite: 20000 }, { securite: 10000 }, { securite: 5000, bourse: 15000 }), 0, "livret");
});
test("rééquilibrage : or au régime le plus favorable", () => {
  const F = PLAN.fiscalite.or, or = { placements: { orPhysique: 10000 } };
  proche(impotVentes(or, { or: 10000 }, { or: 9000 }, { or: 5000, securite: 5000 }), Math.min(F.taxeForfaitaire * 50, F.plusValue * 5), 0.5, "plus-value de 10 %");
  assert.equal(impotVentes(or, { or: 10000 }, { or: 9000 }, { or: 5000, securite: 5000 }, PLAN, 60), 0, "exonéré après une longue détention");
});
test("rééquilibrage : l'impôt sort des placements, une seule fois, et rien ne se perd sans gain", () => {
  const p = profil({ epargneMensuelle: 0, placements: { livretA: 22950, pea: 200000, cto: 50000 }, pea: { ouvert: true, dateOuverture: "2015-01", versements: 100000, etablissement: "" }, verses: { cto: 25000 } });
  const c = projeterCentral(PLAN, p).central;
  assert.ok(c.reduce((s, x) => s + (x.impotReequilibrage ?? 0), 0) > 0, "impôt exposé");
  const nul = structuredClone(PLAN);
  for (const k of Object.keys(nul.hypotheses.rendements)) nul.hypotheses.rendements[k] = 0;
  nul.hypotheses.fraisEntreeScpi = 0;
  const sansGain = profil({ epargneMensuelle: 0, placements: { livretA: 22950, pea: 100000 }, pea: { ouvert: true, dateOuverture: "2015-01", versements: 100000, etablissement: "" } });
  const plat = projeterCentral(nul, sansGain).central;
  for (const x of plat) { assert.equal(x.impotReequilibrage ?? 0, 0); assert.ok(x.financier <= 122950.5); }
  const avecGain = projeterCentral(nul, { ...sansGain, pea: { ...sansGain.pea, versements: 50000 } }).central;
  const a63 = (c) => c.find((x) => x.age === 63).financier, paye = avecGain.filter((x) => x.age < 63).reduce((s, x) => s + (x.impotReequilibrage ?? 0), 0);
  assert.ok(paye > 1000, `impôt payé : ${paye}`);
  proche(a63(plat) - a63(avecGain), paye, 0.02 * paye, "seul l'impôt manque (aux frais d'entrée des SCPI près)");
});
test("rééquilibrage : un compte-titres vendu n'est pas vendu une deuxième fois", () => {
  const p = profil({ epargneMensuelle: 0, placements: { livretA: 22950, pea: 200000, cto: 50000 }, pea: { ouvert: true, dateOuverture: "2015-01", versements: 200000, etablissement: "" }, verses: { cto: 25000 } });
  const [avant, apres] = projeterCentral(PLAN, p).central, taux = PLAN.fiscalite.gains;
  assert.ok(avant.classes.bourse - apres.classes.bourse > 50000, "la première année vend plus que le compte-titres");
  // Le compte-titres parti, le gain restant est sur le PEA : l'impôt de sortie ne dépasse plus son taux
  assert.ok((100 * apres.impotPlacements) / apres.gains <= taux.pea + 0.01, `taux moyen ${(100 * apres.impotPlacements) / apres.gains} %`);
});

// ---------------------------------------------------------------- livrets au taux en vigueur
test("plan : les livrets rapportent le taux du Livret A en vigueur", () => {
  assert.equal(PLAN.hypotheses.rendements.securite, TAUX_LIVRETS.livretA);
  assert.equal(PLAN.hypotheses.rendements.projet, TAUX_LIVRETS.livretA);
  assert.ok(!JSON.stringify(FICHES).includes("2 % par an sur les livrets"), "fiche à jour");
});

// ---------------------------------------------------------------- âge : il avance depuis le mois où il a été saisi
test("âge : avance d'un an tous les douze mois depuis la saisie, une seule fois", () => {
  const p = { ...profil({ age: 41 }), ageSaisiLe: "2026-12", conjoint: { ...PROFIL_VIDE.conjoint, age: 39, ageSaisiLe: "2027-06" }, foyer: { actif: true, statut: "marie" } };
  const le = (a, m, q = p) => vieillirProfil(q, new Date(a, m - 1, 15));
  assert.equal(le(2027, 11).profil.age, 41); assert.deepEqual(le(2027, 11).changements, []);
  assert.deepEqual(le(2027, 12).changements, [{ qui: "toi", avant: 41, apres: 42 }]);
  assert.equal(le(2030, 1).profil.age, 44);
  assert.deepEqual(le(2028, 6).changements, [{ qui: "toi", avant: 41, apres: 42 }, { qui: "conjoint", avant: 39, apres: 40 }]);
  const une = le(2030, 1).profil;
  assert.deepEqual(le(2030, 1, une), { profil: une, changements: [] }, "deux ouvertures le même jour");
  assert.equal(le(2030, 12, une).profil.age, 45, "l'anniversaire de saisie reste en décembre");
  assert.equal(p.age, 41, "le profil reçu n'est pas modifié");
  assert.deepEqual(validerProfil(le(2030, 1).profil).corrections, []);
  assert.equal(validerProfil(le(2030, 1).profil).profil.ageSaisiLe, "2029-12", "date gardée à l'enregistrement");
});
test("âge : ancien profil, date future ou illisible, aucun vieillissement inventé", () => {
  const p = profil({ age: 41 }), auj = new Date(2027, 5, 10);
  const sansFiche = vieillirProfil(p, auj);
  assert.equal(sansFiche.profil.age, 41); assert.equal(sansFiche.profil.ageSaisiLe, "2027-06");
  const fiche = vieillirProfil(p, auj, "2026-12-20T10:00:00Z");
  assert.equal(fiche.profil.age, 41); assert.equal(fiche.profil.ageSaisiLe, "2026-12", "dernière modification de la fiche");
  assert.equal(vieillirProfil(p, auj, "2026-02-20T10:00:00Z").profil.age, 42);
  for (const date of ["2031-01", "n'importe quoi", 12]) {
    const r = vieillirProfil({ ...p, ageSaisiLe: date }, auj, "2020-01-01");
    assert.equal(r.profil.age, 41, String(date)); assert.deepEqual(r.changements, []);
  }
  assert.equal(vieillirProfil({ ...p, age: 119, ageSaisiLe: "2000-01" }, auj).profil.age, 120, "borne du profil");
  assert.equal(vieillirProfil({ ...p, conjoint: { ...p.conjoint, age: 30, ageSaisiLe: "2020-01" } }, auj).changements.length, 0, "conjoint sans calcul à deux : pas d'annonce");
});
test("rééquilibrage : un PER, bloqué jusqu'à la retraite, n'est jamais vendu ni imposé", () => {
  const p = profil({ epargneMensuelle: 0, placements: { livretA: 5000, per: 80000 }, verses: { per: 40000 } });
  const q = normaliserFoyer(PLAN, p), v = { ...CLASSES0, bourse: 80000 };
  assert.equal(impotsReequilibrage(PLAN, v, { ...CLASSES0, bourse: 40000 }, { ...CLASSES0, bourse: 40000, securite: 40000 }, q, (e) => tauxGains(PLAN, q, e)), 0);
});

// ---------------------------------------------------------------- « Mon plan » venu d'un fichier, d'un autre appareil ou du navigateur
test("plan : un plan personnalisé fait l'aller-retour sans changer", () => {
  const p = structuredClone(PLAN);
  p.hypotheses.rendements.bourse = 6.5; p.securite.moisDepenses = 4; p.securite.plafondPourcentCapital = null;
  p.paliers.push({ capital: 900000, cibles: { ...p.paliers[0].cibles } }); p.apport.protection.pop();
  p.residence.pays.BE.equivalents = "Compte-titres & pension"; p.etablissements.pea.aConserver = [];
  const r = validerPlan(JSON.parse(JSON.stringify(p)));
  assert.deepEqual(r.corrections, []); assert.deepEqual(r.plan, JSON.parse(JSON.stringify(p)));
  assert.deepEqual(validerPlan(JSON.parse(JSON.stringify(PLAN))), { plan: JSON.parse(JSON.stringify(PLAN)), corrections: [] });
});
test("plan : valeurs dangereuses ou illisibles remplacées par celles du plan par défaut", () => {
  const brut = JSON.parse(JSON.stringify(PLAN));
  brut.inconnu = { x: 1 }; brut.classes.pirate = { libelle: "x" };
  brut.hypotheses.rendements.bourse = "beaucoup"; brut.hypotheses.inflation = 1e300; brut.classes.or.libelle = "<img src=x onerror=alert(1)>";
  brut.classes.bourse.libelle = 'Bourse" onfocus="x'; brut.remplissage.or = ["comptePirate", "orPhysique"]; brut.paliers = "non"; brut.apport.protection = [];
  const { plan, corrections } = validerPlan(brut), chemins = corrections.map((c) => c.chemin);
  assert.equal(plan.inconnu, undefined); assert.equal(plan.classes.pirate, undefined);
  assert.equal(plan.hypotheses.rendements.bourse, PLAN.hypotheses.rendements.bourse); assert.equal(plan.hypotheses.inflation, PLAN.hypotheses.inflation);
  assert.equal(plan.classes.or.libelle, PLAN.classes.or.libelle); assert.ok(!/[<>"]/.test(JSON.stringify(plan.classes.bourse.libelle).slice(1, -1)));
  assert.deepEqual(plan.remplissage.or, ["orPhysique"]); assert.deepEqual(plan.paliers, PLAN.paliers); assert.deepEqual(plan.apport.protection, PLAN.apport.protection);
  for (const c of ["hypotheses.rendements.bourse", "hypotheses.inflation", "classes.or.libelle", "paliers"]) assert.ok(chemins.includes(c), `${c} signalé`);
  for (const [c, v] of [["hypotheses", { correlations: "x" }], ["carrieres", { defaut: "x" }], ["profilsRisque", { defaut: "defaut" }], ["foyer", { ageReference: "x" }]]) {
    assert.deepEqual(validerPlan({ version: PLAN.version, [c]: v }).plan, structuredClone(PLAN), `choix inconnu : ${c}`);
  }
  const proto = validerPlan(JSON.parse('{"__proto__":{"pollue":1},"hypotheses":{"__proto__":{"pollue":1},"inflation":3}}'));
  assert.equal({}.pollue, undefined); assert.equal(proto.plan.hypotheses.pollue, undefined); assert.equal(proto.plan.hypotheses.inflation, 3);
  for (const x of [null, 12, "x", [], undefined]) assert.deepEqual(validerPlan(x).plan, structuredClone(PLAN), String(x));
});
test("plan : illisible, il est mis de côté au lieu d'être écrasé", () => {
  const faux = (init) => { const m = new Map(Object.entries(init)); return { m, get length() { return m.size; }, key: (i) => [...m.keys()][i], getItem: (k) => m.get(k) ?? null, setItem: (k, v) => m.set(k, v), removeItem: (k) => m.delete(k) }; };
  for (const brut of ['{"plan":{"vers', "[1]", '{"plan":"x","majLe":"2026"}']) {
    const s = faux({ planLocal: brut });
    assert.equal(mettreDeCoteIllisibles(s).copies.length, 1, brut); assert.equal(s.getItem("planLocal"), null); assert.ok([...s.m.values()].includes(brut));
  }
  for (const v of [{ plan: null, majLe: "2026-12-28" }, { plan: { version: 3 } }]) assert.equal(mettreDeCoteIllisibles(faux({ planLocal: JSON.stringify(v) })).copies.length, 0);
});

// ---------------------------------------------------------------- profils importés : champs autrefois absents du schéma
test("import : des événements de vie illisibles ne bloquent plus l'application", () => {
  for (const [brut, attendu] of [["n'importe quoi", []], [[null], []], [{ 0: "x" }, []], [[null, { libelle: "Voiture", type: "depense", age: 40, montant: 9000, annees: 1 }], [{ libelle: "Voiture", type: "depense", age: 40, montant: 9000, annees: 1 }]]]) {
    const { profil: p, corrections } = validerProfil({ ...PROFIL_VIDE, evenements: brut });
    assert.deepEqual(p.evenements, attendu, JSON.stringify(brut));
    assert.ok(corrections.some((c) => c.chemin.startsWith("evenements")), "correction signalée");
  }
});
test("import : un événement de vie ne peut porter ni HTML ni valeur hors bornes", () => {
  const html = '"><img src=x onerror=alert(1)>';
  const [e] = validerProfil({ evenements: [{ libelle: "x", type: html, age: html, montant: html, annees: html }] }).profil.evenements;
  assert.deepEqual(e, { libelle: "x", type: "depense", age: null, montant: null, annees: null });
  const [f] = validerProfil({ evenements: [{ libelle: "x", type: "entree", age: 300, montant: 1e300, annees: -4 }] }).profil.evenements;
  assert.deepEqual(f, { libelle: "x", type: "entree", age: 120, montant: 100_000_000, annees: 1 });
});
test("import : un événement de vie valide, même à moitié rempli, n'est pas corrigé", () => {
  const evenements = TYPES_EV.map(([type]) => ({ libelle: "", type, montant: null, annees: null, age: null }));
  const r = validerProfil({ evenements });
  assert.deepEqual(r.corrections, []); assert.deepEqual(r.profil.evenements, evenements);
});
test("import : les champs de carrière de la retraite sont contrôlés comme les autres", () => {
  const r = validerProfil({ retraite: { ageDebutCarriere: "abc", trimestresDeja: 5000, trimestresEnfants: -8, agePension: "<b>", pensionConjoint: -50 } }).profil.retraite;
  assert.deepEqual(r, { ageDebutCarriere: null, trimestresDeja: 200, trimestresEnfants: 0, agePension: null, pensionConjoint: 0 });
  const bon = { ageDebutCarriere: 22, trimestresDeja: 80, trimestresEnfants: null, agePension: 64, pensionConjoint: 900 };
  assert.deepEqual(validerProfil({ retraite: bon }), { profil: { retraite: bon }, corrections: [] });
});

// ---------------------------------------------------------------- mois tapés à la main (Safari sur Mac : champ de texte libre)
test("mois : les écritures courantes sont comprises, le reste est refusé", () => {
  for (const [brut, attendu] of [["2012-03", "2012-03"], ["03/2012", "2012-03"], ["3/2012", "2012-03"], [" 03 / 2012 ", "2012-03"], ["03-2012", "2012-03"], ["2012/3", "2012-03"], ["15/03/2012", "2012-03"], ["2012-03-15", "2012-03"],
    ["", null], ["2012", null], ["13/2012", null], ["00/2012", null], ["03/12", null], ["0012-03", null], ["mars 2012", null], [null, null], [201203, null], ["99/03/2012", null]]) assert.equal(lireMois(brut), attendu, String(brut));
});
test("mois : une date d'ouverture tapée autrement est convertie, une date illisible retirée, et c'est signalé", () => {
  const brut = { pea: { dateOuverture: "03/2012" }, assuranceVie: { dateOuverture: "un jour" }, conjoint: { pea: { dateOuverture: "7/2020" } }, credits: [{ id: "a", finCredit: "05/2031" }] };
  const { profil: p, corrections } = validerProfil(brut);
  assert.equal(p.pea.dateOuverture, "2012-03"); assert.equal(p.assuranceVie.dateOuverture, undefined);
  assert.equal(p.conjoint.pea.dateOuverture, "2020-07"); assert.equal(p.credits[0].finCredit, "2031-05");
  assert.deepEqual(corrections.map((c) => c.chemin).sort(), ["assuranceVie.dateOuverture", "conjoint.pea.dateOuverture", "credits[0].finCredit", "pea.dateOuverture"]);
});
test("mois : une date d'ouverture vidée n'est pas une erreur", () => {
  for (const v of ["", null]) assert.deepEqual(validerProfil({ pea: { dateOuverture: v } }), { profil: { pea: { dateOuverture: v } }, corrections: [] });
});
test("suivi : les relevés datés « 11/2026 » redeviennent lisibles, à leur place dans l'ordre", () => {
  const releves = [{ date: "11/2026", total: 3 }, { date: "2026-09", total: 1 }, { date: "2026-10", total: 2 }];
  const s = lireSuivi({ reference: { date: "9/2026", points: [] }, releves });
  assert.deepEqual(s.releves.map((r) => [r.date, r.total]), [["2026-09", 1], ["2026-10", 2], ["2026-11", 3]]);
  assert.equal(s.reference.date, "2026-09"); assert.equal(releves[0].date, "11/2026", "l'original n'est pas modifié");
  const sain = { reference: null, releves: [{ date: "2026-09" }] }; assert.equal(lireSuivi(sain), sain); assert.equal(lireSuivi(null), null);
});
test("mois : chaque champ de mois porte la garde de saisie (data-mois) et un exemple d'écriture", async () => {
  for (const f of ["index.html", "vues/suivi.js", "vues/profil.js"]) {
    const L = readFileSync(new URL(f, import.meta.url), "utf8").match(/<input[^>]*type="month"[^>]*>|nd\("input", \{ type: "month"[^}]*\}/g) ?? [];
    assert.ok(L.length > 0, f); for (const x of L) assert.ok(/data-mois/.test(x) && /placeholder/.test(x), `${f} : ${x}`);
  }
});

// ---------------------------------------------------------------- enfants : à charge (impôt) ou en tout (succession, retraite)
test("enfants : partis du foyer, ils héritent et comptent pour la retraite, sans donner de part d'impôt", () => {
  const p = profil({ age: 60, salaireNetMensuel: 3000, enfants: 0, nombreEnfants: 3, placements: { livretA: 20000, cto: 600000 } }), sans = { ...p, nombreEnfants: null };
  assert.equal(entreeDepuisProfil(p).enfants, 3); assert.equal(entreeDepuisProfil(sans).enfants, 0);
  assert.equal(reserveAVTransmissible(p), 3 * 152500);
  assert.equal(foyerFiscal(p).parts, 1);
  const est = (q) => estimerPension(PLAN, q, { ageArret: 64 }).demande.net;
  proche(est(p) / est(sans), 1.1, 0.001, "+10 % pour trois enfants");
});
test("enfants : sans nombre total saisi, ce sont les enfants à charge, comme avant", () => {
  for (const vide of [undefined, null, ""]) assert.equal(nombreEnfants({ enfants: 2, nombreEnfants: vide }), 2);
  assert.equal(nombreEnfants({ enfants: 2, nombreEnfants: 0 }), 0, "zéro saisi est une réponse (enfants du conjoint)"); assert.equal(nombreEnfants({}), 0);
});
test("enfants : moins d'enfants en tout que d'enfants à charge est signalé, sans rien changer", () => {
  const signale = (o) => incoherencesProfil(profil(o)).some((i) => i.chemin === "nombreEnfants");
  assert.ok(signale({ enfants: 3, nombreEnfants: 1 })); assert.ok(!signale({ enfants: 1, nombreEnfants: 3 })); assert.ok(!signale({ enfants: 3, nombreEnfants: null }));
});
const retraits = (o) => {
  const p = validerProfil({ ...PROFIL_VIDE, age: 45, statutPro: "stable", salaireNetMensuel: 4500, epargneMensuelle: 1200, depensesMensuelles: 2500, placements: { per: 150000, pea: 80000, livretA: 20000 },
    pea: { ouvert: true, versements: 60000, dateOuverture: "2015-01" }, retraite: { revenu: 4500, modePension: "manuel", pension: 2200 }, ...o }).profil;
  return projeterCentral(PLAN, p).central.filter((x) => x.impotRetraits != null).map((x) => x.impotRetraits);
};
test("retraite : un enfant à charge à 45 ans ne donne plus de part d'impôt vingt ans plus tard", () => {
  const total = (enfants) => retraits({ enfants, nombreEnfants: 0 }).reduce((s, x) => s + x, 0);
  assert.ok(total(0) > 1000, "le cas paie bien de l'impôt"); proche(total(2), total(0), 1); proche(total(3), total(0), 1);
});
test("retraite : un enfant encore à charge au moment du départ compte pour les premières années", () => {
  const retraite = { age: 64, statutPro: "retraite", epargneMensuelle: 0, placements: { per: 500000, livretA: 20000 } };
  assert.ok(retraits({ ...retraite, enfants: 2, nombreEnfants: 0 })[0] < retraits({ ...retraite, enfants: 0 })[0] - 50);
});

// ---------------------------------------------------------------- « ta retraite tient » : le besoin est couvert, pas « il reste des placements »
const retraite = (o = {}, r = {}) => validerProfil({ ...PROFIL_VIDE, age: 70, statutPro: "retraite", salaireNetMensuel: 2500, epargneMensuelle: 0, depensesMensuelles: 1800, placements: { livretA: 500 },
  retraite: { revenu: 1800, modePension: "manuel", pension: 2500, ...r }, ...o }).profil;
const verdict = (p) => projeter(PLAN, p, { tirages: 100 }).retraite;
test("retraite : une pension qui couvre le besoin suffit, même sans aucun placement", () => {
  for (const placements of [{ livretA: 500 }, {}]) assert.equal(verdict(retraite({ placements })).probaDure, 1);
  assert.ok(verdict(retraite({ placements: {} })).revenuConsomme > 2490, "revenu possible : au moins la pension");
});
test("retraite : un besoin non couvert échoue, une fois les placements épuisés", () => {
  const R = verdict(retraite({}, { revenu: 3000 })); assert.equal(R.probaDure, 0); assert.equal(R.manqueA, 70, "500 € ne paient pas une année");
});
test("retraite : arrêter avant la pension sans de quoi tenir jusque-là échoue, même si la pension suffit ensuite", () => {
  const p = retraite({ age: 60, statutPro: "stable", placements: { livretA: 10000 } }, { revenu: 1800, ageDepart: 60, pension: 2500, agePension: 64 });
  assert.equal(verdict(p).probaDure, 0);
});
test("retraite : une dépense que ni la pension ni les placements ne paient compte comme un manque", () => {
  const voiture = (montant) => retraite({ evenements: [{ libelle: "Voiture", type: "depense", age: 80, montant, annees: 1 }] });
  assert.equal(verdict(voiture(60000)).probaDure, 0); assert.equal(verdict(voiture(5000)).probaDure, 1, "le surplus de pension de l'année la paie");
});
test("retraite : même règle pour l'âge de départ, le capital nécessaire et les périodes passées", () => {
  const p = retraite({ evenements: [{ libelle: "Voiture", type: "depense", age: 80, montant: 5000, annees: 1 }] }); // vide les placements, sans manque
  assert.equal(evaluerRetraite(contexteRetraite(PLAN, p), { age: 70, scenarios: 50 }).dure, true);
  assert.equal(evaluerRetraite(contexteRetraite(PLAN, p), { age: 70 }).dure, true);
  assert.ok(capitalNecessaire(PLAN, p).capital < 1);
});

// ---------------------------------------------------------------- couple : le calcul suit l'âge moyen, les âges saisis sont les tiens
test("couple : un événement prévu à ton âge arrive à ton âge, pas à l'âge moyen", () => {
  const recu = (ageConjoint) => {
    const p = validerProfil({ ...PROFIL_VIDE, age: 50, statutPro: "stable", salaireNetMensuel: 3000, epargneMensuelle: 800, depensesMensuelles: 3700, placements: { livretA: 30000 }, foyer: { actif: true, statut: "marie" },
      conjoint: { age: ageConjoint, salaireNetMensuel: 1500 }, evenements: [{ libelle: "Don", type: "entree", age: 55, montant: 100000, annees: 1 }] }).profil;
    const c = projeterCentral(PLAN, p).central; return 50 + c.findIndex((x, i) => i && x.financier - c[i - 1].financier > 90000) - 1;
  };
  assert.deepEqual([50, 40, 60, 47].map(recu), [55, 55, 55, 55]);
});
test("couple : écart entre ton âge et l'âge moyen utilisé par le calcul", () => {
  const p = (o) => ({ age: 50, conjoint: { age: 40 }, foyer: { actif: true, statut: "marie" }, ...o });
  assert.equal(ecartAgeFoyer(PLAN, p()), 5); assert.equal(ecartAgeFoyer(PLAN, p({ foyer: { actif: false } })), 0);
  assert.equal(ecartAgeFoyer(PLAN, p({ foyer: { actif: true, statut: "concubin", vue: "moi" } })), 0, "calcul pour toi seul");
});

// ================================================================ points 8 à 15 de la revue : calculs et règles
test("impôt des salaires : la CSG non déductible est imposable, l'abattement de 10 % est plafonné par personne", () => {
  // 3 000 € nets par mois, une part : t = 1 977,69 + 30 % × (0,9 × 1,03653 × (36 000 + t) − 29 579) → 4 414 €
  proche(12 * decomposerSalaire(3000).impotMensuel, 4414, 3);
  const { taux, plafond } = FISCALITE.independants.abattement10, k = 1 + (FISCALITE.csgNonDeductible.taux / 100) * (FISCALITE.csgNonDeductible.assietteSalaire / 100) / 0.78;
  proche(salaireImposable(30000), 30000 * k * (1 - taux / 100), 0.01);
  proche(salaireImposable(300000), 300000 * k - plafond, 0.01, "plafond d'une personne");
  proche(salaireImposable(300000, 0.5), 300000 * k - 2 * plafond, 0.01, "deux salaires égaux : deux plafonds");
});
test("impôt des pensions : la CSG non déductible est imposable aussi", () => {
  const imposable = revenuImposablePension(36000 * (1 + FISCALITE.csgNonDeductible.taux / 90));
  proche(pensionsApresImpot([3000], { commun: false })[0], 3000 - impotBareme(imposable, 1).impot / 12, 0.01);
});
test("retraite de base : 24 ou 23 meilleures années avec des trimestres pour enfant", () => {
  const p = { ...profil({ age: 40, salaireNetMensuel: 2500 }), enfants: 0 };
  const est = (o, trimestresEnfants) => estimerPension(PLAN, { ...p, ...o }, { ageDebut: 22, ageArret: 64, trimestresEnfants });
  assert.equal(est({ nombreEnfants: 0 }, 0).meilleuresAnnees, 25);
  assert.equal(est({ nombreEnfants: 2 }, 0).meilleuresAnnees, 25, "sans trimestre pour enfant : 25 ans");
  assert.equal(est({ nombreEnfants: 1 }, 8).meilleuresAnnees, 24);
  assert.equal(est({ nombreEnfants: 3 }, 24).meilleuresAnnees, 23);
  assert.equal(est({ nombreEnfants: null }, 16).meilleuresAnnees, 23, "nombre d'enfants non saisi : déduit des trimestres");
  assert.ok(est({ nombreEnfants: 2 }, 16).demande.base > est({ nombreEnfants: 2 }, 0).demande.base);
});
test("revenu voulu à la retraite non saisi : 75 % des salaires du foyer, pas 2 000 € pour tous", () => {
  const revenu = (o) => projeterCentral(PLAN, validerProfil({ ...PROFIL_VIDE, age: 40, statutPro: "stable", ...o }).profil).retraite.revenu;
  assert.equal(revenu({ salaireNetMensuel: 2400 }), 1800);
  assert.equal(revenu({ salaireNetMensuel: 3000, foyer: { actif: true, statut: "marie" }, conjoint: { age: 40, salaireNetMensuel: 2300 } }), 4000);
  assert.equal(revenu({ salaireNetMensuel: 0 }), PLAN.retraite.revenuMensuelDefaut, "aucun salaire : valeur du plan");
  assert.equal(revenu({ salaireNetMensuel: 3000, retraite: { revenu: 2100 } }), 2100, "valeur saisie : intacte");
});
test("succession : les crédits en cours sont déduits, le crédit du logement une seule fois", () => {
  const p = validerProfil({ ...PROFIL_VIDE, age: 60, nombreEnfants: 1, placements: { livretA: 300000 }, credits: [{ id: "a", type: "auto", libelle: "Voiture", capitalRestant: 12000, taux: 4 }, { id: "b", type: "conso", capitalRestant: 0 }] }).profil;
  const d = entreeDepuisProfil(p).dettes;
  assert.deepEqual(d.map((x) => [x.libelle, x.montant]), [["Voiture", 12000]]);
  const L = validerProfil({ ...p, proprietaire: true, logement: { valeur: 200000, creditRestant: 50000 }, succession: { quotiteAssuranceEmprunteur: 0 } }).profil;
  assert.equal(entreeDepuisProfil(L).dettes.reduce((s, x) => s + x.montant, 0), 62000);
});
test("plus-value immobilière : forfait travaux au-delà de cinq ans, pas à cinq ans pile", () => {
  proche(plusValueImmo(100000, 200000, 5).pv, 92500, 0.01);
  proche(plusValueImmo(100000, 200000, 6).pv, 77500, 0.01);
});
const acheteur = (o = {}) => validerProfil({ ...PROFIL_VIDE, age: 40, statutPro: "stable", salaireNetMensuel: 4000, epargneMensuelle: 0, depensesMensuelles: 2000, retraite: { revenu: 1000 },
  projetRP: { actif: true, prix: 300000, type: "ancien", imperatif: true, horizonAnnees: 0 }, ...o }).profil;
test("achat impossible : l'ancien logement n'est pas vendu", () => {
  const p = acheteur({ salaireNetMensuel: 1200, placements: { livretA: 1000 }, proprietaire: true, logement: { valeur: 60000, usage: "rp", vendrePourAchat: true, creditRestant: 0 }, projetRP: { actif: true, prix: 900000, type: "ancien", imperatif: true, horizonAnnees: 1 } });
  const c = projeterCentral(PLAN, p).central, y = c.findIndex((x) => x.evenement === "achat-impossible");
  assert.ok(y >= 0, "achat impossible dans ce cas d'essai"); assert.ok(c[y + 1].bien > 50000, "toujours propriétaire");
});
test("achat : l'impôt sur les gains vendus pour l'apport est payé", () => {
  const p = (versements) => acheteur({ placements: { pea: 150000 }, pea: { ouvert: true, dateOuverture: "2015-01", versements } });
  const apres = (versements) => projeterCentral(PLAN, p(versements)).central.find((x) => x.evenement === "achat").financier;
  const ecart = apres(150000) - apres(50000);
  assert.ok(ecart > 1000, `gains de 100 000 € : impôt payé (${Math.round(ecart)} €)`); assert.ok(ecart < 100000 * 0.186 + 1);
});
test("achat à date fixée : l'échéance se rapproche avec le temps", () => {
  const p = { ...profil({ age: 41 }), ageSaisiLe: "2026-12", projetRP: { ...PROFIL_VIDE.projetRP, actif: true, imperatif: true, horizonAnnees: 5, horizonAnneesSaisiLe: "2026-12" } };
  const le = (a, m) => vieillirProfil(p, new Date(a, m - 1, 15));
  assert.equal(le(2027, 11).profil.projetRP.horizonAnnees, 5);
  const r = le(2028, 12); assert.equal(r.profil.projetRP.horizonAnnees, 3); assert.equal(r.profil.projetRP.horizonAnneesSaisiLe, "2028-12");
  assert.deepEqual(r.changements.find((x) => x.qui === "achat"), { qui: "achat", avant: 5, apres: 3 });
  assert.equal(le(2040, 1).profil.projetRP.horizonAnnees, 0, "jamais négatif");
  assert.equal(validerProfil(r.profil).profil.projetRP.horizonAnneesSaisiLe, "2028-12", "date gardée");
  const libre = vieillirProfil({ ...p, projetRP: { ...p.projetRP, imperatif: false } }, new Date(2028, 11, 15)); assert.equal(libre.profil.projetRP.horizonAnnees, 5, "date non fixée : rien ne bouge");
});

// ---------------------------------------------------------------- publication, vitesse, agenda (points 26 à 33 de la revue)
const lireFichier = (f) => readFileSync(new URL(f, import.meta.url), "utf8");
test("agenda : l'export .ics est un calendrier valide, sans doublon à la réimportation", async () => {
  const { versICS } = await import("./calendrier.js");
  const ev = [{ date: new Date(2027, 1, 1), titre: "PEA : 5 ans, enfin", detail: `Ligne 1\nLigne; 2 ${"é".repeat(60)}`, approx: true, qui: "Léa" }, { date: new Date(2026, 11, 29), titre: "Dernier jour", detail: "J", jourPrecis: true }];
  const t = versICS(ev, new Date(Date.UTC(2026, 11, 28, 9, 0, 0)));
  const plat = t.replace(/\r\n /g, "");
  assert.ok(t.startsWith("BEGIN:VCALENDAR\r\nVERSION:2.0\r\nPRODID:") && t.endsWith("END:VCALENDAR\r\n"));
  assert.ok(t.split("\r\n").every((l) => Buffer.byteLength(l) <= 75), "lignes de 75 octets au plus");
  assert.ok(!/[^\r]\n/.test(t), "fins de ligne CRLF seulement");
  assert.match(plat, /SUMMARY:PEA : 5 ans\\, enfin · Léa\r\n/);
  assert.match(plat, /DTSTART;VALUE=DATE:20270201\r\nDTEND;VALUE=DATE:20270202\r\n/);
  assert.match(plat, /DTSTART;VALUE=DATE:20261229\r\nDTEND;VALUE=DATE:20261230\r\n/);
  assert.match(plat, /DESCRIPTION:Ligne 1\\nLigne\\; 2 é+ \(date approximative\)\r\n/);
  assert.match(plat, /DTSTAMP:20261228T090000Z/);
  const uid = (x) => x.replace(/\r\n /g, "").match(/UID:.*/g);
  assert.equal(new Set(uid(t)).size, 2);
  assert.deepEqual(uid(versICS(ev, new Date())), uid(t));
});
test("vitesse : index.html précharge tous les modules du démarrage, et eux seuls", () => {
  const vus = new Set(), suivre = (f) => { if (vus.has(f)) return; vus.add(f);
    for (const m of lireFichier(f).matchAll(/^(?:import|export)\s[^;]*?from\s+"(\.[^"]+)"|^import\s+"(\.[^"]+)"/gm)) suivre(new URL(m[1] ?? m[2], `http://x/${f}`).pathname.slice(1)); };
  suivre("ui/secours.js"); suivre("app.js");
  const html = lireFichier("index.html"), precharges = [...html.matchAll(/<link rel="modulepreload" href="([^"]+)">/g)].map((m) => m[1]);
  assert.ok(vus.size > 40);
  assert.deepEqual([...precharges].sort(), [...vus].filter((f) => f.endsWith(".js")).sort());
});
test("taux de change : le site public les demande à la même adresse que l'application", async () => {
  const { onRequestGet } = await import("./functions/api/taux.js");
  const vrai = globalThis.fetch;
  try {
    globalThis.fetch = async () => new Response("<Cube time='2026-12-28'><Cube currency='USD' rate='1.17'/><Cube currency='GBP' rate='0.87'/></Cube>");
    const r = await onRequestGet();
    assert.equal(r.status, 200);
    assert.deepEqual(await r.json(), { date: "2026-12-28", source: "BCE", base: "EUR", taux: { USD: 1.17, GBP: 0.87 } });
    assert.match(r.headers.get("Cache-Control"), /max-age=21600/);
    assert.equal(r.headers.get("X-Content-Type-Options"), "nosniff");
    globalThis.fetch = async () => { throw new Error("panne"); };
    assert.equal((await onRequestGet()).status, 502);
  } finally { globalThis.fetch = vrai; }
  assert.match(lireFichier(".assetsignore"), /^functions$/m);
});
test("ancien stockage partagé : plus aucun code qui en dépend", () => {
  for (const f of ["app.js", "types.d.ts", ...["ui", "vues"].flatMap((d) => readdirSync(new URL(d, import.meta.url)).map((n) => `${d}/${n}`))])
    assert.doesNotMatch(lireFichier(f), /window\.claude|etat\.db\b|etat\.auteur|etat\.downloads|peutEnregistrer|proches\.(mode|auteur|moi)\b/, f);
});
test("abondements des entreprises : une date de vérification, signalée après un an", async () => {
  const { ENTREPRISES_VERIFIE_LE, entreprisesARelire } = await import("./entreprises.js");
  assert.match(ENTREPRISES_VERIFIE_LE, /^\d{4}-\d{2}-\d{2}$/);
  assert.equal(entreprisesARelire(new Date(`${ENTREPRISES_VERIFIE_LE}T12:00:00`)), false);
  assert.equal(entreprisesARelire(new Date("2028-01-01T12:00:00")), true);
});

// ================================================================ deuxième revue (28 décembre 2026)
test("deux onglets : la fusion garde ce que chacun a changé, et la saisie en cours l'emporte sur un même champ", () => {
  const base = { age: 30, salaire: 2000, placements: { pea: 100, livretA: 50 }, credits: [{ mensualite: 200 }] };
  const moi = { ...base, age: 31, placements: { pea: 100, livretA: 70 } }, autre = { ...base, salaire: 2600, placements: { pea: 150, livretA: 60 }, credits: [] };
  assert.deepEqual(fusionTrois(base, moi, autre), { age: 31, salaire: 2600, placements: { pea: 150, livretA: 70 }, credits: [] });
  assert.deepEqual(fusionTrois(base, base, autre), autre);
  assert.deepEqual(fusionTrois(base, moi, base), moi);
  assert.deepEqual(fusionTrois({ a: 1, b: 2 }, { a: 1 }, { a: 1, b: 2, c: 3 }), { a: 1, c: 3 }); // retiré ici, ajouté là-bas
});

test("deux onglets enregistrent au même instant : la saisie écrasée est reprise, une vraie marche arrière est respectée", () => {
  const T = Date.parse("2026-12-28T20:00:00.000Z"), iso = (ms) => new Date(T + ms).toISOString();
  const e = { base: { age: 30, epargne: 300 }, baseLe: iso(-60000), ecrit: { age: 30, epargne: 410 }, le: iso(0) };
  const lire = (lue, le, quand = 50) => rattraperEcriture(e, lue, le, T + quand);
  assert.deepEqual(lire({ age: 31, epargne: 300 }, iso(4)), { age: 31, epargne: 410 }, "écrite 4 ms après : elle ignorait notre saisie");
  assert.deepEqual(lire({ age: 31, epargne: 300 }, iso(-4)), { age: 31, epargne: 410 }, "écrite 4 ms avant, arrivée après");
  assert.deepEqual(lire({ age: 30, epargne: 300 }, iso(-60000)), { age: 30, epargne: 410 }, "l'ancienne version revient avec un autre profil");
  assert.deepEqual(lire({ age: 30, epargne: 420 }, iso(4)), { age: 30, epargne: 420 }, "même champ : la fiche enregistrée l'emporte");
  assert.equal(lire({ age: 30, epargne: 300 }, iso(1500), 1600), null, "remise à 300 € plus tard, dans l'autre onglet : respectée");
  assert.equal(lire({ age: 30, epargne: 300 }, iso(-60000), 6000), null, "ancienne sauvegarde importée ensuite : respectée");
  assert.equal(rattraperEcriture(null, {}, iso(0), T), null);
});
test("synchro : un site sans serveur (404 en HTML) n'est pas pris pour un groupe vide, une panne passagère non plus", async () => {
  const rep = (corps, status, type) => async () => new Response(corps, { status, headers: { "Content-Type": type } });
  const lire = (fetch) => lireDistant(code, { fetch }), code = genererCode();
  assert.equal(await lire(rep('{"erreur":"introuvable"}', 404, "application/json")), null); // vrai serveur, groupe encore vide
  await assert.rejects(lire(rep("<!doctype html>", 404, "text/html")), { code: "sync_absente" });
  await assert.rejects(lire(rep("<!doctype html>", 200, "text/html")), { code: "sync_absente" }); // hébergeur qui répond l'accueil à toute adresse
  await assert.rejects(lire(rep("<html>Bad gateway</html>", 502, "text/html")), { code: "http_502" });
});

// ---------------------------------------------------------------- achat et retraite
const avecPension = (o) => { const p = profil(o); p.retraite = { ...PROFIL_VIDE.retraite, ...(o.retraite ?? {}) }; p.retraite = { ...p.retraite, ...pensionAutomatique(PLAN, normaliserFoyer(PLAN, p)) }; return p; };
const futurAcheteur = (o = {}) => avecPension({ age: 34, salaireNetMensuel: 2900, epargneMensuelle: 600, depensesMensuelles: 2300, loyerMensuel: 0, placements: { livretA: 11000, pea: 14000, assuranceVie: 6000, cto: 3000, pel: 4000 },
  projetRP: { ...PROFIL_VIDE.projetRP, actif: true, prix: 260000, type: "ancien", horizonAnnees: 5 }, retraite: { ageDepart: 64 }, ...o });
const enEurosDuJour = (v, i) => v / Math.pow(1 + PLAN.hypotheses.inflation / 100, i);

test("capital nécessaire : égal au capital prévu plus la somme qu'il faudrait vraiment ajouter pour tenir", () => {
  for (const [nom, p] of [["achat, loyer non saisi", futurAcheteur()], ["achat, loyer 700", futurAcheteur({ loyerMensuel: 700, retraite: { ageDepart: 64, revenu: 3200 } })], ["locataire", avecPension({ loyerMensuel: 800, epargneMensuelle: 100, placements: { livretA: 9000, pea: 30000 }, retraite: { ageDepart: 64, revenu: 3200 } })]]) {
    const r = projeterCentral(PLAN, p), i = r.iR, age = r.central[i].age;
    assert.ok(r.retraite.manqueA, `${nom} : l'argent manque, sinon le test ne prouve rien`);
    // La somme manquante, versée juste avant le départ, cherchée par dichotomie sur la projection normale
    let bas = 0, haut = 3e6;
    for (let k = 0; k < 20; k++) { const m = (bas + haut) / 2; const q = { ...p, evenements: [{ type: "entree", age: age - 1, montant: m, annees: 1, libelle: "x" }] }; if (projeterCentral(PLAN, q).retraite.manqueA == null) haut = m; else bas = m; }
    const attendu = enEurosDuJour(r.central[i].financier, i) + haut, obtenu = enEurosDuJour(capitalNecessaire(PLAN, p).capital, i);
    proche(obtenu, attendu, 0.05 * attendu, nom);
  }
});
test("retraite : ce que la pension laisse au-delà du revenu voulu paie les charges du logement avant les placements", () => {
  const p = futurAcheteur({ loyerMensuel: 900, epargneMensuelle: 900 }), pension = p.retraite.pension;
  const finale = (revenu) => { const r = projeterCentral(PLAN, { ...p, retraite: { ...p.retraite, revenu } }); return enEurosDuJour(r.central.at(-1).financier, r.central.length - 1); };
  const gain = finale(pension - 200) - finale(pension);
  assert.ok(gain > 200 * 12 * 20, `200 € de moins dépensés par mois pendant 30 ans se retrouvent dans les placements : ${Math.round(gain)} €`);
});
test("liberté financière : les charges du logement comptent, et rien n'est « couvert » si l'argent manque", () => {
  const p = futurAcheteur(), r = projeterCentral(PLAN, p), L = libertePatrimoine(r, PLAN.hypotheses);
  assert.ok(r.retraite.manqueA, "l'argent manque avant la fin");
  assert.ok(r.retraite.chargesLogement > 250 && r.retraite.chargesLogement < 400, `charges mensuelles en euros d'aujourd'hui : ${r.retraite.chargesLogement}`);
  proche(L.besoinAn, 12 * Math.max(0, r.retraite.revenu + r.retraite.chargesLogement - r.retraite.pension), 1, "besoin annuel");
  assert.equal(L.couverte, false);
  const locataire = projeterCentral(PLAN, avecPension({ loyerMensuel: 800, placements: { livretA: 9000, pea: 30000 }, retraite: { ageDepart: 64, revenu: 1000 } }));
  assert.equal(locataire.retraite.chargesLogement, 0);
  assert.equal(libertePatrimoine(locataire, PLAN.hypotheses).couverte, true);
  // Départ avant la retraite publique : elle suffira plus tard, mais il faut tenir jusque-là
  const tot = projeterCentral(PLAN, avecPension({ age: 50, epargneMensuelle: 0, placements: { livretA: 5000 }, retraite: { ageDepart: 56, revenu: 900 } }));
  assert.ok(tot.retraite.manqueA && !libertePatrimoine(tot, PLAN.hypotheses).couverte);
});
test("achat : l'épargne vidée après l'achat est annoncée, avec le loyer à indiquer s'il manque", () => {
  const p = futurAcheteur(), r = projeterCentral(PLAN, p);
  assert.ok(r.achatVide > 38 && r.achatVide < 64, `âge où l'épargne est vide : ${r.achatVide}`);
  const consigne = (q) => analyser(PLAN, q).consignes.map((c) => c.texte).find((t) => /après l'achat/i.test(t)) ?? "";
  assert.match(consigne(p), /il manquerait environ .*par mois/);
  assert.match(consigne(p), /Si tu paies un loyer, indique-le/);
  const paye = futurAcheteur({ loyerMensuel: 900 });
  assert.equal(projeterCentral(PLAN, paye).achatVide, null);
  assert.equal(consigne(paye), "");
  assert.doesNotMatch(consigne(futurAcheteur({ loyerMensuel: 300 })), /Si tu paies un loyer/);
});
test("achat après la retraite : le registre fiscal suit l'argent sorti pour l'apport", () => {
  const p = avecPension({ age: 60, salaireNetMensuel: 4000, epargneMensuelle: 1000, placements: { livretA: 22950, pea: 200000, cto: 150000 }, pea: { ouvert: true, dateOuverture: "2012-01", versements: 90000 }, retraite: { ageDepart: 63, revenu: 2500 },
    projetLocatif: { ...PROFIL_VIDE.projetLocatif, actif: true, prix: 120000, apport: 60000, loyer: 700, age: 65 } });
  const r = projeterCentral(PLAN, p);
  assert.ok(r.central.some((x) => x.locatif === "achat"), "l'achat locatif a bien lieu à la retraite");
  const pire = Math.max(...r.central.map((x) => x.ecartRegistre ?? 0));
  assert.ok(pire < 5, `écart entre le registre et les placements : ${Math.round(pire)} €`);
});
test("locatif : pas de rendement inventé quand la mise est nulle ou que le bien se paie tout seul", () => {
  assert.equal(triAnnuel([0, 100, 100]), null); // aucune mise : le rendement n'a pas de sens
  assert.equal(triAnnuel([-1, 5000, 5000]), null); // hors des bornes : 100 % serait un plafond, pas un résultat
  proche(triAnnuel([-100, 10, 110]), 0.1, 1e-9, "TRI normal");
  const an = (prix, apport, loyer) => { const p = profil({ projetLocatif: { ...PROFIL_VIDE.projetLocatif, actif: true, prix, apport, loyer, age: 45 } }); return analyseLocatif(PLAN, projetLocatifDe(PLAN, normaliserFoyer(PLAN, p)), 20); };
  for (const apport of [0, 1, 3000]) { const a = an(60000, apport, 1000); assert.equal(a.tri, null, `TRI, apport ${apport}`); assert.equal(a.triPEA, null, `PEA, apport ${apport}`); }
  const normal = an(200000, 40000, 800); assert.ok(normal.tri > 0 && normal.tri < 0.2 && normal.triPEA > 0, JSON.stringify([normal.tri, normal.triPEA]));
});
test("liberté financière : un capital que l'achat va vider n'est pas « déjà atteint »", () => {
  const L = libertePatrimoine(projeterCentral(PLAN, futurAcheteur()), PLAN.hypotheses);
  assert.deepEqual([L.fire, L.coast], [null, null]); // 38 000 € aujourd'hui pour 37 800 € visés, mais vidés par l'achat
  const sans = libertePatrimoine(projeterCentral(PLAN, avecPension({ age: 40, epargneMensuelle: 1500, placements: { livretA: 20000, pea: 60000 }, retraite: { ageDepart: 64, revenu: 2700 } })), PLAN.hypotheses);
  assert.ok(sans.fire && sans.coast && sans.coast.age <= sans.fire.age, "sans achat, les deux âges restent donnés");
});

// ---------------------------------------------------------------- barèmes, agenda, dates
test("indépendants : points de retraite complémentaire aux valeurs de l'année des barèmes", () => {
  const I = PLAN.retraitePublique.independants;
  assert.deepEqual([I.rciValeurPoint, I.rciValeurAchat], [1.347, 21.726]); // circulaire Cnav 2025-31 du 22 décembre 2025
  proche(I.rciValeurPoint / I.rciValeurAchat, 0.062, 0.0001, "taux de rendement fixé par le régime : 6,2 %");
  assert.doesNotMatch(lireFichier("pension.js"), /1\.335|21\.532/);
});
test("PER : le report des plafonds est de 5 ans seulement pour ceux nés depuis 2026", async () => {
  const { echeancesProfil } = await import("./calendrier.js");
  const p = normaliserFoyer(PLAN, profil({ salaireNetMensuel: 5000, tmi: "30", epargneMensuelle: 1500, placements: { livretA: 22950, pea: 20000, per: 5000 } }));
  const ev = echeancesProfil(PLAN, p, { releves: [] }).find((e) => /verser avant le 31/.test(e.titre));
  assert.ok(ev, "l'échéance existe pour ce profil");
  assert.match(ev.detail, /5 ans pour ceux nés à partir de 2026, 3 ans pour les années d'avant/);
});
test("PEA : solde sans total versé, le total est demandé au lieu d'annoncer 0 €", () => {
  const pea = (versements) => analyser(PLAN, profil({ placements: { pea: 40000, livretA: 10000 }, pea: { ouvert: true, dateOuverture: "2020-01", versements, etablissement: "" } })).consignes.map((c) => c.texte).filter((t) => /PEA/.test(t)).join("\n");
  for (const v of [0, null]) { assert.doesNotMatch(pea(v), /0 € versés|Reste 150/); assert.match(pea(v), /Indique le total versé sur ton PEA/); }
  assert.match(pea(30000).replace(/\s/g, " "), /30 000 € versés sur 150 000 €/);
});
test("agenda : réexporté plus tard, un événement est mis à jour au lieu d'être ajouté une deuxième fois", async () => {
  const { versICS, echeancesProfil, echeancesGenerales } = await import("./calendrier.js");
  const uids = (evts) => versICS(evts).replace(/\r\n /g, "").match(/UID:.*/g);
  const [a] = uids([{ date: new Date(2027, 1, 1), titre: "Vers 48 ans : début du passage vers la prudence", detail: "x" }]);
  assert.equal(uids([{ date: new Date(2027, 5, 1), titre: "Vers 49 ans : début du passage vers la prudence", detail: "x" }])[0], a, "date et âge recalculés : même événement");
  const p = normaliserFoyer(PLAN, profil({ salaireNetMensuel: 5000, tmi: "30", epargneMensuelle: 1500, placements: { livretA: 22950, pea: 20000, cto: 5000, per: 5000 }, assuranceVie: { ouverte: true, dateOuverture: "2024-01", type: "" } }));
  const tous = [...echeancesProfil(PLAN, p, { releves: [] }), ...echeancesGenerales(PLAN)];
  assert.equal(new Set(uids(tous)).size, tous.length, "deux événements différents gardent deux identifiants");
  const livrets = echeancesGenerales(PLAN).filter((e) => /taux des livrets/.test(e.titre));
  assert.equal(new Set(uids(livrets)).size, 2, "février et août restent distincts");
  assert.notEqual(uids([{ ...livrets[0], periode: "2027-02" }])[0], uids([{ ...livrets[0], periode: "2028-02" }])[0], "d'une année à l'autre aussi");
});
test("dates : aucune année écrite à la main là où la donnée la porte déjà", async () => {
  const profilJs = lireFichier("vues/profil.js");
  assert.doesNotMatch(profilJs, /juillet 2024 à juin 2026|Plafond légal en 2026|cotisations versées en 2026/);
  assert.doesNotMatch(lireFichier("vues/mon-plan.js"), /déduction 2026/);
  assert.doesNotMatch(lireFichier("vues/fiches.js"), /novembre 2026/);
  assert.doesNotMatch(lireFichier("lexique.js"), /octobre 2026|18,6 %/);
  assert.doesNotMatch(lireFichier("evolution-fiscale.js"), /pas encore promulgué/);
  assert.doesNotMatch(lireFichier("index.html"), /min="2026"/);
});

// ---------------------------------------------------------------- textes : tutoiement, mots compréhensibles, profil de risque
test("textes : l'appli tutoie partout, « vous » ne désigne que le couple", () => {
  const fautes = [];
  for (const f of ["index.html", "app.js", "alertes.js", "credits.js", "calendrier.js", "recap.js", "locatif.js", "achat.js", "moteur.js", "releves.js", "ui/commun.js", "vues/profil.js", "vues/suivi.js", "vues/retraite.js", "vues/trajectoire.js", "vues/accueil.js", "vues/mon-plan.js", "vues/fiches.js"])
    for (const l of lireFichier(f).split("\n")) {
      if (/^\s*(\/\/|\*|\/\*)/.test(l)) continue;
      for (const m of l.matchAll(/\b(?:renseignez|vérifiez|saisissez|indiquez|choisissez|cliquez|entrez|ajoutez|si vous|votre)\b.{0,30}/gi)) if (!/^si vous (deux|êtes en couple)/i.test(m[0])) fautes.push(`${f} : ${m[0]}`);
    }
  assert.deepEqual(fautes, []);
});
test("textes : ni « What-If », ni nom de fichier, ni chemin technique à l'écran", () => {
  for (const f of ["app.js", "ui/proches.js", "assistant.js"]) for (const l of lireFichier(f).split("\n")) if (!/^\s*(\/\/|\*|\/\*)/.test(l)) assert.doesNotMatch(l.replace(/\/\/ .*$/, "").replace(/console\.\w+\([^)]*\)/g, ""), /What-If/, f);
  assert.doesNotMatch(lireFichier("vues/mon-plan.js"), /fichier plan\.js/);
  const libelles = { "placements.pea": "PEA", "projetRP.prix": "Prix du bien", "logement.creditRestant": "Crédit restant à rembourser (ta part)", age: "Âge" };
  const lignes = decrireCorrections([
    { chemin: "placements.pea", avant: "abc", apres: 0, raison: "type" }, { chemin: "projetRP.prix", avant: -5, apres: 0, raison: "borne" },
    { chemin: "logement.creditRestant", avant: -1, apres: 0, raison: "borne" }, { chemin: "credits[1].taux", avant: 99, apres: 30, raison: "borne" },
    { chemin: "comptesEtrangers[0].champInconnu", avant: 1, apres: undefined, raison: "type" }, { chemin: "age", avant: 500, apres: 120, raison: "borne" }, { chemin: "retraite", avant: 42, apres: {}, raison: "structure" }, { chemin: "", avant: undefined, apres: undefined, raison: "structure" },
  ], (c) => libelles[c]).map((l) => l.texte.replace(/\s/g, " "));
  assert.deepEqual(lignes.map((t) => t.split(" : ")[0]), ["Placements, PEA", "Projet d'achat, prix du bien", "Logement, crédit restant à rembourser", "Crédit 2, taux", "Compte à l'étranger 1", "Âge", "Retraite", "Profil"]);
  assert.match(lignes[6], /^Retraite : 42 → valeurs par défaut \(format invalide\)$/);
});
test("profil de risque : un nouveau profil est Équilibré, un ancien sans choix garde son calcul et le dit", () => {
  assert.equal(nouveauProfil().profilRisque, "equilibre");
  assert.equal(PROFIL_VIDE.profilRisque, undefined, "le profil vide complète les anciens profils : il ne doit rien choisir à leur place");
  const p = profil({ epargneMensuelle: 500, placements: { livretA: 20000 } });
  assert.equal(PLAN.profilsRisque.defaut, "dynamique", "les calculs existants ne bougent pas");
  const c = analyser(PLAN, { ...p, profilRisque: undefined }).consignes.find((x) => /profil de risque/i.test(x.texte));
  assert.match(c.texte, /Dynamique/); assert.equal(c.niveau, "action", "visible aussi en Débutant"); assert.equal(c.horsNiveau.min, "intermediaire");
  assert.equal(analyser(PLAN, { ...p, profilRisque: "equilibre" }).consignes.some((x) => /profil de risque/i.test(x.texte)), false);
});

// ---------------------------------------------------------------- impôt sur la fortune immobilière, hauts revenus, réversion
test("IFI : barème, seuil et décote (exemple de service-public.gouv.fr : 1 350 000 € → 2 225 €)", () => {
  assert.equal(impotFortuneImmobiliere(1300000), 0, "à 1 300 000 € pile : rien");
  assert.equal(impotFortuneImmobiliere(1350000), 2225);
  assert.equal(impotFortuneImmobiliere(1400000), 3200, "la décote s'arrête à 1 400 000 €");
  assert.equal(impotFortuneImmobiliere(2000000), 7400);
  assert.equal(impotFortuneImmobiliere(12000000), 2500 + 8890 + 24300 + 62500 + 30000);
  assert.equal(impotFortuneImmobiliere(undefined), 0);
});
test("IFI : ta part du logement moins son crédit, 30 % de moins pour la résidence principale, plus tes SCPI", () => {
  const bien = (logement, placements = {}) => assietteIFI(profil({ proprietaire: true, logement: { ...PROFIL_VIDE.logement, ...logement }, placements }));
  assert.equal(bien({ usage: "rp", valeur: 2000000, creditRestant: 200000 }), 1200000);
  assert.equal(bien({ usage: "secondaire", valeur: 2000000, part: 50, creditRestant: 100000 }, { scpi: 40000 }), 940000);
  assert.equal(bien({ usage: "rp", valeur: 100000, creditRestant: 90000 }, { scpi: 50000 }), 50000, "un crédit ne se déduit pas au-delà de la valeur taxable de son bien");
  assert.equal(assietteIFI(profil({ logement: { ...PROFIL_VIDE.logement, valeur: 3000000 } })), 0, "locataire : le logement ne compte pas");
});
test("IFI et hauts revenus : signalés, chiffrés, et annoncés comme absents des projections", () => {
  const textes = (o) => analyser(PLAN, profil(o)).consignes.map((c) => c.texte);
  const ifi = textes({ proprietaire: true, logement: { ...PROFIL_VIDE.logement, usage: "secondaire", valeur: 2000000 } }).filter((t) => /fortune immobilière/.test(t));
  assert.equal(ifi.length, 1);
  assert.match(ifi[0].replace(/[\u202f\u00a0]/g, " "), /2 000 000 €.*environ 7 400 € par an.*pas dans tes projections/);
  assert.equal(textes({ proprietaire: true, logement: { ...PROFIL_VIDE.logement, valeur: 1500000 } }).filter((t) => /fortune immobilière/.test(t)).length, 0, "résidence principale à 1 500 000 € : sous le seuil après l'abattement");
  assert.equal(textes({ salaireNetMensuel: 20000 }).filter((t) => /hauts revenus/.test(t)).length, 1);
  assert.equal(textes({ salaireNetMensuel: 6000 }).filter((t) => /hauts revenus/.test(t)).length, 0);
});
test("contribution sur les hauts revenus : 3 % puis 4 %, seuils doublés pour un couple", () => {
  assert.equal(contributionHautsRevenus(250000, false), 0);
  assert.equal(contributionHautsRevenus(300000, false), 1500);
  assert.equal(contributionHautsRevenus(300000, true), 0);
  assert.equal(contributionHautsRevenus(1200000, true), 23000);
});
test("réversion : 54 % de la base sous plafond de ressources, 60 % de la complémentaire", () => {
  const r = (o) => partsReversion({ base: 12000, complementaire: 5000, trimestres: 170, ressources: 10000, ...o });
  assert.deepEqual(r({}), { base: 6480, complementaire: 3000, reduite: false });
  const reduite = r({ ressources: 20000 });
  proche(reduite.base, 5001.6, 0.01, "réduite pour ne pas dépasser le plafond"); assert.equal(reduite.reduite, true);
  assert.deepEqual(r({ ressources: 30000 }), { base: 0, complementaire: 3000, reduite: true });
  proche(r({ base: 3000 }).base, 4019.13, 0.01, "montant minimum avec 60 trimestres");
  proche(r({ base: 3000, trimestres: 30 }).base, 2009.57, 0.01, "minimum au prorata sous 60 trimestres");
  assert.deepEqual(r({ base: 0, complementaire: 0 }), { base: 0, complementaire: 0, reduite: false });
});
test("réversion : réservée aux époux, dans les deux sens, plus haute pour qui a la petite retraite", () => {
  const couple = (o = {}) => profil({ age: 45, salaireNetMensuel: 4000, foyer: { actif: true, statut: "marie" }, conjoint: { ...PROFIL_VIDE.conjoint, age: 45, salaireNetMensuel: 1500 }, ...o });
  const R = reversionCouple(PLAN, couple());
  assert.deepEqual(R.cas.map((c) => c.defunt), ["toi", "conjoint"]);
  const [siToi, siConjoint] = R.cas;
  assert.ok(siToi.min > siConjoint.min && siToi.min > 0, "réversion plus forte quand la plus grosse retraite disparaît");
  assert.equal(siToi.min, siToi.max, "base et complémentaire connues : un seul montant");
  proche(siToi.retraite, pensionConjointNette(PLAN, couple(), 64), 1, "retraite du survivant : la même que dans l'onglet Retraite");
  assert.equal(reversionCouple(PLAN, couple({ succession: { ...PROFIL_VIDE.succession, union: "pacs" } })), null, "PACS : aucun droit");
  assert.equal(reversionCouple(PLAN, couple({ foyer: { actif: true, statut: "concubin" } })), null, "concubinage : aucun droit");
  assert.equal(reversionCouple(PLAN, profil()), null, "personne seule");
});
test("réversion : déjà à la retraite, base et complémentaire ne sont pas connues, donc une fourchette", () => {
  const p = profil({ age: 68, statutPro: "retraite", salaireNetMensuel: 1800, foyer: { actif: true, statut: "marie" }, conjoint: { ...PROFIL_VIDE.conjoint, age: 67, salaireNetMensuel: 900 } });
  const siToi = reversionCouple(PLAN, p).cas[0];
  assert.ok(siToi.min < siToi.max && siToi.max <= 1900 * 0.6 + 50, `${siToi.min} à ${siToi.max}`);
});
test("fiches : onglets cités sans numéro, pour prendre leur nom au niveau de lecture, et retraite publique comptée par défaut", () => {
  const texte = JSON.stringify(FICHES);
  assert.deepEqual(texte.match(/« ?\d\. [^»]*»/g) ?? [], []);
  assert.doesNotMatch(texte, /compte 0 € de retraite publique|laisse à 0 € par défaut/);
});
