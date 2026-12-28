// L'assistant trouve-t-il la bonne fiche ? Aucun appel réseau (eval/SPEC.md, section 8).
//   node eval/recherche.mjs
import { pathToFileURL } from "node:url";
import { rechercherSections } from "../assistant.js";
import { chargerQuestions } from "./questions.mjs";
import { contientChiffre } from "./verifier.mjs";

const compter = (valeurs) => { const v = valeurs.filter((x) => x !== null); return { trouves: v.filter(Boolean).length, total: v.length }; };

/**
 * Compare les extraits envoyés au modèle aux fiches et aux chiffres attendus.
 * `fiche` et `chiffre` valent null quand la question n'est pas concernée. Tous les chiffres attendus doivent être présents.
 */
export function mesurerRecherche(questions, rechercher = rechercherSections) {
  const lignes = questions.map((q) => {
    const extraits = rechercher(q.question), texte = extraits.map((e) => e.texte).join("\n");
    return {
      id: q.id,
      extraits: extraits.map((e) => `${e.fiche} / ${e.titre}`),
      fiche: q.fiches.length ? extraits.some((e) => q.fiches.includes(e.fiche)) : null,
      chiffre: q.fiches.length && q.chiffresAttendus.length ? q.chiffresAttendus.every((c) => contientChiffre(texte, c)) : null,
    };
  });
  const hors = lignes.filter((_, i) => questions[i].categorie === "hors-sujet");
  return {
    lignes, fiche: compter(lignes.map((l) => l.fiche)), chiffre: compter(lignes.map((l) => l.chiffre)),
    horsSujet: { avecExtraits: hors.filter((l) => l.extraits.length).length, total: hors.length },
  };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const questions = chargerQuestions(), m = mesurerRecherche(questions);
  const mot = (v) => (v === null ? "-" : v ? "oui" : "NON"), sur = (c) => `${c.trouves} sur ${c.total}`;
  const largeur = Math.max(...m.lignes.map((l) => l.id.length));
  console.log(`${"question".padEnd(largeur)}  fiche  chiffre  extraits envoyés au modèle`);
  for (const l of m.lignes) console.log(`${l.id.padEnd(largeur)}  ${mot(l.fiche).padEnd(5)}  ${mot(l.chiffre).padEnd(7)}  ${l.extraits.join(" | ") || "aucun"}`);
  console.log(`\nBonne fiche trouvée : ${sur(m.fiche)}`);
  console.log(`Chiffre attendu dans les extraits : ${sur(m.chiffre)}`);
  console.log(`Hors sujet recevant quand même des extraits : ${m.horsSujet.avecExtraits} sur ${m.horsSujet.total}`);
  const attente = questions.filter((q) => !q.valide).length;
  if (attente) console.log(`${attente} question(s) pas encore validée(s) : résultat provisoire.`);
}
