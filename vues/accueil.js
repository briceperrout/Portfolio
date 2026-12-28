// Accueil : où j'en suis, quoi faire ce mois-ci, ce que ça donne plus tard. Même contenu aux trois niveaux, sauf
// l'or et le bitcoin, regroupés en une ligne facultative au niveau Débutant.
// Aucun calcul propre à cette vue : le résultat vient de rendreResultats() (app.js) et la projection de vues/projection-commune.js.
import { texteAuNiveau, regrouperFacultatifs, AVERTISSEMENT_FACULTATIF } from "../niveaux.js";
import { $, etat, echapper, proches, docCourant, COULEUR_FAMILLE } from "../ui/commun.js";
import { eur, pct, dureeTexte, grouperAllocation } from "../moteur.js";
import { eurEnviron, formulerChances, decouperPiste } from "../utilitaires.js";
import { projectionEnCache, obtenirProjection, chiffresAvenir } from "./projection-commune.js";
import { verdictRetraite, VERDICT_RETRAITE } from "./retraite.js";
import { resumeAchat } from "./trajectoire.js";
import { suiviCourant } from "./suivi.js";
import { exempleAffiche, ouvrirDecouverte } from "../ui/decouverte.js";
import { niveauCourant, libelleMouvement, lienFiche } from "../app.js";

const MAX_MOUVEMENTS = 3;
const ORDRE_SENS = { versement: 0, retrait: 1, arbitrage: 2 };
const SIGNE = { versement: "+", retrait: "−", arbitrage: "⇄ " };
const pluriel = (n, mot) => `${n} autre${n > 1 ? "s" : ""} ${mot}${n > 1 ? "s" : ""}`;

// Écart entre les deux derniers relevés du Suivi (jamais sur les relevés fictifs de l'exemple)
function evolution() {
  const { suivi, test } = suiviCourant(), L = suivi?.releves ?? [];
  if (test || L.length < 2) return "";
  const d = L.at(-1).total - L.at(-2).total;
  return Number.isFinite(d) ? ` · ${d >= 0 ? "+" : "−"}${eur(Math.abs(d))} entre tes deux derniers relevés` : "";
}

// Deux barres superposées : où est l'argent aujourd'hui, et où le plan le place, en trois familles
function blocRepartition(res) {
  if (!(res.capital > 0)) return "";
  const A = grouperAllocation(res.actuel), V = grouperAllocation(res.alloc);
  const barre = (nom, F) => `<div class="ac-barre"><span>${nom}</span><div class="barre" role="img" aria-label="${nom} : ${F.filter((f) => f.part >= 0.5).map((f) => `${f.libelle} ${pct(Math.round(f.part))}`).join(", ")}">${F.filter((f) => f.part >= 0.5).map((f) => `<i style="flex-grow:${f.part.toFixed(2)};background:var(${COULEUR_FAMILLE[f.id]})"></i>`).join("")}</div></div>`;
  return `<div id="ac-repartition">${barre("Aujourd'hui", A)}${barre("Visé par le plan", V)}
    <ul class="ac-legende">${A.map((f, i) => (f.part >= 0.5 || V[i].part >= 0.5 ? `<li><span class="pastille" style="background:var(${COULEUR_FAMILLE[f.id]})"></span>${f.libelle} <b class="num">${pct(Math.round(f.part))} → ${pct(Math.round(V[i].part))}</b></li>` : "")).join("")}</ul></div>`;
}

function blocSituation(res, vide) {
  if (vide) return `<section class="panneau ac-hero" id="ac-situation"><h2>Où j'en suis</h2>
    <p style="margin:6px 0 12px">Ton profil est encore vide. Indique ce que tu as placé et ce que tu épargnes pour voir ton plan.</p>
    <a class="bouton principal" href="#mon-profil">Remplir mon profil</a></section>`;
  const p = res.profil, eq = res.reeq.moisEquilibre;
  const equilibre = res.reeq.comptes.every((l) => l.statut === "ok") || (eq != null && eq <= 1);
  const position = !(res.capital > 0) ? "Tes premiers versements suivront le plan."
    : equilibre ? "Ta répartition suit le plan."
    : eq == null ? "Ta répartition est loin du plan : il faudrait plus de 10 ans pour l'atteindre."
    : `Ta répartition rejoindra celle du plan dans environ ${dureeTexte(eq)}.`;
  const nom = proches.courant.col === "exemple" ? "Exemple" : docCourant()?.nom ?? "Profil";
  return `<section class="panneau ac-hero" id="ac-situation"><div><h2>Où j'en suis</h2>
    <p class="ac-total"><b class="num">${eur(res.capital)}</b><span>placés aujourd'hui${evolution()}</span></p>
    <p class="ac-etat">${position}</p>
    <p class="note">${echapper(nom)} · ${p.agePrincipal ?? p.age} ans · ${eur(p.epargneMensuelle)} d'épargne par mois <a class="lien-fiche" href="#mon-profil">Modifier</a></p></div>${blocRepartition(res)}</section>`;
}

const texteCourt = (c) => { const d = decouperPiste(texteAuNiveau(c, niveauCourant())); return `${d.titre ? `<b>${echapper(d.titre)}</b><br>` : ""}${echapper(d.phrase || d.points.join(" ; "))}`; };

const liensFacultatifs = (m) => `<span class="ac-liens">${m.fiches.map((f) => lienFiche(f, `Fiche ${f}`)).join("")}</span>`;

function blocMois(res) {
  const M = [...regrouperFacultatifs(res.mouvements, niveauCourant(), etat.brouillon)].sort((a, b) => (ORDRE_SENS[a.sens] ?? 3) - (ORDRE_SENS[b.sens] ?? 3) || b.montant - a.montant);
  const repris = M.filter((m) => m.sens === "retrait").reduce((s, m) => s + m.montant, 0);
  const pistes = res.consignes.filter((c) => c.niveau === "action");
  const reste = M.length - MAX_MOUVEMENTS;
  const suite = [reste > 0 ? pluriel(reste, "mouvement") : "", pistes.length > 1 ? pluriel(pistes.length - 1, "piste") : ""].filter(Boolean).join(" et ");
  return `<section class="panneau" id="ac-mois"><h2>Ce mois-ci</h2>
    <p class="note" style="margin:2px 0 8px">Un exemple calculé par le plan, à adapter : ${eur(res.profil.epargneMensuelle)} d'épargne${repris > 0.5 ? ` et ${eur(repris)} repris sur d'autres comptes` : ""}.</p>
    ${M.length ? `<ul class="ac-liste">${M.slice(0, MAX_MOUVEMENTS).map((m) => `<li><span>${m.parts ? `${echapper(m.libelle)}<span class="note ac-facultatif">${AVERTISSEMENT_FACULTATIF}</span>${liensFacultatifs(m)}` : echapper(libelleMouvement(m))}</span><b class="num">${SIGNE[m.sens] ?? ""}${eur(m.montant)}</b></li>`).join("")}</ul>` : '<p class="muted" style="margin:0">Aucun mouvement ce mois-ci.</p>'}
    ${pistes.length ? `<div class="ac-piste"><span class="note">À étudier en premier</span><p>${texteCourt(pistes[0])}</p></div>` : ""}
    <a class="bouton principal" href="#reequilibrage">Voir ${suite ? "tout " : ""}le plan du mois</a>
    ${suite ? `<p class="note" style="margin:8px 0 0">${suite}</p>` : ""}</section>`;
}

const ligne = (href, titre, valeur, sous) => `<a class="ac-ligne" href="${href}"><span class="ac-ligne-t">${titre}</span><b class="num">${valeur}</b><span class="note">${sous}</span></a>`;

function ligneAchat(res, r) {
  const titre = "Achat de ta résidence", A = resumeAchat(res);
  if (!A) return ligne("#mon-profil", titre, "Prix à indiquer", "dans ton profil");
  if (A.ok) return ligne("#trajectoire", titre, `Possible à ${A.age} ans`, r?.achatVide ? `mais ton épargne serait vide à ${r.achatVide} ans` : A.aVendre > 0.5 ? `en vendant ${eurEnviron(A.aVendre)} de placements` : "apport couvert");
  return ligne("#trajectoire", titre, A.horsPortee ? `Hors de portée avant ${A.horsPortee} ans` : A.age ? `Pas finançable à ${A.age} ans` : "Pas finançable", A.manque > 0 ? `il manque ${eurEnviron(A.manque)} d'apport` : "revois l'âge ou le prix dans ton profil");
}

// `r` : projection avec tirages, ou null tant qu'elle se calcule
function lignesAvenir(res, r) {
  const L = etat.profil.projetRP?.actif ? [ligneAchat(res, r)] : [];
  if (!r) return [...L, '<p class="calcul-en-cours">Calcul de ton avenir en cours…</p>'].join("");
  const { age, placements, total, retraite: R, futur } = chiffresAvenir(r);
  L.push(ligne("#trajectoire", `Tes placements à ${age} ans`, eurEnviron(placements), Math.abs(total - placements) > 500 ? `et ${eurEnviron(total)} en comptant l'immobilier, crédits déduits` : "en suivant le plan"));
  if (R) L.push(ligne("#retraite", futur ? `Ta retraite à ${R.age} ans` : "Ta retraite", VERDICT_RETRAITE[verdictRetraite(R.probaDure)], `${eur(R.revenu)} par mois jusqu'à ${R.ageFin} ans : ${formulerChances(R.probaDure)}`));
  return L.join("");
}

let jeton = 0; // un rendu plus récent rend caduc le calcul en attente
export function rendreAccueil() {
  const res = etat.resultat, moi = ++jeton;
  if (!res) return;
  const vide = !(res.capital > 0) && !(res.profil.epargneMensuelle > 0);
  $("#ac-haut").innerHTML = (exempleAffiche() ? `<div class="cta-decouverte" id="ac-exemple"><p><b>Ceci est un profil d'exemple, pas le tien.</b></p><button type="button" class="principal" id="ac-decouverte">Mon plan en 5 questions</button></div>` : "") + blocSituation(res, vide);
  if (vide) { $("#ac-contenu").innerHTML = ""; return; }
  const enCache = () => projectionEnCache(true, { legere: true });
  const r = enCache();
  $("#ac-contenu").innerHTML = `<div class="ac-grille">${blocMois(res)}
    <section class="panneau" id="ac-avenir"><h2>Et plus tard</h2>
      <p class="note" style="margin:2px 0 8px">En suivant le plan, en euros d'aujourd'hui.</p>
      <div class="ac-lignes" id="ac-lignes" aria-live="polite">${lignesAvenir(res, r)}</div></section></div>`;
  if (r) return;
  // Projection complète dès l'accueil (mêmes tirages, mêmes chances) : « Mon avenir » et « Ma retraite » s'ouvrent ensuite sans attendre
  obtenirProjection(true, { legere: niveauCourant() === "debutant" })
    .then((x) => { if (moi === jeton) $("#ac-lignes").innerHTML = lignesAvenir(res, x); })
    .catch((e) => {
      if (e.message === "annulé" || moi !== jeton) return;
      console.error(e);
      const p = $("#ac-lignes .calcul-en-cours"); if (p) p.textContent = "Calcul impossible pour ce profil.";
    });
}

export function monterAccueil() {
  $("#ac-haut").addEventListener("click", (e) => { if (e.target.closest("#ac-decouverte")) ouvrirDecouverte(); });
}
