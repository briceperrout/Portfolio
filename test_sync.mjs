// Tests de la synchronisation chiffrée (sync.js + route /api/sync de worker.js) et du déploiement — `node test_sync.mjs` (Node ≥ 18).
// Aucun réseau : un faux KV en mémoire joue Cloudflare KV, et le Worker est appelé directement (fetch → worker.fetch).
import { readFileSync } from "node:fs";
import {
  ErreurSync, assainirInstantane, chiffrer, creerLien, dechiffrer, effacerDistant, enveloppeValide, estCleSynchronisable, extraireCode,
  extraireInstantane, formaterCode, fusionnerInstantanes, genererCode, identifiant, lireDistant, normaliserCode, synchroniser, appliquerInstantane,
  deriverCle,
} from "./sync.js";
import worker, { validerEnveloppeSync, QuotaIA, compterCreation } from "./worker.js";

export const resultats = { ok: 0, echecs: [] };
const verifier = (condition, message) => { if (condition) resultats.ok++; else resultats.echecs.push(message); };
const egal = (a, b, message) => verifier(JSON.stringify(a) === JSON.stringify(b), `${message} — obtenu ${JSON.stringify(a)}, attendu ${JSON.stringify(b)}`);
const refuse = async (promesse, code, message) => {
  try { await promesse; verifier(false, `${message} : aucune erreur levée`); } catch (e) { verifier(e.code === code, `${message} : code « ${e.code ?? e.message} », attendu « ${code} »`); }
};

// ---------------------------------------------------------------- stockage et serveur simulés
class Stockage { // interface localStorage
  constructor(init = {}) { this.m = new Map(Object.entries(init).map(([k, v]) => [k, typeof v === "string" ? v : JSON.stringify(v)])); }
  get length() { return this.m.size; }
  key(i) { return [...this.m.keys()][i] ?? null; }
  getItem(k) { return this.m.has(k) ? this.m.get(k) : null; }
  setItem(k, v) { this.m.set(k, String(v)); }
}
const faireKV = () => {
  const m = new Map(), meta = new Map();
  return {
    m, meta,
    get: async (k) => m.get(k) ?? null,
    getWithMetadata: async (k) => ({ value: m.get(k) ?? null, metadata: meta.get(k) ?? null }),
    put: async (k, v, o = {}) => { m.set(k, v); if (o.metadata === undefined) meta.delete(k); else meta.set(k, JSON.parse(JSON.stringify(o.metadata))); },
    delete: async (k) => { m.delete(k); meta.delete(k); },
  };
};
const env = { SYNC_KV: faireKV() };
// fetch du navigateur → Worker (même contrat que la production)
const vers = (e) => async (u, o = {}) => worker.fetch(new Request(`https://plan.test${u}`, o), e);
const options = { fetch: vers(env) };

// ---------------------------------------------------------------- code, lien, identifiant
const code = genererCode();
verifier(/^[0-9A-HJKMNP-TV-Z]{26}$/.test(code), `code de 26 caractères Crockford (${code})`);
verifier(new Set(Array.from({ length: 20 }, genererCode)).size === 20, "codes tous différents");
egal(normaliserCode(formaterCode(code).toLowerCase()), code, "saisie en minuscules avec tirets");
egal(normaliserCode(code.replace(/0/g, "o").replace(/1/g, "l")), code, "O→0, I/L→1");
egal(normaliserCode("trop-court"), null, "code trop court");
egal(normaliserCode(`${code.slice(0, 25)}U`), null, "caractère hors alphabet");
const lien = creerLien(code, "https://plan.test/index.html?x=1#mon-profil");
egal(lien, `https://plan.test/index.html?x=1#sync=${code}`, "lien : le code est dans le fragment");
egal(extraireCode(lien), code, "code extrait d'un lien complet");
egal(extraireCode(`#sync=${code}`), code, "code extrait d'un fragment");
egal(extraireCode(formaterCode(code)), code, "code saisi à la main");
egal(extraireCode("#mon-profil?p=abc"), null, "lien de partage de profil : pas un code");
egal(extraireCode("#sync=%E0%A4%A"), null, "fragment mal encodé");
const id = await identifiant(code);
verifier(/^[A-Za-z0-9_-]{43}$/.test(id), "identifiant de 43 caractères base64url");
verifier(!id.includes(code), "l'identifiant ne contient pas le code");
egal(await identifiant(code), id, "identifiant déterministe");
verifier((await identifiant(genererCode())) !== id, "codes différents → identifiants différents");

// ---------------------------------------------------------------- chiffrement
const secret = { nom: "Alice Martin", patrimoine: 123456 };
const env1 = await chiffrer(secret, code, "4321");
verifier(enveloppeValide(env1), "enveloppe valide");
verifier(!JSON.stringify(env1).includes("Alice") && !JSON.stringify(env1).includes("123456"), "l'enveloppe ne contient aucune donnée en clair");
egal(await dechiffrer(env1, code, "4321"), secret, "aller-retour chiffrement");
await refuse(dechiffrer(env1, code, "0000"), "code_ou_pin_incorrect", "mauvais PIN");
await refuse(dechiffrer(env1, code, ""), "code_ou_pin_incorrect", "PIN manquant");
await refuse(dechiffrer(env1, genererCode(), "4321"), "code_ou_pin_incorrect", "mauvais code");
await refuse(dechiffrer({ ...env1, ct: env1.ct.slice(0, -4) + (env1.ct.endsWith("AAAA") ? "BBBB" : "AAAA") }, code, "4321"), "code_ou_pin_incorrect", "données altérées (GCM)");
await refuse(dechiffrer({ ...env1, iter: 10 }, code, "4321"), "enveloppe_invalide", "itérations trop faibles refusées");
await refuse(dechiffrer({ ...env1, v: 2 }, code, "4321"), "enveloppe_invalide", "version inconnue");
await refuse(dechiffrer(null, code), "enveloppe_invalide", "enveloppe nulle");
const env2 = await chiffrer(secret, code, "4321", { sel: env1.sel, iterations: env1.iter });
verifier(env2.sel === env1.sel && env2.iv !== env1.iv && env2.ct !== env1.ct, "même sel réutilisé, vecteur d'initialisation toujours neuf");

// ---------------------------------------------------------------- instantané et fusion
verifier(estCleSynchronisable("local-profils") && estCleSynchronisable("local-situations") && estCleSynchronisable("scenarios:local-profils:p1"), "clés synchronisables");
verifier(!["profil-v2", "profil-v2-de", "theme", "discret", "sync-config", "chat-hist:exemple:exemple", "profil-courant"].some(estCleSynchronisable), "brouillon, thème, réglages d'appareil et config de sync exclus");
const A = new Stockage({
  "local-profils": { p1: { nom: "Alice", profil: { age: 30 }, suivi: { releves: [1] }, majLe: "2026-01-02T10:00:00Z" } },
  "scenarios:local-profils:p1": [{ nom: "s1" }],
  theme: "sombre", "sync-config": { code: "SECRET" }, "profil-v2": { age: 99 },
});
const inst = extraireInstantane(A, "2026-01-02T10:00:00Z");
egal(Object.keys(inst.donnees).sort(), ["local-profils", "scenarios:local-profils:p1"], "l'instantané ne contient que les clés autorisées");
verifier(!JSON.stringify(inst).includes("SECRET"), "la config de sync (code) ne part jamais");

const L = { format: 1, majLe: "2026-02-01", donnees: { "local-profils": { a: { nom: "A-local", majLe: "2026-02-01" }, b: { nom: "B-vieux", majLe: "2026-01-01" } }, "scenarios:x": [{ n: "local" }] } };
const D = { format: 1, majLe: "2026-01-15", donnees: { "local-profils": { b: { nom: "B-récent", majLe: "2026-01-10" }, c: { nom: "C-distant", majLe: "2026-01-05" } }, "scenarios:x": [{ n: "distant" }], "scenarios:y": [{ n: "y" }] } };
const F = fusionnerInstantanes(L, D);
egal(Object.keys(F.instantane.donnees["local-profils"]).sort(), ["a", "b", "c"], "union des fiches");
egal(F.instantane.donnees["local-profils"].b.nom, "B-récent", "la fiche la plus récente l'emporte");
egal(F.instantane.donnees["local-profils"].b.majLe, "2026-01-10", "…même quand l'autre appareil a un instantané plus récent");
egal(F.instantane.donnees["scenarios:x"], [{ n: "distant" }, { n: "local" }], "scénarios : ceux des deux appareils sont gardés");
egal(F.instantane.donnees["scenarios:y"], [{ n: "y" }], "scénarios présents d'un seul côté conservés");
verifier(F.changeLocal && F.changeDistant, "changements détectés des deux côtés");
const F2 = fusionnerInstantanes(F.instantane, F.instantane);
verifier(!F2.changeLocal && !F2.changeDistant, "fusion idempotente : aucun changement");
const hostile = assainirInstantane(JSON.parse('{"format":1,"majLe":"x","donnees":{"local-profils":{"__proto__":{"nom":"x"},"constructor":{"a":1},"ok":{"nom":"ok"},"liste":[1],"nul":null},"theme":{"a":1},"scenarios:z":{"pas":"un tableau"},"local-situations":[1]}}'));
egal(Object.keys(hostile.donnees), ["local-profils"], "clés non autorisées et types incorrects écartés");
egal(Object.keys(hostile.donnees["local-profils"]), ["ok"], "ids dangereux (__proto__, constructor) et fiches invalides écartés");
verifier(({}).nom === undefined, "aucune pollution de prototype");
try { assainirInstantane({ format: 9, donnees: {} }); verifier(false, "format inconnu refusé"); } catch (e) { verifier(e.code === "instantane_invalide", "format inconnu refusé"); }
const S = new Stockage();
egal(appliquerInstantane(S, F.instantane).sort(), ["local-profils", "scenarios:x", "scenarios:y"], "application : clés modifiées");
egal(appliquerInstantane(S, F.instantane), [], "application idempotente");

// ---------------------------------------------------------------- deux appareils via le Worker
const appareilA = new Stockage({ "local-profils": { p1: { nom: "Alice Martin", profil: { age: 30, salaireNetMensuel: 3200 }, suivi: { releves: [{ date: "2026-01", total: 51000 }] }, majLe: "2026-03-01T08:00:00Z" } } });
const appareilB = new Stockage({ theme: "sombre" });
const cfgA = { code, pin: "2468", modifieLe: "2026-03-01T08:00:00Z" };
const r1 = await synchroniser(cfgA, appareilA, options);
verifier(r1.publie && r1.rev === 1 && !r1.changeLocal, "A : première synchronisation (publie, rév. 1)");
const brut = [...env.SYNC_KV.m.entries()];
egal(brut.length, 1, "un seul blob dans KV");
verifier(brut[0][0] === `sync:${id}`, "KV : clé = hash du code");
verifier(!brut[0][1].includes("Alice") && !brut[0][1].includes("3200") && !brut[0][1].includes(code), "KV : aucune donnée ni code en clair");
egal(Object.keys(JSON.parse(brut[0][1])).sort(), ["ct", "iter", "iv", "kdf", "rev", "sel", "v"], "KV : seuls les champs de l'enveloppe");

await refuse(synchroniser({ code: genererCode(), pin: "", modifieLe: "" }, appareilB, { ...options, sansCreation: true }), "introuvable", "rejoindre un code inconnu (sans création)");
await refuse(synchroniser({ code, pin: "0000", modifieLe: "" }, appareilB, { ...options, sansCreation: true }), "code_ou_pin_incorrect", "B : mauvais PIN");
verifier(appareilB.getItem("local-profils") === null, "B : rien écrit après un échec");
const r2 = await synchroniser({ code, pin: "2468", modifieLe: "" }, appareilB, { ...options, sansCreation: true });
verifier(r2.changeLocal && !r2.publie && r2.rev === 1, "B : rejoint le groupe et reçoit les données");
egal(JSON.parse(appareilB.getItem("local-profils")).p1.nom, "Alice Martin", "B : profil reçu");
egal(appareilB.getItem("theme"), "sombre", "B : réglages locaux intacts");

const pb = JSON.parse(appareilB.getItem("local-profils"));
pb.p1.profil.salaireNetMensuel = 3500; pb.p1.majLe = "2026-03-02T09:00:00Z";
pb.p2 = { nom: "Proche", profil: { age: 25 }, majLe: "2026-03-02T09:05:00Z" };
appareilB.setItem("local-profils", JSON.stringify(pb));
const r3 = await synchroniser({ code, pin: "2468", modifieLe: "2026-03-02T09:05:00Z" }, appareilB, options);
verifier(r3.publie && r3.rev === 2, "B : publie sa modification (rév. 2)");
const r4 = await synchroniser(cfgA, appareilA, options);
verifier(r4.changeLocal && !r4.publie && r4.rev === 2, "A : reçoit la modification de B");
egal(JSON.parse(appareilA.getItem("local-profils")).p1.profil.salaireNetMensuel, 3500, "A : valeur la plus récente");
verifier(!!JSON.parse(appareilA.getItem("local-profils")).p2, "A : nouveau profil reçu");
const r5 = await synchroniser(cfgA, appareilA, options);
verifier(!r5.publie && !r5.changeLocal && r5.rev === 2, "synchronisation sans changement : aucune écriture");

// Conflit : un autre appareil écrit entre la lecture et l'écriture de A → relecture, fusion, nouvel essai
{
  const pa = JSON.parse(appareilA.getItem("local-profils")); pa.p3 = { nom: "Local A", majLe: "2026-03-03T10:00:00Z" };
  appareilA.setItem("local-profils", JSON.stringify(pa));
  let injecte = false;
  const fetchConflit = async (u, o = {}) => {
    if (o.method === "PUT" && !injecte) {
      injecte = true;
      const pb2 = JSON.parse(appareilB.getItem("local-profils")); pb2.p4 = { nom: "Local B", majLe: "2026-03-03T10:01:00Z" };
      appareilB.setItem("local-profils", JSON.stringify(pb2));
      await synchroniser({ code, pin: "2468", modifieLe: "2026-03-03T10:01:00Z" }, appareilB, options); // B passe devant (rév. 3)
    }
    return vers(env)(u, o);
  };
  const r6 = await synchroniser({ ...cfgA, modifieLe: "2026-03-03T10:00:00Z" }, appareilA, { fetch: fetchConflit });
  verifier(r6.publie && r6.rev === 4 && injecte, `conflit résolu par relecture et fusion (rév. ${r6.rev})`);
  const noms = Object.values(JSON.parse(appareilA.getItem("local-profils"))).map((d) => d.nom).sort();
  egal(noms, ["Alice Martin", "Local A", "Local B", "Proche"], "aucune fiche perdue après conflit");
}

// « Mon plan » : le dernier enregistré l'emporte, le retour au plan par défaut se propage, une forme invalide est ignorée
{
  const cliche = (plan, fiches) => ({ format: 1, majLe: "", donnees: { ...(plan === undefined ? {} : { planLocal: plan }), ...(fiches ? { "local-profils": fiches } : {}) } });
  const ancien = { plan: { version: 13, hypotheses: { inflation: 2 } }, majLe: "2026-12-01T10:00:00Z" }, neuf = { plan: { version: 13, hypotheses: { inflation: 3 } }, majLe: "2026-12-02T10:00:00Z" };
  verifier(estCleSynchronisable("planLocal"), "plan : synchronisé");
  for (const [l, d] of [[ancien, neuf], [neuf, ancien]]) egal(fusionnerInstantanes(cliche(l), cliche(d)).instantane.donnees.planLocal, neuf, "plan : le plus récent l'emporte");
  const seul = fusionnerInstantanes(cliche(neuf), cliche(undefined)); // une ancienne version de l'app a réécrit le groupe sans le plan
  egal([seul.instantane.donnees.planLocal, seul.changeLocal, seul.changeDistant], [neuf, false, true], "plan : absent du groupe, celui de l'appareil est gardé et republié");
  egal(fusionnerInstantanes(cliche(undefined), cliche(neuf)).instantane.donnees.planLocal, neuf, "plan : reçu par un appareil qui n'en a pas");
  const defaut = { plan: null, majLe: "2026-12-03T10:00:00Z" };
  egal(fusionnerInstantanes(cliche(neuf), cliche(defaut)).instantane.donnees.planLocal, defaut, "plan : le retour au plan par défaut se propage");
  for (const x of [[1], { plan: "x", majLe: "2027" }, { plan: [1], majLe: "2027" }, { plan: { version: 13 } }, { majLe: "2027" }]) egal(fusionnerInstantanes(cliche(neuf), cliche(x)).instantane.donnees.planLocal, neuf, `plan : forme invalide ignorée (${JSON.stringify(x)})`);

  // Fiche modifiée sur deux appareils depuis leur dernière synchronisation : les deux versions sont gardées
  const fiche = (salaire, majLe, suivi = null, nom = "Alice") => ({ nom, profil: { salaireNetMensuel: salaire }, suivi, majLe });
  const T0 = "2026-12-20T10:00:00Z", T1 = "2026-12-27T10:00:00Z", T2 = "2026-12-28T10:00:00Z";
  const fus = (x, y, options) => fusionnerInstantanes(cliche(undefined, { p1: x }), cliche(undefined, { p1: y }), options);
  const vieille = fiche(3000, T1), recente = fiche(3500, T2), base = { connus: { "profils:p1": T0 } };
  for (const [nomCas, options] of [["dernière version commune", base], ["date de dernière synchro", { depuis: T0 }]]) {
    const r = fus(vieille, recente, options), fiches = r.instantane.donnees["local-profils"], ids = Object.keys(fiches);
    egal([ids.length, r.conflits.length, fiches.p1], [2, 1, recente], `conflit (${nomCas}) : la plus récente garde sa place`);
    const copie = fiches[r.conflits[0]?.id];
    egal([copie?.nom, copie?.profil, copie?.majLe], ["Alice (copie du 27/12)", vieille.profil, T1], `conflit (${nomCas}) : l'autre version devient une copie`);
    egal([r.conflits[0]?.nom, r.conflits[0]?.copie], ["Alice", "Alice (copie du 27/12)"], `conflit (${nomCas}) : noms à annoncer`);
    // L'autre appareil règle le même conflit de son côté, puis reçoit le résultat : une seule copie, plus rien à écrire
    const miroir = fus(recente, vieille, options), suite = fusionnerInstantanes(miroir.instantane, r.instantane, options);
    egal([Object.keys(suite.instantane.donnees["local-profils"]).length, suite.changeLocal, suite.changeDistant, suite.conflits.length], [2, false, false, 0], `conflit (${nomCas}) : réglé des deux côtés, une seule copie`);
  }
  const sansConflit = (x, y, options, message) => { const r = fus(x, y, options); egal([Object.keys(r.instantane.donnees["local-profils"]), r.conflits], [["p1"], []], message); };
  sansConflit(fiche(3000, T0), recente, base, "modifiée d'un seul côté : aucune copie");
  sansConflit(fiche(3000, T0), recente, { depuis: T0 }, "modifiée d'un seul côté (date de synchro) : aucune copie");
  sansConflit(vieille, recente, {}, "groupe rejoint, aucune version commune connue : la plus récente l'emporte, aucune copie");
  sansConflit(fiche(3500, T1, { releves: [{ date: "2026-11", total: 1 }] }), fiche(3500, T2, { releves: [{ date: "2026-12", total: 2 }] }), base, "seuls les relevés diffèrent : aucune copie");
  // Modifiée hors ligne avant la dernière synchro d'ici, mais envoyée après : vue par la dernière version commune, pas par les dates
  egal(fus(recente, vieille, { depuis: "2026-12-27T20:00:00Z", ...base }).conflits.length, 1, "modification ancienne envoyée tard : le conflit est vu quand même");
  // Copie supprimée : elle ne revient pas
  const supprimee = fus(vieille, recente, base), idCopie = supprimee.conflits[0].id;
  const trace = { format: 1, majLe: "", donnees: { "local-profils": { p1: recente }, "local-supprimes": { [`profils:${idCopie}`]: { majLe: "2026-12-29T10:00:00Z" } } } };
  const r = fusionnerInstantanes(cliche(undefined, { p1: vieille }), trace, base);
  egal([Object.keys(r.instantane.donnees["local-profils"]), r.conflits], [["p1"], []], "copie supprimée ailleurs : elle ne revient pas");
}

// Deux appareils, conflit réel : chacun garde les deux versions, et le groupe se stabilise
{
  const envC = { SYNC_KV: faireKV() }, codeC = genererCode(), optC = { fetch: vers(envC) };
  const ap = { a: new Stockage({ "local-profils": { p1: { nom: "Alice", profil: { age: 30 }, majLe: "2026-12-01T08:00:00Z" } } }), b: new Stockage() }, connus = { a: undefined, b: undefined };
  const synchro = async (x) => { const s = await synchroniser({ code: codeC, connus: connus[x] }, ap[x], optC); connus[x] = s.connus; return s; };
  const changer = (x, age, majLe) => { const f = JSON.parse(ap[x].getItem("local-profils")); f.p1 = { ...f.p1, profil: { age }, majLe }; ap[x].setItem("local-profils", JSON.stringify(f)); };
  await synchro("a"); await synchro("b");
  egal(connus.b, { "profils:p1": "2026-12-01T08:00:00Z" }, "conflit : version commune retenue après synchronisation");
  changer("a", 31, "2026-12-02T08:00:00Z"); changer("b", 32, "2026-12-03T08:00:00Z");
  egal((await synchro("a")).conflits.length, 0, "conflit : le premier à synchroniser n'en voit pas");
  egal((await synchro("b")).conflits.map((c) => c.copie), ["Alice (copie du 02/12)"], "conflit : le second le signale");
  await synchro("a");
  for (const x of ["a", "b"]) egal(Object.values(JSON.parse(ap[x].getItem("local-profils"))).map((f) => [f.nom, f.profil.age]).sort(), [["Alice (copie du 02/12)", 31], ["Alice", 32]], `conflit : les deux versions sur ${x}`);
  const fin = [await synchro("b"), await synchro("a")];
  verifier(fin.every((s) => !s.publie && !s.changeLocal && !s.conflits.length), "conflit : plus rien à écrire ensuite");
}

// Effacement
await effacerDistant(code, options);
egal(await lireDistant(code, options), null, "données effacées du serveur");
await effacerDistant(code, options); // idempotent
verifier(true, "effacement idempotent");

// ---------------------------------------------------------------- validation côté Worker
const pour = (e) => (u, o) => worker.fetch(new Request(`https://plan.test${u}`, o), e);
const ID = await identifiant(genererCode());
const bonne = { ...(await chiffrer({ x: 1 }, code)), rev: 1, base: 0 };
const put = (corps, e = env, extra = {}) => pour(e)(`/api/sync/${ID}`, { method: "PUT", headers: { "Content-Type": "application/json", ...extra }, body: typeof corps === "string" ? corps : JSON.stringify(corps) });
egal((await put(bonne)).status, 200, "PUT valide");
egal((await put(bonne)).status, 409, "PUT rejoué : conflit (base obsolète)");
const corpsConflit = await (await put(bonne)).json();
egal(corpsConflit, { erreur: "conflit", rev: 1 }, "409 indique la révision courante");
egal((await put({ ...bonne, rev: 5, base: 4 })).status, 409, "PUT avec base fausse refusé");
egal((await put({ ...bonne, rev: 2, base: 0 })).status, 400, "rev ≠ base + 1 refusé");
egal((await put({ ...bonne, kdf: "MD5", rev: 2, base: 1 })).status, 400, "KDF inconnu refusé");
egal((await put({ ...bonne, iter: 5, rev: 2, base: 1 })).status, 400, "itérations trop faibles refusées");
egal((await put({ ...bonne, ct: "pas du base64!", rev: 2, base: 1 })).status, 400, "ciphertext non base64url refusé");
egal((await put("{pas du json")).status, 400, "JSON invalide refusé");
egal((await put({ ...bonne, rev: 2, base: 1, ct: "A".repeat(300 * 1024) })).status, 413, "enveloppe trop grosse refusée (413)");
egal((await put({ ...bonne, rev: 2, base: 1, secret: "x".repeat(100) })).status, 200, "champs inconnus ignorés");
verifier(!(await env.SYNC_KV.get(`sync:${ID}`)).includes("secret"), "champs inconnus non stockés");
const lu = await pour(env)(`/api/sync/${ID}`);
egal(lu.status, 200, "GET");
verifier(lu.headers.get("Cache-Control") === "no-store" && lu.headers.get("X-Content-Type-Options") === "nosniff", "GET : en-têtes no-store / nosniff");
egal((await pour(env)(`/api/sync/${await identifiant(genererCode())}`)).status, 404, "GET inconnu : 404");
egal((await pour(env)("/api/sync/trop-court")).status, 400, "identifiant invalide : 400");
egal((await pour(env)("/api/sync/..%2F..%2Fetc%2Fpasswd")).status, 400, "traversée de chemin encodée : 400");
egal((await pour(env)(`/api/sync/${ID}`, { method: "POST", body: "{}" })).status, 405, "POST refusé (405)");
egal((await pour(env)(`/api/sync/${ID}`, { headers: { Origin: "https://pirate.test" } })).status, 403, "autre origine refusée");
egal((await pour({})(`/api/sync/${ID}`)).status, 503, "sans liaison KV : 503 sync_indisponible");
egal((await pour(env)(`/api/sync/${ID}`, { method: "DELETE" })).status, 200, "DELETE");
egal((await pour(env)(`/api/sync/${ID}`)).status, 404, "GET après DELETE : 404");
egal((await put(bonne, { ...env, TURNSTILE_SECRET_KEY: "x" })).status, 200, "ancien réglage Turnstile encore présent : sans effet, l'écriture est acceptée");
try { validerEnveloppeSync(null); verifier(false, "enveloppe nulle refusée"); } catch (e) { verifier(e.statut === 400, "enveloppe nulle refusée"); }
// limite de débit
{
  const e2 = { SYNC_KV: faireKV() };
  let dernier = 0;
  for (let i = 0; i < 70; i++) dernier = (await pour(e2)(`/api/sync/${ID}`)).status;
  egal(dernier, 429, "limite de débit : 429 au-delà de 60 requêtes/minute");
}

// ---------------------------------------------------------------- PIN jamais stocké : clé du groupe non exportable (audit 4.7)
// Les tests suivants passent par une liaison LIMITE_SYNC factice : le compteur mémoire vient d'être saturé ci-dessus.
const libre = { limit: async () => ({ success: true }) };
const corpsPut = (corps, ip) => ({ method: "PUT", headers: { "Content-Type": "application/json", ...(ip ? { "CF-Connecting-IP": ip } : {}) }, body: JSON.stringify(corps) });
{
  const envK = { SYNC_KV: faireKV(), LIMITE_SYNC: libre };
  const optK = { fetch: vers(envK) };
  const codeK = genererCode();
  const cleK = await deriverCle(codeK, "9753");
  verifier(cleK.key.extractable === false && cleK.key.algorithm.name === "AES-GCM", "clé du groupe : AES-GCM non exportable");
  let exportee = true;
  try { await crypto.subtle.exportKey("raw", cleK.key); } catch { exportee = false; }
  verifier(!exportee, "clé du groupe : exportKey refusé (le PIN ne peut pas être reconstitué depuis la page)");
  verifier(/^[A-Za-z0-9_-]{22}$/.test(cleK.sel), "clé du groupe : sel neuf de 16 octets");

  const dev1 = new Stockage({ "local-profils": { p1: { nom: "Bob", majLe: "2026-04-01T08:00:00Z" } } });
  const k1 = await synchroniser({ code: codeK, pin: null, modifieLe: "2026-04-01T08:00:00Z", cle: cleK }, dev1, optK);
  verifier(k1.publie && k1.rev === 1 && k1.cle === cleK, "création du groupe avec la clé seule (PIN inconnu)");
  const blob = [...envK.SYNC_KV.m.values()][0];
  egal(JSON.parse(blob).sel, cleK.sel, "l'enveloppe reprend le sel de la clé gardée");
  verifier(!blob.includes("9753") && !blob.includes(codeK), "KV : ni PIN ni code");

  const dev2 = new Stockage();
  const k2 = await synchroniser({ code: codeK, pin: "9753", modifieLe: "" }, dev2, { ...optK, sansCreation: true });
  verifier(k2.changeLocal && k2.cle.sel === cleK.sel && k2.cle.iter === cleK.iter && k2.cle.key.extractable === false, "rejoindre avec le PIN rend la clé du groupe (même sel, non exportable)");
  const p2 = JSON.parse(dev2.getItem("local-profils")); p2.p2 = { nom: "Proche", majLe: "2026-04-02T08:00:00Z" };
  dev2.setItem("local-profils", JSON.stringify(p2));
  const k3 = await synchroniser({ code: codeK, pin: null, modifieLe: "2026-04-02T08:00:00Z", cle: k2.cle }, dev2, optK);
  verifier(k3.publie && k3.rev === 2 && k3.cle === k2.cle, "cycle suivant sans PIN : la clé gardée suffit");
  const k4 = await synchroniser({ code: codeK, pin: null, modifieLe: "2026-04-01T08:00:00Z", cle: cleK }, dev1, optK);
  verifier(k4.changeLocal && !!JSON.parse(dev1.getItem("local-profils")).p2, "l'appareil d'origine reçoit la modification avec sa clé");

  const vierge = new Stockage();
  await refuse(synchroniser({ code: codeK, pin: null }, vierge, optK), "pin_requis", "groupe existant, ni PIN ni clé : pin_requis");
  await refuse(synchroniser({ code: codeK, pin: null, cle: await deriverCle(codeK, "9753") }, vierge, optK), "pin_requis", "clé d'un autre sel (groupe recréé ailleurs) : pin_requis");
  await refuse(synchroniser({ code: codeK, pin: null, cle: await deriverCle(codeK, "0000", { sel: cleK.sel, iterations: cleK.iter }) }, vierge, optK), "code_ou_pin_incorrect", "clé dérivée d'un mauvais PIN : refusée");
  await refuse(synchroniser({ code: genererCode(), pin: null }, dev1, optK), "pin_requis", "nouveau groupe sans PIN ni clé : pin_requis");
  verifier(vierge.getItem("local-profils") === null, "rien écrit sans clé valable");
  const vide = await synchroniser({ code: genererCode(), pin: "1111" }, new Stockage(), optK);
  verifier(!vide.publie && vide.cle === null, "groupe vide : aucune clé tant que rien n'est publié");
}

// ---------------------------------------------------------------- /api/sync : liaison LIMITE_SYNC
{
  const vues = [];
  const lim = { limit: async ({ key }) => { vues.push(key); return { success: vues.length <= 2 }; } };
  const e3 = { SYNC_KV: faireKV(), LIMITE_SYNC: lim };
  const lire = (ip) => pour(e3)(`/api/sync/${ID}`, { headers: { "CF-Connecting-IP": ip } });
  egal((await lire("2001:db8:1:2:aaaa::1")).status, 404, "LIMITE_SYNC : requête acceptée par la liaison");
  egal((await lire("2001:db8:1:2:bbbb::2")).status, 404, "LIMITE_SYNC : deuxième requête acceptée");
  egal((await lire("203.0.113.7")).status, 429, "LIMITE_SYNC : 429 quand la liaison refuse");
  egal(vues, ["2001:db8:1:2::/64", "2001:db8:1:2::/64", "203.0.113.7"], "LIMITE_SYNC : clé = réseau d'origine (IPv6 ramenée au /64)");
  const e4 = { SYNC_KV: faireKV(), LIMITE_SYNC: { limit: async () => { throw new Error("panne"); } } };
  egal((await pour(e4)(`/api/sync/${ID}`)).status, 429, "liaison défaillante : repli sur le compteur mémoire (saturé)");
  const wr = readFileSync(new URL("wrangler.toml", import.meta.url), "utf8");
  verifier(/\[\[ratelimits\]\]\s*name = "LIMITE_SYNC"\s*namespace_id = "1002"\s*simple = \{ limit = 60, period = 60 \}/.test(wr), "wrangler.toml : liaison LIMITE_SYNC (60 requêtes / 60 s)");
}

// ---------------------------------------------------------------- /api/sync : quota d'écritures par identifiant
{
  const aujourdhui = new Date().toISOString().slice(0, 10);
  const e5 = { SYNC_KV: faireKV(), LIMITE_SYNC: libre, SYNC_ECRITURES_MAX: "5" };
  const IDQ = await identifiant(genererCode());
  const putQ = (rev, e = e5, idq = IDQ) => pour(e)(`/api/sync/${idq}`, corpsPut({ ...bonne, rev, base: rev - 1 }));
  const st = [];
  for (let r = 1; r <= 6; r++) st.push((await putQ(r)).status);
  egal(st, [200, 200, 200, 200, 200, 429], "quota d'écritures (5 ici) : 429 au-delà");
  egal((await (await putQ(6)).json()).erreur, "quota_ecritures", "quota d'écritures : code « quota_ecritures »");
  egal(e5.SYNC_KV.meta.get(`sync:${IDQ}`), { jour: aujourdhui, ecritures: 5 }, "métadonnées KV : seulement le jour et le compteur");
  egal((await putQ(3)).status, 409, "un conflit n'écrit rien…");
  egal(e5.SYNC_KV.meta.get(`sync:${IDQ}`).ecritures, 5, "…et ne compte pas");
  e5.SYNC_KV.meta.set(`sync:${IDQ}`, { jour: "2000-01-01", ecritures: 5 });
  egal((await putQ(6)).status, 200, "nouveau jour : compteur remis à zéro");
  egal(e5.SYNC_KV.meta.get(`sync:${IDQ}`), { jour: aujourdhui, ecritures: 1 }, "nouveau jour : première écriture comptée");
  e5.SYNC_KV.meta.set(`sync:${IDQ}`, { jour: aujourdhui, ecritures: "beaucoup" });
  egal((await putQ(7)).status, 200, "métadonnées illisibles : compteur repris à zéro");
  const e6 = { SYNC_KV: faireKV(), LIMITE_SYNC: libre };
  const IDD = await identifiant(genererCode());
  let dernier = 0, n200 = 0;
  for (let r = 1; r <= 301; r++) { dernier = (await putQ(r, e6, IDD)).status; if (dernier === 200) n200++; }
  verifier(n200 === 300 && dernier === 429, `quota d'écritures par défaut : 300 par jour et par identifiant (${n200} acceptées)`);
}

// ---------------------------------------------------------------- /api/sync : créations de groupe par réseau d'origine
{
  const e7 = { SYNC_KV: faireKV(), LIMITE_SYNC: libre };
  const ids = [];
  const creer = async (ip, e = e7) => { const idc = await identifiant(genererCode()); ids.push(idc); return (await pour(e)(`/api/sync/${idc}`, corpsPut(bonne, ip))).status; };
  const st = [];
  for (let i = 0; i < 11; i++) st.push(await creer("198.51.100.20"));
  egal(st, [...Array(10).fill(200), 429], "10 créations de groupe par jour et par réseau, puis 429");
  const refus = await pour(e7)(`/api/sync/${await identifiant(genererCode())}`, corpsPut(bonne, "198.51.100.20"));
  egal(await refus.json(), { erreur: "creations_excessives" }, "création refusée : code « creations_excessives »");
  egal((await pour(e7)(`/api/sync/${ids[0]}`, corpsPut({ ...bonne, rev: 2, base: 1 }, "198.51.100.20"))).status, 200, "écrire dans un groupe existant n'est pas une création");
  egal(await creer("198.51.100.21"), 200, "autre réseau : non concerné");
  egal(await creer(null), 200, "sans CF-Connecting-IP (dev, tests) : pas de limite de création");
  const st6 = [];
  for (let i = 1; i <= 11; i++) st6.push(await creer(`2001:db8:9:9:${i.toString(16)}::1`));
  egal(st6.at(-1), 429, "IPv6 : les adresses d'un même /64 partagent le compteur");
  verifier(compterCreation({}, 1) && !compterCreation({ creations: 1 }, 1), "compterCreation : plafond respecté");
}

// ---------------------------------------------------------------- Durable Object QuotaIA : route /creation
{
  const pile = () => {
    const m = new Map();
    return {
      m,
      get: async (k) => (m.has(k) ? structuredClone(m.get(k)) : undefined),
      put: async (k, v) => { m.set(k, structuredClone(v)); },
      delete: async (k) => { for (const x of [].concat(k)) m.delete(x); },
      list: async ({ prefix }) => new Map([...m].filter(([k]) => k.startsWith(prefix))),
    };
  };
  const stock = pile();
  const inst = new QuotaIA({ storage: stock }, { SYNC_CREATIONS_IP_MAX: "2" });
  let t = Date.parse("2026-06-01T10:00:00Z");
  inst.maintenant = () => t;
  const poster = async (corps) => inst.fetch(new Request("https://quota/creation", { method: "POST", body: JSON.stringify(corps) }));
  const acc = [];
  for (let i = 0; i < 3; i++) acc.push((await (await poster({ ip: "192.0.2.50" })).json()).accepte);
  egal(acc, [true, true, false], "QuotaIA /creation : plafond par réseau (2 ici)");
  egal((await (await poster({ ip: "192.0.2.51" })).json()).accepte, true, "QuotaIA /creation : autre réseau indépendant");
  egal((await poster({})).status, 400, "QuotaIA /creation : ip manquante → 400");
  egal((await poster({ ip: "x".repeat(65) })).status, 400, "QuotaIA /creation : ip trop longue → 400");
  verifier(![...stock.m.keys(), JSON.stringify([...stock.m.values()])].some((x) => String(x).includes("192.0.2")), "QuotaIA /creation : aucune adresse stockée en clair");
  t = Date.parse("2026-06-02T00:00:01Z");
  egal((await (await poster({ ip: "192.0.2.50" })).json()).accepte, true, "QuotaIA /creation : compteur remis à zéro le lendemain");
  const ns = { idFromName: () => "global", get: () => ({ fetch: (u, o) => inst.fetch(new Request(u, o)) }) };
  const e8 = { SYNC_KV: faireKV(), LIMITE_SYNC: libre, QUOTA_IA: ns };
  const creerDO = async () => (await pour(e8)(`/api/sync/${await identifiant(genererCode())}`, corpsPut(bonne, "192.0.2.60"))).status;
  egal([await creerDO(), await creerDO(), await creerDO()], [200, 200, 429], "Worker : créations comptées par le Durable Object (partagé entre isolats)");
}

// ---------------------------------------------------------------- déploiement et non-régression
const lireFichier = (f) => readFileSync(new URL(f, import.meta.url), "utf8");
const ignore = lireFichier(".assetsignore").split("\n").map((l) => l.trim()).filter((l) => l && !l.startsWith("#"));
for (const sensible of [".env", ".env.*", ".dev.vars", ".quota-tokens.json", ".sync_local", "worker.js", "serveur.py", "wrangler.toml", ".git", "CLAUDE.md", "Prompt", "test_*.mjs", "test_*.py"]) {
  verifier(ignore.includes(sensible), `.assetsignore exclut « ${sensible} »`);
}
const gitignore = lireFichier(".gitignore");
verifier(gitignore.includes(".sync_local/"), ".gitignore : .sync_local/");
const headers = lireFichier("_headers");
const csp = /Content-Security-Policy: (.+)/.exec(headers)?.[1] ?? "";
verifier(csp.includes("default-src 'self'") && csp.includes("script-src 'self'") && !csp.includes("unsafe-eval") && !/script-src[^;]*unsafe-inline/.test(csp), "CSP : scripts locaux uniquement");
verifier(!/https?:\/\//.test(csp) && /font-src 'self'(;|$)/.test(csp), "CSP : aucun hôte tiers, polices locales uniquement (font-src 'self')");
verifier(/connect-src 'self'(;|$)/.test(csp) && csp.includes("object-src 'none'") && csp.includes("frame-ancestors 'none'"), "CSP : connect-src 'self', pas d'objet ni de cadre");
const html = lireFichier("index.html");
const scripts = [...html.matchAll(/<script\b[^>]*>/g)].map((m) => m[0]);
verifier(scripts.length > 0 && scripts.every((s) => /\bsrc="[^"h][^"]*"/.test(s)), "index.html : aucun script inline ni tiers");
const hotes = new Set([...html.matchAll(/(?:href|src)="(https?:\/\/[^"/]+)/g)].map((m) => m[1]));
verifier(hotes.size === 0, `index.html : aucune ressource chargée depuis un hôte externe (${[...hotes].join(", ") || "aucun"})`);
const sw = lireFichier("service-worker.js");
const shell = sw.match(/const SHELL = \[([\s\S]*?)\];/)[1];
// Parcours récursif des imports statiques à partir d'app.js (chemins relatifs ./ et ../), modules JSON compris, et des
// Workers modules créés par new Worker(new URL("…", import.meta.url)) (calcul-worker.js et ses imports)
const importes = [];
{
  const vus = new Set(["app.js"]), file = ["app.js"];
  while (file.length) {
    const f = file.pop();
    const dossier = f.includes("/") ? f.slice(0, f.lastIndexOf("/") + 1) : "";
    for (const m of lireFichier(f).matchAll(/(?:(?:^|\n)\s*(?:import|export)\b[^;"']*?from\s+|new URL\()"(\.{1,2}\/[^"]+\.(?:js|json))"/g)) {
      const chemin = new URL(m[1], `http://x/${dossier}`).pathname.slice(1);
      if (!vus.has(chemin)) { vus.add(chemin); if (chemin.endsWith(".js")) file.push(chemin); importes.push(chemin); }
    }
  }
}
verifier(importes.includes("calcul-worker.js"), "service worker : le Worker de calcul (calcul-worker.js) est trouvé par le parcours des imports");
verifier(importes.includes("sync.js") && importes.includes("anonymisation.json") && importes.every((f) => shell.includes(`"${f}"`)), `service worker : tous les modules importés par app.js sont pré-cachés (${importes.filter((f) => !shell.includes(`"${f}"`)).join(", ") || "ok"})`);
{
  const { empreintes, versionsDeclarees } = await import("./outils/empreinte-shell.mjs");
  const attendu = empreintes(new URL(".", import.meta.url).pathname), declare = versionsDeclarees(sw);
  verifier(declare.shell === attendu.shell && declare.donnees === attendu.donnees, `service worker : empreintes du cache à jour (déclarées ${declare.shell}/${declare.donnees}, attendues ${attendu.shell}/${attendu.donnees}) : lance node outils/empreinte-shell.mjs`);
}
const wr = lireFichier("wrangler.toml");
verifier(/main = "worker\.js"/.test(wr) && /run_worker_first = \["\/api\/\*"\]/.test(wr), "wrangler.toml : Worker + assets, /api/* d'abord");
verifier(!/sk-[A-Za-z0-9]{20,}/.test(wr + lireFichier("worker.js") + lireFichier("sync.js")), "aucune clé OpenAI dans les fichiers déployés");

export function terminer() {
  console.log(resultats.echecs.length ? `ÉCHECS (${resultats.echecs.length}) :\n- ${resultats.echecs.join("\n- ")}\n${resultats.ok} vérifications réussies.` : `OK : ${resultats.ok} vérifications réussies.`);
  return resultats;
}
if (typeof process !== "undefined" && process.argv?.[1]?.endsWith("test_sync.mjs")) { terminer(); if (resultats.echecs.length) process.exitCode = 1; }
