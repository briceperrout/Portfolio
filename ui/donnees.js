// Export et import des données (.json) : profil, relevés du Suivi, scénarios gardés et plan personnalisé.
// Aucun effet de bord au niveau du module : les écouteurs sont posés par monterDonnees(), appelée une fois par app.js.
import { $, lireMois, lireSuivi, confirmer, clone, memo, cle, etat, echapper, proches, docCourant, validerProfil, vieillirProfil, suivreSauvegarde, noterSauvegarde } from "./commun.js";
import { signalerAges } from "./proches.js";
import { suiviCourant, ecrireSuivi, suivisTest } from "../vues/suivi.js";
import { scenariosGardes, garderScenarios } from "../vues/trajectoire.js";
import { entrerProfil, signalerCorrections, telechargerFichier, slug, retourMonProfil, rafraichirAlertes, planPersonnel, remplacerPlan } from "../app.js";
import { rendreChampsPlacements, remplirProfil, apresSaisieProfil } from "../vues/profil.js";
// ---------------------------------------------------------------- export / import des données (.json)
let importEnAttente = null;
// `format` de l'export = version du schéma du profil (VERSION_SCHEMA_PROFIL) ; absent ou illisible : version courante
function versionImport(data) { return Number.isInteger(data?.format) ? { version: data.format } : {}; }
/** Date du dernier export de ce profil, sous les boutons de « Tes données ». */
export function rendreEtatSauvegarde() {
  const el = $("#etat-sauvegarde"), s = etat.partage || etat.db ? null : suivreSauvegarde();
  el.hidden = !s;
  if (s) el.textContent = s.derniere ? `Dernière sauvegarde de ce profil : ${new Date(s.derniere).toLocaleDateString("fr-FR", { day: "numeric", month: "long", year: "numeric" })}.` : "Ce profil n'a encore jamais été sauvegardé dans un fichier.";
}
/** Télécharge le fichier de sauvegarde ; retourne null, ou la raison de l'échec. */
export async function exporterDonnees() {
  // Scénario partagé : on n'exporte que lui, jamais les relevés ni les scénarios du profil enregistré
  const { suivi } = etat.partage ? { suivi: null } : suiviCourant();
  const nom = etat.partage ? "scenario-partage" : docCourant()?.nom ?? (proches.courant.col === "exemple" ? "exemple" : "profil");
  const data = { app: "plan-patrimoine", format: 2, exporteLe: new Date().toISOString(), nom, profil: clone(etat.profil), suivi: suivi ? clone(suivi) : null, scenarios: etat.partage ? [] : scenariosGardes(), ...(planPersonnel() ? { plan: planPersonnel() } : {}) };
  const d = new Date(), fichier = `plan-patrimoine-${slug(nom)}-${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}.json`;
  const blob = new Blob([JSON.stringify(data, null, 2)], { type: "application/json" });
  try {
    await telechargerFichier(fichier, blob);
    $("#msg-donnees").textContent = `Fichier « ${fichier} » prêt (${(data.suivi?.releves ?? []).length} relevé(s)).`;
    confirmer("Sauvegarde téléchargée");
    if (!etat.partage && !etat.simulation) { noterSauvegarde(d); rendreEtatSauvegarde(); rafraichirAlertes(); }
    return null;
  } catch (e) { return ($("#msg-donnees").textContent = e?.code === "dismissed" || e?.code === "declined" ? "Export annulé." : `Export impossible (${e?.code ?? e?.message ?? "erreur"}).`); }
}
// Suivi d'un fichier importé : un objet dont les relevés, s'il y en a, forment un tableau d'objets datés d'un mois lisible ; sinon il est ignoré
function suiviImportable(suivi) {
  const objet = (x) => !!x && typeof x === "object" && !Array.isArray(x);
  return objet(suivi) && (suivi.releves === undefined || (Array.isArray(suivi.releves) && suivi.releves.every((r) => objet(r) && lireMois(r.date) !== null)));
}
// Plan personnalisé d'un fichier importé, ou null (fichier ancien, plan par défaut, plan illisible)
const planImportable = (data) => { const p = data?.plan?.plan; return p && typeof p === "object" && !Array.isArray(p) && !etat.db ? p : null; };
export function monterDonnees() {
  $("#btn-export-json").addEventListener("click", () => exporterDonnees());
  $("#btn-import-json").addEventListener("click", () => $("#fichier-import").click());
  $("#fichier-import").addEventListener("change", async (e) => {
    const f = e.target.files?.[0]; e.target.value = "";
    if (!f) return;
    if (etat.partage || etat.simulation) retourMonProfil(); // l'import vise toujours le profil enregistré, pas un scénario temporaire
    try {
      const data = JSON.parse(await f.text());
      if (data?.app !== "plan-patrimoine" || !data.profil || typeof data.profil !== "object") throw new Error("ce fichier ne vient pas de Plan Patrimoine");
      importEnAttente = data;
      const nCorr = validerProfil(data.profil, versionImport(data)).corrections.length, sC = nCorr > 1 ? "s" : "";
      const exporteLe = new Date(data.exporteLe), dateExport = Number.isNaN(exporteLe.getTime()) ? "à une date inconnue" : `le ${exporteLe.toLocaleDateString("fr-FR")}`;
      const suiviIllisible = data.suivi != null && !suiviImportable(data.suivi);
      const nReleves = suiviIllisible ? 0 : (data.suivi?.releves?.length ?? 0);
      $("#msg-donnees").innerHTML = `Fichier de « ${echapper(String(data.nom ?? "profil"))} », exporté ${dateExport} : ${nReleves} relevé(s).${suiviIllisible ? " Son Suivi est illisible : il sera ignoré." : ""}${nCorr ? ` ${nCorr} champ${sC} invalide${sC} y ser${nCorr > 1 ? "ont" : "a"} corrigé${sC}.` : ""} Il remplacera le profil affiché${proches.courant.col === "exemple" ? " (l'Exemple, sans rien enregistrer)" : ""} et ses relevés. ${planImportable(data) ? `<label class="coche"><input type="checkbox" id="import-plan"> Ce fichier contient aussi des réglages du plan : remplacer les miens par les siens</label> ` : ""}<button type="button" class="principal" id="btn-import-ok">Remplacer par ce fichier</button> <button type="button" class="lien" id="btn-import-annuler">Annuler</button>`;
    } catch (err) { importEnAttente = null; $("#msg-donnees").textContent = `Import impossible : ${err.message}.`; }
  });
  $("#msg-donnees").addEventListener("click", async (e) => {
    if (e.target.id === "btn-import-annuler") { importEnAttente = null; $("#msg-donnees").textContent = "Import annulé."; return; }
    if (e.target.id !== "btn-import-ok" || !importEnAttente) return;
    const data = importEnAttente, avecPlan = !!$("#import-plan")?.checked; importEnAttente = null;
    const entree = entrerProfil(data.profil, versionImport(data));
    // Export ancien : âge d'aujourd'hui, compté depuis sa saisie ou, à défaut, depuis la date de l'export
    const { profil: importe, changements } = proches.courant.col === "exemple" ? { profil: entree.profil, changements: [] } : vieillirProfil(entree.profil, new Date(), data.exporteLe);
    etat.profil = importe;
    memo.set("profil-v2", etat.profil);
    signalerCorrections(entree.corrections); signalerAges(changements);
    if (Array.isArray(data.scenarios)) garderScenarios(data.scenarios.slice(0, 3));
    else if (data.scenarioA) garderScenarios([data.scenarioA]);
    let echecSuivi = null;
    if (data.suivi && suiviImportable(data.suivi)) {
      const { test, doc: d } = suiviCourant();
      try { if (test) suivisTest.set(cle(proches.courant), lireSuivi(clone(data.suivi))); else await ecrireSuivi(d, lireSuivi(clone(data.suivi))); }
      catch (err) { console.error(err); echecSuivi = err?.code ?? "erreur"; }
    }
    const echecPlan = avecPlan && !remplacerPlan(planImportable(data));
    noterSauvegarde(new Date(data.exporteLe)); // le fichier importé est une sauvegarde
    rendreChampsPlacements(); remplirProfil(); apresSaisieProfil(); rendreEtatSauvegarde();
    if (!echecSuivi && !echecPlan) confirmer("Données importées");
    $("#msg-donnees").textContent = echecSuivi ? `Profil et scénarios importés, mais pas les relevés : enregistrement impossible (${echecSuivi}). Libère de la place dans ce navigateur, puis recommence l'import.` : echecPlan ? "Profil, relevés et scénarios importés, mais pas les réglages du plan : enregistrement impossible. Libère de la place dans ce navigateur, puis recommence l'import."
      : `Données importées : profil, relevés et scénarios remplacés${avecPlan ? ", réglages du plan aussi" : planImportable(data) ? ". Tes réglages du plan n'ont pas changé" : ""}.`;
  });

}
