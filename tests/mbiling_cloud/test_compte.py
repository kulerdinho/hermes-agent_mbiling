"""Mbiling Compte, « Mes appareils » (C6) : chacun ne voit et ne révoque que ses connexions ; révoquer
ferme la session au serveur de comptes ET révoque ses PC au Relais. Serveur de comptes et Relais sont
simulés (httpx.MockTransport) avec de vrais jetons signés RSA."""
from __future__ import annotations

import json
import re
import time
from urllib.parse import parse_qs, urlparse

import httpx
import jwt
import pytest
from cryptography.hazmat.primitives.asymmetric import rsa
from fastapi.testclient import TestClient

from mbiling_cloud.compte.app import Config, creer_app

EMETTEUR = "https://exemple.test/comptes/realms/mbiling"
URL = "https://exemple.test/compte"
ADMIN = "/comptes/admin/realms/mbiling"


class FauxComptes:
    def __init__(self) -> None:
        self.cle = rsa.generate_private_key(public_exponent=65537, key_size=2048)
        self.nonce = ""
        maintenant = int(time.time() * 1000)
        self.sessions = {
            "u-marie": [
                {"id": "s-navigateur", "ipAddress": "203.0.113.5", "start": maintenant, "lastAccess": maintenant,
                 "clients": {"c1": "compte"}},
                {"id": "s-pc", "ipAddress": "198.51.100.7", "start": maintenant - 9000, "lastAccess": maintenant - 5000,
                 "clients": {"c2": "cellule"}},
            ],
            "u-paul": [{"id": "s-paul", "ipAddress": "192.0.2.1", "start": maintenant, "lastAccess": maintenant,
                        "clients": {"c2": "cellule"}}],
        }
        self.fermees: list[str] = []
        self.deconnectes: list[str] = []
        self.auth_time = int(time.time())
        self.reglages = {"mbiling.double_auth_obligatoire": "non", "mbiling.suppression_jours": "30",
                         "mbiling.reauthentification_minutes": "5"}
        self.identifiants = {"u-marie": [{"id": "cr-mdp", "type": "password", "createdDate": maintenant},
                                         {"id": "cr-otp", "type": "otp", "userLabel": "Téléphone", "createdDate": maintenant},
                                         {"id": "cr-codes", "type": "recovery-authn-codes", "createdDate": maintenant}]}
        self.supprimes: list[str] = []
        self.comptes = {"u-marie": {"id": "u-marie", "email": "marie@exemple.test", "firstName": "Marie",
                                    "createdTimestamp": maintenant, "attributes": {"locale": ["fr"]}}}
        self.evenements = [
            {"time": maintenant, "type": "LOGIN", "userId": "u-marie", "clientId": "cellule", "ipAddress": "198.51.100.7"},
            {"time": maintenant - 1000, "type": "LOGIN_ERROR", "userId": "u-marie", "clientId": "compte",
             "ipAddress": "203.0.113.9", "error": "invalid_user_credentials"},
            {"time": maintenant - 2000, "type": "CODE_TO_TOKEN", "userId": "u-marie", "clientId": "compte"},
        ]
        self.lectures_evenements: list[dict] = []

    def jeton(self, **contenu) -> str:
        base = {"iss": EMETTEUR, "iat": int(time.time()), "exp": int(time.time()) + 300}
        return jwt.encode({**base, **contenu}, self.cle, algorithm="RS256", headers={"kid": "k1"})

    def __call__(self, requete: httpx.Request) -> httpx.Response:
        chemin, methode = requete.url.path, requete.method
        if chemin.endswith("/protocol/openid-connect/certs"):
            jwk = json.loads(jwt.algorithms.RSAAlgorithm.to_jwk(self.cle.public_key()))
            return httpx.Response(200, json={"keys": [{**jwk, "kid": "k1", "use": "sig", "alg": "RS256"}]})
        if chemin.endswith("/protocol/openid-connect/token"):
            champs = parse_qs(requete.content.decode())
            if champs["grant_type"] == ["client_credentials"]:
                return httpx.Response(200, json={"access_token": "jeton-api", "expires_in": 300})
            assert champs["code_verifier"][0], "PKCE obligatoire"
            return httpx.Response(200, json={"id_token": self.jeton(
                aud="compte", sub="u-marie", sid="s-navigateur", email="marie@exemple.test", nonce=self.nonce,
                auth_time=self.auth_time)})
        assert requete.headers["authorization"] == "Bearer jeton-api"
        if m := re.fullmatch(rf"{ADMIN}/users/([^/]+)/sessions", chemin):
            return httpx.Response(200, json=self.sessions.get(m[1], []))
        if (m := re.fullmatch(rf"{ADMIN}/sessions/([^/]+)", chemin)) and methode == "DELETE":
            self.fermees.append(m[1])
            for liste in self.sessions.values():
                liste[:] = [s for s in liste if s["id"] != m[1]]
            return httpx.Response(204)
        if (m := re.fullmatch(rf"{ADMIN}/users/([^/]+)/logout", chemin)) and methode == "POST":
            self.deconnectes.append(m[1])
            self.sessions[m[1]] = []
            return httpx.Response(204)
        if chemin == ADMIN and methode == "GET":
            return httpx.Response(200, json={"realm": "mbiling", "attributes": self.reglages})
        if m := re.fullmatch(rf"{ADMIN}/users/([^/]+)/credentials", chemin):
            return httpx.Response(200, json=self.identifiants.get(m[1], []))
        if (m := re.fullmatch(rf"{ADMIN}/users/([^/]+)/credentials/([^/]+)", chemin)) and methode == "DELETE":
            self.supprimes.append(m[2])
            self.identifiants[m[1]] = [c for c in self.identifiants.get(m[1], []) if c["id"] != m[2]]
            return httpx.Response(204)
        if m := re.fullmatch(rf"{ADMIN}/users/([^/]+)", chemin):
            if m[1] not in self.comptes:
                return httpx.Response(404)
            if methode == "PUT":
                self.comptes[m[1]] = json.loads(requete.content)
                return httpx.Response(204)
            return httpx.Response(200, json=self.comptes[m[1]])
        if chemin == f"{ADMIN}/events":
            self.lectures_evenements.append(dict(requete.url.params))
            return httpx.Response(200, json=[e for e in self.evenements if e["userId"] == requete.url.params.get("user")])
        return httpx.Response(404)


class FauxJournal:
    def __init__(self) -> None:
        self.entrees: list[dict] = []
        self.panne = False

    def __call__(self, requete: httpx.Request) -> httpx.Response:
        if self.panne:
            raise httpx.ConnectError("management injoignable")
        assert requete.headers["authorization"] == "Bearer jeton-journal"
        assert str(requete.url) == "http://management:8100/interne/journal"
        self.entrees.append(json.loads(requete.content))
        return httpx.Response(204)


class FauxRelais:
    def __init__(self) -> None:
        self.appareils = {
            "u-marie": [{"identifiant": "pc-marie", "nom": "PC-DE-MARIE", "systeme": "win32 10.0.22631",
                         "session": "s-pc", "cree": 1, "derniere_connexion": 2, "connecte": True},
                        {"identifiant": "pc-ancien", "nom": "VIEUX-PC", "systeme": "", "session": "s-expiree",
                         "cree": 1, "derniere_connexion": None, "connecte": False}],
            "u-paul": [{"identifiant": "pc-paul", "nom": "PC-DE-PAUL", "systeme": "", "session": "s-paul",
                        "cree": 1, "derniere_connexion": None, "connecte": True}],
        }
        self.revocations: list[dict] = []

    def __call__(self, requete: httpx.Request) -> httpx.Response:
        assert requete.headers["authorization"] == "Bearer jeton-relais"
        if requete.url.path == "/interne/appareils":
            return httpx.Response(200, json={"appareils": self.appareils.get(requete.url.params["utilisateur"], [])})
        if requete.url.path == "/interne/appareils/revoquer":
            demande = json.loads(requete.content)
            self.revocations.append(demande)
            return httpx.Response(200, json={"revoques": [
                a["identifiant"] for a in self.appareils.get(demande["utilisateur"], [])
                if (not demande["session"] or a["session"] == demande["session"])
                and (not demande["identifiant"] or a["identifiant"] == demande["identifiant"])]})
        return httpx.Response(404)


def _monter():
    comptes, relais, journal = FauxComptes(), FauxRelais(), FauxJournal()
    config = Config(url_publique=URL, emetteur=EMETTEUR, comptes_interne="http://comptes:8080/comptes",
                    royaume="mbiling", client_secret="secret-compte", cle="c" * 40,
                    relais_url="http://relais:8000", relais_jeton="jeton-relais", journal_jeton="jeton-journal")
    app = creer_app(config, transport=httpx.MockTransport(comptes), transport_relais=httpx.MockTransport(relais),
                    transport_journal=httpx.MockTransport(journal))
    return TestClient(app, base_url="https://exemple.test"), comptes, relais, journal


@pytest.fixture
def espace():
    client, comptes, relais, _ = _monter()
    return client, comptes, relais


@pytest.fixture
def espace_journal():
    return _monter()


def _connecter(client, comptes):
    aller = client.get("/compte/connexion", follow_redirects=False)
    params = parse_qs(urlparse(aller.headers["location"]).query)
    assert params["client_id"] == ["compte"] and params["code_challenge_method"] == ["S256"]
    comptes.nonce = params["nonce"][0]
    rep = client.get("/compte/retour", params={"code": "c", "state": params["state"][0]}, follow_redirects=False)
    assert rep.headers["location"] == "/compte/appareils"
    page = client.get("/compte/appareils")
    assert page.status_code == 200
    return re.search(r'name="csrf" value="([^"]+)"', page.text)[1], page.text


def test_sans_connexion_on_va_a_la_page_de_connexion(espace):
    client, _, _ = espace
    rep = client.get("/compte/appareils", follow_redirects=False)
    assert rep.status_code == 303 and rep.headers["location"] == "/compte/connexion"


def test_la_page_liste_mes_appareils_et_seulement_les_miens(espace):
    client, comptes, _ = espace
    _, page = _connecter(client, comptes)
    assert "PC-DE-MARIE" in page and "win32 10.0.22631" in page and "198.51.100.7" in page
    assert "VIEUX-PC" in page and "Session terminée" in page
    assert "cet appareil" in page
    assert "PC-DE-PAUL" not in page and "s-paul" not in page
    # L'onglet de la page affichée est marqué, et un lien ramène à Mbiling.
    assert '<a href="/compte/appareils" aria-current="page">Mes appareils</a>' in page
    assert '<a href="/compte/securite">Sécurité</a>' in page and '<a class="retour" href="/">← Retour à Mbiling</a>' in page
    assert '<body>' in page
    assert 'src="/compte/logo.png"' in page and client.get("/compte/logo.png").headers["content-type"] == "image/png"
    # Dans un cadre de Mbiling Web : la page se fond dans son corps.
    cadre = client.get("/compte/appareils", headers={"Sec-Fetch-Dest": "iframe"})
    assert '<body class="integre sans-menu">' in cadre.text
    assert "frame-ancestors 'self'" in cadre.headers["content-security-policy"]


def test_revoquer_un_pc_ferme_sa_session_et_coupe_ses_mains(espace):
    client, comptes, relais = espace
    csrf, _ = _connecter(client, comptes)
    rep = client.post("/compte/appareils/revoquer", data={"csrf": csrf, "session": "s-pc"})
    assert rep.status_code == 200 and "Appareil révoqué" in rep.text
    assert comptes.fermees == ["s-pc"]
    assert relais.revocations == [{"utilisateur": "u-marie", "session": "s-pc", "identifiant": ""}]


def test_revoquer_un_pc_dont_la_session_est_terminee(espace):
    client, comptes, relais = espace
    csrf, _ = _connecter(client, comptes)
    client.post("/compte/appareils/revoquer", data={"csrf": csrf, "appareil": "pc-ancien"})
    assert comptes.fermees == []
    assert relais.revocations == [{"utilisateur": "u-marie", "session": "", "identifiant": "pc-ancien"}]


def test_on_ne_peut_pas_revoquer_la_session_d_un_autre_compte(espace):
    client, comptes, relais = espace
    csrf, _ = _connecter(client, comptes)
    rep = client.post("/compte/appareils/revoquer", data={"csrf": csrf, "session": "s-paul"})
    assert rep.status_code == 404
    assert comptes.fermees == [] and relais.revocations == []


def test_sans_jeton_de_formulaire_rien_n_est_revoque(espace):
    client, comptes, relais = espace
    _connecter(client, comptes)
    assert client.post("/compte/appareils/revoquer", data={"session": "s-pc"}).status_code == 403
    assert client.post("/compte/appareils/tout", data={"csrf": "faux"}).status_code == 403
    assert comptes.fermees == [] and comptes.deconnectes == [] and relais.revocations == []


def test_tout_deconnecter(espace):
    client, comptes, relais = espace
    csrf, _ = _connecter(client, comptes)
    rep = client.post("/compte/appareils/tout", data={"csrf": csrf}, follow_redirects=False)
    assert rep.headers["location"] == "/compte/connexion"
    assert comptes.deconnectes == ["u-marie"]
    assert relais.revocations == [{"utilisateur": "u-marie", "session": "", "identifiant": ""}]


def test_revoquer_ma_propre_session_me_deconnecte(espace):
    client, comptes, _ = espace
    csrf, _ = _connecter(client, comptes)
    rep = client.post("/compte/appareils/revoquer", data={"csrf": csrf, "session": "s-navigateur"}, follow_redirects=False)
    assert rep.headers["location"] == "/compte/connexion"
    assert client.get("/compte/appareils", follow_redirects=False).headers["location"] == "/compte/connexion"


def test_une_session_fermee_ailleurs_renvoie_a_la_connexion(espace):
    client, comptes, _ = espace
    _connecter(client, comptes)
    comptes.sessions["u-marie"] = [s for s in comptes.sessions["u-marie"] if s["id"] != "s-navigateur"]
    assert client.get("/compte/appareils", follow_redirects=False).headers["location"] == "/compte/connexion"


# --- Sécurité, activité, données (C7, C8, C10) --------------------------------------------------

def _csrf(texte):
    return re.search(r'name="csrf" value="([^"]+)"', texte)[1]


def test_les_revocations_sont_inscrites_au_journal(espace_journal):
    client, comptes, _, journal = espace_journal
    csrf, _ = _connecter(client, comptes)
    client.post("/compte/appareils/revoquer", data={"csrf": csrf, "session": "s-pc"})
    assert [e["action"] for e in journal.entrees] == ["appareil révoqué"]
    assert journal.entrees[0]["qui"] == "marie@exemple.test" and journal.entrees[0]["detail"]["utilisateur"] == "u-marie"


def test_la_page_securite_montre_mes_facteurs(espace):
    client, comptes, _ = espace
    _connecter(client, comptes)
    page = client.get("/compte/securite")
    assert page.status_code == 200 and "Téléphone" in page.text
    assert "kc_action" not in page.text or "CONFIGURE_TOTP" in page.text


def test_une_action_ouvre_l_ecran_du_serveur_de_comptes_et_revient(espace):
    client, comptes, _ = espace
    _connecter(client, comptes)
    aller = client.get("/compte/connexion", params={"action": "CONFIGURE_TOTP"}, follow_redirects=False)
    params = parse_qs(urlparse(aller.headers["location"]).query)
    assert params["kc_action"] == ["CONFIGURE_TOTP"]
    comptes.nonce = params["nonce"][0]
    rep = client.get("/compte/retour", params={"code": "c", "state": params["state"][0], "kc_action_status": "success"},
                     follow_redirects=False)
    assert rep.headers["location"] == "/compte/securite?resultat=fait&action=CONFIGURE_TOTP"
    assert client.get(rep.headers["location"]).status_code == 200


def test_une_action_inconnue_est_ignoree(espace):
    client, _, _ = espace
    aller = client.get("/compte/connexion", params={"action": "DELETE_ACCOUNT"}, follow_redirects=False)
    assert "kc_action" not in parse_qs(urlparse(aller.headers["location"]).query)


def test_forcer_redemande_l_identite(espace):
    client, _, _ = espace
    aller = client.get("/compte/connexion", params={"forcer": "1", "suite": "/donnees"}, follow_redirects=False)
    assert parse_qs(urlparse(aller.headers["location"]).query)["max_age"] == ["0"]


def test_retirer_la_double_authentification(espace_journal):
    client, comptes, _, journal = espace_journal
    _connecter(client, comptes)
    csrf = _csrf(client.get("/compte/securite").text)
    rep = client.post("/compte/securite/double/retirer", data={"csrf": csrf})
    assert rep.status_code == 200 and "Double authentification retirée" in rep.text
    assert sorted(comptes.supprimes) == ["cr-codes", "cr-otp"]
    assert [e["action"] for e in journal.entrees] == ["double authentification retirée"]


def test_retirer_la_double_authentification_est_refuse_si_obligatoire(espace):
    client, comptes, _ = espace
    comptes.reglages["mbiling.double_auth_obligatoire"] = "oui"
    _connecter(client, comptes)
    csrf = _csrf(client.get("/compte/securite").text)
    rep = client.post("/compte/securite/double/retirer", data={"csrf": csrf})
    assert rep.status_code == 403 and "obligatoire" in rep.text
    assert comptes.supprimes == []


def test_retirer_la_double_authentification_exige_une_connexion_recente(espace):
    client, comptes, _ = espace
    comptes.auth_time = int(time.time()) - 3600
    _connecter(client, comptes)
    csrf = _csrf(client.get("/compte/securite").text)
    rep = client.post("/compte/securite/double/retirer", data={"csrf": csrf})
    assert rep.status_code == 403 and "forcer=1" in rep.text
    assert comptes.supprimes == []


def test_l_activite_montre_mes_connexions_et_echecs(espace):
    client, comptes, _ = espace
    _connecter(client, comptes)
    page = client.get("/compte/activite")
    assert page.status_code == 200
    assert "198.51.100.7" in page.text and "203.0.113.9" in page.text
    assert comptes.lectures_evenements[-1]["user"] == "u-marie"


def test_l_export_rend_mes_donnees_sans_secret(espace_journal):
    client, comptes, _, journal = espace_journal
    _connecter(client, comptes)
    rep = client.get("/compte/donnees/export")
    assert rep.status_code == 200 and "attachment" in rep.headers["content-disposition"]
    contenu = rep.json()
    assert contenu["compte"]["email"] == "marie@exemple.test"
    assert {f["type"] for f in contenu["facteurs_de_connexion"]} == {"password", "otp", "recovery-authn-codes"}
    assert [pc["nom"] for pc in contenu["pc"]] == ["PC-DE-MARIE", "VIEUX-PC"]
    assert "secretData" not in rep.text and "jeton" not in rep.text
    assert [e["action"] for e in journal.entrees] == ["données exportées"]


def test_demander_puis_annuler_la_suppression(espace_journal):
    client, comptes, _, journal = espace_journal
    _connecter(client, comptes)
    csrf = _csrf(client.get("/compte/donnees").text)
    refus = client.post("/compte/donnees/supprimer", data={"csrf": csrf, "confirmation": "oui"})
    assert refus.status_code == 400 and "mbiling_suppression" not in comptes.comptes["u-marie"]["attributes"]
    rep = client.post("/compte/donnees/supprimer", data={"csrf": csrf, "confirmation": "SUPPRIMER"})
    assert rep.status_code == 200 and "Suppression demandée" in rep.text
    attributs = comptes.comptes["u-marie"]["attributes"]
    assert attributs["mbiling_suppression"] == ["demandee"] and attributs["locale"] == ["fr"]
    assert int(attributs["mbiling_suppression_le"][0]) - int(attributs["mbiling_suppression_demandee_le"][0]) == 30 * 86400
    rep = client.post("/compte/donnees/annuler", data={"csrf": csrf})
    assert rep.status_code == 200 and "Suppression annulée" in rep.text
    assert comptes.comptes["u-marie"]["attributes"] == {"locale": ["fr"]}
    assert [e["action"] for e in journal.entrees] == ["suppression du compte demandée", "suppression du compte annulée"]


def test_la_suppression_exige_une_connexion_recente(espace):
    client, comptes, _ = espace
    comptes.auth_time = int(time.time()) - 3600
    _connecter(client, comptes)
    csrf = _csrf(client.get("/compte/donnees").text)
    rep = client.post("/compte/donnees/supprimer", data={"csrf": csrf, "confirmation": "SUPPRIMER"})
    assert rep.status_code == 403 and "mbiling_suppression" not in comptes.comptes["u-marie"]["attributes"]


def test_un_journal_injoignable_ne_bloque_pas(espace_journal):
    client, comptes, _, journal = espace_journal
    journal.panne = True
    _connecter(client, comptes)
    csrf = _csrf(client.get("/compte/donnees").text)
    assert client.post("/compte/donnees/annuler", data={"csrf": csrf}).status_code == 200
