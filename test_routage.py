#!/usr/bin/env python3
"""Tests du routage multi-modèles de serveur.py (bibliothèque standard uniquement).

    python3 -m unittest test_routage -v

Aucun appel réseau vers OpenAI : un faux serveur local joue le rôle de l'API. Les compteurs de
quota utilisent un fichier temporaire (jamais `.quota-tokens.json`).
"""

import contextlib
import http.client
import io
import json
import os
import re
import tempfile
import threading
import time
import unittest
import urllib.error
import urllib.request
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from unittest import mock

import serveur

CLE_FACTICE = "sk-" + "a" * 32
ENV_NEUTRE = {
    "OPENAI_API_KEY": CLE_FACTICE,
    "OPENAI_MODEL_CHAT": "",
    "OPENAI_MODEL_REASONING": "",
    "OPENAI_ENABLE_REASONING": "1",
    "OPENAI_MAX_COMPLETION_TOKENS": "",
    "OPENAI_MAX_COMPLETION_TOKENS_FAST": "",
    "OPENAI_QUOTA_RAPIDE_MAX": "",
    "OPENAI_QUOTA_RAISONNEMENT_MAX": "",
    "OPENAI_DAILY_TOKEN_ALERT": "",
    "OPENAI_DAILY_TOKEN_ALERT_REASONING": "",
}
LIBELLE_REPLI = "gpt-5.4-mini (raisonnement élevé · quota gpt-6.1-sol préservé)"
LIBELLE_INDISPO = "gpt-5.4-mini (raisonnement élevé · gpt-6.1-sol indisponible)"
ERREUR_404 = json.dumps({"error": {"message": "The model `gpt-6.1-sol` does not exist or you do not have access to it.", "type": "invalid_request_error", "param": None, "code": "model_not_found"}})


def requete(question="Combien de PEA puis-je ouvrir ?", **extra):
    payload = {
        "systeme": "Tu es un assistant pédagogique.",
        "profil": "- Allocation : 60 % actions",
        "messages": [{"role": "user", "content": question}],
        "stream": True,
    }
    payload.update(extra)
    return serveur.valider_requete(payload)


class RoutageUnitaire(unittest.TestCase):
    def setUp(self):
        patcher = mock.patch.dict(os.environ, ENV_NEUTRE)
        patcher.start()
        self.addCleanup(patcher.stop)

    def test_constantes_par_defaut(self):
        cfg = json.loads((Path(serveur.__file__).parent / "config-ia.json").read_text(encoding="utf-8"))
        self.assertEqual((serveur.MODEL_FAST, serveur.MODEL_REASONING), (cfg["modeles"]["rapide"], cfg["modeles"]["raisonnement"]))
        self.assertEqual((serveur.PLAFOND_RAPIDE, serveur.PLAFOND_RAISONNEMENT), (cfg["plafonds"]["rapide"], cfg["plafonds"]["raisonnement"]))

    def test_question_simple_reste_sur_le_modele_rapide(self):
        choix = serveur.choisir_modele(requete())
        self.assertEqual((choix["modele"], choix["pool"], choix["effort"], choix["max_completion"]), ("gpt-5.4-mini", "rapide", "low", 1500))

    def test_mots_cles_complexes(self):
        for q in ("Une SASU ou une EURL ?", "Quelle holding choisir", "Démembrement de propriété", "Nue-propriété et usufruit",
                  "Comment préparer ma SUCCESSION", "Donations aux enfants", "Suis-je soumis à l'IFI ?", "Stratégie de décumulation",
                  "Fais un audit complet de mon plan"):
            with self.subTest(q=q):
                self.assertTrue(serveur.question_complexe(q))
                self.assertEqual(serveur.choisir_modele(requete(q))["modele"], "gpt-6.1-sol")

    def test_pas_de_faux_positif_sur_un_fragment_de_mot(self):
        for q in ("Quel bénéfice espérer ?", "Un fichier ifixe", "audit simple du budget"):
            with self.subTest(q=q):
                self.assertFalse(serveur.question_complexe(q))

    def test_mode_approfondi_force_le_raisonnement(self):
        choix = serveur.choisir_modele(requete(modeApprofondi=True))
        self.assertEqual((choix["modele"], choix["pool"], choix["effort"], choix["max_completion"]), ("gpt-6.1-sol", "raisonnement", "medium", 2500))
        self.assertEqual(serveur.choisir_modele(requete(modeApprofondi=False))["modele"], "gpt-5.4-mini")
        self.assertEqual(serveur.choisir_modele(requete(modeApprofondi="true"))["modele"], "gpt-5.4-mini")  # booléen strict

    def test_coupe_circuit(self):
        with mock.patch.dict(os.environ, {"OPENAI_ENABLE_REASONING": "0"}):
            choix = serveur.choisir_modele(requete("Succession ?", modeApprofondi=True))
        self.assertEqual((choix["modele"], choix["libelle"], choix["effort"]), ("gpt-5.4-mini", "gpt-5.4-mini", "low"))

    def test_modele_de_raisonnement_configurable(self):
        with mock.patch.dict(os.environ, {"OPENAI_MODEL_REASONING": "gpt-5.6-sol"}):
            self.assertEqual(serveur.choisir_modele(requete(modeApprofondi=True))["modele"], "gpt-5.6-sol")

    def test_quota_modele_phare_proche_puis_epuise(self):
        d = requete(modeApprofondi=True)
        self.assertEqual(serveur.choisir_modele(d, {"raisonnement": 224_999})["modele"], "gpt-6.1-sol")
        choix = serveur.choisir_modele(d, {"raisonnement": 225_000})
        self.assertEqual((choix["modele"], choix["pool"], choix["effort"], choix["max_completion"]), ("gpt-5.4-mini", "rapide", "high", 2500))
        self.assertEqual(choix["libelle"], LIBELLE_REPLI)

    def test_question_simple_avec_quota_modele_phare_epuise_garde_le_libelle_normal(self):
        choix = serveur.choisir_modele(requete(), {"raisonnement": 300_000})
        self.assertEqual((choix["libelle"], choix["effort"]), ("gpt-5.4-mini", "low"))

    def test_plafond_du_pool_rapide(self):
        d = requete()
        self.assertEqual(serveur.choisir_modele(d, {"rapide": 2_349_999})["modele"], "gpt-5.4-mini")
        for demande in (requete(), requete(modeApprofondi=True)):  # modèle rapide direct ou en repli « high »
            with self.subTest(approfondi=demande["approfondi"]):
                with self.assertRaises(serveur.ErreurAPI) as c:
                    serveur.choisir_modele(demande, {"rapide": 2_350_000, "raisonnement": 225_000})
                self.assertEqual((c.exception.statut, c.exception.code), (429, "quota_journalier"))

    def test_pools_independants(self):
        """Pool rapide saturé mais gpt-6.1-sol disponible : gpt-6.1-sol reste utilisable (ses 250 k sont comptés à part)."""
        choix = serveur.choisir_modele(requete(modeApprofondi=True), {"rapide": 2_400_000, "raisonnement": 10})
        self.assertEqual(choix["modele"], "gpt-6.1-sol")

    def test_plafonds_configurables(self):
        with mock.patch.dict(os.environ, {"OPENAI_QUOTA_RAISONNEMENT_MAX": "1000", "OPENAI_QUOTA_RAPIDE_MAX": "5000"}):
            self.assertEqual(serveur.choisir_modele(requete(modeApprofondi=True), {"raisonnement": 1000})["effort"], "high")
            with self.assertRaises(serveur.ErreurAPI):
                serveur.choisir_modele(requete(), {"rapide": 5000})

    def test_choix_repli_si_le_modele_de_raisonnement_est_refuse(self):
        phare = serveur.choisir_modele(requete(modeApprofondi=True))
        for statut in (400, 403, 404, 429):
            with self.subTest(statut=statut):
                repli = serveur.choix_repli(phare, statut)
                self.assertEqual((repli["modele"], repli["effort"], repli["max_completion"], repli["pool"]), ("gpt-5.4-mini", "high", 2500, "rapide"))
                self.assertEqual(repli["libelle"], LIBELLE_INDISPO)

    def test_pas_de_repli_dans_les_autres_cas(self):
        phare = serveur.choisir_modele(requete(modeApprofondi=True))
        self.assertIsNone(serveur.choix_repli(phare, 401))   # clé refusée : le modèle rapide échouerait aussi
        self.assertIsNone(serveur.choix_repli(phare, 500))
        self.assertIsNone(serveur.choix_repli(phare, 404, {"rapide": 2_350_000}))  # plafond du pool rapide atteint
        self.assertIsNone(serveur.choix_repli(serveur.choisir_modele(requete()), 404))  # déjà le modèle rapide

    def test_payload_modele_phare(self):
        d = requete("Succession ?")
        corps, modele = serveur.corps_openai(d, serveur.choisir_modele(d))
        self.assertEqual(modele, "gpt-6.1-sol")
        self.assertEqual(corps["model"], "gpt-6.1-sol")
        self.assertEqual(corps["messages"][0]["role"], "developer")
        self.assertNotIn("temperature", corps)
        self.assertNotIn("max_tokens", corps)
        self.assertEqual(corps["reasoning_effort"], "medium")
        self.assertEqual(corps["max_completion_tokens"], 2500)
        self.assertIs(corps["stream"], True)
        self.assertEqual(corps["stream_options"], {"include_usage": True})

    def test_payload_gpt5_rapide_sans_parametres_refuses(self):
        d = requete()
        corps, _ = serveur.corps_openai(d, serveur.choisir_modele(d))
        self.assertEqual(corps["messages"][0]["role"], "developer")
        self.assertNotIn("temperature", corps)
        self.assertNotIn("max_tokens", corps)
        self.assertEqual(corps["max_completion_tokens"], 1500)
        self.assertEqual(corps["reasoning_effort"], "low")

    def test_payload_repli_raisonnement_eleve(self):
        d = requete(modeApprofondi=True)
        corps, modele = serveur.corps_openai(d, serveur.choisir_modele(d, {"raisonnement": 225_000}))
        self.assertEqual(modele, "gpt-5.4-mini")
        self.assertEqual(corps["messages"][0]["role"], "developer")
        self.assertNotIn("temperature", corps)
        self.assertEqual((corps["reasoning_effort"], corps["max_completion_tokens"]), ("high", 2500))

    def test_payload_modele_classique(self):
        with mock.patch.dict(os.environ, {"OPENAI_MODEL_CHAT": "gpt-4.1-mini"}):
            d = requete()
            corps, _ = serveur.corps_openai(d, serveur.choisir_modele(d))
        self.assertEqual(corps["messages"][0]["role"], "system")
        self.assertEqual((corps["temperature"], corps["max_tokens"]), (0.2, 800))
        self.assertNotIn("reasoning_effort", corps)


class ServeurLocal(unittest.TestCase):
    def test_soixante_connexions_simultanees(self):
        """Une page ouvre des dizaines de connexions : avec la file de 5 par défaut, un tiers étaient refusées."""
        with serveur.ServeurLocal(("127.0.0.1", 0), serveur.Handler) as httpd:
            threading.Thread(target=httpd.serve_forever, daemon=True).start()
            statuts, verrou = [], threading.Lock()

            def charger():
                try:
                    c = http.client.HTTPConnection("127.0.0.1", httpd.server_address[1], timeout=10)
                    c.request("GET", "/plan.js")
                    r = c.getresponse()
                    r.read()
                    s = r.status
                except OSError as e:
                    s = type(e).__name__
                with verrou:
                    statuts.append(s)

            with contextlib.redirect_stderr(io.StringIO()):
                for _ in range(5):
                    fils = [threading.Thread(target=charger) for _ in range(60)]
                    for f in fils:
                        f.start()
                    for f in fils:
                        f.join()
            httpd.shutdown()
        self.assertEqual(statuts, [200] * 300)


class ConcordanceConfig(unittest.TestCase):
    """config-ia.json est la source unique du routage : serveur.py et worker.js doivent en dériver."""

    RACINE = Path(serveur.__file__).resolve().parent

    @classmethod
    def setUpClass(cls):
        cls.cfg = json.loads((cls.RACINE / "config-ia.json").read_text(encoding="utf-8"))
        cls.worker = (cls.RACINE / "worker.js").read_text(encoding="utf-8")

    def test_serveur_egal_au_json(self):
        c = self.cfg
        self.assertEqual((serveur.MODEL_FAST, serveur.MODEL_REASONING), (c["modeles"]["rapide"], c["modeles"]["raisonnement"]))
        self.assertEqual((serveur.PLAFOND_RAPIDE, serveur.PLAFOND_RAISONNEMENT), (c["plafonds"]["rapide"], c["plafonds"]["raisonnement"]))
        self.assertEqual((serveur.ALERTE_RAPIDE, serveur.ALERTE_RAISONNEMENT), (c["alertes"]["rapide"], c["alertes"]["raisonnement"]))
        self.assertEqual((serveur.MAX_COMPLETION_RAPIDE, serveur.MAX_COMPLETION_RAISONNEMENT), (c["maxCompletion"]["rapide"], c["maxCompletion"]["raisonnement"]))
        self.assertEqual(list(serveur.STATUTS_REPLI), c["statutsRepli"])
        self.assertEqual(list(serveur.MOTS_COMPLEXES), c["motsComplexes"])
        self.assertEqual((serveur.EFFORT_RAPIDE, serveur.EFFORT_RAISONNEMENT, serveur.EFFORT_REPLI), (c["efforts"]["rapide"], c["efforts"]["raisonnement"], c["efforts"]["repli"]))
        self.assertEqual(serveur.RESERVATION, c["reservation"])

    def test_seuil_alerte_par_defaut(self):
        with mock.patch.dict(os.environ, ENV_NEUTRE):
            self.assertEqual(serveur.seuil_alerte(), self.cfg["alertes"]["rapide"])

    def test_worker_importe_le_json(self):
        self.assertIn('"./config-ia.json"', self.worker)

    def test_worker_sans_litteral_duplique(self):
        code = re.sub(r"/\*.*?\*/", "", self.worker, flags=re.S)
        code = re.sub(r"(^|\s)//.*$", "", code, flags=re.M)
        for litteral in ('"gpt-5.4-mini"', '"gpt-6.1-sol"', "2350000", "225000", "2200000", "200000"):
            with self.subTest(litteral=litteral):
                self.assertNotIn(litteral, code)


class CompteursDeQuota(unittest.TestCase):
    def setUp(self):
        self._tmp = tempfile.TemporaryDirectory()
        self.addCleanup(self._tmp.cleanup)
        self.fichier = Path(self._tmp.name) / "q.json"
        patcher = mock.patch.dict(os.environ, ENV_NEUTRE)
        patcher.start()
        self.addCleanup(patcher.stop)

    def test_deux_compteurs_distincts_prompt_plus_completion(self):
        q = serveur.Quota(self.fichier)
        q.ajouter({"prompt_tokens": 100, "completion_tokens": 50}, "rapide")
        q.ajouter({"prompt_tokens": 1000, "completion_tokens": 400, "completion_tokens_details": {"reasoning_tokens": 300}}, "raisonnement")
        self.assertEqual(q.tokens_du_jour(), {"rapide": 150, "raisonnement": 1400})
        self.assertEqual((q.tokens_du_jour("rapide"), q.tokens_du_jour("raisonnement")), (150, 1400))

    def test_persistance_et_reinitialisation_a_minuit_utc(self):
        q = serveur.Quota(self.fichier)
        q.ajouter({"prompt_tokens": 10, "completion_tokens": 5}, "raisonnement")
        self.assertEqual(serveur.Quota(self.fichier).tokens_du_jour("raisonnement"), 15)  # relu depuis le fichier
        q.jour = "2000-01-01"
        self.assertEqual(q.tokens_du_jour(), {"rapide": 0, "raisonnement": 0})

    def test_ancien_format_de_fichier(self):
        self.fichier.write_text(json.dumps({"jour": serveur.Quota._aujourdhui(), "tokens": 1234, "alerte": False}), encoding="utf-8")
        self.assertEqual(serveur.Quota(self.fichier).tokens_du_jour(), {"rapide": 1234, "raisonnement": 0})

    def test_alertes_par_pool(self):
        q = serveur.Quota(self.fichier)
        with mock.patch("sys.stderr", io.StringIO()) as err:
            q.ajouter({"prompt_tokens": 199_999, "completion_tokens": 0}, "raisonnement")
            self.assertEqual(err.getvalue(), "")
            q.ajouter({"prompt_tokens": 1, "completion_tokens": 0}, "raisonnement")
            q.ajouter({"prompt_tokens": 5, "completion_tokens": 0}, "raisonnement")  # une seule alerte par pool et par jour
            q.ajouter({"prompt_tokens": 2_200_000, "completion_tokens": 0}, "rapide")
        journal = err.getvalue()
        self.assertEqual(journal.count("ALERTE QUOTA (raisonnement)"), 1)
        self.assertEqual(journal.count("ALERTE QUOTA (rapide)"), 1)


def majorant_attendu(d: dict, max_completion: int) -> int:
    """Formule de config-ia.json « reservation », recalculée indépendamment (même formule que test_js.mjs)."""
    r = json.loads((Path(serveur.__file__).resolve().parent / "config-ia.json").read_text(encoding="utf-8"))["reservation"]
    cadre = json.loads((Path(serveur.__file__).resolve().parent / "config-ia.json").read_text(encoding="utf-8"))["cadre"]
    octets = len(cadre.encode()) + 2 + len(d["systeme"].encode()) + len(d["profil"].encode()) + sum(len(m["content"].encode()) for m in d["messages"])
    return -(-octets // r["octetsParToken"]) + r["tokensParMessage"] * (len(d["messages"]) + 2) + max_completion


class ReservationDuQuota(unittest.TestCase):
    """Réservation atomique : consommé + réservé + demande ≤ plafond, même pour des requêtes simultanées (parité worker.js)."""

    def setUp(self):
        self._tmp = tempfile.TemporaryDirectory()
        self.addCleanup(self._tmp.cleanup)
        patcher = mock.patch.dict(os.environ, {**ENV_NEUTRE, "OPENAI_QUOTA_RAPIDE_MAX": "10000"})
        patcher.start()
        self.addCleanup(patcher.stop)
        self.q = serveur.Quota(Path(self._tmp.name) / "q.json")

    def test_reservations_simultanees_dans_vingt_threads(self):
        depart = threading.Barrier(20)
        ids = []

        def tenter():
            depart.wait()
            ids.append(self.q.reserver("rapide", 1000))

        fils = [threading.Thread(target=tenter) for _ in range(20)]
        for f in fils:
            f.start()
        for f in fils:
            f.join()
        acceptees = [i for i in ids if i]
        self.assertEqual((len(acceptees), len(set(acceptees))), (10, 10))
        self.assertEqual((self.q.tokens_du_jour("rapide"), self.q.reserves()["rapide"]), (0, 10000))
        self.assertEqual(self.q.charge_du_jour(), {"rapide": 10000, "raisonnement": 0})

    def test_regularisation_liberation_et_double_solde(self):
        ids = [self.q.reserver("rapide", 1000) for _ in range(10)]
        self.assertIsNone(self.q.reserver("rapide", 1))  # plafond atteint par les réservations seules
        for i in ids[:5]:
            self.q.solder(i, 300)
        for i in ids[5:]:
            self.q.liberer(i)
        self.assertEqual((self.q.tokens_du_jour("rapide"), self.q.reserves()["rapide"]), (1500, 0))
        self.q.solder(ids[0], 300)
        self.assertEqual(self.q.tokens_du_jour("rapide"), 1500)  # une réservation soldée n'est pas comptée deux fois

    def test_reservation_orpheline_expiree_comptee_au_majorant(self):
        t = [1_000_000.0]
        self.q.maintenant = lambda: t[0]
        i = self.q.reserver("raisonnement", 4000)
        t[0] += serveur.RESERVATION["expirationSecondes"] - 0.001
        self.assertEqual(self.q.reserves()["raisonnement"], 4000)
        t[0] += 0.002
        self.assertEqual((self.q.tokens_du_jour("raisonnement"), self.q.reserves()["raisonnement"]), (4000, 0))
        self.q.solder(i, 100)
        self.assertEqual(self.q.tokens_du_jour("raisonnement"), 4000)  # régularisation tardive ignorée

    def test_reservation_survit_a_minuit_utc(self):
        i = self.q.reserver("rapide", 1000)
        self.q.jour = "2000-01-01"
        self.assertEqual((self.q.tokens_du_jour("rapide"), self.q.reserves()["rapide"]), (0, 1000))
        self.q.solder(i, 40)
        self.assertEqual(self.q.tokens_du_jour("rapide"), 40)

    def test_majorant(self):
        d = requete("Quelle allocation à 64 ans ?")
        self.assertEqual(serveur.majorant_tokens(d, 1500), majorant_attendu(d, 1500))
        d = requete("退休")  # sinogrammes : environ 3 octets par token
        self.assertEqual(serveur.majorant_tokens(d, 2500), majorant_attendu(d, 2500))


class FauxOpenAI(BaseHTTPRequestHandler):
    """Reçoit la requête de serveur.py, la mémorise, répond comme le ferait OpenAI (flux, JSON ou erreur)."""

    recu = None
    appels = []            # modèles demandés, dans l'ordre
    erreur = None          # (statut, corps JSON) à renvoyer à la place d'une réponse normale, pour tous les modèles
    erreurs_modele = {}    # {modèle: (statut, corps JSON)} : refus propres à un modèle
    delai = 0              # secondes d'attente avant de répondre (requêtes simultanées)
    sans_usage = False     # flux sans morceau « usage » (coupure avant la fin)

    def do_POST(self):
        FauxOpenAI.recu = json.loads(self.rfile.read(int(self.headers["Content-Length"])))
        FauxOpenAI.appels.append(FauxOpenAI.recu["model"])
        if FauxOpenAI.delai:
            time.sleep(FauxOpenAI.delai)
        refus = FauxOpenAI.erreur or FauxOpenAI.erreurs_modele.get(FauxOpenAI.recu["model"])
        if refus:
            statut, corps = refus
            octets = corps.encode()
            self.send_response(statut)
            self.send_header("Content-Type", "application/json")
            self.send_header("Content-Length", str(len(octets)))
            self.end_headers()
            self.wfile.write(octets)
            return
        self.send_response(200)
        self.send_header("Content-Type", "text/event-stream")
        self.end_headers()
        morceaux = [
            {"choices": [{"delta": {"content": "Voici "}}]},
            {"choices": [{"delta": {"content": "{M1} [[SUGGESTION:Et ensuite ?]]"}}]},
            {"choices": [], "usage": {"prompt_tokens": 1000, "completion_tokens": 700,
                                      "completion_tokens_details": {"reasoning_tokens": 500}}},
        ]
        if FauxOpenAI.sans_usage:
            morceaux = morceaux[:2]
        for m in morceaux:
            self.wfile.write(b"data: " + json.dumps(m).encode() + b"\n\n")
        self.wfile.write(b"data: [DONE]\n\n")

    def log_message(self, *a):
        pass


def _faux_json(self):
    FauxOpenAI.recu = json.loads(self.rfile.read(int(self.headers["Content-Length"])))
    corps = json.dumps({"choices": [{"message": {"content": "ok"}}], "usage": {"prompt_tokens": 10, "completion_tokens": 5}}).encode()
    self.send_response(200)
    self.send_header("Content-Type", "application/json")
    self.send_header("Content-Length", str(len(corps)))
    self.end_headers()
    self.wfile.write(corps)


class ServeurDeTest(ThreadingHTTPServer):
    request_queue_size = 64  # file d'écoute : 10 connexions simultanées ne doivent pas être rejetées (défaut : 5)


class RoutageDeBoutEnBout(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.faux = ServeurDeTest(("127.0.0.1", 0), FauxOpenAI)
        cls.app = ServeurDeTest(("127.0.0.1", 0), serveur.Handler)
        for s in (cls.faux, cls.app):
            threading.Thread(target=s.serve_forever, daemon=True).start()

    @classmethod
    def tearDownClass(cls):
        for s in (cls.faux, cls.app):
            s.shutdown()
            s.server_close()

    def setUp(self):
        self._tmp = tempfile.TemporaryDirectory()
        self.addCleanup(self._tmp.cleanup)
        for p in (
            mock.patch.dict(os.environ, ENV_NEUTRE),
            mock.patch.object(serveur, "URL_OPENAI", f"http://127.0.0.1:{self.faux.server_port}/v1/chat/completions"),
            mock.patch.object(serveur, "QUOTA", serveur.Quota(Path(self._tmp.name) / "q.json")),
            mock.patch.object(serveur, "_RECENTES", serveur.deque()),
        ):
            p.start()
            self.addCleanup(p.stop)
        FauxOpenAI.recu = None
        FauxOpenAI.erreur = None
        FauxOpenAI.erreurs_modele = {}
        FauxOpenAI.appels = []
        FauxOpenAI.delai = 0
        FauxOpenAI.sans_usage = False

    def poster(self, **charge):
        corps = {"systeme": "Consigne.", "profil": "", "messages": [{"role": "user", "content": "Bonjour"}], "stream": True}
        corps.update(charge)
        r = urllib.request.Request(f"http://127.0.0.1:{self.app.server_port}/api/chat", data=json.dumps(corps).encode(),
                                   headers={"Content-Type": "application/json"}, method="POST")
        with urllib.request.urlopen(r, timeout=10) as rep:
            evenements = [json.loads(b[5:]) for b in rep.read().decode().split("\n\n") if b.startswith("data:")]
            return rep.headers, evenements

    def test_succession_bascule_sur_modele_phare_avec_flux_complet(self):
        entetes, ev = self.poster(messages=[{"role": "user", "content": "Parle-moi de la succession"}])
        self.assertEqual(FauxOpenAI.recu["model"], "gpt-6.1-sol")
        self.assertEqual(FauxOpenAI.recu["messages"][0]["role"], "developer")
        self.assertNotIn("temperature", FauxOpenAI.recu)
        self.assertEqual(FauxOpenAI.recu["reasoning_effort"], "medium")
        self.assertEqual(FauxOpenAI.recu["max_completion_tokens"], 2500)
        self.assertEqual(FauxOpenAI.recu["stream_options"], {"include_usage": True})
        self.assertEqual(entetes["X-Model-Used"], "gpt-6.1-sol")
        self.assertEqual(ev[0], {"modele": "gpt-6.1-sol"})  # premier événement : modèle retenu
        self.assertEqual("".join(e["delta"] for e in ev if "delta" in e), "Voici {M1} [[SUGGESTION:Et ensuite ?]]")  # balises et jetons intacts
        self.assertEqual(ev[-1]["fin"], True)
        self.assertEqual(ev[-1]["modele"], "gpt-6.1-sol")
        # prompt + completion (raisonnement inclus), crédités au pool « raisonnement » seulement
        self.assertEqual(serveur.QUOTA.tokens_du_jour(), {"rapide": 0, "raisonnement": 1700})

    def test_mode_approfondi_bascule(self):
        _, ev = self.poster(modeApprofondi=True)
        self.assertEqual(FauxOpenAI.recu["model"], "gpt-6.1-sol")
        self.assertEqual(ev[0], {"modele": "gpt-6.1-sol"})

    def test_question_simple_reste_rapide_et_credite_le_pool_rapide(self):
        entetes, ev = self.poster()
        self.assertEqual(FauxOpenAI.recu["model"], "gpt-5.4-mini")
        self.assertEqual((FauxOpenAI.recu["reasoning_effort"], FauxOpenAI.recu["max_completion_tokens"]), ("low", 1500))
        self.assertNotIn("temperature", FauxOpenAI.recu)
        self.assertEqual(entetes["X-Model-Used"], "gpt-5.4-mini")
        self.assertEqual(ev[0], {"modele": "gpt-5.4-mini"})
        self.assertEqual(serveur.QUOTA.tokens_du_jour(), {"rapide": 1700, "raisonnement": 0})

    def test_quota_modele_phare_epuise_repli_gpt54_effort_eleve(self):
        serveur.QUOTA.tokens["raisonnement"] = 226_000
        entetes, ev = self.poster(modeApprofondi=True)
        self.assertEqual(FauxOpenAI.recu["model"], "gpt-5.4-mini")
        self.assertEqual((FauxOpenAI.recu["reasoning_effort"], FauxOpenAI.recu["max_completion_tokens"]), ("high", 2500))
        self.assertEqual(entetes["X-Model-Used"], "gpt-5.4-mini")
        self.assertEqual(ev[0], {"modele": LIBELLE_REPLI})
        self.assertEqual(ev[-1]["modele"], LIBELLE_REPLI)
        self.assertEqual(serveur.QUOTA.tokens_du_jour(), {"rapide": 1700, "raisonnement": 226_000})  # le repli consomme le pool rapide

    def test_plafond_rapide_refuse_sans_appeler_openai(self):
        serveur.QUOTA.tokens["rapide"] = 2_350_000
        with self.assertRaises(urllib.error.HTTPError) as c:
            self.poster()
        self.assertEqual(c.exception.code, 429)
        self.assertEqual(json.loads(c.exception.read()), {"erreur": "quota_journalier"})
        self.assertIsNone(FauxOpenAI.recu)

    def test_requetes_simultanees_pres_du_plafond(self):
        m = majorant_attendu({"systeme": "Consigne.", "profil": "", "messages": [{"role": "user", "content": "Bonjour"}]}, 1500)
        os.environ["OPENAI_QUOTA_RAPIDE_MAX"] = str(int(2.5 * m))  # place pour 2 majorants seulement
        FauxOpenAI.delai = 0.05
        depart = threading.Barrier(10)
        statuts = []

        def envoyer():
            depart.wait()
            try:
                self.poster()
                statuts.append(200)
            except urllib.error.HTTPError as e:
                statuts.append((e.code, json.loads(e.read())["erreur"]))
            except Exception as e:  # noqa: BLE001 — rendu visible dans l'assertion
                statuts.append(repr(e))

        fils = [threading.Thread(target=envoyer) for _ in range(10)]
        for f in fils:
            f.start()
        for f in fils:
            f.join()
        self.assertEqual(len(FauxOpenAI.appels), 2)
        self.assertEqual(sorted(map(str, statuts)), sorted(map(str, [200, 200] + [(429, "quota_journalier")] * 8)))
        self.assertEqual((serveur.QUOTA.tokens_du_jour("rapide"), serveur.QUOTA.reserves()["rapide"]), (3400, 0))

    def test_refus_openai_libere_la_reservation(self):
        FauxOpenAI.erreur = (500, json.dumps({"error": {"message": "panne"}}))
        with mock.patch("sys.stderr", io.StringIO()), self.assertRaises(urllib.error.HTTPError) as c:
            self.poster()
        self.assertEqual(c.exception.code, 502)
        self.assertEqual((serveur.QUOTA.tokens_du_jour(), serveur.QUOTA.reserves()), ({"rapide": 0, "raisonnement": 0}, {"rapide": 0, "raisonnement": 0}))

    def test_repli_modele_phare_libere_le_pool_raisonnement(self):
        FauxOpenAI.erreurs_modele = {"gpt-6.1-sol": (404, ERREUR_404)}
        with mock.patch("sys.stderr", io.StringIO()):
            self.poster(modeApprofondi=True)
        self.assertEqual((serveur.QUOTA.tokens_du_jour(), serveur.QUOTA.reserves()), ({"rapide": 1700, "raisonnement": 0}, {"rapide": 0, "raisonnement": 0}))

    def test_pool_modele_phare_presque_plein_repli_avant_l_appel(self):
        serveur.QUOTA.tokens["raisonnement"] = 225_000 - 100  # sous le plafond, mais le majorant n'y tient plus
        _, ev = self.poster(modeApprofondi=True)
        self.assertEqual((FauxOpenAI.appels, ev[0]), (["gpt-5.4-mini"], {"modele": LIBELLE_REPLI}))
        self.assertEqual(serveur.QUOTA.tokens_du_jour(), {"rapide": 1700, "raisonnement": 224_900})

    def test_erreur_reseau_compte_le_majorant(self):
        serveur.URL_OPENAI = "http://127.0.0.1:9/v1/chat/completions"  # port fermé (rétabli par mock.patch.object)
        with self.assertRaises(urllib.error.HTTPError) as c:
            self.poster()
        self.assertEqual(c.exception.code, 504)
        m = majorant_attendu({"systeme": "Consigne.", "profil": "", "messages": [{"role": "user", "content": "Bonjour"}]}, 1500)
        self.assertEqual((serveur.QUOTA.tokens_du_jour("rapide"), serveur.QUOTA.reserves()["rapide"]), (m, 0))

    def test_flux_sans_usage_compte_le_majorant(self):
        FauxOpenAI.sans_usage = True
        self.poster()
        m = majorant_attendu({"systeme": "Consigne.", "profil": "", "messages": [{"role": "user", "content": "Bonjour"}]}, 1500)
        self.assertEqual((serveur.QUOTA.tokens_du_jour("rapide"), serveur.QUOTA.reserves()["rapide"]), (m, 0))

    def test_reponse_json_de_repli_porte_le_modele(self):
        corps = {"systeme": "C.", "profil": "", "messages": [{"role": "user", "content": "IFI ?"}]}  # pas de stream
        with mock.patch.object(FauxOpenAI, "do_POST", _faux_json):
            r = urllib.request.Request(f"http://127.0.0.1:{self.app.server_port}/api/chat", data=json.dumps(corps).encode(),
                                       headers={"Content-Type": "application/json"}, method="POST")
            with urllib.request.urlopen(r, timeout=10) as rep:
                entetes, ev = rep.headers, json.loads(rep.read())
        self.assertEqual(ev["modele"], "gpt-6.1-sol")
        self.assertEqual(entetes["X-Model-Used"], "gpt-6.1-sol")
        self.assertEqual(ev["reponse"], "ok")
        self.assertEqual(serveur.QUOTA.tokens_du_jour("raisonnement"), 15)

    def test_modele_phare_introuvable_repli_gpt54_effort_eleve(self):
        FauxOpenAI.erreurs_modele = {"gpt-6.1-sol": (404, ERREUR_404)}
        with mock.patch("sys.stderr", io.StringIO()) as err:
            entetes, ev = self.poster(modeApprofondi=True)
        self.assertEqual(FauxOpenAI.appels, ["gpt-6.1-sol", "gpt-5.4-mini"])  # gpt-6.1-sol refusé, puis une seule relance
        self.assertEqual(FauxOpenAI.recu["messages"][0]["role"], "developer")
        self.assertNotIn("temperature", FauxOpenAI.recu)
        self.assertEqual((FauxOpenAI.recu["reasoning_effort"], FauxOpenAI.recu["max_completion_tokens"]), ("high", 2500))
        self.assertEqual(entetes["X-Model-Used"], "gpt-5.4-mini")
        self.assertEqual(ev[0], {"modele": LIBELLE_INDISPO})
        self.assertEqual(ev[-1]["modele"], LIBELLE_INDISPO)
        self.assertEqual("".join(e["delta"] for e in ev if "delta" in e), "Voici {M1} [[SUGGESTION:Et ensuite ?]]")
        self.assertEqual(serveur.QUOTA.tokens_du_jour(), {"rapide": 1700, "raisonnement": 0})  # le repli consomme le pool rapide
        self.assertIn("OpenAI a répondu 404 (modèle gpt-6.1-sol)", err.getvalue())  # le refus d'origine reste diagnostiquable
        self.assertIn("model_not_found", err.getvalue())
        self.assertIn("Repli : gpt-5.4-mini en effort « high »", err.getvalue())

    def test_modele_phare_refuse_403_organisation_non_verifiee_repli(self):
        FauxOpenAI.erreurs_modele = {"gpt-6.1-sol": (403, json.dumps({"error": {"message": "Your organization must be verified to stream this model.", "code": "unsupported_value"}}))}
        with mock.patch("sys.stderr", io.StringIO()):
            _, ev = self.poster(messages=[{"role": "user", "content": "Ma succession ?"}])
        self.assertEqual(FauxOpenAI.appels, ["gpt-6.1-sol", "gpt-5.4-mini"])
        self.assertEqual(ev[0], {"modele": LIBELLE_INDISPO})

    def test_pas_de_repli_si_cle_refusee(self):
        FauxOpenAI.erreur = (401, json.dumps({"error": {"message": "Incorrect API key", "code": "invalid_api_key"}}))
        with mock.patch("sys.stderr", io.StringIO()):
            with self.assertRaises(urllib.error.HTTPError) as c:
                self.poster(modeApprofondi=True)
        self.assertEqual(c.exception.code, 502)
        self.assertEqual(FauxOpenAI.appels, ["gpt-6.1-sol"])  # aucune relance

    def test_repli_qui_echoue_aussi_renvoie_une_erreur(self):
        FauxOpenAI.erreur = (404, ERREUR_404)  # tous les modèles refusés
        with mock.patch("sys.stderr", io.StringIO()):
            with self.assertRaises(urllib.error.HTTPError) as c:
                self.poster(modeApprofondi=True)
        self.assertEqual((c.exception.code, json.loads(c.exception.read())), (502, {"erreur": "openai_404"}))
        self.assertEqual(FauxOpenAI.appels, ["gpt-6.1-sol", "gpt-5.4-mini"])  # une seule relance, pas de boucle

    def test_pas_de_repli_si_plafond_du_pool_rapide_atteint(self):
        serveur.QUOTA.tokens["rapide"] = 2_350_000
        FauxOpenAI.erreurs_modele = {"gpt-6.1-sol": (404, ERREUR_404)}
        with mock.patch("sys.stderr", io.StringIO()):
            with self.assertRaises(urllib.error.HTTPError) as c:
                self.poster(modeApprofondi=True)
        self.assertEqual(c.exception.code, 502)
        self.assertEqual(FauxOpenAI.appels, ["gpt-6.1-sol"])

    def test_modele_rapide_refuse_pas_de_repli(self):
        FauxOpenAI.erreurs_modele = {"gpt-5.4-mini": (404, ERREUR_404)}
        with mock.patch("sys.stderr", io.StringIO()):
            with self.assertRaises(urllib.error.HTTPError):
                self.poster()
        self.assertEqual(FauxOpenAI.appels, ["gpt-5.4-mini"])

    def test_sans_cle_pas_d_appel_et_503(self):
        with mock.patch.dict(os.environ, {"OPENAI_API_KEY": ""}):
            with self.assertRaises(urllib.error.HTTPError) as c:
                self.poster(modeApprofondi=True)
        self.assertEqual(c.exception.code, 503)
        self.assertIsNone(FauxOpenAI.recu)

    def test_erreur_openai_journalisee_avec_son_corps_json_exact(self):
        corps = json.dumps({"error": {"message": "Unsupported parameter: 'temperature' is not supported with this model.",
                                      "type": "invalid_request_error", "param": "temperature", "code": "unsupported_parameter"}})
        FauxOpenAI.erreur = (400, corps)
        with mock.patch("sys.stderr", io.StringIO()) as err:
            with self.assertRaises(urllib.error.HTTPError) as c:
                self.poster(modeApprofondi=True)
        self.assertEqual(c.exception.code, 502)  # le navigateur ne reçoit qu'un code générique…
        self.assertEqual(json.loads(c.exception.read()), {"erreur": "openai_400"})
        journal = err.getvalue()
        self.assertIn("OpenAI a répondu 400 (modèle gpt-6.1-sol)", journal)  # … le détail exact reste dans la console du serveur
        self.assertIn(corps, journal)

    def test_journal_d_erreur_masque_toute_cle(self):
        FauxOpenAI.erreur = (401, json.dumps({"error": {"message": "Incorrect API key provided: sk-proj-********abcd.", "code": "invalid_api_key"}}))
        with mock.patch("sys.stderr", io.StringIO()) as err:
            with self.assertRaises(urllib.error.HTTPError) as c:
                self.poster()
        self.assertEqual(c.exception.code, 502)
        self.assertIn("OpenAI a répondu 401", err.getvalue())
        self.assertIn("invalid_api_key", err.getvalue())
        self.assertNotIn("sk-proj", err.getvalue())


XML_BCE = """<?xml version="1.0" encoding="UTF-8"?>
<gesmes:Envelope xmlns:gesmes="http://www.gesmes.org/xml/2002-08-01" xmlns="http://www.ecb.int/vocabulary/2002-08-01/eurofxref">
<Cube><Cube time='2026-11-16'>
<Cube currency='USD' rate='1.0821'/><Cube currency='JPY' rate='165.2'/><Cube currency='CAD' rate='1.4912'/>
<Cube currency='CHF' rate='0.9402'/><Cube currency='GBP' rate='0.8431'/>
</Cube></Cube></gesmes:Envelope>"""


class TestTauxBCE(unittest.TestCase):
    def test_xml_valide(self):
        r = serveur.analyser_taux_bce(XML_BCE)
        self.assertEqual(r["date"], "2026-11-16")
        self.assertEqual((r["source"], r["base"]), ("BCE", "EUR"))
        self.assertEqual(set(r["taux"]), {"USD", "CAD", "CHF", "GBP"})
        self.assertAlmostEqual(r["taux"]["USD"], 1.0821)

    def test_sans_date(self):
        self.assertIsNone(serveur.analyser_taux_bce("<Cube currency='USD' rate='1.08'/>"))

    def test_rate_non_numerique_ignore(self):
        r = serveur.analyser_taux_bce("<Cube time='2026-11-16'><Cube currency='USD' rate='abc'/><Cube currency='CHF' rate='0.94'/></Cube>")
        self.assertEqual(r["taux"], {"CHF": 0.94})

    def test_aucune_devise_retenue(self):
        self.assertIsNone(serveur.analyser_taux_bce("<Cube time='2026-11-16'><Cube currency='JPY' rate='165.2'/></Cube>"))

    def test_chaine_vide(self):
        self.assertIsNone(serveur.analyser_taux_bce(""))


class CheminPublic(unittest.TestCase):
    """Liste blanche du serveur local : seuls les fichiers publiés en production sont servis."""

    def test_shell_lu_depuis_le_service_worker(self):
        sw = (Path(serveur.__file__).parent / "service-worker.js").read_text(encoding="utf-8")
        bloc = re.search(r"const SHELL\s*=\s*\[(.*?)\];", sw, re.S).group(1)
        attendus = {e.removeprefix("./") for e in re.findall(r'"([^"]+)"', bloc)}
        self.assertEqual(set(serveur.PUBLICS), attendus)
        self.assertTrue({"index.html", "app.js", "ui/commun.js", "manifest.json"} <= serveur.PUBLICS)

    def test_fichiers_du_shell_et_donnees_publics(self):
        for c in [f"/{p}" for p in serveur.PUBLICS] + ["/", "/service-worker.js", "/dvf/meta.json", "/dvf/2A.json",
                                                         "/icons/icon.svg", "/vendor/fonts/OFL-Inter.txt", "/index.html?v=2#x"]:
            with self.subTest(c=c):
                self.assertIsNotNone(serveur.chemin_public(c))

    def test_chemins_encodes_ou_non_publics_refuses(self):
        for c in ("/.env", "/%2Eenv", "/%2eenv", "/%252Eenv", "/%2Egit/config", "/serveur%2Epy", "/CLAUDE%2Emd",
                  "/%50rompt/", "/vendor/../.env", "/vendor/%2E%2E/.env", "/dvf/..%2F.env", "/icons/..%5C.env",
                  "/icons\\..\\.env", "//.env", "/./.env", "/../serveur.py", "/.env%00", "/config-ia.json",
                  "/test_routage.py", "/DOCUMENTATION.md", "/audit_plan.md", "/dvf/notes.txt", "/dvf/../.env",
                  "/vendor/", "/icons", "/_headers", "/wrangler.toml", "/prix-m2.json", "/http://evil/.env"):
            with self.subTest(c=c):
                self.assertIsNone(serveur.chemin_public(c))

    def test_hote_local(self):
        for h in ("localhost", "localhost:8080", "127.0.0.1", "127.0.0.1:8090", "[::1]", "[::1]:8080",
                  "app.localhost", "app.localhost:8080", "LOCALHOST:8080"):
            with self.subTest(h=h):
                self.assertTrue(serveur.hote_local(h))
        for h in ("", None, "evil.example", "evil.example:8080", "localhost.evil.example", "127.0.0.1.nip.io",
                  "localhost:abc", "[::2]:8080", "evil.example@localhost", "localhost:8080:1", "xlocalhost"):
            with self.subTest(h=h):
                self.assertFalse(serveur.hote_local(h))


class ServiceStatique(unittest.TestCase):
    """De bout en bout, sur une arborescence temporaire (jamais le vrai .env du dépôt)."""

    FICHIERS = {
        ".env": "OPENAI_API_KEY=sk-factice-de-test", ".git/config": "[core]", "serveur.py": "#", "CLAUDE.md": "#",
        "Prompt/v9.md": "#", "config-ia.json": "{}", "test_x.py": "#", "DOCUMENTATION.md": "#", "audit_x.md": "#",
        "index.html": "<!doctype html>", "app.js": "//", "service-worker.js": "//", "dvf/01.json": "{}",
        "dvf/notes.txt": "x", "icons/icon.svg": "<svg/>", "vendor/fonts/a.woff2": "x",
    }

    @classmethod
    def setUpClass(cls):
        cls._tmp = tempfile.TemporaryDirectory()
        racine = Path(cls._tmp.name).resolve()
        for nom, contenu in cls.FICHIERS.items():
            (racine / nom).parent.mkdir(parents=True, exist_ok=True)
            (racine / nom).write_text(contenu, encoding="utf-8")
        cls._patch = mock.patch.object(serveur, "RACINE", racine)
        cls._patch.start()
        cls.app = ThreadingHTTPServer(("127.0.0.1", 0), serveur.Handler)
        threading.Thread(target=cls.app.serve_forever, daemon=True).start()

    @classmethod
    def tearDownClass(cls):
        cls.app.shutdown()
        cls.app.server_close()
        cls._patch.stop()
        cls._tmp.cleanup()

    def statut(self, chemin, hote="localhost", methode="GET"):
        """Code HTTP seul (le corps n'est jamais affiché). hote=None : aucun en-tête Host."""
        c = http.client.HTTPConnection("127.0.0.1", self.app.server_port, timeout=5)
        try:
            c.putrequest(methode, chemin, skip_host=True, skip_accept_encoding=True)
            if hote is not None:
                c.putheader("Host", hote.replace("PORT", str(self.app.server_port)))
            c.endheaders()
            r = c.getresponse()
            r.read()
            return r.status
        finally:
            c.close()

    def test_fichiers_publics_servis(self):
        for c in ("/", "/index.html", "/app.js?v=1", "/service-worker.js", "/dvf/01.json", "/icons/icon.svg",
                  "/vendor/fonts/a.woff2", "/%69ndex.html"):
            with self.subTest(c=c):
                self.assertEqual(self.statut(c), 200)
                self.assertEqual(self.statut(c, methode="HEAD"), 200)

    def test_chemins_encodes_jamais_servis(self):
        for c in ("/.env", "/%2Eenv", "/%2eenv", "/%252Eenv", "/%2Egit/config", "/serveur%2Epy", "/CLAUDE%2Emd",
                  "/%50rompt/", "/%50rompt/v9.md", "/vendor/../.env", "/vendor/%2E%2E/.env", "/dvf/..%2F.env",
                  "/icons/..%5C.env", "/icons\\..\\.env", "//.env", "/./.env", "/.env%00"):
            with self.subTest(c=c):
                self.assertEqual(self.statut(c), 404)
                self.assertEqual(self.statut(c, methode="HEAD"), 404)

    def test_fichiers_non_publics_jamais_servis(self):
        for c in ("/config-ia.json", "/test_x.py", "/DOCUMENTATION.md", "/audit_x.md", "/dvf/notes.txt",
                  "/vendor/", "/icons/", "/dvf/"):
            with self.subTest(c=c):
                self.assertEqual(self.statut(c), 404)

    def test_hote_etranger_refuse_partout(self):
        for c in ("/", "/index.html", "/%2Eenv", "/api/statut", "/api/taux"):
            for h in ("evil.example:8080", "evil.example", "localhost.evil.example:PORT", None):
                with self.subTest(c=c, h=h):
                    self.assertEqual(self.statut(c, h), 403)
        self.assertEqual(self.statut("/api/sync/" + "a" * 32, "evil.example", "DELETE"), 403)
        self.assertEqual(self.statut("/api/chat", "evil.example", "POST"), 403)

    def entetes(self, chemin):
        c = http.client.HTTPConnection("127.0.0.1", self.app.server_port, timeout=5)
        try:
            c.request("GET", chemin, headers={"Host": "localhost"})
            r = c.getresponse()
            r.read()
            return r.status, r
        finally:
            c.close()

    def test_entetes_de_securite_identiques_a_headers(self):
        # Valeur attendue lue directement dans _headers (source unique), indépendamment du parseur de serveur.py.
        texte = (Path(serveur.__file__).parent / "_headers").read_text(encoding="utf-8")
        attendu = {}
        for nom in ("Content-Security-Policy", "X-Frame-Options", "Referrer-Policy", "Permissions-Policy"):
            attendu[nom] = re.search(rf"^\s+{nom}:\s*(.+)$", texte, re.M).group(1).strip()
        for chemin in ("/", "/index.html", "/app.js", "/service-worker.js", "/dvf/01.json"):
            with self.subTest(chemin=chemin):
                statut, r = self.entetes(chemin)
                self.assertEqual(statut, 200)
                for nom, valeur in attendu.items():
                    self.assertEqual(r.getheaders().count((nom, valeur)), 1, nom)
                    self.assertEqual(len(r.msg.get_all(nom)), 1, f"{nom} en double")

    def test_regles_par_chemin_de_headers(self):
        self.assertEqual(self.entetes("/service-worker.js")[1].getheader("Cache-Control"), "no-cache")
        self.assertEqual(self.entetes("/dvf/01.json")[1].getheader("Cache-Control"),
                         "public, max-age=0, must-revalidate")
        self.assertEqual(self.entetes("/app.js")[1].getheader("Cache-Control"), "no-cache")  # défaut du serveur de dev
        # Les réponses d'erreur portent aussi la CSP (aucune exception pour un 404).
        statut, r = self.entetes("/.env")
        self.assertEqual(statut, 404)
        self.assertIsNotNone(r.getheader("Content-Security-Policy"))

    def test_analyse_de_headers(self):
        with tempfile.TemporaryDirectory() as d:
            f = Path(d) / "_headers"
            f.write_text("# c\n/*\n  Content-Security-Policy: a\n  X-Test: 1\n\n/dvf/*\n  X-Test: 2\n"
                         "/manifest.json\n  Cache-Control: no-cache\n", encoding="utf-8")
            regles = serveur.lire_entetes(f)
        self.assertEqual(serveur.entetes_pour("/dvf/01.json", regles)["X-Test"], "1, 2")
        self.assertEqual(serveur.entetes_pour("/manifest.json", regles)["Cache-Control"], "no-cache")
        self.assertNotIn("Cache-Control", serveur.entetes_pour("/", regles))

    def test_hotes_locaux_acceptes(self):
        for h in ("localhost:PORT", "127.0.0.1:PORT", "[::1]:PORT", "app.localhost:PORT", "localhost"):
            with self.subTest(h=h):
                self.assertEqual(self.statut("/index.html", h), 200)


class CorpusAnonymisation(unittest.TestCase):
    """Corpus partagé test_anonymisation.json, rejoué aussi côté JavaScript (test_anonymisation.mjs) : mode strict de serveur.py."""

    CORPUS = json.loads((Path(serveur.__file__).resolve().parent / "test_anonymisation.json").read_text(encoding="utf-8"))

    @staticmethod
    def respecte(cas, sortie):
        if cas.get("neutre"):
            return sortie == cas["texte"]
        return all(f.lower() not in sortie.lower() for f in cas["fuites"])

    def test_corpus_mode_strict(self):
        for cas in self.CORPUS["cas"]:
            with self.subTest(cas=cas["id"]):
                sortie, _ = serveur.sanitiser_texte(cas["texte"], strict=True)
                self.assertTrue(self.respecte(cas, sortie), f"{cas['texte']!r} → {sortie!r}")

    def test_requete_en_clair_masquee(self):
        """Seconde ligne de défense : un client qui enverrait tout en clair (profil et messages en mode strict)."""
        d = serveur.valider_requete({
            "systeme": "Abattement de 4 600 € après 8 ans ; ETF S&P 500 chez Trade Republic. Contact : jean.dupont@exemple.fr",
            "profil": "Âge : 41 ans. Banque : Boursorama. Ma femme Julie Martin.",
            "messages": [
                {"role": "user", "content": "J'ai 45 000 sur mon PEA, IBAN fr76 3000 6000 0112 3456 7890 189"},
                {"role": "assistant", "content": "Avec 45 000 €, ton PEA représente 30 % du capital."},
                {"role": "user", "content": "Et si je verse 500 par mois à partir de 2027 ?"},
            ],
        })
        envoye = json.dumps({"profil": d["profil"], "messages": d["messages"]}, ensure_ascii=False)
        for fuite in ("45 000", "Boursorama", "Julie", "Martin", "fr76", "7890", " 500 "):
            self.assertNotIn(fuite, envoye)
        for garde in ("30 %", "2027", "41 ans"):
            self.assertIn(garde, envoye)
        self.assertIn("4 600 €", d["systeme"])
        self.assertIn("Trade Republic", d["systeme"])
        self.assertNotIn("jean.dupont", d["systeme"])
        self.assertEqual(d["masques"], 7)  # e-mail ; établissement, nom ; montant, IBAN ; montant ; montant

    def test_source_unique(self):
        code = Path(serveur.__file__).read_text(encoding="utf-8")
        self.assertNotIn("Trade Republic", code)
        self.assertIn('"anonymisation.json"', code)


class CopiesLocales(unittest.TestCase):
    def test_copies_macos_jamais_publiees(self):
        """macOS crée des « nom 2.ext » : elles ne doivent pas partir avec `wrangler deploy`."""
        import shutil, subprocess, tempfile
        racine = os.path.dirname(os.path.abspath(__file__))
        with tempfile.TemporaryDirectory() as d:
            subprocess.run(["git", "init", "-q", d], check=True)
            shutil.copy(os.path.join(racine, ".assetsignore"), os.path.join(d, ".gitignore"))
            def ignore(nom):
                return subprocess.run(["git", "-C", d, "check-ignore", "-q", "--no-index", nom]).returncode == 0
            for nom in ("config-ia 2.json", "jsconfig 2.json", "anonymisation 2.json", "vues/profil 3.js", "config-ia 10.json", "config-ia copie.json", "config-ia copie 2.json", "vues/profil copy.js"):
                self.assertTrue(ignore(nom), nom)
            for nom in ("index.html", "anonymisation.json", "fiscalite/2026.js", "icons/icon-192.png"):
                self.assertFalse(ignore(nom), nom)


if __name__ == "__main__":
    unittest.main()
