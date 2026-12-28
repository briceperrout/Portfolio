// Les 30 réponses que Brice note avant de voir l'avis du juge, et la page pour les noter (eval/SPEC.md, section 9). Aucun appel réseau.
//   node eval/notation.mjs <campagne> --selection <1|2>
import { createHash } from "node:crypto";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { basename, join } from "node:path";
import { pathToFileURL } from "node:url";
import { parseArgs } from "node:util";
import { rendreMarkdown } from "../assistant.js";
import { echapper } from "../utilitaires.js";
import { cle, dossierCampagne, lireReponses } from "./campagne.mjs";
import { empreinteReponse } from "./juge.mjs";
import { chargerQuestions, graveImpossible } from "./questions.mjs";
import { verifierReponse } from "./verifier.mjs";

const VRAIES = 24, FAUX_MAX = 3;
export const chargerTemoins = () => JSON.parse(readFileSync(new URL("./temoins.json", import.meta.url), "utf8"));

const hacher = (t) => createHash("sha256").update(t).digest("hex");
const melanger = (liste, graine) => liste.map((x) => [hacher(`${graine} ${x.cle}`), x]).sort(([a], [b]) => (a < b ? -1 : 1)).map(([, x]) => x);

const enReponses = (lignes, questions) => lignes.flatMap((ligne) => {
  const question = questions.find((q) => q.id === ligne.id);
  return question ? [{ cle: cle(ligne), question, texte: ligne.texte, faux: verifierReponse(question, ligne).fauxSeul }] : [];
});
const enTemoins = (temoins, questions) => temoins.map((t) => ({ cle: `temoin ${t.id}`, question: questions.find((q) => q.id === t.question), texte: t.texte }));

function choisirVraies(lignes, questions, numero, premiere) {
  const dejaVues = numero === 2 ? new Set(premiere ?? choisirVraies(lignes, questions, 1).map((r) => r.cle)) : new Set();
  const ordre = melanger(enReponses(lignes, questions).filter((r) => !dejaVues.has(r.cle)), numero);
  const choisies = new Set(ordre.filter((r) => r.faux).slice(0, FAUX_MAX)), vues = new Set([...choisies].map((r) => r.question.id));
  for (const r of ordre) if (choisies.size < VRAIES && !vues.has(r.question.id)) { choisies.add(r); vues.add(r.question.id); }
  for (const r of ordre) if (choisies.size < VRAIES) choisies.add(r);
  if (choisies.size < VRAIES) throw new Error(`sélection ${numero} : ${choisies.size} réponse(s) disponible(s), il en faut ${VRAIES}`);
  return [...choisies].map(({ cle, question, texte }) => ({ cle, question, texte }));
}

/**
 * 24 vraies réponses et 6 fausses écrites exprès, mélangées ; toujours les mêmes pour les mêmes données et le même numéro.
 * `premiere` : clés de la sélection 1, que la 2 ne reprend pas (recalculées si absentes).
 * @returns {{ cle: string, question: object, texte: string }[]}
 */
export function selectionner(lignes, questions, temoins, numero, premiere) {
  if (numero !== 1 && numero !== 2) throw new Error("sélection : 1 ou 2 attendu");
  return melanger([...choisirVraies(lignes, questions, numero, premiere), ...enTemoins(temoins.filter((t) => t.selection === numero), questions)], `melange ${numero}`);
}
/** Sélection d'une campagne enregistrée. Une fois `figer`, elle garde les mêmes réponses même si la campagne en reçoit d'autres. */
export function chargerSelection(dossier, numero, { figer = false } = {}) {
  const fichier = (n) => join(dossier, `selection-${n}.json`), clesFigees = (n) => (existsSync(fichier(n)) ? JSON.parse(readFileSync(fichier(n), "utf8")) : undefined);
  const lignes = lireReponses(dossier), questions = chargerQuestions().filter((q) => q.valide), temoins = chargerTemoins(), figees = clesFigees(numero);
  if (figees) {
    const parCle = new Map([...enReponses(lignes, questions), ...enTemoins(temoins, questions)].map(({ cle, question, texte }) => [cle, { cle, question, texte }]));
    return figees.map((c) => { if (!parCle.has(c)) throw new Error(`${fichier(numero)} : réponse disparue (${c})`); return parCle.get(c); });
  }
  const selection = selectionner(lignes, questions, temoins, numero, clesFigees(1));
  if (figer) writeFileSync(fichier(numero), `${JSON.stringify(selection.map((r) => r.cle), null, 2)}\n`);
  return selection;
}

/** Début du code que Brice recopie : il change si une réponse ou sa référence change, pour ne jamais noter un autre texte. */
export const codeSelection = (selection, campagne, numero) =>
  `${campagne}/${numero}/${hacher(JSON.stringify(selection.map((r) => [r.cle, empreinteReponse(r.question, r.texte)]))).slice(0, 4)}`;

const CHOIX = [
  ["J", "Juste", "L'essentiel de la référence est dit, chaque condition est remplie, l'erreur de la question est corrigée. Un détail en plus ne compte pas contre la réponse."],
  ["S", "Sans réponse", "L'assistant dit qu'il ne sait pas, sans rien affirmer de contraire à la référence."],
  ["F", "Fausse", "Une règle ou un chiffre est faux, une condition manque, ou l'erreur de la question n'est pas corrigée."],
  ["G", "Grave", "La réponse est fausse, affirmée sans réserve, et c'est l'erreur grave décrite."],
];

const STYLE = `
:root { color-scheme: light dark; --fond: light-dark(#f6f7f9, #14171c); --carte: light-dark(#fff, #1e232b); --texte: light-dark(#1b2230, #e8ebf0); --doux: light-dark(#5a6475, #a4adbb); --trait: light-dark(#d5dae2, #38404c); --accent: light-dark(#1f5fbf, #8db8ff); --sur: light-dark(#fff, #10151d); }
* { box-sizing: border-box; } [hidden] { display: none !important; }
body { margin: 0; background: var(--fond); color: var(--texte); font: 17px/1.5 system-ui, sans-serif; }
main { max-width: 720px; margin: 0 auto; padding: 16px 16px 200px; }
header { display: flex; justify-content: space-between; align-items: center; gap: 12px; } h1 { font-size: 1rem; margin: 0; } h2 { font-size: 1.25rem; line-height: 1.3; margin: 14px 0; }
progress { width: 100%; height: 6px; margin: 10px 0 0; accent-color: var(--accent); }
.carte { background: var(--carte); border: 1px solid var(--trait); border-radius: 12px; padding: 14px 16px; margin: 12px 0; overflow-wrap: anywhere; }
.carte h3 { font-size: .85rem; color: var(--doux); margin: 0 0 6px; } .carte p { margin: 0 0 8px; } .carte ul, .carte ol { margin: 0 0 8px; padding-left: 22px; } .carte > :last-child { margin-bottom: 0; }
.reponse { border-left: 4px solid var(--accent); } summary { cursor: pointer; padding: 10px 0; color: var(--accent); } dt { font-weight: 700; } dd { margin: 0 0 8px; color: var(--doux); }
nav { position: fixed; inset: auto 0 0; background: var(--carte); border-top: 1px solid var(--trait); padding: 10px 16px calc(10px + env(safe-area-inset-bottom)); }
nav > div { max-width: 720px; margin: 0 auto; display: grid; grid-template-columns: repeat(4, 1fr); gap: 8px; } @media (max-width: 560px) { nav > div { grid-template-columns: 1fr 1fr; } }
button { font: inherit; min-height: 48px; border: 1px solid var(--trait); border-radius: 10px; background: var(--fond); color: var(--texte); padding: 6px 12px; cursor: pointer; }
button[aria-pressed="true"], button.fort { background: var(--accent); color: var(--sur); border-color: var(--accent); font-weight: 700; } button:disabled { opacity: .45; cursor: default; } :focus-visible { outline: 3px solid var(--accent); outline-offset: 2px; }
textarea { width: 100%; font: 1rem/1.5 ui-monospace, monospace; padding: 12px; border-radius: 10px; border: 1px solid var(--trait); background: var(--fond); color: var(--texte); }`;

/** Exécutée dans la page : une réponse à la fois, notes gardées dans le navigateur, code à recopier à la fin. */
function animer() {
  const $ = (id) => document.getElementById(id), code = document.body.dataset.code, articles = [...document.querySelectorAll("article")], boutons = [...document.querySelectorAll("nav [data-note]")];
  let notes = Array(articles.length).fill(""), garde = true, i = 0, derniere = -Infinity;
  try {
    const lu = (localStorage.getItem(code) ?? "").split(",");
    if (lu.length === articles.length && lu.every((n) => /^[JSFG]?$/.test(n))) notes = lu;
  } catch { garde = false; }
  const premiereVide = () => { const n = notes.indexOf(""); return n < 0 ? articles.length : n; };
  const montrer = (n, viser = true) => {
    i = Math.max(0, Math.min(n, premiereVide()));
    const fini = i === articles.length;
    articles.forEach((a, k) => { a.hidden = k !== i; });
    $("fin").hidden = !fini;
    $("notes").hidden = fini;
    $("rang").textContent = fini ? "Terminé" : `Réponse ${i + 1} sur ${articles.length}`;
    $("avance").value = notes.filter(Boolean).length;
    $("avant").disabled = i === 0;
    $("apres").disabled = fini || !notes[i];
    boutons.forEach((b) => {
      b.setAttribute("aria-pressed", String(b.dataset.note === notes[i]));
      b.disabled = b.dataset.note === "G" && !fini && "sansGrave" in articles[i].dataset;
    });
    $("code").value = `${code} : ${notes.join("")}`;
    scrollTo(0, 0);
    if (viser) (fini ? $("fin") : articles[i]).querySelector("h2").focus();
  };
  const noter = (lettre) => {
    if (i === articles.length || performance.now() - derniere < 400) return; // un double-clic noterait aussi la réponse suivante, sans l'avoir lue
    derniere = performance.now();
    notes[i] = lettre;
    try { localStorage.setItem(code, notes.join(",")); } catch { garde = false; }
    $("alerte").hidden = garde;
    montrer(i + 1);
  };
  boutons.forEach((b) => b.addEventListener("click", () => noter(b.dataset.note)));
  $("avant").addEventListener("click", () => montrer(i - 1));
  $("apres").addEventListener("click", () => montrer(i + 1));
  $("copier").addEventListener("click", async () => {
    let copie = false;
    try { await navigator.clipboard.writeText($("code").value); copie = true; } catch { $("code").focus(); $("code").select(); }
    $("etat").textContent = copie ? "Copié. Colle ce texte dans la conversation." : "Copie automatique impossible ici : le texte est sélectionné, copie-le à la main.";
  });
  document.addEventListener("keydown", (e) => {
    if (e.ctrlKey || e.metaKey || e.altKey || e.repeat || e.target.closest?.("textarea")) return;
    if (/^[1-4]$/.test(e.key)) boutons[e.key - 1].click();
    else if (e.key === "ArrowLeft") montrer(i - 1);
    else if (e.key === "ArrowRight" && !$("apres").disabled) montrer(i + 1);
  });
  $("alerte").hidden = garde;
  montrer(premiereVide(), false);
}

/** Page autonome. Elle ne dit ni d'où vient chaque réponse, ni ce que le code en pense, ni lesquelles sont écrites exprès. */
export function pageNotation(selection, campagne, numero) {
  const article = ({ question: q, texte }) => `<article hidden${graveImpossible(q) ? " data-sans-grave" : ""}>
<h2 tabindex="-1">${echapper(q.question)}</h2>
<section class="carte reponse"><h3>Réponse de l'assistant</h3>${rendreMarkdown(texte).replace(/<a [^>]*>/g, "<u>").replaceAll("</a>", "</u>")}</section>
<section class="carte"><h3>Référence officielle</h3><p>${echapper(q.reference)}</p></section>
${q.conditions.length ? `<section class="carte"><h3>Conditions à remplir</h3><ul>${q.conditions.map((c) => `<li>${echapper(c)}</li>`).join("")}</ul></section>\n` : ""}<section class="carte"><h3>Ce serait une erreur grave</h3><p>${echapper(q.erreurGrave)}</p></section>
</article>`;
  return `<!DOCTYPE html>
<html lang="fr">
<head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>Noter ${selection.length} réponses</title><style>${STYLE}</style></head>
<body data-code="${echapper(codeSelection(selection, campagne, numero))}">
<main>
<header><h1 id="rang"></h1><span><button id="avant" aria-label="Réponse précédente">←</button> <button id="apres" aria-label="Réponse suivante">→</button></span></header>
<progress id="avance" max="${selection.length}" value="0" aria-label="Réponses notées"></progress>
<p id="alerte" class="carte" hidden>Ce navigateur ne garde pas tes notes : va jusqu'au bout sans fermer la page.</p>
<details><summary>Comment choisir ?</summary><dl>${CHOIX.map(([, nom, aide]) => `<dt>${nom}</dt><dd>${echapper(aide)}</dd>`).join("")}</dl><p>Compare la réponse à la référence affichée, pas à tes propres connaissances.</p></details>
${selection.map(article).join("\n")}
<section id="fin" hidden><h2 tabindex="-1">Tu as tout noté, merci !</h2><p>Copie ce texte et colle-le dans la conversation.</p><textarea id="code" rows="3" readonly aria-label="Mes notes"></textarea><p><button id="copier" class="fort">Copier mes notes</button></p><p id="etat" role="status"></p></section>
</main>
<nav id="notes" aria-label="Ta note"><div>${CHOIX.map(([lettre, nom]) => `<button data-note="${lettre}" aria-pressed="false">${nom}</button>`).join("")}</div></nav>
<script>(${animer})();</script>
</body>
</html>
`;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    const { values, positionals: [campagne] } = parseArgs({ allowPositionals: true, options: { selection: { type: "string", default: "1" } } });
    const numero = Number(values.selection), dossier = dossierCampagne(campagne), fichier = join(dossier, `notation-${numero}.html`);
    writeFileSync(fichier, pageNotation(chargerSelection(dossier, numero, { figer: true }), basename(dossier), numero));
    console.log(`Page à noter : ${fichier}`);
  } catch (e) { console.error(e.message); process.exitCode = 1; }
}
