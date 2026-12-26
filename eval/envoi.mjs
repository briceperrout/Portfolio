// Envoi d'une question au serveur local, qui seul détient la clé (eval/SPEC.md, section 7).
import { performance } from "node:perf_hooks";

const HOTES_LOCAUX = new Set(["localhost", "127.0.0.1", "[::1]"]);

/** Flux { modele } { delta }… { fin } de serveur.py, lu en entier. */
function lireFlux(brut) {
  let texte = "", modele = null, fin = null;
  for (const bloc of brut.split("\n\n")) {
    if (!bloc.startsWith("data:")) continue;
    let ev;
    try { ev = JSON.parse(bloc.slice(5)); } catch { continue; } // dernier morceau d'un flux coupé
    if (ev.erreur) return { ok: false, code: ev.erreur };
    if (ev.delta) texte += ev.delta;
    if (ev.modele) modele = ev.modele;
    if (ev.fin) fin = ev;
  }
  if (!fin || fin.interrompu) return { ok: false, code: "coupee" };
  return texte.trim() ? { ok: true, texte, modele } : { ok: false, code: "vide" };
}

/**
 * Envoie une requête à /api/chat.
 * @returns {Promise<{ ok: true, texte: string, modele: string, duree: number } | { ok: false, code: string, duree: number }>}
 */
export async function envoyer(base, requete, { delaiMax = 180000 } = {}) {
  if (!HOTES_LOCAUX.has(new URL(base).hostname)) throw new Error(`l'évaluation n'envoie que vers un serveur local : ${base}`);
  const debut = performance.now(), signal = AbortSignal.timeout(delaiMax);
  const rendre = (r) => ({ ...r, duree: Math.round(performance.now() - debut) });
  const echec = (code) => rendre({ ok: false, code: signal.aborted ? "delai" : code });
  let rep;
  try {
    rep = await fetch(new URL("/api/chat", base), { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(requete), signal, redirect: "error" });
  } catch { return echec("serveur"); }
  try {
    const brut = await rep.text();
    if (rep.ok) return rendre(lireFlux(brut));
    let code = `http_${rep.status}`;
    try { code = JSON.parse(brut).erreur || code; } catch { /* page d'erreur sans JSON */ }
    return rendre({ ok: false, code });
  } catch { return echec("coupee"); }
}
