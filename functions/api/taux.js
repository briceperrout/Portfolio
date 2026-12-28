// GET /api/taux : taux de change du jour de la BCE (1 EUR = x devise). Donnée publique, rien de l'utilisateur n'est transmis.
// Cloudflare Pages publie ce fichier comme une fonction (dossier functions/) : c'est la seule route /api du site public.
// worker.js sert la même adresse avec le même code ; serveur.py en porte l'équivalent local.
const URL_BCE = "https://www.ecb.europa.eu/stats/eurofxref/eurofxref-daily.xml";
const DEVISES_BCE = ["USD", "CAD", "CHF", "GBP"];

// Extrait date et taux (1 EUR = x devise) du XML quotidien de la BCE ; null si invalide.
export function analyserTauxBCE(xml) {
  if (typeof xml !== "string") return null;
  const d = /\btime\s*=\s*['"](\d{4})-(\d{2})-(\d{2})['"]/.exec(xml);
  if (!d) return null;
  const [, a, m, j] = d;
  const t = new Date(Date.UTC(+a, +m - 1, +j));
  if (t.getUTCFullYear() !== +a || t.getUTCMonth() !== +m - 1 || t.getUTCDate() !== +j) return null;
  const taux = {};
  for (const c of xml.matchAll(/<Cube\s+currency\s*=\s*['"]([A-Z]{3})['"]\s+rate\s*=\s*['"]([^'"]*)['"]\s*\/?>/g)) {
    const v = Number(c[2]);
    if (DEVISES_BCE.includes(c[1]) && Number.isFinite(v) && v > 0) taux[c[1]] = v;
  }
  if (!Object.keys(taux).length) return null;
  return { date: `${a}-${m}-${j}`, source: "BCE", base: "EUR", taux };
}

/** Taux du jour, ou null (BCE injoignable, réponse illisible). */
export async function lireTauxBCE() {
  const ctrl = new AbortController();
  const minuteur = setTimeout(() => ctrl.abort(), 5000);
  try {
    const rep = await fetch(URL_BCE, { signal: ctrl.signal, headers: { "User-Agent": "PlanPatrimoine/1.0" }, cf: { cacheTtl: 21600, cacheEverything: true } });
    return rep.ok ? analyserTauxBCE(await rep.text()) : null;
  } catch { return null; } finally { clearTimeout(minuteur); }
}

export async function onRequestGet() {
  const donnees = await lireTauxBCE();
  return new Response(JSON.stringify(donnees ?? { erreur: "taux indisponibles" }), {
    status: donnees ? 200 : 502,
    headers: { "Content-Type": "application/json; charset=utf-8", "Cache-Control": donnees ? "public, max-age=21600" : "no-store", "X-Content-Type-Options": "nosniff" },
  });
}
