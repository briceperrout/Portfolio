// @ts-check
// =====================================================================
//  ACHAT IMMOBILIER — résidence principale : charges du propriétaire, prêt
//  à taux zéro, financement, règles bancaires d'endettement, âge d'achat
//  possible. Calculs purs, sans DOM. moteur.js réexporte tout ce module :
//  les autres fichiers continuent d'importer ces fonctions depuis moteur.js.
// =====================================================================
import { decomposerSalaire, foyerFiscal } from "./fiscal.js";
import { projetLocatifDe, dureeCredit, capitalRestantLogement } from "./locatif.js";
import { mensualitesConsoAn } from "./credits.js";
import { capitalDe, comptesBloques, facteurSalaire, montantSecurite } from "./moteur.js";
/** @typedef {Record<string, any>} Plan */
/** Profil passé au moteur : ramené au foyer, champs calculés compris. @typedef {Record<string, any>} ProfilMoteur */

// ------------------------------------------------------------- achat de la résidence principale
function mensualiteParEuro(/** @type {number} */ tauxAnnuel, /** @type {number} */ assuranceAnnuelle, /** @type {number} */ annees) {
  const i = tauxAnnuel / 100 / 12, n = annees * 12;
  const credit = i === 0 ? 1 / n : i / (1 - Math.pow(1 + i, -n));
  return credit + assuranceAnnuelle / 100 / 12;
}

// Charges du propriétaire occupant, en euros annuels de l'année d'achat (taxe foncière, copropriété non récupérable, entretien)
/** @param {Plan} plan @param {{ prix: number, typeLogement?: string, surface?: number | null, loyerMarcheMensuel?: number | null, chargesCoproMensuelles?: number | null }} bien */
export function chargesProprietaire(plan, { prix, typeLogement = "appartement", surface = null, loyerMarcheMensuel = null, chargesCoproMensuelles = null }) {
  const c = plan.achatRP.chargesProprietaire;
  const type = typeLogement === "maison" ? "maison" : "appartement";
  const prixOk = Math.max(0, Number(prix) || 0);
  const sourceLoyer = Number(loyerMarcheMensuel) > 0 ? "marche" : "defaut";
  const loyerMarcheRetenu = sourceLoyer === "marche" ? Number(loyerMarcheMensuel) : (prixOk * c.rendementLocatifBrutDefaut) / 100 / 12;
  const taxeFonciere = loyerMarcheRetenu * c.taxeFonciereMoisDeLoyer;
  const copro = chargesCoproMensuelles != null && Number.isFinite(Number(chargesCoproMensuelles))
    ? Math.max(0, Number(chargesCoproMensuelles)) * 12
    : type === "appartement" ? (Number(surface) > 0 ? Number(surface) : c.surfaceDefaut) * c.coproNonRecuperableM2An : 0;
  const entretien = (prixOk * (c.entretienPctValeur[type] ?? 0)) / 100;
  const totalAnnuel = taxeFonciere + copro + entretien;
  return { taxeFonciere, copro, entretien, totalAnnuel, totalMensuel: totalAnnuel / 12, loyerMarcheRetenu, sourceLoyer };
}

// Prêt à taux zéro : montant, durées et mensualité de remboursement (barèmes dans plan.achatRP.ptz)
/** @param {Plan} plan @param {{ coutOperation: number, pretTotal: number, zone?: string | null, tranche?: any, typeOperation?: string | null, personnes?: number, travauxPctCout?: number }} operation */
export function pretTauxZero(plan, { coutOperation, pretTotal, zone, tranche, typeOperation, personnes = 1, travauxPctCout = 0 }) {
  const P = plan.achatRP.ptz;
  const raisons = [];
  const z = String(zone ?? "").toUpperCase().replace(/\s/g, "");
  const zoneN = z === "ABIS" ? "A" : z;
  const t = Math.round(Number(tranche));
  const quotites = P.quotites[typeOperation ?? ""];
  if (!quotites) raisons.push("Type d'opération non reconnu.");
  if (!(P.plafondOperationUnePersonne[zoneN] > 0)) raisons.push("Zone non reconnue (A, B1, B2 ou C).");
  if (!(t >= 1 && t <= P.tranches.length)) raisons.push("Tranche de revenus hors barème (1 à 4).");
  if (typeOperation === "ancienTravaux") {
    if (P.plafondOperationUnePersonne[zoneN] > 0 && !P.zonesAncien.includes(zoneN)) raisons.push(`Logement ancien avec travaux : réservé aux zones ${P.zonesAncien.join(" et ")}.`);
    if ((Number(travauxPctCout) || 0) < P.travauxMinPctCout) raisons.push(`Travaux inférieurs à ${P.travauxMinPctCout} % du coût de l'opération.`);
  }
  const nul = { eligible: false, montant: 0, quotite: 0, plafondOperation: 0, differe: 0, remboursement: 0, duree: 0, mensualiteRemboursement: 0, raisons };
  if (raisons.length) return nul;
  const quotite = quotites[t - 1];
  const foyer = P.coefficientsFoyer[Math.min(Math.max(1, Math.round(Number(personnes) || 1)), P.coefficientsFoyer.length) - 1];
  const plafondOperation = P.plafondOperationUnePersonne[zoneN] * foyer;
  const base = Math.min(Math.max(0, Number(coutOperation) || 0), plafondOperation);
  const montant = Math.floor(Math.min((quotite * base) / 100, Math.max(0, Number(pretTotal) || 0) / 2));
  const { differe, remboursement } = P.tranches[t - 1];
  if (!(montant > 0)) return { ...nul, quotite, plafondOperation, differe, remboursement, duree: differe + remboursement, raisons: ["Montant du prêt nul."] };
  return { eligible: true, montant, quotite, plafondOperation, differe, remboursement, duree: differe + remboursement, mensualiteRemboursement: montant / (remboursement * 12), raisons };
}

// Lissage : la banque ajuste sa mensualité pour que le total (banque + PTZ) reste constant pendant le prêt
/** @param {{ pretBancaire: number, tauxAnnuel: number, dureeMois: number, ptz: number, differeMois: number, remboursementMois: number, assuranceAnnuelle?: number }} pret */
export function lisserPTZ({ pretBancaire, tauxAnnuel, dureeMois, ptz, differeMois, remboursementMois, assuranceAnnuelle = 0 }) {
  const B = Math.max(0, Number(pretBancaire) || 0), n = Math.max(0, Math.round(dureeMois));
  const i = tauxAnnuel / 100 / 12;
  const a = (/** @type {number} */ k) => (i > 0 ? (1 - Math.pow(1 + i, -k)) / i : k);
  const Z = Math.max(0, Number(ptz) || 0);
  const d = Math.max(0, Math.round(differeMois)), r = Math.max(0, Math.round(remboursementMois));
  const p = r > 0 ? Z / r : 0;
  const e = d + r, e2 = Math.min(e, n);
  const assMois = (B * assuranceAnnuelle) / 100 / 12;
  const classique = n > 0 ? B / a(n) : 0;
  let M = n > 0 ? (B + p * (a(e2) - a(d))) / a(n) : 0;
  const lissageImpossible = M - p < 0;
  if (lissageImpossible) M = classique;
  const bancaireParMois = (/** @type {number} */ m) => {
    if (m < 1 || m > n) return 0;
    if (lissageImpossible) return classique;
    return m > d && m <= e2 ? M - p : M;
  };
  const ptzParMois = (/** @type {number} */ m) => (m > d && m <= e ? p : 0);
  const total = Math.max(n, e);
  const soldeBanque = [B], soldePTZ = [Z];
  for (let m = 1; m <= total; m++) {
    const prec = soldeBanque[m - 1];
    soldeBanque.push(m >= n ? 0 : Math.max(0, prec * (1 + i) - bancaireParMois(m)));
    soldePTZ.push(m >= e ? 0 : Math.max(0, soldePTZ[m - 1] - ptzParMois(m)));
  }
  const mensualitesAnnuelles = [];
  for (let k = 0; k * 12 < total; k++) {
    let s = 0;
    for (let m = k * 12 + 1; m <= Math.min(total, k * 12 + 12); m++) s += bancaireParMois(m) + ptzParMois(m) + (m <= n ? assMois : 0);
    mensualitesAnnuelles.push(s / 12);
  }
  const restantDu = (/** @type {number} */ k) => {
    const m = Math.min(total, Math.max(0, Math.round((k + 1) * 12)));
    return (soldeBanque[m] ?? 0) + (soldePTZ[m] ?? 0);
  };
  return { mensualiteLissee: M, mensualitesAnnuelles, bancaireParMois, ptzParMois, restantDu, lissageImpossible };
}

/** @param {Plan} plan @param {number} prix @param {string} type @param {number} ageAchat @param {number} salaire net avant impôt, par mois
 * @param {number} [autresCredits] @param {{ zone?: string | null, tranche?: any, typeOperation?: string | null, personnes?: number, travauxPctCout?: number } | null} [ptzSaisie]
 * @returns {Record<string, any>} */
export function financement(plan, prix, type, ageAchat, salaire, autresCredits = 0, ptzSaisie = null) {
  const a = plan.achatRP;
  const duree = Math.min(a.dureeMaxAnnees, a.ageMaxFinPret - ageAchat);
  const frais = (prix * (a.fraisNotairePourcent[type] ?? 0)) / 100;
  const cout = prix + frais;
  if (duree < 1) return { duree: 0, frais, cout, pretMax: 0, apportRequis: cout, mensualiteMax: 0, mensualites: [], ptz: null };
  if (!(salaire * a.tauxEndettementMax / 100 - autresCredits > 0)) return { duree, frais, cout, pretMax: 0, apportRequis: cout, pret: 0, mensualite: 0, mensualiteMax: 0, mensualites: [], ptz: null };
  const parEuro = mensualiteParEuro(a.tauxCredit, a.tauxAssuranceEmprunteur, duree);
  const mensualiteMax = Math.max(0, (salaire * a.tauxEndettementMax) / 100 - autresCredits);
  const pretMax = mensualiteMax / parEuro;
  const apportMin = Math.max(frais, (cout * (a.apportMinPourcentCout ?? 0)) / 100);
  const apportRequis = Math.min(cout, Math.max(apportMin, cout - pretMax));
  const pret = cout - apportRequis;
  const mensualite = pret * parEuro;
  const base = { duree, frais, cout, pretMax, apportRequis, pret, mensualite, mensualiteMax };
  const ptz = ptzSaisie && pret > 0 ? pretTauxZero(plan, { coutOperation: cout, pretTotal: pret, ...ptzSaisie }) : null;
  if (!ptz?.eligible) return { ...base, mensualites: Array.from({ length: duree }, () => mensualite), ptz: null };
  const pretBancaire = pret - ptz.montant;
  const L = lisserPTZ({ pretBancaire, tauxAnnuel: a.tauxCredit, dureeMois: duree * 12, ptz: ptz.montant, differeMois: ptz.differe * 12, remboursementMois: ptz.remboursement * 12, assuranceAnnuelle: a.tauxAssuranceEmprunteur });
  const assurance = (pretBancaire * a.tauxAssuranceEmprunteur) / 100 / 12;
  return { ...base, mensualite: L.mensualiteLissee + assurance, ptz, pretBancaire, mensualites: L.mensualitesAnnuelles, restantDu: L.restantDu, lissageImpossible: L.lissageImpossible };
}

// Salaire net AVANT impôt du foyer (les banques raisonnent avant impôt), à partir du net après impôt du foyer.
// Marié ou pacsé : une seule déclaration, avec les parts des enfants. Concubins : chacun sa déclaration
// (les enfants comptés sur la tienne), chaque salaire remonté séparément.
export function netAvantFoyer(/** @type {ProfilMoteur} */ profil, salaireFoyer = profil.salaireNetMensuel) {
  const ff = foyerFiscal(profil);
  const s = Math.max(0, Number(salaireFoyer) || 0);
  const tot0 = Math.max(0, Number(profil.salaireNetMensuel) || 0);
  const partC = tot0 > 0 ? Math.min(1, Math.max(0, Number(profil.conjoint?.salaireNetMensuel) || 0) / tot0) : 0.5;
  if (!profil.couple || ff.commun) return decomposerSalaire(s, { parts: ff.parts, partsBase: ff.partsBase, isole: ff.isole, part: profil.couple ? 1 - partC : 1 }).netAvant;
  return decomposerSalaire(s * (1 - partC), { parts: ff.parts, partsBase: 1 }).netAvant + decomposerSalaire(s * partC, { parts: 1 }).netAvant;
}

// Règle bancaire (HCSF, 35 %) pour l'année y : revenus = salaire net avant impôt + 70 % des loyers perçus ;
// charges = crédits à la consommation + crédit du logement actuel + crédit du projet locatif.
// sansLogementActuel : le logement actuel est revendu pour l'achat (son crédit disparaît).
export function banqueDe(/** @type {Plan} */ plan, /** @type {ProfilMoteur} */ profil, { sansLogementActuel = false } = {}) {
  const inflB = (plan.hypotheses?.inflation ?? 0) / 100;
  const LG = profil.proprietaire ? profil.logement ?? {} : {};
  const partLg = (LG.part > 0 ? Math.min(100, LG.part) : 100) / 100;
  const loue = !!profil.proprietaire && LG.usage === "loue";
  const ansCreditEx = dureeCredit(LG, plan.achatRP?.tauxCredit).annees;
  const PL = projetLocatifDe(plan, profil);
  const max = plan.achatRP?.tauxEndettementMax ?? 35;
  // avecLocatif : compter le projet locatif une fois acheté. Par défaut, seulement si la banque l'accepte
  // à sa date (sans résidence achetée avant : dans ce cas-là, il ne pèse pas sur l'achat de la résidence).
  const calc = (/** @type {number} */ y, salaire = (profil.salaireNetMensuel ?? 0) * facteurSalaire(plan, profil, y), { avecLocatif = locatifAccepte } = {}) => {
    const salaireAvant = netAvantFoyer(profil, salaire);
    const credits = mensualitesConsoAn(profil, y); // un crédit terminé ne compte plus
    let loyers70 = 0, mensLogement = 0, mensLocatif = 0;
    if (loue) loyers70 += 0.7 * (Number(LG.loyerPercu) || 0) * partLg * Math.pow(1 + inflB, y);
    if (profil.proprietaire && !sansLogementActuel && Number(LG.mensualite) > 0 && Number(LG.creditRestant) > 0 && y < ansCreditEx) mensLogement = Number(LG.mensualite);
    if (avecLocatif && PL && y >= PL.annees) {
      loyers70 += 0.7 * (Number(profil.projetLocatif.loyer) || 0) * Math.pow(1 + inflB, y);
      if (y - PL.annees < PL.duree) mensLocatif = PL.mensualite;
    }
    return { revenus: salaireAvant + loyers70, charges: credits + mensLogement + mensLocatif, salaireAvant, loyers70, conso: credits, mensLogement, mensLocatif };
  };
  let locatifAccepte = false;
  if (PL) { const B = calc(PL.annees, undefined, { avecLocatif: true }); locatifAccepte = B.charges <= (max / 100) * B.revenus + 0.5; }
  calc.locatifAccepte = locatifAccepte;
  calc.max = max;
  return calc;
}

// Le projet locatif passe-t-il la règle des banques à sa date ? (mensualiteRP : crédit de la résidence déjà acheté)
export function locatifFinancable(/** @type {Plan} */ plan, /** @type {ProfilMoteur} */ profil, { mensualiteRP = 0, sansLogementActuel = false } = {}) {
  const PL = projetLocatifDe(plan, profil);
  if (!PL) return null;
  const b = banqueDe(plan, profil, { sansLogementActuel });
  const B = b(PL.annees, undefined, { avecLocatif: true });
  const charges = B.charges + mensualiteRP;
  return { ok: charges <= (b.max / 100) * B.revenus + 0.5, taux: B.revenus > 0 ? (100 * charges) / B.revenus : null, max: b.max };
}

// Taux d'endettement aujourd'hui, à l'achat du bien locatif et à l'achat de la résidence principale
export function endettementBancaire(/** @type {Plan} */ plan, /** @type {ProfilMoteur} */ profil) {
  const max = plan.achatRP?.tauxEndettementMax ?? 35;
  const b = banqueDe(plan, profil);
  const age0 = profil.agePrincipal ?? profil.age ?? 30;
  const taux = (/** @type {any} */ B) => (B.revenus > 0 ? (100 * B.charges) / B.revenus : null);
  const lignes = [];
  const B0 = b(0);
  lignes.push({ cle: "aujourdhui", libelle: "Aujourd'hui", age: age0, ...B0, taux: taux(B0) });
  // Résidence principale d'abord : son crédit compte ensuite si le bien locatif est acheté après
  let rp = null, pRP = null;
  try { rp = achatResidence(plan, profil); } catch (e) { rp = null; }
  if (rp) {
    const choix = rp.imperatif && rp.horizon ? rp.horizon : rp.choisi && !rp.choisi.horsLimite ? rp.choisi : rp.ideal;
    pRP = choix ? rp.serie.find((/** @type {any} */ x) => x.annees === choix.annees) : null;
    if (pRP && pRP.duree >= 1) {
      const B = { revenus: pRP.banqueRevenus, charges: pRP.banqueCharges + pRP.mensualite, salaireAvant: pRP.banqueSalaireAvant, loyers70: pRP.banqueLoyers70, mensRP: pRP.mensualite };
      lignes.push({ cle: "rp", libelle: `Après l'achat de ta résidence (${pRP.age} ans)`, age: pRP.age, ...B, taux: taux(B) });
    } else { pRP = null; lignes.push({ cle: "rp", libelle: "Achat de ta résidence", introuvable: true, age: Infinity }); }
  }
  const PL = projetLocatifDe(plan, profil);
  if (PL) {
    /** @type {Record<string, any>} */
    const B = b(PL.annees, undefined, { avecLocatif: true });
    if (pRP && pRP.annees <= PL.annees && PL.annees - pRP.annees < pRP.duree) { B.mensRP = pRP.mensualite; B.charges += pRP.mensualite; }
    lignes.push({ cle: "locatif", libelle: `Après l'achat du bien locatif (${PL.age} ans)`, age: PL.age, ...B, taux: taux(B) });
  }
  lignes.sort((x, y) => (x.cle === "aujourdhui" ? -1 : y.cle === "aujourdhui" ? 1 : x.age - y.age));
  return { max, lignes };
}

/** @param {Plan} plan @param {ProfilMoteur} profil @returns {Record<string, any> | null} */
export function achatResidence(plan, profil) {
  const pr = profil.projetRP;
  if (!pr?.actif || !(pr.prix > 0)) return null;
  const a = plan.achatRP, h = plan.hypotheses;
  const ptzSaisie = pr.ptz?.actif ? { zone: pr.ptz.zone, tranche: pr.ptz.tranche, typeOperation: pr.ptz.typeOperation, personnes: pr.ptz.personnes, travauxPctCout: pr.ptz.travauxPctCout } : null;
  const C = capitalDe(profil);
  const securite = montantSecurite(plan, { ...profil, capital: C });
  const livrets = (a.enveloppesApport ?? []).reduce((/** @type {number} */ s, /** @type {string} */ id) => s + (profil.placements?.[id] ?? 0), 0);
  const surplus = Math.max(0, livrets - securite);
  const r = (h.rendements.securite ?? 0) / 100;
  const epargneApport = (profil.epargneMensuelle * (a.partEpargneVersApport ?? 100)) / 100;

  const aide = Math.max(0, pr.aideFamiliale ?? 0);
  const credits = Math.max(0, profil.creditsMensuels ?? 0);
  // Autres placements vendables pour l'apport (bourse, assurance-vie…) : tout sauf la sécurité et les comptes bloqués
  const bloque0 = comptesBloques(plan, profil);
  const bloqueTotal0 = Object.entries(bloque0).reduce((s2, [e, b2]) => s2 + (b2 ? profil.placements?.[e] ?? 0 : 0), 0);
  const mobilisable0 = Math.max(0, C - securite - bloqueTotal0);
  const autresPlacements = Math.max(0, mobilisable0 - surplus);
  // Revente du logement actuel pour financer le nouveau : produit net (ta part de la valeur moins le crédit restant) à chaque âge
  const LG = profil.proprietaire ? profil.logement ?? {} : {};
  const vendre = !!LG.vendrePourAchat && (LG.usage ?? "rp") === "rp" && Number(LG.valeur) > 0;
  const valeurPart = vendre ? Number(LG.valeur) * (LG.part > 0 ? Math.min(100, LG.part) : 100) / 100 : 0;
  const resteDuEx = capitalRestantLogement(LG, plan.achatRP?.tauxCredit);
  const venteA = (/** @type {number} */ y) => (vendre ? Math.max(0, valeurPart * Math.pow(1 + (h.valorisationImmobiliere ?? 0) / 100, y) - resteDuEx(y)) : 0);
  // Règle bancaire (HCSF, 35 %) : revenus = salaire net avant impôt + 70 % des loyers perçus ; charges = tous les crédits en cours
  const banque = banqueDe(plan, profil, { sansLogementActuel: vendre });
  const serie = [];
  let apport = surplus, ideal = null;
  const ageEmp = profil.ageEmprunteur ?? profil.age, agePers = profil.agePrincipal ?? profil.age;
  for (let y = 0; ageEmp + y < a.ageMaxFinPret && y <= 40; y++) {
    const salaire = profil.salaireNetMensuel * facteurSalaire(plan, profil, y);
    const B = banque(y, salaire);
    const f = financement(plan, pr.prix, pr.type, ageEmp + y, B.revenus, B.charges, ptzSaisie);
    const vente = venteA(y);
    /** @type {Record<string, any>} */
    const point = { annees: y, age: agePers + y, salaire, apport: apport + aide + vente, aide, vente, autresPlacements, ...f,
      banqueRevenus: B.revenus, banqueCharges: B.charges, banqueSalaireAvant: B.salaireAvant, banqueLoyers70: B.loyers70, faisable: apport + aide + vente >= f.apportRequis && f.duree >= 1 && f.pretMax + apport + aide + vente >= f.cout };
    serie.push(point);
    if (point.faisable && !ideal) ideal = point;
    const ep = epargneApport * (h.epargneSuitLeSalaire ? facteurSalaire(plan, profil, y) : 1);
    apport = apport * (1 + r) + 12 * ep * (1 + r / 2);
  }

  // Achat à horizon fixé (impératif) : l'apport vient de l'épargne future,
  // complétée par des placements mis à l'abri dès maintenant.
  let horizon = null;
  if (pr.imperatif) {
    const H = Math.max(0, Math.round(pr.horizonAnnees ?? 0));
    const p = serie[H];
    if (p) {
      const bloque = comptesBloques(plan, profil);
      const bloqueTotal = Object.entries(bloque).reduce((s2, [e, b2]) => s2 + (b2 ? profil.placements?.[e] ?? 0 : 0), 0);
      const apportFutur = Math.max(0, p.apport - surplus);
      const besoin = Math.max(0, p.apportRequis - apportFutur);
      const mobilisable = Math.max(0, C - securite - bloqueTotal);
      const aProteger = Math.min(besoin, mobilisable);
      const apportMax = apportFutur + mobilisable;
      let prixMax = null;
      if (besoin > mobilisable) {
        let bas = 0, haut = pr.prix * 3;
        for (let k = 0; k < 40; k++) {
          const mil = (bas + haut) / 2;
          const BH = banque(H, p.salaire);
          if (apportMax >= financement(plan, mil, pr.type, ageEmp + H, BH.revenus, BH.charges, ptzSaisie).apportRequis) bas = mil; else haut = mil;
        }
        prixMax = bas;
      }
      horizon = { ...p, apportFutur, besoin, mobilisable, bloqueTotal, aProtegerMaintenant: aProteger,
        prisSurPlacements: Math.max(0, aProteger - surplus), manque: Math.max(0, besoin - mobilisable), prixMax };
    }
  }
  // Âge d'achat choisi à la main (pour comparer avec l'âge idéal)
  let choisi = null;
  if (!pr.imperatif && pr.ageChoisi > 0) {
    const p = serie.find((x) => x.age === Math.round(pr.ageChoisi));
    choisi = p ? diagnosticAchat(plan, p) : { age: Math.round(pr.ageChoisi), horsLimite: true };
  }
  return { surplus, securite, livrets, epargneApport, aide, credits, serie, ideal, horizon, choisi, prix: pr.prix, type: pr.type, imperatif: !!pr.imperatif };
}

// Ce qui coince (ou pas) pour un achat à un âge donné
export function diagnosticAchat(/** @type {Plan} */ plan, /** @type {ProfilMoteur} */ p) {
  const manqueApport = Math.max(0, p.apportRequis - p.apport);
  const tropTard = !(p.duree >= 1);
  // En vendant aussi les autres placements (valeur d'aujourd'hui, sans compter leur croissance)
  const aVendre = Math.min(manqueApport, p.autresPlacements ?? 0);
  const manqueTotal = Math.max(0, manqueApport - (p.autresPlacements ?? 0));
  // La banque ne prête pas plus que ce que permet le taux d'endettement : le reste doit venir de l'apport
  const limiteParEndettement = p.pretMax + 0.5 < p.cout - Math.max(p.frais, (p.cout * (plan.achatRP.apportMinPourcentCout ?? 0)) / 100);
  return { ...p, manqueApport, aVendre, manqueTotal, tropTard, limiteParEndettement, ok: !tropTard && manqueApport < 0.5, okAvecPlacements: !tropTard && manqueTotal < 0.5 };
}

/**
 * Objectif d'apport utilisé par l'allocation : la part que l'épargne future ne couvrira pas, à la date de l'achat.
 *  - achat impératif : date saisie ;
 *  - sinon : âge choisi s'il est dans les limites du plan, à défaut âge idéal (null si aucun âge ne convient).
 * La part vraiment mise à l'abri dépend ensuite du nombre d'années (partApportAProteger, plan.apport).
 */
export function objectifDepuisProjet(/** @type {Plan} */ plan, /** @type {ProfilMoteur} */ profil, /** @type {any} */ achat) {
  if (!achat) return null;
  if (achat.imperatif) return achat.horizon ? { montant: achat.horizon.aProtegerMaintenant, horizonAnnees: achat.horizon.annees, imperatif: true } : null;
  const vise = achat.choisi && !achat.choisi.horsLimite ? achat.choisi : achat.ideal;
  if (!vise) return null;
  const apportFutur = Math.max(0, vise.apport - achat.surplus);
  const mobilisable = achat.surplus + (vise.autresPlacements ?? 0);
  return { montant: Math.min(Math.max(0, vise.apportRequis - apportFutur), mobilisable), horizonAnnees: vise.annees, imperatif: false };
}

/**
 * Budget mensuel juste après l'achat `d` (idéal ou choisi) : crédit et charges d'un côté, loyer qui s'arrête et épargne de l'autre.
 * `manque` > 0 : il faudrait puiser chaque mois dans les placements. `loyerInconnu` : aucun loyer saisi, alors qu'il s'arrêterait.
 * @param {any} plan @param {any} profil @param {any} d
 */
export function effortApresAchat(plan, profil, d) {
  const pr = profil.projetRP ?? {}, H = plan.hypotheses ?? {}, L = profil.logement ?? {};
  const charges = chargesProprietaire(plan, { prix: d.prix ?? pr.prix, typeLogement: pr.typeLogement, surface: pr.surface, loyerMarcheMensuel: pr.loyerEquivalent || pr.loyerEstime || null, chargesCoproMensuelles: pr.chargesCoproMensuelles }).totalMensuel;
  const chezSoi = !!profil.proprietaire && (L.usage ?? "rp") === "rp";
  const loyer = chezSoi ? 0 : (profil.loyerMensuel ?? 0) * Math.pow(1 + (H.inflation ?? 0) / 100, d.annees ?? 0);
  // Logement actuel revendu pour acheter : son crédit s'arrête aussi
  const creditActuel = chezSoi && L.vendrePourAchat && Number(L.creditRestant) > 0 ? Number(L.mensualite) || 0 : 0;
  const epargne = (profil.epargneMensuelle ?? 0) * (H.epargneSuitLeSalaire ? facteurSalaire(plan, profil, d.annees ?? 0) : 1) + creditActuel;
  const credit = d.mensualite ?? 0;
  return { credit, charges, loyer, epargne, manque: Math.max(0, credit + charges - loyer - epargne), loyerInconnu: !profil.proprietaire && !(profil.loyerMensuel > 0) };
}
