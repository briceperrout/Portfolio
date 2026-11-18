// Corpus d'anonymisation (test_anonymisation.json) rejoué sur les deux lignes de défense JavaScript :
//   - le navigateur (assistant.js), première ligne : rien ne doit partir en clair vers /api/chat ;
//   - le Worker de production (worker.js), mode strict.
// Le serveur local (serveur.py) rejoue le même corpus dans test_routage.py (classe CorpusAnonymisation).
// Sans dépendance : `node test_anonymisation.mjs` (ou `node --test test_*.mjs`).

import { readFileSync } from "node:fs";
import { execFileSync } from "node:child_process";
import { tokeniserMontants } from "./assistant.js";
import { sanitiserTexte } from "./worker.js";
import { anonymiser } from "./anonymisation.js";

export const resultats = { ok: 0, echecs: [] };
function verifier(condition, message) {
  if (condition) resultats.ok++;
  else resultats.echecs.push(message);
}

const CORPUS = JSON.parse(readFileSync(new URL("./test_anonymisation.json", import.meta.url), "utf8"));

// Cas encore non couverts, par ligne de défense : la liste se vide à chaque étape du chantier, jusqu'à disparaître.
const A_CORRIGER = {
  client: new Set(["montant-nu", "montant-espace-livret", "montant-net", "montant-k", "montant-eur", "montant-symbole-avant", "montant-meur", "montant-millions", "montant-par-mois", "montant-mensuel", "montant-insecable", "montant-forme-annee", "montant-keur", "montant-milliard", "montant-dollars", "montant-chf", "montant-negatif", "nom-femme", "nom-mari", "nom-civilite", "nom-presentation", "nom-enfant", "nom-majuscules", "adresse-rue", "adresse-avenue", "naissance-numerique", "naissance-texte", "date-complete-19xx", "email", "telephone", "telephone-international", "carte", "numero-fiscal", "iban-minuscules", "iban-colle", "etab-bourse-direct", "etab-yuh-swissquote", "etab-axa-amundi", "etab-lydia-qonto", "etab-ramify-goodvest", "etab-natixis-allianz", "etab-historiques", "etab-apostrophe-courbe", "etab-sans-accent"]),
  worker: new Set(["montant-nu", "montant-espace-livret", "montant-net", "montant-k", "montant-eur", "montant-symbole-avant", "montant-meur", "montant-millions", "montant-par-mois", "montant-mensuel", "montant-insecable", "montant-forme-annee", "montant-keur", "montant-milliard", "montant-dollars", "montant-chf", "montant-negatif", "nom-femme", "nom-mari", "nom-civilite", "nom-presentation", "nom-enfant", "nom-majuscules", "adresse-rue", "adresse-avenue", "naissance-numerique", "naissance-texte", "date-complete-19xx", "iban-minuscules", "etab-bourse-direct", "etab-yuh-swissquote", "etab-axa-amundi", "etab-lydia-qonto", "etab-ramify-goodvest", "etab-natixis-allianz", "etab-sans-accent", "neutre-compte-boursier"]),
};

const LIGNES = {
  client: (t) => tokeniserMontants(t, {}),
  worker: (t) => sanitiserTexte(t, true)[0],
};

/** Vrai si la sortie respecte le cas : phrase neutre inchangée, ou aucune des fuites listées (casse ignorée). */
export function casRespecte(cas, sortie) {
  if (cas.neutre) return sortie === cas.texte;
  const s = sortie.toLowerCase();
  return cas.fuites.every((f) => !s.includes(f.toLowerCase()));
}

const ids = new Set();
for (const cas of CORPUS.cas) {
  verifier(!ids.has(cas.id) && typeof cas.texte === "string" && (cas.neutre === true || cas.fuites?.length > 0), `corpus : cas mal formé ou en double (${cas.id})`);
  ids.add(cas.id);
}
verifier(CORPUS.cas.length >= 40, `corpus : au moins 40 cas (${CORPUS.cas.length})`);
verifier(CORPUS.cas.some((c) => c.neutre) && CORPUS.cas.some((c) => !c.neutre), "corpus : fuites et phrases neutres");

const bilan = {};
for (const [ligne, anonymiser] of Object.entries(LIGNES)) {
  for (const id of A_CORRIGER[ligne]) verifier(ids.has(id), `${ligne} : « ${id} » listé à corriger mais absent du corpus`);
  let echecs = 0;
  for (const cas of CORPUS.cas) {
    const sortie = anonymiser(cas.texte);
    const ok = casRespecte(cas, sortie);
    if (!ok) echecs++;
    if (A_CORRIGER[ligne].has(cas.id)) { verifier(!ok, `${ligne} : [${cas.id}] passe désormais, retire-le de A_CORRIGER`); continue; }
    verifier(ok, `${ligne} : ${cas.neutre ? "phrase neutre modifiée" : "fuite"} [${cas.id}] « ${cas.texte} » → « ${sortie} »`);
  }
  bilan[ligne] = echecs;
}

// ---------------------------------------------------------------- concordance JavaScript ↔ Python (serveur.py)
// Mêmes règles (anonymisation.json), deux moteurs : sorties identiques, strict ou non, sur le corpus, ses limites
// et toutes les paires de phrases du corpus (≈ 6 000 textes).
{
  const lire = (f) => readFileSync(new URL(f, import.meta.url), "utf8");
  const phrases = [...CORPUS.cas.map((c) => c.texte), ...CORPUS.limites.map((l) => l.texte)];
  const textes = [...phrases, ...phrases.flatMap((a) => phrases.map((b) => `${a} ; ${b}`)), "\uE000 caractère privé 1 500 €", ""];
  const script = "import sys, json; sys.path.insert(0, '.'); import serveur\n" +
    "t = json.load(sys.stdin)\n" +
    "print(json.dumps([[list(serveur.sanitiser_texte(x, True)), list(serveur.sanitiser_texte(x, False))] for x in t]))";
  let python = null;
  try {
    python = JSON.parse(execFileSync("python3", ["-c", script], { input: JSON.stringify(textes), cwd: new URL(".", import.meta.url).pathname, maxBuffer: 64 * 1024 * 1024 }).toString());
  } catch (e) { verifier(false, `concordance : python3 indisponible ou serveur.py en erreur (${e.message.split("\n")[0]})`); }
  if (python) {
    const ecarts = [];
    textes.forEach((x, i) => {
      for (const [k, strict] of [[0, true], [1, false]]) {
        const js = anonymiser(x, { strict });
        if (js.texte !== python[i][k][0] || js.masques !== python[i][k][1]) ecarts.push(`${strict ? "strict" : "non strict"} « ${x} » : JS « ${js.texte} » (${js.masques}) ≠ Python « ${python[i][k][0]} » (${python[i][k][1]})`);
      }
    });
    verifier(ecarts.length === 0, `concordance JS ↔ Python sur ${textes.length} textes : ${ecarts.length} écart(s)\n   ${ecarts.slice(0, 5).join("\n   ")}`);
  }
  // Source unique : ni worker.js ni serveur.py ne recopient la liste des établissements ou un motif.
  for (const f of ["worker.js", "serveur.py", "assistant.js"]) {
    const code = lire(f);
    verifier(!/Trade Republic|Boursorama|Interactive Brokers/.test(code), `source unique : ${f} ne recopie pas la liste des établissements`);
  }
  verifier(lire("worker.js").includes('from "./anonymisation.js"'), "source unique : worker.js importe anonymisation.js");
}

if (typeof process !== "undefined" && process.argv?.[1]?.endsWith("test_anonymisation.mjs")) {
  const n = CORPUS.cas.length;
  for (const [ligne, e] of Object.entries(bilan)) console.log(`anonymisation ${ligne} : ${n - e}/${n} cas respectés (${Math.round((100 * (n - e)) / n)} %)`);
  console.log(`${resultats.ok} vérifications réussies, ${resultats.echecs.length} échec(s)`);
  for (const e of resultats.echecs) console.error(" ✗", e);
  if (resultats.echecs.length) process.exitCode = 1;
}
