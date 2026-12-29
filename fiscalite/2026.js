// @ts-check
// =====================================================================
//  FISCALITÉ 2026 — source unique des barèmes, taux et plafonds réglementaires.
//  Millésime : loi de finances 2026 (19 février 2026), revenus 2025.
//  fiscal.js réexporte ces valeurs sous leurs noms historiques ; aucun module
//  ne doit recoder un barème, un plafond ou un taux réglementaire.
//  Mise à jour annuelle : copier ce fichier en 2027.js, changer l'import de
//  fiscal.js, relancer les tests. Données pures, aucun DOM.
// =====================================================================

/**
 * Fige un objet en profondeur ; le type retourné interdit toute écriture (vérifiée par jsconfig.json).
 * @template T
 * @param {T} o
 * @returns {import("../types").DeepReadonly<T>}
 */
function deepFreeze(o) {
  if (o && typeof o === "object" && !Object.isFrozen(o)) {
    Object.freeze(o);
    for (const v of Object.values(o)) deepFreeze(v);
  }
  return /** @type {import("../types").DeepReadonly<T>} */ (o);
}

export const FISCALITE_2026 = deepFreeze({
  millesime: 2026,
  loiDeFinances: "LF 2026",
  revenus: 2025,
  verifieLe: "2026-11-17",

  ir: {
    // Barème progressif : [plafond de la tranche, taux %] — art. 197 CGI, tranches relevées de 0,9 % par la LF 2026
    bareme: [[11600, 0], [29579, 11], [84577, 30], [181917, 41], [Infinity, 45]],
    // Décote — art. 197 I-4 CGI : seuils en € d'impôt brut, taux en %
    decote: { seul: 897, couple: 1483, taux: 45.25 },
    // Avantage maximal par demi-part pour enfant — art. 197 I-2 CGI
    plafondDemiPart: 1807,
    // Parent isolé (case T) : avantage maximal de la part entière du premier enfant — art. 197 I-2 CGI, BOI-IR-LIQ-20-20-20
    plafondParentIsole: 4262,
  },

  // Taux de prélèvement en % : source unique pour plan.js, evolution-fiscale.js et locatif.js
  prelevements: {
    IR_PFU: 12.8,           // part impôt sur le revenu du prélèvement forfaitaire unique — art. 200 A CGI
    PS_CAPITAL: 18.6,       // LFSS 2026 (CSG à 10,6 %) : dividendes, intérêts, plus-values de titres, PEA, location meublée non professionnelle
    // CSG restée à 9,2 % (art. L. 136-8 IV CSS) : assurance-vie, PEL, revenus fonciers, plus-values des articles 150 U à 150 UC CGI
    // (immobilier, et biens meubles dont l'or sur option : renvoi au 2° du I de l'art. L. 136-7 CSS ; lecture du texte, pas encore commentée au BOFiP)
    PS_PATRIMOINE: 17.2,
    IR_AV_8ANS: 7.5,        // assurance-vie de plus de 8 ans (après abattement) — art. 125-0 A CGI
    CSG_CRDS_ACTIVITE: 9.7, // CSG et CRDS sur l'abondement et l'épargne salariale
    IR_PV_IMMO: 19,         // impôt sur la plus-value immobilière des particuliers — art. 200 B CGI
    VERIFIE_LE: "2026-11-16",
  },

  // Or et métaux précieux : taxe forfaitaire (11 % + CRDS 0,5 %) ou, sur option, plus-value sur biens meubles
  // (19 % + prélèvements sociaux, abattement par an au-delà de la 2e année) — art. 150 VI, 150 VL, 150 VC et 200 B CGI
  metauxPrecieux: { taxeForfaitaire: 11.5, IR_PLUS_VALUE: 19, abattementParAnApres2Ans: 5 },

  // Assurance-vie, rachats — art. 125-0 A CGI, non indexé
  assuranceVie: {
    abattement: { seul: 4600, couple: 9200 },
    seuilPrimes: 150000, // primes nettes, non indexé
  },

  // Droits de mutation à titre gratuit (successions et donations) — barème inchangé par la LF 2026
  // Tranches : [plafond de la tranche, taux %].
  dmtg: {
    BAREME_LIGNE_DIRECTE: [[8072, 5], [12109, 10], [15932, 15], [552324, 20], [902838, 30], [1805677, 40], [Infinity, 45]], // art. 777 CGI
    ABATTEMENT_ENFANT: 100000,      // art. 779 I, par parent et par enfant
    RAPPEL_FISCAL_ANS: 15,          // art. 784
    CONCUBIN: { abattement: 1594, taux: 60 }, // art. 777 tableau III + 788 IV
    ABATTEMENT_RP: 20,              // % — art. 764 bis
    FORFAIT_FUNERAIRE: 1500,        // art. 775
    DON_FAMILIAL: 31865,            // art. 790 G : somme d'argent, donateur de moins de 80 ans, tous les 15 ans
    DON_LOGEMENT_NEUF: { montant: 100000, jusquau: "2026-12-31" }, // art. 790 A bis : exonération temporaire, par donateur
    VERIFIE_LE: "2026-11-17",
  },
  avDeces: {
    ABATTEMENT_990I: 152500, SEUIL_990I: 700000, TAUX_990I: [20, 31.25], // art. 990 I, par bénéficiaire
    ABATTEMENT_757B: 30500,  // art. 757 B, global, sur les primes seulement
    AGE_PIVOT: 70,
    VERIFIE_LE: "2026-11-17",
  },
  // Art. 669 CGI : [âge de l'usufruitier strictement inférieur à, % de l'usufruit]
  baremeUsufruit: [[21, 90], [31, 80], [41, 70], [51, 60], [61, 50], [71, 40], [81, 30], [91, 20], [Infinity, 10]],
  // Revenus 2025 (IR 2026) : plancher par pensionné, plafond par foyer ; la LF 2026 (19/02/2026) a conservé l'abattement de 10 % — art. 158 CGI
  abattementPensions: { taux: 10, plancher: 454, plafond: 4439, VERIFIE_LE: "2026-11-17" },

  // CSG et CRDS non déductibles (2,4 % + 0,5 % ; pensions : 2,4 % au taux normal + 0,5 %), payées mais imposables — art. 154 quinquies CGI.
  // assietteSalaire : part du brut soumise à la CSG d'activité (abattement de 1,75 %, art. L. 136-2 CSS)
  csgNonDeductible: { taux: 2.9, assietteSalaire: 98.25 },

  // Retraite de base : meilleures années retenues selon les enfants ouvrant droit à une majoration de durée d'assurance (0, 1, 2 et plus),
  // pensions prises depuis le 1er septembre 2026 — service-public.gouv.fr F21552, vérifié le 28 décembre 2026
  meilleuresAnnees: [25, 24, 23],

  // Impôt sur la fortune immobilière — art. 977 CGI, service-public.gouv.fr F138 (vérifié le 6 mars 2026) et F563 (abattement résidence principale).
  // Dû au-dessus du seuil, calculé dès 800 000 € ; décote jusqu'à 1 400 000 € : `base` − `taux` % du patrimoine
  ifi: {
    seuil: 1300000, bareme: [[800000, 0], [1300000, 0.5], [2570000, 0.7], [5000000, 1], [10000000, 1.25], [Infinity, 1.5]],
    decote: { jusqua: 1400000, base: 17500, taux: 1.25 }, abattementRP: 30, plafondRevenus: 75, VERIFIE_LE: "2026-12-28",
  },
  // Contribution exceptionnelle sur les hauts revenus — art. 223 sexies CGI, service-public.gouv.fr F31130 (vérifié le 15 avril 2026).
  // Sur le revenu fiscal de référence. `minimum` : la contribution différentielle (CDHR) porte l'impôt total à ce taux au moins, sur les mêmes seuils
  hautsRevenus: {
    seul: [[250000, 0], [500000, 3], [Infinity, 4]], couple: [[500000, 0], [1000000, 3], [Infinity, 4]], minimum: 20, VERIFIE_LE: "2026-12-28",
  },
  // Pension de réversion (époux ou ex-époux) — base des salariés et indépendants : service-public.gouv.fr F13104 (vérifié le 1er janvier 2026) ;
  // complémentaire Agirc-Arrco : 60 % sans condition de ressources. Plafonds et minimum : bruts, par an
  reversion: {
    age: 55, base: 54, complementaire: 60, plafondSeul: 25001.6, plafondCouple: 40002.56, minimum: 4019.13, trimestresMinimum: 60, VERIFIE_LE: "2026-12-28",
  },

  // INDÉPENDANTS — micro-entreprise, SASU, EURL à l'IS
  independants: {
    micro: {
      // cotisations : % du CA ; abattement : abattement forfaitaire de l'impôt ; vl : versement libératoire (% du CA)
      // BNC 25,6 % : taux 2026 SSI non réglementé (service-public Entreprendre F36232, revu le 28 décembre 2026) ; CIPAV (23,2 %) hors périmètre ; contribution formation professionnelle non incluse
      bnc: { cotisations: 25.6, abattement: 34, vl: 2.2, seuil: 83600 },
      bicServices: { cotisations: 21.2, abattement: 50, vl: 1.7, seuil: 83600 },
      bicVente: { cotisations: 12.3, abattement: 71, vl: 1.0, seuil: 203100 },
      abattementMin: 305,
    },
    // Impôt sur les sociétés : 15 % jusqu'à 42 500 € de bénéfice (PME éligibles, art. 219 I-b du CGI), 25 % au-delà
    is: { tauxReduit: 15, plafondReduit: 42500, tauxNormal: 25 },
    // Président de SASU assimilé salarié (régime général, sans assurance chômage)
    sasu: { tauxSalarial: 22, tauxPatronal: 42, csgNonDeductible: 2.9, assietteCsg: 98.25 },
    // Gérant majoritaire d'EURL (TNS) : taux effectif simplifié sur la rémunération nette
    tns: { tauxSurNet: 45, csgNonDeductible: 2.9, abattementAssiette: 26 },
    // Frais professionnels forfaitaires de 10 % (plafond à vérifier chaque année ; 14 555 € : service-public F1989, vérifié le 15 avril 2026) : salaires SASU et gérant EURL (art. 62)
    abattement10: { taux: 10, plafond: 14555 },
    // Dividendes d'EURL soumis aux cotisations TNS au-delà de 10 % du capital + primes d'émission + comptes courants d'associés
    seuilDividendesEURL: 10,
  },

  // Exit tax — art. 167 bis CGI
  exitTax: {
    SEUIL_TITRES: 800000,            // valeur globale des titres
    PART_BENEFICES: 50,              // ou participation ≥ 50 % des bénéfices sociaux d'une société
    ANNEES_RESIDENCE: 6,             // résidence fiscale en France au moins 6 des 10 dernières années
    FENETRE_ANNEES: 10,
    SEUIL_DEGREVEMENT_LONG: 2570000, // au-delà : dégrèvement après 5 ans, sinon 2 ans
    DEGREVEMENT_COURT: 2,
    DEGREVEMENT_LONG: 5,
    VERIFIE_LE: "2026-11-17",
  },

  // Plus-values sur valeurs mobilières (compte-titres) : une moins-value s'impute sur les plus-values de même nature de l'année,
  // puis se reporte sur les années suivantes — art. 150-0 D CGI
  plusValues: { reportMoinsValuesAns: 10, VERIFIE_LE: "2026-11-17" },

  // Revenus locatifs : régimes forfaitaires (locatif.js). Taux en %, seuils en € de loyers bruts annuels.
  locatif: {
    // Micro-foncier — art. 32 CGI : abattement forfaitaire de 30 %, ouvert si les loyers bruts ne dépassent pas 15 000 € par an
    microFoncier: { abattement: 30, seuil: 15000 },
    // Micro-BIC, location meublée (LMNP) — art. 50-0 CGI, rédaction de la loi n° 2024-1039 du 19/11/2024 (dite « Le Meur »),
    // applicable depuis les revenus 2025. Plafond en € de recettes annuelles, abattement forfaitaire en %, avec un minimum de 305 €.
    // Le plafond de 83 600 € (revenus 2026 ; 77 700 € pour ceux de 2025, BOFiP ACTU-2025-00127) porte sur l'ensemble des locations meublées ; celui de 15 000 € sur les seuls meublés de tourisme non classés (1° bis).
    // Au-delà, régime réel, mais seulement après deux années civiles consécutives de dépassement (art. 50-0, 1 : le régime
    // de l'année N dépend des recettes de N−1 et N−2 ; FAQ LMNP impots.gouv, 03/2026).
    microBic: {
      longueDuree: { abattement: 50, plafond: 83600 },       // 1° et 2° : location meublée de longue durée
      tourismeClasse: { abattement: 50, plafond: 83600 },    // 1° et 2° : meublés de tourisme classés et chambres d'hôtes
      tourismeNonClasse: { abattement: 30, plafond: 15000 }, // 1° bis et 2° : meublés de tourisme non classés
      abattementMinimum: 305,
    },
    // Déficit foncier (régime réel) — art. 156 I 3° CGI : la part venant des charges autres que les intérêts d'emprunt
    // s'impute sur le revenu global dans la limite de `plafondGlobal` € par an ; la part venant des intérêts et l'excédent
    // se reportent sur les revenus fonciers des `dureeReport` années suivantes. Non modélisés : le plafond porté à 21 400 €
    // pour la rénovation énergétique d'une passoire thermique (dépenses payées jusqu'au 31/12/2027 selon la LF 2026) et la
    // réintégration si le bien cesse d'être loué avant le 31 décembre de la 3e année suivant l'imputation.
    deficitFoncier: { plafondGlobal: 10700, dureeReport: 10 },
    // Location meublée non professionnelle au réel — art. 156 I 1° ter CGI : déficit imputable sur les seuls revenus de
    // location meublée des `dureeReport` années suivantes ; art. 39 C II : amortissement non déduit différé sans limite.
    deficitMeuble: { dureeReport: 10 },
    VERIFIE_LE: "2026-11-19",
  },

  // Plus-values immobilières des particuliers (hors résidence principale) — taux en %, durées en années de détention.
  // Taux d'imposition : IR_PV_IMMO (art. 200 B) et PS_PATRIMOINE dans prelevements.
  plusValuesImmobilieres: {
    // Majoration forfaitaire du prix d'acquisition — art. 150 VB II 4° : frais d'acquisition 7,5 %
    forfaitAcquisition: 7.5,
    // art. 150 VB II 4° bis : dépenses de travaux 15 % pour un immeuble bâti détenu depuis plus de cinq ans
    forfaitTravaux: 15, forfaitTravauxApresAns: 5,
    // Abattement pour durée de détention, impôt sur le revenu — art. 150 VC I : 6 % par an de la 6e à la 21e année, 4 % la 22e
    abattementIR: { debut: 6, fin: 21, tauxAnnuel: 6, tauxAnnee22: 4, exonerationAns: 22 },
    // Prélèvements sociaux — art. L136-7 CSS renvoyant à l'art. 150 VC : 1,65 % par an de la 6e à la 21e année,
    // 1,60 % la 22e, 9 % par an au-delà (exonération après 30 ans)
    abattementPS: { debut: 6, fin: 21, tauxAnnuel: 1.65, tauxAnnee22: 1.6, tauxAuDela: 9, exonerationAns: 30 },
    // Taxe sur les plus-values immobilières élevées — art. 1609 nonies G CGI : due si la plus-value imposable à l'IR
    // (après abattement pour durée de détention) dépasse `seuil`, appréciée par cédant (quote-part de chaque indivisaire
    // ou époux, BOI-RFPI-TPVIE-20). Tranches [à partir de (exclu), taux %, décote %] : sur les `lissage` premiers euros
    // d'une tranche, taxe = taux × PV − (borne + lissage − PV) × décote ; au-delà, taux × PV (sur toute la plus-value).
    surtaxe: { seuil: 50000, lissage: 10000, tranches: [[50000, 2, 5], [100000, 3, 10], [150000, 4, 15], [200000, 5, 20], [250000, 6, 25]] },
    VERIFIE_LE: "2026-11-19",
  },

  // Marché : calendrier de règlement-livraison et jours fermés de la Bourse de Paris en fin d'année.
  // Une moins-value ne compte pour l'année que si l'ordre est exécuté assez tôt pour être réglé avant le 31/12.
  // Le passage au règlement T+1 est prévu dans l'UE en octobre 2027 : 2027.js devra en tenir compte (reglementJoursOuvres: 1).
  marche: {
    reglementJoursOuvres: 2,
    feriesBourseDecembre: ["12-25", "12-26"], // MM-JJ ; les samedis et dimanches sont fermés dans tous les cas
    VERIFIE_LE: "2026-11-17",
  },

  // Remboursement anticipé de crédit : indemnités maximales (credits.js)
  credit: {
    // art. L313-47 C. conso : 6 mois d'intérêts au taux moyen du prêt sur le capital remboursé, plafonné à 3 % du capital restant dû avant remboursement
    immobilier: { moisInterets: 6, plafondPctCRD: 3 },
    // art. L312-34 C. conso : aucune indemnité si ≤ 10 000 € remboursés sur 12 mois ou si le taux n'est pas fixe ; sinon 1 % (> 12 mois restants) ou 0,5 % (≤ 12 mois), jamais plus que les intérêts restants
    consommation: { seuilSansIndemnite: 10000, pctPlusUnAn: 1, pctMoinsUnAn: 0.5, seuilMois: 12 },
  },

  // Plafonds réglementaires en €
  // Taux des livrets réglementés, en % par an : révisés le 1er février et le 1er août
  tauxLivrets: { livretA: 1.7, lep: 2.5 },

  plafonds: {
    livretA: 22950,  // Livret A, par personne — art. L221-1 Code monétaire et financier
    ldds: 12000,     // LDDS, par personne
    lep: 10000,      // LEP, par personne
    pea: 150000,     // PEA, versements — art. L221-30 Code monétaire et financier
    peaPme: 225000,  // plafond cumulé PEA + PEA-PME
    pass: 48060,     // plafond annuel de la Sécurité sociale 2026 (arrêté PASS 2026)
    passN1: 47100,   // PASS 2025, base du plafond PER 2026
    // Plafond de déduction PER 2026 — art. 163 quatercdecies CGI : 10 % du PASS N-1 (plancher), 10 % de 8 PASS N-1 (plafond) ; à revérifier chaque année
    per: { plafondMin: 4710, plafondMax: 37680 },
    // Abondement de l'employeur (épargne salariale), plafonds légaux 2026 (art. L3332-11 Code du travail)
    abondement: {
      perco: 7689.6, // 16 % du PASS
      pee: 3844.8,   // 8 % du PASS
    },
    // Prêt à taux zéro : plafond d'opération pour une personne, par zone — art. L31-10-1 CCH
    ptz: { plafondOperationUnePersonne: { A: 150000, B1: 135000, B2: 110000, C: 100000 } },
  },
});
