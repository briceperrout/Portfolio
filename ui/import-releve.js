// Import d'un relevé (CSV, Excel .xlsx, OFX) : zone de dépôt, correspondance des colonnes, rattachement des libellés inconnus,
// aperçu puis application, partagés par l'onglet Suivi (« Noter un relevé ») et le Profil (« Placements actuels »).
// Règle d'architecture : comme une vue, le module exporte rendreImportReleve() et monterImportReleve() et n'a aucun effet de bord
// au niveau module. Le fichier est lu dans le navigateur et jamais envoyé : ses lignes restent en mémoire le temps du réglage.
// Seul le réglage des colonnes est mémorisé, sur l'appareil (clé « import-formats », jamais synchronisée : voir estCleSynchronisable).
// Tout texte venu du fichier entre dans le DOM par textContent / value, jamais par innerHTML.
import { $, memo, etat } from "./commun.js";
import {
  lireFichierTableau, importerReleveTableau, signatureFormat, nettoyerCorrespondance, avecLibelle, lireNombre,
  COMPTES_IMPORT, TAILLE_MAX_FICHIER,
} from "../releves.js";
import { eur } from "../moteur.js";

export const CLE_FORMATS = "import-formats";
const FORMATS_MAX = 20;
const COLONNES_LISTEES = 30;
const NOM_FORMAT = { csv: "CSV", xlsx: "Excel", ofx: "OFX" };
const ROLES = [
  ["libelle", "Libellé du compte", true], ["solde", "Solde (valorisation)", false], ["verse", "Versements cumulés (facultatif)", true],
  ["date", "Date (facultatif)", true], ["devise", "Devise (facultatif)", true],
];

// État par contexte (« suivi », « profil ») : { options, fichier: { nom, format, lignes, resultat, memorise, reglageOuvert, erreurReglage }, message, annuler }
const contextes = new Map();

export const libelleCompte = (id) => (id === "peaPme" ? "PEA-PME" : (etat.brouillon?.enveloppes?.[id]?.libelle ?? id));

// ---------------------------------------------------------------- réglages mémorisés par format (appareil seulement)
function lireFormats() {
  const f = memo.get(CLE_FORMATS);
  return f && typeof f === "object" && !Array.isArray(f) ? f : {};
}
function garderFormat(signature, correspondance) {
  const formats = Object.entries(lireFormats()).filter(([k, v]) => k !== signature && v && typeof v === "object");
  formats.push([signature, { c: correspondance, t: Date.now() }]);
  formats.sort((a, b) => (Number(b[1].t) || 0) - (Number(a[1].t) || 0));
  memo.set(CLE_FORMATS, Object.fromEntries(formats.slice(0, FORMATS_MAX)));
}
function oublierFormat(signature) {
  memo.set(CLE_FORMATS, Object.fromEntries(Object.entries(lireFormats()).filter(([k]) => k !== signature)));
}

// ---------------------------------------------------------------- lecture du fichier
async function chargerFichier(ctx, fichier) {
  const c = contextes.get(ctx); if (!c || !fichier) return;
  c.fichier = null; c.message = ""; c.annuler = null;
  try {
    if (fichier.size > TAILLE_MAX_FICHIER) throw new Error(`Fichier trop volumineux (${(fichier.size / 1048576).toFixed(1).replace(".", ",")} Mo) : 2 Mo maximum.`);
    const octets = new Uint8Array(await fichier.arrayBuffer());
    const { lignes, format } = await lireFichierTableau(fichier.name, octets);
    const signature = signatureFormat(lignes);
    const garde = lireFormats()[signature]?.c;
    let resultat = garde ? importerReleveTableau(lignes, garde) : null;
    const memorise = !!resultat?.ok && resultat.manuel;
    if (!memorise) resultat = importerReleveTableau(lignes);
    const vide = resultat.ok && !Object.keys(resultat.comptes).length;
    c.fichier = {
      nom: String(fichier.name).slice(0, 120), format, lignes, resultat, memorise, erreurReglage: "",
      reglageOuvert: !resultat.ok || resultat.suggereCompteUnique || (vide && !memorise),
    };
  } catch (err) {
    c.message = err instanceof Error && err.message ? err.message : "Fichier illisible.";
  }
  rendreImportReleve(ctx);
}

// Nouvelle correspondance choisie par l'utilisateur : recalcul, puis mémorisation pour ce format
function regler(ctx, correspondance) {
  const f = contextes.get(ctx)?.fichier; if (!f) return;
  const nbColonnes = f.lignes.reduce((m, l) => Math.max(m, l.length), 0);
  const propre = nettoyerCorrespondance(correspondance, nbColonnes, f.lignes.length);
  f.brouillon = correspondance;
  if (!propre) {
    f.erreurReglage = "Choisis au moins la colonne du solde et celle du libellé, ou indique que tout le fichier est un seul compte.";
  } else {
    f.erreurReglage = "";
    f.brouillon = null;
    f.resultat = importerReleveTableau(f.lignes, propre);
    garderFormat(signatureFormat(f.lignes), f.resultat.indices);
    f.memorise = true;
  }
  rendreImportReleve(ctx);
}

const correspondanceCourante = (f) => f.brouillon ?? f.resultat.indices ?? { entete: -1, libelle: null, solde: null, verse: null, date: null, devise: null, compteUnique: null, libelles: {} };

// ---------------------------------------------------------------- rendu
/** Zone de dépôt (HTML statique, aucun texte venu du fichier) ; le panneau est rempli par rendreImportReleve(ctx). */
export function zoneImportReleve(ctx, { titre = "Importer un fichier", aide = "" } = {}) {
  return `<div id="import-${ctx}-depot" class="depot" data-import="${ctx}">
      <p style="margin:0 0 6px"><b>${titre}</b> (CSV, Excel .xlsx ou OFX, 2 Mo maximum) : glisse-le ici ou choisis-le.</p>
      <input type="file" id="import-${ctx}-fichier" data-import-fichier="${ctx}" accept=".csv,.tsv,.txt,.xlsx,.ofx,.qfx" aria-label="Choisir un fichier de relevé (CSV, Excel ou OFX)">
      <p class="small muted" style="margin:6px 0 0">${aide} Le fichier est lu dans ton navigateur et n'est jamais envoyé, ni à un serveur ni à l'assistant. Ancien format .xls : enregistre-le d'abord en .xlsx ou en .csv.</p>
      <div id="import-${ctx}-panneau" aria-live="polite"></div>
    </div>`;
}

const el = (balise, texte, classe) => { const n = document.createElement(balise); if (texte != null) n.textContent = texte; if (classe) n.className = classe; return n; };
const bouton = (texte, action, classe = "") => { const b = el("button", texte, classe); b.type = "button"; b.dataset.impAction = action; return b; };
function choix(id, libelle, options, valeur, data) {
  const champ = el("div", null, "champ");
  const l = el("label", libelle); l.htmlFor = id;
  const s = el("select"); s.id = id;
  for (const [k, v] of Object.entries(data)) s.dataset[k] = v;
  for (const [val, texte] of options) { const o = el("option", texte); o.value = val; s.append(o); }
  s.value = valeur;
  champ.append(l, s);
  return champ;
}
const optionsComptes = (premier) => [premier, ...COMPTES_IMPORT.map((id) => [id, libelleCompte(id)])];
// Exemple de cellule pour reconnaître une colonne : jamais un nombre (le mode discrétion ne masquerait pas un montant sans unité)
const exemple = (f, j) => { const v = f.resultat.apercu?.map((l) => l[j]).find((x) => x && lireNombre(x) === null && x.length <= 30); return v ? ` (ex. « ${v} »)` : ""; };

function blocReglage(ctx, f) {
  const corr = correspondanceCourante(f);
  const r = f.resultat;
  const nbColonnes = Math.min(COLONNES_LISTEES, f.lignes.reduce((m, l) => Math.max(m, l.length), 0));
  const entetes = corr.entete >= 0 ? (f.lignes[corr.entete] ?? []).map(String) : [];
  const colonnes = Array.from({ length: nbColonnes }, (_, j) => [String(j), `${entetes[j] && lireNombre(entetes[j]) === null ? entetes[j].slice(0, 40) : `Colonne ${j + 1}`}${exemple(f, j)}`]);
  const details = el("details", null, "reglage-import"); details.open = f.reglageOuvert;
  details.dataset.impDetails = ctx;
  details.append(el("summary", "Régler les colonnes", "small"));
  details.append(el("p", "Indique où se trouvent le libellé et le solde de chaque compte. Le réglage est retenu sur cet appareil pour les prochains fichiers du même format.", "small muted"));
  const grille = el("div", "", "champs");
  const lignesEntete = [["-1", "Aucune : les données commencent à la 1re ligne"], ...f.lignes.slice(0, 15).map((l, i) => [String(i), `Ligne ${i + 1} : ${l.filter((x) => String(x).trim() && lireNombre(x) === null).slice(0, 3).map((x) => String(x).slice(0, 20)).join(" · ") || "(nombres)"}`])];
  grille.append(choix(`imp-${ctx}-entete`, "Ligne des titres de colonnes", lignesEntete, String(corr.entete), { impCol: "entete" }));
  for (const [role, libelle, facultatif] of ROLES) {
    grille.append(choix(`imp-${ctx}-${role}`, libelle, [...(facultatif ? [["", "— aucune —"]] : [["", "— à choisir —"]]), ...colonnes], corr[role] === null || corr[role] === undefined ? "" : String(corr[role]), { impCol: role }));
  }
  grille.append(choix(`imp-${ctx}-unique`, "Tout le fichier est un seul compte (export de titres)", optionsComptes(["", "Non, une ligne par compte"]), corr.compteUnique ?? "", { impCol: "compteUnique" }));
  details.append(grille);
  if (f.erreurReglage) details.append(el("p", f.erreurReglage, "erreur small"));
  // Aperçu brut des premières lignes : les nombres sont floutés en mode discrétion (classe .nombre)
  const lignes = (r.apercu ?? []).slice(0, 5);
  if (lignes.length) {
    const table = el("table", null, "apercu-brut"), tete = el("tr"), corps = el("tbody");
    for (let j = 0; j < Math.min(nbColonnes, 12); j++) tete.append(el("th", entetes[j] && lireNombre(entetes[j]) === null ? entetes[j].slice(0, 30) : `Colonne ${j + 1}`));
    for (const l of lignes) {
      const tr = el("tr");
      for (let j = 0; j < Math.min(nbColonnes, 12); j++) { const v = l[j] ?? ""; tr.append(el("td", v, lireNombre(v) !== null ? "nombre num" : "")); }
      corps.append(tr);
    }
    const thead = el("thead"); thead.append(tete); table.append(thead, corps);
    const enveloppe = el("div", null, "table-wrap"); enveloppe.append(el("p", "Premières lignes du fichier :", "small muted"), table);
    details.append(enveloppe);
  }
  return details;
}

function blocLibelles(ctx, f) {
  const corr = f.resultat.indices;
  if (!f.resultat.ok || !corr || corr.compteUnique || f.resultat.suggereCompteUnique) return null;
  const sansRattachement = importerReleveTableau(f.lignes, { ...corr, libelles: {} });
  const inconnus = sansRattachement.ok ? sansRattachement.inconnus : [];
  if (!inconnus.length) return null;
  const bloc = el("fieldset", null, "libelles-import");
  bloc.append(el("legend", "Lignes à rattacher à un compte"));
  bloc.append(el("p", "Ces libellés n'ont pas été reconnus. Choisis le compte correspondant, ou « Ignorer » (compte courant, carte…).", "small muted"));
  const grille = el("div", null, "champs");
  inconnus.forEach((x, i) => {
    const valeur = Object.hasOwn(corr.libelles, x.cle) ? corr.libelles[x.cle] : "?";
    grille.append(choix(`imp-${ctx}-lib-${i}`, x.libelle, [["?", "— à choisir (ignorée) —"], ["", "Ignorer"], ...COMPTES_IMPORT.map((id) => [id, libelleCompte(id)])], valeur, { impLibelle: x.cle }));
  });
  bloc.append(grille);
  return bloc;
}

/** (Re)construit le panneau du contexte : message, aperçu des comptes reconnus, réglages et actions. */
export function rendreImportReleve(ctx) {
  const c = contextes.get(ctx);
  const cible = $(`#import-${ctx}-panneau`);
  if (!c || !cible) return;
  cible.replaceChildren();
  if (c.message) cible.append(el("p", c.message, "small"));
  if (c.annuler) { const a = el("div", null, "ligne-actions"); a.append(bouton("Annuler l'import", "defaire", "lien")); cible.append(a); }
  const f = c.fichier;
  if (!f) return;
  const r = f.resultat;
  cible.append(el("p", `Fichier lu : ${f.nom} (${NOM_FORMAT[f.format] ?? f.format})${f.memorise ? " · réglage mémorisé pour ce format appliqué" : ""}.`, "small"));
  if (!r.ok) cible.append(el("p", `${r.erreur} Règle les colonnes ci-dessous.`, "small erreur"));
  else {
    const col = r.indices.compteUnique
      ? `Tout le fichier est rangé dans « ${libelleCompte(r.indices.compteUnique)} » (colonne du solde « ${r.colonnes.solde} »).`
      : `Colonnes ${r.manuel ? "réglées" : r.devine ? "devinées (aucun en-tête reconnu)" : "détectées"} : libellé « ${r.colonnes.libelle} », solde « ${r.colonnes.solde} », ${r.colonnes.verse ? `versements cumulés « ${r.colonnes.verse} »` : "pas de colonne de versements cumulés (le capital versé sera estimé)"}.`;
    cible.append(el("p", col, "small muted"));
    if (r.dateReleve) cible.append(el("p", `Date du relevé : ${new Date(`${r.dateReleve}T12:00:00`).toLocaleDateString("fr-FR", { day: "numeric", month: "long", year: "numeric" })}.`, "small muted"));
    if (r.autresDevises.length) cible.append(el("p", `Lignes en ${r.autresDevises.join(", ")} écartées : convertis-les en euros ou saisis-les dans « Comptes à l'étranger ».`, "small"));
    if (r.suggereCompteUnique) {
      cible.append(el("p", "Ce fichier liste des titres (codes ISIN) : indique le compte qui les contient, leurs valeurs y seront additionnées.", "small"));
      cible.append(choix(`imp-${ctx}-unique-suggere`, "Compte qui contient ces titres", optionsComptes(["", "— à choisir —"]), "", { impCol: "compteUnique" }));
    }
  }
  const ids = r.ok ? Object.keys(r.comptes) : [];
  if (ids.length) {
    const table = el("table"), tete = el("tr"), corps = el("tbody");
    for (const [titre, classe] of [["Compte reconnu"], ["Solde", "m"], ["Capital versé", "m"]]) tete.append(el("th", titre, classe));
    for (const id of ids) {
      const ligne = el("tr");
      ligne.append(el("td", libelleCompte(id)), el("td", eur(r.comptes[id].solde), "m num"), el("td", r.comptes[id].verse == null ? "—" : eur(r.comptes[id].verse), "m num"));
      corps.append(ligne);
    }
    const thead = el("thead"); thead.append(tete); table.append(thead, corps);
    const enveloppe = el("div", null, "table-wrap"); enveloppe.append(table); cible.append(enveloppe);
  } else if (r.ok) cible.append(el("p", "Aucun compte reconnu pour l'instant : rattache les lignes ci-dessous ou règle les colonnes.", "small"));
  const libelles = blocLibelles(ctx, f); if (libelles) cible.append(libelles);
  cible.append(blocReglage(ctx, f));
  if (r.ok && r.ignores.length) {
    const detail = el("details"), liste = el("ul", null, "small muted");
    detail.append(el("summary", `${r.ignores.length}${r.ignores.length >= 50 ? " ou plus" : ""} ligne(s) non reprise(s)`, "small"));
    for (const l of r.ignores.slice(0, 8)) liste.append(el("li", String(l).slice(0, 80)));
    detail.append(liste); cible.append(detail);
  }
  const actions = el("div", null, "ligne-actions");
  if (ids.length) actions.append(bouton(c.options.libelleAppliquer, "appliquer", "principal"));
  if (f.memorise) actions.append(bouton("Oublier le réglage de ce format", "oublier", "lien"));
  actions.append(bouton("Annuler", "fermer", "lien"));
  cible.append(actions);
}

// ---------------------------------------------------------------- écouteurs
/**
 * Pose les écouteurs d'un contexte, une seule fois au démarrage (depuis le monterX de la vue).
 * options : { racine: () => Element (écouteurs délégués, survit aux re-rendus), conteneur?: () => Element (zone posée ici au montage),
 *   zone?: { titre, aide }, libelleAppliquer, appliquer(resultat) → { message, annuler?: () => string } }
 */
export function monterImportReleve(ctx, options) {
  contextes.set(ctx, { options, fichier: null, message: "", annuler: null });
  const racine = options.racine();
  const conteneur = options.conteneur?.();
  if (conteneur) conteneur.innerHTML = zoneImportReleve(ctx, options.zone);
  const zone = (e) => e.target.closest?.(`[data-import="${ctx}"]`);
  racine.addEventListener("change", (e) => {
    const t = e.target;
    if (t.dataset?.importFichier === ctx) { const fichier = t.files?.[0]; t.value = ""; chargerFichier(ctx, fichier); return; }
    if (!zone(e)) return;
    const f = contextes.get(ctx).fichier; if (!f) return;
    if (t.dataset.impCol) {
      const role = t.dataset.impCol;
      const v = role === "compteUnique" ? (t.value || null) : t.value === "" ? null : Number(t.value);
      f.reglageOuvert = true;
      regler(ctx, { ...correspondanceCourante(f), [role]: v });
    } else if (t.dataset.impLibelle !== undefined) {
      regler(ctx, avecLibelle(f.resultat.indices, t.dataset.impLibelle, t.value));
    }
  });
  racine.addEventListener("toggle", (e) => { if (e.target.dataset?.impDetails === ctx) { const f = contextes.get(ctx).fichier; if (f) f.reglageOuvert = e.target.open; } }, true);
  racine.addEventListener("click", (e) => {
    const b = e.target.closest?.("[data-imp-action]"); if (!b || !zone(e)) return;
    const c = contextes.get(ctx);
    const action = b.dataset.impAction;
    if (action === "fermer") { c.fichier = null; c.message = ""; }
    else if (action === "oublier" && c.fichier) {
      oublierFormat(signatureFormat(c.fichier.lignes));
      c.fichier.resultat = importerReleveTableau(c.fichier.lignes);
      c.fichier.memorise = false; c.fichier.brouillon = null; c.fichier.erreurReglage = "";
      c.message = "Réglage oublié : colonnes de nouveau détectées automatiquement.";
    } else if (action === "appliquer" && c.fichier?.resultat.ok) {
      const retour = c.options.appliquer(c.fichier.resultat) ?? {};
      c.fichier = null;
      c.message = retour.message ?? "";
      c.annuler = retour.annuler ?? null;
    } else if (action === "defaire" && c.annuler) {
      c.message = c.annuler() ?? ""; c.annuler = null;
    } else return;
    rendreImportReleve(ctx);
  });
  racine.addEventListener("dragover", (e) => { const z = zone(e); if (z) { e.preventDefault(); z.classList.add("survol"); } });
  racine.addEventListener("dragleave", (e) => zone(e)?.classList.remove("survol"));
  racine.addEventListener("drop", (e) => {
    const z = zone(e); if (!z) return;
    e.preventDefault(); z.classList.remove("survol");
    chargerFichier(ctx, e.dataTransfer?.files?.[0]);
  });
  // Un fichier lâché à côté de la zone ferait quitter l'appli : on l'ignore tant que sa page est affichée (même section repliée)
  for (const ev of ["dragover", "drop"]) {
    window.addEventListener(ev, (e) => {
      const z = $(`#import-${ctx}-depot`), visible = (z?.closest("main > section") ?? z)?.offsetParent != null;
      if (visible && e.dataTransfer?.types?.includes("Files") && !e.target.closest?.(".depot")) e.preventDefault();
    });
  }
}

/** Oublie le fichier en cours et le message (changement de profil, remise à zéro). */
export function oublierImportReleve(ctx) {
  const c = contextes.get(ctx); if (!c) return;
  c.fichier = null; c.message = ""; c.annuler = null;
  rendreImportReleve(ctx);
}
