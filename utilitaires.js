// @ts-check
// Utilitaires de texte purs, sans DOM, partagés par app.js, assistant.js, lexique.js et moteur.js.
/** @type {Readonly<Record<string, string>>} */
const ENTITES_HTML = { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" };
/** @param {unknown} s */
export function echapper(s) {
  return String(s).replace(/[&<>"']/g, (c) => ENTITES_HTML[c]);
}
/** Première phrase d'un texte : ponctuation suivie d'une majuscule, hors parenthèses. @param {string} t */
export function premierePhrase(t) {
  for (const m of t.matchAll(/[.!?](?=\s+[«A-ZÀ-Ý])/g)) {
    const debut = t.slice(0, m.index + 1);
    if (debut.split("(").length === debut.split(")").length) return debut;
  }
  return t;
}
/**
 * Une piste à étudier, découpée pour l'affichage : titre (avant « : »), première phrase, énumération éventuelle, et le reste.
 * Le texte n'est pas modifié (sauf la majuscule de la première phrase) : tout reste affichable.
 * @param {string} texte
 */
export function decouperPiste(texte) {
  const debut = premierePhrase(texte), reste = texte.slice(debut.length).trim();
  const i = debut.indexOf(" : "), tete = i > 0 ? debut.slice(0, i) : "";
  const titre = tete && tete.length <= 60 && tete.split("(").length === tete.split(")").length ? tete : "";
  const corps = titre ? debut.slice(i + 3) : debut;
  const L = corps.split(" ; "), points = L.length >= 3 ? L.map((x) => x.replace(/\.$/, "")) : [];
  return { titre, phrase: points.length ? "" : corps.charAt(0).toUpperCase() + corps.slice(1), points, reste };
}
/** @param {string} s */
export function echapperRegex(s) {
  return s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

// Arrondi « lisible » d'un capital pour les débutants (évite la fausse précision) : dizaine sous 1 000, centaine sous
// 100 000, millier sous 1 million, dizaine de milliers au-delà. Le signe est conservé.
/** @param {number} v */
export function arrondiLisible(v) {
  if (!Number.isFinite(v)) return v;
  const a = Math.abs(v);
  const pas = a < 1000 ? 10 : a < 100000 ? 100 : a < 1000000 ? 1000 : 10000;
  const r = Math.round(a / pas) * pas;
  return v < 0 ? -r : r;
}
const FORMAT_EUR_ARRONDI = new Intl.NumberFormat("fr-FR", { style: "currency", currency: "EUR", maximumFractionDigits: 0 });
/** @param {number} v */
export function eurArrondi(v) {
  return FORMAT_EUR_ARRONDI.format(arrondiLisible(v));
}
/**
 * Espaces insécables de la typographie française : « » : ; ! ? % € $ ≈ » ne se retrouvent jamais seuls en début de ligne.
 * Un seul espace à la fois : les suites d'espaces venues de la mise en forme du code restent réductibles.
 * @param {string} texte
 */
export const coller = (texte) => texte.replace(/« (?=\S|$)/g, "«\u00a0").replace(/≈ (?=\S|$)/g, "≈\u00a0").replace(/(^|\S) (?=[»:;!?%€$])/g, "$1\u00a0");

// Comme eurArrondi, précédé de « ≈ » sauf si l'arrondi vaut zéro (« ≈ 0 € » serait absurde).
/** @param {number} v */
export function eurEnviron(v) {
  return arrondiLisible(v) === 0 ? eurArrondi(0) : "≈ " + eurArrondi(v);
}

// Probabilités issues des tirages Monte-Carlo : une simulation n'est jamais une certitude, donc l'affichage
// est plafonné à « plus de 95 » (jamais « 100 chances sur 100 » ni « à coup sûr »). Seuil d'affichage, pas réglementaire.
export const PLAFOND_CHANCES = 95;
/** « N chances sur 100 » pour une probabilité 0..1, plafonnée à « plus de 95 chances sur 100 ».
 * @param {number} p */
export function formulerChances(p) {
  if (100 * p > PLAFOND_CHANCES) return `plus de ${PLAFOND_CHANCES} chances sur 100 (simulation, pas une garantie)`;
  const n = Math.round(100 * p);
  if (n <= 0) return p > 0 ? "moins d'une chance sur 100" : "0 chance sur 100";
  return `${n} ${n === 1 ? "chance" : "chances"} sur 100`;
}
/** Pourcentage d'une jauge de chances (« 87 % »), plafonné à « plus de 95 % ».
 * @param {number} p */
export function pourcentChances(p) {
  return 100 * p > PLAFOND_CHANCES ? `plus de ${PLAFOND_CHANCES} %` : `${Math.round(100 * p)} %`;
}

// Avertissement global : pied de page de index.html (même texte, vérifié par test_js.mjs), bilan imprimé (recap.js)
export const AVERTISSEMENT = "Plan Patrimoine est un outil pédagogique de simulation, pas un conseil en investissement personnalisé. Les répartitions affichées sont des exemples calculés à partir d'hypothèses, pas des recommandations. Les performances passées ne préjugent pas des performances futures, et tout placement risqué peut entraîner une perte en capital.";
