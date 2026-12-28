// Parcours « Mon plan en 5 questions » : 5 questions, puis un nouveau profil pré-rempli (profilDepuisDecouverte, moteur.js).
// Aucun effet de bord au niveau du module : les écouteurs sont posés par monterDecouverte(), appelée une fois par app.js.
import { PLAN } from "../plan.js";
import { capitalDe, profilDepuisDecouverte } from "../moteur.js";
import { NIVEAUX, nomsAuNiveau } from "../niveaux.js";
import { $, clone, memo, etat, proches, echapper, PROFIL_VIDE, estExempleIntact } from "./commun.js";
import { profilModifie, sauverProfilCourant, nouvelId, ecrireDoc, choisirProfil, chargerDansFormulaire, rendreEtatProfil } from "./proches.js";
import { niveauCourant, appliquerNiveau, rendreVue } from "../app.js";
// ---------------------------------------------------------------- parcours « Mon plan en 5 questions »
// 5 questions → un nouveau profil « Découverte » pré-rempli avec des hypothèses prudentes (les autres profils ne sont jamais modifiés).
const OBJECTIFS_DECOUVERTE = [
  { id: "rp", libelle: "Acheter ma résidence principale", detail: "Le plan met de côté l'apport et vérifie si l'achat est finançable (prix de départ prudent, modifiable ensuite)." },
  { id: "epargne", libelle: "Faire fructifier mon épargne", detail: "Le plan répartit ton capital et ton épargne mensuelle selon ton âge et ton capital, sans projet particulier." },
  { id: "retraite", libelle: "Préparer ma retraite / mon indépendance financière", detail: "Le plan vise un revenu égal à tes dépenses actuelles, avec un départ à 60 ans si ton âge le permet ; la retraite publique est estimée automatiquement. Déjà à la retraite ? Le plan vérifie que ton argent dure." },
];
const ETAPES_DECOUVERTE = [
  { cle: "age", titre: "Quel âge as-tu ?", unite: "ans", min: 18, max: 80, pas: 1, aide: "Il sert à fixer la part de risque : plus on est jeune, plus le plan en accepte." },
  { cle: "salaireNetMensuel", titre: "Combien gagnes-tu par mois ?", unite: "€ par mois", min: 1, max: 100000, pas: 50, aide: "Ton salaire net après impôt, ou ta pension si tu es à la retraite (même approximatif). Ce montant sert à estimer tes dépenses, ton impôt et ce que la banque te prêterait." },
  { cle: "epargneMensuelle", titre: "Combien mets-tu de côté chaque mois ?", unite: "€ par mois", min: 0, max: 100000, pas: 50, aide: "Ce que tu peux épargner sans te priver. 0 est une réponse valable : le reste de ton revenu est compté comme dépenses." },
  { titre: "Qu'as-tu déjà de côté ?", aide: "Des montants approximatifs suffisent, hors immobilier. Laisse vide ce que tu n'as pas. Le plan part de ces placements tels qu'ils sont ; tu pourras préciser chaque compte ensuite dans « Mon profil ».", champs: [
    { cle: "livrets", libelle: "Livrets et comptes d'épargne, en €" },
    { cle: "bourse", libelle: "Bourse (PEA, compte-titres), en €" },
    { cle: "assuranceVie", libelle: "Assurance-vie, en €" },
  ], min: 0, max: 100000000, pas: 500 },
  { cle: "objectif", titre: "Quel est ton objectif principal ?", choix: true },
];
const decouverte = { etape: 0, rep: {} };

export function profilEstVierge(p) { return !(Number(p.salaireNetMensuel) > 0) && capitalDe(p) === 0; } // fonction (et non const) : appelée dès le premier rendu du profil
/** Le profil d'exemple est affiché tel quel : ni alertes, ni conseils présentés comme personnels. */
export function exempleAffiche() { return proches.courant.col === "exemple" && !etat.partage && !etat.simulation && estExempleIntact(etat.profil); }
export function majCtaDecouverte() {
  const el = $("#cta-decouverte"); if (!el) return;
  const exemple = exempleAffiche();
  el.hidden = !exemple && !profilEstVierge(etat.profil);
  $("#cta-decouverte-titre").textContent = exemple ? "Ceci est un profil d'exemple, pas le tien." : "Nouveau ici ?";
}

function rendreDecouverte() {
  const E = ETAPES_DECOUVERTE[decouverte.etape], n = ETAPES_DECOUVERTE.length, derniere = decouverte.etape === n - 1;
  $("#decouverte-progres").innerHTML = ETAPES_DECOUVERTE.map((_, i) => `<span class="${i <= decouverte.etape ? "fait" : ""}"></span>`).join("");
  let corps = `<p class="small muted" style="margin:0">Question ${decouverte.etape + 1} sur ${n}</p><h3>${echapper(E.titre)}</h3>`;
  if (E.choix) {
    corps += `<div class="dec-choix" role="radiogroup" aria-label="${echapper(E.titre)}">${OBJECTIFS_DECOUVERTE.map((o) => `<label><input type="radio" name="dec-objectif" value="${o.id}"${decouverte.rep.objectif === o.id ? " checked" : ""}><span><b>${echapper(o.libelle)}</b><br><span class="small muted">${echapper(o.detail)}</span></span></label>`).join("")}</div>`;
  } else if (E.champs) {
    corps += E.champs.map((c) => `<div><label for="dec-${c.cle}" class="small muted">${echapper(c.libelle)}</label><input id="dec-${c.cle}" type="number" inputmode="decimal" min="${E.min}" max="${E.max}" step="${E.pas}" value="${decouverte.rep[c.cle] || ""}" placeholder="0"></div>`).join("")
      + `<p class="note" style="margin:0">${echapper(nomsAuNiveau(E.aide, niveauCourant()))}</p>`;
  } else {
    const v = decouverte.rep[E.cle];
    corps += `<div><label for="dec-champ" class="small muted">${echapper(E.unite)}</label><input id="dec-champ" type="number" inputmode="decimal" min="${E.min}" max="${E.max}" step="${E.pas}" value="${v ?? ""}" placeholder="0"></div><p class="note" style="margin:0">${echapper(E.aide)}</p>`;
  }
  corps += `<p class="dec-erreur" id="dec-erreur" role="alert"></p>`;
  $("#decouverte-corps").innerHTML = corps;
  $("#decouverte-accueil").hidden = !(premierLancement() && decouverte.etape === 0);
  $("#decouverte-retour").style.visibility = decouverte.etape === 0 ? "hidden" : "visible";
  $("#decouverte-suivant").textContent = derniere ? "Voir mon plan ✓" : "Suivant →";
  setTimeout(() => ($("#decouverte-corps input:checked") ?? $("#decouverte-corps input"))?.focus(), 0);
}

// Lit et contrôle la réponse de l'étape courante ; renvoie un message d'erreur ou null
function lireEtapeDecouverte() {
  const E = ETAPES_DECOUVERTE[decouverte.etape];
  if (E.choix) {
    const v = $("#decouverte-corps input:checked")?.value;
    if (!v) return "Choisis un objectif pour continuer.";
    decouverte.rep.objectif = v; return null;
  }
  if (E.champs) {
    for (const c of E.champs) {
      const el = $(`#dec-${c.cle}`), v = Number(el.value.trim().replace(",", ".")); // vide : 0
      if (el.validity.badInput || !Number.isFinite(v) || v < E.min || v > E.max) { el.focus(); return `${c.libelle.replace(/, en €$/, "")} : indique une valeur entre ${E.min.toLocaleString("fr-FR")} et ${E.max.toLocaleString("fr-FR")}.`; }
      decouverte.rep[c.cle] = v;
    }
    return null;
  }
  const brut = $("#dec-champ").value.trim().replace(",", ".");
  if (brut === "" || !Number.isFinite(Number(brut))) return "Indique un nombre.";
  const v = Number(brut);
  if (v < E.min || v > E.max) return `Indique une valeur entre ${E.min.toLocaleString("fr-FR")} et ${E.max.toLocaleString("fr-FR")}.`;
  if (E.cle === "epargneMensuelle" && v > decouverte.rep.salaireNetMensuel) return "Ton épargne mensuelle ne peut pas dépasser ton revenu.";
  decouverte.rep[E.cle] = E.cle === "age" ? Math.round(v) : v;
  return null;
}

export function ouvrirDecouverte() {
  decouverte.etape = 0; decouverte.rep = {};
  rendreDecouverte();
  const d = $("#decouverte");
  if (typeof d.showModal === "function") { if (!d.open) d.showModal(); } else d.setAttribute("open", "");
}
// Niveau jamais choisi : la Découverte est la première fenêtre que voit l'utilisateur
function premierLancement() { return !NIVEAUX.includes(memo.get("niveau")); }
function fermerDecouverte() { const d = $("#decouverte"); if (typeof d.close === "function") d.close(); else d.removeAttribute("open"); }

async function validerDecouverte() {
  const p = profilDepuisDecouverte(PLAN, decouverte.rep, PROFIL_VIDE);
  const premierChoix = premierLancement(); // niveau jamais choisi : la Découverte vaut choix du niveau Débutant
  let message;
  if (proches.auteur && proches.mode !== "lecture") {
    if (profilModifie()) sauverProfilCourant(); // les modifications en cours du profil actuel sont enregistrées avant de le quitter
    let nom = "Découverte", i = 2;
    while (proches.liste.some((x) => x.nom === nom)) nom = `Découverte ${i++}`;
    const id = nouvelId(), maj = new Date().toISOString();
    try {
      await ecrireDoc("profils", id, { nom, profil: clone(p), majLe: maj });
      if (!proches.liste.some((x) => x.id === id)) proches.liste.push({ id, nom, profil: clone(p), majLe: maj });
      choisirProfil({ col: "profils", id });
      message = `Profil « ${nom} » créé : tes autres profils n'ont pas changé. Ajuste-le dans « Mon profil ».`;
    } catch (err) {
      $("#dec-erreur").textContent = `Création impossible (${err?.code ?? "erreur"}). Réessaie dans un instant.`;
      return;
    }
  } else {
    // Pas de sauvegarde possible (mode lecture) : on passe par le profil Exemple, qui n'est jamais enregistré
    choisirProfil({ col: "exemple", id: "exemple" });
    chargerDansFormulaire(p);
    message = "Profil de découverte chargé, non enregistré : il disparaîtra si tu changes de profil.";
  }
  if (premierChoix) {
    appliquerNiveau("debutant");
    message += " Tu es en mode Débutant : change de niveau à tout moment en haut de la page (dans « Plus » sur téléphone).";
  }
  proches.statut = message; rendreEtatProfil();
  fermerDecouverte();
  if (location.hash === "#accueil") rendreVue(); else location.hash = "#accueil";
}

export function monterDecouverte() {
  $("#decouverte-form").addEventListener("submit", (e) => {
    e.preventDefault();
    const erreur = lireEtapeDecouverte();
    if (erreur) { $("#dec-erreur").textContent = erreur; return; }
    if (decouverte.etape < ETAPES_DECOUVERTE.length - 1) { decouverte.etape++; rendreDecouverte(); }
    else validerDecouverte();
  });
  $("#decouverte-retour").addEventListener("click", () => {
    const E = ETAPES_DECOUVERTE[decouverte.etape];
    if (E.champs) for (const c of E.champs) { const v = Number($(`#dec-${c.cle}`).value.trim().replace(",", ".")); if (Number.isFinite(v)) decouverte.rep[c.cle] = v; }
    else if (!E.choix) { const v = $("#dec-champ").value.trim().replace(",", "."); if (v !== "" && Number.isFinite(Number(v))) decouverte.rep[E.cle] = Number(v); } // garde la saisie en cours
    if (decouverte.etape > 0) { decouverte.etape--; rendreDecouverte(); }
  });
  $("#decouverte-fermer").addEventListener("click", fermerDecouverte);
  $("#decouverte-exemple").addEventListener("click", () => { fermerDecouverte(); location.hash = "#accueil"; });
  // Fermée sans répondre (bouton, Échap, clic à côté) : le niveau affiché (Débutant) est retenu, la fenêtre ne revient pas à chaque visite
  $("#decouverte").addEventListener("close", () => { if (premierLancement()) appliquerNiveau(niveauCourant()); });
  $("#decouverte").addEventListener("click", (e) => { if (e.target.id === "decouverte") fermerDecouverte(); }); // clic sur le fond
  $("#btn-decouverte").addEventListener("click", ouvrirDecouverte);
  $("#cta-decouverte-bouton").addEventListener("click", ouvrirDecouverte);
}
