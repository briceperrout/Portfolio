// Formulaire « Mon profil » : champs, budget, situation familiale, comptes à l'étranger, crédits en cours, SCPI,
// estimation immobilière, recherche de commune, indépendant, régimes locatifs, retraite publique et équilibre des contributions.
// Aucun effet de bord au niveau du module : écouteurs et préparation du DOM posés par monterProfil(), appelée une fois par app.js.
import { analyserTaux, NOM_DEVISE, DEVISES_COMPTES, TYPES_COMPTES_ETRANGERS, tauxEffectifs, consoliderEtrangers, expositionChange } from "../devises.js";
import { conseilRisque, foyerScpiDe, GROUPES_PLACEMENTS, totalGroupe, groupePersonnalise, repartirGroupe, contratsApresRepartition, eur, pct, profilRisque, facteurSalaire, normaliserFoyer, equilibreContributions } from "../moteur.js";
import { projetLocatifDe, analyseLocatif, dureeCredit } from "../locatif.js";
import { fiscaliteScpi, comparerNuePropriete, delaiJouissance, TMI_PAR_DEFAUT } from "../alternatifs.js";
import { fluxLocatif, revenuRetraiteDefaut } from "../projection.js";
import { FICHES as CONTENU_FICHES } from "../fiches.js";
import { LEXIQUE } from "../lexique.js";
import { DEPARTEMENTS, chargerPrix, chargerDepartement, departementCharge, departementDe, prixCharges, estimer, estimerLoyer, libelleCommune, chercherCommunes, codeCommune } from "../immobilier.js";
import { estimerPension, pensionAutomatique, pensionConjointNette, ageEnTexte } from "../pension.js";
import { decomposerSalaire, foyerFiscal, nombreEnfants, impotBareme, tauxMarginalEffectif, BAREME, PLAFONDS, PLUS_VALUES_IMMO, LOCATIF, TAUX_LIVRETS, PRELEVEMENTS, MILLESIME, enTaux } from "../fiscal.js";
import { plafondPEREstime, revenuImposableDe, economieInteressement, lepEstime, simulerIndependant } from "../moteur.js";
import { releveDepuisImport } from "../releves.js";
import { TYPES_CREDIT, creditsDuProfil, mensualitesConso, prioriserCredits, arbitrerRemboursement } from "../credits.js";
import { $, moisDe, lireMois, ouvrirPli, poserCle, suivrePlis, lire, ecrire, memo, etat, echapper, cle, verifierNombre, verifierChamp, bornesDuChemin, incoherencesProfil, marquerChamp, BORNES_PROFIL, equilibrerBudget, saisisInitiaux } from "../ui/commun.js";
import { saisieNumerique, valeurSaisie, brutDe, uniteDe, erreurSaisie, oublierErreurSaisie } from "../ui/saisie.js";
import { majCtaDecouverte } from "../ui/decouverte.js";
import { planifierSauvegardeProfil } from "../ui/proches.js";
import { monterImportReleve, libelleCompte } from "../ui/import-releve.js";
import { planifierTrajectoire } from "../vues/trajectoire.js";
import { projectionEnCache, obtenirProjection, chiffresAvenir } from "./projection-commune.js";
import { verdictRetraite, VERDICT_RETRAITE, detailPensionCouple } from "./retraite.js";
import { arrondiLisible, eurArrondi, eurEnviron, pourcentChances } from "../utilitaires.js";
import { titreFiche, lienFiche, profilPourMoteur, texteTauxLoyers, planifierEndettement, normaliserProfil, rendreResultats, cadre, comparerPERPEA, rendreEvenements, majAideFrais, niveauCourant } from "../app.js";
// ---------------------------------------------------------------- profil
export function rendreChoixEtablissements() {
  const E = etat.brouillon.etablissements ?? {};
  const options = (liste) => `<option value="">À préciser</option>` + (liste ?? []).map((x) => `<option value="${echapper(x)}">${echapper(x)}</option>`).join("");
  for (const [sel, chemin, liste] of [["#p-pea-etab", "pea.etablissement", E.pea?.choix], ["#c-pea-etab", "conjoint.pea.etablissement", E.pea?.choix], ["#p-av-type", "assuranceVie.type", E.assuranceVie?.choix]]) {
    const el = $(sel), v = lire(etat.profil, chemin) ?? "";
    const avecValeur = v && !(liste ?? []).includes(v) ? [...(liste ?? []), v] : liste;
    el.innerHTML = options(avecValeur);
    el.value = v;
  }
}
export function rendreChoixProfil() {
  const plan = etat.brouillon;
  const R = plan.profilsRisque ?? {};
  const ids = Object.keys(R).filter((k) => k !== "defaut");
  const elR = $("#p-risque");
  elR.innerHTML = ids.map((k) => `<option value="${k}">${echapper(R[k].libelle ?? k)}</option>`).join("");
  elR.value = R[etat.profil.profilRisque] ? etat.profil.profilRisque : R.defaut;
  const P = plan.residence?.pays ?? {};
  const elP = $("#p-pays");
  elP.innerHTML = Object.entries(P).map(([k, x]) => `<option value="${k}">${echapper(x.libelle ?? k)}</option>`).join("");
  elP.value = P[etat.profil.pays] ? etat.profil.pays : "FR";
  $("#p-impot-pays").placeholder = String(P.AUTRE?.impotGains ?? 25);
  const r = profilRisque(plan, etat.profil);
  const bouts = [];
  if (r.partPrudente > 0) bouts.push(`${r.partPrudente} % du capital en assurance-vie et obligations dès le départ`);
  const mb = r.multiplicateurs?.bitcoin;
  if (mb != null && mb !== 1) bouts.push(`part du bitcoin × ${String(mb).replace(".", ",")}`);
  if (r.decalageAge) bouts.push(`passage à la prudence ${r.decalageAge < 0 ? "dès" : "à partir de"} ${plan.age.ageDebut + r.decalageAge} ans`);
  $("#aide-risque").textContent = bouts.length ? `${r.libelle} : ${bouts.join(", ")}.` : `${r.libelle} : le plan tel qu'il est écrit.`;
  // Conseil selon l'âge
  const age = Number(etat.profil.age) || 0, choisi = elR.value;
  const conseil = conseilRisque(age);
  const el = $("#conseil-risque");
  el.textContent = age > 0 ? `${conseil.texte}${conseil.ok.includes(choisi) ? "" : ` Le profil ${R[choisi]?.libelle ?? ""} l'est moins à ${age} ans.`} C'est un exemple, pas un conseil : le choix dépend de ce que tu peux supporter de perdre.` : "";
  el.classList.toggle("attention", age > 0 && !conseil.ok.includes(choisi));
  // LEP : plafonds de revenus
  const L = plan.lep;
  if (L) {
    const ffL = foyerFiscal(normaliserProfil(etat.profil));
    const parDemi = (L.seuilRFRCouple - L.seuilRFR1Part) / 2;
    const seuilFoyer = L.seuilRFR1Part + parDemi * (ffL.parts - 1) * 2;
    const texte = `Revenus modestes = revenu fiscal de référence (sur ton avis d'impôt) au plus ${eur(L.seuilRFR1Part)} pour une personne seule, soit environ ${eur(Math.floor(L.seuilRFR1Part / 0.9 / 12 / 50) * 50)} net par mois, et ${eur(L.seuilRFRCouple)} pour un couple marié ou pacsé (2 parts), plus ${eur(parDemi)} par demi-part (enfants).${ffL.parts !== 1 && ffL.parts !== 2 ? ` Pour ton foyer (${String(ffL.parts).replace(".", ",")} parts) : ${eur(seuilFoyer)}.` : ""}`;
    let LE = null; try { LE = Number(etat.profil.salaireNetMensuel) > 0 ? lepEstime(plan, normaliserFoyer(plan, normaliserProfil(etat.profil))) : null; } catch (e) { LE = null; }
    const etonnant = !!(etat.profil.eligibleLEP && LE?.etonnant);
    $("#aide-lep").innerHTML = etonnant
      ? `<b>⚠︎ C'est étonnant :</b> avec ton salaire, ton revenu fiscal de référence serait d'environ ${eur(LE.rfr)}, au-dessus du plafond de ${eur(LE.seuil)} pour ton foyer. C'est possible seulement si tes revenus d'une des deux années précédentes étaient plus bas (voir ton avis d'impôt) ; sinon, la banque refusera l'ouverture : décoche la case. ${echapper(texte)}`
      : echapper(texte);
    $("#aide-lep").classList.toggle("attention", etonnant);
    const lien = $("#ligne-lep .aide-lien"); if (lien) lien.dataset.bulle = `LEP : ${enTaux(TAUX_LIVRETS.lep)} sans impôt, plafond ${eur(PLAFONDS.lep)}. ${texte}`;
  }
  // Salaire dans 10 ans
  // Abondement : combien verser pour tout toucher
  const AB = etat.profil.abondement ?? {}, RA = plan.abondement ?? {};
  const surPEE = AB.acces === "pee" || (AB.acces !== "per" && AB.plan === "pee");
  const plafLegal = surPEE ? RA.plafondPEE ?? PLAFONDS.abondement.pee : RA.plafondPERCollectif ?? PLAFONDS.abondement.perco;
  $("#aide-acces").innerHTML = {
    "?": `Ton employeur ajoute peut-être de l'argent à ton épargne : regarde ton livret d'épargne salariale, ta fiche de paie (lignes « intéressement », « participation ») ou demande aux RH. Obligatoire dans les entreprises d'au moins 50 salariés. <a class="lien-fiche" href="#fiche-epargne-salariale">Comment savoir</a>`,
    non: "Pas de souci : ton PEA et ton PER individuel font le même travail, sans l'argent offert.",
    pee: `PEE : bloqué 5 ans (sauf achat du logement, mariage, 3e enfant, départ de l'entreprise…), gains sans impôt sur le revenu. <a class="lien-fiche" href="#fiche-epargne-salariale">Tout savoir</a>`,
    per: `PER d'entreprise : bloqué jusqu'à la retraite (sauf achat de la résidence principale), versements volontaires déductibles. <a class="lien-fiche" href="#fiche-epargne-salariale">Tout savoir</a>`,
    les2: `PEE (bloqué 5 ans) et PER d'entreprise (jusqu'à la retraite) : chacun peut avoir son propre abondement. Indique ci-dessous celui qui abonde le plus. <a class="lien-fiche" href="#fiche-epargne-salariale">Tout savoir</a>`,
  }[AB.acces ?? "?"] ?? "";
  const interN = Number(AB.interessement) || 0, tmiI = Number(etat.profil.tmi) || 0, eI = economieInteressement(etat.profil, interN), ecoI = eI.economie;
  $("#aide-interessement").textContent = interN > 0
    ? (AB.placer !== false
      ? `Placés, ils échappent à l'impôt sur le revenu${ecoI > 0.5 ? ` (environ ${eur(ecoI)} d'économie par an${eI.exact ? ", calculée sur ton revenu" : ` avec ta tranche à ${tmiI} %`})` : ""} : seulement ${enTaux(PRELEVEMENTS.CSG_CRDS_ACTIVITE)} de CSG et CRDS. Le plan les ajoute à ta bourse chaque année. Ne les compte pas dans ton épargne mensuelle.`
      : `Reçus directement, ils sont imposés comme ton salaire${ecoI > 0.5 ? ` (environ ${eur(ecoI)} d'impôt par an${eI.exact ? "" : ` avec ta tranche à ${tmiI} %`})` : ""}. Le plan ne les compte pas.`)
    : "Primes versées par l'entreprise en plus du salaire, en général au printemps. Tu as 15 jours pour choisir de les placer.";
  $("#aide-interessement").insertAdjacentHTML("beforeend", ` Pour te faire une idée : de 0 € (Stellantis, certaines années) à environ 10 000 € (TotalEnergies). <a class="lien-fiche" href="#fiche-epargne-salariale">Exemples d'entreprises</a>`);
  $("#ab-plafond").placeholder = `≤ ${Math.round(plafLegal).toLocaleString("fr-FR")}`;
  const tauxAb = Number(AB.taux) > 0 ? Math.min(Number(AB.taux), RA.tauxMax ?? 300) : null;
  const interAb = AB.surInteressement && AB.placer !== false && !["non", "?"].includes(AB.acces) ? Number(AB.interessement) || 0 : 0;
  const plafAb = Math.min(plafLegal, Number(AB.plafond) > 0 ? Number(AB.plafond) : plafLegal);
  $("#aide-abondement").innerHTML = !AB.actif
    ? "Beaucoup d'entreprises ajoutent de l'argent à ce que tu verses : c'est l'abondement (souvent 50 à 300 %). Regarde le règlement du plan dans ton espace d'épargne salariale (Amundi, Natixis, Esalia, Epsor…) ou demande aux RH."
    : tauxAb && interAb >= plafAb / (tauxAb / 100) ? `Ton intéressement placé (${eur(interAb)} par an) suffit à toucher tout l'abondement (${eur(plafAb)} par an) : pas besoin de verser en plus. <a class="lien-fiche" href="#fiche-epargne-salariale">En savoir plus</a>`
    : tauxAb ? `Pour toucher tout l'abondement (${eur(plafAb)} par an), verse ${eur(Math.max(0, plafAb / (tauxAb / 100) - interAb))} par an, soit ${eur(Math.max(0, plafAb / (tauxAb / 100) - interAb) / 12)} par mois${interAb ? ` en plus de ton intéressement placé` : ""} : ton employeur t'offre ${eur(plafAb)}. Plafond légal en ${MILLESIME} : ${eur(plafLegal)} par an. <a class="lien-fiche" href="#fiche-epargne-salariale">En savoir plus</a>`
    : "Indique le taux d'abondement (dans le règlement du plan ou ton espace d'épargne salariale).";
  // Impôt sur le revenu : tranche estimée et impôt de l'année, à partir du salaire saisi
  const pN = normaliserProfil(etat.profil), salN = Number(pN.salaireNetMensuel) || 0;
  const optEst = $("#p-tmi option[value='']");
  if (salN > 0) {
    const ff = foyerFiscal(pN), d = decomposerSalaire(salN, ff);
    if (optEst) optEst.textContent = `Estimée : ${d.tmi} %`;
    const saisie = etat.profil.tmi !== "" && etat.profil.tmi != null ? Number(etat.profil.tmi) : null;
    const impAn = d.impotMensuel * 12;
    let foyerTxt = "";
    if (ff.commun) {
      const dc = decomposerSalaire(Number(pN.conjoint?.salaireNetMensuel) || 0, { parts: 1 });
      const tot = impotBareme((d.netAvant + dc.netAvant) * 12 * 0.9, ff.parts, ff.partsBase, ff.isole).impot;
      foyerTxt = ` Pour le foyer (${String(ff.parts).replace(".", ",")} parts) : environ <b>${eur(tot)}</b> par an au total.`;
    }
    const perEco = etat.resultat?.per?.actif ? etat.resultat.per.economie : 0;
    const base = `Avec ton salaire seul : impôt d'environ <b>${eur(impAn)}</b> par an, soit ${eur(d.impotMensuel)} prélevés chaque mois (taux moyen ${pct(d.tauxPAS)}), tranche <b>${d.tmi} %</b>.`;
    let selon = "";
    if (saisie != null && saisie !== d.tmi) {
      // Ce que la tranche indiquée implique pour le revenu imposable et l'impôt du foyer
      const parts = ff.parts, i = BAREME.findIndex(([, t]) => t === saisie);
      const bas = i > 0 ? BAREME[i - 1][0] * parts : 0, haut = BAREME[i]?.[0] === Infinity ? null : BAREME[i][0] * parts;
      if (saisie > d.tmi) selon = ` <b>Avec la tranche de ${saisie} % que tu as indiquée</b>, le revenu imposable de ton foyer dépasse ${eur(bas)} : d'autres revenus s'ajoutent à ton salaire (conjoint, loyers, primes…). Ton impôt serait alors d'<b>au moins ${eur(impotBareme(bas, parts, ff.partsBase).impot)}</b> par an.`;
      else selon = ` <b>Avec la tranche de ${saisie} % que tu as indiquée</b>, le revenu imposable de ton foyer ne dépasse pas ${eur(haut)} (parts pour enfants, frais réels, pensions versées…). Ton impôt serait alors d'<b>au plus ${eur(impotBareme(haut, parts, ff.partsBase).impot)}</b> par an.`;
      selon += ` Le plan utilise ${saisie} % pour le PER : chaque 100 € versé y économise ${eur(saisie)}. Ton avis d'impôt fait foi.`;
    } else if (saisie == null) selon = " Cette tranche estimée est utilisée par le plan ; si ton avis d'impôt indique autre chose, choisis-la dans la liste.";
    // Taux marginal effectif (décote, quotient familial) : affiché seulement s'il s'écarte d'au moins 1 point de la tranche
    const FT = revenuImposableDe(pN), tme = FT ? tauxMarginalEffectif(FT.revenu, FT.parts, FT.partsBase, 100, FT.isole) : null;
    const marginalTxt = tme != null && Math.abs(tme - d.tmi) >= 1
      ? ` Taux marginal effectif : <b>${Math.round(tme)} %</b>. La décote fait que chaque euro de revenu en plus te coûte ${tme > d.tmi ? "plus" : "moins"} que ta tranche.`
      : "";
    $("#aide-tmi").innerHTML = `${base}${marginalTxt}${selon}${foyerTxt}${perEco > 0.5 ? ` Avec le PER prévu par le plan : environ ${eur(perEco)} d'impôt en moins par an.` : ""} <a class="lien-fiche" href="#fiche-net-impot">Le détail</a>`;
  } else {
    if (optEst) optEst.textContent = "À préciser";
    $("#aide-tmi").textContent = "Indique ton salaire pour estimer ta tranche et ton impôt.";
  }
  // Plafond PER : où le trouver, et l'estimation du site
  const plafEst = salN > 0 ? plafondPEREstime(plan, pN.foyer?.actif ? etat.profil.salaireNetMensuel : salN) : null;
  $("#p-plafond-per").placeholder = plafEst ? `≈ ${(Math.round(plafEst / 10) * 10).toLocaleString("fr-FR")}` : "estimé";
  $("#aide-plafond-per").innerHTML = `Il est écrit sur ton avis d'impôt (espace impots.gouv.fr → Documents), cadre « Plafond épargne retraite », ligne « Plafond pour les cotisations versées en » suivi de l'année : ce total inclut les plafonds non utilisés des années précédentes.${plafEst ? ` Sans l'avis, estimation : environ <b>${eur(plafEst)}</b> par an (10 % de tes revenus d'activité, sans les reports).` : ""} <a class="lien-fiche" href="#fiche-per">Pas à pas</a>`;
  // PER : ce qu'il rapporte avec la tranche saisie (ou estimée)
  const tmiP = pN.tmi !== "" && pN.tmi != null ? Number(pN.tmi) : null;
  $("#aide-per").innerHTML = tmiP == null ? "Indique ta tranche d'imposition pour voir ce qu'un PER te rapporterait."
    : tmiP >= 30 ? `${etat.profil.refusPER ? "Tu y renonces, mais sache qu'a" : "A"}vec ta tranche à ${tmiP} %, chaque 100 € versé sur un PER te fait payer ${tmiP} € d'impôt en moins : c'est comme si l'État payait ${tmiP} % de ton épargne. Pour le même effort, un PER rapporte en général 10 à 45 % de plus qu'un PEA à la retraite, selon ta tranche à ce moment-là. <a class="lien-fiche" href="#fiche-per">Voir le calcul</a>`
    : (() => { const tE = etat.resultat?.per?.exact ? etat.resultat.per.tauxEffectif : tmiP, c = comparerPERPEA(tmiP, plan.per?.tmiRetraite ?? 11, 20, tE); return `Avec ta tranche à ${tmiP} % : 100 € versés ne baissent l'impôt que de ${eur(tE)}, et ils seront imposés à la sortie. Sur 20 ans, pour 100 € par mois de ta poche, ${eur(c.per)} avec le PER contre ${eur(c.pea)} avec le PEA (${c.gain >= 0 ? "+" : "−"}${pct(Math.abs(c.gain))}) : le PEA, disponible, est préférable. <a class="lien-fiche" href="#fiche-per">Voir le calcul</a>`; })();
  // Évolution de carrière : choix, et salaire estimé dans 10 ans et en fin de carrière (en euros d'aujourd'hui)
  const CR = plan.carrieres ?? {};
  const elC = $("#p-carriere");
  elC.innerHTML = Object.entries(CR).filter(([k]) => k !== "defaut").map(([k, c]) => `<option value="${k}">${echapper((c.libelle ?? k).split(" :")[0])}</option>`).join("");
  elC.value = CR[etat.profil.carriere] ? etat.profil.carriere : CR.defaut;
  const sal = Number(etat.profil.salaireNetMensuel) || 0, infl = (plan.hypotheses?.inflation ?? 0) / 100;
  const s10Saisi = Number(etat.profil.salaireDans10Ans) || 0;
  const indiv = normaliserFoyer(plan, { ...etat.profil, foyer: { actif: false }, salaireDans10Ans: null });
  const ageC = Number(etat.profil.age) || 30, fin = (plan.hypotheses?.ageRetraite ?? 64) - 1;
  const reelA = (y) => (sal * facteurSalaire(plan, indiv, y)) / Math.pow(1 + infl, y);
  const estime = Math.round((sal * facteurSalaire(plan, indiv, 10)) / 10) * 10;
  const nF = Math.max(0, fin - ageC);
  const parCarriere = Object.entries(CR).filter(([k]) => k !== "defaut").map(([k, c]) => {
    const pk = normaliserFoyer(plan, { ...etat.profil, carriere: k, foyer: { actif: false }, salaireDans10Ans: null });
    const r = (y) => (sal * facteurSalaire(plan, pk, y)) / Math.pow(1 + infl, y);
    return { k, nom: (c.libelle ?? k).split(" :")[0], a10: r(10), aFin: r(nF) };
  });
  const tousPareils = parCarriere.every((x) => Math.abs(x.a10 - parCarriere[0].a10) < 1 && Math.abs(x.aFin - parCarriere[0].aFin) < 1);
  const autres = parCarriere.filter((x) => x.k !== elC.value).map((x) => `${x.nom.toLowerCase()} : ${eur(x.a10)} et ${eur(x.aFin)}`).join(" ; ");
  const detailCarriere = (CR[elC.value]?.libelle ?? "").split(" : ")[1]; // « +1 % par an de plus que l'inflation jusqu'à 50 ans »
  $("#aide-carriere").innerHTML = sal > 0
    ? `${detailCarriere ? `<b>${echapper(detailCarriere[0].toUpperCase() + detailCarriere.slice(1))}.</b> ` : ""}Avec le profil choisi, ton salaire serait d'environ <b>${eur(reelA(10))}</b> dans 10 ans et <b>${eur(reelA(nF))}</b> à ${fin} ans, en euros d'aujourd'hui (inflation déduite).${tousPareils
      ? ` À ${ageC} ans, les trois profils donnent le même résultat : les hausses au-delà de l'inflation s'arrêtent à 50 ans (progressive) ou 55 ans (forte). Si tu espères encore une augmentation, indique ton salaire espéré dans 10 ans juste en dessous.`
      : ` Pour comparer, ${autres}.`}${s10Saisi > 0 ? ` Tu as indiqué ${eur(s10Saisi)} dans 10 ans : c'est ce montant qui compte pour les 10 prochaines années, puis le profil de carrière.` : ""} Les hausses de chaque profil se règlent dans « Mon plan ».`
    : "Hausse du salaire au-delà de l'inflation, selon l'âge.";
  $("#p-salaire10").placeholder = sal > 0 ? `≈ ${estime.toLocaleString("fr-FR")}` : "estimé";
  const s10 = Number(etat.profil.salaireDans10Ans) || 0;
  $("#aide-salaire10").textContent = s10 > 0 && sal > 0
    ? `Soit ${pct((Math.pow(s10 / sal, 0.1) - 1) * 100)} de hausse par an pendant 10 ans (inflation comprise), puis ton profil de carrière. L'épargne suit la même hausse ; l'achat, la trajectoire et la retraite en tiennent compte.`
    : `Laissé vide : ton profil de carrière donne environ ${eur(estime)} dans 10 ans (montant de l'époque, inflation comprise). Si tu as une idée plus précise, indique-la ici.`;
}
export function rendreChampsPlacements() {
  rendreChoixEtablissements();
  rendreChoixProfil();
  const plan = etat.brouillon;
  const AIDE = {
    livretBancaire: "« Super livret » d'une banque, hors Livret A, LDDS et LEP. Pas le compte courant, qui n'est pas compté ici.",
    pel: "Plan d'épargne logement : compté dans l'apport pour la résidence principale.",
  };
  $("#placements").innerHTML = Object.entries(plan.enveloppes).filter(([id]) => id !== "assuranceVieUC" && id !== "comptesEtrangers").map(([id, e]) => id === "assuranceVie" ? champsAV(plan) :
    `<div class="champ"><label for="pl-${id}">${echapper(e.libelle)}${aideFiche(e.fiche, e.libelle)}</label><div class="saisie"><input id="pl-${id}" type="number" min="0" step="500" data-p="placements.${id}"><span>€</span></div></div>${AIDE[id] ? `<p class="note" style="margin:-4px 0 0">${AIDE[id]}</p>` : ""}${id === "pea" ? '<p class="note" id="note-pl-pea" style="margin:-4px 0 0" hidden></p>' : ""}`).join("");
}
// ---------------------------------------------------------------- Comptes à l'étranger (calculs dans devises.js)
// Le solde est saisi dans la devise du compte et stocké dans profil.comptesEtrangers ; son équivalent en euros est dérivé
// à chaque calcul (profilDeCalcul) et n'est jamais écrit dans profil.placements. Le libellé libre n'entre dans le DOM que par value/textContent.
const NOM_DEVISE_COMPTE = { ...NOM_DEVISE, CAD: "Dollar canadien (CAD)" };
const nomDevise = (d) => NOM_DEVISE_COMPTE[d] ?? d;
const ORIGINE_TAUX = { manuel: "saisi", jour: "du jour", reference: "de référence" };
const nouvelIdCompteEtranger = () => `ce-${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
export function creerChampCE(balise, attrs) { const e = document.createElement(balise); for (const [k, v] of Object.entries(attrs)) e.setAttribute(k, v); return e; }
function ligneCompteEtranger(c) {
  const ligne = creerChampCE("div", { class: "ligne-ce", "data-ce-id": c.id });
  const type = creerChampCE("select", { "data-ce": "type", "aria-label": "Type de compte étranger" });
  for (const [id, t] of Object.entries(TYPES_COMPTES_ETRANGERS)) { const o = creerChampCE("option", { value: id }); o.textContent = `${t.libelle} (${t.exemples.join(", ")})`; type.append(o); }
  type.value = c.type;
  const devise = creerChampCE("select", { "data-ce": "devise", "aria-label": "Devise du compte" });
  for (const d of DEVISES_COMPTES) { const o = creerChampCE("option", { value: d }); o.textContent = nomDevise(d); devise.append(o); }
  devise.value = c.devise;
  const solde = creerChampCE("input", { type: "number", min: "0", max: String(BORNES_PROFIL.capitalMax), step: "100", "data-ce": "solde", "aria-label": "Solde dans la devise du compte", placeholder: "Solde" });
  solde.value = c.solde > 0 ? c.solde : "";
  const libelle = creerChampCE("input", { type: "text", maxlength: "60", "data-ce": "libelle", "aria-label": "Usage local (facultatif)", placeholder: "Usage local (facultatif)" });
  libelle.value = c.libelle ?? "";
  const equiv = creerChampCE("span", { class: "small muted num", "data-ce-equiv": c.id });
  const suppr = creerChampCE("button", { type: "button", class: "lien", "data-ce-suppr": c.id, "aria-label": "Supprimer ce compte" });
  suppr.textContent = "Supprimer";
  ligne.append(type, devise, solde, libelle, equiv, suppr);
  return ligne;
}
// Taux du jour (BCE via /api/taux) : demandé seulement si un compte étranger en devise est renseigné, mis en cache 12 h dans localStorage
// (clé « tauxDuJour », jamais synchronisée). Échec réseau : silencieux, les taux de référence de devises.js restent utilisés.
const CLE_TAUX_JOUR = "tauxDuJour", DUREE_CACHE_TAUX = 12 * 3600 * 1000;
let tauxEnCours = false;
const aCompteEtrangerEnDevise = () => (etat.profil.comptesEtrangers ?? []).some((c) => c?.type in TYPES_COMPTES_ETRANGERS && DEVISES_COMPTES.includes(c.devise) && c.devise !== "EUR");
function tauxDuJourEnCache() {
  try {
    const c = JSON.parse(localStorage.getItem(CLE_TAUX_JOUR));
    const t = analyserTaux(c);
    const age = Date.now() - Date.parse(c?.recupereLe);
    return t && Number.isFinite(age) && age >= 0 && age < DUREE_CACHE_TAUX ? t : null;
  } catch { return null; }
}
async function chargerTauxDuJour() {
  if (etat.tauxDuJour || tauxEnCours || !aCompteEtrangerEnDevise()) return;
  const appliquer = (t) => { etat.tauxDuJour = t; rendreComptesEtrangers(); rendreResultats(); };
  const cache = tauxDuJourEnCache();
  if (cache) { appliquer(cache); return; }
  tauxEnCours = true;
  try {
    const r = await fetch("/api/taux", { headers: { Accept: "application/json" } });
    if (!r.ok) return;
    const t = analyserTaux(await r.json());
    if (!t) return;
    try { localStorage.setItem(CLE_TAUX_JOUR, JSON.stringify({ ...t, recupereLe: new Date().toISOString() })); } catch { /* stockage indisponible */ }
    appliquer(t);
  } catch { /* réseau indisponible : taux de référence */ }
  finally { tauxEnCours = false; }
}
function rendreComptesEtrangers() {
  const liste = $("#liste-comptes-etrangers"); if (!liste) return;
  liste.replaceChildren(...(etat.profil.comptesEtrangers ?? []).map(ligneCompteEtranger));
  const auto = tauxEffectifs({}, etat.tauxDuJour).taux;
  const champs = $("#champs-taux-change");
  champs.replaceChildren(...DEVISES_COMPTES.filter((d) => d !== "EUR").map((d) => {
    const div = creerChampCE("div", { class: "champ" });
    const lab = creerChampCE("label", { for: `ce-taux-${d}` }); lab.textContent = `1 € = … ${d}`;
    const inp = creerChampCE("input", { id: `ce-taux-${d}`, type: "number", min: "0", max: String(bornesDuChemin(`tauxChange.${d}`).max), step: "0.0001", "data-ce-taux": d, placeholder: String(auto[d]) });
    inp.value = Number(etat.profil.tauxChange?.[d]) > 0 ? etat.profil.tauxChange[d] : "";
    div.append(lab, inp); return div;
  }));
  majEquivalentsCE();
}
// Met à jour les équivalents en euros, le total et la note sur les taux, sans reconstruire les champs (le focus reste en place)
function majEquivalentsCE() {
  if (!$("#liste-comptes-etrangers")) return;
  const T = tauxEffectifs(etat.profil, etat.tauxDuJour), C = consoliderEtrangers(etat.profil, T.taux);
  const parId = new Map(C.lignes.map((l) => [l.id, l]));
  document.querySelectorAll("#liste-comptes-etrangers [data-ce-equiv]").forEach((e) => { const l = parId.get(e.dataset.ceEquiv); e.textContent = l ? `≈ ${eur(l.soldeEUR)}` : "—"; });
  $("#total-comptes-etrangers").textContent = eur(C.totalEUR);
  const utilisees = [...new Set((etat.profil.comptesEtrangers ?? []).map((c) => c.devise))].filter((d) => d !== "EUR" && d in T.taux);
  const fmt = (n) => n.toLocaleString("fr-FR", { maximumFractionDigits: 5 });
  const date = new Date(`${T.date}T12:00:00`).toLocaleDateString("fr-FR");
  $("#note-taux-change").textContent = utilisees.length
    ? `Taux utilisés : ${utilisees.map((d) => `1 € = ${fmt(T.taux[d])} ${d} (${ORIGINE_TAUX[T.origine[d]]})`).join(" ; ")}. Taux BCE du ${date} quand ils ne sont pas saisis.`
    : "Aucun compte en devise étrangère : les montants en euros sont repris tels quels.";
}
function saisieComptesEtrangers(el) {
  if (el.dataset.ceTaux) {
    const v = saisieNumerique(el, verifierChamp(`tauxChange.${el.dataset.ceTaux}`, brutDe(el)));
    if (v === undefined) return;
    etat.profil.tauxChange ??= {};
    if (v > 0) etat.profil.tauxChange[el.dataset.ceTaux] = v; else delete etat.profil.tauxChange[el.dataset.ceTaux]; // vide ou 0 : taux automatique
  } else {
    const c = (etat.profil.comptesEtrangers ?? []).find((x) => x.id === el.closest("[data-ce-id]")?.dataset.ceId);
    if (!c) return;
    if (el.dataset.ce === "solde") {
      const v = saisieNumerique(el, verifierChamp(`comptesEtrangers[${etat.profil.comptesEtrangers.indexOf(c)}].solde`, brutDe(el)));
      if (v === undefined) return;
      c.solde = v;
    }
    else if (el.dataset.ce === "libelle") c.libelle = el.value.slice(0, 60);
    else if (el.dataset.ce === "type" && el.value in TYPES_COMPTES_ETRANGERS) c.type = el.value;
    else if (el.dataset.ce === "devise" && DEVISES_COMPTES.includes(el.value)) c.devise = el.value;
  }
  majEquivalentsCE();
  apresSaisieProfil();
  if (el.dataset.ce === "devise") chargerTauxDuJour();
}
// ---------------------------------------------------------------- crédits en cours et arbitrage « rembourser ou placer » (credits.js)
// Liste dans profil.credits ; quand elle n'est pas vide, elle devient la source de creditsMensuels (champ « Dont mensualités » en lecture seule).
// Aucune valeur saisie n'entre dans le DOM autrement que par value / textContent.
const nouvelIdCredit = () => `cr-${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
const nd = (balise, attrs = {}, ...enfants) => { const e = document.createElement(balise); for (const [k, v] of Object.entries(attrs)) e.setAttribute(k, v); e.append(...enfants); return e; };
function champCredit(libelle, controle) { const l = nd("label", { class: "ligne-credit-etiq" }); l.append(libelle, controle); return l; }
function ligneCredit(c) {
  const ligne = nd("div", { class: "ligne-credit", "data-cr-id": c.id });
  const type = nd("select", { "data-cr": "type", "aria-label": "Type de crédit" });
  for (const [id, nom] of Object.entries(TYPES_CREDIT)) { const o = nd("option", { value: id }); o.textContent = nom; type.append(o); }
  type.value = c.type in TYPES_CREDIT ? c.type : "autre";
  const nombreChamp = (cle, etiquette, { unite, ...attrs }, valeur) => { const i = nd("input", { type: "number", min: "0", max: String(bornesDuChemin(`credits[0].${cle}`)?.max ?? BORNES_PROFIL.capitalMax), "data-cr": cle, ...attrs }); i.value = valeur != null && valeur !== "" && valeur !== 0 ? valeur : ""; return champCredit(etiquette, nd("span", { class: "saisie" }, i, nd("span", {}, unite))); };
  const libelle = nd("input", { type: "text", maxlength: "60", "data-cr": "libelle", placeholder: "Libellé (facultatif)", "aria-label": "Libellé du crédit" });
  libelle.value = c.libelle ?? "";
  const fin = nd("input", { type: "month", "data-mois": "", placeholder: "AAAA-MM", "data-cr": "finCredit", "aria-label": "Date de fin du crédit" });
  fin.value = typeof c.finCredit === "string" ? c.finCredit : "";
  const variable = nd("input", { type: "checkbox", "data-cr": "tauxVariable" });
  variable.checked = !!c.tauxVariable;
  const lVariable = nd("label", { class: "coche" }); lVariable.append(variable, " Taux variable");
  const suppr = nd("button", { type: "button", class: "lien", "data-cr-suppr": c.id, "aria-label": "Supprimer ce crédit" });
  suppr.textContent = "Supprimer";
  ligne.append(
    champCredit("Type", type), champCredit("Libellé", libelle),
    nombreChamp("capitalRestant", "Capital restant dû", { step: "100", unite: "€" }, c.capitalRestant),
    nombreChamp("taux", "Taux annuel", { step: "0.05", max: "30", unite: "%" }, c.taux),
    champCredit("Fin du crédit", fin),
    nombreChamp("mensualite", "Mensualité hors assurance (facultatif)", { step: "10", placeholder: "calculée", unite: "€/mois" }, c.mensualite),
    nombreChamp("assuranceMensuelle", "Assurance", { step: "1", unite: "€/mois" }, c.assuranceMensuelle),
    lVariable,
  );
  if (c.type === "immo") {
    const usage = nd("select", { "data-cr": "usage", "aria-label": "Usage du bien" });
    for (const [v, t] of [["residence", "Résidence"], ["locatif", "Bien locatif"]]) { const o = nd("option", { value: v }); o.textContent = t; usage.append(o); }
    usage.value = c.usage === "locatif" ? "locatif" : "residence";
    const reel = nd("input", { type: "checkbox", "data-cr": "regimeReel" });
    reel.checked = !!c.regimeReel;
    const lReel = nd("label", { class: "coche" }); lReel.append(reel, " Régime réel (intérêts déduits)");
    ligne.append(champCredit("Usage du bien", usage), lReel);
  }
  ligne.append(suppr);
  return ligne;
}
function majCreditsDerives() {
  const p = etat.profil, actif = Array.isArray(p.credits) && p.credits.length > 0;
  const champ = $("#p-credits");
  if (actif) {
    if (p.creditsMensuelsSaisis == null) p.creditsMensuelsSaisis = Number(p.creditsMensuels) || 0; // valeur saisie avant la liste
    p.creditsMensuels = mensualitesConso(p);
  } else if (p.creditsMensuelsSaisis != null) {
    p.creditsMensuels = p.creditsMensuelsSaisis; // liste vidée : retour à la mensualité saisie
    delete p.creditsMensuelsSaisis;
  }
  if (champ) { champ.readOnly = actif; champ.value = p.creditsMensuels; }
  const note = $("#note-credits-derives"); if (note) note.hidden = !actif;
}
function rendreCredits() {
  const liste = $("#liste-credits"); if (!liste) return;
  liste.replaceChildren(...(etat.profil.credits ?? []).map(ligneCredit));
  majCreditsDerives();
}
function saisieCredit(el) {
  const c = (etat.profil.credits ?? []).find((x) => x.id === el.closest("[data-cr-id]")?.dataset.crId);
  if (!c || !el.dataset.cr) return;
  const k = el.dataset.cr, v = el.value;
  if (k === "type") { if (v in TYPES_CREDIT) { c.type = v; if (v !== "immo") { delete c.usage; delete c.regimeReel; } if (v === "revolving") c.tauxVariable = true; rendreCredits(); } }
  else if (k === "libelle") c.libelle = v.slice(0, 60);
  else if (k === "finCredit") c.finCredit = lireMois(v);
  else if (k === "usage") c.usage = v === "locatif" ? "locatif" : "residence";
  else if (k === "tauxVariable" || k === "regimeReel") c[k] = el.checked;
  else if (["taux", "mensualite", "capitalRestant", "assuranceMensuelle"].includes(k)) {
    const n = saisieNumerique(el, verifierChamp(`credits[${etat.profil.credits.indexOf(c)}].${k}`, brutDe(el), { unite: uniteDe(el), vide: k === "taux" || k === "mensualite" ? null : 0 }));
    if (n === undefined) return; // refusée : rien n'est écrit, le message reste sous le champ
    c[k] = n;
  }
  majCreditsDerives();
  apresSaisieProfil();
}
// Arbitrage : les listes déroulantes ne sont reconstruites que si leurs options changent (le focus et la saisie restent en place)
const ENVELOPPES_ARBITRAGE = ["livretA", "ldds", "assuranceVie", "pea", "cto", "per"];
function majOptions(select, options) {
  const signature = JSON.stringify(options);
  if (select.dataset.signature === signature) return;
  const avant = select.value;
  select.replaceChildren(...options.map(([v, t]) => { const o = nd("option", { value: v }); o.textContent = t; return o; }));
  select.dataset.signature = signature;
  if (options.some(([v]) => v === avant)) select.value = avant;
}
const montantNum = (v) => nd("b", { class: "num" }, eur(v));
const ligneTexte = (...parts) => nd("p", { class: "small", style: "margin:0" }, ...parts);
export function rendreArbitrageCredit() {
  const zone = $("#res-arbitrage-credit"), liste = $("#liste-priorite-credits");
  if (!zone || !liste) return;
  try {
    const plan = etat.brouillon, profil = profilPourMoteur(), auj = new Date();
    const P = prioriserCredits(plan, profil, auj);
    // Liste priorisée : du crédit le plus coûteux au moins coûteux
    const nomCredit = (c) => c.libelle || TYPES_CREDIT[c.type];
    if (!P.credits.length && !P.exclus.length) {
      liste.replaceChildren(nd("p", { class: "note", style: "margin:0" }, "Aucun crédit renseigné : ajoute-les ci-dessus ou dans « Ton logement »."));
      zone.replaceChildren(); majOptions($("#arb-credit"), []);
      return;
    }
    const items = P.credits.map((c) => {
      const li = nd("li", { class: "small" });
      li.append(`${nomCredit(c)} : coût ${pct(c.coutNet)}${c.coutNet !== c.taux ? ` net d'impôt (taux ${pct(c.taux)})` : ""}, reste `, montantNum(c.capitalRestant), `, indemnité éventuelle `, montantNum(c.iraTotale), c.prioritaire ? ` : coûte plus que l'épargne sans risque (${pct(P.rendementNetPrudent)})` : ` : moins cher que l'épargne sans risque (${pct(P.rendementNetPrudent)})`);
      return li;
    });
    const ex = P.exclus.map((c) => nd("li", { class: "small muted" }, `${nomCredit(c)} : ${c.motif}`));
    liste.replaceChildren(nd("p", { class: "note", style: "margin:0 0 4px" }, "Du plus coûteux au moins coûteux :"), nd("ol", { class: "liste-priorite-credits" }, ...items, ...ex));

    const creditsListe = creditsDuProfil(profil, auj).filter((c) => c.type !== "ptz" && !c.incomplet && c.capitalRestant > 0);
    majOptions($("#arb-credit"), creditsListe.map((c) => [c.id, `${nomCredit(c)} (${pct(c.taux)})`]));
    majOptions($("#arb-enveloppe"), ENVELOPPES_ARBITRAGE.filter((id) => plan.enveloppes?.[id]).map((id) => [id, plan.enveloppes[id].libelle]));
    const credit = creditsListe.find((c) => c.id === $("#arb-credit").value) ?? creditsListe[0];
    if (!credit) { zone.replaceChildren(nd("p", { class: "note", style: "margin:0" }, "Complète le taux, la fin et le capital restant d'un crédit pour simuler un remboursement.")); return; }
    const saisi = valeurSaisie($("#arb-capital")) ?? credit.capitalRestant; // vide ou refusé : tout le capital restant
    const a = arbitrerRemboursement(plan, profil, credit, saisi, { mode: $("#arb-mode").value, enveloppe: $("#arb-enveloppe").value, ira: $("#arb-ira").value, aujourdhui: auj });
    const sorties = [];
    if (a.verdict !== "sans-objet") {
      const compare = a.rendementGaranti != null ? `${pct(a.rendementGaranti)} par an pour le remboursement (certain), contre ${pct(a.rendementNetEspere)} net espéré pour le placement${a.prime > 0 ? `, auquel j'ajoute ${pct(a.prime)} de prime de risque` : ""}.` : "Rendement du remboursement indéterminé.";
      sorties.push(
        ligneTexte("Indemnité de remboursement : ", montantNum(a.ira), ` (${a.regle}).`),
        ligneTexte("Intérêts économisés : ", montantNum(a.interetsEconomises), " ; assurance économisée : ", montantNum(a.assuranceEconomisee), "."),
        ligneTexte("Gain certain, indemnité déduite : ", nd("b", { class: "num" }, `${a.gainCertain >= 0 ? "+" : "−"}${eur(Math.abs(a.gainCertain))}`), "."),
        ligneTexte("À la fin du crédit, après impôt : ", montantNum(a.valeurRembourser), " en remboursant, contre ", montantNum(a.valeurPlacer), " en plaçant ", montantNum(a.sortie), " (écart ", nd("b", { class: "num" }, `${a.ecart >= 0 ? "+" : "−"}${eur(Math.abs(a.ecart))}`), ")."),
        ligneTexte(compare),
        nd("p", { class: "verdict-credit small", style: "margin:0" }, a.verdict === "rembourser"
          ? "Rembourser semble l'emporter : l'économie d'intérêts est certaine et dépasse ce que le placement peut raisonnablement rapporter."
          : "Placer semble l'emporter, mais ce rendement n'est pas garanti : le crédit, lui, coûte à coup sûr."),
      );
    }
    if (a.avertissements.length) sorties.push(nd("ul", { class: "small", style: "margin:0;padding-left:18px" }, ...a.avertissements.map((t) => nd("li", {}, t))));
    sorties.push(nd("p", { class: "note", style: "margin:0" }, "Simulation indicative, fondée sur des hypothèses de rendement du plan : le décompte exact vient de ta banque. ", ...(titreFiche("remboursement-anticipe") ? [nd("a", { class: "lien-fiche", href: "#fiche-remboursement-anticipe" }, `Fiche ${titreFiche("remboursement-anticipe")}`)] : [])));
    zone.replaceChildren(...sorties);
  } catch (e) { console.warn("Arbitrage crédit indisponible", e); }
}

// SCPI : taux global d'imposition du foyer (tranche réelle, part européenne) et comparaison nue-propriété / pleine propriété (alternatifs.js)
export function rendreScpi() {
  const note = $("#res-scpi");
  if (!note) return;
  try {
    const profil = profilPourMoteur(), d = profil.scpiDetail ?? {};
    const r = fiscaliteScpi(foyerScpiDe(profil), 1000, { partEtrangere: d.partEtrangere, impotEtranger: d.impotEtranger });
    note.textContent = `Taux global d'imposition de tes revenus SCPI : ${pct(r.tauxGlobal)} (${r.mode === "exact" ? "calculé sur ton revenu imposable" : `estimé à partir de ta tranche${r.tmiEstimee ? ` (${TMI_PAR_DEFAUT} % par défaut, tranche inconnue)` : ""}`}). Il alimente l'impôt à la sortie de tes SCPI dans les projections.`;
  } catch (e) { console.warn("Fiscalité SCPI indisponible", e); }
  rendreNuePropriete();
}
function rendreNuePropriete() {
  const zone = $("#res-nue-propriete");
  if (!zone) return;
  try {
    const plan = etat.brouillon, profil = profilPourMoteur(), d = profil.scpiDetail ?? {}, H = plan.hypotheses ?? {};
    // valeurSaisie : un champ vide ou refusé (hors bornes) prend la valeur par défaut
    const montant = valeurSaisie($("#np-montant")) ?? 0;
    const distribution = valeurSaisie($("#np-distribution")) ?? H.rendements?.scpi ?? 0;
    const frais = valeurSaisie($("#np-frais")) ?? H.fraisEntree?.scpi ?? 0;
    $("#np-distribution").placeholder = `${String(H.rendements?.scpi ?? 0).replace(".", ",")} (plan)`;
    $("#np-frais").placeholder = `${String(H.fraisEntree?.scpi ?? 0).replace(".", ",")} (plan)`;
    if (!(montant > 0)) { zone.replaceChildren(nd("p", { class: "note", style: "margin:0" }, "Saisis un montant pour lancer la comparaison.")); return; }
    const fisc = fiscaliteScpi(foyerScpiDe(profil), (montant * distribution) / 100, { partEtrangere: d.partEtrangere, impotEtranger: d.impotEtranger });
    const c = comparerNuePropriete({ montant, dureeAns: Number($("#np-duree").value), tauxDistribution: distribution, revalorisation: valeurSaisie($("#np-reval")) ?? 0,
      decote: valeurSaisie($("#np-decote")), fraisEntree: frais, delaiJouissanceMois: delaiJouissance(H, d.delaiJouissanceMois), tauxFiscal: fisc.tauxGlobal });
    if (!c) { zone.replaceChildren(); return; }
    const signe = (x) => `${x >= 0 ? "+" : "−"}${Math.abs(x).toLocaleString("fr-FR", { maximumFractionDigits: 1 })}`;
    zone.replaceChildren(
      ligneTexte(`Décote de la nue-propriété : ${pct(c.decote)} (${c.decoteEstimee ? "estimée" : "saisie"}). Valeur des parts en pleine propriété à l'échéance : `, montantNum(c.valeurFinaleNP), "."),
      ligneTexte(`Rendement annuel (TRI) : ${pct(c.triNP)} en nue-propriété, contre ${pct(c.triPP)} en pleine propriété, revenus nets d'impôt au taux de ${pct(fisc.tauxGlobal)} (écart ${signe(c.ecart)} point${Math.abs(c.ecart) >= 2 ? "s" : ""}).`),
      ligneTexte("Revenus nets reçus en pleine propriété sur la période : ", montantNum(c.revenusNetsPP), "."),
      nd("ul", { class: "small", style: "margin:0;padding-left:18px" }, ...c.avertissements.map((t) => nd("li", {}, t))),
    );
  } catch (e) { console.warn("Nue-propriété indisponible", e); }
}

// Bloc « Exposition au change » du rééquilibrage : part de chaque devise dans le patrimoine financier (devises.js, approximation documentée)
export function blocExpositionChange() {
  const profil = profilPourMoteur(), T = tauxEffectifs(etat.profil, etat.tauxDuJour);
  const x = expositionChange(etat.brouillon, profil, T.taux);
  if (!(x.totalEUR > 0)) return "";
  const lignes = Object.entries(x.parDevise).filter(([, v]) => v > 0.5).sort((a, b) => b[1] - a[1])
    .map(([d, v]) => `<tr><td>${echapper(nomDevise(d))}</td><td class="m">${x.pourcentages[d].toFixed(1).replace(".", ",")} %</td><td class="m">${eur(v)}</td></tr>`).join("");
  const euro = x.pourcentages.EUR ?? 0;
  return `<section class="panneau" id="bloc-exposition-change" data-min="avance">${ouvrirPli("bloc-exposition-change", "Exposition au change", `${pct(Math.round(100 - euro))} hors euro`)}
    <p class="note" style="margin:4px 0 8px">Part de ton patrimoine financier selon la devise : les ETF des enveloppes boursières sont répartis selon leur indice (réglable dans la poche bourse), les comptes à l'étranger restent dans leur devise, tout le reste est compté en euros. Approximation.</p>
    <div class="table-wrap"><table><thead><tr><th>Devise</th><th class="m">Part</th><th class="m">Montant</th></tr></thead><tbody>${lignes}</tbody></table></div></details></section>`;
}
// Petit « ? » à côté d'un libellé : mène à la fiche, sa définition s'affiche au survol
function aideFiche(fiche, nom) {
  const f = CONTENU_FICHES.find((x) => x.id === fiche);
  if (!f) return "";
  const def = LEXIQUE.find((e) => e.fiche === fiche && (e.mot === nom || nom?.startsWith(e.mot)))?.def ?? f.accroche;
  return `<a class="aide-lien" href="#fiche-${fiche}" data-bulle="${echapper(`${f.titre} : ${def}`)}" aria-label="Fiche ${echapper(f.titre)}">?</a>`;
}
function aideTerme(terme) {
  const e = LEXIQUE.find((x) => x.mot === terme || x.motifs.includes(terme));
  if (!e) return "";
  return `<a class="aide-lien" href="#fiche-${e.fiche ?? "lexique"}" data-bulle="${echapper(`${e.mot} : ${e.def}`)}" aria-label="Définition : ${echapper(e.mot)}">?</a>`;
}
// Assurance-vie : un seul total, et la part en fonds euros (le reste en unités de compte)
function champsAV(plan) {
  return `<div class="champ"><label for="av-total">Assurance-vie (total du contrat)${aideFiche("assurance-vie", "Assurance-vie")}</label><div class="saisie"><input id="av-total" type="number" min="0" max="${BORNES_PROFIL.capitalMax}" step="500"><span>€</span></div></div>
    <div class="champ"><label for="av-euros">dont en fonds euros${aideTerme("fonds en euros")}</label><div class="saisie"><input id="av-euros" type="number" min="0" max="100" step="5"><span>%</span></div></div>
    <p class="note" id="av-detail" style="margin:-4px 0 0"></p>`;
}
function remplirAV() {
  const pl = etat.profil.placements ?? {};
  const e = Number(pl.assuranceVie) || 0, uc = Number(pl.assuranceVieUC) || 0, t = e + uc;
  const part = t > 0 ? Math.round((100 * e) / t) : etat.profil.avPartEuros ?? 100;
  if ($("#av-total")) { $("#av-total").value = t || ""; $("#av-euros").value = part; }
  detailAV();
}
function detailAV() {
  const pl = etat.profil.placements ?? {};
  const e = Number(pl.assuranceVie) || 0, uc = Number(pl.assuranceVieUC) || 0;
  const el = $("#av-detail"); if (!el) return;
  el.textContent = e + uc > 0 ? `Soit ${eur(e)} en fonds euros (sans risque) et ${eur(uc)} en unités de compte (bourse). Le pourcentage figure sur ton relevé annuel ou dans ton espace client.` : "Le pourcentage en fonds euros figure sur ton relevé annuel ou dans ton espace client ; le reste est en unités de compte.";
}
function saisieAV() {
  const t = saisieNumerique($("#av-total"), verifierNombre(brutDe($("#av-total")), { min: 0, max: BORNES_PROFIL.capitalMax }, { unite: "€" }));
  const part = saisieNumerique($("#av-euros"), verifierChamp("avPartEuros", brutDe($("#av-euros")), { unite: "%", vide: 100 }));
  if (t === undefined || part === undefined) return false; // refusée : rien n'est écrit
  etat.profil.placements ??= {};
  etat.profil.avPartEuros = part;
  etat.profil.placements.assuranceVie = Math.round((t * part) / 100);
  etat.profil.placements.assuranceVieUC = t - etat.profil.placements.assuranceVie;
  detailAV();
}

// Estimation du prix d'un logement (lieu, type, surface)
const BASES_EST = ["projetRP", "logement", "projetLocatif"];
function htmlEstimateur(base) {
  const titre = { projetRP: "Estimer le prix et le loyer d'après le lieu et la surface (facultatif)", logement: "Estimer sa valeur d'après le lieu et la surface (facultatif)", projetLocatif: "Estimer le prix et le loyer d'après le lieu (facultatif)" }[base];
  return `<p class="titre-est">${titre}</p>
    <div class="champ"><label for="${base}-dep">Département</label><select id="${base}-dep" data-p="${base}.departement"><option value="">À choisir</option>${DEPARTEMENTS.map(([c, n]) => `<option value="${c}">${c} · ${echapper(n)}</option>`).join("")}</select></div>
    <div class="champ champ-texte combo"><label for="${base}-commune">Commune ou arrondissement</label><input id="${base}-commune" type="text" class="texte commune-recherche" data-base="${base}" data-p="${base}.commune" placeholder="Tape les premières lettres ou le code postal" autocomplete="off" role="combobox" aria-autocomplete="list" aria-expanded="false" aria-controls="sug-${base}"><ul class="suggestions" id="sug-${base}" role="listbox" hidden></ul></div>
    <div class="champ"><label for="${base}-type">Type de logement</label><select id="${base}-type" data-p="${base}.typeLogement"><option value="appartement">Appartement</option><option value="maison">Maison</option></select></div>
    <div class="champ"><label for="${base}-surface">Surface${base === "projetLocatif" ? " (facultatif : déduite du prix sinon)" : ""}</label><div class="saisie"><input id="${base}-surface" type="number" min="9" max="1000" step="1" data-p="${base}.surface"><span>m²</span></div></div>
    <p class="resultat-est" id="est-${base}"></p>`;
}
// Recherche de commune : la liste se réduit à chaque lettre tapée (nom, mot du nom ou code postal)
const combo = { base: null, items: [], actif: -1 };
function fermerSuggestions() {
  document.querySelectorAll(".suggestions").forEach((u) => { u.hidden = true; u.innerHTML = ""; });
  document.querySelectorAll(".commune-recherche").forEach((i) => i.setAttribute("aria-expanded", "false"));
  combo.base = null; combo.items = []; combo.actif = -1;
}
function afficherSuggestions(input) {
  const base = input.dataset.base, ul = $(`#sug-${base}`);
  const lieu = etat.profil[base] ?? {};
  if (!prixCharges()) { chargerPrix().then(() => { if (document.activeElement === input) afficherSuggestions(input); }).catch(() => {}); ul.hidden = false; ul.innerHTML = '<li class="muted small">Chargement des communes…</li>'; return; }
  const items = chercherCommunes(input.value, lieu.departement || null);
  combo.base = base; combo.items = items; combo.actif = items.length ? 0 : -1;
  ul.innerHTML = items.length ? items.map((it, k) => `<li role="option" id="sug-${base}-${k}" data-code="${it.code}" aria-selected="${k === 0}">${echapper(it.libelle)}${lieu.departement ? "" : ` <span class="muted small">· ${it.dep}</span>`}</li>`).join("")
    : input.value.trim() ? `<li class="muted small">Aucune commune${lieu.departement ? " dans ce département" : ""} ne commence par « ${echapper(input.value.trim())} »</li>` : "";
  ul.hidden = !ul.innerHTML;
  input.setAttribute("aria-expanded", String(!ul.hidden));
}
function choisirCommune(base, code) {
  const dep = departementDe({ codeInsee: code }); if (!dep) return;
  const lieu = (etat.profil[base] ??= {});
  lieu.codeInsee = code; lieu.commune = libelleCommune(code); lieu.departement = dep;
  $(`#${base}-commune`).value = lieu.commune; $(`#${base}-dep`).value = dep;
  fermerSuggestions();
  apresSaisieProfil(); majEstimations();
}
// Rendement brut de la zone : loyer annuel (hors charges) / prix au m²
function zoneLocative(rend) {
  if (rend == null) return "";
  const t = rend < 3.5 ? "faible : zone chère, on mise surtout sur la valeur du bien" : rend < 5.5 ? "moyen : équilibre entre loyer et valeur" : rend < 8 ? "élevé : bons loyers pour le prix, vérifie la demande locative (emploi, transports)" : "très élevé : souvent une zone peu demandée, vacance et revente plus difficiles";
  return `Rendement brut de la zone : <b>${pct(rend)}</b> par an (${t}).`;
}
const depListe = {};
// Loyer de marché du projet d'achat (valeur dérivée, hors charges) : sert à comparer acheter et louer
function fixerLoyerEstime(valeur) {
  const P = etat.profil.projetRP; if (!P) return;
  const v = valeur > 0 ? valeur : null;
  if ((P.loyerEstime ?? null) === v) return;
  P.loyerEstime = v;
  apresSaisieProfil();
}
function majEstimations() {
  for (const base of BASES_EST) {
    const lieu = etat.profil[base] ?? {};
    const out = $(`#est-${base}`); if (!out) continue;
    if (!lieu.departement) { out.innerHTML = '<span class="muted small">Choisis la commune, puis le type et la surface.</span>'; if (base === "projetRP") fixerLoyerEstime(null); continue; }
    const d = prixCharges();
    if (!d) {
      out.innerHTML = '<span class="muted small">Chargement des prix…</span>';
      chargerPrix().then(majEstimations).catch((e) => { out.innerHTML = `<span class="small">Prix indisponibles ici (${echapper(e.message)}) : indique le montant toi-même.</span>`; });
      continue;
    }
    if (!departementCharge(departementDe(lieu))) {
      out.innerHTML = '<span class="muted small">Chargement des prix…</span>';
      chargerDepartement(departementDe(lieu)).then(majEstimations).catch((e) => { out.innerHTML = `<span class="small">Prix indisponibles ici (${echapper(e.message)}) : indique le montant toi-même.</span>`; });
      continue;
    }
    if (depListe[base] !== lieu.departement + "|" + lieu.commune) {
      depListe[base] = lieu.departement + "|" + lieu.commune;
      const inp = $(`#${base}-commune`);
      if (inp && document.activeElement !== inp) inp.value = lieu.commune ?? "";
    }
    const est = estimer(lieu);
    const surfaceDeduite = (base === "projetLocatif" || base === "projetRP") && !(Number(lieu.surface) > 0) && est?.m2 && Number(etat.profil[base]?.prix) > 0 ? Math.round(Number(etat.profil[base].prix) / est.m2) : null;
    const loy = base === "projetLocatif" || base === "projetRP" ? estimerLoyer(lieu, surfaceDeduite) : null;
    const morceaux = [];
    if (est?.horsDvf) morceaux.push(`<span class="small">Pas de prix DVF pour ce département : l'Alsace-Moselle et Mayotte relèvent du livre foncier. Saisis le prix du bien toi-même.</span>`);
    else if (!est || est.introuvable) morceaux.push(`<span class="small">Pas de données de ventes ici : indique le prix toi-même.</span>`);
    else {
      const ou = est.echelle === "commune" ? `à ${echapper(est.commune)}` : est.ecarte ? "dans le département" : codeCommune(lieu) ? "dans le département (pas assez de ventes dans cette commune)" : "dans tout le département";
      const source = `prix médian des ventes ${est.type === "maison" ? "de maisons" : "d'appartements"} ${ou}${prixCharges()?.periode ? `, de ${prixCharges().periode}` : ""}`;
      morceaux.push(est.prix
        ? `<span>Prix estimé : <b>${eur(est.prix)}</b></span><span class="small muted">${eur(est.m2)} le m² × ${est.surface} m² (${source})${base === "logement" ? "." : ". Dans le neuf, compter souvent plus cher."}</span>
           <button type="button" class="lien" data-utiliser="${base}" data-montant="${est.prix}">${base === "logement" ? "Utiliser cette valeur" : "Utiliser ce prix"}</button>`
        : `<span class="small">${eur(est.m2)} le m² (${source}).${base === "projetLocatif" ? "" : " Indique la surface pour estimer le prix."}</span>`);
      if (est.ecarte) morceaux.push(`<span class="small">Le prix relevé dans cette commune est trop inhabituel pour être fiable (quelques ventes atypiques) : c'est celui du département qui sert.</span>`);
    }
    if (loy) {
      const ouL = loy.echelle === "commune" ? `à ${echapper(loy.commune)}` : loy.echelle === "groupe" ? `autour de ${echapper(loy.commune)} (communes voisines regroupées, peu d'annonces)` : "dans le département";
      const fourchette = loy.fourchette ? `, la plupart des annonces entre ${String(loy.fourchette[0]).replace(".", ",")} et ${String(loy.fourchette[1]).replace(".", ",")} €` : "";
      const m2Txt = `${String(Math.round(loy.m2 * 10) / 10).replace(".", ",")} € le m² par mois charges comprises ${ouL}${fourchette}`;
      morceaux.push(loy.horsCharges
        ? `<span class="ligne-est">Loyer estimé : <b>${eur(loy.horsCharges)}</b> par mois hors charges</span><span class="small muted">${m2Txt} × ${loy.surface} m²${surfaceDeduite ? " (surface déduite du prix du bien)" : ""}, moins environ 10 % de charges. Source : carte des loyers 2025 du ministère du Logement (annonces du 3e trimestre 2025). Un meublé se loue en général 10 à 20 % plus cher.</span>
           ${base === "projetLocatif" ? `<button type="button" class="lien" data-utiliser-loyer="${loy.horsCharges}">Utiliser ce loyer</button>` : ""}`
        : `<span class="small">${m2Txt}. Indique la surface ou le prix du bien pour estimer le loyer.</span>`);
      if (est?.m2 && est.echelle === "commune") morceaux.push(`<span class="small">${zoneLocative((100 * loy.m2 * 0.9 * 12) / est.m2)} Prix ${eur(est.m2)} le m², loyer ${String(Math.round(loy.m2 * 0.9 * 10) / 10).replace(".", ",")} € le m² hors charges.</span>`);
      else if (est?.m2) morceaux.push(`<span class="small muted">Rendement de la zone non calculé : pas de prix au m² fiable dans cette commune (le prix du département fausserait le calcul).</span>`);
    }
    out.innerHTML = morceaux.join("");
    if (base === "projetRP") fixerLoyerEstime(loy?.horsCharges ?? null);
  }
}
// Placements regroupés (niveau Débutant) : 4 montants, répartis automatiquement dans les comptes (repartirGroupe, moteur.js)
function remplirPlacementsDebutant(champEnSaisie = null) {
  const p = etat.profil, pl = p.placements ?? {};
  for (const g of Object.keys(GROUPES_PLACEMENTS)) {
    const champ = $(`#pd-${g}`); if (!champ) continue;
    const total = totalGroupe(pl, g);
    const lecture = g === "autres" || groupePersonnalise(etat.brouillon, pl, g, p); // « Autres » : détail à saisir en Intermédiaire
    if (champ !== champEnSaisie) champ.value = total || ""; // le champ en cours de saisie n'est pas réécrit (curseur, zéros)
    champ.readOnly = lecture; // readonly (et non disabled) : la valeur reste lisible
    const mention = lecture && total > 0;
    $(`#lecture-pd-${g}`).hidden = !mention;
    $(`#aide-pd-${g}`).hidden = mention;
  }
  $("#ligne-pd-autres").hidden = totalGroupe(pl, "autres") === 0;
}
function saisieGroupeDebutant(el) {
  if (el.readOnly) return;
  const p = etat.profil, g = el.dataset.groupe;
  const avant = p.placements ?? {};
  const total = saisieNumerique(el, verifierNombre(brutDe(el), { min: 0, max: BORNES_PROFIL.capitalMax }, { unite: uniteDe(el) }));
  if (total === undefined) return;
  p.placements = repartirGroupe(etat.brouillon, g, total, avant, p);
  const contrats = contratsApresRepartition(p, p.placements, new Date(), avant);
  if (contrats.pea) p.pea = contrats.pea;
  if (contrats.assuranceVie) p.assuranceVie = contrats.assuranceVie;
  if (g === "assuranceVie") p.avPartEuros = 100; // tout en fonds euros
  remplirPlacementsDebutant(el);
  majAideRetraite0(); majAideFrais();
  apresSaisieProfil();
}
export function remplirProfil() {
  (etat.profil.foyer ??= {}).situation = situationDe(etat.profil);
  if (etat.profil.foyer.actif && etat.profil.foyer.statut === "concubin" && !etat.profil.foyer.vue) etat.profil.foyer.vue = "foyer"; // anciens profils : épargne saisie pour le couple
  document.querySelectorAll("#profil [data-p]").forEach((el) => {
    const v = lire(etat.profil, el.dataset.p);
    if (el.type === "checkbox") el.checked = !!v; else el.value = v ?? "";
    oublierErreurSaisie(el); // la valeur affichée redevient celle du profil
  });
  remplirAV();
  remplirPlacementsDebutant();
  rendreComptesEtrangers();
  rendreCredits();
  chargerTauxDuJour();
  rendreChoixProfil();
  majVisibiliteProfil();
  marquerBudget();
  majEstimations();
  majAideRetraite0();
  majAideFrais();
  rendreEvenements();
  afficherEtatsProfil();
}

// Salaire = épargne + dépenses : un montant jamais saisi se calcule, un montant saisi ne bouge plus (equilibrerBudget).
// Suivi des saisies par objet profil : un autre profil chargé (nouvel objet) repart de ses propres montants.
const BUDGET = ["salaireNetMensuel", "epargneMensuelle", "depensesMensuelles"];
const suiviBudget = { toi: { de: null }, conjoint: { de: null } };
function lireBudget(qui) {
  const p = etat.profil;
  if (qui === "conjoint") return { ...p.conjoint, conjoint: 0 };
  return { salaireNetMensuel: p.salaireNetMensuel, epargneMensuelle: p.epargneMensuelle, depensesMensuelles: p.depensesMensuelles, conjoint: situationDe(p) === "marie" ? p.conjoint?.salaireNetMensuel : 0 };
}
function budgetSuivi(qui) {
  const s = suiviBudget[qui];
  if (s.de !== etat.profil) {
    const saisis = saisisInitiaux(lireBudget(qui));
    Object.assign(s, { de: etat.profil, saisis, auto: saisis.length ? null : "depensesMensuelles" });
  }
  return s;
}
function calculerBudget(qui, champ) {
  const s = budgetSuivi(qui);
  if (champ && !s.saisis.includes(champ)) s.saisis.push(champ);
  const r = equilibrerBudget(lireBudget(qui), s.saisis, s.auto);
  s.auto = r.auto;
  if (r.auto) {
    const chemin = qui === "conjoint" ? `conjoint.${r.auto}` : r.auto;
    ecrire(etat.profil, chemin, r.valeur);
    const el = document.querySelector(`#profil [data-p="${chemin}"]`); if (el) el.value = r.valeur;
  }
  marquerBudget();
}
// Champ « calculé » et écart non réparti (trois montants saisis) : signalé avec deux corrections possibles, jamais appliqué tout seul
function marquerBudget() {
  const concubin = situationDe(etat.profil) === "concubin";
  for (const [qui, attribut, id] of [["toi", "budget", "#note-budget"], ["conjoint", "budgetC", "#note-budget-conjoint"]]) {
    const s = budgetSuivi(qui);
    document.querySelectorAll(qui === "toi" ? "[data-budget]" : "[data-budget-c]").forEach((el) => el.classList.toggle("auto", el.dataset[attribut] === s.auto));
    const ecart = s.auto || (qui === "conjoint" && !concubin) ? 0 : equilibrerBudget(lireBudget(qui), BUDGET).ecart;
    const note = $(id), m = eur(Math.abs(ecart));
    note.hidden = !ecart;
    note.innerHTML = !ecart ? "" : `<p style="margin:0 0 6px">${ecart > 0 ? `<b>${m} par mois ne sont pas répartis</b> : les revenus dépassent l'épargne et les dépenses réunies.` : `<b>Il manque ${m} par mois</b> : l'épargne et les dépenses réunies dépassent les revenus.`}</p>
      <div class="ligne-actions">${[["depensesMensuelles", "aux dépenses", "les dépenses"], ["epargneMensuelle", "à l'épargne", "l'épargne"]].map(([k, plus, moins]) => `<button type="button" data-ecart="${k}">${ecart > 0 ? `Ajouter ${plus}` : `Baisser ${moins}`}</button>`).join("")}</div>`;
  }
}
// Correction choisie : même chemin qu'une saisie au clavier (validation, recalcul, enregistrement)
function repartirEcart(bouton) {
  const qui = bouton.closest("#note-budget-conjoint") ? "conjoint" : "toi", b = lireBudget(qui), k = bouton.dataset.ecart;
  const el = document.querySelector(`#profil [data-p="${qui === "conjoint" ? "conjoint." : ""}${k}"]`);
  el.value = Math.max(0, (Number(b[k]) || 0) + equilibrerBudget(b, BUDGET).ecart);
  el.dispatchEvent(new Event("input", { bubbles: true }));
  el.focus();
}
const completerBudget = (champ) => calculerBudget("toi", champ);
// Budget du conjoint en concubinage : même règle
const BUDGET_C = BUDGET.map((k) => `conjoint.${k}`);
const completerBudgetC = (champ) => { if (situationDe(etat.profil) === "concubin") { etat.profil.conjoint ??= {}; calculerBudget("conjoint", champ.split(".")[1]); } };
// Situation familiale : un seul choix, demandé dès le début
export function situationDe(p) { return p.foyer?.actif ? (p.foyer.statut === "concubin" ? "concubin" : "marie") : "seul"; }
function majSituation() {
  const p = etat.profil, s = situationDe(p);
  const marie = s === "marie", concubin = s === "concubin";
  const nom = p.conjoint?.prenom?.trim() || "ton conjoint";
  $("#bloc-budget-conjoint").hidden = s === "seul";
  document.querySelectorAll(".ligne-concubin").forEach((e) => { e.hidden = !concubin; });
  document.querySelectorAll(".ligne-marie").forEach((e) => { e.hidden = !marie; });
  $("#titre-budget-conjoint").textContent = concubin ? `Budget de ${nom}` : `Salaire de ${nom}`;
  $("#c-salaire").closest(".champ").querySelector("label").textContent = "Son salaire net après impôt";
  const lab = (id, t) => { const l = $(id)?.closest(".champ")?.querySelector("label"); if (l) l.firstChild.textContent = t; };
  lab("#p-salaire", p.statutPro === "retraite" ? "Ta pension nette après impôt" : s === "seul" ? "Salaire net après impôt (versé sur ton compte)" : "Ton salaire net après impôt");
  lab("#p-epargne", marie ? "Épargne du couple (les deux salaires)" : concubin ? "Ton épargne" : "Épargne");
  lab("#p-depenses", marie ? "Dépenses du couple (loyer et crédits compris)" : concubin ? "Tes dépenses (ta part du loyer et des crédits comprise)" : "Dépenses (loyer et crédits compris)");
  const vueFoyer = concubin && p.foyer?.vue !== "moi";
  $("#aide-situation").textContent = {
    seul: "",
    marie: "Mariés ou pacsés : une seule déclaration d'impôt et, souvent, un budget commun. Le salaire de ton conjoint s'ajoute au tien dans « Ton budget », et l'épargne, les dépenses et les placements saisis sont ceux du couple.",
    concubin: "En concubinage, chacun garde son budget et ses impôts. Indique ton budget puis celui de ton conjoint, et choisis si le calcul porte sur toi seul ou sur le couple.",
  }[s];
  $("#aide-budget-conjoint").textContent = marie ? "Il s'ajoute au tien : salaire du couple = épargne du couple + dépenses du couple."
    : vueFoyer ? `Calcul pour le couple : l'épargne des deux (${eur((Number(p.epargneMensuelle) || 0) + (Number(p.conjoint?.epargneMensuelle) || 0))} par mois) et les placements des deux. Dans « Tes placements », indique donc vos comptes à tous les deux.`
    : "Calcul pour toi seul : seuls ton salaire, ton épargne et tes placements comptent. Le budget de ton conjoint sert seulement si tu passes au calcul pour le couple.";
  $("#note-conjoint").textContent = marie ? "Le salaire de ton conjoint se saisit dans « Ton budget ». Son PEA compte en plus du tien (deux plafonds) ; sa valeur actuelle s'ajoute à la tienne dans « Placements actuels », ligne PEA." : vueFoyer ? "Son budget se saisit dans « Ton budget ». Son PEA compte en plus du tien (deux plafonds) ; sa valeur actuelle s'ajoute à la tienne dans « Placements actuels », ligne PEA." : "Son budget se saisit dans « Ton budget ».";
  $("#titre-p-foyer").textContent = s === "seul" ? "Foyer" : "Foyer et conjoint";
}

// Indépendant : champs selon la forme, résultats de la simulation (cotisations, IS, dividendes, IR, net en poche, PER)
function rendreIndependant() {
  const p = etat.profil, bloc = $("#bloc-independant"), sortie = $("#resultat-independant");
  if (!bloc || !sortie) return;
  const actif = p.statutPro === "independant";
  bloc.hidden = !actif;
  if (!actif) { sortie.innerHTML = ""; return; }
  const forme = p.independant?.forme ?? "", micro = forme.startsWith("micro"), societe = forme === "sasu" || forme === "eurl";
  bloc.querySelectorAll('[data-ind="micro"]').forEach((el) => { el.hidden = !micro; });
  bloc.querySelectorAll('[data-ind="societe"]').forEach((el) => { el.hidden = !societe; });
  bloc.querySelectorAll('[data-ind="eurl"]').forEach((el) => { el.hidden = forme !== "eurl"; });
  let r = null;
  try { r = simulerIndependant(etat.brouillon, p); } catch (e) { console.error(e); }
  if (!r) { sortie.innerHTML = `<p class="note" style="margin:0">Choisis ta forme d'exercice pour estimer ton revenu net, tes cotisations et ton impôt.</p>`; return; }
  const net = micro ? r.netAnnuel : r.netEnPoche;
  const chiffre = (valeur, libelle) => `<div><b class="num">${valeur}</b><span>${libelle}</span></div>`;
  const lignes = micro
    ? [chiffre(eur(r.cotisations), "cotisations sociales"), chiffre(eur(r.impot), p.independant.vl ? "impôt (versement libératoire)" : "impôt sur le revenu attribué"), chiffre(`${r.tmi} %`, "tranche d'imposition")]
    : [chiffre(eur(r.cotisations), "cotisations sociales"), chiffre(eur(r.is), "impôt sur les sociétés"),
       chiffre(eur(r.dividendesBruts), "dividendes bruts"), chiffre(eur(r.dividendesNets), "dividendes nets"),
       chiffre(eur(r.impot), "impôt sur le revenu attribué"), chiffre(`${r.tmi} %`, "tranche d'imposition")];
  const per = r.plafondPER;
  const opt = r.optimisation?.optimum;
  const alertes = r.alertes.length ? `<ul class="note attention">${r.alertes.map((a) => `<li>${echapper(a)}</li>`).join("")}</ul>` : "";
  sortie.innerHTML = `
    <div class="chiffres">
      ${chiffre(eur(net), "net en poche par an")}${chiffre(eur(net / 12), "net en poche par mois")}
      ${societe ? chiffre(pct(r.tauxPrelevementGlobal), "prélèvement global sur le résultat") : ""}
    </div>
    <div class="chiffres">${lignes.join("")}</div>
    <p class="note" style="margin:0">Plafond de versement PER déductible : <b class="num">${eur(per.plafond)}</b> par an (article ${per.regle} du CGI).</p>
    ${opt ? `<p class="note" style="margin:0">Rémunération qui maximise le net en poche (par pas de 1 000 €) : <b class="num">${eur(opt.remunerationNette)}</b> par an, soit <b class="num">${eur(opt.netEnPoche)}</b> en poche. Moins de rémunération, c'est moins de cotisations mais aussi moins de droits à la retraite.</p>` : ""}
    ${alertes}
    <div><button type="button" id="btn-net-independant">Utiliser ce net dans mon budget</button></div>
    <p class="note" style="margin:0">Estimation simplifiée : taux effectifs, sans chômage ni prévoyance, sans déficit reportable. ${lienFiche("independants", "Fiche : micro-entreprise, SASU ou EURL")}</p>`;
}
// Régime micro devenu impossible : quels loyers dépassent quel plafond (micro-foncier, art. 32 ; micro-BIC, art. 50-0)
function texteBasculeMicro(regimeChoisi, seuil) {
  const meuble = regimeChoisi === "lmnp-micro";
  return `les loyers de location ${meuble ? "meublée" : "vide"} de ton foyer dépassent ${eur(seuil)} par an${meuble ? " depuis deux années de suite" : ""}, le ${meuble ? "micro-BIC" : "micro-foncier"} n'est plus possible`;
}

// Déficit foncier d'une année (art. 156 I 3° CGI) : part imputée sur les autres revenus et part reportée
function texteDeficitFoncier(f, debut = "") {
  if (!(f?.deficitGlobal > 0) && !(f?.deficitReportable > 0)) return "";
  const { plafondGlobal, dureeReport } = LOCATIF.deficitFoncier;
  const global = f.deficitGlobal > 0 ? `${eur(f.deficitGlobal)} de déficit foncier réduisent l'impôt sur tes autres revenus de ${eur(f.economieDeficit)} (au plus ${eur(plafondGlobal)} de charges par an, hors intérêts)` : "";
  const report = f.deficitReportable > 0 ? `${eur(f.deficitReportable)} de déficit${f.deficitGlobal > 0 ? "" : " foncier"} (intérêts d'emprunt ou excédent) se reportent sur tes loyers des ${dureeReport} années suivantes` : "";
  const phrase = [global, report].filter(Boolean).join(" ; ");
  return ` ${debut}${debut ? phrase : phrase.charAt(0).toUpperCase() + phrase.slice(1)}.${f.deficitGlobal > 0 ? " Condition : garder le bien loué jusqu'au 31 décembre de la 3e année qui suit, sinon l'économie est reprise." : ""}`;
}

// Location meublée au réel : déficit reporté sur les seuls loyers meublés (art. 156 I 1° ter) et amortissement non déduit différé (art. 39 C II)
function texteDeficitMeuble(f, debut = "") {
  if (f?.regime !== "lmnp-reel") return "";
  const differe = (f.amortissementsDifferes ?? 0) + (f.amortissement ?? 0) - (f.amortissementDeduit ?? 0);
  const morceaux = [
    f.deficitMeubleReportable > 0 ? `${eur(f.deficitMeubleReportable)} de déficit se reportent sur tes loyers meublés des ${LOCATIF.deficitMeuble.dureeReport} années suivantes (pas sur tes autres revenus)` : "",
    differe > 0.5 ? `${eur(differe)} d'amortissement non déduit cette année restent à déduire plus tard, sans limite de durée` : "",
  ].filter(Boolean);
  if (!morceaux.length) return "";
  const phrase = morceaux.join(" ; ");
  return ` ${debut}${debut ? phrase : phrase.charAt(0).toUpperCase() + phrase.slice(1)}.`;
}

function majVisibiliteProfil() {
  const p = etat.profil;
  majSituation();
  rendreIndependant();
  // Livret Jeune : seulement jusqu'à 25 ans (le tien, ou celui de ton conjoint si le calcul porte sur le couple)
  { const jeune = (Number(p.age) || 0) <= 25 || (p.foyer?.actif && !(p.foyer.statut === "concubin" && p.foyer.vue === "moi") && (Number(p.conjoint?.age) || 99) <= 25);
    const ch = $("#pl-livretJeune")?.closest(".champ"); if (ch) ch.hidden = !jeune && !(Number(p.placements?.livretJeune) > 0); }
  const chezSoi = !!p.proprietaire && (p.logement?.usage ?? "rp") === "rp";
  $("#ligne-loyer").hidden = chezSoi;
  $("#bloc-logement").hidden = !p.proprietaire;
  document.querySelector('.estimateur[data-base="projetRP"]').hidden = !p.projetRP?.actif;
  const L = p.logement ?? {};
  // Type de location meublée : seulement pour un meublé (micro-BIC ou réel LMNP)
  $("#lg-type-meuble").closest(".champ").hidden = !String(L.regime ?? "").startsWith("lmnp");
  $("#pl-type-meuble").closest(".champ").hidden = !String(p.projetLocatif?.regime ?? "").startsWith("lmnp");
  const valeurPart = (Number(L.valeur) || 0) * (L.part > 0 ? Math.min(100, L.part) : 100) / 100;
  $("#note-logement").textContent = p.proprietaire && valeurPart > 0
    ? `Ta part : ${eur(valeurPart)}${L.creditRestant > 0 ? `, soit ${eur(valeurPart - L.creditRestant)} une fois le crédit restant déduit` : ""}. Elle compte dans ton patrimoine (Trajectoire), pas dans les placements à répartir.${chezSoi ? "" : " Ce n'est pas ta résidence principale : indique le loyer que tu paies là où tu vis."}`
    : "";
  // Bien loué : loyers, charges, impôt et cash-flow ; revente possible pour un nouvel achat
  const loue = !!p.proprietaire && (L.usage ?? "rp") === "loue";
  $("#bloc-locatif").hidden = !loue;
  $("#ligne-vendre").hidden = !(chezSoi && p.projetRP?.actif);
  if (loue) {
    let fl = null; try { fl = fluxLocatif(etat.brouillon, normaliserProfil(p)); } catch (e) { console.error(e); }
    $("#note-locatif").innerHTML = fl && fl.loyers > 0
      ? `Par an (ta part) : ${eur(fl.loyers)} de loyers − ${eur(fl.charges)} de charges ${fl.impot < 0 ? `+ ${eur(-fl.impot)} d'économie d'impôt (déficit foncier imputé sur tes autres revenus)` : `− ${eur(fl.impot)} d'impôt et de prélèvements sociaux`}${fl.regime === "lmnp-reel" ? " (l'amortissement efface en général l'impôt pendant des années ; il est réintégré dans la plus-value à la revente depuis 2025)" : ""}${fl.mensualiteAn > 0 ? ` − ${eur(fl.mensualiteAn)} de crédit` : ""} = <b>${fl.cashflow >= 0 ? "+" : "−"}${eur(Math.abs(fl.cashflow))}</b>, soit ${fl.cashflow >= 0 ? "+" : "−"}${eur(Math.abs(fl.cashflow / 12))} par mois. Ce flux s'ajoute à ton épargne dans Trajectoire et Retraite (et continue à la retraite) : ne compte donc ni ces loyers ni ce crédit dans ton budget.${fl.mensualiteAn > 0 && L.finCredit ? ` À la fin du crédit (${L.finCredit}), il augmente de ${eur(fl.mensualiteAn / 12)} par mois.` : ""}${texteDeficitFoncier(fl)}${texteDeficitMeuble(fl)}${fl.microDepasse ? ` Attention : ${texteBasculeMicro(fl.regimeChoisi, fl.seuilMicro)}, l'impôt est calculé au régime réel${fl.regime === "lmnp-reel" ? " (amortissement compris)" : ""}.` : ""}${fl.imposable > 0 ? texteTauxLoyers(fl.T, fl.regime, " ") : ""}`
      : "Indique le loyer encaissé et les charges pour calculer ce que ce bien te rapporte vraiment, impôt compris.";
  }
  if (p.proprietaire && Number(L.creditRestant) > 0) {
    const tauxPlan = etat.brouillon.achatRP?.tauxCredit, D = dureeCredit(L, tauxPlan), deduite = D.source === "mensualite", fin = deduite ? new Date().getFullYear() + D.annees : L.finCredit;
    if (deduite) $("#note-logement").textContent += ` Fin du crédit estimée en ${fin}, d'après ta mensualité et ${L.tauxCredit == null ? `un taux supposé de ${pct(tauxPlan)}` : "ton taux"} : indique l'année exacte si tu la connais.`;
    if (!loue && Number(L.mensualite) > 0 && (deduite || L.finCredit)) $("#note-logement").textContent += ` ${deduite ? "Ensuite" : `À la fin du crédit (${fin})`}, tes ${eur(L.mensualite)} de mensualité redeviennent de l'épargne : Trajectoire en tient compte.`;
  }
  // Projet d'investissement locatif : coût, crédit, cash-flow, TRI comparé au PEA
  $("#bloc-projet-locatif").hidden = !p.projetLocatif?.actif;
  if (p.projetLocatif?.actif) {
    let pr = null, an = null;
    try { pr = projetLocatifDe(etat.brouillon, normaliserProfil(p)); an = analyseLocatif(etat.brouillon, pr, 20); } catch (e) { console.error(e); }
    const triParlant = an?.tri != null && an.tri <= 0.3, comparable = triParlant && an.triPEA != null; // au-delà de 30 % par an, c'est la mise presque nulle qui parle
    $("#note-projet-locatif").innerHTML = pr && an
      ? `Coût total ${eur(pr.cout)} (dont ${eur(pr.frais)} de frais de notaire), prêt de ${eur(pr.pret)} sur ${pr.duree} ans à ${pct(pr.taux)} : <b>${eur(pr.mensualite)}</b> par mois, assurance comprise. 1re année : cash-flow de <b>${an.cashflow1 >= 0 ? "+" : "−"}${eur(Math.abs(an.cashflow1 / 12))}</b> par mois après impôt${an.cashflow1 < 0 ? " (c'est ton effort d'épargne)" : ""}. Les intérêts baissent chaque année : au régime réel, l'impôt monte ; à la fin du crédit, le loyer devient un revenu. ${pr.anneeImposable == null ? "Au régime choisi, ces loyers ne seraient pas imposés pendant 30 ans." : `${pr.anneeImposable > 0 ? `Pas d'impôt sur les loyers les ${pr.anneeImposable} premières années (${pr.regime === "lmnp-reel" ? "l'amortissement" : "les charges et les intérêts"} l'effacent). ` : ""}${texteTauxLoyers(pr.impot, pr.flux(0).regime)}`}${texteDeficitFoncier(pr.flux(0), "La 1re année, ")}${texteDeficitMeuble(pr.flux(0), "La 1re année, ")}${pr.anneeBasculeReel != null ? ` Attention : ${pr.anneeBasculeReel === 0 ? "dès la 1re année" : `à partir de la ${pr.anneeBasculeReel + 1}e année`}, ${texteBasculeMicro(pr.regime, pr.seuilMicro)} : le calcul passe au régime réel.` : ""}<br>
        <b>Sur 20 ans</b> : ${triParlant ? `rendement net (TRI) d'environ <b>${pct(an.tri * 100)}</b> par an, revente comprise` : `il te resterait <b>${eur(an.final)}</b> après la revente, en plus des loyers. Le rendement en % n'a pas de sens ici : ta mise de départ est trop faible, c'est le crédit et les loyers qui paient presque tout`} (bien ${eur(an.vente)}, crédit restant ${eur(an.dette)}, impôt sur la plus-value ${eur(an.impotPV)}${an.surtaxePV > 0 ? `, dont ${eur(an.surtaxePV)} de taxe sur les plus-values de plus de ${eur(PLUS_VALUES_IMMO.surtaxe.seuil)}` : ""}). ${comparable ? `Le même argent (apport + efforts) placé sur un PEA : environ <b>${pct(an.triPEA * 100)}</b> par an, soit ${eur(an.peaNet)} après impôts contre ${eur(an.final)} pour le locatif. ${an.tri > an.triPEA + 0.005 ? "Le locatif fait mieux grâce à l'effet de levier du crédit." : an.tri < an.triPEA - 0.005 ? "Le PEA fait mieux, sans les soucis de gestion." : "Les deux se valent : le PEA est plus simple et disponible."}` : "Comparer avec un PEA n'aurait pas de sens : les loyers rapportent chaque mois plus que ce que ta mise placée pourrait verser."} Le projet est compté dans Trajectoire et Retraite (et dans ta capacité d'emprunt pour ta résidence) ; compare avec et sans dans « Comparer deux scénarios ». <a class="lien-fiche" href="#fiche-residence">Hypothèses</a>`
      : "Indique au moins le prix du bien.";
  }
  if (chezSoi && p.projetRP?.actif && L.vendrePourAchat) $("#note-logement").textContent += " Au moment du nouvel achat, ce logement est revendu : sa valeur nette du crédit restant rejoint l'apport.";
  planifierEndettement(p);
  $("#p-nombre-enfants").placeholder = String(Number(p.enfants) || 0); // vide : les enfants à charge
  $("#ligne-parent-isole").hidden = !!p.foyer?.actif || !(Number(p.enfants) >= 1);
  $("#bloc-conjoint").hidden = !p.foyer?.actif || (p.foyer.statut === "concubin" && p.foyer.vue === "moi");
  { const n = $("#note-pl-pea"), couple = !$("#bloc-conjoint").hidden; // un seul champ pour le couple : le solde des deux PEA
    if (n) { n.hidden = !couple; n.textContent = couple ? "En couple : la valeur de vos deux PEA additionnés." : ""; } }
  $("#c-pea-date").disabled = $("#c-pea-vers").disabled = $("#c-pea-etab").disabled = !p.conjoint?.pea?.ouvert;
  $("#p-pea-date").disabled = $("#p-pea-vers").disabled = $("#p-pea-etab").disabled = !p.pea?.ouvert;
  const rp = !!p.projetRP?.actif;
  $("#p-rp-prix").disabled = $("#p-rp-type").disabled = $("#p-rp-imp").disabled = $("#p-rp-aide").disabled = !rp;
  $("#p-rp-copro").disabled = $("#p-rp-loyer-eq").disabled = $("#p-rp-ptz").disabled = !rp;
  $("#p-rp-loyer-eq").placeholder = p.projetRP?.loyerEstime > 0 ? `${Math.round(p.projetRP.loyerEstime).toLocaleString("fr-FR")} (estimé)` : "loyer estimé";
  { const ptz = p.projetRP?.ptz ?? {};
    $("#bloc-ptz").hidden = !(rp && ptz.actif);
    $("#ligne-ptz-travaux").hidden = ptz.typeOperation !== "ancienTravaux"; }
  $("#ligne-impot-pays").hidden = p.pays !== "AUTRE";
  const accesES = p.abondement?.acces ?? "?";
  $("#bloc-es").hidden = accesES === "non" || accesES === "?";
  $("#ligne-ab-plan").hidden = accesES !== "les2";
  $("#ab-plan").disabled = $("#ab-taux").disabled = $("#ab-plafond").disabled = !p.abondement?.actif;
  $("#ab-placer").disabled = $("#ab-sur-inter").disabled = !(Number(p.abondement?.interessement) > 0);
  $("#p-av-type").disabled = $("#p-av-date").disabled = $("#p-av-apres70").disabled = !p.assuranceVie?.ouverte;
  $("#p-futur-age").disabled = $("#p-futur-cap").disabled = $("#p-futur-sal").disabled = $("#p-futur-ep").disabled = !p.futur?.actif;
  $("#ligne-rp-h").hidden = !rp || !p.projetRP?.imperatif; // la durée ne sert qu'à un achat impératif : sinon on masque le champ (la valeur reste dans le profil)
}
// Curseur d'épargne : de 0 aux revenus du foyer. Ses bornes ne bougent pas pendant qu'on le tient.
function majCurseurEpargne() {
  const c = $("#cur-epargne"), b = lireBudget("toi"), v = Number(b.epargneMensuelle) || 0;
  if (document.activeElement !== c) c.max = String(Math.ceil(Math.max((Number(b.salaireNetMensuel) || 0) + (Number(b.conjoint) || 0), v, 1000) / 50) * 50);
  if (Number(c.value) !== v) c.value = String(v);
  c.setAttribute("aria-valuetext", `${eur(v)} par mois`);
}
// Résultat sous les yeux pendant la saisie : placements à la retraite et verdict, comparés à l'arrivée sur la page
let minuteurResultat = null, jetonResultat = 0;
let depart = { de: null, placements: 0 }; // profil et montant affichés en arrivant
export function planifierResultatProfil(delai = 200) {
  clearTimeout(minuteurResultat);
  if (!$("#vue-profil").hidden) minuteurResultat = setTimeout(rendreResultatProfil, delai);
}
export function ouvrirResultatProfil() { depart = { de: null, placements: 0 }; planifierResultatProfil(0); }
function rendreResultatProfil() {
  const el = $("#profil-resultat"), res = etat.resultat, moi = ++jetonResultat;
  const ecrireSi = (html) => { el.removeAttribute("aria-busy"); if (el.dataset.html !== html) { el.dataset.html = html; el.innerHTML = html; } };
  if (!res || (!(res.capital > 0) && !(res.profil.epargneMensuelle > 0))) { ecrireSi("<p>Indique ton épargne ou tes placements : le résultat s'affichera ici.</p>"); return; }
  const afficher = (r) => {
    const { age, placements, retraite: R, futur } = chiffresAvenir(r);
    if (depart.de !== etat.profil) depart = { de: etat.profil, placements };
    const d = placements - depart.placements, bouge = arrondiLisible(placements) !== arrondiLisible(depart.placements) && arrondiLisible(Math.abs(d)) > 0;
    ecrireSi(`<a href="#trajectoire"><span>Placements à ${age} ans</span><b class="num">${eurEnviron(placements)}</b><small${bouge ? ' class="bouge"' : ""}>${bouge ? `${eurArrondi(Math.abs(d))} de ${d > 0 ? "plus" : "moins"}` : "euros d'aujourd'hui"}</small></a>`
      + (R ? `<a href="#retraite"><span>${futur ? `Ta retraite à ${R.age} ans` : "Ta retraite"}</span><b>${VERDICT_RETRAITE[verdictRetraite(R.probaDure)]}</b><small>à ${pourcentChances(R.probaDure)}</small></a>` : ""));
  };
  const deja = projectionEnCache(true, { legere: true });
  if (deja) { afficher(deja); return; }
  if (el.children.length) el.setAttribute("aria-busy", "true"); else ecrireSi("<p>Calcul du résultat…</p>");
  obtenirProjection(true, { legere: true }).then((r) => { if (moi === jetonResultat) afficher(r); }).catch((e) => {
    if (e.message === "annulé" || moi !== jetonResultat) return;
    console.error(e); ecrireSi("<p>Résultat impossible à calculer pour ce profil.</p>");
  });
}
export function apresSaisieProfil() {
  memo.set("profil-v2", etat.profil);
  afficherEtatsProfil();
  majCtaDecouverte();
  majVisibiliteProfil();
  rendreResultats();
  planifierTrajectoire();
  planifierSauvegardeProfil();
}
// ---------------------------------------------------------------- saisie des champs numériques : bornes et messages en ligne
// Formulaire Profil : bornes max du schéma posées sur les champs data-p (index.html ne porte que les min), erreurs de saisie
// en cours, puis règles croisées (incoherencesProfil : avertissements, la valeur reste enregistrée)
function afficherEtatsProfil() {
  $("#lg-fin").min = String(new Date().getFullYear());
  majCurseurEpargne();
  const incoherences = new Map();
  for (const i of incoherencesProfil(etat.profil)) incoherences.set(i.chemin, [...(incoherences.get(i.chemin) ?? []), i.message]);
  document.querySelectorAll('#profil input[type="number"]').forEach((el) => {
    const ch = el.dataset.p;
    if (ch && !el.hasAttribute("max")) { const b = bornesDuChemin(ch); if (b) { if (!el.hasAttribute("min")) el.min = b.min; el.max = b.max; } }
    const err = erreurSaisie(el);
    marquerChamp(el, err ? (err.differe ? "" : err.message) : (ch && incoherences.get(ch)?.join(" ")) || "");
  });
  majClesProfil();
}
// Retraite publique estimée en un clic depuis « Mon profil »
function estimerPensionProfil() {
  const plan = etat.brouillon, p0 = normaliserProfil(etat.profil), rr = p0.retraite ?? {};
  const ageArret = Number(rr.ageDepart) || Math.max(plan.hypotheses.ageRetraite ?? 64, Math.ceil(Number(p0.age) || 0));
  const est = estimerPension(plan, p0, { ageDebut: rr.ageDebutCarriere, trimestresDeja: rr.trimestresDeja, ageArret, ageDemande: rr.ageDemande, trimestresEnfants: rr.trimestresEnfants, netConjoint: pensionConjointNette(plan, p0, ageArret) });
  return { est, ageArret, montant: pensionAutomatique(plan, p0).pension, age: Math.ceil(est.demande.age) };
}
export function majAideRetraite0() {
  const el = $("#aide-retraite0"); if (!el) return;
  const plan = etat.brouillon;
  let pN = null; try { pN = normaliserProfil(etat.profil); } catch { pN = null; }
  const rr = pN?.retraite ?? etat.profil.retraite ?? {};
  const mode = etat.profil.retraite?.modePension ?? "auto";
  const pension = Number(rr.pension) || 0;
  // Champ du montant : calculé (grisé) en mode automatique, saisi en mode manuel
  const ch = $("#r0-pension");
  if (ch) { ch.disabled = mode !== "manuel"; if (mode !== "manuel" && document.activeElement !== ch) ch.value = mode === "zero" ? 0 : pension || ""; }
  if ($("#r0-mode") && document.activeElement !== $("#r0-mode")) $("#r0-mode").value = mode;
  if ($("#r0-loyers")) { $("#r0-loyers").checked = etat.profil.retraite?.compterLoyers !== false; $("#r0-loyers").closest("label").hidden = !(etat.profil.proprietaire && etat.profil.logement?.usage === "loue") && !etat.profil.projetLocatif?.actif; }
  if ($("#r0-or")) { $("#r0-or").checked = !!etat.profil.retraite?.vendreOr; }
  const legal = plan.hypotheses?.ageRetraite ?? 64, dep = Math.max(Math.ceil(Number(etat.profil.age) || 0), Number(rr.ageDepart) || legal), x = rr.pensionParAge?.[dep];
  // Retraité : plus d'âge d'arrêt à choisir, et sa pension est le revenu saisi
  const retraite = etat.profil.statutPro === "retraite", champAge = $("#r0-age")?.closest(".champ");
  if (champAge) champAge.hidden = retraite;
  if ($("#r0-revenu")) $("#r0-revenu").placeholder = Math.round(revenuRetraiteDefaut(plan, normaliserFoyer(plan, etat.profil))).toLocaleString("fr-FR");
  if (retraite && mode === "auto") {
    el.innerHTML = pension > 0 ? `Tu es à la retraite : le revenu indiqué dans « Ton budget » (${eur(pension - (rr.pensionConjoint ?? 0))} par mois) est compté comme ta pension.${detailPensionCouple(rr)}` : "Tu es à la retraite : indique ta pension dans « Ton budget », à la place du salaire.";
    return;
  }
  if (mode === "auto") {
    el.innerHTML = x ? `En arrêtant à <b>${dep} ans</b> : environ <b>${eur(x.pension)}</b> par mois après impôt, versés à partir de ${x.agePension} ans (${x.trimestres} trimestres sur ${x.requis} pour le taux plein${x.decote ? `, décote de ${x.decote} trimestres` : ""}). Arrêter plus tôt, c'est moins de trimestres et une retraite plus basse.${rr.pensionParAge?.[legal] && dep < legal ? ` À ${legal} ans, ce serait ${eur(rr.pensionParAge[legal].pension)}.` : ""} Estimation pour un salarié du privé.${detailPensionCouple({ pension: x.pension, pensionConjoint: x.pensionConjoint })} <a class="lien-fiche" href="#retraite">Le détail dans l'onglet 4</a>` : "Indique ton âge et ton salaire pour estimer ta retraite publique.";
    return;
  }
  let est = null; try { est = estimerPensionProfil(); } catch { /* profil incomplet */ }
  el.innerHTML = `${pension > 0 ? `Le plan compte ${eur(pension)} par mois de retraite publique à partir de ${rr.agePension ?? plan.retraitePublique?.ageLegal ?? 64} ans.` : "Par prudence, 0 € de retraite publique est compté : tout viendrait de tes placements."}${est ? ` Estimation pour ton profil : environ <b>${eur(est.montant)}</b> par mois après impôt, à partir de ${est.age} ans (${est.est.trimestres} trimestres).` : ""} Âge légal pour toi : ${est ? ageEnTexte(est.est.regles.ageLegal) : "64 ans"} ; on peut arrêter de travailler avant, mais la retraite publique n'est versée qu'à partir de cet âge. <a class="lien-fiche" href="#retraite">Le détail dans l'onglet 4</a>`;
}
// Équilibre des contributions aux charges du foyer (Profil) : texte issu de equilibreContributions ; le MutationObserver de la discrétion masque les montants à l'insertion.
// Sections repliables de Profil : le résumé dit ce qui est réglé dans la section, pour ne rien cacher
const pluriel = (n, mot) => `${n} ${mot}${n > 1 ? "s" : ""}`;
export function majClesProfil() {
  const p = etat.profil, o = (id, t) => poserCle(`p-${id}`, t);
  o("toi", p.age > 0 ? `${p.age} ans` : "Âge à indiquer");
  o("budget", p.epargneMensuelle > 0 ? `Épargne : ${eur(p.epargneMensuelle)} par mois` : p.salaireNetMensuel > 0 ? `Revenu : ${eur(p.salaireNetMensuel)} par mois` : "À remplir");
  o("logement", p.proprietaire ? "Propriétaire" : p.loyerMensuel > 0 ? `Loyer : ${eur(p.loyerMensuel)} par mois` : "Aucun loyer indiqué");
  for (const id of ["placements", "placements-debutant"]) o(id, etat.resultat ? eur(etat.resultat.capital) : "");
  o("donnees", "Sauvegarder, importer, partager");
  const credits = creditsDuProfil(profilPourMoteur(), new Date()).filter((c) => c.capitalRestant > 0).length;
  o("credit-placer", credits ? pluriel(credits, "crédit") : "Aucun crédit");
  o("impots", p.tmi !== "" && p.tmi != null ? `Tranche à ${p.tmi} %` : "Tranche à indiquer");
  const A = p.abondement ?? {};
  o("employeur", A.actif ? (A.taux > 0 ? `Abondement de ${A.taux} %` : "Épargne salariale activée") : A.acces === "non" ? "Pas d'épargne salariale" : "À vérifier");
  o("foyer", [p.foyer?.actif ? "En couple" : "Seul(e)", nombreEnfants(p) > 0 ? pluriel(nombreEnfants(p), "enfant") : "", !p.foyer?.actif && p.enfants > 0 && p.parentIsole ? "parent isolé" : ""].filter(Boolean).join(", "));
  o("futur", p.futur?.actif ? `Activée : à ${p.futur.age} ans` : "Désactivée");
  const etranger = consoliderEtrangers(p, tauxEffectifs(p, etat.tauxDuJour).taux).totalEUR;
  o("etranger", etranger > 0 ? eur(etranger) : "Aucun compte");
  o("scpi", p.placements?.scpi > 0 ? eur(p.placements.scpi) : "Aucune SCPI");
  o("nue-propriete", "Simulateur");
  o("contrats", [p.pea?.ouvert ? "PEA" : "", p.assuranceVie?.ouverte ? "Assurance-vie" : ""].filter(Boolean).join(", ") || "Aucun contrat ouvert");
  const verse = Object.values(p.verses ?? {}).filter((v) => Number(v) > 0).length, frais = Object.values(p.frais ?? {}).filter((v) => v != null && v !== "").length;
  o("verse", verse || frais ? pluriel(verse + frais, "valeur") + (verse + frais > 1 ? " saisies" : " saisie") : "Estimés par le plan");
  o("achat", p.projetRP?.actif ? (p.projetRP.prix > 0 ? eur(p.projetRP.prix) : "Prix à indiquer") : "Aucun projet");
  o("locatif", p.projetLocatif?.actif ? (p.projetLocatif.prix > 0 ? eur(p.projetLocatif.prix) : "Prix à indiquer") : "Aucun projet");
  const age = p.retraite?.ageDepart ?? etat.brouillon.hypotheses?.ageRetraite ?? 64;
  o("retraite", `${p.statutPro === "retraite" ? "Déjà à la retraite" : `À ${age} ans`}${p.retraite?.revenu > 0 ? `, ${eur(p.retraite.revenu)} par mois` : ""}`);
  o("evenements", p.evenements?.length ? pluriel(p.evenements.length, "événement") : "Aucun");
  // Un champ refusé ou incohérent se signale dans le titre de sa section, et l'ouvre quand il apparaît (la personne peut la refermer)
  for (const d of plisDuProfil()) {
    const erreur = pliEnErreur(d);
    if (erreur) poserCle(d.dataset.pli, "⚠︎ À corriger");
    if (erreur && !d.dataset.erreur && !d.open) ouvrirSansDecaler(d);
    if (erreur) d.dataset.erreur = "1"; else delete d.dataset.erreur;
  }
}
/** Ouvre une section sans déplacer à l'écran le champ où la personne écrit (Safari ne compense pas tout seul). */
function ouvrirSansDecaler(d) {
  const champ = document.activeElement?.closest("#profil") ? document.activeElement : null, avant = champ?.getBoundingClientRect().top;
  d.open = true;
  if (champ) requestAnimationFrame(() => requestAnimationFrame(() => { const ecart = champ.getBoundingClientRect().top - avant; if (Math.abs(ecart) > 1) scrollBy({ top: ecart, behavior: "instant" }); }));
}
const plisDuProfil = () => /** @type {NodeListOf<HTMLDetailsElement>} */ (document.querySelectorAll("#profil details.pli"));
const pliEnErreur = (d) => [...d.querySelectorAll('[aria-invalid="true"]')].some((e) => !e.closest("[hidden]"));
const telephone = () => matchMedia("(max-width: 700px)");
// Au téléphone, seul « Toi » démarre ouvert. Sur grand écran, les blocs principaux restent ouverts (et tous, au niveau Débutant) ; les autres
// démarrent repliés. Une section en erreur, ou celle où la personne est en train d'écrire, n'est jamais repliée.
export function plisProfilAuNiveau(niveau) {
  const tel = telephone().matches;
  for (const d of plisDuProfil()) {
    const fixe = !tel && (niveau === "debutant" || d.classList.contains("pli-tel"));
    d.open = fixe || d.dataset.pli === "p-toi" || pliEnErreur(d) || d.contains(document.activeElement);
    d.querySelector("summary").tabIndex = fixe ? -1 : 0;
  }
}
export function rendreEquilibre() {
  const sortie = $("#eq-resultat"); if (!sortie) return;
  let r = null;
  try { r = equilibreContributions(profilPourMoteur(), etat.brouillon); } catch (e) { console.error(e); }
  if (!r) { sortie.innerHTML = ""; sortie.hidden = true; return; }
  sortie.hidden = false;
  if (!r.disponible) { sortie.innerHTML = `<p class="note" style="margin:0">Renseigne la part des dépenses du foyer payée par ton conjoint pour vérifier que chacun contribue à proportion de ses revenus.</p>`; return; }
  const prenom = etat.profil.conjoint?.prenom?.trim() || "Ton conjoint";
  const nom = r.surcontributeur === "B" ? prenom : "Toi";
  let texte;
  if (Math.abs(r.ecart) < 1) texte = "Contributions équilibrées : chacun paie la part qui correspond à ses revenus.";
  else {
    texte = `${nom === "Toi" ? "Tu paies" : `${echapper(prenom)} paie`} <b>${eur(Math.abs(r.ecart))}</b> par mois de plus que la répartition proportionnelle aux revenus. ${r.surcontributeur === "B" ? `Un virement de <b>${eur(r.virementMensuel)}</b> par mois de ta part vers ${etat.profil.conjoint?.prenom?.trim() ? echapper(prenom) : "ton conjoint"} rééquilibrerait les contributions.` : `Un virement de <b>${eur(r.virementMensuel)}</b> par mois de la part de ${etat.profil.conjoint?.prenom?.trim() ? echapper(prenom) : "ton conjoint"} vers toi rééquilibrerait les contributions.`}`;
    texte += r.separatif
      ? ` Sur ${r.horizonAns} ans, ${nom === "Toi" ? "tu n'accumules pas" : `${echapper(prenom)} n'accumule pas`} environ <b>${eur(r.manqueAGagner)}</b> (rendement prudent du plan, ${pct(r.rendement)} par an) : en séparation de biens, en PACS ou en concubinage, l'épargne reste à celui qui la constitue.`
      : " En communauté, l'épargne issue des revenus appartient au couple : cet écart ne crée pas de différence de patrimoine.";
  }
  sortie.innerHTML = `<div class="table-wrap"><table><thead><tr><th><span class="sr">Personne</span></th><th class="m">Contribution à proportion des revenus</th><th class="m">Payé aujourd'hui</th></tr></thead><tbody>
    <tr><td>Toi</td><td class="m">${eur(r.theoriqueA)}</td><td class="m">${eur(r.payeA)}</td></tr>
    <tr><td>${echapper(prenom)}</td><td class="m">${eur(r.theoriqueB)}</td><td class="m">${eur(r.payeB)}</td></tr></tbody></table></div>
    <p class="small" style="margin:8px 0 0">${texte}</p>`;
}
// « Placements actuels » rempli depuis un fichier (ui/import-releve.js) : seuls les comptes reconnus changent, bornés comme une saisie.
// L'annulation remet ces seuls comptes (et la part en fonds euros) à leur valeur d'avant, sans toucher aux autres saisies.
function appliquerImportProfil(resultat) {
  const { montants } = releveDepuisImport(resultat.comptes);
  const enveloppes = etat.brouillon.enveloppes ?? {};
  const placements = (etat.profil.placements ??= {});
  const avant = { placements: {}, avPartEuros: etat.profil.avPartEuros };
  const repris = [], ecartes = [];
  for (const [id, v] of Object.entries(montants)) {
    if (!Object.hasOwn(enveloppes, id) || id === "comptesEtrangers") { ecartes.push(libelleCompte(id)); continue; }
    avant.placements[id] = Object.hasOwn(placements, id) ? placements[id] : undefined;
    placements[id] = Math.min(BORNES_PROFIL.capitalMax, Math.max(0, Math.round((Number(v) || 0) * 100) / 100));
    repris.push(`${libelleCompte(id)} ${eur(placements[id])}`);
  }
  const majPartEuros = () => {
    const e = Number(placements.assuranceVie) || 0, t = e + (Number(placements.assuranceVieUC) || 0);
    if (t > 0) etat.profil.avPartEuros = Math.round((100 * e) / t);
  };
  if ("assuranceVie" in avant.placements || "assuranceVieUC" in avant.placements) majPartEuros();
  remplirProfil();
  apresSaisieProfil();
  if (!repris.length) return { message: "Aucun compte de « Placements actuels » dans ce fichier." };
  return {
    message: `${repris.length} compte(s) mis à jour : ${repris.join(", ")}.${ecartes.length ? ` Non repris ici : ${ecartes.join(", ")}.` : ""}`,
    annuler: () => {
      const pl = (etat.profil.placements ??= {});
      for (const [id, v] of Object.entries(avant.placements)) { if (v === undefined) delete pl[id]; else pl[id] = v; }
      if (avant.avPartEuros === undefined) delete etat.profil.avPartEuros; else etat.profil.avPartEuros = avant.avPartEuros;
      remplirProfil();
      apresSaisieProfil();
      return "Import annulé : les placements sont revenus à leurs montants d'avant.";
    },
  };
}

export function monterProfil() {
  suivrePlis($("#profil"));
  telephone().addEventListener("change", () => plisProfilAuNiveau(niveauCourant())); // téléphone tourné, fenêtre redimensionnée
  monterImportReleve("profil", {
    racine: () => $("#profil"), conteneur: () => $("#import-profil"), libelleAppliquer: "Appliquer à mes placements", appliquer: appliquerImportProfil,
    zone: { titre: "Remplir depuis un fichier", aide: "Export des soldes de ta banque, de ton courtier ou de ton assurance-vie : l'aperçu s'affiche avant tout changement, et l'import s'annule d'un clic." },
  });
  $("#bloc-comptes-etrangers").addEventListener("click", (e) => {
    const b = e.target.closest("button"); if (!b) return;
    if (b.id === "ajout-compte-etranger") {
      (etat.profil.comptesEtrangers ??= []).push({ id: nouvelIdCompteEtranger(), type: "epargneEtrangere", devise: "USD", solde: 0, libelle: "" });
      rendreComptesEtrangers();
      $("#liste-comptes-etrangers .ligne-ce:last-child [data-ce='solde']")?.focus();
      apresSaisieProfil();
      chargerTauxDuJour();
    } else if (b.dataset.ceSuppr) {
      etat.profil.comptesEtrangers = (etat.profil.comptesEtrangers ?? []).filter((c) => c.id !== b.dataset.ceSuppr);
      rendreComptesEtrangers();
      apresSaisieProfil();
    }
  });
  $("#bloc-credits").addEventListener("click", (e) => {
    const b = e.target.closest("button"); if (!b) return;
    if (b.id === "ajout-credit") {
      (etat.profil.credits ??= []).push({ id: nouvelIdCredit(), type: "conso", libelle: "", capitalRestant: 0, taux: null, finCredit: null, mensualite: null, assuranceMensuelle: 0, tauxVariable: false });
      rendreCredits();
      $("#liste-credits .ligne-credit:last-child [data-cr='capitalRestant']")?.focus();
      apresSaisieProfil();
    } else if (b.dataset.crSuppr) {
      etat.profil.credits = (etat.profil.credits ?? []).filter((c) => c.id !== b.dataset.crSuppr);
      rendreCredits();
      apresSaisieProfil();
    }
  });
  document.querySelectorAll("[data-terme]").forEach((el) => el.insertAdjacentHTML("beforeend", aideTerme(el.dataset.terme)));
  document.querySelectorAll(".estimateur").forEach((el) => { el.innerHTML = htmlEstimateur(el.dataset.base); });
  document.querySelectorAll(".commune-recherche").forEach((input) => {
    input.addEventListener("input", () => { const l = (etat.profil[input.dataset.base] ??= {}); l.codeInsee = null; afficherSuggestions(input); });
    input.addEventListener("focus", () => { if (input.value.trim()) afficherSuggestions(input); });
    input.addEventListener("keydown", (e) => {
      if (combo.base !== input.dataset.base || !combo.items.length) return;
      const ul = $(`#sug-${combo.base}`);
      if (e.key === "ArrowDown" || e.key === "ArrowUp") {
        e.preventDefault();
        combo.actif = (combo.actif + (e.key === "ArrowDown" ? 1 : -1) + combo.items.length) % combo.items.length;
        ul.querySelectorAll("li[role=option]").forEach((li, k) => li.setAttribute("aria-selected", String(k === combo.actif)));
        ul.querySelector(`#sug-${combo.base}-${combo.actif}`)?.scrollIntoView({ block: "nearest" });
        input.setAttribute("aria-activedescendant", `sug-${combo.base}-${combo.actif}`);
      } else if (e.key === "Enter") { e.preventDefault(); if (combo.actif >= 0) choisirCommune(combo.base, combo.items[combo.actif].code); }
      else if (e.key === "Escape") fermerSuggestions();
    });
    input.addEventListener("blur", () => setTimeout(() => { if (combo.base === input.dataset.base) fermerSuggestions(); }, 150));
  });
  document.addEventListener("mousedown", (e) => {
    const li = e.target.closest?.(".suggestions li[data-code]"); if (!li) return;
    e.preventDefault(); choisirCommune(li.closest(".suggestions").id.slice(4), li.dataset.code);
  });
  $("#profil").addEventListener("click", (e) => {
    const bl = e.target.closest?.("[data-utiliser-loyer]");
    if (bl) { etat.profil.projetLocatif.loyer = Number(bl.dataset.utiliserLoyer); $("#pl-loyer").value = etat.profil.projetLocatif.loyer; apresSaisieProfil(); majVisibiliteProfil(); return; }
    const b = e.target.closest?.("[data-utiliser]"); if (!b) return;
    const montant = Number(b.dataset.montant);
    if (b.dataset.utiliser === "projetRP") { etat.profil.projetRP.prix = montant; $("#p-rp-prix").value = montant; }
    else if (b.dataset.utiliser === "projetLocatif") { etat.profil.projetLocatif.prix = montant; $("#pl-prix").value = montant; majVisibiliteProfil(); }
    else { etat.profil.logement.valeur = montant; $("#lg-valeur").value = montant; }
    apresSaisieProfil(); majEstimations();
  });
  $("#profil").addEventListener("click", (e) => { const b = e.target.closest?.("[data-ecart]"); if (b) repartirEcart(b); });
  $("#resultat-independant")?.addEventListener("click", (e) => {
    if (!e.target.closest("#btn-net-independant")) return;
    let r = null;
    try { r = simulerIndependant(etat.brouillon, etat.profil); } catch (err) { console.error(err); }
    if (!r) return;
    etat.profil.salaireNetMensuel = Math.max(0, Math.round((r.netAnnuel ?? r.netEnPoche) / 12));
    completerBudget("salaireNetMensuel");
    remplirProfil();
    apresSaisieProfil();
    rendreChoixProfil();
  });
  $("#profil").addEventListener("input", (e) => {
    const el = e.target;
    if (el.closest("#bloc-comptes-etrangers")) { saisieComptesEtrangers(el); return; }
    if (el.closest("#bloc-credits")) { saisieCredit(el); return; }
    if (el.closest("#bloc-arbitrage-credit")) { rendreArbitrageCredit(); return; }
    if (el.closest("#bloc-nue-propriete")) { rendreNuePropriete(); return; }
    if (el.id === "av-total" || el.id === "av-euros") { if (saisieAV() !== false) apresSaisieProfil(); return; }
    if (el.dataset.groupe) { saisieGroupeDebutant(el); return; }
    if (!el.dataset.p) return;
    // Champ numérique : une saisie hors bornes ou illisible n'est jamais écrite dans le profil (message sous le champ, schéma de validerProfil)
    let v;
    if (el.type === "number") {
      v = saisieNumerique(el, verifierChamp(el.dataset.p, brutDe(el), { unite: uniteDe(el), vide: el.placeholder ? null : 0 }));
      if (v === undefined) { afficherEtatsProfil(); return; }
    } else v = el.type === "checkbox" ? el.checked : el.value;
    ecrire(etat.profil, el.dataset.p, v);
    // Âge saisi : il avancera d'un an tous les douze mois à partir de ce mois-ci
    if (el.dataset.p === "age" || el.dataset.p === "conjoint.age") { ecrire(etat.profil, `${el.dataset.p}SaisiLe`, moisDe(new Date())); $("#bandeau-age").hidden = true; }
    if (el.dataset.p === "projetRP.horizonAnnees" || el.dataset.p === "projetRP.imperatif") { etat.profil.projetRP.horizonAnneesSaisiLe = moisDe(new Date()); $("#bandeau-age").hidden = true; }
    if (el.dataset.p === "foyer.situation") {
      const f = (etat.profil.foyer ??= {});
      f.actif = v !== "seul"; if (v !== "seul") f.statut = v;
      if (v === "concubin" && !f.vue) f.vue = "moi";
      if (f.actif) $('[data-pli="p-foyer"]').open = true; // le conjoint se saisit dans cette section
    }
    if (BUDGET.includes(el.dataset.p)) completerBudget(el.dataset.p);
    else if (["conjoint.salaireNetMensuel", "foyer.actif", "foyer.situation"].includes(el.dataset.p)) completerBudget(null);
    if (BUDGET_C.includes(el.dataset.p)) completerBudgetC(el.dataset.p);
    if (el.dataset.p === "projetLocatif.actif" && v && !(Number(etat.profil.projetLocatif?.prix) > 0)) {
      Object.assign(etat.profil.projetLocatif, { age: Math.min(80, (Number(etat.profil.age) || 30) + 5), prix: 150000, type: "ancien", travaux: 0, apport: 20000, duree: 20, loyer: 650, charges: 1500, vacance: 1, regime: "micro" });
      remplirProfil();
    }
    if (el.dataset.p === "futur.actif" && v && !(etat.profil.futur.age > etat.profil.age)) {
      etat.profil.futur.age = (etat.profil.age ?? 30) + 10; $("#p-futur-age").value = etat.profil.futur.age;
    }
    if (["profilRisque", "age", "salaireNetMensuel", "salaireDans10Ans", "epargneMensuelle", "depensesMensuelles", "carriere", "tmi", "refusPER", "eligibleLEP", "foyer.actif", "foyer.statut", "foyer.situation", "foyer.vue", "conjoint.salaireNetMensuel", "conjoint.epargneMensuelle", "conjoint.depensesMensuelles", "enfants", "parentIsole"].includes(el.dataset.p) || el.dataset.p.startsWith("abondement.")) rendreChoixProfil();
    memo.set("profil-v2", etat.profil);
    majVisibiliteProfil();
    majAideRetraite0();
    majAideFrais();
    if (["foyer.actif", "foyer.situation", "foyer.vue"].includes(el.dataset.p)) { rendreChampsPlacements(); remplirProfil(); }
    if (/^(projetRP|logement|projetLocatif)\./.test(el.dataset.p)) majEstimations();
    rendreResultats();
    // Les notes d'impôt citent l'économie du PER calculée par le plan : on les remet à jour après le calcul
    if (["tmi", "salaireNetMensuel", "epargneMensuelle", "refusPER", "plafondPER", "foyer.actif", "foyer.statut", "foyer.situation", "foyer.vue", "conjoint.salaireNetMensuel", "enfants", "parentIsole"].includes(el.dataset.p)) rendreChoixProfil();
    afficherEtatsProfil();
    planifierTrajectoire();
    planifierSauvegardeProfil();
  });
  // Curseur d'épargne : même chemin qu'une saisie au clavier, au plus une fois par image affichée
  let imageCurseur = 0;
  $("#cur-epargne").addEventListener("input", (e) => {
    e.stopPropagation();
    cancelAnimationFrame(imageCurseur);
    imageCurseur = requestAnimationFrame(() => { const el = $("#p-epargne"); el.value = e.target.value; el.dispatchEvent(new Event("input", { bubbles: true })); });
  });
  $("#cur-epargne").addEventListener("blur", majCurseurEpargne);
  $("#profil").addEventListener("submit", (e) => e.preventDefault());
}
