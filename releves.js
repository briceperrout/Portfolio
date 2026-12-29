// Relevés de compte (CSV, Excel, OFX, texte collé) et prix de revient : lecture, reconnaissance des comptes, comparaison.
// Fonctions pures : aucune dépendance au DOM, aucun appel réseau. Le fichier est lu dans le navigateur et ne le quitte jamais.
import { echapperRegex as echapperRegexp } from "./utilitaires.js";

export const TAILLE_MAX_FICHIER = 2 * 1024 * 1024; // 2 Mo
const TAILLE_MAX_XML = 20 * 1024 * 1024; // garde-fou contre les archives piégées (zip bomb)
const LIGNES_MAX = 5000;
const COLONNES_MAX = 100;

// Comptes suivis en prix de revient (PRU) : ceux dont le gain latent a un sens fiscal (PEA, PEA-PME, CTO, assurance-vie, PER)
export const COMPTES_PRU = ["pea", "peaPme", "cto", "assuranceVie", "assuranceVieUC", "per"];
// Le PEA-PME n'a pas d'enveloppe propre dans le plan (plafond commun de 225 000 € avec le PEA) : son solde est compté dans « pea »
export const ENVELOPPE_DE_COMPTE = { peaPme: "pea" };

// Mots-clés des comptes (texte sans accents, minuscules). L'ordre compte : le premier compte reconnu l'emporte (peaPme avant pea).
export const MOTS_COMPTES = [
  ["livretJeune", ["livret jeune"]], ["livretA", ["livret a", "livreta"]], ["ldds", ["ldds", "developpement durable"]], ["lep", ["lep", "epargne populaire"]],
  ["pel", ["pel", "plan epargne logement", "plan d'epargne logement"]], ["livretBancaire", ["super livret", "livret bancaire", "compte sur livret", "csl", "livret+", "livret plus"]],
  ["epargneSalariale", ["pee", "perco", "pereco", "percol", "epargne salariale", "amundi ee", "natixis", "esalia", "epsor"]],
  ["assuranceVieUC", ["unites de compte", "unite de compte", "uc"]], ["assuranceVie", ["assurance vie", "assurance-vie", "fonds euro", "fonds euros", "fonds en euros"]],
  ["peaPme", ["pea pme", "pea-pme", "pea/pme", "peapme"]],
  ["pea", ["pea"]], ["cto", ["compte titres", "compte-titres", "cto"]], ["per", ["per"]], ["scpi", ["scpi"]], ["orPhysique", ["or physique", "lingot", "lingots", "napoleon", "pieces d'or", "or"]],
  ["coldWallet", ["ledger", "trezor", "cold wallet", "portefeuille materiel"]], ["plateformeCrypto", ["bitcoin", "crypto", "coinbase", "binance", "kraken", "bitstack", "bitpanda", "btc"]],
];

const normaliserTexte = (t) => " " + String(t ?? "").toLowerCase().normalize("NFD").replace(/[̀-ͯ]/g, "").replace(/[’‘]/g, "'") + " ";

// Identifiant du compte (clé de MOTS_COMPTES) d'après un libellé libre, ou null
export function idCompteDepuisLibelle(libelle) {
  const t = normaliserTexte(libelle);
  const trouve = MOTS_COMPTES.find(([, mots]) => mots.some((m) => new RegExp(`(^|[^a-z0-9+])${echapperRegexp(m)}([^a-z0-9]|$)`).test(t)));
  return trouve ? trouve[0] : null;
}

// Nombre à la française ou à l'anglaise : « 12 345,67 € », « 1.234,56 », « 1,234.56 », « (250) » ; null si ce n'est pas un nombre
export function lireNombre(valeur) {
  if (typeof valeur === "number") return Number.isFinite(valeur) ? valeur : null;
  let s = String(valeur ?? "").replace(/[\s  €$£%]/g, "").replace(/[−–—]/g, "-").replace(/^\((.*)\)$/, "-$1");
  if (!/^[-+]?\d[\d.,]*$/.test(s)) return null;
  const virgule = s.lastIndexOf(","), point = s.lastIndexOf(".");
  if (virgule >= 0 && point >= 0) s = virgule > point ? s.replace(/\./g, "").replace(",", ".") : s.replace(/,/g, "");
  else if (virgule >= 0) s = (s.match(/,/g).length > 1 ? s.replace(/,/g, "") : s.replace(",", "."));
  else if (point >= 0 && (s.match(/\./g).length > 1 || /^[-+]?\d{1,3}\.\d{3}$/.test(s))) s = s.replace(/\./g, "");
  const n = Number(s);
  return Number.isFinite(n) ? n : null;
}

// Relevé collé en texte : une ligne par compte, nom puis montant (séparateurs ; , tabulation ou espaces)
export function lireReleveColle(texte) {
  const montants = {}, ignores = [];
  for (const brut of String(texte).split(/\r?\n/)) {
    const ligne = brut.trim(); if (!ligne) continue;
    // Montant : le dernier nombre de la ligne (12 345,67 · 12345.67 · 1.234,56 · 12 345 €)
    const nombres = ligne.match(/-?\d[\d\s  .]*(?:,\d+)?/g);
    if (!nombres) { ignores.push(ligne); continue; }
    const brutN = nombres[nombres.length - 1];
    let n = brutN.replace(/[\s  ]/g, "");
    if (/,\d+$/.test(n)) n = n.replace(/\./g, "").replace(",", ".");
    else if (/^\d{1,3}(\.\d{3})+$/.test(n)) n = n.replace(/\./g, "");
    const v = Number(n);
    const id = idCompteDepuisLibelle(ligne.slice(0, ligne.lastIndexOf(brutN)));
    if (!id || !isFinite(v)) { ignores.push(ligne); continue; }
    const env = ENVELOPPE_DE_COMPTE[id] ?? id;
    montants[env] = Math.round(((montants[env] ?? 0) + Math.max(0, v)) * 100) / 100;
  }
  return { montants, ignores };
}

// ---- CSV
function separateurCsv(texte) {
  const lignes = texte.split(/\r?\n/).filter((l) => l.trim()).slice(0, 10);
  const score = { ";": 0, "\t": 0, ",": 0 };
  for (const l of lignes) {
    let guillemets = false;
    for (const c of l) { if (c === '"') guillemets = !guillemets; else if (!guillemets && c in score) score[c]++; }
  }
  return [";", "\t", ","].reduce((m, c) => (score[c] > score[m] ? c : m), ";");
}

export function lireTableauCsv(texte) {
  const t = String(texte).replace(/^﻿/, "");
  const sep = separateurCsv(t);
  const lignes = [];
  let ligne = [], cellule = "", guillemets = false;
  const finCellule = () => { ligne.push(cellule.trim()); cellule = ""; };
  const finLigne = () => { finCellule(); if (ligne.some((c) => c !== "")) lignes.push(ligne.slice(0, COLONNES_MAX)); ligne = []; };
  for (let i = 0; i < t.length && lignes.length < LIGNES_MAX; i++) {
    const c = t[i];
    if (guillemets) {
      if (c === '"') { if (t[i + 1] === '"') { cellule += '"'; i++; } else guillemets = false; } else cellule += c;
    } else if (c === '"') guillemets = true;
    else if (c === sep) finCellule();
    else if (c === "\n") finLigne();
    else if (c !== "\r") cellule += c;
  }
  if (cellule !== "" || ligne.length) finLigne();
  return lignes;
}

// ---- Dates : JJ/MM/AAAA (ordre français), AAAA-MM-JJ, AAAAMMJJ (OFX), numéro de série Excel → « AAAA-MM-JJ » ou null
export function lireDate(valeur) {
  let a, m, j;
  if (typeof valeur === "number") {
    if (!Number.isFinite(valeur) || valeur < 20000 || valeur > 80000) return null; // série Excel (1954 à 2119)
    const d = new Date(Date.UTC(1899, 11, 30) + Math.floor(valeur) * 86400000);
    [a, m, j] = [d.getUTCFullYear(), d.getUTCMonth() + 1, d.getUTCDate()];
  } else {
    const s = String(valeur ?? "").trim();
    let r;
    if ((r = s.match(/^(\d{4})-(\d{1,2})-(\d{1,2})(?:[T ].*)?$/))) [a, m, j] = [+r[1], +r[2], +r[3]];
    else if ((r = s.match(/^(\d{1,2})[/.-](\d{1,2})[/.-](\d{4}|\d{2})(?:[ T].*)?$/))) [j, m, a] = [+r[1], +r[2], r[3].length === 2 ? 2000 + +r[3] : +r[3]];
    else if ((r = s.match(/^(\d{4})(\d{2})(\d{2})(?:\d{4,6}(?:\.\d+)?)?(?:\[[^\]]*\])?$/))) [a, m, j] = [+r[1], +r[2], +r[3]];
    else return null;
  }
  const d = new Date(Date.UTC(a, m - 1, j));
  if (a < 1950 || a > 2200 || d.getUTCMonth() !== m - 1 || d.getUTCDate() !== j) return null;
  return `${a}-${String(m).padStart(2, "0")}-${String(j).padStart(2, "0")}`;
}
// Première date écrite dans un texte libre (préambule « Export du 15/01/2026 », « Situation au 31/10/2026 »)
function dateDansTexte(texte) {
  const r = String(texte ?? "").match(/(\d{4}-\d{2}-\d{2}|\d{1,2}[/.]\d{1,2}[/.]\d{4})/);
  return r ? lireDate(r[1]) : null;
}

// ---- Détection des colonnes : Libellé, Solde (valorisation), Versements cumulés (capital investi), Date, Devise
const RE_COLONNES = {
  date: /(^date( |$)| date$|^as of( |$))/,
  devise: /^(devise|currency|monnaie|ccy)$/,
  verse: /(verse|versement|investi|invested|cost basis|purchase value|prix de revient|\bpru\b|apport|depose|cumul)/,
  solde: /(solde|valorisation|encours|valeur (actuelle|totale|de marche|liquidative)|^valeur$|montant|total|estimation|capital actuel|patrimoine|balance|market value|current value|^value$|amount)/,
  libelle: /(libelle|compte|support|designation|produit|intitule|\bnom\b|\bname\b|account|description|instrument|holding|contrat|enveloppe|etablissement|titre|ligne)/,
};
const ROLES_COLONNES = ["date", "devise", "verse", "solde", "libelle"];

export function detecterColonnes(lignes) {
  for (let i = 0; i < Math.min(15, lignes.length); i++) {
    const cols = {};
    lignes[i].forEach((cellule, j) => {
      const t = normaliserTexte(cellule).trim();
      if (!t || lireNombre(t) !== null) return;
      const role = ROLES_COLONNES.find((r) => RE_COLONNES[r].test(t)) ?? null;
      if (role && cols[role] === undefined) cols[role] = j;
    });
    if (cols.libelle !== undefined && cols.solde !== undefined) {
      return { ligneEntetes: i, colonnes: { libelle: cols.libelle, solde: cols.solde, verse: cols.verse ?? null }, date: cols.date ?? null, devise: cols.devise ?? null, devine: false };
    }
  }
  // Sans en-tête reconnu : première colonne de texte = libellé, dernier nombre de la première ligne de données = solde
  const premiere = lignes.find((l) => l.some((c) => lireNombre(c) !== null));
  if (!premiere) return null;
  const libelle = premiere.findIndex((c) => c && lireNombre(c) === null);
  let solde = -1; premiere.forEach((c, j) => { if (lireNombre(c) !== null) solde = j; });
  if (libelle < 0 || solde < 0) return null;
  return { ligneEntetes: -1, colonnes: { libelle, solde, verse: null }, date: null, devise: null, devine: true };
}

// ---- Signature d'un format d'export : empreinte de sa ligne d'en-têtes (chiffres retirés), jamais des valeurs du fichier.
// Sert de clé au réglage de colonnes mémorisé sur l'appareil (« import-formats »).
function empreinte(texte) {
  let h = 0x811c9dc5;
  for (const c of texte) { h ^= c.codePointAt(0) ?? 0; h = Math.imul(h, 0x01000193) >>> 0; }
  return h.toString(16).padStart(8, "0");
}
export function signatureFormat(lignes) {
  const det = detecterColonnes(lignes);
  let entete = det && det.ligneEntetes >= 0 ? lignes[det.ligneEntetes] : null;
  if (!entete) { // aucun en-tête reconnu : la ligne qui contient le plus de textes (au moins deux) parmi les 15 premières
    let meilleur = 1;
    for (const l of lignes.slice(0, 15)) {
      const textes = l.filter((c) => String(c).trim() && lireNombre(c) === null && !lireDate(c)).length;
      if (textes > meilleur && !l.some((c) => lireNombre(c) !== null)) { meilleur = textes; entete = l; }
    }
  }
  const nb = lignes.reduce((m, l) => Math.max(m, l.length), 0);
  const base = entete ? entete.map((c) => normaliserTexte(c).replace(/[0-9]/g, "").replace(/\s+/g, " ").trim()).join("|") : `sans-entete#${nb}`;
  return `f${empreinte(base)}`;
}

// ---- Correspondance des colonnes choisie par l'utilisateur (ou mémorisée) :
// { entete: index de la ligne d'en-têtes (-1 : aucune), libelle, solde, verse, date, devise : index de colonne ou null,
//   compteUnique: id de compte si tout le fichier est un seul compte (export de titres), libelles: { cleLibelle: id | "" (ignorer) } }
export const COMPTES_IMPORT = Object.freeze(MOTS_COMPTES.map(([id]) => id));
export const cleLibelle = (libelle) => normaliserTexte(libelle).replace(/\s+/g, " ").trim().slice(0, 80);
const CLES_INTERDITES = new Set(["__proto__", "constructor", "prototype"]);
const LIBELLES_MAX = 200;

/** Correspondance non fiable (stockage, formulaire) → correspondance propre pour ce fichier, ou null si inutilisable. */
export function nettoyerCorrespondance(c, nbColonnes, nbLignes = 15) {
  if (!c || typeof c !== "object" || Array.isArray(c)) return null;
  const col = (v) => (Number.isInteger(v) && v >= 0 && v < nbColonnes ? v : null);
  const entete = Number.isInteger(c.entete) && c.entete >= -1 && c.entete < Math.min(15, nbLignes) ? c.entete : -1;
  const compteUnique = COMPTES_IMPORT.includes(c.compteUnique) ? c.compteUnique : null;
  const sur = { entete, libelle: col(c.libelle), solde: col(c.solde), verse: col(c.verse), date: col(c.date), devise: col(c.devise), compteUnique, libelles: {} };
  if (sur.solde === null || (sur.libelle === null && !compteUnique)) return null;
  const libelles = c.libelles && typeof c.libelles === "object" && !Array.isArray(c.libelles) ? c.libelles : {};
  sur.libelles = Object.fromEntries(Object.entries(libelles)
    .filter(([k, v]) => k && k.length <= 80 && !CLES_INTERDITES.has(k) && (v === "" || COMPTES_IMPORT.includes(v)))
    .slice(0, LIBELLES_MAX));
  return sur;
}

/** Copie de la correspondance avec un libellé rattaché à un compte (id) ou ignoré (""). Sans risque pour « __proto__ ». */
export function avecLibelle(correspondance, cle, id) {
  const libelles = Object.entries(correspondance?.libelles ?? {}).filter(([k]) => k !== cle);
  if (!CLES_INTERDITES.has(cle) && (id === "" || COMPTES_IMPORT.includes(id))) libelles.push([cle, id]);
  return { ...correspondance, libelles: Object.fromEntries(libelles.slice(-LIBELLES_MAX)) };
}

const RE_TOTAL = /^(total|sous total|sous-total|solde total|total general|grand total)( |$)/;
const RE_ISIN = /^[A-Z]{2}[A-Z0-9]{9}[0-9]$/;
const EUROS = new Set(["", "eur", "euro", "euros", "€"]);
const APERCU_LIGNES = 6, APERCU_COLONNES = 12;
const apercuDe = (lignes) => lignes.slice(0, APERCU_LIGNES).map((l) => l.slice(0, APERCU_COLONNES).map((c) => String(c ?? "").slice(0, 40)));

// Lignes de tableau → comptes reconnus { id: { solde, verse|null } }, lignes ignorées, libellés inconnus et date du relevé.
// Sans correspondance, les colonnes sont détectées ; avec, elles sont imposées (réglage de l'utilisateur, vérifié ici).
export function importerReleveTableau(lignes, correspondance = null) {
  const nbColonnes = lignes.reduce((m, l) => Math.max(m, l.length), 0);
  const base = { signature: signatureFormat(lignes), nbColonnes, nbLignes: lignes.length };
  const corr = correspondance ? nettoyerCorrespondance(correspondance, nbColonnes, lignes.length) : null;
  const det = corr ? null : detecterColonnes(lignes);
  if (!corr && !det) return { ok: false, erreur: "Aucune colonne « libellé » et « solde » reconnue dans ce fichier.", ...base, indices: null, entetes: [], apercu: apercuDe(lignes) };
  const ix = corr ?? { entete: det.ligneEntetes, ...det.colonnes, date: det.date, devise: det.devise, compteUnique: null, libelles: {} };
  const entetes = ix.entete >= 0 ? lignes[ix.entete].map((c) => String(c ?? "")) : [];
  const donnees = lignes.slice(ix.entete + 1);
  const comptes = {}, ignores = [], inconnus = [], vus = new Set(), autresDevises = new Set();
  const ignorer = (texte) => { if (ignores.length < 50) ignores.push(texte); };
  let dateReleve = null;
  for (const ligne of donnees) {
    const libelle = ix.libelle === null ? "" : String(ligne[ix.libelle] ?? "").trim();
    const texte = libelle || ligne.join(" ; ");
    const solde = lireNombre(ligne[ix.solde]);
    if (ix.date !== null && solde !== null) { const d = lireDate(ligne[ix.date]); if (d && (!dateReleve || d > dateReleve)) dateReleve = d; }
    if (solde === null) { ignorer(texte); continue; }
    if (ix.devise !== null) {
      const devise = String(ligne[ix.devise] ?? "").trim();
      if (!EUROS.has(normaliserTexte(devise).trim())) { autresDevises.add(devise.toUpperCase().slice(0, 5)); ignorer(texte); continue; }
    }
    const k = cleLibelle(libelle);
    if (RE_TOTAL.test(k)) { ignorer(texte); continue; }
    let id;
    if (ix.compteUnique) id = ix.compteUnique;
    else if (Object.hasOwn(ix.libelles, k)) id = ix.libelles[k] || null;
    else {
      id = idCompteDepuisLibelle(libelle);
      if (!id && k && !vus.has(k) && inconnus.length < 30) { vus.add(k); inconnus.push({ cle: k, libelle: libelle.slice(0, 80) }); }
    }
    if (!id) { ignorer(texte); continue; }
    const verse = ix.verse === null ? null : lireNombre(ligne[ix.verse]);
    const cpt = (comptes[id] ??= { solde: 0, verse: 0, versePartiel: false });
    cpt.solde += Math.max(0, solde);
    if (verse === null) cpt.versePartiel = true; else cpt.verse += Math.max(0, verse);
  }
  if (!dateReleve && ix.entete > 0) dateReleve = lignes.slice(0, ix.entete).map((l) => dateDansTexte(l.join(" "))).find(Boolean) ?? null;
  const arrondi = (x) => Math.round(x * 100) / 100;
  for (const id of Object.keys(comptes)) {
    const cpt = comptes[id];
    comptes[id] = { solde: arrondi(cpt.solde), verse: ix.verse === null || cpt.versePartiel ? null : arrondi(cpt.verse) };
  }
  const nomColonne = (j) => (j === null ? null : (entetes[j] || `colonne ${j + 1}`));
  const titres = donnees.some((l) => l.some((c) => RE_ISIN.test(String(c).trim())));
  return {
    ok: true, comptes, ignores, devine: corr ? false : det.devine, manuel: !!corr,
    colonnes: { libelle: nomColonne(ix.libelle) ?? "—", solde: nomColonne(ix.solde), verse: nomColonne(ix.verse) },
    indices: { ...ix, libelles: { ...ix.libelles } }, entetes, apercu: apercuDe(donnees),
    inconnus, dateReleve, autresDevises: [...autresDevises], titres,
    suggereCompteUnique: titres && !ix.compteUnique && Object.keys(comptes).length === 0,
    ...base,
  };
}

// ---- OFX (1.x SGML et 2.x XML) : un solde par compte, lu sans dépendance. Le numéro de compte n'est jamais repris en entier
// (4 derniers caractères seulement, pour distinguer deux comptes). Sortie au format des lignes de tableau CSV.
const TYPES_OFX = { CHECKING: "Compte courant", SAVINGS: "Épargne", MONEYMRKT: "Épargne", CD: "Compte à terme", CREDITLINE: "Ligne de crédit" };
const COMPTES_OFX_MAX = 50;
export const estOfx = (texte) => /^\s*(?:OFXHEADER\s*:|<\?xml[\s\S]{0,500}?<\?OFX\b|<OFX>)/i.test(String(texte).slice(0, 4000));
const valeurOfx = (bloc, balise) => bloc.match(new RegExp(`<${balise}>\\s*([^<\\r\\n]*)`, "i"))?.[1].trim() ?? null;
const nombreOfx = (v) => { const s = String(v ?? "").replace(/\s/g, "").replace(",", "."); return /^[-+]?\d+(\.\d+)?$/.test(s) ? Number(s) : null; };

export function lireOfx(texte) {
  const t = String(texte);
  const noms = new Map(); // ACCTINFO : nom du compte donné par la banque (« Livret A »)
  for (const [, bloc] of t.matchAll(/<ACCTINFO>([\s\S]*?)(?=<ACCTINFO>|<\/ACCTINFORS>|$)/gi)) {
    const id = valeurOfx(bloc, "ACCTID"), desc = valeurOfx(bloc, "DESC");
    if (id && desc) noms.set(id, desc.slice(0, 60));
  }
  const lignes = [["Compte", "Solde", "Date", "Devise"]];
  for (const [, type, bloc] of t.matchAll(/<(STMTRS|CCSTMTRS|INVSTMTRS)>([\s\S]*?)(?:<\/\1>|(?=<(?:STMTRS|CCSTMTRS|INVSTMTRS)>)|$)/gi)) {
    const genre = type.toUpperCase();
    let solde, date, nature;
    if (genre === "INVSTMTRS") {
      const positions = [...bloc.matchAll(/<MKTVAL>\s*([^<\r\n]*)/gi)].map((m) => nombreOfx(m[1])).filter((x) => x !== null);
      const i = bloc.search(/<INVBAL>/i);
      const especes = i < 0 ? null : nombreOfx(valeurOfx(bloc.slice(i), "AVAILCASH"));
      if (!positions.length && especes === null) continue;
      solde = positions.reduce((s, x) => s + x, 0) + (especes ?? 0);
      date = lireDate(valeurOfx(bloc, "DTASOF"));
      nature = "Compte titres";
    } else {
      const i = bloc.search(/<LEDGERBAL>/i); if (i < 0) continue;
      const bal = bloc.slice(i);
      solde = nombreOfx(valeurOfx(bal, "BALAMT")); if (solde === null) continue;
      date = lireDate(valeurOfx(bal, "DTASOF"));
      nature = genre === "CCSTMTRS" ? "Carte bancaire" : (TYPES_OFX[(valeurOfx(bloc, "ACCTTYPE") ?? "").toUpperCase()] ?? "Compte");
    }
    const acct = (valeurOfx(bloc, "ACCTID") ?? "").replace(/\s/g, "");
    const fin = acct.slice(-4);
    lignes.push([`${noms.get(acct) ?? nature}${fin ? ` ••${fin}` : ""}`, solde.toFixed(2), date ?? "", valeurOfx(bloc, "CURDEF") ?? "EUR"]);
    if (lignes.length > COMPTES_OFX_MAX) break;
  }
  return lignes;
}

// Comptes importés → montants pour les enveloppes du plan + capital versé déclaré (pour le PRU)
export function releveDepuisImport(comptes) {
  const montants = {}, pru = {};
  for (const [id, { solde, verse }] of Object.entries(comptes ?? {})) {
    const env = ENVELOPPE_DE_COMPTE[id] ?? id;
    montants[env] = Math.round(((montants[env] ?? 0) + solde) * 100) / 100;
    if (!COMPTES_PRU.includes(id)) continue;
    const entree = {};
    if (verse !== null && verse !== undefined) entree.verse = verse;
    if (id === "peaPme") entree.solde = solde;
    if (Object.keys(entree).length) pru[id] = entree;
  }
  return { montants, pru };
}

// ---- Excel (.xlsx) : archive zip de XML, lue sans dépendance avec DecompressionStream
async function inflaterBrut(octets, tailleMax) {
  const lecteur = new Blob([octets]).stream().pipeThrough(new DecompressionStream("deflate-raw")).getReader();
  const morceaux = []; let total = 0;
  for (;;) {
    const { done, value } = await lecteur.read();
    if (done) break;
    total += value.length;
    if (total > tailleMax) { await lecteur.cancel(); throw new Error("Classeur Excel trop volumineux une fois décompressé."); }
    morceaux.push(value);
  }
  const out = new Uint8Array(total); let p = 0;
  for (const m of morceaux) { out.set(m, p); p += m.length; }
  return out;
}

function entreesZip(buf) {
  const v = new DataView(buf.buffer, buf.byteOffset, buf.byteLength);
  const invalide = () => new Error("Ce fichier n'est pas un classeur .xlsx valide.");
  let fin = -1;
  for (let i = buf.length - 22; i >= Math.max(0, buf.length - 22 - 65535); i--) if (v.getUint32(i, true) === 0x06054b50) { fin = i; break; }
  if (fin < 0) throw invalide();
  const n = v.getUint16(fin + 10, true);
  let p = v.getUint32(fin + 16, true);
  if (n > 1000 || n === 0xffff || p === 0xffffffff) throw new Error("Classeur Excel non pris en charge (zip64).");
  const entrees = new Map();
  for (let i = 0; i < n; i++) {
    if (p + 46 > buf.length || v.getUint32(p, true) !== 0x02014b50) throw invalide();
    const lNom = v.getUint16(p + 28, true), lExtra = v.getUint16(p + 30, true), lCom = v.getUint16(p + 32, true);
    const nom = new TextDecoder().decode(buf.subarray(p + 46, p + 46 + lNom));
    entrees.set(nom, { chiffre: !!(v.getUint16(p + 8, true) & 1), methode: v.getUint16(p + 10, true), taille: v.getUint32(p + 20, true), tailleOrig: v.getUint32(p + 24, true), local: v.getUint32(p + 42, true) });
    p += 46 + lNom + lExtra + lCom;
  }
  return entrees;
}

async function lireEntreeZip(buf, entrees, nom) {
  const e = entrees.get(nom);
  if (!e) return null;
  if (e.chiffre || (e.methode !== 0 && e.methode !== 8)) throw new Error("Classeur Excel protégé ou non pris en charge.");
  if (e.tailleOrig > TAILLE_MAX_XML) throw new Error("Classeur Excel trop volumineux une fois décompressé.");
  const v = new DataView(buf.buffer, buf.byteOffset, buf.byteLength);
  if (e.local + 30 > buf.length || v.getUint32(e.local, true) !== 0x04034b50) throw new Error("Ce fichier n'est pas un classeur .xlsx valide.");
  const debut = e.local + 30 + v.getUint16(e.local + 26, true) + v.getUint16(e.local + 28, true);
  const donnees = buf.subarray(debut, debut + e.taille);
  const brut = e.methode === 0 ? donnees : await inflaterBrut(donnees, TAILLE_MAX_XML);
  return new TextDecoder().decode(brut);
}

const decoderXml = (s) => s.replace(/&#x([0-9a-f]+);/gi, (_, h) => String.fromCodePoint(parseInt(h, 16))).replace(/&#(\d+);/g, (_, d) => String.fromCodePoint(Number(d)))
  .replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&amp;/g, "&");
const attributXml = (balise, nom) => balise.match(new RegExp(`\\b${nom}="([^"]*)"`))?.[1];
const textesXml = (xml) => [...xml.replace(/<rPh\b[\s\S]*?<\/rPh>/g, "").matchAll(/<t\b[^>]*>([\s\S]*?)<\/t>/g)].map((m) => decoderXml(m[1])).join("");
const indexColonne = (ref) => [...ref.replace(/\d+$/, "")].reduce((n, c) => n * 26 + c.charCodeAt(0) - 64, 0) - 1;

// Première feuille d'un classeur .xlsx → tableau de lignes (texte ou nombres)
export async function lireXlsx(octets) {
  const buf = octets instanceof Uint8Array ? octets : new Uint8Array(octets);
  const entrees = entreesZip(buf);
  const classeur = await lireEntreeZip(buf, entrees, "xl/workbook.xml");
  if (classeur === null) throw new Error("Ce fichier n'est pas un classeur .xlsx valide.");
  let chemin = "xl/worksheets/sheet1.xml";
  const idFeuille = attributXml(classeur.match(/<sheet\b[^>]*>/)?.[0] ?? "", "r:id");
  const rels = await lireEntreeZip(buf, entrees, "xl/_rels/workbook.xml.rels");
  if (idFeuille && rels) {
    for (const [balise] of rels.matchAll(/<Relationship\b[^>]*>/g)) {
      if (attributXml(balise, "Id") === idFeuille) {
        const cible = attributXml(balise, "Target") ?? "";
        chemin = cible.startsWith("/") ? cible.slice(1) : `xl/${cible}`;
      }
    }
  }
  const feuille = await lireEntreeZip(buf, entrees, chemin);
  if (feuille === null) throw new Error("Aucune feuille lisible dans ce classeur.");
  const partages = [];
  const xmlPartages = await lireEntreeZip(buf, entrees, "xl/sharedStrings.xml");
  if (xmlPartages) for (const m of xmlPartages.matchAll(/<si\b[^>]*>([\s\S]*?)<\/si>/g)) partages.push(textesXml(m[1]));
  const lignes = [];
  for (const [, , corpsLigne] of feuille.matchAll(/<row\b([^>]*?)(?:\/>|>([\s\S]*?)<\/row>)/g)) {
    if (!corpsLigne) continue;
    const ligne = [];
    for (const [, attrs, corps = ""] of corpsLigne.matchAll(/<c\b([^>]*?)(?:\/>|>([\s\S]*?)<\/c>)/g)) {
      const ref = attributXml(attrs, "r"), type = attributXml(attrs, "t");
      const j = ref ? indexColonne(ref) : ligne.length;
      if (j < 0 || j >= COLONNES_MAX) continue;
      const v = corps.match(/<v\b[^>]*>([\s\S]*?)<\/v>/)?.[1];
      let valeur = "";
      if (type === "s") valeur = partages[Number(v)] ?? "";
      else if (type === "inlineStr") valeur = textesXml(corps);
      else if (type === "str" || type === "b") valeur = decoderXml(v ?? "");
      else if (type !== "e" && v !== undefined && v !== "") valeur = Number.isFinite(Number(v)) ? Number(v) : decoderXml(v);
      while (ligne.length < j) ligne.push("");
      ligne[j] = typeof valeur === "string" ? valeur.trim() : valeur;
    }
    if (ligne.some((c) => c !== "")) lignes.push(ligne);
    if (lignes.length >= LIGNES_MAX) break;
  }
  return lignes;
}

// Fichier d'export (octets + nom) → lignes de tableau { lignes, format: "csv" | "xlsx" | "ofx" }.
// Lève une Error au message lisible par l'utilisateur. Les lignes restent en mémoire le temps du réglage, jamais stockées.
export async function lireFichierTableau(nom, octets) {
  const buf = octets instanceof Uint8Array ? octets : new Uint8Array(octets);
  if (buf.length > TAILLE_MAX_FICHIER) throw new Error("Fichier trop volumineux : 2 Mo maximum.");
  if (!buf.length) throw new Error("Le fichier est vide.");
  const ext = String(nom).toLowerCase().match(/\.([a-z0-9]+)$/)?.[1] ?? "";
  if (ext === "xls") throw new Error("Ancien format Excel (.xls) non pris en charge : enregistre le fichier en .xlsx ou en .csv.");
  if (ext === "xlsx") {
    if (buf[0] !== 0x50 || buf[1] !== 0x4b) throw new Error("Ce fichier n'est pas un classeur .xlsx valide.");
    return { lignes: await lireXlsx(buf), format: "xlsx" };
  }
  if (!["csv", "tsv", "txt", "ofx", "qfx", ""].includes(ext)) throw new Error("Format non pris en charge : utilise un fichier .csv, .xlsx ou .ofx.");
  let texte;
  try { texte = new TextDecoder("utf-8", { fatal: true }).decode(buf); } catch { texte = new TextDecoder("windows-1252").decode(buf); }
  if (ext === "ofx" || ext === "qfx" || estOfx(texte)) {
    const lignes = lireOfx(texte);
    if (lignes.length < 2) throw new Error("Aucun solde de compte trouvé dans ce fichier OFX.");
    return { lignes, format: "ofx" };
  }
  return { lignes: lireTableauCsv(texte), format: "csv" };
}

// Fichier d'export → comptes reconnus (détection automatique ou correspondance imposée). Lève une Error si rien n'est exploitable.
export async function lireFichierReleve(nom, octets, correspondance = null) {
  const { lignes } = await lireFichierTableau(nom, octets);
  const r = importerReleveTableau(lignes, correspondance);
  if (!r.ok) throw new Error(r.erreur);
  return r;
}

// ---- Prix de revient (PRU) et plus-values latentes
export const ecartMois = (a, b) => { const [y1, m1] = a.split("-").map(Number), [y2, m2] = b.split("-").map(Number); return (y2 - y1) * 12 + (m2 - m1); };

function ajouterMois(aaaamm, n) {
  const [y, m] = aaaamm.split("-").map(Number);
  const t = y * 12 + (m - 1) + n;
  return `${Math.floor(t / 12)}-${String((t % 12) + 1).padStart(2, "0")}`;
}

// Prochain relevé attendu, selon la fréquence du calendrier (même règle que calendrier.js). Fonction pure : moisActuel "AAAA-MM" fourni.
export function etatReleve(releves, frequenceMois, moisActuel) {
  const f = Number.isInteger(frequenceMois) && frequenceMois >= 1 ? frequenceMois : 3;
  const dates = (releves ?? []).map((r) => r?.date).filter(Boolean);
  if (!dates.length) return { dernier: null, prochain: moisActuel, du: true, retardMois: 0 };
  const dernier = dates.reduce((a, b) => (b > a ? b : a));
  const prochain = ajouterMois(dernier, f);
  const ecart = ecartMois(prochain, moisActuel);
  return { dernier, prochain, du: ecart >= 0, retardMois: Math.max(0, ecart) };
}

// Compare les soldes actuels du profil à ceux d'un relevé en cours de saisie, et signale les écarts à vérifier.
export function comparerReleve(avant, apres, { seuilPct = 50, seuilEuros = 1000 } = {}) {
  const A = avant ?? {}, B = apres ?? {};
  const r2 = (x) => Math.round(x * 100) / 100;
  const lignes = [];
  let totalAvant = 0, totalApres = 0;
  for (const id of new Set([...Object.keys(A), ...Object.keys(B)])) {
    const a0 = Number(A[id]), b0 = Number(B[id]);
    const av = Number.isFinite(a0) ? a0 : 0;
    const invalide = !Number.isFinite(b0) || b0 < 0;
    const ap = invalide ? 0 : b0;
    if (!(av > 0.5 || ap > 0.5 || invalide)) continue;
    const ecart = ap - av;
    const ecartPct = av > 0.5 ? Math.round((ecart / av) * 1000) / 10 : null;
    let aVerifier = false, motif = null;
    if (invalide) { aVerifier = true; motif = "montant invalide"; }
    else if (av > seuilEuros && ap <= 0.5) { aVerifier = true; motif = "compte vidé"; }
    else if (av > 0.5 && Math.abs(ecart) >= seuilEuros && Math.abs(ecartPct) >= seuilPct) {
      aVerifier = true; motif = `variation de ${ecart < 0 ? "\u2212" : "+"}${Math.round(Math.abs(ecartPct))} %`;
    }
    totalAvant += av; totalApres += ap;
    lignes.push({ id, avant: r2(av), apres: r2(ap), ecart: r2(ecart), ecartPct, aVerifier, motif });
  }
  lignes.sort((x, y) => Math.abs(y.ecart) - Math.abs(x.ecart));
  return {
    lignes, totalAvant: r2(totalAvant), totalApres: r2(totalApres), ecartTotal: r2(totalApres - totalAvant),
    nbChanges: lignes.filter((l) => Math.abs(l.ecart) > 0.5).length, nbAVerifier: lignes.filter((l) => l.aVerifier).length,
  };
}

function soldeDuCompte(releve, id) {
  const pl = releve.placements ?? {}, peaPme = Number(releve.pru?.peaPme?.solde) || 0;
  if (id === "peaPme") return peaPme;
  if (id === "pea") return Math.max(0, (Number(pl.pea) || 0) - peaPme);
  return Number(pl[id]) || 0;
}

// Capital versé et gain latent par compte.
//  - capital déclaré (colonne « versements cumulés » du fichier) : utilisé tel quel au dernier relevé qui le donne ;
//  - sinon estimé : solde du premier relevé (gain supposé nul à cette date) + versements programmés du plan × mois écoulés.
// versementsMensuels : { idCompte: euros par mois } d'après le plan. Gain avant impôt et prélèvements sociaux.
export function calculerPRU(releves, versementsMensuels = {}) {
  const liste = (releves ?? []).filter((r) => r?.date).slice().sort((a, b) => a.date.localeCompare(b.date));
  if (!liste.length) return { comptes: [], total: null };
  const der = liste.length - 1;
  const comptes = [];
  for (const id of COMPTES_PRU) {
    const solde = soldeDuCompte(liste[der], id);
    if (solde <= 0.5) continue;
    let k = -1;
    for (let i = der; i >= 0; i--) if (liste[i].pru?.[id]?.verse != null && Number.isFinite(Number(liste[i].pru[id].verse))) { k = i; break; }
    const declare = k >= 0;
    if (!declare) k = 0;
    let verse = declare ? Math.max(0, Number(liste[k].pru[id].verse)) : soldeDuCompte(liste[0], id);
    const estime = !declare || k < der;
    if (estime) verse += Math.max(0, Number(versementsMensuels[id]) || 0) * Math.max(0, ecartMois(liste[k].date, liste[der].date));
    const connu = verse > 0.5 && (declare || der > 0);
    const pv = connu ? solde - verse : null;
    comptes.push({ id, solde, verse: connu ? verse : null, pv, pvPct: connu ? (100 * pv) / verse : null, estime, depuis: liste[k].date });
  }
  const connus = comptes.filter((c) => c.pv !== null);
  const total = connus.length ? (() => {
    const solde = connus.reduce((s, c) => s + c.solde, 0), verse = connus.reduce((s, c) => s + c.verse, 0);
    return { solde, verse, pv: solde - verse, pvPct: verse > 0 ? (100 * (solde - verse)) / verse : null, complet: connus.length === comptes.length, estime: connus.some((c) => c.estime) };
  })() : null;
  return { comptes, total };
}
