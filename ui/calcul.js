// Calculs lourds hors du fil principal : un Worker module (calcul-worker.js) par canal, créé au premier besoin et gardé ensuite.
// - Même canal, même clé : la promesse en cours est réutilisée (pas de calcul en double).
// - Même canal, autre clé (le profil a changé) : le Worker en cours est arrêté (terminate, seule façon d'interrompre une
//   boucle de tirages) et l'ancienne promesse est rejetée avec Error("annulé") ; un nouveau Worker prend la demande.
// - Sans Worker (navigateur ancien, échec de chargement, données non clonables) : repli sur le fil principal, avec le même
//   executerCalcul, donc le même résultat ; seule la fluidité change.
// Aucun DOM, aucun effet de bord au niveau module (testable dans Node avec une fabrique injectée).
import { executerCalcul } from "../projection.js";

const canaux = new Map(); // canal → { worker, cle, enCours: { id, promesse, rejeter } | null }
const fabriqueNavigateur = () => (typeof Worker === "function" ? new Worker(new URL("../calcul-worker.js", import.meta.url), { type: "module" }) : null);
let fabrique = fabriqueNavigateur;
let sansWorker = false;
let numero = 0;

// Tests : remplace la fabrique de Worker (null : défaut du navigateur) et oublie les canaux existants
export function definirFabriqueWorker(f) {
  for (const c of canaux.values()) c.worker?.terminate();
  canaux.clear();
  fabrique = f ?? fabriqueNavigateur;
  sansWorker = false;
}

function annuler(c) {
  const { rejeter } = c.enCours;
  c.worker?.terminate();
  c.worker = null;
  c.enCours = null;
  rejeter(new Error("annulé"));
}

// demande : { fn, args } (voir executerCalcul de projection.js) ; cle : chaîne qui identifie les données d'entrée
export function calculer(canal, cle, demande) {
  let c = canaux.get(canal);
  if (!c) canaux.set(canal, (c = { worker: null, cle: null, enCours: null }));
  if (c.enCours) {
    if (c.cle === cle) return c.enCours.promesse;
    annuler(c);
  }
  const id = ++numero;
  let resoudre, rejeter;
  const promesse = new Promise((ok, ko) => { resoudre = ok; rejeter = ko; });
  c.cle = cle;
  c.enCours = { id, promesse, rejeter };
  const actif = () => c.enCours?.id === id;
  const terminer = (fn, valeur) => { if (!actif()) return; c.enCours = null; fn(valeur); };
  const repli = () => setTimeout(() => {
    if (!actif()) return;
    let r;
    try { r = executerCalcul(demande); } catch (e) { terminer(rejeter, e); return; }
    terminer(resoudre, r);
  }, 0);

  if (!c.worker && !sansWorker) {
    try { c.worker = fabrique(); } catch { c.worker = null; }
    if (!c.worker) sansWorker = true;
  }
  const w = c.worker;
  if (!w) { repli(); return promesse; }
  w.onmessage = (e) => {
    const m = e.data ?? {};
    if (m.id !== id) return;
    if (m.erreur != null) terminer(rejeter, new Error(m.erreur));
    else terminer(resoudre, m.resultat);
  };
  // Worker inutilisable (module introuvable, erreur au chargement) : repli synchrone, et plus de Worker pour la session
  w.onerror = (e) => {
    e?.preventDefault?.();
    if (!actif()) return;
    w.terminate();
    c.worker = null;
    sansWorker = true;
    repli();
  };
  w.onmessageerror = () => repli();
  try { w.postMessage({ id, demande }); }
  catch { repli(); } // données non clonables : calcul sur le fil principal, le Worker reste utilisable
  return promesse;
}
