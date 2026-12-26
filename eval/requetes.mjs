// Requêtes d'une campagne, préparées par le vrai code de l'assistant (eval/SPEC.md, sections 6 et 7).
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { construirePromptSysteme, preparerRequeteCloud, repondreLocal } from "../assistant.js";
import { analyser } from "../moteur.js";
import { PLAN } from "../plan.js";
import { validerProfil } from "../ui/commun.js";

/** Nombre de passages par configuration. */
export const CONFIGURATIONS = { normal: 3, "sans-extraits": 3, approfondi: 1, local: 1 };

const lire = (chemin) => readFileSync(new URL(chemin, import.meta.url), "utf8");

/** Contexte donné à l'assistant, comme `getContexte` d'app.js, avec le profil fictif. */
export function construireContexte(brut = JSON.parse(lire("./profil.json"))) {
  const { profil, corrections } = validerProfil(brut);
  if (corrections.length) throw new Error(`profil fictif refusé par l'application : ${corrections.map((c) => c.chemin).join(", ")}`);
  return { plan: PLAN, res: analyser(PLAN, profil), profil, niveau: "avance", tauxDuJour: null };
}

/** Requête à envoyer et table des montants masqués ; pour « local », la réponse elle-même. */
export function preparer(question, configuration, ctx) {
  if (!Object.hasOwn(CONFIGURATIONS, configuration)) throw new Error(`configuration inconnue : ${configuration}`);
  const historique = [{ role: "user", texte: question.question }];
  if (configuration === "local") return { texte: repondreLocal(question.question, historique, ctx) };
  const { requete, montants } = preparerRequeteCloud(question.question, historique, ctx, { approfondi: configuration === "approfondi" });
  if (configuration === "sans-extraits") requete.systeme = construirePromptSysteme(ctx.plan, [], { niveau: ctx.niveau });
  return { requete, montants };
}

/** Change dès que ce qui est envoyé change : assistant, fiches, barèmes, profil, questions, réglages d'IA. */
export function empreinte(questions, ctx, reglages = [lire("../config-ia.json"), lire("../anonymisation.json")]) {
  const envois = questions.map((q) => [q.id, ...["normal", "sans-extraits", "local"].map((c) => preparer(q, c, ctx))]);
  return createHash("sha256").update(JSON.stringify([envois, reglages])).digest("hex").slice(0, 12);
}
