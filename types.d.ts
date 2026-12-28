// Types partagés pour la vérification JSDoc (jsconfig.json). Aucun code exécuté : ce fichier n'est jamais chargé par le navigateur
// (absent du SHELL, exclu des assets). Les modules l'importent en commentaire : `@typedef {import("./types").Profil} Profil`.

/** Objet figé en profondeur (fiscalite/<année>.js) : ni propriété ni élément de tableau modifiable. */
export type DeepReadonly<T> =
  T extends (infer U)[] ? ReadonlyArray<DeepReadonly<U>>
  : T extends object ? { readonly [K in keyof T]: DeepReadonly<T[K]> }
  : T;

/** Taux de prélèvement en % (fiscalite/<année>.js, ou variante d'un scénario de réforme : projection.js, evolution-fiscale.js). */
export interface Prelevements {
  readonly IR_PFU: number;
  readonly PS_CAPITAL: number;
  readonly PS_PATRIMOINE: number;
  readonly IR_AV_8ANS: number;
  readonly CSG_CRDS_ACTIVITE?: number;
  readonly IR_PV_IMMO?: number;
  /** Scénario de réforme : le PEA de plus de 5 ans paie aussi la part impôt du PFU. */
  readonly PEA_IR?: boolean;
  readonly VERIFIE_LE?: string;
}

/** Barème progressif : [plafond de la tranche, taux %], tranches croissantes, dernière borne Infinity. */
export type Bareme = ReadonlyArray<readonly number[]>;

// ---------------------------------------------------------------------------------------------------------------------------
// Profil de l'utilisateur, tel que validerProfil (ui/commun.js, SCHEMA_PROFIL) le produit. Tous les champs sont facultatifs :
// les modules purs reçoivent aussi des profils partiels (tests, scénarios, profil ramené au foyer par normaliserFoyer).
// `number | null` : champ que le schéma autorise à laisser vide.
// ---------------------------------------------------------------------------------------------------------------------------

export type Montants = Record<string, number | null>;
export type RegimeLocatif = string;

export interface Credit {
  id?: string;
  type?: string;
  libelle?: string;
  usage?: string;
  capitalRestant?: number | null;
  taux?: number | null;
  /** "AAAA-MM", une année seule, ou un nombre (année). */
  finCredit?: string | number | null;
  mensualite?: number | null;
  assuranceMensuelle?: number | null;
  tauxVariable?: boolean;
  regimeReel?: boolean;
}

export interface Foyer {
  actif?: boolean;
  statut?: "marie" | "concubin";
  situation?: "seul" | "marie" | "concubin";
  vue?: "moi" | "foyer";
}

export interface Pea { ouvert?: boolean; dateOuverture?: string; versements?: number; etablissement?: string }

export interface Conjoint {
  prenom?: string;
  age?: number;
  /** Mois de saisie de l'âge, « AAAA-MM » */
  ageSaisiLe?: string;
  salaireNetMensuel?: number;
  epargneMensuelle?: number;
  depensesMensuelles?: number;
  partCharges?: number | null;
  pea?: Pea;
}

export interface Logement {
  usage?: "rp" | "secondaire" | "loue" | "autre";
  origine?: "achat" | "heritage" | "donation";
  part?: number | null;
  valeur?: number | null;
  creditRestant?: number;
  tauxCredit?: number | null;
  assuranceCredit?: number | null;
  finCredit?: string | number | null;
  mensualite?: number | null;
  loyerPercu?: number | null;
  chargesAn?: number | null;
  regime?: RegimeLocatif;
  typeMeuble?: string;
  vendrePourAchat?: boolean;
  departement?: string;
  commune?: string;
  typeLogement?: string;
  surface?: number | null;
}

/** Projet d'investissement locatif à crédit. */
export interface ProjetLocatif {
  actif?: boolean;
  age?: number | null;
  type?: string;
  prix?: number | null;
  travaux?: number | null;
  apport?: number | null;
  duree?: number | null;
  loyer?: number | null;
  charges?: number | null;
  /** Mois sans locataire par an */
  vacance?: number | null;
  regime?: RegimeLocatif;
  typeMeuble?: string;
}

export interface RetraiteProfil {
  ageDepart?: number | null;
  agePension?: number | null;
  ageDemande?: number | null;
  ageDebutCarriere?: number | null;
  trimestresDeja?: number | null;
  trimestresEnfants?: number | null;
  mode?: string;
  pension?: number | null;
}

export interface SuccessionProfil {
  union?: "mariage" | "pacs";
  regime?: "communaute_legale" | "separation" | "communaute_universelle";
  optionConjoint?: "auto" | "quart_pp" | "usufruit" | "quart_pp_usufruit" | "quotite_disponible";
  donationDernierVivant?: boolean;
  enfantsNonCommuns?: number | null;
  testament?: boolean;
  enfantMineurAuFoyer?: boolean;
  biensPropres?: number | null;
  patrimoineConjointPropre?: number | null;
  clauseAV?: "conjoint_puis_enfants" | "enfants";
  quotiteAssuranceEmprunteur?: number | null;
  donationAnterieure?: { annee?: number | string | null; montantParEnfant?: number | null };
  projetDonation?: { valeur?: number | null; croissance?: number | null; annees?: number | null };
}

export interface Profil {
  age?: number;
  /** Mois de saisie de l'âge, « AAAA-MM » */
  ageSaisiLe?: string;
  salaireNetMensuel?: number;
  epargneMensuelle?: number;
  depensesMensuelles?: number;
  creditsMensuels?: number;
  loyerMensuel?: number;
  salaireDans10Ans?: number | null;
  plafondPER?: number | null;
  impotGainsPays?: number | null;
  /** Enfants à charge (parts d'impôt). */
  enfants?: number | null;
  /** Enfants en tout, même adultes (succession, +10 % de retraite) ; vide : les enfants à charge. */
  nombreEnfants?: number | null;
  avPartEuros?: number;
  /** Tranche marginale saisie ("" = non renseignée). */
  tmi?: "" | "0" | "11" | "30" | "41" | "45" | number | null;
  statutPro?: "" | "stable" | "precaire" | "independant" | "etudiant" | "retraite";
  pays?: string;
  profilRisque?: string;
  carriere?: string;
  rythmeReequilibrage?: string;
  eligibleLEP?: boolean;
  proprietaire?: boolean;
  refusPER?: boolean;
  /** Vit seul avec au moins un enfant à charge (case T de la déclaration). */
  parentIsole?: boolean;
  /** Dernière vente groupée faite, par compte : « AAAA-MM ». */
  ventesGroupees?: Record<string, string>;
  placements?: Montants;
  lignesBourse?: Montants;
  prixETF?: Montants;
  verses?: Montants;
  frais?: Montants;
  tauxChange?: Montants;
  credits?: Credit[];
  comptesEtrangers?: { id?: string; type?: string; devise?: string; solde?: number; libelle?: string }[];
  scpiDetail?: { partEtrangere?: number | null; impotEtranger?: number | null; delaiJouissanceMois?: number | null };
  pea?: Pea;
  assuranceVie?: { ouverte?: boolean; dateOuverture?: string; type?: string; versementsApres70?: number | null };
  logement?: Logement;
  foyer?: Foyer;
  conjoint?: Conjoint;
  succession?: SuccessionProfil;
  projetLocatif?: ProjetLocatif;
  retraite?: RetraiteProfil;
  independant?: { forme?: string; ca?: number; resultat?: number; remunerationNette?: number; capital?: number; distribution?: number; vl?: boolean };
  /** Les autres sections du schéma (futur, projetRP, abondement, simulationDepart)
   *  ne sont lues par aucun module vérifié : à typer quand un module qui les lit passe sous @ts-check. */

  // Champs dérivés (moteur.js : normaliserFoyer, completerProfil ; jamais saisis)
  /** Profil ramené au foyer : salaires et placements du couple additionnés. */
  couple?: boolean;
  /** Couple marié ou pacsé (vendeurs à parts égales pour la surtaxe des plus-values). */
  marie?: boolean;
  /** Foyer d'origine conservé par normaliserFoyer quand un concubin est vu « moi ». */
  foyerSuccession?: Foyer;
  /** Tranche marginale estimée par l'application plutôt que saisie. */
  tmiEstimee?: boolean;
  /** Capital total, quand `placements` n'est pas détaillé. */
  capital?: number;
  /** Âge de la personne principale quand `age` a été décalé (projection). */
  agePrincipal?: number;
}

// ---------------------------------------------------------------------------------------------------------------------------
// Plan d'allocation (plan.js, PLAN), éventuellement modifié par les Réglages du plan. Seuls les champs lus par les modules
// vérifiés sont typés ; le reste du plan n'est pas décrit ici.
// ---------------------------------------------------------------------------------------------------------------------------

export interface ClassePlan { libelle?: string; risque?: string }
/** Enveloppe d'une classe, dans l'ordre de remplissage : identifiant, ou identifiant avec plafond. */
export type EnveloppePlan = string | { id: string; max?: number };

export interface HypothesesPlan {
  rendements?: Record<string, number>;
  volatilites?: Record<string, number>;
  primeRisqueRemboursement?: number;
  correlations?: string;
  fraisEntree?: Record<string, number>;
  scpi?: { delaiJouissanceMois?: number };
  inflation?: number;
  hausseSalaireParAn?: number;
  epargneSuitLeSalaire?: boolean;
  ageFinProjection?: number;
  ageRetraite?: number;
  valorisationImmobiliere?: number;
  simulations?: number;
}

export interface AchatPlan {
  tauxCredit?: number;
  tauxAssuranceEmprunteur?: number;
  fraisNotairePourcent?: Record<string, number>;
}

export interface Plan {
  version?: number;
  misAJourLe?: string;
  classes?: Record<string, ClassePlan>;
  remplissage?: Record<string, EnveloppePlan[]>;
  hypotheses?: HypothesesPlan;
  achatRP?: AchatPlan;
  /** Paramètres des régimes de retraite, tous facultatifs (valeurs de repli dans pension.js). */
  retraitePublique?: Record<string, any>;
  retraite?: { ageDepartMax?: number };
  /** Règles modifiées par une simulation d'évolution fiscale. */
  fiscalite?: { locatif?: { dPS?: number; amortissementLMNP?: boolean } };
}
