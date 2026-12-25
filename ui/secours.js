// Écran de secours du démarrage. Chargé par index.html AVANT app.js et sans aucun import : il fonctionne même si
// app.js ou l'un de ses modules lève une exception pendant le chargement, le rendu initial ou le chargement des profils.
// app.js pose data-demarre="1" sur <html> une fois démarré ; après, les erreurs ne déclenchent plus cet écran.
// Exception assumée à « aucun effet de bord au niveau module » (règle des vues/) : c'est un point d'entrée, comme app.js.
// donneesBrutes sert aussi au bandeau des profils illisibles (app.js).
// Rien n'est supprimé sans confirmation : export brut d'abord, réinitialisation limitée au brouillon du profil affiché.

const CLES_EXCLUES = new Set(["sync-config"]); // code et PIN de synchronisation : secrets, jamais écrits dans un fichier
const demarre = () => document.documentElement.dataset.demarre === "1";
let affiche = false;

export function donneesBrutes() {
  const donnees = {};
  try {
    for (let i = 0; i < localStorage.length; i++) {
      const k = localStorage.key(i);
      if (k !== null && !CLES_EXCLUES.has(k)) donnees[k] = localStorage.getItem(k); // texte brut : rien n'est interprété
    }
  } catch { /* stockage illisible : export vide plutôt qu'une seconde panne */ }
  return { app: "plan-patrimoine", format: "brut", exporteLe: new Date().toISOString(), donnees };
}

function exporter(message) {
  const blob = new Blob([JSON.stringify(donneesBrutes(), null, 2)], { type: "application/json" });
  const url = URL.createObjectURL(blob), a = document.createElement("a");
  a.href = url;
  a.download = `plan-patrimoine-donnees-brutes-${new Date().toISOString().slice(0, 10)}.json`;
  document.body.append(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
  message.textContent = `Fichier « ${a.download} » prêt. Garde-le avant de réinitialiser.`;
}

function reinitialiser() {
  if (!confirm("Réinitialiser ce profil ? Les modifications non enregistrées du profil affiché seront effacées et l'Exemple s'ouvrira. Tes profils enregistrés, relevés et scénarios sont conservés.")) return;
  try { for (const k of ["profil-v2", "profil-v2-de", "profil-courant"]) localStorage.removeItem(k); } catch { /* stockage indisponible */ }
  history.replaceState(null, "", `${location.pathname}${location.search}`); // retire aussi un lien de scénario partagé (#…?p=)
  location.reload();
}

// Une nouvelle version déjà téléchargée est mise en service avant de recharger : c'est souvent elle qui répare le démarrage
async function recharger() {
  let attente = null;
  try { attente = (await navigator.serviceWorker?.getRegistration())?.waiting ?? null; } catch { /* service worker indisponible */ }
  if (!attente) { location.reload(); return; }
  navigator.serviceWorker.addEventListener("controllerchange", () => location.reload(), { once: true });
  attente.postMessage("passer-a-la-nouvelle-version");
  setTimeout(() => location.reload(), 3000); // secours si le changement n'est pas annoncé
}

function bouton(texte, action, principal = false) {
  const b = document.createElement("button");
  b.type = "button"; b.textContent = texte;
  if (principal) b.className = "principal";
  b.addEventListener("click", action);
  return b;
}

function afficher() {
  if (affiche || demarre() || !document.body) return;
  affiche = true;
  const ecran = document.createElement("section");
  ecran.id = "ecran-secours";
  ecran.setAttribute("role", "alert");
  ecran.setAttribute("aria-labelledby", "secours-titre");
  const titre = document.createElement("h1");
  titre.id = "secours-titre"; titre.tabIndex = -1;
  titre.textContent = "Le plan n'a pas pu s'afficher";
  const texte = document.createElement("p");
  texte.textContent = "Une donnée enregistrée dans ce navigateur, ou une mise à jour incomplète, empêche le démarrage. Tes données sont toujours là : exporte-les avant toute autre action.";
  const message = document.createElement("p");
  message.className = "note"; message.setAttribute("aria-live", "polite");
  const actions = document.createElement("div");
  actions.className = "ligne-actions";
  actions.append(
    bouton("Exporter mes données brutes", () => exporter(message), true),
    bouton("Réinitialiser ce profil", reinitialiser),
    bouton("Recharger", recharger),
  );
  const note = document.createElement("p");
  note.className = "note";
  note.textContent = "« Réinitialiser » n'efface que le brouillon du profil affiché. L'export contient tout le stockage de ce navigateur, sauf ton code de synchronisation.";
  ecran.append(titre, texte, actions, message, note);
  for (const el of document.body.children) el.inert = true; // le reste de la page (peut-être à moitié rendu) devient inactif
  document.body.append(ecran);
  titre.focus();
}

// Erreur d'exécution (ErrorEvent) ou script qui n'a pas pu être chargé (phase de capture : l'événement ne remonte pas)
window.addEventListener("error", (e) => { if (!demarre() && (e instanceof ErrorEvent || e.target instanceof HTMLScriptElement)) afficher(); }, true);
window.addEventListener("unhandledrejection", () => { if (!demarre()) afficher(); });
