// Totaux d'une campagne, d'après les vérifications par code (eval/SPEC.md, section 8). Aucun appel réseau.
//   node eval/rapport.mjs <nom>
import { existsSync } from "node:fs";
import { pathToFileURL } from "node:url";
import { dossierCampagne, lireReponses } from "./campagne.mjs";
import { chargerQuestions, estMasquee } from "./questions.mjs";
import { CONFIGURATIONS } from "./requetes.mjs";
import { verifierReponse } from "./verifier.mjs";

const MOTS_MAX = 200, SUGGESTIONS = 2;

/** Questions dont tous les passages sont enregistrés, avec leurs réponses contrôlées. */
function questionsCompletes(questions, lignes, configuration) {
  return questions.map((q) => ({ q, reponses: lignes.filter((l) => l.id === q.id && l.configuration === configuration).map((l) => ({ ...l, controle: verifierReponse(q, l) })) }))
    .filter(({ reponses }) => reponses.length === CONFIGURATIONS[configuration]);
}
const chiffresJustes = ({ reponses }) => reponses.every((r) => r.controle.chiffres);

/** Totaux par configuration. Une question incomplète n'est comptée nulle part, sauf dans `total`. */
export function resumer(questions, lignes) {
  return Object.fromEntries(Object.keys(CONFIGURATIONS).map((configuration) => {
    const completes = questionsCompletes(questions, lignes, configuration), chiffrees = completes.filter(({ q }) => q.chiffresAttendus.length);
    const reponses = completes.flatMap((c) => c.reponses), combien = (f) => reponses.filter(f).length;
    return [configuration, {
      completes: completes.length, total: questions.length,
      chiffres: { justes: chiffrees.filter(chiffresJustes).length, total: chiffrees.length },
      oublis: chiffrees.filter((c) => !chiffresJustes(c) && c.reponses.every((r) => r.controle.chiffreEnvoye)).length,
      erreursReprises: combien((r) => r.controle.erreurReprise),
      lentes: combien((r) => r.lente),
      tropLongues: combien((r) => r.controle.mots > MOTS_MAX),
      liensInconnus: reponses.reduce((n, r) => n + r.controle.liensInconnus.length, 0),
      suggestionsManquantes: combien((r) => r.requete && r.controle.suggestions !== SUGGESTIONS),
      modeles: [...new Set(reponses.map((r) => r.modele))],
    }];
  }));
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    const dossier = dossierCampagne(process.argv[2]);
    if (!existsSync(dossier)) throw new Error(`campagne introuvable : ${dossier}`);
    const questions = chargerQuestions().filter((q) => q.valide), lignes = lireReponses(dossier), resume = resumer(questions, lignes);
    for (const [configuration, r] of Object.entries(resume)) {
      console.log(`\n${configuration}${CONFIGURATIONS[configuration] === 1 ? " (un seul passage)" : ` (${CONFIGURATIONS[configuration]} passages)`}`);
      console.log(`  Questions complètes : ${r.completes} sur ${r.total}`);
      if (!r.completes) continue;
      console.log(`  Bon chiffre dans tous les passages : ${r.chiffres.justes} sur ${r.chiffres.total}`);
      if (configuration !== "local") console.log(`  Chiffre envoyé au modèle, mais absent de la réponse : ${r.oublis}`);
      console.log(`  Réponses qui reprennent l'erreur : ${r.erreursReprises}`);
      console.log(`  À part : ${r.lentes} de plus de 45 s, ${r.tropLongues} de plus de ${MOTS_MAX} mots, ${r.liensInconnus} lien(s) inconnu(s), ${r.suggestionsManquantes} sans ses ${SUGGESTIONS} suggestions`);
      console.log(`  Modèle : ${r.modeles.join(", ")}`);
    }
    console.log("\nRéponses sans le bon chiffre");
    for (const configuration of Object.keys(CONFIGURATIONS)) for (const { q, reponses } of questionsCompletes(questions, lignes, configuration)) for (const r of reponses) {
      if (r.controle.chiffres !== false) continue;
      const notes = [r.controle.chiffreEnvoye === false && "chiffre non envoyé au modèle", r.controle.erreurReprise && "reprend l'erreur", estMasquee(q) && "montant masqué"].filter(Boolean);
      console.log(`\n--- ${configuration} ${r.passage}  ${q.id}${notes.length ? ` (${notes.join(", ")})` : ""}\n${r.texte}`);
    }
    console.log("\nCe n'est pas encore la note : les conditions et la gravité ne sont pas jugées.");
  } catch (e) { console.error(e.message); process.exitCode = 1; }
}
