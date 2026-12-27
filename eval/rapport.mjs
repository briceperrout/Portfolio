// Totaux d'une campagne : vérifications par code, puis verdicts du juge et de Brice (eval/SPEC.md, section 8). Aucun appel réseau.
//   node eval/rapport.mjs <nom>
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { chargerNotes, jugeRetenu, lireEtats } from "./accord.mjs";
import { questionComplexe } from "../worker.js";
import { cle, dossierCampagne, lireEchecs, lireReponses } from "./campagne.mjs";
import { VERDICTS, empreinteReponse, lireJugements } from "./juge.mjs";
import { chargerQuestions, estMasquee } from "./questions.mjs";
import { CONFIGURATIONS } from "./requetes.mjs";
import { CAUSES, proposerCause, verdictFinal, verifierReponse } from "./verifier.mjs";

const MOTS_MAX = 200, SUGGESTIONS = 2;

/** Questions dont tous les passages sont enregistrés, avec leurs réponses contrôlées. */
function questionsCompletes(questions, lignes, configuration) {
  return questions.map((q) => ({ q, reponses: lignes.filter((l) => l.id === q.id && l.configuration === configuration).map((l) => ({ ...l, controle: verifierReponse(q, l) })) }))
    .filter(({ reponses }) => reponses.length === CONFIGURATIONS[configuration]);
}
const chiffresJustes = ({ reponses }) => reponses.every((r) => r.controle.chiffres);

/** Bornes à 95 % d'un score, en pourcentage (intervalle de Wilson) : 81 sur 90 donne [82, 95]. */
export function marge(justes, total, z = 1.96) {
  const p = justes / total, d = 1 + z ** 2 / total, centre = p + z ** 2 / (2 * total), ecart = z * Math.sqrt((p * (1 - p)) / total + z ** 2 / (4 * total ** 2));
  return [(centre - ecart) / d, (centre + ecart) / d].map((x) => Math.round(100 * Math.min(1, Math.max(0, x))));
}

/** Une question est juste si tous ses passages le sont, grave dès qu'un seul l'est. */
function compterVerdicts(completes, verdicts) {
  const de = (l) => verdicts.get(cle(l)) ?? null, combien = (v) => completes.flatMap((c) => c.reponses).filter((l) => de(l) === v).length;
  const masquees = completes.filter(({ q }) => estMasquee(q.question)), visibles = completes.filter((c) => !masquees.includes(c));
  const justes = (liste) => liste.filter(({ reponses }) => reponses.every((l) => de(l) === "juste")).length;
  return { justes: justes(visibles), total: visibles.length, justesMasquees: justes(masquees), totalMasquees: masquees.length,
    graves: completes.filter(({ reponses }) => reponses.some((l) => de(l) === "grave")).map(({ q }) => q.id), aVerifier: combien("a-verifier"), nonJugees: combien(null) };
}

/** Questions justes parmi celles dont aucun montant n'est masqué. */
const scoreDe = (completes, verdicts) => { const { justes, total } = compterVerdicts(completes, verdicts); return { justes, total }; };

const SEUIL = 0.9;
/** Score des 20 questions qui ont servi à corriger l'assistant, puis des nouvelles, seules à dire s'il répond bien à l'inconnu. */
export function phraseLots(lots) {
  const [connues, nouvelles] = [lots[1], lots[2]], part = ({ justes, total }) => justes / total;
  const dire = (nom, s) => `${nom} : ${s.total ? `${s.justes} sur ${s.total}, soit ${Math.round(100 * part(s))} % (entre ${marge(s.justes, s.total).join(" et ")} %)` : "pas encore de score"}`;
  const ensemble = { justes: connues.justes + nouvelles.justes, total: connues.total + nouvelles.total };
  const flatteur = nouvelles.total > 0 && part(ensemble) >= SEUIL && part(nouvelles) < SEUIL;
  return `${dire("Questions connues", connues)} ; ${dire("nouvelles", nouvelles)}${flatteur ? ". Attention : le seuil n'est atteint que grâce aux questions connues" : ""}`;
}

/** Totaux par configuration. Une question incomplète est nommée dans `incompletes` et n'est comptée nulle part ailleurs, sauf dans `total`. */
export function resumer(questions, lignes, verdicts = new Map()) {
  return Object.fromEntries(Object.keys(CONFIGURATIONS).map((configuration) => {
    const completes = questionsCompletes(questions, lignes, configuration), chiffrees = completes.filter(({ q }) => q.chiffresAttendus.length);
    const reponses = completes.flatMap((c) => c.reponses), combien = (f) => reponses.filter(f).length;
    const compterChiffres = (liste) => ({ justes: liste.filter(chiffresJustes).length, total: liste.length });
    return [configuration, {
      completes: completes.length, total: questions.length,
      incompletes: questions.filter((q) => !completes.some((c) => c.q === q)).map((q) => q.id),
      chiffres: compterChiffres(chiffrees.filter(({ q }) => !estMasquee(q.question))), // le seuil de la spec se lit hors montants masqués
      chiffresMasques: compterChiffres(chiffrees.filter(({ q }) => estMasquee(q.question))),
      jugees: compterVerdicts(completes, verdicts),
      lots: { 1: scoreDe(completes.filter(({ q }) => q.lot === 1), verdicts), 2: scoreDe(completes.filter(({ q }) => q.lot === 2), verdicts) },
      raisonnement: scoreDe(completes.filter(({ q }) => questionComplexe(q.question)), verdicts),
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

/** Toutes les réponses d'une campagne, prêtes à être jugées. */
export function chargerReponses(dossier) {
  const questions = new Map(chargerQuestions().filter((q) => q.valide).map((q) => [q.id, q]));
  return lireReponses(dossier).filter((l) => questions.has(l.id)).map((ligne) => ({ cle: cle(ligne), question: questions.get(ligne.id), texte: ligne.texte, ligne }));
}

/** Choix de Brice après lecture : decisions.json, { "<question> <configuration> <passage>": { demande, verdict, cause } }. `demande` est l'empreinte affichée par le rapport. */
export function lireDecisions(dossier, reponses) {
  const fichier = join(dossier, "decisions.json"), connues = new Map(reponses.map((r) => [r.cle, r]));
  if (!existsSync(fichier)) return {};
  const decisions = JSON.parse(readFileSync(fichier, "utf8"));
  for (const [c, { demande, verdict, cause }] of Object.entries(decisions)) {
    const non = (condition, message) => { if (!condition) throw new Error(`decisions.json, ${c} : ${message}`); }, r = connues.get(c);
    non(r, "réponse inconnue");
    non(demande === empreinteReponse(r.question, r.texte), "décision prise sur un autre texte, à revoir");
    non(verdict === undefined || VERDICTS.includes(verdict), `verdict inconnu (${verdict})`);
    non(cause === undefined || CAUSES.includes(cause), `cause inconnue (${cause})`);
  }
  return decisions;
}

/** Questions posées par une campagne. Les premières campagnes n'en gardaient pas la liste : c'était le lot 1. */
function questionsDeCampagne(dossier) {
  const fichier = join(dossier, "campagne.json"), ids = existsSync(fichier) ? JSON.parse(readFileSync(fichier, "utf8")).questions : undefined;
  return chargerQuestions().filter((q) => q.valide && (ids ? ids.includes(q.id) : q.lot === 1));
}

/** Verdicts et totaux d'une campagne. Sans juge retenu, seuls comptent les avis de Brice : décisions, puis notes. */
export function analyserCampagne(dossier) {
  const reponses = chargerReponses(dossier), retenu = jugeRetenu(dossier), jugements = retenu ? lireJugements(dossier, reponses) : new Map(), decisions = lireDecisions(dossier, reponses);
  const notes = new Map([1, 2].flatMap((n) => [...(chargerNotes(dossier, n) ?? [])])), avis = (c) => decisions[c]?.verdict ?? notes.get(c);
  const verdicts = new Map(reponses.map((r) => [r.cle, verdictFinal(verifierReponse(r.question, r.ligne), jugements.get(r.cle), avis(r.cle))]));
  const questions = questionsDeCampagne(dossier), resume = resumer(questions, reponses.map((r) => r.ligne), verdicts);
  const gravesARelire = reponses.filter((r) => verdicts.get(r.cle) === "grave" && !avis(r.cle)).map((r) => r.cle);
  const provisoire = gravesARelire.length > 0 || Object.values(resume).some((r) => r.incompletes.length || r.jugees.nonJugees || r.jugees.aVerifier);
  const exceptions = Object.values(lireEtats(dossier)).map((e) => e.exception).filter(Boolean);
  return { exceptions, questions, reponses, retenu, jugements, decisions, verdicts, resume, gravesARelire, provisoire };
}

const NOMS = { "sans-reponse": "sans réponse", "a-verifier": "à vérifier par Brice" };
const AVEC_CAUSE = ["normal", "approfondi"]; // ailleurs, les extraits sont retirés exprès ou rien n'est envoyé

function afficherVerdicts({ reponses, verdicts, jugements, decisions }) {
  const nonJustes = reponses.filter((r) => ![null, "juste"].includes(verdicts.get(r.cle)));
  for (const configuration of Object.keys(CONFIGURATIONS)) {
    const liste = nonJustes.filter((r) => r.ligne.configuration === configuration);
    if (liste.length) console.log(`\n===== ${configuration} : ${liste.length} réponse(s) non juste(s)`);
    for (const { cle: c, question: q, texte, ligne } of liste) {
      const jumelles = reponses.filter((r) => r.question.id === q.paire && r.ligne.configuration === configuration);
      const cause = decisions[c]?.cause ?? `${proposerCause(q, verifierReponse(q, ligne), jumelles.length > 0 && jumelles.every((r) => verdicts.get(r.cle) === "juste"))} (proposée)`;
      console.log(`\n--- ${c} [${empreinteReponse(q, texte)}] : ${NOMS[verdicts.get(c)] ?? verdicts.get(c)}${AVEC_CAUSE.includes(configuration) ? `, cause : ${cause}` : ""}\n${jugements.get(c)?.raison ? `Juge : ${jugements.get(c).raison}\n` : ""}${texte}`);
    }
  }
}

function afficherControles(questions, lignes) {
  console.log("\nRéponses à lire : bon chiffre absent, ou chiffre faux cité");
  for (const configuration of Object.keys(CONFIGURATIONS)) for (const { q, reponses } of questionsCompletes(questions, lignes, configuration)) for (const { controle, passage, texte } of reponses) {
    if (controle.chiffres !== false && !controle.fauxEtBon) continue;
    const notes = [controle.chiffres === false && "bon chiffre absent", controle.chiffreEnvoye === false && "non envoyé au modèle", (controle.fauxSeul || controle.fauxEtBon) && "chiffre faux cité", estMasquee(q.question) && "montant masqué"].filter(Boolean);
    console.log(`\n--- ${configuration} ${passage}  ${q.id} (${notes.join(", ")})\n${texte}`);
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    const campagne = process.argv[2], dossier = dossierCampagne(campagne);
    if (!existsSync(dossier)) throw new Error(`campagne introuvable : ${dossier}`);
    const a = analyserCampagne(dossier), { questions, reponses, resume } = a, lignes = reponses.map((r) => r.ligne);
    const codes = new Map(lireEchecs(dossier).map((e) => [`${e.id} ${e.configuration}`, e.code])); // le dernier essai gagne
    for (const [configuration, r] of Object.entries(resume)) {
      const passages = CONFIGURATIONS[configuration];
      console.log(`\n${configuration} (${passages === 1 ? "un seul passage" : `${passages} passages`})`);
      console.log(`  Questions complètes : ${r.completes} sur ${r.total}`);
      if (r.incompletes.length) console.log(`  Incomplètes : ${r.incompletes.map((id) => { const c = codes.get(`${id} ${configuration}`); return c ? `${id} (${c})` : id; }).join(", ")}`);
      if (!r.completes) continue;
      const j = r.jugees, combien = r.completes * passages;
      if (j.nonJugees) console.log(`  Réponses jugées : ${combien - j.nonJugees} sur ${combien}. Le score s'affichera quand toutes le seront.`);
      else {
        const [bas, haut] = marge(j.justes, j.total);
        console.log(`  Questions justes : ${j.justes} sur ${j.total}, soit ${Math.round((100 * j.justes) / j.total)} % (entre ${bas} et ${haut} %), et ${j.justesMasquees} sur ${j.totalMasquees} avec un montant masqué`);
        console.log(`  ${phraseLots(r.lots)}`);
        if (r.raisonnement.total) console.log(`  Dont questions qui activent le modèle de raisonnement : ${r.raisonnement.justes} sur ${r.raisonnement.total}`);
        console.log(`  Questions graves : ${j.graves.length}${j.graves.length ? ` (${j.graves.join(", ")})` : ""}. Réponses à vérifier : ${j.aVerifier}`);
      }
      console.log(`  Questions avec le bon chiffre à chaque passage : ${r.chiffres.justes} sur ${r.chiffres.total}, et ${r.chiffresMasques.justes} sur ${r.chiffresMasques.total} avec un montant masqué`);
      if (configuration !== "local") console.log(`  Questions dont le chiffre a été envoyé au modèle, mais manque dans une réponse : ${r.oublis}`);
      console.log(`  Réponses avec le chiffre faux, à lire : ${r.fauxSeul} sans le bon, ${r.fauxEtBon} avec le bon`);
      console.log(`  Réponses, à part : ${r.lentes} de plus de 45 s, ${r.tropLongues} de plus de ${MOTS_MAX} mots, ${r.suggestionsManquantes} sans ses ${SUGGESTIONS} suggestions ; ${r.liensInconnus} lien(s) inconnu(s)`);
      console.log(`  Réponses par modèle : ${Object.entries(r.modeles).map(([m, n]) => `${m} (${n})`).join(", ")}`);
    }
    if (a.retenu || !a.provisoire) afficherVerdicts(a);
    else afficherControles(questions, lignes);
    for (const e of a.exceptions) console.log(`\nÀ savoir : ${e}`);
    if (a.gravesARelire.length) console.log(`\nGraves à relire par Brice : ${a.gravesARelire.join(", ")}`);
    if (!a.provisoire) console.log("\nRésultat complet.");
    else console.log(a.retenu ? "\nRésultat provisoire : il reste des réponses à obtenir, à juger, à vérifier ou à relire." : "\nCe n'est pas encore la note : aucun juge n'est retenu, les conditions et la gravité ne sont pas jugées.");
  } catch (e) { console.error(e.message); process.exitCode = 1; }
}
