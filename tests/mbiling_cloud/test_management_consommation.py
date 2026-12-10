"""Écran « Consommation » (1b.7) : crédits par organisation, agent et utilisateur ; réglages poussés à
l'orchestrateur ; alerte journalisée une seule fois par seuil et par mois."""
from __future__ import annotations

from tests.mbiling_cloud.test_management import csrf
from tests.mbiling_cloud.test_management_cellules import ecran, journal  # noqa: F401 — fixture


def test_ecran_consommation(ecran):
    ouvrir, orch, base = ecran
    support = ouvrir(["management-support"])
    page = support.get("/management/consommation")
    assert page.status_code == 200 and "85 <small>(85 %)</small>" in page.text and "principal : 85" in page.text
    assert "Jetons d'IA par crédit" not in page.text
    assert ouvrir(["management-lecteur"]).get("/management/consommation").status_code == 403

    admin = ouvrir(["management-admin"])
    jeton = csrf(admin.get("/management/consommation").text)
    assert admin.post("/management/consommation/reglages", data={"csrf": jeton, "alerte_pourcent": "120",
                                                                 "jetons_par_credit": "1000", "quota_message": "x"}).status_code == 400
    ok = admin.post("/management/consommation/reglages", data={"csrf": jeton, "alerte_pourcent": "75",
                                                               "jetons_par_credit": "2000", "quota_message": "Fini."})
    assert ok.status_code == 200 and "Réglages des quotas enregistrés" in ok.text
    assert ("PUT", "/interne/reglages", {"jetons_par_credit": "2000", "quota_message": "Fini."}) in orch.appels
    textes = admin.post("/management/consommation/textes", data={"csrf": jeton, "alerte_sujet": "Alerte {pourcent} %",
                                                                 "alerte_corps": "{organisation}", "atteint_sujet": "",
                                                                 "atteint_corps": ""})
    assert textes.status_code == 200 and "Alerte {pourcent} %" in textes.text


def test_alerte_une_seule_fois(ecran):
    ouvrir, _, base = ecran
    client = ouvrir(["management-admin"])
    tourner = client.app.state.tourner_quotas
    tourner()
    tourner()
    assert journal(base).count("quota d'IA : seuil d'alerte") == 1
