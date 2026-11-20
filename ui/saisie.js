// Saisie des champs numériques : bornes et messages en ligne (Profil, Réglages, simulateurs des vues).
// Aucun effet de bord au niveau du module : la garde globale est posée par monterSaisie(), appelée une fois par app.js.
import { marquerChamp, verifierChamp, verifierNombre } from "./commun.js";

// Erreur de saisie en cours par champ numérique ({ message, differe }) : la valeur refusée n'est écrite ni dans le profil ni dans le plan.
// differe : minimum non atteint par un nombre positif, signalé seulement en quittant le champ (« 4 » quand on tape « 45 »).
const erreursSaisie = new WeakMap();
export function erreurSaisie(el) { return erreursSaisie.get(el); }
export function oublierErreurSaisie(el) { erreursSaisie.delete(el); }

// saisie illisible : le navigateur renvoie "" avec validity.badInput
export function brutDe(el) { return el.validity?.badInput ? NaN : el.value; }
export function uniteDe(el) { return el.closest(".saisie")?.querySelector(":scope > span")?.textContent.trim() ?? ""; }
export function bornesDe(el) { return { min: el.min === "" ? -Infinity : Number(el.min), max: el.max === "" ? Infinity : Number(el.max) }; }
// Mémorise le résultat de verifierNombre / verifierChamp et l'affiche ; renvoie la valeur à écrire, ou undefined si la saisie est refusée
export function saisieNumerique(el, r) {
  if (!el) return r.ok ? r.valeur : undefined;
  if (r.ok) erreursSaisie.delete(el); else erreursSaisie.set(el, { message: r.message, differe: r.differe });
  marquerChamp(el, r.ok || r.differe ? "" : r.message);
  return r.ok ? r.valeur : undefined;
}
// Lecture validée d'un champ numérique (Profil, vues) : valeur à écrire, ou undefined si la saisie est refusée (message sous le champ).
// chemin : bornes du schéma du profil ; sinon attributs min / max du champ. vide : valeur d'un champ vidé (défaut : null si placeholder, sinon 0).
export function lireSaisieNumerique(el, { chemin, vide } = {}) {
  const options = { unite: uniteDe(el), vide: vide !== undefined ? vide : el.placeholder ? null : 0 };
  return saisieNumerique(el, chemin ? verifierChamp(chemin, brutDe(el), options) : verifierNombre(brutDe(el), bornesDe(el), options));
}
// Garde de tous les champs numériques, en phase de capture (avant tout écouteur de l'app ou des vues) : une saisie hors des
// attributs min / max ou illisible est signalée et l'événement arrêté, donc aucun gestionnaire (Profil, Réglages, simulateurs
// des vues) ne la lit ni ne recalcule avec. Une saisie valide continue vers son gestionnaire, qui peut être plus strict
// (schéma du profil : nombre entier…). « change » (champ quitté) affiche aussi les erreurs différées.
function garderSaisieNumerique(e) {
  const el = e.target;
  if (!(el instanceof HTMLInputElement) || el.type !== "number") return;
  const r = verifierNombre(brutDe(el), bornesDe(el), { unite: uniteDe(el) });
  if (r.ok) {
    if (erreursSaisie.has(el)) saisieNumerique(el, r);
    return;
  }
  saisieNumerique(el, e.type === "change" ? { ...r, differe: false } : r);
  e.stopImmediatePropagation();
}
// Valeur d'un champ numérique relu dans le DOM par un simulateur : null si vide ou refusé (même règle que la garde)
export function valeurSaisie(el) {
  if (!el || el.value === "") return null;
  const r = verifierNombre(brutDe(el), bornesDe(el), { vide: null });
  return r.ok ? r.valeur : null;
}
export function monterSaisie() {
  document.addEventListener("input", garderSaisieNumerique, true);
  document.addEventListener("change", garderSaisieNumerique, true);
}
