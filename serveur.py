#!/usr/bin/env python3
"""Serveur local de « Plan Patrimoine » : fichiers statiques + relais sécurisé vers OpenAI.

Usage :  python3 serveur.py [port]      (défaut : 8080, ou variable PORT)

Écoute uniquement sur 127.0.0.1 : rien n'est exposé sur le réseau.

Assistant IA
  GET  /api/statut  → {"actif": bool, "modele": "..."}      (sans appeler OpenAI)
  POST /api/chat    → relais vers https://api.openai.com/v1/chat/completions
                      flux SSE normalisé (voir _chat) si le client envoie stream=true,
                      sinon réponse JSON classique {"reponse", "modele", "masques"}
                      Routage : gpt-5.4-mini par défaut, gpt-6.1-sol si le client envoie
                      modeApprofondi=true ou si la question contient un mot-clé complexe.
                      Deux quotas gratuits Data Sharing, comptés séparément : modèles mini
                      (plafond 2 350 000 tokens/jour, au-delà : 429 quota_journalier → repli local)
                      et gpt-6.1-sol (plafond 225 000/jour, au-delà : gpt-5.4-mini en effort « high »).
                      Même repli si OpenAI refuse gpt-6.1-sol (404 modèle introuvable/déprécié, 403, 400, 429).
                      Avant chaque appel, un majorant (entrée estimée + max_completion) est réservé
                      sous verrou (Quota.reserver) : refus 429 si consommé + réservé + majorant dépasse
                      le plafond, régularisé au réel ensuite, libéré si OpenAI refuse la requête.
                      Le modèle retenu est annoncé par l'en-tête X-Model-Used et le premier
                      événement SSE {"modele": "..."}. Toute erreur OpenAI (HTTP ≥ 400) est
                      journalisée avec son corps JSON exact sur la console du serveur.

Taux de change (donnée publique, aucune donnée utilisateur transmise)
  GET  /api/taux    → taux BCE du jour {"date", "source": "BCE", "base": "EUR", "taux": {USD, CAD, CHF, GBP}} ;
                      cache mémoire 6 h (dernier succès réutilisé si la BCE ne répond pas) ; 502 sinon.

Synchronisation multi-appareils (chiffrée de bout en bout dans le navigateur, voir sync.js)
  GET | PUT | DELETE /api/sync/<id>  → enveloppe opaque stockée dans .sync_local/ (ignoré par Git) ;
                      en production, worker.js la range dans Cloudflare KV. PUT exige la révision courante (409 « conflit » sinon).

La clé OPENAI_API_KEY est lue dans l'environnement ou dans le fichier `.env`
(ignoré par Git). Elle ne quitte jamais ce processus : le navigateur n'en
voit pas la couleur, et rien n'est loggé. Voir .env.example.

Vie privée (CLAUDE.md) : avant tout appel au cloud, `sanitiser_texte` applique
les règles d'anonymisation.json (identifiants, noms, adresses, dates de naissance,
établissements et montants), les mêmes que le navigateur et worker.js. Le navigateur envoie déjà un profil anonymisé (pourcentages, ratios) ;
ce filtre est une seconde ligne de défense.
"""

import http.client
import json
import mimetypes
import os
import posixpath
import re
import sys
import threading
import time
import unicodedata
import uuid
import urllib.error
import urllib.parse
import urllib.request
from collections import deque
from datetime import datetime, timezone
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

RACINE = Path(__file__).resolve().parent
HOTE = "127.0.0.1"
URL_OPENAI = "https://api.openai.com/v1/chat/completions"

# Routage multi-modèles : valeurs par défaut lues dans config-ia.json, source unique partagée avec worker.js.
CHEMIN_CONFIG_IA = RACINE / "config-ia.json"
try:
    CONFIG_IA = json.loads(CHEMIN_CONFIG_IA.read_text(encoding="utf-8"))
except (OSError, ValueError) as erreur:
    raise SystemExit(f"[plan-patrimoine] config-ia.json introuvable ou invalide ({CHEMIN_CONFIG_IA}) : {erreur}")
MODEL_FAST = CONFIG_IA["modeles"]["rapide"]      # chat général, synthèse, RAG
MODEL_REASONING = CONFIG_IA["modeles"]["raisonnement"]           # arbitrages patrimoniaux complexes (modèle phare : pool gratuit de 250 k tokens/jour)
# Mots-clés (normalisés : minuscules, sans accents ni tirets) qui déclenchent MODEL_REASONING.
# Consigne placée avant celle du client, qui n'est pas fiable (miroir de worker.js).
CADRE = CONFIG_IA["cadre"] + "\n\n"
MOTS_COMPLEXES = tuple(CONFIG_IA["motsComplexes"])
# Deux pools gratuits Data Sharing, comptés séparément (prompt + completion, raisonnement inclus) :
#   « rapide »      : modèles mini, 2,5 M tokens/jour → plafond de sécurité 2 350 000 (au-delà : refus 429, repli local côté client)
#   « raisonnement » : modèles phares (gpt-6.1-sol), 250 k tokens/jour → plafond 225 000 (au-delà : repli sur MODEL_FAST en effort « high »)
PLAFOND_RAPIDE = CONFIG_IA["plafonds"]["rapide"]
PLAFOND_RAISONNEMENT = CONFIG_IA["plafonds"]["raisonnement"]
ALERTE_RAPIDE = CONFIG_IA["alertes"]["rapide"]               # alerte de log du pool rapide (surcharge : OPENAI_DAILY_TOKEN_ALERT)
ALERTE_RAISONNEMENT = CONFIG_IA["alertes"]["raisonnement"]   # alerte de log du pool raisonnement
MAX_COMPLETION_RAISONNEMENT = CONFIG_IA["maxCompletion"]["raisonnement"]   # gpt-6.1-sol (et repli « high ») : reasoning_tokens + réponse + balises [[ACTION]] / [[SUGGESTION]]
MAX_COMPLETION_RAPIDE = CONFIG_IA["maxCompletion"]["rapide"]         # famille gpt-5 rapide (effort « low ») : même contrainte, plafond plus bas
LIBELLE_REPLI_ELEVE = "{} (raisonnement élevé · quota {} préservé)"
LIBELLE_REPLI_INDISPONIBLE = "{} (raisonnement élevé · {} indisponible)"
# Codes HTTP d'OpenAI pour lesquels un modèle de raisonnement refusé est remplacé par MODEL_FAST en effort « high » :
# 400 (paramètre ou streaming refusé), 403 (organisation non vérifiée), 404 (model_not_found, déprécié), 429 (limite du modèle).
# Pas 401 (clé invalide : MODEL_FAST échouerait aussi).
STATUTS_REPLI = tuple(CONFIG_IA["statutsRepli"])
EFFORT_RAPIDE = CONFIG_IA["efforts"]["rapide"]
EFFORT_RAISONNEMENT = CONFIG_IA["efforts"]["raisonnement"]
EFFORT_REPLI = CONFIG_IA["efforts"]["repli"]
# Réservation du quota avant chaque appel (voir majorant_tokens et Quota.reserver), comme worker.js.
RESERVATION = CONFIG_IA["reservation"]


# ---------------------------------------------------------------- configuration
def charger_env(chemin: Path) -> None:
    """Charge un fichier .env minimal (CLE=valeur) sans écraser l'environnement existant."""
    try:
        lignes = chemin.read_text(encoding="utf-8").splitlines()
    except OSError:
        return
    for ligne in lignes:
        ligne = ligne.strip()
        if not ligne or ligne.startswith("#") or "=" not in ligne:
            continue
        cle, valeur = ligne.split("=", 1)
        cle, valeur = cle.strip(), valeur.strip()
        if len(valeur) >= 2 and valeur[0] == valeur[-1] and valeur[0] in "\"'":
            valeur = valeur[1:-1]
        if cle and cle not in os.environ:
            os.environ[cle] = valeur


charger_env(RACINE / ".env")

CLE_VALIDE = re.compile(r"^sk-[A-Za-z0-9_\-]{20,}$")


def cle_openai() -> str | None:
    """Clé API valide, sinon None (le modèle `sk-...` de .env.example est refusé)."""
    cle = os.environ.get("OPENAI_API_KEY", "").strip()
    return cle if CLE_VALIDE.match(cle) else None


def modele_chat() -> str:
    return os.environ.get("OPENAI_MODEL_CHAT", "").strip() or MODEL_FAST


def modele_raisonnement() -> str | None:
    """Modèle de raisonnement (arbitrages complexes). Actif par défaut ;
    OPENAI_ENABLE_REASONING=0 sert de coupe-circuit (tout reste sur le modèle rapide)."""
    if os.environ.get("OPENAI_ENABLE_REASONING", "1").strip() == "0":
        return None
    return os.environ.get("OPENAI_MODEL_REASONING", "").strip() or MODEL_REASONING


def est_raisonnement(modele: str) -> bool:
    """Famille o, gpt-5… et gpt-6… : max_completion_tokens, pas de temperature, rôle « developer »."""
    return re.match(r"^(o\d|gpt-[5-9])", modele) is not None


def _entier_env(nom: str, defaut: int) -> int:
    try:
        return int(os.environ.get(nom, "").strip() or defaut)
    except ValueError:
        return defaut


def seuil_alerte() -> int:
    return _entier_env("OPENAI_DAILY_TOKEN_ALERT", ALERTE_RAPIDE)


def plafond_quota(pool: str) -> int:
    """Plafond de sécurité journalier (tokens) du pool « rapide » (2,5 M gratuits) ou « raisonnement » (250 k gratuits)."""
    if pool == "raisonnement":
        return _entier_env("OPENAI_QUOTA_RAISONNEMENT_MAX", PLAFOND_RAISONNEMENT)
    return _entier_env("OPENAI_QUOTA_RAPIDE_MAX", PLAFOND_RAPIDE)


def seuil_alerte_pool(pool: str) -> int:
    return _entier_env("OPENAI_DAILY_TOKEN_ALERT_REASONING", ALERTE_RAISONNEMENT) if pool == "raisonnement" else seuil_alerte()


def normaliser(texte: str) -> str:
    """Minuscules, sans accents, ponctuation et tirets remplacés par des espaces (« Nue-propriété » → « nue propriete »)."""
    sans_accents = "".join(c for c in unicodedata.normalize("NFD", texte.lower()) if unicodedata.category(c) != "Mn")
    return re.sub(r"[^a-z0-9]+", " ", sans_accents).strip()


RE_COMPLEXE = re.compile(
    r"(?<![a-z0-9])(?:" + "|".join(re.escape(normaliser(m)) for m in MOTS_COMPLEXES) + r")s?(?![a-z0-9])"
)


def question_complexe(texte: str) -> bool:
    """Le dernier message utilisateur contient-il un mot-clé d'arbitrage complexe (mot entier, pluriel toléré) ?"""
    return RE_COMPLEXE.search(normaliser(texte)) is not None


def choisir_modele(d: dict, tokens: dict | None = None) -> dict:
    """Routage selon la demande et les deux compteurs journaliers `tokens` = {"rapide": n, "raisonnement": m}.

      - question simple (ou coupe-circuit)                → MODEL_FAST, effort « low »          (pool rapide)
      - approfondi / mot-clé, pool raisonnement < 225 k   → MODEL_REASONING, effort « medium »  (pool raisonnement)
      - approfondi / mot-clé, pool raisonnement ≥ 225 k   → MODEL_FAST, effort « high » (libellé « quota … préservé »)
      - dès que le pool rapide atteint son plafond (2,35 M), tout appel au modèle rapide est refusé (429 quota_journalier) :
        au-delà des 2,5 M gratuits, OpenAI facturerait ; le client retombe sur le repli local.
    Retourne {"modele", "libelle", "pool", "effort", "max_completion"} ; `libelle` est affiché au client,
    `modele` part chez OpenAI."""
    tokens = tokens or {}
    rapide = modele_chat()
    demande = d.get("approfondi") is True or question_complexe(d.get("question", ""))
    lourd = modele_raisonnement()
    if demande and lourd and tokens.get("raisonnement", 0) < plafond_quota("raisonnement"):
        return {"modele": lourd, "libelle": lourd, "pool": "raisonnement", "effort": EFFORT_RAISONNEMENT,
                "max_completion": _entier_env("OPENAI_MAX_COMPLETION_TOKENS", MAX_COMPLETION_RAISONNEMENT)}
    if tokens.get("rapide", 0) >= plafond_quota("rapide"):
        raise ErreurAPI(429, "quota_journalier")
    if demande and lourd:  # quota du modèle phare épuisé : le modèle rapide prend le relais en effort élevé
        return {"modele": rapide, "libelle": LIBELLE_REPLI_ELEVE.format(rapide, lourd), "pool": "rapide", "effort": EFFORT_REPLI,
                "max_completion": _entier_env("OPENAI_MAX_COMPLETION_TOKENS", MAX_COMPLETION_RAISONNEMENT)}
    return {"modele": rapide, "libelle": rapide, "pool": "rapide", "effort": EFFORT_RAPIDE,
            "max_completion": _entier_env("OPENAI_MAX_COMPLETION_TOKENS_FAST", MAX_COMPLETION_RAPIDE)}


def choix_repli(choix: dict, statut: int, tokens: dict | None = None) -> dict | None:
    """Le modèle de raisonnement vient d'être refusé par OpenAI (`statut`) : MODEL_FAST en effort « high » prend le relais
    plutôt que d'abandonner en réponse locale. Aucun repli pour un modèle rapide, pour une clé refusée (401) ou si le
    plafond du pool rapide est atteint (le refus d'origine est alors renvoyé tel quel)."""
    if choix["pool"] != "raisonnement" or statut not in STATUTS_REPLI:
        return None
    if (tokens or {}).get("rapide", 0) >= plafond_quota("rapide"):
        return None
    rapide = modele_chat()
    return {"modele": rapide, "libelle": LIBELLE_REPLI_INDISPONIBLE.format(rapide, choix["modele"]), "pool": "rapide", "effort": EFFORT_REPLI,
            "max_completion": _entier_env("OPENAI_MAX_COMPLETION_TOKENS", MAX_COMPLETION_RAISONNEMENT)}


# Limites de taille (le navigateur n'envoie jamais rien de proche)
MAX_CORPS = 64 * 1024
MAX_SYSTEME = 24_000
MAX_PROFIL = 4_000
MAX_MESSAGES = 20
MAX_TOTAL_MESSAGES = 12_000
MAX_REQUETES_PAR_MINUTE = 30


# ---------------------------------------------------------------- anonymisation
# Règles lues dans anonymisation.json, source unique partagée avec anonymisation.js (navigateur et worker.js).
# Ce moteur est le portage exact de anonymiser() : test_anonymisation.mjs vérifie la concordance sur le corpus.
CHEMIN_ANONYMISATION = RACINE / "anonymisation.json"
try:
    REGLES_ANONYMISATION = json.loads(CHEMIN_ANONYMISATION.read_text(encoding="utf-8"))
except (OSError, ValueError) as erreur:
    raise SystemExit(f"[plan-patrimoine] anonymisation.json introuvable ou invalide ({CHEMIN_ANONYMISATION}) : {erreur}")
_PRIVE = re.compile("[\ue000-\uf8ff]")


def _motif_liste(termes: list, bordure: str) -> str:
    """Liste de termes → motif alterné, du plus long au plus court, apostrophes droite et courbe confondues."""
    alternatives = [re.sub(r"[.*+?^${}()|\[\]\\]", lambda m: "\\" + m.group(0), t).replace("’", "'").replace("'", "['’]")
                    for t in sorted(termes, key=len, reverse=True)]
    return f"(?<![{bordure}])(?:{'|'.join(alternatives)})(?![{bordure}])"


def compiler_regles(R: dict) -> dict:
    def compiler(r: dict) -> dict:
        motif = _motif_liste(R[r["liste"]], R["bordureListe"]) if r.get("liste") else r["motif"]
        return {**r, "re": re.compile(motif, re.IGNORECASE if r.get("i") else 0)}
    return {cle: [compiler(r) for r in R[cle]] for cle in ("avant", "exceptions", "apres")}


REGLES_COMPILEES = compiler_regles(REGLES_ANONYMISATION)

_ESPACE, _NOMBRE_MAX = "[ \u00a0\u202f\u2011-]+", 10 ** 12


def _motif_lettres(R: dict) -> str:
    """Portage de motifLettres (anonymisation.js)."""
    L, mots = R["bordureListe"], "|".join(sorted(R["nombres"], key=len, reverse=True))
    nombre = f"(?:(?:{mots})(?![{L}])|[0-9]{{1,3}}(?={_ESPACE}(?:mille|millions?|milliards?)(?![{L}])))"
    return (f"(?<![{L}])(?<![0-9][.,])({nombre}(?:{_ESPACE}(?:et{_ESPACE})?{nombre})*)(?:({_ESPACE}et{_ESPACE}demie?)?"
            f"(?:{_ESPACE}(?:d['’][ ]?|de{_ESPACE})?)?(euros?|€|balles)(?![{L}]))?")


_RE_LETTRES = re.compile(_motif_lettres(REGLES_ANONYMISATION), re.IGNORECASE)
_NOMBRES = REGLES_ANONYMISATION["nombres"]


def chiffrer_lettres(texte: str) -> str:
    """« trois cent mille euros » → « 300000 euros », « trois cent mille » → « 300000 » : portage exact de chiffrerLettres (anonymisation.js)."""
    def convertir(m: re.Match) -> str:
        mots = [x for x in re.split("[ \u00a0\u202f\u2011-]+", m.group(1).lower()) if x != "et"]
        if (len(mots) == 1 and _NOMBRES.get(mots[0]) == 1 and not m.group(2)) or mots[0] in ("million", "millions", "milliard", "milliards"):
            return m.group(0)
        if not m.group(3) and not (len(mots) > 1 and any(_NOMBRES.get(x, 0) >= 1000 for x in mots)):
            return m.group(0)  # sans unité : seulement à partir de mille
        total, cours, rang, avant = 0, 0, 1, 0
        for mot in mots:
            v = _NOMBRES[mot] if mot in _NOMBRES else int(mot)
            if v == 100:
                cours = (cours or 1) * 100
            elif v >= 1000:
                total, cours, rang = total + (cours or 1) * v, 0, v
            else:
                cours += 76 if v == 20 and avant == 4 else v  # quatre-vingt
            avant, total, cours = v, min(total, _NOMBRE_MAX), min(cours, _NOMBRE_MAX)
        return f"{min(total + cours + (rang // 2 if m.group(2) else 0), _NOMBRE_MAX)}" + (" euros" if m.group(3) else "")
    return _RE_LETTRES.sub(convertir, texte)


def sanitiser_texte(texte: str, strict: bool = True) -> tuple[str, int]:
    """Masque les données personnelles. `strict` ajoute noms, adresses, dates, établissements et montants
    (contenu saisi par l'utilisateur ou profil) ; le prompt système public ne perd que les identifiants."""
    t, n = _PRIVE.sub("", str(texte)), 0
    if strict:
        t = chiffrer_lettres(t)

    def appliquer(r: dict) -> None:
        nonlocal t, n
        if r.get("strict") and not strict:
            return

        def remplacer(m: re.Match) -> str:
            nonlocal n
            n += 1
            return ((m.group(1) or "") if m.re.groups else "") + r["remplacement"]
        t = r["re"].sub(remplacer, t)

    for r in REGLES_COMPILEES["avant"]:
        appliquer(r)
    gardes: list[str] = []

    def garder(m: re.Match) -> str:
        gardes.append(m.group(0))
        return chr(0xE000 + len(gardes) - 1)
    for ex in REGLES_COMPILEES["exceptions"]:
        t = ex["re"].sub(garder, t)
    for r in REGLES_COMPILEES["apres"]:
        appliquer(r)
    t = _PRIVE.sub(lambda m: gardes[ord(m.group(0)) - 0xE000] if ord(m.group(0)) - 0xE000 < len(gardes) else "", t)
    return t, n


def corps_erreur_openai(e: urllib.error.HTTPError, limite: int = 2000) -> str:
    """Corps JSON exact de l'erreur OpenAI (diagnostic 400/401/404/429…), sur une ligne, tronqué, clés masquées.
    N'est écrit que dans la console du serveur local, jamais renvoyé au navigateur."""
    try:
        brut = e.read(4 * limite).decode("utf-8", "replace")
    except (OSError, http.client.HTTPException):
        return "(corps illisible)"
    brut = re.sub(r"sk-[A-Za-z0-9*_\-.]{4,}", "sk-…", re.sub(r"\s+", " ", brut).strip())  # OpenAI masque déjà la clé ; ceinture et bretelles
    return (brut[:limite] + "…") if len(brut) > limite else (brut or "(corps vide)")


DEVISES_BCE = ("USD", "CAD", "CHF", "GBP")
URL_BCE = "https://www.ecb.europa.eu/stats/eurofxref/eurofxref-daily.xml"
TTL_TAUX = 6 * 3600
_cache_taux: dict = {"t": 0.0, "donnees": None}
_verrou_taux = threading.Lock()


def analyser_taux_bce(xml: str) -> dict | None:
    """Extrait date et taux (1 EUR = x devise) du XML quotidien de la BCE ; None si invalide."""
    if not isinstance(xml, str):
        return None
    d = re.search(r"""\btime\s*=\s*['"](\d{4})-(\d{2})-(\d{2})['"]""", xml)
    if not d:
        return None
    try:
        datetime(int(d.group(1)), int(d.group(2)), int(d.group(3)))
    except ValueError:
        return None
    taux = {}
    for devise, brut in re.findall(r"""<Cube\s+currency\s*=\s*['"]([A-Z]{3})['"]\s+rate\s*=\s*['"]([^'"]*)['"]\s*/?>""", xml):
        try:
            v = float(brut)
        except ValueError:
            continue
        if devise in DEVISES_BCE and v == v and 0 < v < float("inf"):
            taux[devise] = v
    if not taux:
        return None
    return {"date": "-".join(d.groups()), "source": "BCE", "base": "EUR", "taux": taux}


def taux_bce() -> dict | None:
    """Taux du jour avec cache de 6 h ; en cas d'échec amont, réutilise le dernier succès."""
    with _verrou_taux:
        if _cache_taux["donnees"] and time.time() - _cache_taux["t"] < TTL_TAUX:
            return _cache_taux["donnees"]
        try:
            req = urllib.request.Request(URL_BCE, headers={"User-Agent": "PlanPatrimoine/1.0"})
            with urllib.request.urlopen(req, timeout=5) as rep:
                donnees = analyser_taux_bce(rep.read(200_000).decode("utf-8", "replace"))
        except Exception:
            donnees = None
        if donnees:
            _cache_taux["t"], _cache_taux["donnees"] = time.time(), donnees
        return _cache_taux["donnees"]


class ErreurAPI(Exception):
    def __init__(self, statut: int, code: str):
        super().__init__(code)
        self.statut = statut
        self.code = code


def valider_requete(payload) -> dict:
    """Ne garde que les champs attendus, borne les tailles, anonymise."""
    if not isinstance(payload, dict):
        raise ErreurAPI(400, "requete_invalide")
    systeme = payload.get("systeme", "")
    profil = payload.get("profil", "")
    messages = payload.get("messages")
    if not isinstance(systeme, str) or not isinstance(profil, str) or not isinstance(messages, list):
        raise ErreurAPI(400, "requete_invalide")
    if len(systeme) > MAX_SYSTEME or len(profil) > MAX_PROFIL:
        raise ErreurAPI(413, "trop_long")
    if not 1 <= len(messages) <= MAX_MESSAGES:
        raise ErreurAPI(400, "requete_invalide")

    masques = 0
    systeme, k = sanitiser_texte(systeme, strict=False)
    masques += k
    profil, k = sanitiser_texte(profil, strict=True)
    masques += k

    propres, total = [], 0
    for m in messages:
        if not isinstance(m, dict) or m.get("role") not in ("user", "assistant") or not isinstance(m.get("content"), str):
            raise ErreurAPI(400, "requete_invalide")
        total += len(m["content"])
        texte, k = sanitiser_texte(m["content"], strict=True)
        masques += k
        propres.append({"role": m["role"], "content": texte})
    if total > MAX_TOTAL_MESSAGES:
        raise ErreurAPI(413, "trop_long")
    if propres[-1]["role"] != "user":
        raise ErreurAPI(400, "requete_invalide")
    return {
        "systeme": systeme,
        "profil": profil,
        "messages": propres,
        # « Analyse approfondie » (toggle du chat) ; l'ancien champ `raisonnement` reste accepté comme alias.
        "approfondi": payload.get("modeApprofondi") is True or payload.get("raisonnement") is True,
        "question": propres[-1]["content"],
        # Flux SSE seulement si le client le demande (stream: true) ; sinon réponse JSON classique.
        "stream": payload.get("stream") is True,
        "masques": masques,
    }


def corps_openai(d: dict, choix: dict | None = None) -> tuple[dict, str]:
    """Construit la requête OpenAI. Règles par famille de modèle (CLAUDE.md) :
      - gpt-6… et famille o (MODEL_REASONING) : rôle « developer », pas de temperature, reasoning_effort « medium »,
        max_completion_tokens 2500 (reasoning_tokens + réponse finale + balises) ;
      - gpt-5… rapide : mêmes règles de paramètres (temperature et max_tokens y sont refusés), effort « low »
        et 1500 tokens — ou « high » et 2500 quand il remplace gpt-6.1-sol (quota phare épuisé) ;
      - modèles classiques (gpt-4…) : rôle « system », temperature 0.2, max_tokens 800."""
    choix = choix or choisir_modele(d)
    modele = choix["modele"]
    raisonne = est_raisonnement(modele)
    consigne = CADRE + d["systeme"]
    if d["profil"]:
        consigne += "\n\nPROFIL DE L'UTILISATEUR (anonymisé) :\n" + d["profil"]
    corps = {
        "model": modele,
        "messages": [{"role": "developer" if raisonne else "system", "content": consigne}] + d["messages"],
        "stream": d["stream"],
    }
    if raisonne:
        # Les jetons de raisonnement comptent dans ce plafond : marge nécessaire. Jamais de temperature.
        corps["reasoning_effort"] = choix["effort"]
        corps["max_completion_tokens"] = choix["max_completion"]
    else:
        corps["temperature"] = 0.2
        corps["max_tokens"] = 800  # marge pour les balises [[ACTION:…]] et [[SUGGESTION:…]]
    if d["stream"]:
        corps["stream_options"] = {"include_usage": True}
    return corps, modele


# ---------------------------------------------------------------- quota journalier
POOLS = ("rapide", "raisonnement")


def tokens_de(usage: dict) -> int:
    """Usage OpenAI : prompt + completion (raisonnement inclus)."""
    return int(usage.get("prompt_tokens", 0) or 0) + int(usage.get("completion_tokens", 0) or 0)


def majorant_tokens(d: dict, max_completion: int) -> int:
    """Majorant prudent réservé avant l'appel (miroir de majorantTokens de worker.js) : entrée estimée (octets UTF-8
    ÷ octetsParToken, plus un forfait par message, prompt système et profil compris) + `max_completion`."""
    def octets(t: str) -> int:
        return len((t or "").encode("utf-8", "surrogatepass"))  # surrogate isolé : 3 octets, comme le caractère de remplacement en JS
    total = octets(CADRE) + octets(d.get("systeme", "")) + octets(d.get("profil", "")) + sum(octets(m["content"]) for m in d["messages"])
    return -(-total // RESERVATION["octetsParToken"]) + RESERVATION["tokensParMessage"] * (len(d["messages"]) + 2) + max_completion


class Quota:
    """Tokens consommés par jour UTC (prompt + completion, raisonnement inclus), un compteur par pool gratuit
    (« rapide » : modèles mini ; « raisonnement » : modèles phares). Alerte de log au seuil de chaque pool.

    Chaque appel réserve d'abord un majorant (`reserver`) : refusé si consommé + réservé + majorant dépasse le plafond
    du pool ; `solder` le régularise au réel, `liberer` le retire sans rien compter. Une réservation expirée compte
    pour son majorant. Les réservations vivent en mémoire seulement : un arrêt du serveur les efface."""

    def __init__(self, fichier: Path):
        self.fichier = fichier
        self.verrou = threading.Lock()
        self.jour, self.tokens, self.alertes = self._lire()
        self.reservations: dict[str, dict] = {}
        self.maintenant = time.time

    @staticmethod
    def _aujourdhui() -> str:
        return datetime.now(timezone.utc).strftime("%Y-%m-%d")

    def _vide(self):
        return self._aujourdhui(), {p: 0 for p in POOLS}, {p: False for p in POOLS}

    def _lire(self):
        jour, tokens, alertes = self._vide()
        try:
            d = json.loads(self.fichier.read_text(encoding="utf-8"))
            if d.get("jour") == jour:
                brut = d.get("tokens", 0)
                if isinstance(brut, dict):
                    for p in POOLS:
                        tokens[p] = int(brut.get(p, 0) or 0)
                        alertes[p] = bool((d.get("alertes") or {}).get(p, False))
                else:  # ancien format : un seul compteur, attribué au pool rapide
                    tokens["rapide"], alertes["rapide"] = int(brut or 0), bool(d.get("alerte", False))
        except (OSError, ValueError, TypeError):
            pass
        return jour, tokens, alertes

    def _ecrire(self) -> None:
        try:
            self.fichier.write_text(json.dumps({"jour": self.jour, "tokens": self.tokens, "alertes": self.alertes}), encoding="utf-8")
        except OSError:
            pass

    def _crediter(self, pool: str, n: int) -> None:
        """À appeler sous le verrou."""
        self.tokens[pool] = self.tokens.get(pool, 0) + n
        seuil = seuil_alerte_pool(pool)
        if self.tokens[pool] >= seuil and not self.alertes.get(pool):
            self.alertes[pool] = True
            sys.stderr.write(f"[plan-patrimoine] ALERTE QUOTA ({pool}) : {self.tokens[pool]} tokens aujourd'hui (seuil {seuil}).\n")
        self._ecrire()

    def _roulement(self) -> None:
        """À appeler sous le verrou. Minuit UTC passé : les compteurs repartent de zéro (les réservations en vol sont
        gardées et soldées le nouveau jour). Réservations expirées : comptées à leur majorant."""
        if self.jour != self._aujourdhui():
            self.jour, self.tokens, self.alertes = self._vide()
        t = self.maintenant()
        for ident in [i for i, r in self.reservations.items() if r["expire"] <= t]:
            r = self.reservations.pop(ident)
            self._crediter(r["pool"], r["tokens"])

    def tokens_du_jour(self, pool: str | None = None):
        """Tokens du pool demandé aujourd'hui (UTC) ; sans argument : {"rapide": n, "raisonnement": m}."""
        with self.verrou:
            self._roulement()
            return dict(self.tokens) if pool is None else self.tokens.get(pool, 0)

    def _reserves(self) -> dict:
        t = {p: 0 for p in POOLS}
        for r in self.reservations.values():
            t[r["pool"]] += r["tokens"]
        return t

    def reserves(self) -> dict:
        """Tokens réservés et non encore soldés, par pool."""
        with self.verrou:
            self._roulement()
            return self._reserves()

    def charge_du_jour(self) -> dict:
        """Consommé + réservé, par pool : ce que voit le routage."""
        with self.verrou:
            self._roulement()
            r = self._reserves()
            return {p: self.tokens.get(p, 0) + r[p] for p in POOLS}

    def reserver(self, pool: str, n: int) -> str | None:
        """Réserve `n` tokens si consommé + réservé + n ≤ plafond du pool ; retourne l'identifiant, ou None si refusé."""
        with self.verrou:
            self._roulement()
            if self.tokens.get(pool, 0) + self._reserves()[pool] + n > plafond_quota(pool):
                return None
            ident = uuid.uuid4().hex
            self.reservations[ident] = {"pool": pool, "tokens": n, "expire": self.maintenant() + RESERVATION["expirationSecondes"]}
            return ident

    def solder(self, ident: str | None, reel: int) -> None:
        """Solde la réservation : `reel` tokens comptés. Identifiant inconnu (déjà soldée ou expirée) : ignoré."""
        with self.verrou:
            self._roulement()
            r = self.reservations.pop(ident, None) if ident else None
            if r and reel > 0:
                self._crediter(r["pool"], reel)

    def liberer(self, ident: str | None) -> None:
        self.solder(ident, 0)

    def ajouter(self, usage: dict | None, pool: str = "rapide") -> None:
        if not usage:
            return
        with self.verrou:
            self._roulement()
            self._crediter(pool, tokens_de(usage))


QUOTA = Quota(RACINE / ".quota-tokens.json")
_RECENTES: deque = deque()
_VERROU_RATE = threading.Lock()


def limite_atteinte() -> bool:
    maintenant = time.monotonic()
    with _VERROU_RATE:
        while _RECENTES and maintenant - _RECENTES[0] > 60:
            _RECENTES.popleft()
        if len(_RECENTES) >= MAX_REQUETES_PAR_MINUTE:
            return True
        _RECENTES.append(maintenant)
        return False


# ---------------------------------------------------------------- synchronisation chiffrée (stockage de développement)
# Le serveur ne voit qu'une enveloppe opaque chiffrée dans le navigateur (voir sync.js) : il ne peut pas la lire.
# En production, c'est worker.js + Cloudflare KV qui joue ce rôle ; ici, un fichier par identifiant dans .sync_local/
# (dossier caché : jamais servi par ce serveur, ignoré par Git).
DOSSIER_SYNC = RACINE / ".sync_local"
RE_ID_SYNC = re.compile(r"^[A-Za-z0-9_-]{43}$")
RE_B64URL = re.compile(r"^[A-Za-z0-9_-]+$")
MAX_SYNC = 256 * 1024
_VERROU_SYNC = threading.Lock()


def valider_enveloppe_sync(e) -> tuple[dict, int]:
    """Valide l'enveloppe reçue ; ne conserve que les champs attendus. Retourne (enveloppe, révision de départ)."""
    def entier(x) -> bool:
        return isinstance(x, int) and not isinstance(x, bool)
    ok = (
        isinstance(e, dict) and e.get("v") == 1 and e.get("kdf") == "PBKDF2-SHA256"
        and entier(e.get("iter")) and 100_000 <= e["iter"] <= 1_000_000
        and entier(e.get("rev")) and 1 <= e["rev"] < 10**9
        and entier(e.get("base")) and e["base"] == e["rev"] - 1
    )
    if ok:
        for cle, mini, maxi in (("sel", 16, 64), ("iv", 16, 16), ("ct", 22, MAX_SYNC)):
            v = e.get(cle)
            if not (isinstance(v, str) and mini <= len(v) <= maxi and RE_B64URL.match(v)):
                ok = False
    if not ok:
        raise ErreurAPI(400, "enveloppe_invalide")
    return {k: e[k] for k in ("v", "rev", "kdf", "iter", "sel", "iv", "ct")}, e["base"]


def _fichier_sync(id_sync: str) -> Path:
    if not RE_ID_SYNC.match(id_sync):  # empêche toute traversée de dossier
        raise ErreurAPI(400, "identifiant_invalide")
    return DOSSIER_SYNC / f"{id_sync}.json"


def lire_sync(id_sync: str) -> str | None:
    try:
        return _fichier_sync(id_sync).read_text(encoding="utf-8")
    except FileNotFoundError:
        return None


def ecrire_sync(id_sync: str, enveloppe: dict, base: int) -> tuple[bool, int]:
    """Écriture avec verrou optimiste. Retourne (acceptée, révision courante)."""
    fichier = _fichier_sync(id_sync)
    with _VERROU_SYNC:
        actuel = lire_sync(id_sync)
        rev = 0
        if actuel is not None:
            try:
                rev = int(json.loads(actuel).get("rev") or 0)
            except (ValueError, AttributeError):
                rev = 0
        if rev != base:
            return False, rev
        DOSSIER_SYNC.mkdir(mode=0o700, exist_ok=True)
        tmp = fichier.with_suffix(".tmp")
        tmp.write_text(json.dumps(enveloppe), encoding="utf-8")
        os.replace(tmp, fichier)  # écriture atomique
        return True, enveloppe["rev"]


def effacer_sync(id_sync: str) -> None:
    with _VERROU_SYNC:
        try:
            _fichier_sync(id_sync).unlink()
        except FileNotFoundError:
            pass


# ---------------------------------------------------------------- serveur HTTP
# Les modules ES exigent un type MIME JavaScript valide.
mimetypes.add_type("text/javascript", ".js")
mimetypes.add_type("image/svg+xml", ".svg")

# Liste blanche : le serveur local ne sert que ce que la production publie et que l'application charge.
# Le shell est lu dans service-worker.js (source unique), jamais recopié ici.
def lire_shell(chemin: Path) -> frozenset[str]:
    try:
        bloc = re.search(r"const SHELL\s*=\s*\[(.*?)\];", chemin.read_text(encoding="utf-8"), re.S)
    except OSError as erreur:
        raise SystemExit(f"[plan-patrimoine] service-worker.js illisible ({chemin}) : {erreur}")
    entrees = re.findall(r'"([^"]+)"', bloc.group(1)) if bloc else []
    if "index.html" not in entrees:
        raise SystemExit(f"[plan-patrimoine] tableau SHELL introuvable dans {chemin}")
    return frozenset(e.removeprefix("./") for e in entrees)


# En-têtes de sécurité : _headers est la source unique (Cloudflare l'applique en production), jamais recopié ici.
# Règles de Cloudflare reproduites : une ligne non indentée est un motif de chemin (« * » = n'importe quelle suite, « / » compris),
# les lignes indentées « Nom: valeur » en dépendent, « # » commence un commentaire. TOUTES les règles qui correspondent
# s'appliquent, dans l'ordre du fichier (pas de « la plus précise gagne ») ; si un même en-tête est posé par plusieurs règles,
# les valeurs sont jointes par « , ». Les réponses de /api/* n'en sont pas concernées (elles portent leurs propres en-têtes).
def lire_entetes(chemin: Path) -> list[tuple[re.Pattern, list[tuple[str, str]]]]:
    try:
        lignes = chemin.read_text(encoding="utf-8").splitlines()
    except OSError as erreur:
        raise SystemExit(f"[plan-patrimoine] _headers illisible ({chemin}) : {erreur}")
    regles: list[tuple[re.Pattern, list[tuple[str, str]]]] = []
    for ligne in lignes:
        if not ligne.strip() or ligne.lstrip().startswith("#"):
            continue
        if not ligne[0].isspace():
            motif = ".*".join(re.escape(p) for p in ligne.strip().split("*"))
            regles.append((re.compile(motif), []))
        elif regles and ":" in ligne:
            nom, valeur = ligne.split(":", 1)
            regles[-1][1].append((nom.strip(), valeur.strip()))
    if not any(nom.lower() == "content-security-policy" for _, hs in regles for nom, _ in hs):
        raise SystemExit(f"[plan-patrimoine] aucune Content-Security-Policy dans {chemin}")
    return regles


def entetes_pour(chemin: str, regles) -> dict[str, str]:
    """En-têtes de _headers applicables à un chemin (sans requête ni fragment), valeurs jointes par « , »."""
    fusion: dict[str, str] = {}
    for motif, entetes in regles:
        if motif.fullmatch(chemin):
            for nom, valeur in entetes:
                cle = nom.title()
                fusion[cle] = f"{fusion[cle]}, {valeur}" if cle in fusion else valeur
    return fusion


ENTETES = lire_entetes(RACINE / "_headers")
PUBLICS = lire_shell(RACINE / "service-worker.js")      # "" = racine du site (« ./ »)
PUBLICS_EN_PLUS = frozenset({"service-worker.js"})      # enregistré par app.js, hors pré-cache
PREFIXES_PUBLICS = ("icons/", "vendor/")
MOTIF_DVF = re.compile(r"dvf/[A-Za-z0-9_-]+\.json")
MOTIF_HOTE = re.compile(r"(?P<hote>\[[0-9a-f:.]+\]|[a-z0-9.-]+)(?::\d{1,5})?")


def chemin_public(brut: str) -> str | None:
    """Chemin relatif décodé et normalisé de la ressource demandée, ou None si elle n'est pas publique.

    Le contrôle porte sur le chemin APRÈS décodage URL (« /%2Eenv » est « /.env »), comme le lira le système de fichiers.
    """
    chemin = brut.split("?", 1)[0].split("#", 1)[0]
    try:
        decode = urllib.parse.unquote(chemin, errors="strict")
    except UnicodeDecodeError:
        return None
    if "\\" in decode or "\x00" in decode or "%" in decode:  # barre inverse, octet nul, double encodage
        return None
    relatif = posixpath.normpath(decode.lstrip("/"))
    if relatif == ".":
        relatif = ""
    if relatif.startswith("../") or relatif == ".." or any(p.startswith(".") for p in relatif.split("/") if p):
        return None
    racine = RACINE.resolve()
    if not (racine / relatif).resolve().is_relative_to(racine):  # lien symbolique qui sortirait du dépôt
        return None
    if relatif in PUBLICS or relatif in PUBLICS_EN_PLUS or MOTIF_DVF.fullmatch(relatif):
        return relatif
    if relatif.startswith(PREFIXES_PUBLICS) and (racine / relatif).is_file():  # jamais de listage de dossier
        return relatif
    return None


def hote_local(valeur: str | None) -> bool:
    """Vrai pour localhost, 127.0.0.1, [::1] et *.localhost, avec ou sans port (parade au DNS rebinding)."""
    m = MOTIF_HOTE.fullmatch((valeur or "").strip().lower())
    if not m:
        return False
    hote = m.group("hote")
    return hote in ("localhost", "127.0.0.1", "[::1]") or (hote.endswith(".localhost") and hote != ".localhost")


class Handler(SimpleHTTPRequestHandler):
    def __init__(self, *args, **kwargs):
        super().__init__(*args, directory=str(RACINE), **kwargs)

    # -- utilitaires
    def _chemin(self) -> str:
        return self.path.split("?", 1)[0]

    def _chemin_interdit(self) -> bool:
        return chemin_public(self.path) is None

    def translate_path(self, path: str) -> str:
        # Le fichier servi est exactement celui que chemin_public a validé (même décodage, même normalisation).
        relatif = chemin_public(path)
        return str(RACINE / relatif) if relatif is not None else str(RACINE / "__introuvable__")

    def parse_request(self) -> bool:
        """Contrôle du Host pour TOUTES les requêtes, avant tout routage (fichiers statiques compris)."""
        if not super().parse_request():
            return False
        if hote_local(self.headers.get("Host")):
            return True
        self.close_connection = True
        if self._chemin().startswith("/api/"):
            self._json(403, {"erreur": "origine_refusee"})
        else:
            self.send_error(403, "Hôte refusé")
        return False

    def _json(self, statut: int, objet: dict, modele: str | None = None) -> None:
        corps = json.dumps(objet, ensure_ascii=False).encode("utf-8")
        self.send_response(statut)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Content-Length", str(len(corps)))
        if modele:
            self.send_header("X-Model-Used", modele)
        self.end_headers()
        self.wfile.write(corps)

    def _origine_ok(self) -> bool:
        """Refuse tout appel venant d'un autre site (la clé ne doit servir qu'à cette page)."""
        if not hote_local(self.headers.get("Host")):
            return False
        origine = self.headers.get("Origin")
        if origine is None:
            return True
        m = re.fullmatch(r"https?://([^/]+)", origine)
        return m is not None and hote_local(m.group(1))

    def _evenement(self, objet: dict) -> bool:
        try:
            self.wfile.write(b"data: " + json.dumps(objet, ensure_ascii=False).encode("utf-8") + b"\n\n")
            self.wfile.flush()
            return True
        except (BrokenPipeError, ConnectionResetError):
            return False

    # -- synchronisation chiffrée : GET / PUT / DELETE /api/sync/<id>
    def _sync(self, methode: str) -> None:
        try:
            if not self._origine_ok():
                raise ErreurAPI(403, "origine_refusee")
            id_sync = self._chemin()[len("/api/sync/"):]
            _fichier_sync(id_sync)  # valide l'identifiant (400 sinon)
            if methode == "GET":
                brut = lire_sync(id_sync)
                if brut is None:
                    raise ErreurAPI(404, "introuvable")
                corps = brut.encode("utf-8")
                self.send_response(200)
                self.send_header("Content-Type", "application/json; charset=utf-8")
                self.send_header("Content-Length", str(len(corps)))
                self.end_headers()
                self.wfile.write(corps)
            elif methode == "DELETE":
                effacer_sync(id_sync)
                self._json(200, {"ok": True})
            else:
                try:
                    longueur = int(self.headers.get("Content-Length", "0"))
                except ValueError:
                    longueur = -1
                if longueur < 0:
                    raise ErreurAPI(400, "requete_invalide")
                if longueur > MAX_SYNC + 1024:
                    raise ErreurAPI(413, "taille_excessive")
                try:
                    corps = json.loads(self.rfile.read(longueur).decode("utf-8"))
                except (ValueError, UnicodeDecodeError):
                    raise ErreurAPI(400, "json_invalide")
                enveloppe, base = valider_enveloppe_sync(corps)
                acceptee, rev = ecrire_sync(id_sync, enveloppe, base)
                if not acceptee:
                    self._json(409, {"erreur": "conflit", "rev": rev})
                else:
                    self._json(200, {"ok": True, "rev": rev})
        except ErreurAPI as e:
            self._json(e.statut, {"erreur": e.code})
        except (BrokenPipeError, ConnectionResetError):
            pass
        except OSError as e:  # disque : jamais de détail (chemin) vers le navigateur
            sys.stderr.write(f"[plan-patrimoine] erreur de stockage sync : {type(e).__name__}\n")
            self._json(500, {"erreur": "interne"})

    def do_PUT(self):
        if self._chemin().startswith("/api/sync/"):
            self._sync("PUT")
        else:
            self.send_error(404, "Introuvable")

    def do_DELETE(self):
        if self._chemin().startswith("/api/sync/"):
            self._sync("DELETE")
        else:
            self.send_error(404, "Introuvable")

    # -- routes
    def do_GET(self):
        if self._chemin().startswith("/api/sync/"):
            self._sync("GET")
            return
        if self._chemin() == "/api/statut":
            if not self._origine_ok():
                self._json(403, {"erreur": "origine_refusee"})
                return
            self._json(200, {"actif": cle_openai() is not None, "modele": modele_chat()})
            return
        if self._chemin() == "/api/taux":
            donnees = taux_bce()
            if donnees is None:
                self._json(502, {"erreur": "taux indisponibles"})
                return
            corps = json.dumps(donnees).encode("utf-8")
            self.send_response(200)
            self.send_header("Content-Type", "application/json; charset=utf-8")
            self.send_header("Cache-Control", "public, max-age=21600")
            self.send_header("Content-Length", str(len(corps)))
            self.end_headers()
            self.wfile.write(corps)
            return
        if self._chemin().startswith("/api/") or self._chemin_interdit():
            self.send_error(404, "Introuvable")
            return
        super().do_GET()

    def do_HEAD(self):
        if self._chemin_interdit() or self._chemin().startswith("/api/"):
            self.send_error(404, "Introuvable")
            return
        super().do_HEAD()

    def do_POST(self):
        if self._chemin() == "/api/taux":
            self._json(405, {"erreur": "methode_non_autorisee"})
            return
        if self._chemin() != "/api/chat":
            self.send_error(404, "Introuvable")
            return
        self._flux_ouvert = False  # vrai dès que les en-têtes SSE sont partis : plus de réponse JSON possible
        try:
            self._chat()
        except ErreurAPI as e:
            if self._flux_ouvert:
                self._evenement({"erreur": e.code})
            else:
                self._json(e.statut, {"erreur": e.code})
        except (BrokenPipeError, ConnectionResetError):
            pass
        except Exception as e:  # ne jamais laisser fuiter de détails (ni la clé) au navigateur
            sys.stderr.write(f"[plan-patrimoine] erreur inattendue : {type(e).__name__}\n")
            try:
                if self._flux_ouvert:
                    self._evenement({"erreur": "flux"})
                else:
                    self._json(500, {"erreur": "interne"})
            except OSError:
                pass

    def _chat(self) -> None:
        if not self._origine_ok():
            raise ErreurAPI(403, "origine_refusee")
        if not self.headers.get("Content-Type", "").lower().startswith("application/json"):
            raise ErreurAPI(415, "json_attendu")
        try:
            longueur = int(self.headers.get("Content-Length", "0"))
        except ValueError:
            raise ErreurAPI(400, "requete_invalide")
        if longueur <= 0 or longueur > MAX_CORPS:
            raise ErreurAPI(413, "trop_long")
        try:
            payload = json.loads(self.rfile.read(longueur).decode("utf-8"))
        except (ValueError, UnicodeDecodeError):
            raise ErreurAPI(400, "requete_invalide")

        cle = cle_openai()
        if cle is None:
            raise ErreurAPI(503, "no_key")
        donnees = valider_requete(payload)
        if limite_atteinte():
            raise ErreurAPI(429, "trop_de_requetes")

        # Réservation atomique avant l'appel : consommé + réservé + majorant ≤ plafond, même pour des requêtes simultanées.
        charge = QUOTA.charge_du_jour()
        choix = choisir_modele(donnees, charge)  # peut refuser (429 quota_journalier) : plafond du pool rapide
        majorant = majorant_tokens(donnees, choix["max_completion"])
        resa = QUOTA.reserver(choix["pool"], majorant)
        if resa is None and choix["pool"] == "raisonnement":  # le majorant ne tient plus dans le pool gpt-6.1-sol : modèle rapide en effort « high »
            choix = choisir_modele(donnees, {**charge, "raisonnement": float("inf")})
            majorant = majorant_tokens(donnees, choix["max_completion"])
            resa = QUOTA.reserver(choix["pool"], majorant)
        if resa is None:
            raise ErreurAPI(429, "quota_journalier")

        entetes = {"Authorization": f"Bearer {cle}", "Content-Type": "application/json"}
        try:
            for tentative in (1, 2):  # 2e tentative seulement si le modèle de raisonnement est refusé (voir choix_repli)
                corps, modele = corps_openai(donnees, choix)
                libelle = choix["libelle"]  # affiché au client (peut préciser « quota gpt-6.1-sol préservé » ou « gpt-6.1-sol indisponible »)
                requete = urllib.request.Request(URL_OPENAI, data=json.dumps(corps).encode("utf-8"), headers=entetes, method="POST")
                try:
                    reponse = urllib.request.urlopen(requete, timeout=60)
                    break
                except urllib.error.HTTPError as e:
                    sys.stderr.write(f"[plan-patrimoine] OpenAI a répondu {e.code} (modèle {modele}) : {corps_erreur_openai(e)}\n")
                    QUOTA.liberer(resa)  # requête refusée : rien de consommé
                    resa = None
                    repli = choix_repli(choix, e.code, QUOTA.charge_du_jour()) if tentative == 1 else None
                    if repli is not None:
                        majorant = majorant_tokens(donnees, repli["max_completion"])
                        resa = QUOTA.reserver(repli["pool"], majorant)
                        if resa is None:
                            repli = None
                    if repli is None:
                        raise ErreurAPI(502 if e.code in (400, 401, 403, 404) else (429 if e.code == 429 else 502), f"openai_{e.code}")
                    sys.stderr.write(f"[plan-patrimoine] Repli : {repli['modele']} en effort « {repli['effort']} » à la place de {modele}.\n")
                    choix = repli
                except (urllib.error.URLError, TimeoutError, OSError):
                    QUOTA.solder(resa, majorant)  # la requête a pu atteindre OpenAI : le majorant reste compté
                    resa = None
                    raise ErreurAPI(504, "reseau")
        except BaseException:
            QUOTA.liberer(resa)
            raise

        soldee = False

        def clore(usage: dict | None) -> None:
            """Solde la réservation une seule fois : au réel, ou au majorant si l'usage reste inconnu (flux coupé)."""
            nonlocal soldee
            if not soldee:
                soldee = True
                QUOTA.solder(resa, tokens_de(usage) if usage else majorant)

        try:
            with reponse:
                if not donnees["stream"]:
                    data = json.loads(reponse.read().decode("utf-8"))
                    clore(data.get("usage"))
                    texte = ((data.get("choices") or [{}])[0].get("message") or {}).get("content") or ""
                    self._json(200, {"reponse": texte, "modele": libelle, "masques": donnees["masques"]}, modele)
                    return

                # Flux normalisé : {"modele": "..."} puis {"delta": "..."} … puis {"fin": true, "modele": "...", "masques": n}
                self.send_response(200)
                self.send_header("Content-Type", "text/event-stream; charset=utf-8")
                self.send_header("Cache-Control", "no-cache")
                self.send_header("X-Accel-Buffering", "no")
                self.send_header("X-Model-Used", modele)  # identifiant technique, ASCII
                self.end_headers()
                self._flux_ouvert = True
                self._evenement({"modele": libelle})
                usage = None
                termine = False  # OpenAI clôt toujours son flux par « [DONE] » ; sinon la réponse est tronquée
                try:
                    for brut in reponse:
                        ligne = brut.decode("utf-8", "replace").strip()
                        if not ligne.startswith("data:"):
                            continue
                        contenu = ligne[5:].strip()
                        if contenu == "[DONE]":
                            termine = True
                            break
                        try:
                            morceau = json.loads(contenu)
                        except ValueError:
                            continue
                        usage = morceau.get("usage") or usage
                        options = morceau.get("choices") or []
                        delta = (options[0].get("delta") or {}).get("content") if options else None
                        if delta and not self._evenement({"delta": delta}):
                            break
                except (OSError, http.client.HTTPException):
                    # Coupure côté OpenAI en plein flux : on prévient le navigateur proprement.
                    clore(usage)
                    self._evenement({"erreur": "flux"})
                    return
                clore(usage)
                fin = {"fin": True, "modele": libelle, "masques": donnees["masques"]}
                if not termine:
                    fin["interrompu"] = True
                self._evenement(fin)
        finally:
            clore(None)  # sortie imprévue : majorant compté (sans effet si déjà soldée)

    def end_headers(self):
        chemin = self._chemin()
        entetes = {} if chemin.startswith("/api/") else entetes_pour(chemin, ENTETES)
        # Pas de cache en développement (sauf règle de _headers) : les modifications sont visibles au rechargement.
        entetes.setdefault("Cache-Control", "no-cache")
        entetes.setdefault("X-Content-Type-Options", "nosniff")
        deja = {e.split(b":", 1)[0].strip().lower() for e in getattr(self, "_headers_buffer", []) if b":" in e}
        for nom, valeur in entetes.items():
            if nom.lower().encode() not in deja:  # un en-tête déjà posé par le gestionnaire (ex. /api/taux) prime
                self.send_header(nom, valeur)
        super().end_headers()

    def log_message(self, fmt, *args):
        sys.stderr.write("[plan-patrimoine] " + (fmt % args) + "\n")


class ServeurLocal(ThreadingHTTPServer):
    # File de 5 connexions par défaut : trop courte pour une page qui charge des dizaines de modules à la fois
    request_queue_size = 128


def main() -> None:
    try:
        port = int(sys.argv[1]) if len(sys.argv) > 1 else int(os.environ.get("PORT", 8080))
    except ValueError:
        sys.exit("Port invalide. Usage : python3 serveur.py [port]")
    with ServeurLocal((HOTE, port), Handler) as httpd:
        print(f"Plan Patrimoine → http://localhost:{port}  (Ctrl+C pour arrêter)")
        if cle_openai():
            print(f"Assistant : OpenAI ({modele_chat()}) actif.")
        else:
            print("Assistant : clé OPENAI_API_KEY absente ou invalide → mode local uniquement (voir .env.example).")
        try:
            httpd.serve_forever()
        except KeyboardInterrupt:
            print("\nArrêt du serveur.")


if __name__ == "__main__":
    main()
