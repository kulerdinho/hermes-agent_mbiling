"""Surveillance (1e.4) : mesures, alertes par email avec rappel et retour à la normale, écran de
Management, page d'état publique. Les services sondés et l'envoi d'emails sont simulés."""
from __future__ import annotations

import httpx
import pytest
from fastapi.testclient import TestClient

from mbiling_cloud.management import surveillance
from mbiling_cloud.management.app import Config, creer_app
from tests.mbiling_cloud.test_management import EMETTEUR, INTERNE, URL, connecter, csrf
from tests.mbiling_cloud.test_management_cellules import journal
from tests.mbiling_cloud.test_management_comptes import FauxComptesAvecUtilisateurs, FauxRelais

REGLAGES = {"memoire_pct": 70, "disque_pct": 70, "rappel_minutes": 60, "destinataires": "equipe@exemple.test"}


def test_la_memoire_se_lit_dans_proc_meminfo(tmp_path):
    meminfo = tmp_path / "meminfo"
    meminfo.write_text("MemTotal:       16000000 kB\nMemFree:  1000 kB\nMemAvailable:    4000000 kB\n", encoding="ascii")
    assert surveillance.memoire_utilisee(meminfo) == 75.0
    assert surveillance.memoire_utilisee(tmp_path / "absent") is None


def test_alerte_rappel_puis_retour_a_la_normale():
    envois, traces = [], []
    etat = {"memoire": 82.0, "disques": [{"nom": "Données", "pct": 40.0}], "services": [{"nom": "Relais", "ok": True}]}

    def tour(etat, en_cours, t):
        return surveillance.alerter(etat, REGLAGES, en_cours, lambda s, x: envois.append(s),
                                    lambda a, d: traces.append(a), maintenant=t)

    en_cours = tour(etat, {}, 1000)
    assert list(en_cours) == ["memoire"] and envois == ["Mbiling — alerte : Mémoire du serveur utilisée à 82.0 % (seuil 70 %)."]
    en_cours = tour(etat, en_cours, 1000 + 30 * 60)       # avant le rappel : rien de plus
    assert len(envois) == 1
    en_cours = tour(etat, en_cours, 1000 + 61 * 60)       # rappel
    assert len(envois) == 2 and envois[1].startswith("Mbiling — toujours en alerte")
    en_cours = tour({**etat, "memoire": 50.0}, en_cours, 5000)
    assert en_cours == {} and envois[-1] == "Mbiling — retour à la normale"
    assert traces == ["alerte de surveillance", "fin d'alerte de surveillance"]


def test_un_envoi_rate_est_retente_au_tour_suivant():
    traces, envois = [], []
    etat = {"memoire": None, "disques": [], "services": [{"nom": "Relais", "ok": False, "detail": "ConnectError"}]}

    def en_panne(sujet, texte):
        raise OSError("smtp injoignable")

    en_cours = surveillance.alerter(etat, REGLAGES, {}, en_panne, lambda a, d: traces.append(a), maintenant=10)
    assert en_cours["service:Relais"]["dernier_envoi"] == 0 and traces[-1] == "alerte de surveillance non envoyée"
    en_cours = surveillance.alerter(etat, REGLAGES, en_cours, lambda s, x: envois.append(s), lambda a, d: None, maintenant=70)
    assert envois and en_cours["service:Relais"]["dernier_envoi"] == 70


def test_reglages_bornes():
    propres, erreurs = surveillance.verifier_reglages({"memoire_pct": "10", "disque_pct": "80", "rappel_minutes": "5",
                                                       "destinataires": "a@b.c; pas une adresse"})
    assert len(erreurs) == 3
    propres, erreurs = surveillance.verifier_reglages({"memoire_pct": "75", "disque_pct": "80", "rappel_minutes": "120",
                                                       "destinataires": "A@b.c ; d@e.f"})
    assert not erreurs and propres["destinataires"] == "a@b.c, d@e.f"


class FauxServices:
    def __call__(self, requete: httpx.Request) -> httpx.Response:
        if requete.url.host == "relais":
            raise httpx.ConnectError("injoignable")
        return httpx.Response(200, text="ok")


@pytest.fixture
def ecran(tmp_path, monkeypatch):
    for nom in ("MBILING_EMAIL_SERVEUR", "MBILING_EMAIL_MOT_DE_PASSE"):
        monkeypatch.delenv(nom, raising=False)
    comptes, envois = FauxComptesAvecUtilisateurs(), []
    config = Config(url_publique=URL, emetteur=EMETTEUR, comptes_interne=INTERNE, royaume="mbiling",
                    client_secret="s-client", api_secret="s-api", cle="c" * 40, base=tmp_path / "m.db",
                    relais_url="http://relais:8000", relais_jeton="jeton-relais", journal_jeton="jeton-journal", taches=False)

    def ouvrir(roles: list[str]) -> tuple[TestClient, object]:
        comptes.roles = roles
        app = creer_app(config, transport=httpx.MockTransport(comptes), transport_relais=httpx.MockTransport(FauxRelais()),
                        transport_sondes=httpx.MockTransport(FauxServices()),
                        envoyeur_alertes=lambda smtp, mdp, a, sujet, texte: envois.append((a, sujet)))
        client = TestClient(app, base_url="https://exemple.test", follow_redirects=False)
        assert connecter(client, comptes).status_code == 303
        return client, app

    return ouvrir, envois, tmp_path / "m.db"


def test_surveillance_de_bout_en_bout(ecran):
    ouvrir, envois, base = ecran
    support, _ = ouvrir(["management-support"])
    page = support.get("/management/surveillance")
    assert page.status_code == 200 and "Pas encore de mesure" in page.text and "Enregistrer" not in page.text

    client, app = ouvrir(["management-admin"])
    jeton = csrf(client.get("/management/email").text)
    assert client.post("/management/email", data={"csrf": jeton, "serveur": "smtp.exemple.test", "port": "587",
                                                  "starttls": "on", "expediteur": "no-reply@exemple.test",
                                                  "nom_affiche": "Mbiling"}).status_code == 200
    refus = client.post("/management/surveillance", data={"csrf": jeton, "memoire_pct": "5", "disque_pct": "99",
                                                          "rappel_minutes": "60", "destinataires": ""})
    assert refus.status_code == 400
    ok = client.post("/management/surveillance", data={"csrf": jeton, "memoire_pct": "99", "disque_pct": "99",
                                                       "rappel_minutes": "60", "destinataires": "equipe@exemple.test"})
    assert ok.status_code == 200 and "enregistrés" in ok.text

    etat = app.state.surveiller()
    relais = next(s for s in etat["services"] if s["nom"] == "Relais des Mains")
    assert not relais["ok"]
    assert envois == [(["equipe@exemple.test"], "Mbiling — alerte : Le service « Relais des Mains » ne répond pas (ConnectError).")]
    assert "alerte de surveillance" in journal(base)
    page = client.get("/management/surveillance").text
    assert "En panne" in page and "Relais des Mains" in page

    # Page publique : sans connexion, l'état des services seulement.
    public = TestClient(app, base_url="https://exemple.test").get("/etat")
    assert public.status_code == 200 and "Service perturbé" in public.text and "Mémoire" not in public.text

    essai = client.post("/management/surveillance/essai", data={"csrf": jeton})
    assert essai.status_code == 200 and envois[-1][1] == "Mbiling — alerte de test"


def test_les_sauvegardes_manquees_ou_en_echec_alertent():
    maintenant = 10 * 86400
    assert surveillance.problemes_sauvegardes({}, maintenant) == {
        "sauvegarde:complete": "Aucune sauvegarde complète n'a encore réussi."}
    bon = {"complete": {"ok": True, "le": maintenant - 3600}, "bases": {"ok": True, "le": maintenant - 600},
           "essai": {"ok": True, "le": maintenant - 86400}}
    assert surveillance.problemes_sauvegardes(bon, maintenant) == {}
    mauvais = {"complete": {"ok": True, "le": maintenant - 30 * 3600}, "bases": {"ok": False, "erreur": "disque plein"},
               "essai": {"ok": True, "le": maintenant - 86400}}
    assert set(surveillance.problemes_sauvegardes(mauvais, maintenant)) == {"sauvegarde:complete", "sauvegarde:bases"}


def _outil():
    import importlib.util
    from pathlib import Path
    chemin = Path(__file__).resolve().parents[2] / "serveur" / "sauvegarde" / "outil.py"
    spec = importlib.util.spec_from_file_location("outil_sauvegarde", chemin)
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


def test_l_outil_copie_les_bases_en_pleine_ecriture_et_les_verifie(tmp_path):
    import json
    import sqlite3
    outil = _outil()
    donnees = tmp_path / "donnees"
    (donnees / "cellules" / "org-a" / "data").mkdir(parents=True)
    (donnees / "comptes" / "postgres").mkdir(parents=True)
    (donnees / "comptes" / "postgres" / "ignore.db").write_bytes(b"pas une base sqlite")
    base = donnees / "cellules" / "org-a" / "data" / "state.db"
    ecriture = sqlite3.connect(base)
    ecriture.execute("PRAGMA journal_mode=WAL")
    ecriture.execute("CREATE TABLE t (x)")
    ecriture.executemany("INSERT INTO t VALUES (?)", [(i,) for i in range(500)])
    ecriture.commit()
    ecriture.execute("INSERT INTO t VALUES (-1)")  # transaction en cours, non validée : absente de la copie
    copie = tmp_path / "copie"
    assert outil.instantanes(donnees, copie) == 0
    ecriture.rollback()
    ecriture.close()
    assert not (copie / "comptes").exists()
    assert sqlite3.connect(copie / "cellules/org-a/data/state.db").execute("SELECT count(*) FROM t").fetchone()[0] == 500
    assert outil.verifier(copie) == 0
    etat = tmp_path / "etat.json"
    outil.noter(etat, "complete", '{"ok": true, "octets": 12}')
    assert json.loads(etat.read_text(encoding="utf-8"))["complete"]["octets"] == 12


def test_ecran_des_sauvegardes(ecran):
    import json
    ouvrir, envois, base = ecran
    client, app = ouvrir(["management-admin"])
    dossier = base.parent
    (dossier / "sauvegarde-etat.json").write_text(json.dumps({
        "complete": {"ok": False, "erreur": "arrêt à la ligne 40 (code 2)", "le": 1.0}}), encoding="utf-8")
    page = client.get("/management/surveillance").text
    assert "En échec" in page and "arrêt à la ligne 40" in page
    etat = app.state.surveiller()
    assert etat["sauvegardes"]["complete"]["ok"] is False
    jeton = csrf(page)
    refus = client.post("/management/surveillance/sauvegardes", data={"csrf": jeton, "jours_complete": "1", "heures_bases": "48"})
    assert refus.status_code == 400
    ok = client.post("/management/surveillance/sauvegardes", data={"csrf": jeton, "jours_complete": "30", "heures_bases": "72"})
    assert ok.status_code == 200
    assert json.loads((dossier / "sauvegarde-reglages.json").read_text(encoding="utf-8")) == {"jours_complete": 30, "heures_bases": 72}
    assert journal(base)[-1] == "réglages des sauvegardes modifiés"
