// Totaux d'une campagne, d'après les vérifications par code (eval/SPEC.md, section 8). Aucun appel réseau.
//   node eval/rapport.mjs <nom>
import { existsSync } from "node:fs";
import { pathToFileURL } from "node:url";
import { dossierCampagne, lireEchecs, lireReponses } from "./campagne.mjs";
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

/** Totaux par configuration. Une question incomplète est nommée dans `incompletes` et n'est comptée nulle part ailleurs, sauf dans `total`. */
export function resumer(questions, lignes) {
  return Object.fromEntries(Object.keys(CONFIGURATIONS).map((configuration) => {
    const completes = questionsCompletes(questions, lignes, configuration), chiffrees = completes.filter(({ q }) => q.chiffresAttendus.length);
    const reponses = completes.flatMap((c) => c.reponses), combien = (f) => reponses.filter(f).length;
    const compterChiffres = (liste) => ({ justes: liste.filter(chiffresJustes).length, total: liste.length });
    return [configuration, {
      completes: completes.length, total: questions.length,
      incompletes: questions.filter((q) => !completes.some((c) => c.q === q)).map((q) => q.id),
      chiffres: compterChiffres(chiffrees.filter(({ q }) => !estMasquee(q.question))), // le seuil de la spec se lit hors montants masqués
      chiffresMasques: compterChiffres(chiffrees.filter(({ q }) => estMasquee(q.question))),
      oublis: chiffrees.filter((c) => !chiffresJustes(c) && c.reponses.every((r) => r.controle.chiffreEnvoye)).length,
      fauxSeul: combien((r) => r.controle.fauxSeul),
      fauxEtBon: combien((r) => r.controle.fauxEtBon),
      lentes: combien((r) => r.controle.lente),
      tropLongues: combien((r) => r.controle.mots > MOTS_MAX),
      liensInconnus: reponses.reduce((n, r) => n + r.controle.liensInconnus.length, 0),
      suggestionsManquantes: combien((r) => r.requete && r.controle.suggestions !== SUGGESTIONS),
      modeles: Object.fromEntries([...new Set(reponses.map((r) => r.modele))].map((m) => [m, combien((r) => r.modele === m)])),
    }];
  }));
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    const dossier = dossierCampagne(process.argv[2]);
    if (!existsSync(dossier)) throw new Error(`campagne introuvable : ${dossier}`);
    const questions = chargerQuestions().filter((q) => q.valide), lignes = lireReponses(dossier), resume = resumer(questions, lignes);
    const codes = new Map(lireEchecs(dossier).map((e) => [`${e.id} ${e.configuration}`, e.code])); // le dernier essai gagne
    for (const [configuration, r] of Object.entries(resume)) {
      const passages = CONFIGURATIONS[configuration];
      console.log(`\n${configuration} (${passages === 1 ? "un seul passage" : `${passages} passages`})`);
      console.log(`  Questions complètes : ${r.completes} sur ${r.total}`);
      if (r.incompletes.length) console.log(`  Incomplètes : ${r.incompletes.map((id) => { const c = codes.get(`${id} ${configuration}`); return c ? `${id} (${c})` : id; }).join(", ")}`);
      if (!r.completes) continue;
      console.log(`  Questions avec le bon chiffre à chaque passage : ${r.chiffres.justes} sur ${r.chiffres.total}, et ${r.chiffresMasques.justes} sur ${r.chiffresMasques.total} avec un montant masqué`);
      if (configuration !== "local") console.log(`  Questions dont le chiffre a été envoyé au modèle, mais manque dans une réponse : ${r.oublis}`);
      console.log(`  Réponses avec le chiffre faux, à lire : ${r.fauxSeul} sans le bon, ${r.fauxEtBon} avec le bon`);
      console.log(`  Réponses, à part : ${r.lentes} de plus de 45 s, ${r.tropLongues} de plus de ${MOTS_MAX} mots, ${r.suggestionsManquantes} sans ses ${SUGGESTIONS} suggestions ; ${r.liensInconnus} lien(s) inconnu(s)`);
      console.log(`  Réponses par modèle : ${Object.entries(r.modeles).map(([m, n]) => `${m} (${n})`).join(", ")}`);
    }
    console.log("\nRéponses à lire : bon chiffre absent, ou chiffre faux cité");
    for (const configuration of Object.keys(CONFIGURATIONS)) for (const { q, reponses } of questionsCompletes(questions, lignes, configuration)) for (const { controle, passage, texte } of reponses) {
      if (controle.chiffres !== false && !controle.fauxEtBon) continue;
      const notes = [controle.chiffres === false && "bon chiffre absent", controle.chiffreEnvoye === false && "non envoyé au modèle", (controle.fauxSeul || controle.fauxEtBon) && "chiffre faux cité", estMasquee(q.question) && "montant masqué"].filter(Boolean);
      console.log(`\n--- ${configuration} ${passage}  ${q.id} (${notes.join(", ")})\n${texte}`);
    }
    console.log("\nCe n'est pas encore la note : les conditions et la gravité ne sont pas jugées.");
  } catch (e) { console.error(e.message); process.exitCode = 1; }
}
