// Mon plan : réglages du plan d'allocation (niveau Avancé), en sections repliées, avec enregistrement, annulation et
// retour au plan par défaut. Lecture seule pour les proches.
import { PLAN } from "../plan.js";
import { eur } from "../moteur.js";
import { PFU, PRELEVEMENTS, MILLESIME, enTaux } from "../fiscal.js";
import { SIMULATIONS_MAX } from "../projection.js";
import { $, etat, memo, clone, lire, ecrire, echapper, confirmer, ouvrirPli, poserCle, suivrePlis, verifierNombre, BORNES_PROFIL } from "../ui/commun.js";
import { saisieNumerique, brutDe, uniteDe, bornesDe } from "../ui/saisie.js";
import { rendreChoixEtablissements, rendreChoixProfil } from "./profil.js";
import { planifierTrajectoire } from "./trajectoire.js";
import { modifie, rendreStatut, rendreResultats } from "../app.js";

const sansBalise = (t) => t.replace(/</g, "‹").replace(/>/g, "›").replace(/"/g, "”");
// cle : le réglage principal du groupe, affiché dans le titre de la section repliée
const nb = (x) => (Number.isFinite(x) ? x.toLocaleString("fr-FR", { maximumFractionDigits: 2 }) : "—");
const GROUPES = [
  { id: "securite", titre: "Épargne de sécurité", cle: (p) => [p.securite.moisDepenses ? `${p.securite.moisDepenses} mois de dépenses` : "", `${eur(p.securite.minimum ?? 0)} au moins`].filter(Boolean).join(", "),
    aide: "Montant retenu : le plus grand des trois critères, puis limité par le plafond. Laisser vide pour ignorer.", champs: [
    { c: "securite.minimum", l: "Minimum", u: "€" },
    { c: "securite.pourcentCapital", l: "Part du capital", u: "%" },
    { c: "securite.moisDepenses", l: "Mois de dépenses", u: "mois", vide: true },
    { c: "securite.plafond", l: "Plafond", u: "€", vide: true },
    { c: "securite.plafondPourcentCapital", l: "Jamais plus de (part du capital)", u: "%", vide: true },
    { c: "securite.moisDepensesSelonStatut.independant", l: "Indépendant : au moins", u: "mois" },
    { c: "securite.moisDepensesSelonStatut.precaire", l: "CDD, intérim : au moins", u: "mois" },
  ] },
  { id: "risque", titre: "Profils de risque", cle: (p) => `Par défaut : ${p.profilsRisque[p.profilsRisque.defaut]?.libelle ?? "à choisir"}`,
    aide: "Chaque proche choisit son profil dans « Mon profil ». Part prudente : % du capital placé d'emblée en assurance-vie et obligations. Décalage : années ajoutées à l'âge de départ de la prudence (négatif = plus tôt). Coefficients appliqués aux % des paliers.", special: "risque", champs: [
    { c: "profilsRisque.defaut", l: "Profil par défaut", type: "choix", options: Object.keys(PLAN.profilsRisque).filter((k) => k !== "defaut").map((k) => [k, PLAN.profilsRisque[k].libelle]) },
  ] },
  { id: "retraite", titre: "Retraite publique (estimation)", cle: (p) => `${nb(p.retraitePublique.ageLegal)} ans, ${nb(p.retraitePublique.trimestresRequis)} trimestres`,
    aide: "Paramètres de l'estimation de la retraite publique dans l'onglet Retraite (salarié du privé). Âge légal et trimestres pour les nés à partir de 1969 ; les générations précédentes suivent le tableau de la fiche.", champs: [
    { c: "retraitePublique.ageLegal", l: "Âge légal", u: "ans" },
    { c: "retraitePublique.trimestresRequis", l: "Trimestres pour le taux plein", u: "trim." },
    { c: "retraitePublique.ageTauxPlein", l: "Taux plein automatique", u: "ans" },
    { c: "retraitePublique.pass", l: "Plafond de la Sécurité sociale", u: "€/an" },
    { c: "retraitePublique.agircPrixAchat", l: "Agirc-Arrco : prix d'un point", u: "€", pas: 0.0001 },
    { c: "retraitePublique.agircValeurPoint", l: "Agirc-Arrco : valeur d'un point", u: "€", pas: 0.0001 },
    { c: "retraitePublique.netSurBrutSalaire", l: "Salaire net / brut", u: "%" },
    { c: "retraitePublique.netSurBrutPension", l: "Pension nette / brute", u: "%" },
  ] },
  { id: "bitcoin", titre: "Bitcoin : quand acheter", cle: (p) => `${nb(p.bitcoin.baisseMinPourAcheter)} % sous le record`,
    aide: "On n'achète que si le cours est au moins X % sous le record ; sinon l'argent prévu attend sur le livret. Le site ne peut pas vérifier le record : mets-le à jour après un nouveau plus haut, ou change la date de vérification s'il tient toujours. Passé le délai de validité après la date du record, la condition est suspendue et une alerte te demande de le vérifier.", champs: [
    { c: "bitcoin.recordDollars", l: "Record historique", u: "$" },
    { c: "bitcoin.dateRecord", l: "Date du record (AAAA-MM-JJ)", type: "texte" },
    { c: "bitcoin.recordVerifieLe", l: "Record vérifié le (AAAA-MM-JJ)", type: "texte" },
    { c: "bitcoin.baisseMinPourAcheter", l: "Acheter seulement si le cours est sous son record d'au moins", u: "%" },
    { c: "bitcoin.validiteRecordMois", l: "Record à revérifier après", u: "mois" },
  ] },
  { id: "bourse", titre: "Bourse : ce qu'on achète", cle: (p) => (p.investissementBourse ?? []).map((l) => `${nb(l.part)} %`).join(" et "),
    aide: "Répartition de chaque versement destiné à la bourse (PEA, compte-titres, assurance-vie en unités de compte, PER). Affichée dans les mouvements du mois et la fiche PEA.", champs: [
    { c: "investissementBourse.0.nom", l: "Ligne 1", type: "texte" },
    { c: "investissementBourse.0.part", l: "Ligne 1 : part", u: "%" },
    { c: "investissementBourse.0.exemples", l: "Ligne 1 : exemples éligibles PEA", type: "texte" },
    { c: "investissementBourse.1.nom", l: "Ligne 2", type: "texte" },
    { c: "investissementBourse.1.part", l: "Ligne 2 : part", u: "%" },
    { c: "investissementBourse.1.exemples", l: "Ligne 2 : exemples éligibles PEA", type: "texte" },
  ] },
  { id: "paliers", titre: "Paliers de capital", cle: (p) => `${p.paliers.length} palier${p.paliers.length > 1 ? "s" : ""}`,
    aide: "Part du capital total par classe. La bourse reçoit le reste. Entre deux paliers, la répartition évolue progressivement.", special: "paliers" },
  { id: "age", titre: "Ajustement selon l'âge", cle: (p) => `Dès ${nb(p.age.ageDebut)} ans`,
    aide: "À partir de l'âge de départ, des points de % passent chaque année des classes risquées vers l'assurance-vie et les obligations.", champs: [
    { c: "age.ageDebut", l: "Âge de départ", u: "ans" },
    { c: "age.pointsParAn", l: "Points basculés par an", u: "pts", pas: 0.5 },
    { c: "age.maxPoints", l: "Maximum basculé", u: "pts" },
    { c: "age.vitesseRelative.bitcoin", l: "Vitesse de réduction du bitcoin", u: "×", pas: 0.5 },
    { c: "age.vitesseRelative.bourse", l: "Vitesse de réduction de la bourse", u: "×", pas: 0.5 },
  ] },
  { id: "apport", titre: "Protection de l'apport", cle: (p) => `${p.apport.protection.length} tranche${p.apport.protection.length > 1 ? "s" : ""}`,
    aide: "Part de l'apport mise à l'abri selon le nombre d'années avant l'achat. Horizon vide = au-delà. Seule la part que l'épargne future ne couvrira pas est protégée ; sans date impérative, l'âge choisi (ou l'âge idéal) fixe le nombre d'années.", special: "apport", champs: [
    { c: "apport.horizonImperatifMax", l: "Achat impératif : dans au plus", u: "ans" },
    { c: "apport.partSiImperatif", l: "Achat impératif : part protégée", u: "%", pas: 5 },
  ] },
  { id: "reequilibrage", titre: "Rééquilibrage des placements existants", cle: (p) => `Sur ${nb(p.reequilibrage.dureeMois)} à ${nb(p.reequilibrage.dureeMaxMois)} mois`,
    aide: "L'épargne du mois comble d'abord les manques. Les excédents sont déplacés par petites étapes ; les écarts sous la tolérance sont ignorés.", champs: [
    { c: "reequilibrage.dureeMois", l: "Étaler les transferts sur au moins", u: "mois" },
    { c: "reequilibrage.dureeMaxMois", l: "et au plus (rythme automatique)", u: "mois" },
    { c: "reequilibrage.toleranceEuros", l: "Tolérance", u: "€", pas: 100 },
    { c: "reequilibrage.sansRetraitAvantAnnees.pea", l: "Aucun retrait du PEA avant", u: "ans" },
    { c: "reequilibrage.arbitrageInterne", l: "Arbitrer dans l'assurance-vie plutôt que racheter", type: "coche" },
  ] },
  { id: "achats", titre: "Bitcoin, or et SCPI", cle: (p) => `${eur(p.remplissage.bitcoin[0]?.max ?? 0)} au plus sur la plateforme`,
    aide: "Au-delà du maximum, le bitcoin quitte la plateforme pour un portefeuille matériel. L'or et les SCPI s'achètent par tranches : l'épargne attend sur le livret.", champs: [
    { c: "remplissage.bitcoin.0.max", l: "Maximum gardé sur la plateforme", u: "€", pas: 500 },
    { c: "flux.seuilsAchat.or", l: "Tranche d'achat de l'or", u: "€", pas: 100 },
    { c: "flux.seuilsAchat.scpi", l: "Tranche d'achat des SCPI", u: "€", pas: 100 },
  ] },
  { id: "hypotheses", titre: "Hypothèses de projection", cle: (p) => `Bourse ${nb(p.hypotheses.rendements.bourse)} %, inflation ${nb(p.hypotheses.inflation)} %`,
    aide: "Rendements annuels moyens. Bourse, or, bitcoin et SCPI sont bruts ; livrets et assurance-vie sont nets. La volatilité fixe la largeur de l'éventail.", special: "rendements", champs: [
    { c: "hypotheses.fraisEntree.scpi", l: "Frais d'entrée SCPI", u: "%" },
    { c: "hypotheses.inflation", l: "Inflation", u: "%", pas: 0.1 },
    { c: "hypotheses.correlations", id: "hyp-correlations", min: "avance", l: "Corrélations entre actifs", type: "choix", options: [["dynamiques", "Dynamiques (krachs communs)"], ["independantes", "Indépendantes (modèle simple)"]] },
    { c: "carrieres.defaut", l: "Carrière par défaut", type: "choix", options: Object.keys(PLAN.carrieres).filter((k) => k !== "defaut").map((k) => [k, PLAN.carrieres[k].libelle.split(" :")[0]]) },
    { c: "carrieres.progressive.phases.0.1", l: "Progressive : hausse au-delà de l'inflation", u: "%/an" },
    { c: "carrieres.progressive.phases.0.0", l: "Progressive : jusqu'à", u: "ans" },
    { c: "carrieres.forte.phases.0.1", l: "Forte : hausse au-delà de l'inflation", u: "%/an", pas: 0.1 },
    { c: "carrieres.forte.phases.0.0", l: "Forte : jusqu'à", u: "ans" },
    { c: "carrieres.forte.phases.1.1", l: "Forte : ensuite", u: "%/an", pas: 0.1 },
    { c: "carrieres.forte.phases.1.0", l: "Forte : jusqu'à", u: "ans" },
    { c: "hypotheses.ageFinProjection", l: "Projection jusqu'à", u: "ans" },
    { c: "hypotheses.ageRetraite", l: "Fin de l'épargne (retraite)", u: "ans" },
    { c: "hypotheses.valorisationImmobiliere", l: "Valorisation de la résidence", u: "%/an", pas: 0.1 },
    { c: "hypotheses.simulations", l: "Scénarios tirés au hasard", u: "", pas: 100 },
  ] },
  { id: "fiscalite", titre: "Fiscalité à la sortie", cle: (p) => `PEA ${nb(p.fiscalite.gains.pea)} %, compte-titres ${nb(p.fiscalite.gains.cto)} %`,
    aide: `Part des gains prélevée si l'on vendait tout (règles ${MILLESIME} : flat tax ${enTaux(PFU)}, PEA de plus de 5 ans ${enTaux(PRELEVEMENTS.PS_CAPITAL)}, assurance-vie de plus de 8 ans ${enTaux(PRELEVEMENTS.IR_AV_8ANS)} + ${enTaux(PRELEVEMENTS.PS_PATRIMOINE)}, SCPI : TMI + ${enTaux(PRELEVEMENTS.PS_PATRIMOINE)}). À revérifier chaque année.`, champs: [
    { c: "fiscalite.gains.pea", l: "PEA (plus de 5 ans)", u: "%", pas: 0.1 },
    { c: "fiscalite.gains.cto", l: "Compte-titres", u: "%", pas: 0.1 },
    { c: "fiscalite.gains.assuranceVie", l: "Assurance-vie (plus de 8 ans)", u: "%", pas: 0.1 },
    { c: "fiscalite.gains.livretBancaire", l: "Livret bancaire", u: "%", pas: 0.1 },
    { c: "fiscalite.gains.plateformeCrypto", l: "Bitcoin", u: "%", pas: 0.1 },
    { c: "fiscalite.gains.scpi", l: "SCPI (vide : suit ta tranche d'imposition)", u: "%", pas: 0.1, vide: true },
    { c: "fiscalite.or.taxeForfaitaire", l: "Or : taxe sur le prix de vente", u: "%", pas: 0.1 },
    { c: "fiscalite.or.plusValue", l: "Or : taxe sur la plus-value", u: "%", pas: 0.1 },
    { c: "fiscalite.or.abattementParAnApres2Ans", l: "Or : abattement par an après 2 ans", u: "%", pas: 1 },
  ] },
  { id: "achat", titre: "Achat de la résidence principale", cle: (p) => `Crédit à ${nb(p.achatRP.tauxCredit)} % sur ${nb(p.achatRP.dureeMaxAnnees)} ans au plus`,
    aide: "Apport disponible = livrets au-dessus de l'épargne de sécurité, plus la part de l'épargne du mois mise de côté pour l'achat.", champs: [
    { c: "achatRP.partEpargneVersApport", l: "Épargne du mois mise de côté", u: "%", pas: 5 },
    { c: "achatRP.tauxEndettementMax", l: "Taux d'endettement max", u: "%" },
    { c: "achatRP.dureeMaxAnnees", l: "Durée max du prêt", u: "ans" },
    { c: "achatRP.tauxCredit", l: "Taux du crédit", u: "%", pas: 0.05 },
    { c: "achatRP.tauxAssuranceEmprunteur", l: "Assurance emprunteur", u: "%", pas: 0.05 },
    { c: "achatRP.apportMinPourcentCout", l: "Apport minimum (frais de notaire au moins)", u: "% coût" },
    { c: "achatRP.fraisNotairePourcent.ancien", l: "Frais de notaire (ancien)", u: "%", pas: 0.5 },
    { c: "achatRP.fraisNotairePourcent.neuf", l: "Frais de notaire (neuf)", u: "%", pas: 0.5 },
    { c: "achatRP.ageMaxFinPret", l: "Âge max en fin de prêt", u: "ans" },
  ] },
  { id: "foyer", titre: "Couple / foyer", cle: (p) => (p.foyer?.ageReference === "plus-age" ? "Âge du plus âgé" : "Moyenne des deux âges"),
    aide: "Âge utilisé pour la répartition et les projections d'un couple. Le prêt, lui, est toujours limité par l'âge du plus âgé.", champs: [
    { c: "foyer.ageReference", l: "Âge de référence du foyer", type: "choix", options: [["moyenne", "Moyenne des deux âges"], ["plus-age", "Âge du plus âgé"]] },
  ] },
  { id: "per", titre: "PER (plan d'épargne retraite)", cle: (p) => `Dès la tranche à ${nb(p.per.tmiMin)} %`,
    aide: "Le PER prend une part de l'épargne destinée à la bourse quand la tranche d'imposition est assez élevée. Plafonds de déduction 2026 à revérifier chaque année.", champs: [
    { c: "per.tmiMin", l: "PER conseillé à partir d'une TMI de", u: "%" },
    { c: "per.partEpargneSelonTMI.30", l: "Part de l'épargne mensuelle (TMI 30 %)", u: "%" },
    { c: "per.partEpargneSelonTMI.41", l: "Part de l'épargne mensuelle (TMI 41 %)", u: "%" },
    { c: "per.partEpargneSelonTMI.45", l: "Part de l'épargne mensuelle (TMI 45 %)", u: "%" },
    { c: "per.plafondMin", l: "Plancher de déduction", u: "€/an" },
    { c: "per.plafondMax", l: "Plafond de déduction maximal", u: "€/an" },
    { c: "per.tmiRetraite", l: "TMI supposée à la retraite", u: "%" },
    { c: "per.reinvestirEconomie", l: "Réépargner l'économie d'impôt", type: "coche" },
    { c: "etablissements.per.recommande", l: "PER : ton choix (facultatif)", type: "texte" },
  ] },
  { id: "calendrier", titre: "Calendrier et suivi", cle: (p) => `Un relevé tous les ${nb(p.calendrier.frequenceReleveMois)} mois`,
    aide: "Échéances affichées dans l'onglet Suivi.", champs: [
    { c: "calendrier.moisRevue", l: "Mois de la revue annuelle (1 à 12)", u: "mois" },
    { c: "calendrier.frequenceReleveMois", l: "Un relevé de suivi tous les", u: "mois" },
    { c: "calendrier.horizonAnnees", l: "Échéances affichées sur", u: "ans" },
  ] },
  { id: "etablissements", titre: "Établissements", cle: (p) => [p.etablissements.pea?.recommande, p.etablissements.assuranceVie?.recommande].filter(Boolean).join(", ") || "Aucun choisi",
    aide: "Le site ne désigne aucun établissement. Si tu indiques le tien, il est cité comme ton choix. Listes séparées par des virgules ; les noms doivent correspondre aux choix proposés dans le formulaire.", champs: [
    { c: "etablissements.pea.recommande", l: "PEA : ton établissement (facultatif)", type: "texte" },
    { c: "etablissements.pea.aConserver", l: "PEA : établissements aux frais bas", type: "liste" },
    { c: "etablissements.pea.choix", l: "PEA : choix du formulaire", type: "liste" },
    { c: "etablissements.assuranceVie.recommande", l: "Assurance-vie : ton contrat (facultatif)", type: "texte" },
    { c: "etablissements.assuranceVie.aConserver", l: "Assurance-vie : types à conserver", type: "liste" },
  ] },
  { id: "av", titre: "Assurance-vie et plafonds", cle: (p) => `${nb(p.repartitionPrudent.fondsEuros)} % en fonds euros`,
    aide: "Répartition de la part prudente, et plafonds de versement réglementaires (à mettre à jour si la loi change).", champs: [
    { c: "repartitionPrudent.fondsEuros", l: "Fonds euros", u: "%" },
    { c: "repartitionPrudent.obligations", l: "Obligations", u: "%" },
    { c: "enveloppes.livretA.plafond", l: "Plafond Livret A", u: "€" },
    { c: "enveloppes.ldds.plafond", l: "Plafond LDDS", u: "€" },
    { c: "enveloppes.pea.plafond", l: "Plafond PEA", u: "€" },
    { c: "enveloppes.lep.plafond", l: "Plafond LEP", u: "€" },
    { c: "enveloppes.pel.plafond", l: "Plafond PEL", u: "€" },
    { c: "lep.seuilRFR1Part", l: "LEP : revenu fiscal max (1 part)", u: "€" },
    { c: "lep.seuilRFRCouple", l: "LEP : revenu fiscal max (couple)", u: "€" },
  ] },
  { id: "pays", titre: "Résidence fiscale hors de France", cle: (p) => `${Object.keys(p.residence?.pays ?? {}).filter((k) => k !== "FR").length} pays`,
    aide: "Hors de France, PEA, PER, LEP, Livret A, LDDS et PEL ne reçoivent plus d'argent neuf (les comptes existants sont conservés), et les gains sont imposés au taux moyen du pays. Taux approximatifs, à vérifier sur place.", special: "pays" },
];

// Bornes des Réglages du plan [min, max] : par unité, sauf exceptions nommées (premier motif qui correspond).
// Toutes les valeurs par défaut de plan.js y sont comprises (vérifié par e2e_fumee.mjs) ; une saisie hors bornes n'est pas écrite dans le plan.
const BORNES_UNITE = {
  "€": [0, BORNES_PROFIL.capitalMax], "€/an": [0, BORNES_PROFIL.capitalMax], "$": [0, BORNES_PROFIL.capitalMax],
  "%": [0, 100], "% coût": [0, 100], "% sous le record": [0, 100], "%/an": [-10, 20],
  ans: [0, 120], mois: [0, 120], "trim.": [0, 300], pts: [0, 100], "×": [0, 10],
};
const BORNES_REGLAGES = [
  [/^hypotheses\.rendements\./, -50, 100], [/^hypotheses\.volatilites\./, 0, 200], [/^hypotheses\.inflation$/, -5, 30],
  [/^hypotheses\.simulations$/, 100, SIMULATIONS_MAX], [/^profilsRisque\.\w+\.decalageAge$/, -20, 20],
  [/age[A-Z]\w*$|\.phases\.\d+\.0$/, 18, 120], // âges (fin de projection, âge légal, fin de prêt, fin d'une phase de carrière…)
  [/^calendrier\.moisRevue$/, 1, 12], [/^calendrier\.frequenceReleveMois$|^reequilibrage\.duree(Max)?Mois$/, 1, 120],
  [/^achatRP\.dureeMaxAnnees$/, 1, 40], [/^bitcoin\.validiteRecordMois$/, 1, 60], [/^per\.tmi/, 0, 45], [/^residence\.pays\./, 0, 100], [/^apport\.protection\./, 0, 60],
];
function bornesReglage(chemin, unite) {
  for (const [re, min, max] of BORNES_REGLAGES) if (re.test(chemin)) return [min, max];
  return BORNES_UNITE[unite] ?? [0, 1_000_000];
}
const attrsBornes = (chemin, unite) => { const [min, max] = bornesReglage(chemin, unite); return `min="${min}" max="${max}"`; };

const saisie = (attrs, unite, valeur) =>
  `<div class="saisie"><input type="number" ${attrs} value="${valeur ?? ""}"><span>${unite}</span></div>`;

function colonnesPaliers(plan) {
  const set = new Set(["bitcoin", "or", "scpi", "prudent"]);
  plan.paliers.forEach((p) => Object.keys(p.cibles).forEach((k) => set.add(k)));
  return [...set].filter((c) => c !== plan.classeReste && plan.classes[c]);
}

export function rendreMonPlan() {
  const plan = etat.brouillon;
  const html = GROUPES.map((g, gi) => {
    let corps = "";
    if (g.special === "paliers") {
      const cols = colonnesPaliers(plan);
      corps = `<div class="table-wrap"><table><thead><tr><th>Capital</th>${cols.map((c) => `<th>${plan.classes[c].libelle}</th>`).join("")}<th><span class="sr">Action</span></th></tr></thead><tbody>
        ${plan.paliers.map((p, i) => `<tr><td>${saisie(`id="pal-${i}-capital" data-palier="${i}" data-k="capital" step="5000" min="0" max="${BORNES_PROFIL.capitalMax}" aria-label="Capital du palier ${i + 1}"`, "€", p.capital)}</td>
          ${cols.map((c) => `<td>${saisie(`id="pal-${i}-${c}" data-palier="${i}" data-k="${c}" step="1" min="0" max="100" aria-label="${plan.classes[c].libelle}, palier ${i + 1}"`, "%", p.cibles[c] ?? 0)}</td>`).join("")}
          <td><button type="button" class="lien" data-suppr-palier="${i}" aria-label="Supprimer le palier ${i + 1}">Supprimer</button></td></tr>`).join("")}
        </tbody></table></div><button type="button" id="ajout-palier" style="margin-top:8px">Ajouter un palier</button>`;
    } else if (g.special === "apport") {
      corps = `<div class="table-wrap"><table><thead><tr><th>Achat dans (au plus)</th><th>Part protégée</th><th><span class="sr">Action</span></th></tr></thead><tbody>
        ${plan.apport.protection.map((t, i) => `<tr><td>${saisie(`id="app-${i}-h" data-tranche="${i}" data-k="horizonMaxAnnees" step="1" ${attrsBornes("apport.protection.horizonMaxAnnees", "ans")} placeholder="au-delà" aria-label="Horizon de la tranche ${i + 1}"`, "ans", t.horizonMaxAnnees)}</td>
          <td>${saisie(`id="app-${i}-p" data-tranche="${i}" data-k="part" step="5" min="0" max="100" aria-label="Part protégée, tranche ${i + 1}"`, "%", t.part)}</td>
          <td><button type="button" class="lien" data-suppr-tranche="${i}" aria-label="Supprimer la tranche ${i + 1}">Supprimer</button></td></tr>`).join("")}
        </tbody></table></div><button type="button" id="ajout-tranche" style="margin-top:8px">Ajouter une tranche</button>`;
    } else if (g.special === "risque") {
      const ids = Object.keys(plan.profilsRisque ?? {}).filter((k) => k !== "defaut");
      const cel = (k, ch, u, pas) => `<td>${saisie(`id="pr-${k}-${ch.replace(/\./g, "-")}" data-chemin="profilsRisque.${k}.${ch}" step="${pas}" ${attrsBornes(`profilsRisque.${k}.${ch}`, u)} aria-label="${ch}, profil ${k}"`, u, lire(plan, `profilsRisque.${k}.${ch}`))}</td>`;
      corps = `<div class="table-wrap"><table><thead><tr><th>Profil</th><th>Part prudente</th><th>Décalage</th><th>Bitcoin</th><th>Or</th><th>SCPI</th></tr></thead><tbody>
        ${ids.map((k) => `<tr><td>${echapper(plan.profilsRisque[k].libelle ?? k)}</td>${cel(k, "partPrudente", "%", 5)}${cel(k, "decalageAge", "ans", 1)}${cel(k, "multiplicateurs.bitcoin", "×", 0.1)}${cel(k, "multiplicateurs.or", "×", 0.1)}${cel(k, "multiplicateurs.scpi", "×", 0.1)}</tr>`).join("")}
        </tbody></table></div>`;
    } else if (g.special === "pays") {
      const P = plan.residence?.pays ?? {};
      corps = `<div class="table-wrap"><table><thead><tr><th>Pays</th><th>Impôt sur les gains</th><th>Équivalents locaux</th></tr></thead><tbody>
        ${Object.entries(P).filter(([k]) => k !== "FR").map(([k, x]) => `<tr><td>${echapper(x.libelle ?? k)}</td>
          <td>${saisie(`id="pays-${k}" data-chemin="residence.pays.${k}.impotGains" step="0.5" ${attrsBornes(`residence.pays.${k}.impotGains`, "%")} aria-label="Impôt sur les gains, ${x.libelle}"`, "%", x.impotGains)}</td>
          <td><input type="text" class="texte" id="pays-${k}-eq" data-chemin="residence.pays.${k}.equivalents" data-texte="1" aria-label="Équivalents locaux, ${x.libelle}" value="${echapper(x.equivalents ?? "")}"></td></tr>`).join("")}
        </tbody></table></div>`;
    } else if (g.special === "rendements") {
      corps = `<div class="table-wrap"><table class="table-cartes"><thead><tr><th>Classe</th><th>Rendement</th><th>Volatilité</th></tr></thead><tbody>
        ${Object.keys(plan.classes).map((c) => `<tr><td>${plan.classes[c].libelle}</td>
          <td>${saisie(`id="rd-${c}" data-chemin="hypotheses.rendements.${c}" step="0.1" ${attrsBornes(`hypotheses.rendements.${c}`, "%")} aria-label="Rendement ${plan.classes[c].libelle}"`, "%", plan.hypotheses.rendements[c])}</td>
          <td>${saisie(`id="vol-${c}" data-chemin="hypotheses.volatilites.${c}" step="1" ${attrsBornes(`hypotheses.volatilites.${c}`, "%")} aria-label="Volatilité ${plan.classes[c].libelle}"`, "%", plan.hypotheses.volatilites?.[c])}</td></tr>`).join("")}
        </tbody></table></div>`;
    }
    const champs = (g.champs ?? []).map((f, fi) => {
      const id = `r-${gi}-${fi}`;
      if (f.type === "texte" || f.type === "liste") {
        const v = lire(plan, f.c);
        return `<div class="champ champ-texte"><label for="${id}">${f.l}</label><input id="${id}" type="text" class="texte" data-chemin="${f.c}" data-${f.type}="1" value="${echapper(Array.isArray(v) ? v.join(", ") : v ?? "")}"></div>`;
      }
      if (f.type === "choix") return `<div class="champ champ-texte"${f.min ? ` data-min="${f.min}"` : ""}><label for="${f.id ?? id}">${f.l}</label><select id="${f.id ?? id}"${f.min ? ` data-min="${f.min}"` : ""} data-chemin="${f.c}" data-texte="1">${f.options.map(([v, t]) => `<option value="${v}" ${lire(plan, f.c) === v ? "selected" : ""}>${t}</option>`).join("")}</select></div>`;
      if (f.type === "coche") return `<label class="coche"><input id="${id}" type="checkbox" data-chemin="${f.c}" data-coche="1" ${lire(plan, f.c) ? "checked" : ""}> ${f.l}</label>`;
      return `<div class="champ"><label for="${id}">${f.l}</label>${saisie(`id="${id}" data-chemin="${f.c}" ${f.vide ? 'data-vide="1" placeholder="—"' : ""} step="${f.pas ?? 1}" ${attrsBornes(f.c, f.u ?? "")}`, f.u, lire(plan, f.c))}</div>`;
    }).join("");
    return `<section class="panneau groupe${g.special === "paliers" ? " large" : ""}">${ouvrirPli(`plan-${g.id}`, g.titre, echapper(cleGroupe(g, plan)), "h2")}<p class="aide">${g.aide}</p>${corps}${champs ? `<div class="champs" ${corps ? 'style="margin-top:14px"' : ""}>${champs}</div>` : ""}</details></section>`;
  }).join("");
  $("#reglages").innerHTML = html;
  appliquerDroitsPlan();
  majBoutonPlis();
}
function cleGroupe(g, plan) { try { return g.cle(plan); } catch { return "À vérifier"; } } // plan partiel : la section reste ouvrable
// Résumés des sections repliées ; un champ refusé dans une section se signale dans son titre
function majClesPlan() {
  for (const g of GROUPES) poserCle(`plan-${g.id}`, document.querySelector(`#reglages details[data-pli="plan-${g.id}"] [aria-invalid="true"]`) ? "⚠︎ À corriger" : cleGroupe(g, etat.brouillon));
}
const plisPlan = () => [...document.querySelectorAll("#reglages details.pli")];
function majBoutonPlis() { $("#btn-deplier-plan").textContent = plisPlan().every((d) => d.open) ? "Tout replier" : "Tout déplier"; }

// Lecture seule pour les proches : ils voient le plan sans pouvoir le modifier
export function appliquerDroitsPlan() {
  const lecture = !etat.auteur;
  $("#lien-plan").textContent = lecture ? "Le plan" : "Mon plan";
  $("#btn-enregistrer").hidden = lecture || !etat.peutEnregistrer && !!window.claude;
  $("#btn-annuler").hidden = lecture;
  $("#zone-defaut").hidden = lecture;
  document.querySelectorAll("#reglages input, #reglages select, #reglages button").forEach((el) => { el.disabled = lecture; });
  if (lecture) {
    if (modifie()) { etat.brouillon = clone(etat.reference); }
    $("#info-droits").textContent = "Plan de l'auteur, en lecture seule. Pour essayer un autre niveau de risque, choisis un « Profil de risque » dans « Mon profil ».";
  }
}

export function apresChangementPlan() { rendreChoixEtablissements(); rendreChoixProfil(); rendreStatut(); rendreResultats(); planifierTrajectoire(); }

function zoneDefautInitiale() {
  $("#zone-defaut").innerHTML = `<button type="button" class="lien" id="btn-defaut">Revenir au plan par défaut</button>`;
}

export function monterMonPlan() {
  suivrePlis($("#reglages"));
  $("#reglages").addEventListener("toggle", majBoutonPlis, true);
  $("#btn-deplier-plan").addEventListener("click", () => { const L = plisPlan(), ouvrir = L.some((d) => !d.open); for (const d of L) d.open = ouvrir; majBoutonPlis(); });
  for (const type of ["input", "change", "focusout"]) $("#reglages").addEventListener(type, () => setTimeout(majClesPlan)); // après la vérification du champ
  $("#reglages").addEventListener("input", (e) => {
    if (!etat.auteur) return;
    const el = e.target; const plan = etat.brouillon;
    let brut = null;
    if (el.type === "number") { // hors bornes ou illisible : rien n'est écrit dans le plan, message sous le champ
      brut = saisieNumerique(el, verifierNombre(brutDe(el), bornesDe(el), { unite: uniteDe(el), vide: null }));
      if (brut === undefined) return;
    }
    if (el.dataset.coche) ecrire(plan, el.dataset.chemin, el.checked);
    else if (el.dataset.texte) ecrire(plan, el.dataset.chemin, sansBalise(el.value.trim()));
    else if (el.dataset.liste) ecrire(plan, el.dataset.chemin, sansBalise(el.value).split(",").map((x) => x.trim()).filter(Boolean));
    else if (el.dataset.chemin) ecrire(plan, el.dataset.chemin, brut === null && !el.dataset.vide ? 0 : brut);
    else if (el.dataset.palier) {
      const p = plan.paliers[+el.dataset.palier];
      if (el.dataset.k === "capital") p.capital = brut ?? 0; else p.cibles[el.dataset.k] = brut ?? 0;
    } else if (el.dataset.tranche) {
      plan.apport.protection[+el.dataset.tranche][el.dataset.k] = el.dataset.k === "part" ? brut ?? 0 : brut;
    } else return;
    apresChangementPlan();
  });
  $("#reglages").addEventListener("click", (e) => {
    if (!etat.auteur) return;
    const plan = etat.brouillon; const t = e.target;
    if (t.id === "ajout-palier") {
      const der = plan.paliers[plan.paliers.length - 1];
      plan.paliers.push({ capital: (der?.capital ?? 0) * 2 || 50000, cibles: clone(der?.cibles ?? {}) });
    } else if (t.dataset.supprPalier) plan.paliers.splice(+t.dataset.supprPalier, 1);
    else if (t.id === "ajout-tranche") plan.apport.protection.push({ horizonMaxAnnees: null, part: 0 });
    else if (t.dataset.supprTranche) plan.apport.protection.splice(+t.dataset.supprTranche, 1);
    else return;
    const ajout = { "ajout-palier": `#pal-${plan.paliers.length - 1}-capital`, "ajout-tranche": `#app-${plan.apport.protection.length - 1}-h` }[t.id];
    rendreMonPlan(); apresChangementPlan();
    $(ajout ?? (t.dataset.supprPalier ? "#ajout-palier" : "#ajout-tranche"))?.focus(); // la section est redessinée : le clavier garde sa place
  });

  // Boutons
  $("#btn-annuler").addEventListener("click", () => {
    if (!etat.auteur) return; etat.brouillon = clone(etat.reference); rendreMonPlan(); apresChangementPlan(); });

  $("#zone-defaut").addEventListener("click", (e) => {
    if (e.target.id === "btn-defaut") {
      $("#zone-defaut").innerHTML = `<span class="small">Remplacer tous les réglages par ceux du fichier plan.js ?</span>
        <button type="button" id="defaut-oui">Oui, remplacer</button> <button type="button" class="lien" id="defaut-non">Non</button>`;
    } else if (e.target.id === "defaut-oui" && etat.auteur) {
      etat.brouillon = clone(PLAN); zoneDefautInitiale(); rendreMonPlan(); apresChangementPlan();
    } else if (e.target.id === "defaut-non") zoneDefautInitiale();
  });

  $("#btn-enregistrer").addEventListener("click", async () => {
    if (!etat.auteur) return;
    const bouton = $("#btn-enregistrer");
    bouton.disabled = true; bouton.textContent = "Enregistrement…";
    const majLe = new Date().toISOString();
    try {
      if (etat.db) {
        await etat.db.doc("plan/actuel").set({ plan: clone(etat.brouillon), majLe });
        etat.source = "partage";
      } else {
        // Plan identique à celui du site : rien de personnel à garder, il suivra ses mises à jour (null daté : le retour se propage aux autres appareils)
        const parDefaut = JSON.stringify(etat.brouillon) === JSON.stringify(PLAN);
        if (!memo.set("planLocal", { plan: parDefaut ? null : etat.brouillon, majLe })) throw { code: "stockage du navigateur plein ou bloqué" };
        etat.source = parDefaut ? "defaut" : "local";
      }
      etat.reference = clone(etat.brouillon); etat.majLe = majLe;
      $("#info-droits").textContent = etat.db ? "Enregistré. Tes proches voient ce plan." : "Enregistré dans ce navigateur.";
      confirmer("Plan enregistré");
    } catch (err) {
      $("#info-droits").textContent = `Échec de l'enregistrement (${err?.code ?? err?.message ?? "erreur"}). Tes modifications sont toujours là, réessaie dans un instant.`;
    }
    bouton.textContent = "Enregistrer le plan";
    rendreStatut();
  });
}
