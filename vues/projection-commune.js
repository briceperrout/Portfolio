// Éléments partagés par les vues Trajectoire et Retraite : éventail Monte-Carlo, objectifs, et projection mise en cache.
// Les caches sont des `let` de ce module ; aucune autre vue ne les écrit. Aucun effet de bord au niveau module.
import { etat, echapper, GEOM } from "../ui/commun.js";
import { eur } from "../moteur.js";
import { pourcentChances } from "../utilitaires.js";
import { projeter, projeterCentral } from "../projection.js";
import { calculer } from "../ui/calcul.js";
import { echelle, cadre, colonnesSurvol, profilPourMoteur } from "../app.js";

export function graphiqueEventail(central, eventail, defl) {
  const ages = eventail.map((p) => p.age);
  const ymax = echelle(Math.max(...eventail.map((p, i) => Math.max(p.p90, central[i].financier) * defl(i))));
  const { x, y, s } = cadre(ages, ymax);
  const ligne = (f) => eventail.map((p, i) => `${i ? "L" : "M"}${x(i).toFixed(1)},${y(f(p, i) * defl(i)).toFixed(1)}`).join("");
  const bande = eventail.map((p, i) => `${x(i).toFixed(1)},${y(p.p90 * defl(i)).toFixed(1)}`)
    .concat(eventail.map((p, i) => `${x(i).toFixed(1)},${y(p.p10 * defl(i)).toFixed(1)}`).reverse()).join(" ");
  let svg = `<svg class="graphe" viewBox="0 0 ${GEOM.W} ${GEOM.H}" role="img" tabindex="0" aria-label="Éventail des scénarios : placements selon l'âge">${s}`;
  svg += `<polygon points="${bande}" fill="var(--s1)" fill-opacity="0.16" stroke="none"/>`;
  svg += `<path d="${ligne((p) => p.p10)}" fill="none" stroke="var(--s1)" stroke-width="1" stroke-opacity="0.6"/>`;
  svg += `<path d="${ligne((p) => p.p90)}" fill="none" stroke="var(--s1)" stroke-width="1" stroke-opacity="0.6"/>`;
  svg += `<path d="${ligne((p, i) => central[i].financier)}" fill="none" stroke="var(--muted)" stroke-width="1.5" stroke-dasharray="5 4"/>`;
  svg += `<path d="${ligne((p) => p.p50)}" fill="none" stroke="var(--s1)" stroke-width="2"/>`;
  svg += colonnesSurvol(ages, x, (i) => {
    const p = eventail[i], k = defl(i);
    return `${p.age} ans\nOptimiste (1 chance sur 10 de faire mieux) : ${eur(p.p90 * k)}\nMédiane : ${eur(p.p50 * k)}\nPessimiste (1 chance sur 10 de faire moins bien) : ${eur(p.p10 * k)}\nScénario central : ${eur(central[i].financier * k)}`;
  }, "curseur-eventail");
  svg += `</svg>`;
  return svg + `<div class="legende-g"><span><span class="trait" style="background:var(--s1)"></span>Médiane</span><span><span class="pastille" style="background:var(--s1);opacity:.35"></span>8 scénarios sur 10 dans cette zone</span><span><span class="trait" style="background:var(--muted)"></span>Scénario central (rendements moyens, pointillés)</span></div>`;
}

// Projection mise en cache : la même sert à « Trajectoire » et à « Retraite ».
// Deux entrées : la projection complète (avec l'éventail Monte-Carlo) et le scénario central seul (niveau Débutant).
// Le central est identique dans les deux ; une projection complète déjà en cache sert aussi au besoin central.
// Une place par valeur de « Inclure l'achat » : le bloc fiscal demande toujours la projection avec achat, et ne doit pas
// évincer celle sans achat affichée par Trajectoire (deux projections complètes par rendu sinon).
const cachesProjection = { true: { cle: null, r: null }, false: { cle: null, r: null } };
let cacheCentral = { cle: null, r: null };
let cacheLegere = { cle: null, r: null }; // tirages au hasard mais sans éventail (verdict Débutant de l'onglet Retraite)
const cleProjection = (inclureAchat) => JSON.stringify([etat.brouillon, { ...etat.profil, retraite: { ...(etat.profil.retraite ?? {}) } }, inclureAchat]);
// Calcul synchrone (fil principal) : pour le scénario central, rapide, et les usages ponctuels. Les vues Trajectoire et
// Retraite passent par obtenirProjection pour les tirages Monte-Carlo.
export function projectionCourante(inclureAchat = true, { central = false, legere = false } = {}) {
  const cle = cleProjection(inclureAchat);
  const complet = cachesProjection[!!inclureAchat];
  if (complet.cle === cle) return complet.r;
  if (central) {
    if (cacheCentral.cle !== cle) cacheCentral = { cle, r: projeterCentral(etat.brouillon, profilPourMoteur(), { inclureAchat }) };
    return cacheCentral.r;
  }
  if (legere) {
    if (cacheLegere.cle !== cle) cacheLegere = { cle, r: projeter(etat.brouillon, profilPourMoteur(), { inclureAchat, legere: true }) };
    return cacheLegere.r;
  }
  cachesProjection[!!inclureAchat] = { cle, r: projeter(etat.brouillon, profilPourMoteur(), { inclureAchat }) };
  return cachesProjection[!!inclureAchat].r;
}

// Projection avec tirages déjà calculée pour l'état actuel (complète, ou allégée si `legere`), sans rien calculer ; null sinon
export function projectionEnCache(inclureAchat = true, { legere = false } = {}) {
  const cle = cleProjection(inclureAchat);
  if (cachesProjection[!!inclureAchat].cle === cle) return cachesProjection[!!inclureAchat].r;
  return legere && cacheLegere.cle === cle ? cacheLegere.r : null;
}
// Même résultat que projectionCourante, calculé dans un Worker (ui/calcul.js) sans bloquer l'interface. Le résultat est mis en
// cache s'il correspond toujours à l'état actuel. Promesse rejetée avec Error("annulé") si une demande plus récente la remplace.
export function obtenirProjection(inclureAchat = true, { legere = false } = {}) {
  const deja = projectionEnCache(inclureAchat, { legere });
  if (deja) return Promise.resolve(deja);
  const cle = cleProjection(inclureAchat);
  const canal = legere ? "projection-legere" : `projection-${inclureAchat ? "avec" : "sans"}-achat`;
  const options = legere ? { inclureAchat, legere: true } : { inclureAchat };
  return calculer(canal, cle, { fn: "projeter", args: [etat.brouillon, profilPourMoteur(), options] }).then((r) => {
    if (cleProjection(inclureAchat) === cle) {
      if (legere) cacheLegere = { cle, r };
      else cachesProjection[!!inclureAchat] = { cle, r };
    }
    return r;
  });
}

// État « calcul en cours » d'un conteneur de vue : le contenu précédent reste lisible mais atténué (aria-busy), avec un message
// annoncé aux lecteurs d'écran ; sans contenu précédent, seul le message s'affiche.
export function marquerCalculEnCours(el, texte) {
  if (!el) return;
  el.setAttribute("aria-busy", "true");
  const msg = `<p class="calcul-en-cours" role="status">${echapper(texte)}</p>`;
  const existant = el.querySelector(":scope > .calcul-en-cours");
  if (existant) existant.outerHTML = msg;
  else if (el.children.length) el.insertAdjacentHTML("afterbegin", msg);
  else el.innerHTML = msg;
}
export function finCalcul(el) { el?.removeAttribute("aria-busy"); }

// Chances de réussite de chaque objectif (parmi les scénarios tirés au hasard)
export function blocObjectifs(r, attrs = "") {
  const R = r.retraite, n = r.simulations, E = r.eventail;
  const items = [];
  if (r.achat) items.push([`Acheter ta résidence principale (${eur(r.achat.prix)}) à ${r.achat.age} ans`, 1 - r.achatsRates / n]);
  if (R) {
    if (!R.commencee) items.push([`À ${R.age} ans, avoir plus que tout l'argent que tu as mis`, E[R.iR].probaGain]);
    items.push([`${R.commencee ? "Te verser" : `Arrêter de travailler à ${R.age} ans et te verser`} ${eur(R.revenu)} par mois jusqu'à ${R.ageFin} ans sans être à court`, R.probaDure]);
    items.push([`Transmettre à ${R.ageFin} ans au moins le capital que tu ${R.commencee ? "as aujourd'hui" : `avais à ${R.age} ans`}`, R.probaTransmet]);
  }
  if (!items.length) return "";
  const niveau = (p) => (p >= 0.9 ? ["Très probable", "var(--s3)"] : p >= 0.7 ? ["Probable", "var(--s4)"] : p >= 0.5 ? ["Incertain", "var(--s2)"] : ["Peu probable", "var(--s2)"]);
  return `<section class="panneau"${attrs ? ` ${attrs}` : ""}><h2>Tes objectifs : chances de réussite</h2>
    <p class="note" style="margin:4px 0 10px">En suivant le plan, sur ${n} scénarios de marchés tirés au hasard (bonnes et mauvaises années, krachs compris).</p>
    <ul class="objectifs">${items.map(([t, p]) => { const [l, c] = niveau(p); const v = Math.round(100 * p); return `<li><span>${echapper(t)}</span><span class="jauge" role="img" aria-label="${pourcentChances(p)}"><span style="width:${v}%;background:${c}"></span></span><b class="num">${pourcentChances(p)}</b><span class="small muted">${l}</span></li>`; }).join("")}</ul>
  </section>`;
}

// Les deux chiffres de l'avenir, en euros d'aujourd'hui : placements à la retraite (ou en fin de projection) et retraite simulée
export function chiffresAvenir(r) {
  const H = etat.brouillon.hypotheses, C = r.central, R = r.retraite;
  const reel = (v, i) => v / Math.pow(1 + (H.inflation ?? 0) / 100, i);
  const iR = R?.iR ?? (H.ageRetraite ?? 64) - C[0].age;
  const i = iR > 0 && iR < C.length ? iR : C.length - 1; // déjà à la retraite : fin de la projection
  return { age: C[i].age, placements: reel(C[i].financier, i), total: reel(C[i].net, i), retraite: R, futur: iR > 0 };
}

// Clé des données de la projection pour l'état actuel (lue par le calcul fiscal de la vue Trajectoire)
export function cleProjectionActuelle(inclureAchat = true) { return cleProjection(inclureAchat); }
