// Tests des niveaux de lecture (niveaux.js) et de leur cohérence avec index.html — `node test_niveaux.mjs`
import { readFileSync, existsSync, readdirSync } from "node:fs";
import { PLAN } from "./plan.js";
import { analyser, GROUPES_PLACEMENTS, totalGroupe, repartirGroupe } from "./moteur.js";
import { NIVEAUX, INFOS_NIVEAUX, MATRICE, COMPTES_AUTRES, LIBELLES_VUES, nomVue, nomCourt, libelleOnglet, suiteVue, rang, visible, reglagesAvancesActifs, niveauLePlusBas, texteAuNiveau, nomsAuNiveau, regrouperFacultatifs } from "./niveaux.js";

export const resultats = { ok: 0, echecs: [] };
const verifier = (condition, message) => { if (condition) resultats.ok++; else resultats.echecs.push(message); };
const egal = (a, b, message) => verifier(JSON.stringify(a) === JSON.stringify(b), `${message} — obtenu ${JSON.stringify(a)}, attendu ${JSON.stringify(b)}`);

// ---------------------------------------------------------------- règles de base
egal(NIVEAUX, ["debutant", "intermediaire", "avance"], "ordre des niveaux");
egal(NIVEAUX.map(rang), [0, 1, 2], "rang des niveaux");
egal(rang("inconnu"), 2, "niveau inconnu traité comme avancé");
verifier(visible(undefined, "debutant") && visible("", "debutant"), "sans data-min : visible partout");
verifier(!visible("intermediaire", "debutant") && visible("intermediaire", "intermediaire") && visible("intermediaire", "avance"), "visibilité intermédiaire");
verifier(!visible("avance", "debutant") && !visible("avance", "intermediaire") && visible("avance", "avance"), "visibilité avancée");
verifier(NIVEAUX.every((n) => INFOS_NIVEAUX[n]?.nom && INFOS_NIVEAUX[n]?.description), "libellés et descriptions présents");

// ---------------------------------------------------------------- pistes et notes : jamais de renvoi vers un bloc masqué
{
  const depart = { ...PLAN, bitcoin: { ...PLAN.bitcoin, dateRecord: "2025-10-06", recordVerifieLe: "" } };
  const profil = { age: 30, salaireNetMensuel: 3000, epargneMensuelle: 1500, depensesMensuelles: 1500, pays: "FR", profilRisque: "dynamique", proprietaire: true, logement: { usage: "rp" }, abondement: { acces: "?" }, placements: { livretA: 20000, pea: 20000 } };
  const res = analyser(depart, profil, { aujourdhui: new Date(2027, 6, 1) });
  const textes = (n) => [...res.consignes.map((c) => texteAuNiveau(c, n)), ...res.mouvements.map((m) => texteAuNiveau({ texte: m.note ?? "", horsNiveau: m.horsNiveau }, n))];
  const dit = (n, re) => textes(n).filter((t) => re.test(t));
  verifier(dit("avance", /bloc « Ton employeur »/).length === 1 && dit("avance", /réglages du plan/).length >= 2 && dit("avance", /valeur estimée de ton logement/).length === 1, "consignes : le profil de test produit bien les trois renvois (employeur, record, logement)");
  egal(dit("debutant", /puis indique-le dans « Mon profil »/), [], "débutant : pas de renvoi direct vers le bloc « Ton employeur », masqué");
  egal(dit("debutant", /épargne salariale.*Intermédiaire/i).length, 1, "débutant : la piste dit de passer en Intermédiaire");
  egal(dit("debutant", /valeur estimée de ton logement.*Intermédiaire/).length, 1, "débutant : la valeur du logement se saisit en Intermédiaire");
  for (const n of ["debutant", "intermediaire"]) {
    egal(dit(n, /réglages du plan \(« Bitcoin|mets-le à jour dans les réglages/), [], `${n} : pas de réglage Bitcoin à modifier, l'onglet « Mon plan » est masqué`);
    verifier(dit(n, /record.*(vérifié|suspendue)/i).length >= 2, `${n} : le record à revérifier reste signalé`);
  }
  verifier(dit("intermediaire", /bloc « Ton employeur »/).length === 1, "intermédiaire : consigne directe vers le bloc visible");
  egal(texteAuNiveau({ texte: "a" }, "debutant"), "a", "texteAuNiveau : sans variante, texte inchangé");
  const renvoi = "Dans « Mon profil », puis « Trajectoire » (onglet Retraite, l'onglet « Rééquilibrage ») ; « Mon plan » et la retraite.";
  egal(nomsAuNiveau(renvoi, "debutant"), "Dans « Ma situation », puis « Mon avenir » (onglet Ma retraite, l'onglet « Mon plan du mois ») ; « Mon plan » et la retraite.", "nomsAuNiveau : noms des pages du niveau Débutant");
  egal([nomsAuNiveau(renvoi, "intermediaire"), nomsAuNiveau(renvoi, "avance")], [renvoi, renvoi], "nomsAuNiveau : texte inchangé aux autres niveaux");
}

// ---------------------------------------------------------------- cohérence MATRICE ↔ index.html
const html = readFileSync(new URL("./index.html", import.meta.url), "utf8");
const lignes = html.split("\n");
const dm = (l) => l?.match(/data-min="([a-z]+)"/)?.[1];
for (const [cle, min] of Object.entries(MATRICE.profil)) {
  // Un bloc est repéré par sa légende ou par le titre de sa section repliable (le data-min est sur le panneau, ligne précédente) ; le reste par son id.
  const iLegende = lignes.findIndex((l) => /<(legend|summary)/.test(l) && l.replace(/<[^>]*>/g, "").trim().startsWith(cle));
  const iId = lignes.findIndex((l) => l.includes(`id="${cle}"`) || l.includes(`for="${cle}"`));
  const ligne = iLegende >= 0 && iId < 0 ? lignes[iLegende - 1] : lignes[iId];
  egal(dm(ligne), min, `data-min de « ${cle} » dans index.html`);
}
// PEA du conjoint : la case et ses détails se saisissent au même niveau (« Foyer » : intermédiaire)
for (const id of ["c-pea", "c-pea-date", "c-pea-etab", "c-pea-vers"]) {
  verifier(!MATRICE.profil[id] && !dm(lignes.find((l) => l.includes(`id="${id}"`))), `${id} : visible dès que le bloc « Foyer » l'est`);
}
// Rééquilibrage : chaque clé de MATRICE.reequilibrage a son id et son data-min dans le gabarit de app.js
// Source des gabarits de rendu : app.js + ui/commun.js + vues/*.js (ordre trié), depuis le découpage en modules de vue
const sourcesRendu = ["app.js", "ui/commun.js", ...readdirSync(new URL("./vues/", import.meta.url)).filter((f) => f.endsWith(".js")).sort().map((f) => `vues/${f}`)];
const appJs = sourcesRendu.map((f) => readFileSync(new URL(`./${f}`, import.meta.url), "utf8")).join("\n").split("\n");
for (const [cle, min] of Object.entries(MATRICE.reequilibrage)) {
  const ligne = appJs.find((l) => l.includes(`id="${cle}"`));
  egal(ligne?.match(/data-min="([a-z]+)"/)?.[1], min, `data-min de « ${cle} » dans app.js`);
}
// Trajectoire : chaque clé de MATRICE.trajectoire porte son data-min dans index.html ou dans le gabarit de app.js
for (const [cle, min] of Object.entries(MATRICE.trajectoire)) {
  const ligne = lignes.find((l) => l.includes(`id="${cle}"`)) ?? appJs.find((l) => l.includes(`id="${cle}"`));
  egal(ligne?.match(/data-min="([a-z]+)"/)?.[1], min, `data-min de « ${cle} » (trajectoire)`);
}
// Retraite : chaque clé de MATRICE.retraite porte son data-min dans le gabarit de rendreRetraite() (app.js)
for (const [cle, min] of Object.entries(MATRICE.retraite)) {
  const ligne = appJs.find((l) => l.includes(`id="${cle}"`));
  egal(ligne?.match(/data-min="([a-z]+)"/)?.[1], min, `data-min de « ${cle} » (retraite)`);
}
verifier(appJs.some((l) => l.includes('id="ret-simple"') && l.includes('data-seul="debutant"')) && appJs.some((l) => l.includes('id="ret-verdict-bloc"') && l.includes('data-seul="debutant"')), "retraite débutant : réglages et verdict (data-seul)");
verifier(/if \(niveauCourant\(\) === "debutant"\) \{ rendreRetraiteDebutant\(\)/.test(appJs.join("\n")), "retraite : le niveau Débutant a sa propre page");
verifier(appJs.some((l) => l.includes('id="tr-avenir"') && l.includes('data-seul="debutant"')), "panneau « Mon avenir en 3 chiffres » (data-seul)");
verifier(/siNiveau\("avance", \(\) => `<section class="panneau" id="bloc-crise"/.test(appJs.join("\n")) && /siNiveau\("intermediaire", \(\) => `<section class="panneau" id="tr-eventail"/.test(appJs.join("\n")), "crise et éventail produits via siNiveau");
verifier(/siNiveau\("avance", \(\) => blocRythme\(res\)\)/.test(appJs.join("\n")) && /siNiveau\("intermediaire", \(\) => blocPocheBourse\(res\)\)/.test(appJs.join("\n")), "panneaux coûteux produits via siNiveau");
verifier(appJs.some((l) => l.includes('id="res-bourse-debutant"') && l.includes('data-seul="debutant"')), "ligne bourse débutant (data-seul)");
egal(dm(lignes.find((l) => l.includes('id="lien-suivi"'))), MATRICE.onglets.suivi, "data-min de l'onglet Suivi");
egal(dm(lignes.find((l) => l.includes('id="lien-plan"'))), MATRICE.onglets.plan, "data-min de l'onglet Mon plan");
// Transmission : chaque clé de MATRICE.transmission porte son data-min dans index.html ou dans le gabarit de rendreTransmission() (app.js)
for (const [cle, min] of Object.entries(MATRICE.transmission)) {
  const ligne = lignes.find((l) => l.includes(`id="${cle}"`)) ?? appJs.find((l) => l.includes(`id="${cle}"`));
  egal(dm(ligne), min, `data-min de « ${cle} » (Transmission)`);
}
egal(dm(lignes.find((l) => l.includes('id="lien-transmission"'))), MATRICE.onglets.transmission, "data-min de l'onglet Transmission");
const valeursHtml = [...html.matchAll(/data-min="([^"]*)"/g)].map((m) => m[1]);
verifier(valeursHtml.length > 0 && valeursHtml.every((v) => v === "intermediaire" || v === "avance"), "valeurs data-min valides");
verifier(/html\[data-niveau="debutant"\] \[data-min="intermediaire"\]/.test(html) && /\[data-seul="debutant"\]/.test(html), "règles CSS de masquage présentes");
verifier(!/<script(?![^>]*\bsrc=)[^>]*>/.test(html), "aucun script inline (CSP stricte)");

// ---------------------------------------------------------------- réglages avancés actifs
const VIDE = {
  age: 30, pays: "FR", creditsMensuels: 0, futur: { actif: false }, placements: {}, projetRP: { actif: false, ptz: { actif: false } },
  abondement: { actif: false }, independant: { forme: "" }, foyer: { actif: false }, tmi: undefined,
};
const copie = (o) => JSON.parse(JSON.stringify(o));
egal(reglagesAvancesActifs(VIDE, "debutant", VIDE), [], "profil par défaut : aucun réglage avancé");
egal(reglagesAvancesActifs(null, "debutant", VIDE), [], "profil absent toléré");

const riche = copie(VIDE);
Object.assign(riche, {
  pays: "BE", tmi: "30", profilRisque: "prudent", enfants: 2, creditsMensuels: 300, salaireDans10Ans: 4000,
  futur: { actif: true }, projetLocatif: { actif: true }, projetRP: { actif: true, ptz: { actif: true } },
  frais: { av: 0.8 }, foyer: { actif: true }, abondement: { actif: true }, evenements: [{ type: "voiture" }],
  independant: { forme: "microBnc" }, retraite: { modePension: "manuel" }, placements: { livretA: 1000, scpi: 5000 },
});
const deb = reglagesAvancesActifs(riche, "debutant", VIDE), inter = reglagesAvancesActifs(riche, "intermediaire", VIDE);
verifier(deb.length === 16, `débutant : 16 réglages attendus, obtenu ${deb.length}`);
verifier(new Set(deb.map((r) => r.libelle)).size === deb.length, "pas de doublon de libellé");
verifier(inter.length === 7 && inter.every((r) => r.niveauRequis === "avance"), "intermédiaire : seuls les réglages avancés restent signalés");
egal(reglagesAvancesActifs(riche, "avance", VIDE), [], "avancé : rien n'est masqué donc rien n'est signalé");
egal(niveauLePlusBas(deb), "intermediaire", "« Les voir » ouvre le niveau le plus bas utile");
egal(niveauLePlusBas(inter), "avance", "« Les voir » : niveau avancé quand seuls des réglages avancés sont actifs");
egal(reglagesAvancesActifs({ ...copie(VIDE), pays: "FR", futur: { actif: false } }, "debutant", VIDE), [], "valeurs par défaut non signalées");
const pur = copie(riche); reglagesAvancesActifs(pur, "debutant", VIDE);
egal(pur, riche, "le profil n'est jamais modifié");
egal(reglagesAvancesActifs({ ...copie(VIDE), placements: { pea: 9000, livretA: 500 } }, "debutant", VIDE), [], "comptes essentiels ne déclenchent pas « Autres »");
const sansAutres = { ...copie(VIDE), placements: { pea: 9000, cto: 1000, assuranceVieUC: 500, lep: 300, livretJeune: 100, ldds: 5 } };
egal(reglagesAvancesActifs(sansAutres, "debutant", VIDE), [], "CTO, assurance-vie UC, LEP et Livret Jeune sont des comptes regroupés, pas des « Autres »");
for (const c of ["per", "scpi", "orPhysique", "plateformeCrypto", "coldWallet", "epargneSalariale", "pel"]) {
  verifier(reglagesAvancesActifs({ ...copie(VIDE), placements: { [c]: 1 } }, "debutant", VIDE).length === 1, `${c} non nul : compté dans les réglages avancés`);
}

// ---------------------------------------------------------------- libellés par niveau (une seule table)
egal(["profil", "reequilibrage", "trajectoire", "retraite", "ideale", "fiches"].map((v) => libelleOnglet(v, "debutant")), ["1. Ma situation", "2. Mon plan du mois", "3. Mon avenir", "4. Ma retraite", "Épargne idéale", "Fiches"], "libellés d'onglets en débutant");
for (const n of ["intermediaire", "avance"]) egal(["profil", "reequilibrage", "trajectoire", "retraite", "ideale", "suivi", "fiches", "plan"].map((v) => libelleOnglet(v, n)), ["1. Mon profil", "2. Rééquilibrage", "3. Trajectoire", "4. Retraite", "Épargne idéale", "Suivi", "Fiches", "Mon plan"], `libellés d'onglets en ${n} = libellés actuels`);
egal([suiteVue("reequilibrage", "intermediaire"), suiteVue("trajectoire", "intermediaire"), suiteVue("retraite", "intermediaire")], ["voir mon rééquilibrage", "trajectoire", "ta retraite"], "boutons « Étape N » : textes actuels conservés");
egal([suiteVue("reequilibrage", "debutant"), suiteVue("trajectoire", "debutant"), suiteVue("retraite", "debutant")], ["voir mon plan du mois", "mon avenir", "ma retraite"], "boutons « Étape N » en débutant");
verifier(Object.values(LIBELLES_VUES).every((e) => NIVEAUX.every((n) => e[n]?.nom && e[n]?.suite)), "chaque vue a un nom et une suite aux 3 niveaux");
egal([nomVue("inconnue", "debutant"), libelleOnglet("profil", "n'importe quoi")], ["", "1. Mon profil"], "vue inconnue vide ; niveau inconnu traité comme avancé");
// Ancres et identifiants inchangés ; chaque data-lib du HTML désigne une vue de la table
for (const [ancre, id] of [["#mon-profil", "lien-profil"], ["#reequilibrage", "lien-reequilibrage"], ["#trajectoire", "lien-trajectoire"], ["#retraite", "lien-retraite"], ["#epargne-ideale", "lien-ideale"], ["#fiches", "lien-fiches"]]) verifier(html.includes(`<a href="${ancre}" id="${id}"`), `ancre ${ancre} et id ${id} inchangés`);
verifier(html.includes('<a href="#accueil" id="lien-accueil"'), "onglet Accueil présent");
egal(["accueil", "reequilibrage", "trajectoire", "retraite", "profil"].map((v) => nomCourt(v, "debutant")), ["Accueil", "Ce mois-ci", "Avenir", "Retraite", "Situation"], "barre du bas en débutant");
for (const n of ["intermediaire", "avance"]) egal(["accueil", "reequilibrage", "trajectoire", "retraite", "profil"].map((v) => nomCourt(v, n)), ["Accueil", "Ce mois-ci", "Trajectoire", "Retraite", "Profil"], `barre du bas en ${n}`);
// Un conteneur qui porte le nom d'une ancre d'onglet fait défiler la page jusqu'à lui à l'ouverture
for (const [, ancre] of html.matchAll(/<a href="#([a-z-]+)" id="lien-/g)) verifier(!html.includes(`id="${ancre}"`), `aucun élément ne porte l'identifiant « ${ancre} » (ancre d'onglet)`);
const refs = [...html.matchAll(/data-lib(?:-suite)?="([a-z]+)"/g)].map((m) => m[1]);
verifier(refs.length >= 8 && refs.every((v) => LIBELLES_VUES[v]), "data-lib / data-lib-suite : toutes les vues existent dans la table");

// ---------------------------------------------------------------- matrice : valeurs et couples (niveau, élément)
const toutes = Object.entries(MATRICE).flatMap(([ecran, table]) => Object.entries(table).map(([cle, min]) => [ecran, cle, min]));
verifier(toutes.length > 20, `la matrice n'est pas vide (${toutes.length} entrées)`);
for (const [ecran, cle, min] of toutes) verifier(min === "intermediaire" || min === "avance", `MATRICE.${ecran}.${cle} : valeur valide (« ${min} »)`);
for (const min of [undefined, "", "intermediaire", "avance"]) for (const n of NIVEAUX) {
  const attendu = !min || rang(n) >= rang(min);
  verifier(visible(min, n) === attendu, `visible(${JSON.stringify(min)}, ${n}) = ${attendu}`);
}
for (const n of ["inconnu", undefined, null, ""]) {
  egal(rang(n), 2, `rang(${JSON.stringify(n)}) : valeur inconnue → avancé`);
  verifier(visible("avance", n) && visible("intermediaire", n), `visible(…, ${JSON.stringify(n)}) : niveau inconnu voit tout`);
}
verifier(visible("valeur-inconnue", "debutant") === false && visible("valeur-inconnue", "avance") === true, "data-min inconnu : traité comme avancé (masqué sous « avance »)");

// ---------------------------------------------------------------- copies locales des profils d'app.js (app.js touche au DOM : non importable en Node)
const clone = (x) => JSON.parse(JSON.stringify(x));
const SUCCESSION_DEFAUT = { union: "mariage", regime: "communaute_legale", optionConjoint: "auto", donationDernierVivant: false, enfantsNonCommuns: 0, testament: false, enfantMineurAuFoyer: false, biensPropres: 0, patrimoineConjointPropre: 0, clauseAV: "conjoint_puis_enfants", quotiteAssuranceEmprunteur: 100, donationAnterieure: { annee: null, montantParEnfant: 0 }, projetDonation: { valeur: 0, croissance: 3, annees: 15 } };
const PTZ_DEFAUT = { actif: false, zone: "B1", tranche: 2, typeOperation: "collectifNeuf", personnes: null, travauxPctCout: 0 };
const PROFIL_EXEMPLE = {
  age: 32, salaireNetMensuel: 3200, epargneMensuelle: 1000, depensesMensuelles: 2200, tmi: "30",
  pays: "FR", statutPro: "stable", eligibleLEP: false, creditsMensuels: 0, credits: [],
  comptesEtrangers: [], tauxChange: {}, scpiDetail: { partEtrangere: 0, impotEtranger: 0, delaiJouissanceMois: null },
  futur: { actif: false, age: 40, capital: null, salaire: null, epargne: null },
  proprietaire: false, loyerMensuel: 900,
  placements: { livretA: 22950, ldds: 12000, livretBancaire: 5050, assuranceVie: 25000, assuranceVieUC: 0, pea: 30000, cto: 0, orPhysique: 0, plateformeCrypto: 5000, coldWallet: 0, scpi: 0, per: 0 },
  pea: { ouvert: true, dateOuverture: "2023-03", versements: 26000, etablissement: "Banque traditionnelle" },
  assuranceVie: { ouverte: true, dateOuverture: "2019-06", type: "Banque traditionnelle" },
  projetRP: { actif: true, prix: 320000, type: "ancien", imperatif: false, horizonAnnees: 3, aideFamiliale: 0, ageChoisi: null, departement: "", commune: "", typeLogement: "appartement", surface: null, ptz: { ...PTZ_DEFAUT }, loyerEquivalent: null, chargesCoproMensuelles: null },
  salaireDans10Ans: null, rythmeReequilibrage: "", avPartEuros: 100,
  logement: { usage: "rp", origine: "achat", part: 100, valeur: null, creditRestant: 0, tauxCredit: 1.3, assuranceCredit: 0, finCredit: null, departement: "", commune: "", typeLogement: "appartement", surface: null },
  abondement: { acces: "?", actif: false, plan: "pereco", taux: null, plafond: null, interessement: null, placer: true, surInteressement: false },
  independant: { forme: "", ca: 0, resultat: 0, remunerationNette: 0, capital: 0, distribution: 100, vl: false },
  foyer: { actif: false, statut: "marie" },
  conjoint: { prenom: "", age: 31, salaireNetMensuel: 2400, pea: { ouvert: false, versements: 0, etablissement: "" } },
  succession: clone(SUCCESSION_DEFAUT),
};
const PROFIL_VIDE = {
  age: 30, salaireNetMensuel: 0, epargneMensuelle: 0, depensesMensuelles: 0, proprietaire: false, loyerMensuel: 0,
  pays: "FR", statutPro: "", eligibleLEP: false, creditsMensuels: 0, credits: [],
  comptesEtrangers: [], tauxChange: {}, scpiDetail: { partEtrangere: 0, impotEtranger: 0, delaiJouissanceMois: null },
  futur: { actif: false, age: null, capital: null, salaire: null, epargne: null },
  placements: {}, pea: { ouvert: false, versements: 0, etablissement: "" }, assuranceVie: { ouverte: false, type: "" },
  projetRP: { actif: false, prix: 0, type: "ancien", imperatif: false, horizonAnnees: 0, aideFamiliale: 0, ageChoisi: null, departement: "", commune: "", typeLogement: "appartement", surface: null, ptz: { ...PTZ_DEFAUT }, loyerEquivalent: null, chargesCoproMensuelles: null },
  salaireDans10Ans: null, rythmeReequilibrage: "", avPartEuros: 100,
  logement: { usage: "rp", origine: "achat", part: 100, valeur: null, creditRestant: 0, tauxCredit: null, assuranceCredit: 0, finCredit: null, departement: "", commune: "", typeLogement: "appartement", surface: null },
  abondement: { acces: "?", actif: false, plan: "pereco", taux: null, plafond: null, interessement: null, placer: true, surInteressement: false },
  independant: { forme: "", ca: 0, resultat: 0, remunerationNette: 0, capital: 0, distribution: 100, vl: false },
  foyer: { actif: false, statut: "marie" },
  conjoint: { prenom: "", age: 30, salaireNetMensuel: 0, pea: { ouvert: false, versements: 0, etablissement: "" } },
  succession: clone(SUCCESSION_DEFAUT),
};
// Garde-fou : les copies suivent app.js (si un champ y est ajouté, ce test le rappelle)
const appSrc = ["./app.js", "./ui/commun.js"].map((f) => readFileSync(new URL(f, import.meta.url), "utf8")).join("\n"); // les profils par défaut vivent dans ui/commun.js
const litApp = (nom) => { const t = appSrc.match(new RegExp(`const ${nom} = (\\{\\n[\\s\\S]*?\\n\\});`))?.[1]; return t ? new Function("PTZ_DEFAUT", "clone", "SUCCESSION_DEFAUT", `return ${t};`)(PTZ_DEFAUT, clone, SUCCESSION_DEFAUT) : null; };
egal(SUCCESSION_DEFAUT, new Function(`return ${appSrc.match(/const SUCCESSION_DEFAUT = (\{.*\});/)?.[1]};`)(), "copie de SUCCESSION_DEFAUT identique à celle d'app.js");
egal(PROFIL_EXEMPLE, litApp("PROFIL_EXEMPLE"), "copie de PROFIL_EXEMPLE identique à celle d'app.js");
egal(PROFIL_VIDE, litApp("PROFIL_VIDE"), "copie de PROFIL_VIDE identique à celle d'app.js");

// ---------------------------------------------------------------- réglages avancés : profil vide et profil Exemple
for (const n of NIVEAUX) egal(reglagesAvancesActifs(copie(PROFIL_VIDE), n, PROFIL_VIDE), [], `profil vide : aucun réglage avancé en ${n}`);
const exDeb = reglagesAvancesActifs(copie(PROFIL_EXEMPLE), "debutant", PROFIL_VIDE);
const exInter = reglagesAvancesActifs(copie(PROFIL_EXEMPLE), "intermediaire", PROFIL_VIDE);
const exAv = reglagesAvancesActifs(copie(PROFIL_EXEMPLE), "avance", PROFIL_VIDE);
egal(reglagesAvancesActifs(copie(PROFIL_EXEMPLE), "debutant", PROFIL_EXEMPLE), [], "profil d'exemple comparé à lui-même : aucun réglage signalé");
const exTmi = copie(PROFIL_EXEMPLE); exTmi.tmi = String(exTmi.tmi) === "11" ? "30" : "11";
egal(reglagesAvancesActifs(exTmi, "debutant", PROFIL_EXEMPLE).map((r) => r.libelle), ["Tranche d'imposition saisie à la main"], "exemple modifié (tmi) : seule la tranche est signalée");
const exAutres = copie(PROFIL_EXEMPLE), cptAutre = COMPTES_AUTRES[0];
exAutres.placements = { ...exAutres.placements, [cptAutre]: (Number(exAutres.placements?.[cptAutre]) || 0) + 1234 };
egal(reglagesAvancesActifs(exAutres, "debutant", PROFIL_EXEMPLE).map((r) => r.libelle), ["Placements détaillés dans des comptes « Autres »"], "exemple avec un compte « Autres » modifié : la règle « Autres » est signalée");
egal(reglagesAvancesActifs({ ...copie(PROFIL_VIDE), placements: { [cptAutre]: 500 } }, "debutant", PROFIL_VIDE).map((r) => r.libelle), ["Placements détaillés dans des comptes « Autres »"], "profil vide avec un compte « Autres » > 0 : règle signalée (non-régression)");
verifier(exDeb.length > 0, `profil Exemple : réglages avancés signalés en débutant (${exDeb.map((r) => r.libelle).join(" ; ")})`);
verifier(exInter.length < exDeb.length, `profil Exemple : liste plus courte en intermédiaire (${exInter.length} < ${exDeb.length})`);
egal(exAv, [], "profil Exemple : rien de signalé en avancé");

// ---------------------------------------------------------------- Débutant : or et bitcoin en une seule ligne facultative
{
  const v = (enveloppe, montant, sens = "versement") => ({ sens, enveloppe, montant });
  const M = [v("pea", 500), v("orPhysique", 60), v("plateformeCrypto", 40), v("coldWallet", 10), v("plateformeCrypto", 200, "retrait")], total = (L) => L.reduce((s, m) => s + m.montant, 0);
  const avant = JSON.stringify(M), D = regrouperFacultatifs(M, "debutant", PLAN);
  egal(D.map((m) => [m.libelle ?? m.enveloppe, m.montant]), [["pea", 500], ["Or et bitcoin (facultatif)", 110], ["plateformeCrypto", 200]], "débutant : or et bitcoin en une ligne, la vente reste à part");
  egal(D[1].fiches, ["or", "bitcoin"], "la ligne facultative mène aux deux fiches");
  for (const n of NIVEAUX) egal(total(regrouperFacultatifs(M, n, PLAN)), total(M), `${n} : même total des mouvements`);
  egal([regrouperFacultatifs(M, "intermediaire", PLAN), regrouperFacultatifs(M, "avance", PLAN)], [M, M], "intermédiaire et avancé : mouvements inchangés");
  egal(JSON.stringify(M), avant, "les mouvements du calcul ne sont pas modifiés");
  egal([[v("orPhysique", 60)], [v("coldWallet", 60)], [v("pea", 60)], []].map((L) => regrouperFacultatifs(L, "debutant", PLAN).map((m) => m.libelle)), [["Or (facultatif)"], ["Bitcoin (facultatif)"], [undefined], []], "un seul des deux : la ligne ne nomme que celui-là");
}

// ---------------------------------------------------------------- invariance des calculs : le niveau ne doit jamais atteindre le moteur
const profilsTest = { Exemple: copie(PROFIL_EXEMPLE) };
for (const [nom, capital, age] of [["prudent 4 000 €", 4000, 25], ["prudent 45 000 €", 45000, 40], ["prudent 180 000 €", 180000, 55]]) {
  profilsTest[nom] = { ...copie(PROFIL_EXEMPLE), age, placements: repartirGroupe(PLAN, "bourse", capital / 2, repartirGroupe(PLAN, "livrets", capital / 2)), pea: { ouvert: true, dateOuverture: "2021-01", versements: 0, etablissement: "" }, projetRP: { ...copie(PROFIL_VIDE.projetRP) } };
}
for (const [nom, p] of Object.entries(profilsTest)) {
  const avant = JSON.stringify(analyser(copie(PLAN), copie(p)));
  verifier(avant.length > 1000, `analyser(${nom}) produit un résultat complet`);
  const profilCopie = copie(p);
  for (const n of [...NIVEAUX, "avance", "debutant"]) { // aller-retour de niveaux : tout ce que niveaux.js sait faire d'un profil
    reglagesAvancesActifs(profilCopie, n, PROFIL_VIDE);
    niveauLePlusBas(reglagesAvancesActifs(profilCopie, n, PROFIL_VIDE));
  }
  egal(profilCopie, p, `${nom} : le profil n'est pas modifié par les niveaux`);
  const apres = JSON.stringify(analyser(copie(PLAN), profilCopie));
  verifier(avant === apres, `${nom} : analyser() strictement identique avant/après un aller-retour de niveau`);
}
for (const f of ["moteur.js", "projection.js", "fiscal.js", "pension.js"]) {
  const src = readFileSync(new URL(`./${f}`, import.meta.url), "utf8");
  verifier(!/niveaux\.js/.test(src) && !/dataset\.niveau|niveauCourant/.test(src), `${f} n'importe pas niveaux.js et ne lit pas le niveau`);
}
verifier(!/from "\.\/(app|assistant)\.js"/.test(readFileSync(new URL("./niveaux.js", import.meta.url), "utf8")) && !/document|window|localStorage/.test(readFileSync(new URL("./niveaux.js", import.meta.url), "utf8").replace(/\/\*[\s\S]*?\*\/|\/\/.*$/gm, "")), "niveaux.js : aucun DOM, aucun stockage");

// ---------------------------------------------------------------- placements regroupés : repartirGroupe → totalGroupe stable
for (const groupe of ["livrets", "assuranceVie", "bourse"]) for (const montant of [0, 1000, 30000, 200000]) {
  const plac = { ...PROFIL_EXEMPLE.placements, lep: 0 };
  const r = repartirGroupe(PLAN, groupe, montant, plac, PROFIL_EXEMPLE);
  verifier(Math.abs(totalGroupe(r, groupe) - montant) <= 1, `groupe ${groupe}, ${montant} € : total conservé (${totalGroupe(r, groupe)})`);
  verifier(GROUPES_PLACEMENTS[groupe].every((id) => r[id] >= 0), `groupe ${groupe}, ${montant} € : aucun montant négatif`);
  egal(repartirGroupe(PLAN, groupe, totalGroupe(r, groupe), r, PROFIL_EXEMPLE), r, `groupe ${groupe}, ${montant} € : répartition idempotente`);
  for (const autre of Object.keys(GROUPES_PLACEMENTS).filter((g) => g !== groupe)) egal(totalGroupe(r, autre), totalGroupe(plac, autre), `groupe ${groupe} : le groupe ${autre} n'est pas touché`);
  egal(plac.livretA, PROFIL_EXEMPLE.placements.livretA, "repartirGroupe ne mute pas les placements d'entrée");
}
{
  const plac = { per: 4000, scpi: 100 };
  egal(repartirGroupe(PLAN, "autres", 99999, plac), plac, "groupe « autres » : lecture seule, copie inchangée");
  egal(totalGroupe(repartirGroupe(PLAN, "livrets", -50, { livretA: 10 }), "livrets"), 0, "montant négatif : traité comme 0");
  egal(totalGroupe({}, "inconnu"), 0, "groupe inconnu : total 0");
}

// ---------------------------------------------------------------- service worker : le shell contient tous les modules importés
{
  const sw = readFileSync(new URL("./service-worker.js", import.meta.url), "utf8");
  const shell = [...(sw.match(/const SHELL = \[([\s\S]*?)\];/)?.[1].matchAll(/"([^"]+)"/g) ?? [])].map((m) => m[1]);
  verifier(shell.includes("niveaux.js") && shell.includes("index.html") && shell.includes("manifest.json") && shell.includes("favicon.svg"), "SHELL : niveaux.js, index.html, manifest.json et favicon.svg présents");
  for (const f of shell.filter((x) => x !== "./")) verifier(existsSync(new URL(`./${f}`, import.meta.url)), `SHELL : ${f} existe sur le disque`);
  for (const f of shell.filter((x) => x.endsWith(".js") && x !== "service-worker.js")) {
    const src = readFileSync(new URL(`./${f}`, import.meta.url), "utf8");
    // Imports relatifs (./ et ../) résolus depuis le dossier du fichier importeur (vues/*.js importent ../ui/commun.js et ./trajectoire.js)
    for (const m of src.matchAll(/(?:from|import)\s*\(?\s*"(\.{1,2}\/[a-z0-9-]+(?:\/[a-z0-9-]+)*\.js)"/g)) {
      const cible = new URL(m[1], `http://x/${f}`).pathname.slice(1);
      verifier(shell.includes(cible), `SHELL : ${cible} (importé par ${f}) est pré-caché`);
    }
  }
  verifier(/CACHE_VERSION = "plan-patrimoine-[0-9a-f]{12}";/.test(sw), "CACHE_VERSION dérivée de l'empreinte du shell (outils/empreinte-shell.mjs ; polices locales dans le shell)");

  // Zéro CDN tiers (CLAUDE.md) : CSP sans hôte externe, index.html sans ressource externe, polices locales pré-cachées
  const entetes = readFileSync(new URL("./_headers", import.meta.url), "utf8");
  const csp = entetes.match(/^\s*Content-Security-Policy:\s*(.+)$/m)?.[1] ?? "";
  verifier(csp.length > 0, "_headers : Content-Security-Policy présente");
  verifier(!/https?:\/\//i.test(csp), "CSP sans hôte tiers (aucun http(s):// : Google Fonts, CDN…)");
  verifier(/default-src 'self'/.test(csp) && /font-src 'self'(;|$)/.test(csp), "CSP : default-src 'self' et font-src 'self'");
  const html = readFileSync(new URL("./index.html", import.meta.url), "utf8");
  const externes = [...html.matchAll(/<(?:link|script)\b[^>]*\b(?:href|src)="(https?:)?\/\/[^"]+"|@import\s+(?:url\()?["']?https?:|url\(\s*["']?https?:/gi)].map((m) => m[0]);
  verifier(externes.length === 0, `index.html : aucune ressource externe (link/script/@import/url) — trouvé : ${externes.join(" | ") || "aucune"}`);
  for (const m of html.matchAll(/url\("(vendor\/fonts\/[^"]+\.woff2)"\)/g)) {
    verifier(shell.includes(m[1]), `SHELL : police ${m[1]} (index.html) est pré-cachée`);
    verifier(existsSync(new URL(`./${m[1]}`, import.meta.url)), `police ${m[1]} existe sur le disque`);
  }
  verifier(/@font-face[^}]*font-family:\s*"Inter"/.test(html) && /@font-face[^}]*font-family:\s*"Manrope"/.test(html), "index.html : @font-face Inter et Manrope déclarés");
}

// Mode discrétion et téléchargements (lecture de app.js, sans DOM)
{
  const app = readFileSync(new URL("./app.js", import.meta.url), "utf8");
  const debut = app.indexOf("async function telechargerFichier");
  const fin = debut < 0 ? -1 : app.indexOf("\n}\n", debut);
  const corps = debut < 0 ? "" : app.slice(debut, fin);
  const hors = app.slice(0, Math.max(debut, 0)) + app.slice(fin < 0 ? 0 : fin);
  verifier(debut >= 0 && /etat\.downloads\.save\(/.test(corps), "app.js : telechargerFichier appelle etat.downloads.save");
  verifier(!/etat\.downloads\.save\(/.test(hors), "app.js : etat.downloads.save n'est appelé que dans telechargerFichier");
  verifier(/OPTIONS_OBSERVATEUR_DISCRET\s*=\s*\{[^}]*attributes:\s*true/.test(app), "app.js : l'observateur du mode discret déclare attributes: true");
  verifier(/import \{[^}]*masquerTexte[^}]*\} from "\.\/discretion\.js"/.test(app), "app.js : importe discretion.js");
}

console.log(`test_niveaux : ${resultats.ok} vérifications OK, ${resultats.echecs.length} échec(s)`);
for (const e of resultats.echecs) console.error("  ✗", e);
if (resultats.echecs.length) process.exitCode = 1;
