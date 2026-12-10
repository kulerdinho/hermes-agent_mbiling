"""Management, écran Sécurité et tâches de fond (C4, C7, C8, C10) : réglages appliqués au serveur de
comptes, copie de son journal sans doublon, suppressions de comptes échues, route interne du journal
de « Mon compte ». Le serveur de comptes est remplacé par un double en mémoire."""
from __future__ import annotations

import httpx
import pytest
from cryptography.fernet import Fernet
from fastapi.testclient import TestClient

from mbiling_cloud.management import securite, taches
from mbiling_cloud.management.app import Config, creer_app
from mbiling_cloud.management.evenements import ligne_evenement, nouveaux
from mbiling_cloud.management.keycloak import ErreurComptes
from mbiling_cloud.management.stockage import Stockage


class DoubleComptes:
    def __init__(self) -> None:
        self.evts: list[dict] = []
        self.admin: list[dict] = []
        self.comptes: list[dict] = []
        self.supprimes: list[str] = []
        self.deconnectes: list[str] = []
        self.reglages: dict[str, str] = {}
        self.par_defaut: list[tuple] = []
        self.actions: list[tuple] = []
        self.evenements_regles: list[tuple] = []
        self.google: dict | None = None
        self.avec_otp: set[str] = set()
        self.echec_suppression = False
        self.smtp = True
        self.inscription: list[bool] = []

    def evenements(self, *, utilisateur=None, premier=0, maximum=100):
        recents = sorted(self.evts, key=lambda e: -e["time"])
        return recents[premier:premier + maximum]

    def evenements_admin(self, *, premier=0, maximum=100):
        return sorted(self.admin, key=lambda e: -e["time"])[premier:premier + maximum]

    def avec_attribut(self, cle, valeur):
        return [c for c in self.comptes if (c.get("attributes") or {}).get(cle) == [valeur]]

    def deconnecter_partout(self, utilisateur):
        self.deconnectes.append(utilisateur)

    def supprimer_utilisateur(self, utilisateur):
        if self.echec_suppression:
            raise ErreurComptes("refusé (500)")
        self.supprimes.append(utilisateur)

    def poser_reglages(self, r):
        self.reglages.update(r)

    def action_par_defaut(self, action, active):
        self.par_defaut.append((action, active))

    def tous(self):
        return self.comptes

    def a_double_authentification(self, utilisateur):
        return utilisateur in self.avec_otp

    def action_requise(self, utilisateur, action, presente):
        self.actions.append((utilisateur, action, presente))

    def regler_evenements(self, jours, types):
        self.evenements_regles.append((jours, types))

    def poser_inscription(self, ouverte):
        if ouverte and not self.smtp:
            raise ErreurComptes("envoi des emails non réglé")
        self.inscription.append(ouverte)

    def fournisseur(self, alias):
        return self.google

    def poser_fournisseur(self, representation):
        self.google = representation


class DoubleRelais:
    def __init__(self) -> None:
        self.revoques: list[str] = []

    def revoquer(self, utilisateur, *, session="", identifiant=""):
        self.revoques.append(utilisateur)
        return [f"pc-{utilisateur}"]


@pytest.fixture
def stockage(tmp_path):
    return Stockage(tmp_path / "m.db", Fernet(Fernet.generate_key()))


def _evt(t, type_="LOGIN", utilisateur="u1", **plus):
    return {"time": t, "type": type_, "userId": utilisateur, "clientId": "cellule", "ipAddress": "198.51.100.7", **plus}


# --- Journal du serveur de comptes (C8) ---------------------------------------------------------

def test_le_curseur_ne_recopie_jamais_deux_fois(stockage):
    comptes = DoubleComptes()
    comptes.evts = [_evt(1000), _evt(2000, "LOGIN_ERROR", error="invalid_user_credentials")]
    assert taches.importer_evenements(comptes, stockage) == 2
    assert taches.importer_evenements(comptes, stockage) == 0
    comptes.evts.append(_evt(2000, "LOGOUT"))  # même milliseconde que le dernier copié
    comptes.evts.append(_evt(3000))
    assert taches.importer_evenements(comptes, stockage) == 2
    actions = [l["action"] for l in reversed(stockage.journal(20))]
    assert len(actions) == 4 and stockage.journal_intact()


def test_le_curseur_lit_plusieurs_pages():
    lot = [_evt(t) for t in range(1, 251)]
    lire = lambda premier, maximum: sorted(lot, key=lambda e: -e["time"])[premier:premier + maximum]  # noqa: E731
    trouves, curseur = nouveaux(lire, None, par_page=100)
    assert [e["time"] for e in trouves] == list(range(1, 251)) and curseur["temps"] == 250
    trouves, _ = nouveaux(lire, curseur, par_page=100)
    assert trouves == []


def test_les_evenements_techniques_ne_sont_pas_copies(stockage):
    comptes = DoubleComptes()
    comptes.evts = [_evt(1000, "CODE_TO_TOKEN"), _evt(2000, "REFRESH_TOKEN")]
    assert taches.importer_evenements(comptes, stockage) == 0
    assert ligne_evenement(_evt(1, "LOGIN_ERROR", error="invalid_user_credentials"))["erreur"]


# --- Suppressions échues (C10) ------------------------------------------------------------------

def _a_supprimer(utilisateur, echeance):
    return {"id": utilisateur, "email": f"{utilisateur}@exemple.test", "attributes": {
        taches.SUPPRESSION: ["demandee"], taches.SUPPRESSION_LE: [str(echeance)],
        taches.SUPPRESSION_DEMANDEE_LE: ["1"]}}


def test_seuls_les_comptes_echus_sont_supprimes(stockage):
    comptes, relais = DoubleComptes(), DoubleRelais()
    comptes.comptes = [_a_supprimer("u-echu", 100), _a_supprimer("u-plus-tard", 10_000), {"id": "u-normal"}]
    assert taches.executer_suppressions(comptes, relais, stockage, maintenant=5000) == ["u-echu"]
    assert relais.revoques == ["u-echu"] and comptes.deconnectes == ["u-echu"] and comptes.supprimes == ["u-echu"]
    ligne = stockage.journal(1)[0]
    assert ligne["action"] == "compte supprimé (demande de l'utilisateur)" and ligne["detail"]["pc_revoques"] == ["pc-u-echu"]


def test_un_echec_de_suppression_est_journalise(stockage):
    comptes, relais = DoubleComptes(), DoubleRelais()
    comptes.comptes = [_a_supprimer("u-echu", 100)]
    comptes.echec_suppression = True
    assert taches.executer_suppressions(comptes, relais, stockage, maintenant=5000) == []
    assert stockage.journal(1)[0]["action"] == "suppression de compte en échec"


# --- Réglages de sécurité (C4, C7) --------------------------------------------------------------

FORMULAIRE = {"suppression_jours": "30", "evenements_jours": "365", "reauthentification_minutes": "5"}


def test_les_bornes_du_formulaire():
    _, _, erreurs = securite.lire_formulaire({**FORMULAIRE, "suppression_jours": "0", "reauthentification_minutes": "x"})
    assert len(erreurs) == 2
    nouveau, secret, erreurs = securite.lire_formulaire({**FORMULAIRE, "double_auth_obligatoire": "on"})
    assert erreurs == [] and secret is None and nouveau["double_auth_obligatoire"] is True


def test_rendre_la_double_authentification_obligatoire(stockage):
    comptes = DoubleComptes()
    comptes.comptes = [{"id": "u-sans"}, {"id": "u-avec"}, {"id": "sa", "username": "service-account-management-api"}]
    comptes.avec_otp = {"u-avec"}
    nouveau, _, _ = securite.lire_formulaire({**FORMULAIRE, "double_auth_obligatoire": "on"})
    assert securite.appliquer(comptes, nouveau, {"double_auth_obligatoire": False}, None) == []
    assert comptes.reglages["double_auth_obligatoire"] == "oui"
    assert comptes.par_defaut == [("CONFIGURE_TOTP", True)]
    assert comptes.actions == [("u-sans", "CONFIGURE_TOTP", True)]
    assert comptes.evenements_regles[0][0] == 365 and "LOGIN" in comptes.evenements_regles[0][1]
    assert comptes.google is None


def test_google_sans_secret_n_est_pas_active():
    comptes = DoubleComptes()
    nouveau, _, _ = securite.lire_formulaire({**FORMULAIRE, "google_actif": "on", "google_client_id": "id.apps"})
    remarques = securite.appliquer(comptes, nouveau, {}, None)
    assert remarques and comptes.google is None


def test_google_lie_seulement_les_comptes_existants_par_defaut():
    comptes = DoubleComptes()
    nouveau, secret, _ = securite.lire_formulaire({**FORMULAIRE, "google_actif": "on", "google_client_id": "id.apps",
                                                   "google_secret": "s3cret"})
    assert securite.appliquer(comptes, nouveau, {}, secret) == []
    assert comptes.google["enabled"] and comptes.google["config"]["clientSecret"] == "s3cret"
    assert comptes.google["firstBrokerLoginFlowAlias"] == securite.FLUX_LIAISON
    # Le secret n'est pas renvoyé : l'ancien est gardé.
    nouveau, secret, _ = securite.lire_formulaire({**FORMULAIRE, "google_actif": "on", "google_client_id": "id2.apps",
                                                   "google_creation": "on"})
    securite.appliquer(comptes, nouveau, {}, secret)
    assert comptes.google["config"]["clientSecret"] == "s3cret" and comptes.google["config"]["clientId"] == "id2.apps"
    assert comptes.google["firstBrokerLoginFlowAlias"] == securite.FLUX_CREATION


def test_ouvrir_puis_fermer_l_inscription():
    comptes = DoubleComptes()
    nouveau, _, _ = securite.lire_formulaire(FORMULAIRE)
    securite.appliquer(comptes, nouveau, {"inscription_ouverte": False}, None)
    assert comptes.inscription == []  # inchangée : le serveur de comptes n'est pas touché
    ouvert, _, _ = securite.lire_formulaire({**FORMULAIRE, "inscription_ouverte": "on"})
    assert securite.appliquer(comptes, ouvert, {"inscription_ouverte": False}, None) == []
    securite.appliquer(comptes, nouveau, {"inscription_ouverte": True}, None)
    assert comptes.inscription == [True, False]


def test_l_inscription_reste_fermee_sans_envoi_d_emails():
    comptes = DoubleComptes()
    comptes.smtp = False
    ouvert, _, _ = securite.lire_formulaire({**FORMULAIRE, "inscription_ouverte": "on"})
    remarques = securite.appliquer(comptes, ouvert, {}, None)
    assert remarques and "emails" in remarques[0] and ouvert["inscription_ouverte"] is False
    assert comptes.inscription == []


# --- Route interne du journal --------------------------------------------------------------------

@pytest.fixture
def interne(tmp_path, monkeypatch):
    for nom in ("MBILING_EMAIL_SERVEUR", "MBILING_EMAIL_MOT_DE_PASSE"):
        monkeypatch.delenv(nom, raising=False)
    config = Config(url_publique="https://exemple.test/management", emetteur="https://exemple.test/comptes/realms/mbiling",
                    comptes_interne="http://comptes:8080/comptes", royaume="mbiling", client_secret="s", api_secret="s",
                    cle="c" * 40, base=tmp_path / "m.db", relais_url="http://relais:8000", relais_jeton="jeton-relais",
                    journal_jeton="jeton-journal", taches=False)
    app = creer_app(config, transport=httpx.MockTransport(lambda r: httpx.Response(404)))
    return TestClient(app, base_url="http://management:8100"), tmp_path / "m.db"


def test_mon_compte_inscrit_une_action_connue(interne):
    client, base = interne
    rep = client.post("/interne/journal", headers={"Authorization": "Bearer jeton-journal"},
                      json={"qui": "marie@exemple.test", "action": "données exportées", "detail": {"utilisateur": "u1"},
                            "ip": "203.0.113.5"})
    assert rep.status_code == 204
    s = Stockage(base, Fernet(Fernet.generate_key()))
    ligne = s.journal(1)[0]
    assert ligne["action"] == "données exportées" and ligne["detail"]["source"] == "Mon compte"


def test_la_route_interne_refuse_un_autre_jeton_ou_une_action_inconnue(interne):
    client, _ = interne
    corps = {"qui": "x", "action": "données exportées"}
    assert client.post("/interne/journal", json=corps).status_code == 401
    assert client.post("/interne/journal", headers={"Authorization": "Bearer jeton-relais"}, json=corps).status_code == 401
    assert client.post("/interne/journal", headers={"Authorization": "Bearer jeton-journal"},
                       json={"qui": "x", "action": "compte supprimé"}).status_code == 400
