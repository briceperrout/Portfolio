// Corpus d'anonymisation (test_anonymisation.json) rejoué sur les deux lignes de défense JavaScript :
//   - le navigateur (assistant.js), première ligne : rien ne doit partir en clair vers /api/chat ;
//   - le Worker de production (worker.js), mode strict.
// Le serveur local (serveur.py) rejoue le même corpus dans test_routage.py (classe CorpusAnonymisation).
// Sans dépendance : `node test_anonymisation.mjs` (ou `node --test test_*.mjs`).

import { readFileSync } from "node:fs";
import { execFileSync } from "node:child_process";
import { anonymiserPourCloud, preparerRequeteCloud, resoudreJetons, resumerProfilPourLLM } from "./assistant.js";
import { analyser } from "./moteur.js";
import { PLAN } from "./plan.js";
import { PROFIL_EXEMPLE } from "./ui/commun.js";
import { sanitiserTexte, validerRequete } from "./worker.js";
import { anonymiser, chiffrerLettres } from "./anonymisation.js";

export const resultats = { ok: 0, echecs: [] };
function verifier(condition, message) {
  if (condition) resultats.ok++;
  else resultats.echecs.push(message);
}

const CORPUS = JSON.parse(readFileSync(new URL("./test_anonymisation.json", import.meta.url), "utf8"));

const LIGNES = {
  client: (t) => anonymiserPourCloud(t, {}).texte,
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
  let echecs = 0;
  for (const cas of CORPUS.cas) {
    const sortie = anonymiser(cas.texte);
    const ok = casRespecte(cas, sortie);
    if (!ok) echecs++;
    verifier(ok, `${ligne} : ${cas.neutre ? "phrase neutre modifiée" : "fuite"} [${cas.id}] « ${cas.texte} » → « ${sortie} »`);
  }
  bilan[ligne] = echecs;
}

// ---------------------------------------------------------------- montants en lettres
const LETTRES = [["trois cent mille euros", 300000], ["cent mille balles", 100000], ["quatre-vingt-dix mille €", 90000], ["un million d'euros", 1000000], ["quatre-vingts euros", 80],
  ["soixante et onze euros", 71], ["deux mille cinq cents euros", 2500], ["quatre cent vingt-quatre euros", 424], ["un million et demi d’euros", 1500000], ["3 mille euros", 3000],
  ["deux millions trois cent vingt et un mille quatre-vingt-dix-neuf euros", 2321099], ["mille euros", 1000], ["cent ".repeat(400) + "euros", 1e12]];
for (const [t, n] of LETTRES) verifier(chiffrerLettres(t) === `${n} euros`, `lettres : « ${t.slice(0, 80)} » → « ${chiffrerLettres(t)} », attendu ${n}`);
for (const t of ["un euro", "dans dix ans", "deux enfants", "des millions d'euros", "cent pour cent", "trois cents mois", "mille mercis", "1,2 million d'euros", "45 000 euros"]) verifier(chiffrerLettres(t) === t, `lettres : « ${t} » inchangé`);
for (const [t, v] of [["trois cent mille", "300000"], ["un million", "1000000"], ["en deux mille vingt-sept", "en 2027"]]) verifier(chiffrerLettres(t) === v, `lettres sans unité : « ${t} » → ${v} (${chiffrerLettres(t)})`);
{
  const table = {};
  verifier(anonymiserPourCloud("J'ai trois cent mille euros", table).texte === "J'ai {M1}" && table.M1 === 300000, `lettres : jeton résolu en local (${JSON.stringify(table)})`);
  // Durée comparée à elle-même (dix fois plus de texte), pour ne pas dépendre de la charge de la machine
  const duree = (n) => Math.min(...[0, 1, 2].map(() => { const t0 = performance.now(); chiffrerLettres("vingt et un mille ".repeat(n)); return performance.now() - t0; }));
  duree(500); // mise en route du moteur
  const [court, long] = [duree(2000), duree(20000)];
  verifier(long < 40 * Math.max(court, 0.2), `lettres : temps proportionnel à la longueur (${court.toFixed(1)} ms, puis ${long.toFixed(1)} ms pour dix fois plus)`);
}

// ---------------------------------------------------------------- navigateur : requête complète
{
  const egal = (a, b, message) => verifier(JSON.stringify(a) === JSON.stringify(b), `${message} — obtenu ${JSON.stringify(a)}, attendu ${JSON.stringify(b)}`);
  const ctx = (profil) => ({ plan: PLAN, res: analyser(PLAN, profil), niveau: "intermediaire" });
  const exemple = ctx(PROFIL_EXEMPLE);
  const autre = ctx({ ...PROFIL_EXEMPLE, age: 52, salaireNetMensuel: 7400, epargneMensuelle: 2100, enfants: 3 });

  // Le prompt système ne dépend ni du profil ni de la question au-delà des fiches citées : aucune donnée de l'utilisateur.
  const temoin = "Ma femme Zoé Témoin, 98765 € chez Boursorama, zoe.temoin@exemple.fr, IBAN FR7630006000011234567890189";
  const r1 = preparerRequeteCloud(`Que faire avec mon PEA ? ${temoin}`, [], exemple).requete;
  const r2 = preparerRequeteCloud(`Que faire avec mon PEA ? ${temoin}`, [], autre).requete;
  egal(r1.systeme, r2.systeme, "prompt système : identique quel que soit le profil (seules les fiches citées dépendent de la question)");
  verifier(!/Témoin|98765|Boursorama|exemple\.fr|FR76/.test(r1.systeme), "prompt système : aucune donnée de la question");
  for (const [q, opts] of [["Bonjour", {}], ["PEA ou assurance-vie ?", { estVocal: true }], ["Succession et donation", { approfondi: true }]]) {
    const { systeme } = preparerRequeteCloud(q, [], { ...exemple, niveau: "debutant" }, opts).requete;
    const [propre, n] = sanitiserTexte(systeme, false);
    verifier(propre === systeme && n === 0, `prompt système (« ${q} ») : rien à masquer en mode non strict`);
  }

  // Requête complète : aucune fuite, jetons résolus en local, compte des éléments masqués.
  const { requete, montants, masques } = preparerRequeteCloud(`Et si je plaçais 8 000 $ ? ${temoin}`, [
    { role: "user", texte: "J'ai 45000 sur mon livret chez Fortuneo" },
    { role: "ia", texte: "Avec 45 000 €, ta précaution est couverte." },
  ], exemple);
  const json = JSON.stringify({ profil: requete.profil, messages: requete.messages }); // le prompt système (fiches publiques) est vérifié à part
  verifier(!/Zoé|Témoin|98765|Boursorama|Fortuneo|zoe\.temoin|FR76|45\s?000|8 000/.test(json), `requête : aucune fuite (${json.slice(0, 200)}…)`);
  verifier(masques >= 8, `requête : éléments masqués comptés côté navigateur (${masques})`);
  egal(Object.values(montants).sort(), [45000, 98765, "8 000 $"].sort(), "requête : table des jetons gardée en local (euros en nombre, autre devise en texte)");
  const jetonDollar = Object.keys(montants).find((k) => montants[k] === "8 000 $");
  egal(resoudreJetons(`{${jetonDollar}}`, montants), "8 000 $", "jetons : une autre devise est restituée telle quelle");

  // Le profil anonymisé (pourcentages, ratios) traverse l'anonymisation sans perte.
  for (const [nom, c] of [["exemple", exemple], ["autre", autre]]) {
    const resume = resumerProfilPourLLM(c);
    const r = anonymiserPourCloud(resume, {});
    verifier(r.texte === resume && r.masques === 0, `profil ${nom} : inchangé par l'anonymisation (${r.masques} masqué(s))`);
  }

  // Les fiches sont cherchées dans la question d'origine : masquer l'employeur ne change pas la réponse
  verifier(preparerRequeteCloud("Je travaille chez Airbus, comment marche l'abondement de mon entreprise ?", [], exemple).requete.systeme
    === preparerRequeteCloud("Je travaille chez Thales, comment marche l'abondement de mon entreprise ?", [], exemple).requete.systeme
    && /abondement/i.test(preparerRequeteCloud("Je travaille chez Airbus, comment marche l'abondement de mon entreprise ?", [], exemple).requete.systeme), "fiches : l'abondement est trouvé malgré l'employeur masqué");

  // Chaîne navigateur → serveur : la seconde ligne n'a plus rien à masquer, et ne casse pas les jetons.
  for (const cas of CORPUS.cas) {
    const client = anonymiserPourCloud(cas.texte, {}).texte;
    const [serveur, n] = sanitiserTexte(client, true);
    verifier(serveur === client && n === 0, `chaîne : [${cas.id}] « ${client} » remasqué par le serveur (« ${serveur} »)`);
  }
}

// ---------------------------------------------------------------- Worker : requête reçue d'un client quelconque
// Seconde ligne de défense : un client modifié (ou curl) qui enverrait tout en clair. Profil et messages en mode strict ;
// le prompt système n'est pas une donnée de l'utilisateur et garde ses chiffres publics (seuls les identifiants y sont masqués).
{
  const brut = {
    systeme: "Abattement de 4 600 € après 8 ans ; ETF S&P 500 chez Trade Republic. Contact : jean.dupont@exemple.fr",
    profil: "Âge : 41 ans. Banque : Boursorama. Ma femme Julie Martin.",
    messages: [
      { role: "user", content: "J'ai 45 000 sur mon PEA, IBAN fr76 3000 6000 0112 3456 7890 189" },
      { role: "assistant", content: "Avec 45 000 €, ton PEA représente 30 % du capital." },
      { role: "user", content: "Et si je verse 500 par mois à partir de 2027 ?" },
    ],
  };
  const d = validerRequete(brut);
  const envoye = JSON.stringify({ profil: d.profil, messages: d.messages });
  verifier(!/45 000|Boursorama|Julie|Martin|fr76|7890|\b500\b/.test(envoye), `Worker : rien en clair dans le profil et les messages (${envoye})`);
  verifier(/30 %/.test(envoye) && /2027/.test(envoye) && /41 ans/.test(envoye), "Worker : pourcentages, années et âges conservés");
  verifier(d.systeme.includes("4 600 €") && d.systeme.includes("S&P 500") && d.systeme.includes("Trade Republic") && !d.systeme.includes("jean.dupont"), `Worker : prompt système non strict (${d.systeme})`);
  verifier(d.masques === 7, `Worker : éléments masqués comptés (${d.masques})`);
}

// ---------------------------------------------------------------- concordance JavaScript ↔ Python (serveur.py)
// Mêmes règles (anonymisation.json), deux moteurs : sorties identiques, strict ou non, sur le corpus, ses limites
// et toutes les paires de phrases du corpus (≈ 6 000 textes).
{
  const lire = (f) => readFileSync(new URL(f, import.meta.url), "utf8");
  const phrases = [...CORPUS.cas.map((c) => c.texte), ...CORPUS.limites.map((l) => l.texte)];
  const textes = [...phrases, ...LETTRES.map(([t]) => t), ...phrases.flatMap((a) => phrases.map((b) => `${a} ; ${b}`)), "\uE000 caractère privé 1 500 €", ""];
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
