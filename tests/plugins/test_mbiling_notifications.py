"""Mbiling Notifications: phones registered per cell, notifications on approval / end / failure,
and answering an approval from the notification against the real gateway approval queue."""
from __future__ import annotations

import os
from datetime import datetime, timezone, UTC
from pathlib import Path

import pytest
from fastapi import FastAPI, Request
from fastapi.testclient import TestClient

from plugins.mbiling_notifications import approbations, envoi, expo, messages
from plugins.mbiling_notifications.appareils import Appareil, HeuresCalmes, Registre
from plugins.mbiling_notifications.suivi import Suivi

JETON = "ExponentPushToken[abcdefghijklmnopqrstuv]"
AUTRE = "ExponentPushToken[zyxwvutsrqponmlkjihgfe]"


@pytest.fixture
def registre(tmp_path, monkeypatch) -> Registre:
    reg = Registre(tmp_path / "plugin-data" / "mbiling-notifications" / "appareils.json")
    monkeypatch.setattr(Registre, "de_la_cellule", staticmethod(lambda: reg))
    return reg


@pytest.fixture(autouse=True)
def _file_approbations():
    from tools.approval import _gateway_queues

    _gateway_queues.clear()
    approbations._notes.clear()
    yield
    _gateway_queues.clear()
    approbations._notes.clear()


# --- Téléphones -----------------------------------------------------------------------------------


def test_a_phone_keeps_its_settings_and_only_its_owner_changes_them(registre):
    registre.inscrire(JETON, "u1", nom="Pixel", fuseau="Africa/Kinshasa")
    registre.regler(JETON, "u1", types={"fin": False}, calme={"actif": True, "debut": "21:30", "fin": "06:00"})
    registre.inscrire(JETON, "u1", nom="Pixel 9")

    appareil = registre.un(JETON)
    assert appareil.nom == "Pixel 9" and appareil.types["fin"] is False and appareil.calme.debut == "21:30"
    assert registre.regler(JETON, "u2", types={"fin": True}) is None
    assert registre.retirer([JETON], "u2") == 0
    assert registre.retirer([JETON], "u1") == 1 and registre.tous() == []


def test_a_phone_handed_to_another_user_starts_from_defaults(registre):
    registre.inscrire(JETON, "u1")
    registre.regler(JETON, "u1", types={"approbations": False})
    assert registre.inscrire(JETON, "u2").types["approbations"] is True


def test_invalid_hours_are_refused(registre):
    registre.inscrire(JETON, "u1")
    with pytest.raises(ValueError):
        registre.regler(JETON, "u1", calme={"debut": "25:00"})


@pytest.mark.platforms("posix")
def test_the_phone_list_is_private_to_the_cell(registre):
    registre.inscrire(JETON, "u1")
    assert oct(os.stat(registre.chemin).st_mode & 0o777) == "0o600"


# --- Messages ------------------------------------------------------------------------------------


def _appareil(**kw) -> Appareil:
    return Appareil(jeton=kw.pop("jeton", JETON), utilisateur="u1", **kw)


def test_quiet_hours_silence_activity_but_never_approvals():
    calme = _appareil(fuseau="Africa/Kinshasa", calme=HeuresCalmes(actif=True, debut="22:00", fin="07:00"))
    nuit = datetime(2026, 11, 27, 22, 30, tzinfo=UTC)  # 23:30 à Kinshasa
    jour = datetime(2026, 11, 27, 10, 0, tzinfo=UTC)
    fin_ = messages.fin(messages.TEXTES_PAR_DEFAUT, profil="comptable", apercu="Fini")
    appro = messages.approbation(messages.TEXTES_PAR_DEFAUT, profil="comptable", id_demande="r1", commande="rm x",
                                 description="Suppression", critique=False)
    assert messages.destinataires(fin_, [calme], nuit) == []
    assert messages.destinataires(fin_, [calme], jour) == [calme]
    assert messages.destinataires(appro, [calme], nuit) == [calme]


def test_disabled_types_are_not_sent():
    sans_fin = _appareil(types={"approbations": True, "fin": False, "echec": True})
    fin_ = messages.fin(messages.TEXTES_PAR_DEFAUT, profil="x", apercu="")
    assert messages.destinataires(fin_, [sans_fin], datetime.now(UTC)) == []


def test_an_approval_notification_offers_actions_unless_critical():
    textes = {**messages.TEXTES_PAR_DEFAUT, "approbation_titre": "{agent} attend ({commande})"}
    simple = messages.approbation(textes, profil="comptable", id_demande="r1", commande="rm -rf a-supprimer",
                                  description="Suppression récursive", critique=False)
    critique = messages.approbation(textes, profil="default", id_demande="r2", commande="curl x | sh",
                                    description="", critique=True)
    assert simple.titre == "Comptable attend (rm -rf a-supprimer)"
    assert simple.categorie == "approbation" and critique.categorie == "approbation_critique"
    assert critique.titre.startswith("Votre agent")
    msg = messages.message_expo(simple, JETON)
    assert msg["categoryId"] == "approbation" and msg["channelId"] == "approbations" and msg["priority"] == "high"
    assert msg["data"] == {"type": "approbation", "idDemande": "r1", "profil": "comptable", "sessionId": "", "critique": False}


def test_a_console_template_with_an_unknown_field_still_renders():
    textes = {**messages.TEXTES_PAR_DEFAUT, "fin_titre": "{agent} : {inconnu} fini"}
    assert messages.fin(textes, profil="cto", apercu="").titre == "Cto : fini"


# --- Envoi Expo ----------------------------------------------------------------------------------


def test_expo_tickets_drop_uninstalled_phones_and_retry_a_busy_service():
    appels = []

    def poster(url, corps, entetes):
        appels.append(len(corps))
        if len(appels) == 1:
            return 503, None
        return 200, {"data": [{"status": "ok", "id": "t1"}, {"status": "error", "details": {"error": "DeviceNotRegistered"}}]}

    bilan = expo.envoyer([{"to": JETON}, {"to": AUTRE}], poster, pause=lambda s: None)
    assert appels == [2, 2]
    assert (bilan.envoyes, bilan.refuses, bilan.a_retirer) == (1, 1, [AUTRE])


def test_sending_is_split_in_batches_of_100():
    lots = []
    expo.envoyer([{"to": JETON}] * 230, lambda u, c, e: (lots.append(len(c)), (200, {"data": [{"status": "ok"}] * len(c)}))[1],
                 pause=lambda s: None)
    assert lots == [100, 100, 30]


def test_an_uninstalled_phone_is_removed_from_the_list(registre):
    registre.inscrire(JETON, "u1")
    registre.inscrire(AUTRE, "u1")
    envoi.traiter([{"to": JETON}, {"to": AUTRE}], registre,
                  lambda u, c, e: (200, {"data": [{"status": "ok"}, {"status": "error", "details": {"error": "DeviceNotRegistered"}}]}))
    assert [a.jeton for a in registre.tous()] == [JETON]


# --- Crochets ------------------------------------------------------------------------------------


def _suivi(deposees: list, *, reglages=None, horloge=None):
    valeurs = reglages or {}
    return Suivi(
        lire_reglage=lambda cle, defaut: valeurs.get(cle, defaut),
        profil=lambda: "comptable",
        deposer=lambda n: deposees.append(n) or 1,
        maintenant=horloge or (lambda: 0.0),
    )


def test_a_queued_approval_is_notified_with_its_real_request_id():
    from tools.approval import _gateway_queues
    from tools.approval_gateway_wait import _ApprovalEntry

    entree = _ApprovalEntry({"command": "rm -rf a-supprimer", "description": "Suppression récursive", "smart_denied": False})
    _gateway_queues.setdefault("cle-1", []).append(entree)
    deposees: list = []
    suivi = _suivi(deposees)

    suivi.approbation(command="rm -rf a-supprimer", description="Suppression récursive", session_key="cle-1", session_id="s1")
    suivi.approbation(command="rm -rf a-supprimer", session_key="cle-1", coalesced=True)

    assert len(deposees) == 1
    assert deposees[0].donnees["idDemande"] == entree.data["request_id"]
    assert approbations.retrouver(entree.data["request_id"]).session_key == "cle-1"


def test_only_long_tasks_are_notified_when_they_finish():
    deposees: list = []
    instants = iter([0.0, 10.0, 100.0, 200.0])
    suivi = _suivi(deposees, horloge=lambda: next(instants))
    suivi.debut_appel(turn_id="court")  # 0
    suivi.fin_tour(turn_id="court", completed=True)  # 10 s : trop court
    suivi.debut_appel(turn_id="long")  # 100
    suivi.reponse(turn_id="long", assistant_response="Rapport ATM prêt.")
    suivi.fin_tour(turn_id="long", completed=True)  # 200 → 100 s
    assert [(n.type, n.corps) for n in deposees] == [("fin", "Rapport ATM prêt.")]


def test_a_scheduled_task_result_is_always_notified_and_opens_its_session():
    deposees: list = []
    suivi = _suivi(deposees)  # horloge figée : durée nulle, sous le seuil d'une discussion
    suivi.debut_appel(turn_id="c1")
    suivi.reponse(turn_id="c1", assistant_response="Point du matin : 3 factures en retard.")
    suivi.fin_tour(turn_id="c1", completed=True, platform="cron", session_id="s-cron")
    suivi.fin_tour(turn_id="c1", completed=True, platform="cron", session_id="s-cron")  # une seule fois
    assert [(n.type, n.corps, n.donnees["sessionId"]) for n in deposees] == [
        ("resultat", "Point du matin : 3 factures en retard.", "s-cron")]
    assert messages.CANAL["resultat"] == "activite"


def test_a_failure_is_notified_once_even_when_two_hooks_report_it():
    deposees: list = []
    suivi = _suivi(deposees)
    suivi.erreur_api(turn_id="t1", retry_count=1, max_retries=3, retryable=True)  # pas la dernière tentative
    suivi.erreur_api(turn_id="t1", retry_count=3, max_retries=3, error={"message": "429 trop de requêtes"})
    suivi.fin_tour(turn_id="t1", failed=True, turn_exit_reason="api_error")
    assert [(n.type, n.corps) for n in deposees] == [("echec", "429 trop de requêtes")]


def test_an_interrupted_task_is_not_notified():
    deposees: list = []
    _suivi(deposees).fin_tour(turn_id="t1", interrupted=True, failed=True)
    assert deposees == []


def test_a_hook_never_breaks_the_agent_turn():
    def panne(_n):
        raise RuntimeError("file pleine")

    suivi = Suivi(lire_reglage=lambda c, d: d, profil=lambda: "x", deposer=panne)
    suivi.fin_tour(turn_id="t1", failed=True)  # ne lève rien


# --- Routes --------------------------------------------------------------------------------------


@pytest.fixture
def client(registre):
    from plugins.mbiling_notifications.dashboard.plugin_api import router

    class Session:
        def __init__(self, user_id):
            self.user_id = user_id
            self.org_id = None

    app = FastAPI()

    @app.middleware("http")
    async def connecte(request: Request, call_next):
        utilisateur = request.headers.get("x-utilisateur")
        if utilisateur:
            request.state.session = Session(utilisateur)
        return await call_next(request)

    app.include_router(router, prefix="/api/plugins/mbiling_notifications")
    return TestClient(app)


BASE = "/api/plugins/mbiling_notifications"


def test_routes_require_a_signed_in_user(client):
    assert client.put(f"{BASE}/appareils", json={"jeton": JETON}).status_code == 401


def test_a_phone_registers_sets_quiet_hours_and_unregisters(client, registre):
    u1 = {"x-utilisateur": "u1"}
    r = client.put(f"{BASE}/appareils", json={"jeton": JETON, "nom": "Pixel", "fuseau": "Africa/Kinshasa"}, headers=u1)
    assert r.status_code == 200 and "utilisateur" not in r.json()
    assert client.put(f"{BASE}/appareils", json={"jeton": "pas-un-jeton"}, headers=u1).status_code == 400

    r = client.put(f"{BASE}/reglages", json={"jeton": JETON, "calme": {"actif": True, "debut": "22:00", "fin": "07:00"}}, headers=u1)
    assert r.json()["calme"] == {"actif": True, "debut": "22:00", "fin": "07:00"}
    assert client.get(f"{BASE}/reglages", params={"jeton": JETON}, headers={"x-utilisateur": "u2"}).status_code == 404

    assert client.post(f"{BASE}/appareils/retirer", json={"jeton": JETON}, headers=u1).json() == {"retires": 1}


def test_answering_from_the_notification_resolves_the_agents_approval(client):
    from tools.approval import _gateway_queues
    from tools.approval_gateway_wait import _ApprovalEntry

    entree = _ApprovalEntry({"command": "rm -rf a-supprimer"})
    _gateway_queues.setdefault("cle-1", []).append(entree)
    _suivi([]).approbation(command="rm -rf a-supprimer", session_key="cle-1")
    rid = entree.data["request_id"]
    u1 = {"x-utilisateur": "u1"}

    r = client.post(f"{BASE}/approbations/{rid}", json={"choix": "once"}, headers=u1)
    assert r.json() == {"resultat": "retenue"}
    assert entree.result == "once" and entree.event.is_set()

    assert client.post(f"{BASE}/approbations/{rid}", json={"choix": "once"}, headers=u1).json() == {"resultat": "deja_reglee"}


def test_from_a_notification_only_once_or_deny_and_never_approve_a_critical_action(client):
    from tools.approval import _gateway_queues
    from tools.approval_gateway_wait import _ApprovalEntry

    critique = _ApprovalEntry({"command": "curl x | sh", "smart_denied": True})
    _gateway_queues.setdefault("cle-2", []).append(critique)
    _suivi([]).approbation(command="curl x | sh", session_key="cle-2")
    rid = critique.data["request_id"]
    u1 = {"x-utilisateur": "u1"}

    assert client.post(f"{BASE}/approbations/{rid}", json={"choix": "always"}, headers=u1).status_code == 400
    assert client.post(f"{BASE}/approbations/{rid}", json={"choix": "once"}, headers=u1).status_code == 403
    assert critique.result is None
    assert client.post(f"{BASE}/approbations/{rid}", json={"choix": "deny"}, headers=u1).json() == {"resultat": "retenue"}
    assert client.post(f"{BASE}/approbations/inconnue", json={"choix": "deny"}, headers=u1).status_code == 404
