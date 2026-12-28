// Envoi d'une question au serveur local, qui seul détient la clé (eval/SPEC.md, section 7).
import { performance } from "node:perf_hooks";
import { setTimeout as dormir } from "node:timers/promises";

const HOTES_LOCAUX = new Set(["localhost", "127.0.0.1", "[::1]"]);
const ARRETS_IMMEDIATS = new Set(["serveur", "no_key", "openai_401", "origine_refusee"]);
const ECHECS_DE_SUITE = 3;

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

/**
 * Envois à la suite : une pause entre deux, un nouvel essai après une erreur passagère, puis `arret` quand insister ne sert à rien.
 * Le quota du jour n'est jamais redemandé ; à l'appelant de décider ce qu'il arrête.
 */
export function creerEnvoyeur({ base, pause }) {
  let commence = false, echecs = 0;
  const envoyerApres = async (requete, attente) => { if (commence) await dormir(attente); commence = true; return envoyer(base, requete); };
  const essayer = async (requete) => {
    const r = await envoyerApres(requete, pause);
    if (r.ok || r.code === "quota_journalier" || ARRETS_IMMEDIATS.has(r.code)) return r;
    return envoyerApres(requete, r.code === "trop_de_requetes" ? 24 * pause : pause);
  };
  return {
    arret: null,
    /** Une réponse refusée par `accepter` est redemandée une fois ; la seconde est rendue telle quelle. */
    async demander(requete, accepter = () => true) {
      let r = await essayer(requete);
      if (r.ok && !accepter(r.texte)) r = await essayer(requete);
      if (r.ok) echecs = 0;
      else if (ARRETS_IMMEDIATS.has(r.code)) this.arret = r.code;
      else if (r.code !== "quota_journalier" && ++echecs >= ECHECS_DE_SUITE) this.arret = `${echecs} questions de suite sans réponse (${r.code})`;
      return r;
    },
  };
}
