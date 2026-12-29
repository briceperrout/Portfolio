// @ts-check
// =====================================================================
//  PRIX DE L'IMMOBILIER — estimation par département, commune (ou
//  arrondissement) et surface, à partir des ventes réellement
//  enregistrées (DVF, DGFiP) de juillet 2024 à juin 2026 : moyenne des
//  prix médians au m² de chaque mois, pondérée par le nombre de ventes.
//  Chargement à la demande (dossier dvf/, généré par outils/decouper-dvf.py
//  à partir de prix-m2.json) : meta.json (départements, périodes) et
//  index.json (nom, code postal, département de chaque commune) au premier
//  usage, puis un seul fichier <département>.json par département estimé.
//  Alsace-Moselle (57, 67, 68) et Mayotte ne sont pas couverts par DVF.
//  Codes postaux : API Découpage administratif (geo.api.gouv.fr).
//  Loyers : « Carte des loyers » 2025 du ministère du Logement (loyers
//  d'annonce charges comprises au m², par commune ou groupe de communes).
// =====================================================================

export const DEPARTEMENTS = [
  ["01", "Ain"], ["02", "Aisne"], ["03", "Allier"], ["04", "Alpes-de-Haute-Provence"], ["05", "Hautes-Alpes"], ["06", "Alpes-Maritimes"],
  ["07", "Ardèche"], ["08", "Ardennes"], ["09", "Ariège"], ["10", "Aube"], ["11", "Aude"], ["12", "Aveyron"], ["13", "Bouches-du-Rhône"],
  ["14", "Calvados"], ["15", "Cantal"], ["16", "Charente"], ["17", "Charente-Maritime"], ["18", "Cher"], ["19", "Corrèze"],
  ["2A", "Corse-du-Sud"], ["2B", "Haute-Corse"], ["21", "Côte-d'Or"], ["22", "Côtes-d'Armor"], ["23", "Creuse"], ["24", "Dordogne"],
  ["25", "Doubs"], ["26", "Drôme"], ["27", "Eure"], ["28", "Eure-et-Loir"], ["29", "Finistère"], ["30", "Gard"], ["31", "Haute-Garonne"],
  ["32", "Gers"], ["33", "Gironde"], ["34", "Hérault"], ["35", "Ille-et-Vilaine"], ["36", "Indre"], ["37", "Indre-et-Loire"], ["38", "Isère"],
  ["39", "Jura"], ["40", "Landes"], ["41", "Loir-et-Cher"], ["42", "Loire"], ["43", "Haute-Loire"], ["44", "Loire-Atlantique"], ["45", "Loiret"],
  ["46", "Lot"], ["47", "Lot-et-Garonne"], ["48", "Lozère"], ["49", "Maine-et-Loire"], ["50", "Manche"], ["51", "Marne"], ["52", "Haute-Marne"],
  ["53", "Mayenne"], ["54", "Meurthe-et-Moselle"], ["55", "Meuse"], ["56", "Morbihan"], ["57", "Moselle"], ["58", "Nièvre"], ["59", "Nord"],
  ["60", "Oise"], ["61", "Orne"], ["62", "Pas-de-Calais"], ["63", "Puy-de-Dôme"], ["64", "Pyrénées-Atlantiques"], ["65", "Hautes-Pyrénées"],
  ["66", "Pyrénées-Orientales"], ["67", "Bas-Rhin"], ["68", "Haut-Rhin"], ["69", "Rhône"], ["70", "Haute-Saône"], ["71", "Saône-et-Loire"],
  ["72", "Sarthe"], ["73", "Savoie"], ["74", "Haute-Savoie"], ["75", "Paris"], ["76", "Seine-Maritime"], ["77", "Seine-et-Marne"],
  ["78", "Yvelines"], ["79", "Deux-Sèvres"], ["80", "Somme"], ["81", "Tarn"], ["82", "Tarn-et-Garonne"], ["83", "Var"], ["84", "Vaucluse"],
  ["85", "Vendée"], ["86", "Vienne"], ["87", "Haute-Vienne"], ["88", "Vosges"], ["89", "Yonne"], ["90", "Territoire de Belfort"],
  ["91", "Essonne"], ["92", "Hauts-de-Seine"], ["93", "Seine-Saint-Denis"], ["94", "Val-de-Marne"], ["95", "Val-d'Oise"],
  ["971", "Guadeloupe"], ["972", "Martinique"], ["973", "Guyane"], ["974", "La Réunion"], ["976", "Mayotte"],
];

/** @type {Record<string, any> | null} */
let donnees = null;
/** @type {Promise<Record<string, any>> | null} */
let promesse = null;
/** @type {Record<string, { nom: string, dep: string, cp: string }>} */
let repertoire = {};                 // code INSEE → { nom, dep, cp } (issu de l'index, sans fichier de département)
const parDepartement = new Map();    // dep → promesse mémorisée de chargerDepartement
const lireFetch = (/** @type {string} */ chemin) => fetch(chemin).then((r) => { if (!r.ok) throw new Error(`HTTP ${r.status}`); return r.json(); });
let lecteur = lireFetch;

/** Injection d'un lecteur JSON `fn(chemin) → Promise<objet>` (tests uniquement : lecture sur disque sans réseau). */
export function definirLecteur(/** @type {((chemin: string) => Promise<any>) | null} */ fn) { lecteur = fn ?? lireFetch; }
/** Vide les caches et promesses (tests uniquement). */
export function reinitialiser() { donnees = null; promesse = null; repertoire = {}; parDepartement.clear(); chargesTerminees.clear(); lecteur = lireFetch; }

export function chargerPrix() {
  if (donnees) return Promise.resolve(donnees);
  promesse ??= Promise.all([lecteur("dvf/meta.json"), lecteur("dvf/index.json")])
    .then(([meta, lignes]) => {
      // Index de recherche : [nom normalisé, code INSEE], déjà trié par nom par l'outil de découpage
      repertoire = {};
      const index = lignes.map((/** @type {string[]} */ [nom, code, dep, cp]) => { repertoire[code] = { nom, dep, cp }; return [normaliser(nom), code]; });
      const lues = { ...meta, communes: {}, index };
      donnees = lues;
      return lues;
    })
    .catch((e) => { promesse = null; throw e; });
  return promesse;
}
export const prixCharges = () => donnees;
const chargesTerminees = new Set();   // départements dont le fichier est fusionné (ou sans fichier : département inconnu)
/** Vrai quand le fichier du département est fusionné (estimer() répond sans attendre pour un département hors DVF, mais ses loyers ont besoin du fichier). */
export const departementCharge = (/** @type {string} */ dep) => chargesTerminees.has(dep);

/** Charge dvf/<dep>.json et le fusionne dans les communes (aussi pour un département hors DVF : ses loyers restent utilisables).
 *  Sans erreur pour un département inconnu ; en cas d'échec réseau, un nouvel appel retente. */
export function chargerDepartement(/** @type {string} */ dep) {
  if (!dep) return Promise.resolve();
  if (parDepartement.has(dep)) return parDepartement.get(dep);
  const p = chargerPrix().then((/** @type {any} */ d) => {
    if (!Object.values(repertoire).some((c) => c.dep === dep)) { chargesTerminees.add(dep); return; }
    return lecteur(`dvf/${dep}.json`).then((lignes) => { Object.assign(d.communes, lignes); chargesTerminees.add(dep); });
  }).catch((/** @type {any} */ e) => { parDepartement.delete(dep); throw e; });
  parDepartement.set(dep, p);
  return p;
}

// Recherche sans accents ni tirets : « st etienne » trouve « Saint-Étienne »
export const normaliser = (/** @type {string | null | undefined} */ t) => String(t ?? "").toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/[-'’]/g, " ").replace(/\bst\b/g, "saint").replace(/\bste\b/g, "sainte").replace(/\s+/g, " ").trim();
const codesPostaux = (/** @type {any} */ c) => (c?.cp ? c.cp.split(" ") : []);
// Libellé affiché : nom et code postal (le ou les premiers s'il y en a plusieurs)
export function libelleCommune(/** @type {string} */ code) {
  const c = repertoire[code]; if (!c) return "";
  const cp = codesPostaux(c);
  return cp.length ? `${c.nom} (${cp.slice(0, 2).join(", ")}${cp.length > 2 ? "…" : ""})` : c.nom;
}
// Communes qui commencent par le texte tapé (nom, un mot du nom, ou code postal), dans le département choisi s'il y en a un
export function chercherCommunes(/** @type {string} */ texte, departement = null, max = 40) {
  if (!donnees) return [];
  const q = normaliser(texte);
  if (!q) return [];
  const chiffres = /^\d{2,5}$/.test(q);
  const res = [];
  for (const [nom, code] of donnees.index) {
    const c = repertoire[code];
    if (departement && c.dep !== departement) continue;
    let score = -1;
    if (chiffres) { if (codesPostaux(c).some((/** @type {string} */ cp) => cp.startsWith(q))) score = 0; }
    else if (nom.startsWith(q)) score = 0;
    else if (nom.includes(" " + q)) score = 1;
    if (score >= 0) res.push([score, code]);
    if (res.length > 400) break;
  }
  return res.sort((a, b) => a[0] - b[0]).slice(0, max).map(([, code]) => ({ code, libelle: libelleCommune(code), dep: repertoire[code].dep }));
}
// Code INSEE de la commune choisie (anciens profils : « Nantes (44109) »)
export function codeCommune(/** @type {any} */ lieu) {
  if (lieu?.codeInsee && repertoire[lieu.codeInsee]) return lieu.codeInsee;
  const m = String(lieu?.commune ?? "").match(/^(.*)\((\d[\dAB]\d{3})\)\s*$/);
  if (m && repertoire[m[2]] && normaliser(repertoire[m[2]].nom) === normaliser(m[1])) return m[2];
  return null;
}
// Département du lieu : celui saisi, sinon celui de la commune (index chargé)
export function departementDe(/** @type {any} */ lieu) {
  if (lieu?.departement) return lieu.departement;
  const code = codeCommune(lieu);
  return code ? repertoire[code].dep : null;
}

/** Prix d'une commune trop loin de celui du département pour être vrai (quelques ventes atypiques).
 *  Trop bas : sous 15 %. Trop haut : plus de 5 fois, sauf si l'autre type de logement y vaut aussi au moins
 *  2 fois le département (Val-d'Isère, Saint-Tropez). Ces limites laissent leur prix aux villages bon marché d'un département cher.
 *  @param {any[]} commune ligne de la commune @param {any[] | undefined} departement ligne du département @param {string} type */
export function prixAberrant(commune, departement, type) {
  const [i, j] = type === "maison" ? [3, 2] : [2, 3], prix = commune?.[i], ref = departement?.[i - 1];
  if (!prix || !ref) return false;
  const autre = commune[j] && departement[j - 1] ? commune[j] / departement[j - 1] : 0;
  return prix < 0.15 * ref || (prix > 5 * ref && autre < 2);
}

// Estimation : prix au m² de la commune si connu et crédible, sinon celui du département (`ecarte` : prix local jugé aberrant).
// Synchrone : renvoie null tant que chargerPrix() et chargerDepartement() n'ont pas abouti ;
// { introuvable, horsDvf } pour l'Alsace-Moselle, Mayotte et l'outre-mer hors DVF.
export function estimer(/** @type {any} */ lieu) {
  if (!donnees || !lieu?.departement) return null;
  const type0 = lieu.typeLogement === "maison" ? "maison" : "appartement";
  if (donnees.horsDvf.includes(lieu.departement)) return { introuvable: true, horsDvf: true, type: type0 };
  if (!departementCharge(lieu.departement)) return null;
  const type = lieu.typeLogement === "maison" ? "maison" : "appartement";
  const i = type === "maison" ? 3 : 2;
  const code = codeCommune(lieu);
  const c = code ? donnees.communes[code] : null;
  const d = donnees.departements[lieu.departement];
  const ecarte = prixAberrant(c, d, type);
  let m2 = ecarte ? null : c?.[i] ?? null, echelle = "commune";
  if (!m2) { m2 = d?.[type === "maison" ? 2 : 1] ?? null; echelle = "departement"; }
  if (!m2) return { introuvable: true, type };
  const surface = Number(lieu.surface) || 0;
  return { m2, echelle, ecarte, type, surface, prix: surface > 0 ? Math.round((m2 * surface) / 1000) * 1000 : null, commune: c?.[0] ?? null };
}

// Loyer au m² (charges comprises, annonces) pour la commune, sinon le département.
// Appartement : 1-2 pièces sous 45 m², 3 pièces et plus au-delà.
export function estimerLoyer(/** @type {any} */ lieu, surfaceParDefaut = null) {
  if (!donnees || !lieu?.departement) return null;
  // Hors DVF (57, 67, 68…) : on n'attend pas le fichier, les loyers de la commune servent s'il est déjà chargé
  if (!departementCharge(lieu.departement) && !donnees.horsDvf.includes(lieu.departement)) return null;
  const maison = lieu.typeLogement === "maison";
  const code = codeCommune(lieu);
  const c = code ? donnees.communes[code] : null;
  const surface = Number(lieu.surface) || Number(surfaceParDefaut) || 0;
  let m2 = null, fourchette = null, echelle = "commune";
  if (c) {
    m2 = maison ? c[8] : (surface > 0 ? (surface < 45 ? c[6] : c[7]) : null) ?? c[5];
    fourchette = maison ? c[10] : c[9];
    if (!c[11]) echelle = "groupe";
  }
  if (!m2) { const d = donnees.departements[lieu.departement]; m2 = d?.[maison ? 4 : 3] ?? null; echelle = "departement"; fourchette = null; }
  if (!m2) return null;
  const cc = surface > 0 ? m2 * surface : null;
  return { m2, fourchette, echelle, surface, maison, commune: c?.[0] ?? null,
    chargesComprises: cc ? Math.round(cc / 10) * 10 : null,
    horsCharges: cc ? Math.round((cc * 0.9) / 10) * 10 : null };
}
