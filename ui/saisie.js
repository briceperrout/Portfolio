// Saisie des champs numériques : bornes et messages en ligne (Profil, Réglages, simulateurs des vues).
// Aucun effet de bord au niveau du module : la garde globale est posée par monterSaisie(), appelée une fois par app.js.
import { MESSAGE_MOIS, lireMois, marquerChamp, verifierChamp, verifierNombre } from "./commun.js";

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
// Garde des champs de mois (data-mois), en phase de capture elle aussi. Safari sur Mac n'a pas de sélecteur : on y tape un texte libre.
// Pendant la frappe, rien n'est transmis tant que le mois n'est pas complet ; champ quitté : « 03/2012 » devient « 2012-03 », et un mois
// illisible est signalé sans être transmis (le profil garde la date d'avant). Ailleurs, le sélecteur ne donne que des mois valides ou "".
function garderSaisieMois(e) {
  const el = e.target;
  if (!(el instanceof HTMLInputElement) || !("mois" in el.dataset)) return;
  const mois = lireMois(el.value);
  if (el.value === "" || mois === el.value) { marquerChamp(el, ""); return; }
  if (e.type === "input") { e.stopImmediatePropagation(); return; }
  marquerChamp(el, mois ? "" : MESSAGE_MOIS);
  if (!mois) { e.stopImmediatePropagation(); return; }
  el.value = mois;
  el.dispatchEvent(new Event("input", { bubbles: true })); // les vues lisent « input »
}
// Valeur d'un champ numérique relu dans le DOM par un simulateur : null si vide ou refusé (même règle que la garde)
export function valeurSaisie(el) {
  if (!el || el.value === "") return null;
  const r = verifierNombre(brutDe(el), bornesDe(el), { vide: null });
  return r.ok ? r.valeur : null;
}
// Montants lisibles : hors saisie, « 25000 » s'affiche « 25 000 ». Le champ garde son nombre (type="number", bornes, clavier) ; la
// version avec espaces est posée sur .saisie (data-lu) et dessinée par le CSS à la place du texte du champ. L'accès à `value` est
// suivi champ par champ : un montant écrit par le code, sans événement, ne peut pas laisser un ancien nombre à l'écran.
const valeurNative = () => /** @type {PropertyDescriptor} */ (Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value"));
const lisible = (v) => (v !== "" && Math.abs(Number(v)) >= 1000 ? Number(v).toLocaleString("fr-FR", { maximumFractionDigits: 10 }) : "");
const suivis = new WeakSet();
function afficherLisible(el) {
  const boite = el.closest(".saisie"), t = lisible(valeurNative().get.call(el));
  if (!boite) return;
  if (t) boite.dataset.lu = t; else delete boite.dataset.lu;
}
function suivreMontants(racine) {
  for (const el of racine.querySelectorAll('.saisie > input[type="number"]')) {
    if (suivis.has(el) || !uniteDe(el).includes("€")) continue;
    suivis.add(el);
    const natif = valeurNative();
    Object.defineProperty(el, "value", { configurable: true, get() { return natif.get.call(this); }, set(v) { natif.set.call(this, v); afficherLisible(this); } });
    if (/^\d{4,}$/.test(el.placeholder)) el.placeholder = lisible(el.placeholder);
    afficherLisible(el);
  }
}
export function monterSaisie() {
  document.addEventListener("input", (e) => { if (e.target instanceof HTMLInputElement && suivis.has(e.target)) afficherLisible(e.target); }, true);
  suivreMontants(document);
  new MutationObserver((L) => { for (const m of L) for (const n of m.addedNodes) if (n instanceof Element) suivreMontants(n.parentElement ?? n); }).observe(document.body, { childList: true, subtree: true });
  document.addEventListener("input", garderSaisieNumerique, true);
  document.addEventListener("change", garderSaisieNumerique, true);
  document.addEventListener("input", garderSaisieMois, true);
  document.addEventListener("change", garderSaisieMois, true);
}
