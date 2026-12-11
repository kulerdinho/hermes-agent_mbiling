"""Management, écran Plans (1b.1) : plans de départ, droits validés, plan par défaut, plan d'une
organisation ; chaque changement est poussé à l'orchestrateur (simulé) et journalisé."""
from __future__ import annotations

import httpx

from tests.mbiling_cloud.test_management import csrf
from tests.mbiling_cloud.test_management_cellules import ecran, journal  # noqa: F401 — fixture


def poussees(orch):
    return [(m, chemin, corps) for m, chemin, corps in orch.appels if chemin.startswith("/interne/droits/")]


def test_plans_de_depart_et_droits(ecran):
    ouvrir, orch, base = ecran
    support = ouvrir(["management-support"]).get("/management/plans")
    assert support.status_code == 200 and "Équipe" in support.text and "Enregistrer ce plan" not in support.text
    client = ouvrir(["management-admin"])
    page = client.get("/management/plans")
    jeton = csrf(page.text)
    assert "Espace de Paul" in page.text  # organisations lues chez l'orchestrateur

    refus = client.post("/management/plans/solo", data={"csrf": jeton, "libelle": "Solo", "d:etapes_max": "2"})
    assert refus.status_code == 400 and "entre 5 et 1000" in refus.text
    ok = client.post("/management/plans/essai", data={"csrf": jeton, "libelle": "Essai", "d:etapes_max": "80",
                                                       "d:memoire_agent": "oui", "d:messageries": "non"})
    assert ok.status_code == 200
    # Essai est le plan par défaut : poussé pour « toutes ».
    m, chemin, corps = poussees(orch)[-1]
    assert (m, chemin) == ("PUT", "/interne/droits/toutes") and corps["plan"] == "essai"
    assert corps["droits"]["etapes_max"] == 80 and corps["droits"]["utilisateurs_max"] is None
    assert journal(base)[-1] == "plan modifié"


def test_plan_d_une_organisation_defaut_et_nouveau_plan(ecran):
    ouvrir, orch, base = ecran
    client = ouvrir(["management-admin"])
    jeton = csrf(client.get("/management/plans").text)
    assert client.post("/management/cellules/org-ab12cd34/plan", data={"csrf": jeton, "plan": "equipe"}).status_code == 200
    assert poussees(orch)[-1][:2] == ("PUT", "/interne/droits/org-ab12cd34") and poussees(orch)[-1][2]["plan"] == "equipe"
    # Modifier « Équipe » le repousse à cette organisation.
    client.post("/management/plans/equipe", data={"csrf": jeton, "libelle": "Équipe", "d:utilisateurs_max": "30",
                                                  "d:memoire_agent": "oui"})
    assert poussees(orch)[-1][1] == "/interne/droits/org-ab12cd34" and poussees(orch)[-1][2]["droits"]["utilisateurs_max"] == 30
    # Retour au plan par défaut.
    assert client.post("/management/cellules/org-ab12cd34/plan", data={"csrf": jeton, "plan": ""}).status_code == 200
    assert poussees(orch)[-1][:2] == ("DELETE", "/interne/droits/org-ab12cd34")
    # Nouveau plan, puis plan par défaut.
    assert client.post("/management/plans/nouveau", data={"csrf": jeton, "id": "pro", "libelle": "Pro",
                                                           "copie_de": "equipe"}).status_code == 200
    assert client.post("/management/plans/nouveau", data={"csrf": jeton, "id": "pro", "libelle": "Pro",
                                                           "copie_de": "equipe"}).status_code == 400
    assert client.post("/management/plans/defaut", data={"csrf": jeton, "plan": "pro"}).status_code == 200
    assert poussees(orch)[-1][1:] == ("/interne/droits/toutes", {"plan": "pro", "droits": poussees(orch)[-1][2]["droits"],
                                                                 "libelle": "Pro", "commercial": {}})
    assert journal(base)[-1] == "plan par défaut changé"


def test_synchronisation_au_demarrage(ecran):
    ouvrir, orch, base = ecran
    client = ouvrir(["management-admin"])
    client.app.state.synchroniser_plans()
    client.app.state.synchroniser_plans()  # une seule fois
    assert [c[1] for c in poussees(orch)] == ["/interne/droits/toutes"]


def test_les_extensions_se_reglent_dans_le_plan(ecran):
    ouvrir, orch, base = ecran
    client = ouvrir(["management-admin"])
    page = client.get("/management/plans")
    import html
    assert "Extensions installées à la création de l'espace" in html.unescape(page.text)
    assert "celles par défaut (edge-tts stt-whisper ddgs documents-pdf)" in html.unescape(page.text)
    ok = client.post("/management/plans/essai", data={"csrf": csrf(page.text), "libelle": "Essai",
                                                       "d:extensions_depart": "edge-tts, piper edge-tts",
                                                       "d:extensions_permises": "aucune"})
    assert ok.status_code == 200
    _, _, corps = poussees(orch)[-1]
    assert corps["droits"]["extensions_depart"] == ["edge-tts", "piper"]
    assert corps["droits"]["extensions_permises"] == []
    refus = client.post("/management/plans/essai", data={"csrf": csrf(page.text), "libelle": "Essai",
                                                          "d:extensions_depart": "Edge TTS!"})
    assert refus.status_code == 400 and "identifiants" in refus.text
