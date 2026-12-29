// Petit vérificateur commun aux tests écrits en scripts : il compte, liste les échecs et rend le code de sortie.
export const resultats = { ok: 0, echecs: /** @type {string[]} */ ([]) };
export function verifier(condition, message) {
  if (condition) resultats.ok++;
  else resultats.echecs.push(message);
}
export const egal = (a, b, message) => verifier(JSON.stringify(a) === JSON.stringify(b), `${message} — obtenu ${JSON.stringify(a)}, attendu ${JSON.stringify(b)}`);
/** À appeler en dernier : une ligne de bilan, le détail des échecs, code de sortie 1 s'il y en a. */
export function bilan() {
  console.log(`${resultats.ok} vérifications réussies, ${resultats.echecs.length} échec(s)`);
  for (const e of resultats.echecs) console.error(" ✗", e);
  if (resultats.echecs.length) process.exitCode = 1;
}
