// 92 questions d'essai pour la recherche dans les fiches, en plus des questions de l'évaluation. Aucun appel réseau.
//   node --no-warnings eval/sondes-recherche.mjs
// Les réponses attendues sont lues dans fiches.js : à revoir si une fiche change.
import { pathToFileURL } from "node:url";
import { rechercherSections } from "../assistant.js";
import { contientChiffre } from "./verifier.mjs";

const e = (valeur) => ({ valeur, unite: "€" }), p = (valeur) => ({ valeur, unite: "%" });

/** [question, chiffre qui doit partir dans les extraits] */
const CHIFFRES = [
  ["Le LDDS est plafonné à combien ?",[e(12000)]],
  ["Mon LDDS est plafonné à 20 000 €, je peux encore verser ?",[e(12000)]],
  ["Le LEP est plafonné à quinze mille euros ?",[e(10000)]],
  ["J'ai 9 000 € sur mon LEP, je peux ajouter combien ?",[e(10000)]],
  ["Quel est le taux du LEP en ce moment ?",[p(2.5)]],
  ["Combien rapporte le Livret A ?",[p(1.7)]],
  ["On m'a dit que le livret jeune montait à 3 000 €, vrai ?",[e(1600)]],
  ["Combien je peux mettre au maximum sur un PEL ?",[e(61200)]],
  ["Le PEL est plafonné à cent mille euros, non ?",[e(61200)]],
  ["Les intérêts de mon PEL sont-ils imposés ?",[p(30)]],
  ["Je veux mettre 180 000 € sur mon PEA, c'est possible ?",[e(150000)]],
  ["J'ai déjà versé 100 000 € sur mon PEA, il me reste combien ?",[e(150000)]],
  ["Un retrait de mon PEA après 6 ans est-il imposé ?",[p(18.6)]],
  ["Je ferme mon PEA après 2 ans, quel impôt ?",[p(31.4)]],
  ["Combien d'impôt sur les dividendes de mon compte-titres ?",[p(31.4)]],
  ["L'abattement de l'assurance-vie pour un couple est de combien ?",[e(9200)]],
  ["Je retire mon assurance-vie au bout de 4 ans, je paie quoi ?",[p(30)]],
  ["À ma mort, combien mes enfants touchent de mon assurance-vie sans impôt ?",[e(152500)]],
  ["J'ai 75 ans et j'ouvre une assurance-vie, quel abattement pour mes héritiers ?",[e(30500)]],
  ["Que devient mon assurance-vie si je décède, versements faits à 72 ans ?",[e(30500)]],
  ["Qui sont les bénéficiaires de mon assurance-vie et combien reçoivent-ils sans droits ?",[e(152500)]],
  ["Quelle part de mes revenus puis-je déduire avec le PER ?",[p(10)]],
  ["Le plafond de déduction du PER en 2026 ?",[e(37680)]],
  ["Les gains du PER sont taxés à combien à la sortie ?",[p(31.4)]],
  ["Quelle taxe sur la vente d'un lingot ?",[p(11.5)]],
  ["Le bitcoin est taxé à combien ?",[p(31.4)]],
  ["En dessous de quel montant mes ventes de crypto ne sont pas imposées ?",[e(305)]],
  ["Quel rendement pour une SCPI ?",[p(4.91)]],
  ["Quel est le taux d'endettement maximum pour emprunter ?",[p(35)]],
  ["Mon concubin hérite-t-il de moi ? Quel abattement ?",[e(1594)]],
  ["Quel abondement maximum sur un PEE ?",[e(3844.8)]],
];

/** [question, « fiche/section » qui doit partir ; plusieurs choix possibles séparés par |] */
const DETAILS = [
  ["Quand le taux du Livret A est-il révisé ?","livret-a/Comment ça marche"],
  ["Comment sont calculés les intérêts du Livret A, par quinzaine ?","livret-a/Comment ça marche"],
  ["J'ai déjà un Livret A dans une autre banque, puis-je en ouvrir un deuxième ?","livret-a/Ouvrir un Livret A"],
  ["En couple, peut-on avoir deux LDDS ?","ldds/Comment ça marche"],
  ["Comment savoir si j'ai droit au LEP ?","lep/Savoir si tu y as droit"],
  ["Combien de temps peut durer un PEL ?","pel/Comment ça marche"],
  ["Puis-je mettre du bitcoin ou des obligations dans un PEA ?","pea/Ce qu'on peut y mettre"],
  ["Comment transférer mon PEA chez un courtier en ligne ?","pea/Transférer son PEA"],
  ["Après 5 ans, un retrait partiel ferme-t-il mon PEA ?","pea/Les règles à connaître"],
  ["Les frais de courtage d'un PEA sont de combien ?","pea/Frais"],
  ["Quel ETF choisir dans mon PEA ?","pea/Exemple de répartition du plan : 70 % S&P 500, 30 % STOXX Europe 600"],
  ["Quel formulaire pour déclarer un compte-titres ouvert à l'étranger ?","cto/Les règles à connaître"],
  ["Quels frais pour une assurance-vie ?","assurance-vie/Ce que coûte un contrat|assurance-vie/Frais"],
  ["Peut-on transférer une assurance-vie vers un autre assureur ?","assurance-vie/Si tu as déjà un contrat en banque"],
  ["C'est quoi un arbitrage dans une assurance-vie ?","assurance-vie/Comment ça marche"],
  ["Où trouver mon plafond PER sur l'avis d'impôt ?","per/Comment connaître ton plafond"],
  ["Le PER est-il utile avec une tranche à 11 % ?","per/À partir de quelle tranche le PER est-il utile ?|per/Pour qui"],
  ["Peut-on reporter les plafonds PER non utilisés ?","per/Les règles 2026"],
  ["Dans quels cas débloquer mon PEE avant 5 ans ?","epargne-salariale/Les cas de déblocage anticipé"],
  ["Que devient mon PEE si je quitte mon entreprise ?","epargne-salariale/Quand tu quittes ton entreprise"],
  ["Combien coûte un coffre à la banque pour mon or ?","or/Option 2 : coffre à la banque"],
  ["Où acheter des pièces d'or ?","or/Où acheter"],
  ["Quels sont les frais de souscription d'une SCPI ?","scpi/Frais|scpi/Les 4 façons d'en acheter"],
  ["Peut-on acheter des SCPI dans une assurance-vie ?","scpi/Les 4 façons d'en acheter"],
  ["Quand acheter du bitcoin selon la règle des 30 % ?","bitcoin/Quand acheter : la règle des −30 %"],
  ["Comment envoyer mon bitcoin vers un cold wallet ?","bitcoin/Transférer de la plateforme vers le cold wallet|bitcoin/Le cold wallet (portefeuille matériel)"],
  ["Combien de temps pour faire la déclaration de succession ?","heritage/Les frais et les démarches"],
  ["Quel est le barème de la succession entre parents et enfants ?","heritage/Le barème entre parents et enfants (après l'abattement)"],
  ["Que doit payer un neveu en succession ?","heritage/Les autres taux|heritage/Abattements : ce que chacun reçoit sans impôt"],
  ["Quel abattement pour une donation à un petit-enfant ?","heritage/Abattements : ce que chacun reçoit sans impôt|heritage/Transmettre de son vivant : les donations"],
];

/** [question, passage qui doit partir] : règles des 30 questions neuves, demandées avec d'autres mots */
const PASSAGES = [
  ["Ma femme est morte, elle était employée dans une boîte privée. Je récupère quoi de sa retraite ?","54 %"],
  ["La pension de réversion Agirc-Arrco, c'est combien ?","60 %"],
  ["Mes revenus sont trop élevés pour la réversion ?","25 001"],
  ["Mes heures complémentaires sont-elles imposées ?","7 500 €"],
  ["J'ai gagné 4 000 € en heures supplémentaires, je les déclare ?","7 500 €"],
  ["L'année du mariage, vaut-il mieux déclarer ensemble ou séparément ?","deux déclarations"],
  ["PACS en novembre : quelle déclaration d'impôt ?","deux déclarations"],
  ["Je verse une pension à mon fils de 22 ans, combien puis-je déduire ?","6 855 €"],
  ["Je paie le loyer de ma fille étudiante, puis-je le déduire ?","6 855 €"],
  ["Taxe foncière sur une maison neuve : y a-t-il une exonération ?","2 ans"],
  ["Combien de temps sans taxe foncière après la construction ?","2 ans"],
  ["Prêt entre particuliers : quel formulaire ?","2062"],
  ["Mes parents me prêtent 20 000 €, faut-il le signaler au fisc ?","5 000 €"],
  ["Les héritiers paient-ils un impôt sur les gains d'un PEA ?","prélèvements sociaux"],
  ["Délai pour déclarer un don d'argent reçu ?","mois"],
  ["Mon père m'a fait un virement de 10 000 €, dois-je le déclarer ?","dans le mois"],
  ["Frais de garde de mon fils de 3 ans : quel avantage fiscal ?","1 750 €"],
  ["Combien récupère-t-on aux impôts avec la garderie ?","1 750 €"],
  ["Quel est le taux d'effort maximal pour un emprunt ?","35 %"],
  ["Avec 3 000 € de salaire, quelle mensualité maximale ?","35 %"],
  ["Frais de remboursement anticipé : quel plafond ?","3 %"],
  ["Indemnités si je rembourse mon crédit immobilier avant la fin ?","3 %"],
  ["Loi Lemoine, c'est quoi ?","tout moment"],
  ["Résilier l'assurance emprunteur, quand ?","tout moment"],
  ["Valeur de l'usufruit à 72 ans ?","30 %"],
  ["Donation avec réserve d'usufruit : comment sont calculés les droits ?","nue-propriété"],
  ["Mon grand-père veut me donner de l'argent, quel abattement ?","31 865 €"],
  ["Donation entre époux : quel abattement ?","80 724 €"],
  ["Quel montant donner à ma sœur sans payer de droits ?","15 932 €"],
  ["Peut-on refuser un héritage à cause des dettes ?","actif net"],
  ["Renoncer à une succession, comment ?","actif net"],
];

export const QUESTIONS_ESSAI = [...CHIFFRES, ...DETAILS, ...PASSAGES].map(([q]) => q);

/** Questions ratées de chaque liste. */
export function sonder(rechercher = rechercherSections) {
  const chiffres = CHIFFRES.filter(([q, attendus]) => { const t = rechercher(q).map((s) => s.texte).join("\n"); return !attendus.every((c) => contientChiffre(t, c)); }).map(([q]) => q);
  const details = DETAILS.filter(([q, sections]) => { const l = rechercher(q).map((s) => `${s.fiche}/${s.titre}`); return !sections.split("|").some((s) => l.includes(s)); }).map(([q]) => q);
  const passages = PASSAGES.filter(([q, texte]) => !rechercher(q).map((s) => s.texte).join("\n").replace(/[\u00a0\u202f]/g, " ").includes(texte)).map(([q]) => q);
  return { passages: { total: PASSAGES.length, rates: passages }, chiffres: { total: CHIFFRES.length, rates: chiffres }, details: { total: DETAILS.length, rates: details } };
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) {
  const r = sonder();
  for (const [nom, x] of [["Chiffre précis", r.chiffres], ["Détail de fiche", r.details], ["Autres mots", r.passages]]) console.log(`${nom} : ${x.total - x.rates.length} sur ${x.total}${x.rates.map((q) => `\n  ✗ ${q}`).join("")}`);
}
