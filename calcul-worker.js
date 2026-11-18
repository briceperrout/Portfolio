// Worker module des calculs lourds (tirages Monte-Carlo de projection.js), créé par ui/calcul.js avec
// new Worker(new URL("../calcul-worker.js", import.meta.url), { type: "module" }). Simple adaptateur : tout le calcul est
// dans executerCalcul (projection.js, pur). Seul module où un effet au niveau module est voulu : l'écoute des messages.
// Message reçu : { id, demande: { fn, args } } ; réponse : { id, resultat } ou { id, erreur }.
import { executerCalcul } from "./projection.js";

self.onmessage = (e) => {
  const { id, demande } = e.data ?? {};
  try { self.postMessage({ id, resultat: executerCalcul(demande) }); }
  catch (err) { self.postMessage({ id, erreur: String(err?.message ?? err) }); }
};
