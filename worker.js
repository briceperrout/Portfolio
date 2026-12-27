// =====================================================================
//  worker.js — relais sécurisé vers OpenAI pour la production (Cloudflare).
//  Équivalent de serveur.py : mêmes routes, mêmes règles d'anonymisation.
//
//    GET  /api/statut  → { actif, modele }
//    POST /api/chat    → flux SSE normalisé { modele } puis { delta } … { fin, modele, masques } si le client envoie stream: true
//                        (sinon JSON { reponse, modele, masques } ; erreur en cours de flux : { erreur })
//                        Routage : gpt-5.4-mini par défaut, gpt-6.1-sol si le client envoie modeApprofondi: true ou si la
//                        question contient un mot-clé complexe (sauf quota journalier ≥ 2 350 000 tokens). Le modèle
//                        retenu est annoncé par l'en-tête X-Model-Used et le premier événement SSE { modele }.
//                        Si OpenAI refuse le modèle de raisonnement (404 introuvable/déprécié, 403, 400, 429), la requête est
//                        rejouée une fois sur le modèle rapide en effort « high » (libellé « … · gpt-6.1-sol indisponible »).
//    GET | PUT | DELETE /api/sync/:id → synchronisation multi-appareils : enveloppe chiffrée de bout en bout (voir sync.js),
//                        stockée dans Cloudflare KV (liaison SYNC_KV). Le serveur ne peut pas la lire ; PUT exige la révision
//                        courante (verrou optimiste, 409 « conflit » sinon) ; 256 Ko max ; expiration 400 jours sans écriture.
//                        Débit : liaison LIMITE_SYNC (60 requêtes / 60 s par réseau d'origine, repli mémoire par isolat) ;
//                        300 écritures par jour et par identifiant (compteur dans les métadonnées KV, 429 « quota_ecritures ») ;
//                        10 créations de groupe par jour et par réseau (QuotaIA, empreinte salée, 429 « creations_excessives »).
//    GET  /api/taux    → taux de change du jour de la BCE (USD, CAD, CHF, GBP ; 1 EUR = x devise) :
//                        { date, source: "BCE", base: "EUR", taux }. Donnée publique, aucune donnée utilisateur transmise,
//                        pas de Turnstile ; mis en cache 6 h. Échec amont : 502 « taux indisponibles ».
//
//  Secrets (jamais dans le code, jamais côté navigateur) :
//    wrangler secret put OPENAI_API_KEY
//    wrangler secret put TURNSTILE_SECRET_KEY      (optionnel : active la vérification Turnstile)
//  Variables (wrangler.toml → [vars]) :
//    OPENAI_MODEL_CHAT        défaut « gpt-5.4-mini »
//    OPENAI_MODEL_REASONING   défaut « gpt-6.1-sol »
//    OPENAI_ENABLE_REASONING  « 0 » coupe le modèle de raisonnement (actif par défaut)
//    OPENAI_QUOTA_RAPIDE_MAX        défaut 2350000 (pool gratuit 2,5 M des modèles mini ; au-delà : 429 quota_journalier)
//    OPENAI_QUOTA_RAISONNEMENT_MAX  défaut 225000 (pool gratuit 250 k de gpt-6.1-sol ; au-delà : gpt-5.4-mini en effort « high »)
//    OPENAI_DAILY_TOKEN_ALERT défaut 2200000
//    ALLOWED_ORIGIN           ex. https://plan-patrimoine.pages.dev (sinon : même origine seulement)
//    SYNC_ECRITURES_MAX       défaut 300 (écritures /api/sync par jour et par identifiant)
//    SYNC_CREATIONS_IP_MAX    défaut 10 (créations de groupe /api/sync par jour et par réseau d'origine)
//  Liaisons (optionnelles) : QUOTA_IA (Durable Object QuotaIA), LIMITE_CHAT et LIMITE_SYNC (rate limiting) : voir ci-dessous ;
//  ASSETS pour servir aussi les fichiers statiques ; SYNC_KV (namespace KV) pour la synchronisation
//  (absente : /api/sync répond 503 « sync_indisponible » et l'application reste 100 % locale).
//
//  Quota et débit : le quota journalier de tokens est partagé entre tous les isolats par le Durable Object
//  QuotaIA (liaison QUOTA_IA, strict). Chaque appel y réserve d'abord un majorant (entrée estimée + maxCompletion,
//  voir majorantTokens) : refusé si consommé + réservé + majorant dépasse le plafond du pool, régularisé au réel
//  après la réponse, libéré si OpenAI refuse la requête, compté au majorant si l'usage reste inconnu (flux coupé ou
//  annulé, erreur réseau) ou si la réservation expire. Chaque réseau d'origine (CF-Connecting-IP ; IPv6 : préfixe /64)
//  a en plus un budget journalier par pool (config-ia.json « parIp » ; surcharges OPENAI_QUOTA_IP_RAPIDE_MAX et
//  OPENAI_QUOTA_IP_RAISONNEMENT_MAX) : au-delà, gpt-6.1-sol passe au modèle rapide en effort « high », puis 429 « quota_ip ».
//  Les adresses ne sont jamais stockées : empreinte SHA-256 salée par un sel tiré chaque jour, effacée le lendemain.
//  La limite de débit par réseau (même clé que ci-dessus) est celle de la liaison Cloudflare
//  Rate Limiting LIMITE_CHAT (30 requêtes par minute). Sans ces liaisons (développement, tests), repli sur le même
//  registre en mémoire, « au mieux » (par isolat). POST /api/chat exige un en-tête Origin (même origine ou ALLOWED_ORIGIN).
// =====================================================================

import CONFIG_IA from "./config-ia.json" with { type: "json" };
import { anonymiser } from "./anonymisation.js";

const URL_OPENAI = "https://api.openai.com/v1/chat/completions";

// Routage multi-modèles (miroir exact de serveur.py).
export const MODEL_FAST = CONFIG_IA.modeles.rapide;      // chat général, synthèse, RAG
export const MODEL_REASONING = CONFIG_IA.modeles.raisonnement;        // arbitrages patrimoniaux complexes (modèle phare : pool gratuit de 250 k tokens/jour)
// Mots-clés (normalisés : minuscules, sans accents ni tirets) qui déclenchent MODEL_REASONING.
const MOTS_COMPLEXES = CONFIG_IA.motsComplexes;
// Deux pools gratuits Data Sharing, comptés séparément (prompt + completion, raisonnement inclus) :
//   « rapide »       : modèles mini, 2,5 M tokens/jour → plafond de sécurité 2 350 000 (au-delà : refus 429, repli local côté client)
//   « raisonnement » : modèles phares (gpt-6.1-sol), 250 k tokens/jour → plafond 225 000 (au-delà : repli sur MODEL_FAST en effort « high »)
const PLAFOND_RAPIDE = CONFIG_IA.plafonds.rapide;
const PLAFOND_RAISONNEMENT = CONFIG_IA.plafonds.raisonnement;
const ALERTE_RAPIDE = CONFIG_IA.alertes.rapide;
const ALERTE_RAISONNEMENT = CONFIG_IA.alertes.raisonnement;
const MAX_COMPLETION_RAISONNEMENT = CONFIG_IA.maxCompletion.raisonnement;      // gpt-6.1-sol (et repli « high ») : reasoning_tokens + réponse + balises [[ACTION]] / [[SUGGESTION]]
const MAX_COMPLETION_RAPIDE = CONFIG_IA.maxCompletion.rapide;            // famille gpt-5 rapide (effort « low »)
// Codes HTTP d'OpenAI pour lesquels un modèle de raisonnement refusé est remplacé par MODEL_FAST en effort « high » :
// 400 (paramètre ou streaming refusé), 403 (organisation non vérifiée), 404 (model_not_found, déprécié), 429 (limite du modèle).
// Pas 401 (clé invalide : MODEL_FAST échouerait aussi).
const STATUTS_REPLI = CONFIG_IA.statutsRepli;
const EFFORT_RAPIDE = CONFIG_IA.efforts.rapide;
const EFFORT_RAISONNEMENT = CONFIG_IA.efforts.raisonnement;
const EFFORT_REPLI = CONFIG_IA.efforts.repli;
const MAX_CORPS = 64 * 1024;
const MAX_SYSTEME = 24000;
const MAX_PROFIL = 4000;
const MAX_MESSAGES = 20;
const MAX_TOTAL_MESSAGES = 12000;
const MAX_REQUETES_PAR_MINUTE = 30;
// Réservation du quota avant chaque appel (voir majorantTokens et le registre ci-dessous).
const RESERVATION = CONFIG_IA.reservation;
// Budget journalier par adresse IP (IPv6 : par préfixe /64), dans chaque pool.
const PAR_IP = CONFIG_IA.parIp;

// ---------------------------------------------------------------- anonymisation
const echapperRegex = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
// Règles et moteur partagés avec le navigateur (anonymisation.json + anonymisation.js) ; serveur.py en porte la même logique.
/** Seconde ligne de défense : `strict` pour le profil et les messages, non strict pour le prompt système public. */
export function sanitiserTexte(texte, strict = true) {
  const { texte: propre, masques } = anonymiser(texte, { strict });
  return [propre, masques];
}

class ErreurAPI extends Error {
  constructor(statut, code) { super(code); this.statut = statut; this.code = code; }
}

export function validerRequete(p) {
  if (!p || typeof p !== "object" || Array.isArray(p)) throw new ErreurAPI(400, "requete_invalide");
  let { systeme = "", profil = "", messages } = p;
  if (typeof systeme !== "string" || typeof profil !== "string" || !Array.isArray(messages)) throw new ErreurAPI(400, "requete_invalide");
  if (systeme.length > MAX_SYSTEME || profil.length > MAX_PROFIL) throw new ErreurAPI(413, "trop_long");
  if (messages.length < 1 || messages.length > MAX_MESSAGES) throw new ErreurAPI(400, "requete_invalide");
  let masques = 0, k;
  [systeme, k] = sanitiserTexte(systeme, false); masques += k;
  [profil, k] = sanitiserTexte(profil, true); masques += k;
  let total = 0;
  const propres = messages.map((m) => {
    if (!m || (m.role !== "user" && m.role !== "assistant") || typeof m.content !== "string") throw new ErreurAPI(400, "requete_invalide");
    total += m.content.length;
    const [texte, n] = sanitiserTexte(m.content, true);
    masques += n;
    return { role: m.role, content: texte };
  });
  if (total > MAX_TOTAL_MESSAGES) throw new ErreurAPI(413, "trop_long");
  if (propres[propres.length - 1].role !== "user") throw new ErreurAPI(400, "requete_invalide");
  // Flux SSE seulement si le client le demande (stream: true) ; sinon réponse JSON classique.
  // « Analyse approfondie » (toggle du chat) ; l'ancien champ `raisonnement` reste accepté comme alias.
  const approfondi = p.modeApprofondi === true || p.raisonnement === true;
  return { systeme, profil, messages: propres, approfondi, question: propres[propres.length - 1].content, stream: p.stream === true, masques };
}

// ---------------------------------------------------------------- OpenAI
const modeleChat = (env) => (env.OPENAI_MODEL_CHAT || "").trim() || MODEL_FAST;
// Actif par défaut ; OPENAI_ENABLE_REASONING=0 sert de coupe-circuit (tout reste sur le modèle rapide).
const modeleRaisonnement = (env) => (String(env.OPENAI_ENABLE_REASONING ?? "1").trim() === "0" ? null : (env.OPENAI_MODEL_REASONING || "").trim() || MODEL_REASONING);
// Famille o, gpt-5… et gpt-6… : max_completion_tokens, pas de temperature, rôle « developer »
const estRaisonnement = (m) => /^(o\d|gpt-[5-9])/.test(m);
const cleValide = (env) => (/^sk-[A-Za-z0-9_-]{20,}$/.test((env.OPENAI_API_KEY || "").trim()) ? env.OPENAI_API_KEY.trim() : null);
const entierEnv = (v, defaut) => parseInt(v, 10) || defaut;

/** Minuscules, sans accents, ponctuation et tirets remplacés par des espaces (« Nue-propriété » → « nue propriete »). */
export const normaliser = (t) => String(t).toLowerCase().normalize("NFD").replace(/[̀-ͯ]/g, "").replace(/[^a-z0-9]+/g, " ").trim();
const RE_COMPLEXE = new RegExp("(?<![a-z0-9])(?:" + MOTS_COMPLEXES.map((m) => echapperRegex(normaliser(m))).join("|") + ")s?(?![a-z0-9])");
/** Le dernier message utilisateur contient-il un mot-clé d'arbitrage complexe (mot entier, pluriel toléré) ? */
export const questionComplexe = (texte) => RE_COMPLEXE.test(normaliser(texte));

/**
 * Routage selon la demande et les deux compteurs journaliers `tokens` = { rapide, raisonnement } :
 *  - question simple (ou coupe-circuit)               → MODEL_FAST, effort « low »          (pool rapide)
 *  - approfondi / mot-clé, pool raisonnement < 225 k  → MODEL_REASONING, effort « medium »  (pool raisonnement)
 *  - approfondi / mot-clé, pool raisonnement ≥ 225 k  → MODEL_FAST, effort « high » (libellé « quota … préservé »)
 *  - dès que le pool rapide atteint son plafond (2,35 M), tout appel au modèle rapide est refusé (429 quota_journalier) :
 *    au-delà des 2,5 M gratuits, OpenAI facturerait ; le client retombe sur le repli local.
 * `libelle` est annoncé au client, `modele` part chez OpenAI.
 */
export function choisirModele(d, env, tokens = {}) {
  const rapide = modeleChat(env);
  const demande = d.approfondi === true || questionComplexe(d.question || "");
  const lourd = modeleRaisonnement(env);
  if (demande && lourd && (tokens.raisonnement || 0) < entierEnv(env.OPENAI_QUOTA_RAISONNEMENT_MAX, PLAFOND_RAISONNEMENT)) {
    return { modele: lourd, libelle: lourd, pool: "raisonnement", effort: EFFORT_RAISONNEMENT, maxCompletion: entierEnv(env.OPENAI_MAX_COMPLETION_TOKENS, MAX_COMPLETION_RAISONNEMENT) };
  }
  if ((tokens.rapide || 0) >= entierEnv(env.OPENAI_QUOTA_RAPIDE_MAX, PLAFOND_RAPIDE)) throw new ErreurAPI(429, "quota_journalier");
  if (demande && lourd) { // quota du modèle phare épuisé : le modèle rapide prend le relais en effort élevé
    return { modele: rapide, libelle: `${rapide} (raisonnement élevé · quota ${lourd} préservé)`, pool: "rapide", effort: EFFORT_REPLI, maxCompletion: entierEnv(env.OPENAI_MAX_COMPLETION_TOKENS, MAX_COMPLETION_RAISONNEMENT) };
  }
  return { modele: rapide, libelle: rapide, pool: "rapide", effort: EFFORT_RAPIDE, maxCompletion: entierEnv(env.OPENAI_MAX_COMPLETION_TOKENS_FAST, MAX_COMPLETION_RAPIDE) };
}

/**
 * Le modèle de raisonnement vient d'être refusé par OpenAI (`statut`) : MODEL_FAST en effort « high » prend le relais
 * plutôt que d'abandonner en réponse locale. Aucun repli pour un modèle rapide, pour une clé refusée (401) ou si le
 * plafond du pool rapide est atteint (le refus d'origine est alors renvoyé tel quel). Retourne null s'il n'y a pas de repli.
 */
export function choixRepli(choix, statut, env, tokens = {}) {
  if (choix.pool !== "raisonnement" || !STATUTS_REPLI.includes(statut)) return null;
  if ((tokens.rapide || 0) >= entierEnv(env.OPENAI_QUOTA_RAPIDE_MAX, PLAFOND_RAPIDE)) return null;
  const rapide = modeleChat(env);
  return { modele: rapide, libelle: `${rapide} (raisonnement élevé · ${choix.modele} indisponible)`, pool: "rapide", effort: EFFORT_REPLI, maxCompletion: entierEnv(env.OPENAI_MAX_COMPLETION_TOKENS, MAX_COMPLETION_RAISONNEMENT) };
}

/**
 * Corps de la requête OpenAI, par famille de modèle (CLAUDE.md) :
 *  - gpt-6… et famille o (MODEL_REASONING) : rôle « developer », pas de temperature, reasoning_effort « medium », max_completion_tokens 2500 ;
 *  - gpt-5… rapide : mêmes règles de paramètres (temperature et max_tokens y sont refusés), effort « low » et 1500 tokens,
 *    ou « high » et 2500 quand il remplace gpt-6.1-sol (quota phare épuisé) ;
 *  - modèles classiques (gpt-4…) : rôle « system », temperature 0.2, max_tokens 800.
 */
export function corpsOpenAI(d, env, choix = choisirModele(d, env)) {
  const modele = choix.modele;
  const raisonne = estRaisonnement(modele);
  let consigne = d.systeme;
  if (d.profil) consigne += "\n\nPROFIL DE L'UTILISATEUR (anonymisé) :\n" + d.profil;
  const corps = {
    model: modele,
    messages: [{ role: raisonne ? "developer" : "system", content: consigne }, ...d.messages],
    stream: d.stream,
  };
  if (raisonne) { corps.reasoning_effort = choix.effort; corps.max_completion_tokens = choix.maxCompletion; } // jamais de temperature ; les jetons de raisonnement comptent dans le plafond
  else { corps.temperature = 0.2; corps.max_tokens = 800; } // marge pour les balises [[ACTION:…]] et [[SUGGESTION:…]]
  if (d.stream) corps.stream_options = { include_usage: true };
  return [corps, modele];
}

// ---------------------------------------------------------------- registre du quota (pur, partagé par le Durable Object et l'isolat)
/**
 * Majorant prudent des tokens d'une requête, réservé avant l'appel : entrée estimée (octets UTF-8 ÷ octetsParToken,
 * plus un forfait par message, prompt système et profil compris) + `maxCompletion`. La sortie est strictement bornée
 * (les reasoning_tokens de gpt-6.1-sol comptent dans max_completion_tokens) ; l'entrée est une estimation pessimiste (le texte
 * courant compte 4 octets ou plus par token, les sinogrammes environ 3), la marge entre le plafond 2,35 M et les 2,5 M
 * gratuits absorbe le reste.
 */
export function majorantTokens(d, maxCompletion) {
  const enc = new TextEncoder();
  const octets = enc.encode(d.systeme || "").length + enc.encode(d.profil || "").length + d.messages.reduce((s, m) => s + enc.encode(m.content).length, 0);
  return Math.ceil(octets / RESERVATION.octetsParToken) + RESERVATION.tokensParMessage * (d.messages.length + 2) + maxCompletion;
}

const plafondPool = (env, pool) => (pool === "raisonnement" ? entierEnv(env.OPENAI_QUOTA_RAISONNEMENT_MAX, PLAFOND_RAISONNEMENT) : entierEnv(env.OPENAI_QUOTA_RAPIDE_MAX, PLAFOND_RAPIDE));
const seuilAlerte = (env, pool) => (pool === "raisonnement" ? entierEnv(env.OPENAI_DAILY_TOKEN_ALERT_REASONING, ALERTE_RAISONNEMENT) : entierEnv(env.OPENAI_DAILY_TOKEN_ALERT, ALERTE_RAPIDE));
const plafondIp = (env, pool) => (pool === "raisonnement" ? entierEnv(env.OPENAI_QUOTA_IP_RAISONNEMENT_MAX, PAR_IP.raisonnement) : entierEnv(env.OPENAI_QUOTA_IP_RAPIDE_MAX, PAR_IP.rapide));
const estPool = (p) => p === "rapide" || p === "raisonnement";
const compteurs = () => ({ rapide: 0, raisonnement: 0 });
const plafondCreations = (env) => entierEnv(env.SYNC_CREATIONS_IP_MAX, MAX_CREATIONS_SYNC);
/** Compte une création de groupe de synchro dans le compteur du jour d'un réseau ; false (rien compté) au-delà de `max`. */
export function compterCreation(compteur, max) {
  const n = Number.isInteger(compteur.creations) ? compteur.creations : 0;
  if (n >= max) return false;
  compteur.creations = n + 1;
  return true;
}
const hex = (octets) => [...octets].map((o) => o.toString(16).padStart(2, "0")).join("");
const selAleatoire = () => hex(crypto.getRandomValues(new Uint8Array(16)));

/**
 * Réseau d'origine compté par le budget par IP : l'adresse IPv4 telle quelle (y compris sous la forme ::ffff:a.b.c.d),
 * le préfixe /64 pour IPv6 (un abonné en reçoit souvent un entier et peut changer d'adresse à volonté à l'intérieur).
 */
export function prefixeReseau(ip) {
  const brut = String(ip || "").trim().toLowerCase();
  if (!brut.includes(":")) return brut;
  const v4 = brut.match(/^::ffff:(\d{1,3}(?:\.\d{1,3}){3})$/);
  if (v4) return v4[1];
  const [tete, queue] = brut.split("::");
  const debut = tete ? tete.split(":") : [];
  const fin = queue === undefined ? [] : (queue ? queue.split(":") : []);
  const groupes = queue === undefined ? debut : [...debut, ...Array(Math.max(0, 8 - debut.length - fin.length)).fill("0"), ...fin];
  return groupes.slice(0, 4).map((g) => (parseInt(g, 16) || 0).toString(16)).join(":") + "::/64";
}
/** Empreinte du réseau d'origine, salée par un sel tiré chaque jour : aucune adresse n'est conservée en clair. */
async function empreinteReseau(sel, ip) {
  const octets = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(`${sel}|${prefixeReseau(ip)}`));
  return hex(new Uint8Array(octets)).slice(0, 32);
}

/**
 * Registre du jour (UTC) { jour, sel, tokens, alertes, reservations: { id: { pool, tokens, expire, jour, cle? } } },
 * mis à jour en place. Minuit passé : les compteurs repartent de zéro et un nouveau sel est tiré (les empreintes d'IP
 * de la veille ne correspondent plus à rien), les réservations en vol sont gardées (elles seront soldées le nouveau
 * jour). Une réservation expirée (isolat arrêté en plein appel) compte pour son majorant. Retourne les pools dont le
 * seuil d'alerte vient d'être franchi, les réservations expirées (`expirees`, pour le budget par IP), `nouveauJour`
 * et `modifie`.
 */
export function tenirRegistre(etat, maintenant, env = {}) {
  const jour = new Date(maintenant).toISOString().slice(0, 10);
  let modifie = false, nouveauJour = false;
  if (!etat.reservations || typeof etat.reservations !== "object") { etat.reservations = {}; modifie = true; } // ancien format
  if (etat.jour !== jour || !etat.sel) {
    Object.assign(etat, { jour, sel: selAleatoire(), tokens: compteurs(), alertes: { rapide: false, raisonnement: false } });
    modifie = nouveauJour = true;
  }
  const alertes = [], expirees = [];
  for (const [id, r] of Object.entries(etat.reservations)) {
    if (r.expire > maintenant) continue;
    delete etat.reservations[id];
    modifie = true;
    expirees.push(r);
    const a = crediter(etat, r.pool, r.tokens, env);
    if (a) alertes.push(a);
  }
  return { alertes, expirees, nouveauJour, modifie };
}
/** Tokens réservés et non soldés par un même réseau d'origine (empreinte `cle`), par pool. */
function reservesDeCle(etat, cle) {
  const t = compteurs();
  for (const r of Object.values(etat.reservations || {})) if (r.cle === cle) t[r.pool] += r.tokens;
  return t;
}
/** Une réservation compte au budget par IP du jour courant seulement (les compteurs de la veille sont effacés). */
const compteAuJour = (etat, r) => !!r.cle && r.jour === etat.jour;
/** Tokens réservés et non encore soldés, par pool. */
export function reservesDe(etat) {
  const t = compteurs();
  for (const r of Object.values(etat.reservations || {})) t[r.pool] += r.tokens;
  return t;
}
/** Compte `n` tokens au pool ; retourne le pool si son seuil d'alerte vient d'être franchi (une fois par jour). */
function crediter(etat, pool, n, env) {
  etat.tokens[pool] += Math.min(n, 1e7);
  if (etat.tokens[pool] >= seuilAlerte(env, pool) && !etat.alertes[pool]) { etat.alertes[pool] = true; return pool; }
  return null;
}
/**
 * Réserve `n` tokens si consommé + réservé + n ≤ plafond du pool et, si `ip` = { cle, consomme } est donné, si le
 * consommé + réservé de ce réseau d'origine + n ≤ son budget du jour. Retourne { accepte, motif: "global" | "ip" }.
 */
export function reserverDans(etat, pool, n, env, maintenant, id, ip = null) {
  if (etat.tokens[pool] + reservesDe(etat)[pool] + n > plafondPool(env, pool)) return { accepte: false, motif: "global" };
  if (ip && (ip.consomme[pool] || 0) + reservesDeCle(etat, ip.cle)[pool] + n > plafondIp(env, pool)) return { accepte: false, motif: "ip" };
  etat.reservations[id] = { pool, tokens: n, expire: maintenant + RESERVATION.expirationSecondes * 1000, jour: etat.jour, ...(ip ? { cle: ip.cle } : {}) };
  return { accepte: true };
}
/**
 * Solde une réservation : `reel` tokens comptés (0 : simple libération). Identifiant inconnu (déjà soldée ou expirée) :
 * ignoré. `cle` est rendue quand le budget par IP du jour doit aussi être crédité de `reel`.
 */
export function solderDans(etat, id, reel, env) {
  const r = etat.reservations[id];
  if (!r) return { connu: false, alerte: null };
  delete etat.reservations[id];
  return { connu: true, pool: r.pool, cle: reel > 0 && compteAuJour(etat, r) ? r.cle : null, alerte: reel > 0 ? crediter(etat, r.pool, reel, env) : null };
}

// ---------------------------------------------------------------- quota et débit (par isolat)
const suivi = { jour: "", tokens: compteurs(), alertes: { rapide: false, raisonnement: false }, reservations: {}, parIp: {}, recentes: [] };
function roulement(env = {}) { // minuit UTC passé : les compteurs repartent de zéro ; réservations expirées comptées
  const { alertes, expirees, nouveauJour } = tenirRegistre(suivi, Date.now(), env);
  if (nouveauJour) suivi.parIp = {};
  for (const r of expirees) if (compteAuJour(suivi, r)) crediterIpMemoire(r.cle, r.pool, r.tokens);
  for (const pool of alertes) alerterMemoire(env, pool);
}
function crediterIpMemoire(cle, pool, n) {
  const c = (suivi.parIp[cle] ||= compteurs());
  c[pool] += n;
}
const alerterMemoire = (env, pool) => console.warn(`ALERTE QUOTA (${pool}) : ${suivi.tokens[pool]} tokens aujourd'hui sur cet isolat (seuil ${seuilAlerte(env, pool)}).`);
function compterMemoire(n, env, pool) {
  roulement(env);
  if (crediter(suivi, pool, n, env)) alerterMemoire(env, pool);
}
/** Tokens consommés aujourd'hui (UTC) sur cet isolat : { rapide, raisonnement } ; avec `pool`, le seul compteur demandé. */
export function tokensDuJour(pool) {
  roulement();
  return pool ? suivi.tokens[pool] : { ...suivi.tokens };
}

// ---------------------------------------------------------------- Durable Object : quota journalier partagé
/**
 * Registre du quota du jour (UTC) partagé par tous les isolats. Les requêtes passent par une file d'attente explicite :
 * chaque lecture-modification-écriture du stockage s'achève avant la suivante (on ne s'en remet pas aux verrous
 * implicites de la plateforme). Routes internes (POST) :
 *   /lire                         → { jour, tokens, reserves }
 *   /ajouter     { pool, tokens } → crédite directement (outillage et tests)
 *   /reserver    { pool, tokens, ip? } → { accepte, id?, motif? } : accepté si consommé + réservé + tokens ≤ plafond du
 *                                  pool et, avec `ip`, ≤ budget du jour de ce réseau d'origine (motif « global » ou « ip »)
 *   /regulariser { id, reel }     → solde la réservation au réel
 *   /liberer     { id }           → solde la réservation sans rien compter
 *   /creation    { ip }           → { accepte } : compte une création de groupe /api/sync pour ce réseau d'origine
 *                                  (au plus SYNC_CREATIONS_IP_MAX par jour, champ « creations » du même compteur par IP)
 * Budget par IP : un compteur par empreinte salée du réseau (clé « ip:<empreinte> » : chaque valeur reste petite, loin
 * de la limite de taille d'une valeur), jamais l'adresse en clair ; compteurs de la veille effacés au changement de jour.
 */
export class QuotaIA {
  constructor(state, env) {
    this.storage = state.storage;
    this.env = env || {};
    this.maintenant = () => Date.now();
    this.file = Promise.resolve();
  }
  fetch(request) {
    const suite = this.file.then(() => this.traiter(request));
    this.file = suite.catch(() => {});
    return suite;
  }
  async traiter(request) {
    const chemin = new URL(request.url).pathname;
    if (request.method !== "POST" || !["/lire", "/ajouter", "/reserver", "/regulariser", "/liberer", "/creation"].includes(chemin)) return json(404, { erreur: "introuvable" });
    let corps = null;
    if (chemin !== "/lire") {
      try { corps = await request.json(); } catch { return json(400, { erreur: "requete_invalide" }); }
      if (!corps || typeof corps !== "object") return json(400, { erreur: "requete_invalide" });
    }
    const invalide = () => json(400, { erreur: "requete_invalide" });
    const entierPositif = (n) => Number.isInteger(n) && n >= 0;
    if ((chemin === "/ajouter" || chemin === "/reserver") && (!estPool(corps.pool) || !entierPositif(corps.tokens))) return invalide();
    if ((chemin === "/regulariser" || chemin === "/liberer") && (typeof corps.id !== "string" || corps.id.length > 64)) return invalide();
    if (chemin === "/regulariser" && !entierPositif(corps.reel)) return invalide();
    if (chemin === "/reserver" && corps.ip !== undefined && (typeof corps.ip !== "string" || !corps.ip || corps.ip.length > 64)) return invalide();
    if (chemin === "/creation" && (typeof corps.ip !== "string" || !corps.ip || corps.ip.length > 64)) return invalide();

    const maintenant = this.maintenant();
    const etat = (await this.storage.get("etat")) || { jour: "" };
    const { alertes, expirees, nouveauJour, modifie } = tenirRegistre(etat, maintenant, this.env);
    if (nouveauJour) await this.effacerCompteursIp();
    for (const r of expirees) if (compteAuJour(etat, r)) await this.crediterIp(etat, r.cle, r.pool, r.tokens);
    for (const pool of alertes) console.warn(`ALERTE QUOTA (${pool}) : ${etat.tokens[pool]} tokens aujourd'hui (seuil ${seuilAlerte(this.env, pool)}).`);
    let reponse, ecrire = modifie, alerte = null;
    if (chemin === "/lire") reponse = {};
    else if (chemin === "/creation") {
      const cle = await empreinteReseau(etat.sel, corps.ip);
      const c = await this.compteurIp(etat, cle);
      const accepte = compterCreation(c, plafondCreations(this.env));
      if (accepte) await this.storage.put("ip:" + cle, c);
      reponse = { accepte };
    } else if (chemin === "/ajouter") { alerte = crediter(etat, corps.pool, corps.tokens, this.env); ecrire = true; reponse = { alerte }; }
    else if (chemin === "/reserver") {
      const id = crypto.randomUUID();
      let ip = null;
      if (corps.ip) {
        const cle = await empreinteReseau(etat.sel, corps.ip);
        ip = { cle, consomme: await this.compteurIp(etat, cle) };
      }
      const { accepte, motif } = reserverDans(etat, corps.pool, Math.min(corps.tokens, 1e7), this.env, maintenant, id, ip);
      ecrire ||= accepte;
      reponse = accepte ? { accepte, id } : { accepte, motif };
    } else {
      const solde = solderDans(etat, corps.id, chemin === "/regulariser" ? corps.reel : 0, this.env);
      if (solde.cle) await this.crediterIp(etat, solde.cle, solde.pool, Math.min(corps.reel, 1e7));
      ecrire ||= solde.connu;
      alerte = solde.alerte;
      reponse = { connu: solde.connu, alerte };
    }
    if (ecrire) await this.storage.put("etat", etat);
    return json(200, { jour: etat.jour, tokens: etat.tokens, reserves: reservesDe(etat), ...reponse });
  }
  async compteurIp(etat, cle) {
    const c = await this.storage.get("ip:" + cle);
    return c && c.jour === etat.jour ? c : { jour: etat.jour, ...compteurs() };
  }
  async crediterIp(etat, cle, pool, n) {
    const c = await this.compteurIp(etat, cle);
    c[pool] += n;
    await this.storage.put("ip:" + cle, c);
  }
  async effacerCompteursIp() { // compteurs de la veille : leur sel a changé, ils ne servent plus
    if (typeof this.storage.list !== "function") return;
    const cles = [...(await this.storage.list({ prefix: "ip:" })).keys()];
    for (let i = 0; i < cles.length; i += 128) await this.storage.delete(cles.slice(i, i + 128)); // 128 clés au plus par appel
  }
}

const souche = (env) => (env.QUOTA_IA ? env.QUOTA_IA.get(env.QUOTA_IA.idFromName("global")) : null);
const appelDO = async (s, route, corps) => (await s.fetch("https://quota/" + route, { method: "POST", body: corps === undefined ? undefined : JSON.stringify(corps) })).json();
const additionner = (a, b) => ({ rapide: a.rapide + (b?.rapide || 0), raisonnement: a.raisonnement + (b?.raisonnement || 0) });
/** Tokens du jour { rapide, raisonnement }, réservations en vol comprises : Durable Object si présent, sinon (ou en cas d'erreur) registre mémoire. */
async function lireQuota(env) {
  const s = souche(env);
  if (s) {
    try { const r = await appelDO(s, "lire"); return additionner(r.tokens, r.reserves); } catch { /* repli mémoire */ }
  }
  roulement(env);
  return additionner(suivi.tokens, reservesDe(suivi));
}
/**
 * Réserve `n` tokens du pool avant l'appel, au nom du réseau d'origine `ip` (budget par IP ; null : plafond global
 * seul). Durable Object si lié (strict, partagé), sinon registre de l'isolat. Retourne { resa } ou { resa: null, motif }.
 */
async function reserver(env, pool, n, ip = null) {
  const s = souche(env);
  if (s) {
    try {
      const r = await appelDO(s, "reserver", ip ? { pool, tokens: n, ip } : { pool, tokens: n });
      if (r.accepte === true) return { resa: { id: r.id, pool, tokens: n, ou: "do" } };
      if (r.accepte === false) return { resa: null, motif: r.motif };
    } catch { /* repli mémoire */ }
  }
  roulement(env);
  const cle = ip ? await empreinteReseau(suivi.sel, ip) : null;
  const id = crypto.randomUUID();
  const { accepte, motif } = reserverDans(suivi, pool, n, env, Date.now(), id, cle ? { cle, consomme: suivi.parIp[cle] || compteurs() } : null);
  return accepte ? { resa: { id, pool, tokens: n, ou: "memoire" } } : { resa: null, motif };
}
/** Solde la réservation : `reel` tokens comptés (0 : libérée). Le registre mémoire suit toujours l'usage réel. */
async function solder(env, resa, reel) {
  if (resa.ou === "memoire") {
    roulement(env);
    const { alerte, cle, pool } = solderDans(suivi, resa.id, reel, env);
    if (cle) crediterIpMemoire(cle, pool, reel);
    if (alerte) alerterMemoire(env, alerte);
    return;
  }
  if (reel > 0) compterMemoire(reel, env, resa.pool);
  try {
    const r = await appelDO(souche(env), reel > 0 ? "regulariser" : "liberer", reel > 0 ? { id: resa.id, reel } : { id: resa.id });
    if (r.alerte) console.warn(`ALERTE QUOTA (${r.alerte}) : ${r.tokens?.[r.alerte]} tokens aujourd'hui (seuil ${seuilAlerte(env, r.alerte)}).`);
  } catch { /* la réservation expirera et comptera pour son majorant */ }
}
/** Usage OpenAI (prompt + completion, raisonnement inclus) ; inconnu (flux coupé ou annulé) : le majorant réservé. */
const reelOuMajorant = (usage, resa) => (usage ? (usage.prompt_tokens || 0) + (usage.completion_tokens || 0) : resa.tokens);
/** Hors flux, `ctx.waitUntil` évite d'allonger la réponse ; sinon (tests, dev) la promesse est rendue pour être attendue. */
function differer(p, ctx) {
  if (ctx?.waitUntil) { ctx.waitUntil(p); return undefined; }
  return p;
}
function limiteAtteinte() {
  const t = Date.now();
  suivi.recentes = suivi.recentes.filter((x) => t - x < 60000);
  if (suivi.recentes.length >= MAX_REQUETES_PAR_MINUTE) return true;
  suivi.recentes.push(t);
  return false;
}

// ---------------------------------------------------------------- réponses
const ENTETES = { "X-Content-Type-Options": "nosniff", "Cache-Control": "no-store" };
const json = (statut, objet, extra = {}) => new Response(JSON.stringify(objet), { status: statut, headers: { ...ENTETES, ...extra, "Content-Type": "application/json; charset=utf-8" } });

function origineOk(request, env, { exiger = false } = {}) {
  const origine = request.headers.get("Origin");
  if (!origine) return !exiger;
  return origine === new URL(request.url).origin || (!!env.ALLOWED_ORIGIN && origine === env.ALLOWED_ORIGIN);
}

async function turnstileOk(request, env) {
  if (!env.TURNSTILE_SECRET_KEY) return true;
  const jeton = request.headers.get("X-Turnstile-Token");
  if (!jeton) return false;
  const f = new FormData();
  f.append("secret", env.TURNSTILE_SECRET_KEY);
  f.append("response", jeton);
  const ip = request.headers.get("CF-Connecting-IP");
  if (ip) f.append("remoteip", ip);
  try {
    const r = await fetch("https://challenges.cloudflare.com/turnstile/v0/siteverify", { method: "POST", body: f });
    const rep = await r.json();
    if (rep.success !== true) return false;
    if (rep.hostname) {
      const attendus = [new URL(request.url).hostname];
      try { if (env.ALLOWED_ORIGIN) attendus.push(new URL(env.ALLOWED_ORIGIN).hostname); } catch { /* ALLOWED_ORIGIN invalide */ }
      return attendus.includes(rep.hostname);
    }
    return true;
  } catch { return false; }
}

/** Limite de débit sous la clé `cle` : liaison Cloudflare Rate Limiting si présente, sinon `repli()` (compteur mémoire par isolat). */
async function debitDepasse(liaison, cle, repli) {
  if (liaison?.limit) {
    try {
      const { success } = await liaison.limit({ key: cle || "inconnu" });
      return !success;
    } catch { /* liaison défaillante : repli mémoire */ }
  }
  return repli();
}

// Flux OpenAI → flux normalisé { modele } puis { delta } … puis { fin, modele, masques }.
// La réservation `resa` est soldée une seule fois : au réel en fin de flux, au majorant si le flux est coupé ou
// annulé par le navigateur sans que l'usage soit connu (OpenAI a pu facturer la génération déjà faite).
function fluxNormalise(amont, modele, masques, env, resa, ctx) {
  const enc = new TextEncoder(), dec = new TextDecoder();
  let tampon = "", usage = null, termine = false; // « [DONE] » manquant : réponse tronquée
  let soldee = false;
  const clore = () => {
    if (soldee) return undefined;
    soldee = true;
    return differer(solder(env, resa, reelOuMajorant(usage, resa)), ctx);
  };
  const evenement = (o) => enc.encode(`data: ${JSON.stringify(o)}\n\n`);
  const traiter = (ligne, controleur) => {
    ligne = ligne.trim();
    if (!ligne.startsWith("data:")) return;
    const contenu = ligne.slice(5).trim();
    if (contenu === "[DONE]") { termine = true; return; }
    let m; try { m = JSON.parse(contenu); } catch { return; }
    usage = m.usage || usage;
    const delta = m.choices?.[0]?.delta?.content;
    if (delta) controleur.enqueue(evenement({ delta }));
  };
  const lecteur = amont.pipeThrough(new TransformStream({
    start(controleur) { controleur.enqueue(evenement({ modele })); }, // `modele` = libellé annoncé au client
    transform(morceau, controleur) {
      tampon += dec.decode(morceau, { stream: true });
      const lignes = tampon.split("\n");
      tampon = lignes.pop();
      for (const l of lignes) traiter(l, controleur);
    },
    async flush(controleur) {
      if (tampon) traiter(tampon, controleur);
      const p = clore();
      controleur.enqueue(evenement(termine ? { fin: true, modele, masques } : { fin: true, modele, masques, interrompu: true }));
      if (p) await p;
    },
  })).getReader();
  // Coupure côté OpenAI en plein flux : on prévient le navigateur par un événement d'erreur au lieu d'un flux tronqué.
  return new ReadableStream({
    async pull(controleur) {
      try {
        const { done, value } = await lecteur.read();
        if (done) controleur.close(); else controleur.enqueue(value);
      } catch {
        await clore();
        controleur.enqueue(evenement({ erreur: "flux" }));
        controleur.close();
      }
    },
    async cancel(raison) {
      const p = clore();
      await lecteur.cancel(raison);
      if (p) await p;
    },
  });
}

async function chat(request, env, ctx) {
  if (!origineOk(request, env, { exiger: true })) throw new ErreurAPI(403, "origine_refusee");
  if (!(request.headers.get("Content-Type") || "").toLowerCase().startsWith("application/json")) throw new ErreurAPI(415, "json_attendu");
  const brut = await request.text();
  if (!brut || brut.length > MAX_CORPS) throw new ErreurAPI(413, "trop_long");
  let payload; try { payload = JSON.parse(brut); } catch { throw new ErreurAPI(400, "requete_invalide"); }

  const cle = cleValide(env);
  if (!cle) throw new ErreurAPI(503, "no_key");
  const ip = request.headers.get("CF-Connecting-IP") || null;
  if (await debitDepasse(env.LIMITE_CHAT, ip ? prefixeReseau(ip) : null, limiteAtteinte)) throw new ErreurAPI(429, "trop_de_requetes");
  if (!(await turnstileOk(request, env))) throw new ErreurAPI(403, "turnstile");
  const donnees = validerRequete(payload);

  // Réservation atomique avant l'appel : consommé + réservé + majorant ≤ plafond, même pour des requêtes simultanées.
  const quota = await lireQuota(env); // réservations en vol comprises ; le repli réutilise la même lecture
  // Budget par IP : CF-Connecting-IP est posé par Cloudflare (le client ne peut pas le choisir) ; absent (dev, tests),
  // seul le plafond global s'applique.
  let choix = choisirModele(donnees, env, quota);
  let { resa, motif } = await reserver(env, choix.pool, majorantTokens(donnees, choix.maxCompletion), ip);
  if (!resa && choix.pool === "raisonnement") { // pool gpt-6.1-sol (global ou de l'IP) sans place pour le majorant : modèle rapide en effort « high »
    choix = choisirModele(donnees, env, { ...quota, raisonnement: Infinity });
    ({ resa, motif } = await reserver(env, choix.pool, majorantTokens(donnees, choix.maxCompletion), ip));
  }
  if (!resa) throw new ErreurAPI(429, motif === "ip" ? "quota_ip" : "quota_journalier");

  let amont, corps, modele, libelle;
  try {
    for (let tentative = 1; ; tentative++) { // 2e tentative seulement si le modèle de raisonnement est refusé (voir choixRepli)
      [corps, modele] = corpsOpenAI(donnees, env, choix);
      libelle = choix.libelle; // affiché au client (peut préciser « quota gpt-6.1-sol préservé » ou « gpt-6.1-sol indisponible »)
      try {
        amont = await fetch(URL_OPENAI, {
          method: "POST",
          headers: { Authorization: `Bearer ${cle}`, "Content-Type": "application/json" },
          body: JSON.stringify(corps),
        });
      } catch {
        // La requête a pu atteindre OpenAI : le majorant reste compté plutôt que libéré.
        const p = resa; resa = null;
        await solder(env, p, p.tokens);
        throw new ErreurAPI(504, "reseau");
      }
      if (amont.ok) break;
      console.warn(`OpenAI a répondu ${amont.status} (modèle ${modele})`);
      const refusee = resa; resa = null;
      await solder(env, refusee, 0); // requête refusée : rien de consommé
      let repli = tentative === 1 ? choixRepli(choix, amont.status, env, quota) : null;
      if (repli) ({ resa } = await reserver(env, repli.pool, majorantTokens(donnees, repli.maxCompletion), ip));
      if (!resa) repli = null;
      if (!repli) throw new ErreurAPI(amont.status === 429 ? 429 : 502, `openai_${amont.status}`);
      console.warn(`Repli : ${repli.modele} en effort « ${repli.effort} » à la place de ${modele}.`);
      choix = repli;
    }
  } catch (e) {
    if (resa) await solder(env, resa, 0);
    throw e;
  }
  if (!donnees.stream) {
    let data = null;
    try { data = await amont.json(); } finally {
      const p = differer(solder(env, resa, reelOuMajorant(data?.usage, resa)), ctx);
      if (p) await p;
    }
    return json(200, { reponse: data.choices?.[0]?.message?.content || "", modele: libelle, masques: donnees.masques }, { "X-Model-Used": modele });
  }
  return new Response(fluxNormalise(amont.body, libelle, donnees.masques, env, resa, ctx), {
    status: 200,
    headers: { ...ENTETES, "Content-Type": "text/event-stream; charset=utf-8", "X-Accel-Buffering": "no", "X-Model-Used": modele },
  });
}

// ---------------------------------------------------------------- synchronisation chiffrée (Cloudflare KV)
// Le serveur ne voit qu'une enveloppe opaque { v, rev, kdf, iter, sel, iv, ct } chiffrée dans le navigateur (voir sync.js) :
// aucun montant, aucun nom. L'identifiant est un hash du code de synchronisation (256 bits : impossible à deviner).
const RE_ID_SYNC = /^[A-Za-z0-9_-]{43}$/;
const RE_B64URL = /^[A-Za-z0-9_-]+$/;
const MAX_SYNC = 256 * 1024;                  // taille maximale de l'enveloppe (octets)
const TTL_SYNC = 400 * 24 * 3600;             // expiration : 400 jours sans écriture (renouvelée à chaque envoi)
const MAX_SYNC_PAR_MINUTE = 60;              // repli mémoire de la liaison LIMITE_SYNC (même seuil, mais par isolat et toutes IP confondues)
const MAX_ECRITURES_SYNC = 300;               // écritures par jour (UTC) et par identifiant (surcharge SYNC_ECRITURES_MAX)
const MAX_CREATIONS_SYNC = 10;                // créations de groupe par jour et par réseau d'origine (surcharge SYNC_CREATIONS_IP_MAX)
const recentesSync = [];
function limiteSync() {
  const t = Date.now();
  while (recentesSync.length && t - recentesSync[0] > 60000) recentesSync.shift();
  if (recentesSync.length >= MAX_SYNC_PAR_MINUTE) return true;
  recentesSync.push(t);
  return false;
}

/**
 * Création d'un groupe (PUT sur un identifiant inconnu) au nom du réseau `ip` : Durable Object QuotaIA si lié (partagé
 * entre isolats), sinon compteur mémoire de l'isolat. Sans CF-Connecting-IP (dev, tests), aucune limite.
 */
async function creationAutorisee(env, ip) {
  if (!ip) return true;
  const s = souche(env);
  if (s) {
    try { const r = await appelDO(s, "creation", { ip }); if (typeof r.accepte === "boolean") return r.accepte; } catch { /* repli mémoire */ }
  }
  roulement(env);
  const cle = await empreinteReseau(suivi.sel, ip);
  return compterCreation((suivi.parIp[cle] ||= compteurs()), plafondCreations(env));
}

/** Valide et normalise l'enveloppe reçue : seuls les champs attendus sont conservés. Retourne { enveloppe, base }. */
export function validerEnveloppeSync(brut) {
  const e = brut;
  const ok = e && typeof e === "object" && !Array.isArray(e)
    && e.v === 1 && e.kdf === "PBKDF2-SHA256"
    && Number.isInteger(e.iter) && e.iter >= 100000 && e.iter <= 1000000
    && Number.isInteger(e.rev) && e.rev >= 1 && e.rev < 1e9
    && Number.isInteger(e.base) && e.base === e.rev - 1
    && [["sel", 16, 64], ["iv", 16, 16], ["ct", 22, MAX_SYNC]].every(([k, min, max]) => typeof e[k] === "string" && e[k].length >= min && e[k].length <= max && RE_B64URL.test(e[k]));
  if (!ok) throw new ErreurAPI(400, "enveloppe_invalide");
  return { enveloppe: { v: 1, rev: e.rev, kdf: e.kdf, iter: e.iter, sel: e.sel, iv: e.iv, ct: e.ct }, base: e.base };
}

async function sync(request, env, id) {
  if (!origineOk(request, env)) throw new ErreurAPI(403, "origine_refusee");
  if (!env.SYNC_KV) throw new ErreurAPI(503, "sync_indisponible");
  if (!RE_ID_SYNC.test(id)) throw new ErreurAPI(400, "identifiant_invalide");
  if (!["GET", "PUT", "DELETE"].includes(request.method)) throw new ErreurAPI(405, "methode_refusee");
  const ip = request.headers.get("CF-Connecting-IP");
  if (await debitDepasse(env.LIMITE_SYNC, ip ? prefixeReseau(ip) : null, limiteSync)) throw new ErreurAPI(429, "trop_de_requetes");
  const cle = `sync:${id}`;
  if (request.method === "GET") {
    const brut = await env.SYNC_KV.get(cle);
    if (brut === null) throw new ErreurAPI(404, "introuvable");
    return new Response(brut, { status: 200, headers: { ...ENTETES, "Content-Type": "application/json; charset=utf-8" } });
  }
  if (!(await turnstileOk(request, env))) throw new ErreurAPI(403, "verification_refusee");
  if (request.method === "DELETE") {
    await env.SYNC_KV.delete(cle);
    return json(200, { ok: true });
  }
  const annonce = Number(request.headers.get("Content-Length"));
  if (annonce > MAX_SYNC + 1024) throw new ErreurAPI(413, "taille_excessive");
  const texte = await request.text();
  if (texte.length > MAX_SYNC + 1024) throw new ErreurAPI(413, "taille_excessive");
  let corps;
  try { corps = JSON.parse(texte); } catch { throw new ErreurAPI(400, "json_invalide"); }
  const { enveloppe, base } = validerEnveloppeSync(corps);
  // Verrou optimiste : l'écriture n'est acceptée que si elle part de la révision actuelle (KV n'a pas de transaction :
  // la protection est « au mieux » entre deux écritures simultanées ; la fusion côté client rattrape le reste).
  // Le compteur d'écritures du jour voyage dans les métadonnées KV du blob ({ jour, ecritures } : rien de l'utilisateur),
  // lu par le même appel : « au mieux » lui aussi (cohérence à terme de KV entre points de présence).
  const { value: actuel, metadata } = await env.SYNC_KV.getWithMetadata(cle);
  let revActuelle = 0;
  if (actuel !== null) { try { revActuelle = Number(JSON.parse(actuel).rev) || 0; } catch { revActuelle = 0; } }
  if (revActuelle !== base) return json(409, { erreur: "conflit", rev: revActuelle });
  const jour = new Date().toISOString().slice(0, 10);
  const ecritures = metadata?.jour === jour && Number.isInteger(metadata.ecritures) ? metadata.ecritures : 0;
  if (ecritures >= entierEnv(env.SYNC_ECRITURES_MAX, MAX_ECRITURES_SYNC)) throw new ErreurAPI(429, "quota_ecritures");
  if (actuel === null && !(await creationAutorisee(env, ip))) throw new ErreurAPI(429, "creations_excessives");
  await env.SYNC_KV.put(cle, JSON.stringify(enveloppe), { expirationTtl: TTL_SYNC, metadata: { jour, ecritures: ecritures + 1 } });
  return json(200, { ok: true, rev: enveloppe.rev });
}

const URL_BCE = "https://www.ecb.europa.eu/stats/eurofxref/eurofxref-daily.xml";
const DEVISES_BCE = ["USD", "CAD", "CHF", "GBP"];

// Extrait date et taux (1 EUR = x devise) du XML quotidien de la BCE ; null si invalide.
export function analyserTauxBCE(xml) {
  if (typeof xml !== "string") return null;
  const d = /\btime\s*=\s*['"](\d{4})-(\d{2})-(\d{2})['"]/.exec(xml);
  if (!d) return null;
  const [, a, m, j] = d;
  const t = new Date(Date.UTC(+a, +m - 1, +j));
  if (t.getUTCFullYear() !== +a || t.getUTCMonth() !== +m - 1 || t.getUTCDate() !== +j) return null;
  const taux = {};
  for (const c of xml.matchAll(/<Cube\s+currency\s*=\s*['"]([A-Z]{3})['"]\s+rate\s*=\s*['"]([^'"]*)['"]\s*\/?>/g)) {
    const v = Number(c[2]);
    if (DEVISES_BCE.includes(c[1]) && Number.isFinite(v) && v > 0) taux[c[1]] = v;
  }
  if (!Object.keys(taux).length) return null;
  return { date: `${a}-${m}-${j}`, source: "BCE", base: "EUR", taux };
}

async function tauxBCE() {
  const ctrl = new AbortController();
  const minuteur = setTimeout(() => ctrl.abort(), 5000);
  try {
    const rep = await fetch(URL_BCE, { signal: ctrl.signal, headers: { "User-Agent": "PlanPatrimoine/1.0" }, cf: { cacheTtl: 21600, cacheEverything: true } });
    if (!rep.ok) return json(502, { erreur: "taux indisponibles" });
    const donnees = analyserTauxBCE(await rep.text());
    if (!donnees) return json(502, { erreur: "taux indisponibles" });
    return json(200, donnees, { "Cache-Control": "public, max-age=21600" });
  } catch {
    return json(502, { erreur: "taux indisponibles" });
  } finally {
    clearTimeout(minuteur);
  }
}

export default {
  async fetch(request, env, ctx) {
    const url = new URL(request.url);
    try {
      if (url.pathname.startsWith("/api/sync/")) return await sync(request, env, url.pathname.slice("/api/sync/".length));
      if (url.pathname === "/api/statut" && request.method === "GET") {
        if (!origineOk(request, env)) throw new ErreurAPI(403, "origine_refusee");
        return json(200, { actif: cleValide(env) !== null, modele: modeleChat(env) });
      }
      if (url.pathname === "/api/chat" && request.method === "POST") return await chat(request, env, ctx);
      if (url.pathname === "/api/taux") {
        if (request.method !== "GET") return json(405, { erreur: "methode_non_autorisee" }, { Allow: "GET" });
        return await tauxBCE();
      }
      if (url.pathname.startsWith("/api/")) return json(404, { erreur: "introuvable" });
      if (env.ASSETS) return env.ASSETS.fetch(request);
      return json(404, { erreur: "introuvable" });
    } catch (e) {
      if (e instanceof ErreurAPI) return json(e.statut, { erreur: e.code });
      console.error("erreur inattendue :", e?.name);
      return json(500, { erreur: "interne" });
    }
  },
};
