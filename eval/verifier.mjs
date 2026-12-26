// Vérifications par code d'une réponse de l'assistant (eval/SPEC.md, section 8).

const EN_LETTRES = ["un", "deux", "trois", "quatre", "cinq", "six", "sept", "huit", "neuf", "dix", "onze", "douze"];
const UNITES = { "€": "€", euro: "€", euros: "€", "%": "%", "pour cent": "%", an: "ans", ans: "ans", année: "ans", années: "ans", mois: "mois" };
// Nombre à la française (« 150 000 », « 18,6 ») ou durée en lettres, « k » facultatif, puis l'unité
const RE_CHIFFRE = new RegExp(`(?<![\\p{L}\\d.,])(?:(\\d{1,3}(?: \\d{3})+|\\d+)(?:[.,](\\d+))?|(?<!-|vingt et |ante et )(${EN_LETTRES.join("|")}|une)) ?(k ?(?=€|euro))?(€|%|(?:pour cent|euros?|années?|ans?|mois)(?!\\p{L}))`, "giu");

/** Chiffres avec leur unité trouvés dans un texte : [{ valeur, unite }]. */
export function lireChiffres(texte) {
  const propre = String(texte).normalize("NFC").replace(/\*\*/g, "").replace(/\s+/g, " "); // \s couvre les espaces insécables
  return [...propre.matchAll(RE_CHIFFRE)].map(([, entier, decimales, lettres, mille, unite]) => {
    const nombre = lettres ? Math.max(1, EN_LETTRES.indexOf(lettres.toLowerCase()) + 1) : Number(`${entier.replaceAll(" ", "")}.${decimales ?? 0}`);
    return { valeur: mille ? nombre * 1000 : nombre, unite: UNITES[unite.toLowerCase()] };
  });
}

/** Le texte contient-il ce chiffre, avec cette unité ? @param {{ valeur: number, unite: "€" | "%" | "ans" | "mois" }} attendu */
export const contientChiffre = (texte, attendu) => lireChiffres(texte).some((c) => c.unite === attendu.unite && Math.abs(c.valeur - attendu.valeur) < 1e-6);
