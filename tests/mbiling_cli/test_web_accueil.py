"""Premiers pas d'un espace Mbiling (lot 2) : ``/api/accueil`` de la cellule.

Vraie application web, vrais fichiers (config.yaml, .env, SOUL.md, accueil.json, couche imposée) sous un
dossier temporaire ; seuls les appels aux fournisseurs d'IA sont remplacés.
"""
from __future__ import annotations

import base64
import json
import sqlite3

import mbiling_yaml as yaml
import pytest

pytest.importorskip("fastapi")
from starlette.testclient import TestClient

REGLAGE = {
    "actif": True, "autre_api": True,
    "textes": {"organisation_titre": "Votre organisation"},
    "agent": {"nom": "Directeur", "role": "CEO", "roles": ["CEO"], "instructions": "Dirige {organisation}."},
    "modeles_mbiling": [{"id": "mbiling-rapide", "libelle": "Rapide", "description": ""},
                        {"id": "mbiling-pro", "libelle": "Pro", "description": ""}],
    "fournisseurs": [{"id": "anthropic", "modes": ["api"]}, {"id": "openai", "modes": ["abonnement", "api"]}],
    "entretien": {"questions": 4, "consigne": "Pose des questions."},
    "mise_en_place": {"creer_taches": True},
}
PNG = b"\x89PNG\r\n\x1a\n" + b"\x00" * 40


@pytest.fixture
def espace(tmp_path, monkeypatch):
    racine, gere = tmp_path / "data", tmp_path / "gere"
    racine.mkdir()
    gere.mkdir()
    (racine / "config.yaml").write_text(yaml.safe_dump({"model": {
        "provider": "custom", "base_url": "https://ia.mbiling.test/v1", "default": "mbiling-rapide"}}), encoding="utf-8")
    (racine / ".env").write_text("", encoding="utf-8")

    def imposer(accueil):
        (gere / "config.yaml").write_text(json.dumps({
            "fallback_providers": [{"provider": "custom", "base_url": "https://ia.mbiling.test/v1",
                                    "model": "mbiling-rapide", "key_env": "MBILING_IA_ESSAI_CLE"}],
            "mbiling": {"accueil": accueil} if accueil is not None else {}}), encoding="utf-8")
        from mbiling_cli import managed_scope
        for nom in ("_CONFIG_CACHE", "_ENV_CACHE"):
            cache = getattr(managed_scope, nom, None)
            if hasattr(cache, "clear"):
                cache.clear()

    imposer(REGLAGE)
    monkeypatch.setenv("MBILING_HOME", str(racine))
    monkeypatch.setenv("MBILING_MANAGED_DIR", str(gere))
    monkeypatch.setenv("MBILING_ORGANISATION", "org-essai")
    from agent import secret_scope
    from tui_gateway import launch_profile_policy as lpp
    monkeypatch.setattr(secret_scope, "_MULTIPLEX_ACTIVE", False)
    monkeypatch.setattr(lpp, "_snapshot", None)
    return racine, imposer


@pytest.fixture
def client(espace):
    from mbiling_cli.web_server import _SESSION_HEADER_NAME, _SESSION_TOKEN, app
    c = TestClient(app)
    c.headers[_SESSION_HEADER_NAME] = _SESSION_TOKEN
    return c


def test_hors_d_une_cellule_mbiling_il_n_y_a_pas_d_accueil(client, monkeypatch):
    monkeypatch.delenv("MBILING_ORGANISATION")
    assert client.get("/api/accueil").json() == {"actif": False, "fait": True}
    assert client.post("/api/accueil/agent", json={"nom": "X", "role": "Y"}).status_code == 404


def test_un_espace_neuf_passe_par_l_accueil_un_espace_utilise_non(client, espace):
    racine, imposer = espace
    etat = client.get("/api/accueil").json()
    assert etat["actif"] is True and etat["fait"] is False and etat["reglages"]["agent"]["nom"] == "Directeur"
    # Désactivé dans Management : plus d'accueil.
    imposer({**REGLAGE, "actif": False})
    assert client.get("/api/accueil").json()["actif"] is False


def test_un_espace_qui_a_deja_une_conversation_ne_voit_pas_l_accueil(client, espace):
    racine, _ = espace
    with sqlite3.connect(racine / "state.db") as db:
        db.execute("CREATE TABLE sessions (id TEXT)")
        db.execute("INSERT INTO sessions VALUES ('s1')")
    assert client.get("/api/accueil").json()["fait"] is True
    assert json.loads((racine / "accueil.json").read_text(encoding="utf-8"))["fait"] is True


def test_l_agent_principal_recoit_nom_role_instructions_et_photo(client, espace):
    racine, _ = espace
    rep = client.post("/api/accueil/agent", json={"nom": " Awa ", "role": "Assistante personnelle",
                                                  "instructions": "Réponds en français."})
    assert rep.status_code == 200, rep.text
    agent = client.get("/api/accueil").json()["agent"]
    assert agent == {"nom": "Awa", "role": "Assistante personnelle", "photo": False}
    ame = (racine / "SOUL.md").read_text(encoding="utf-8")
    assert ame.startswith("# Awa") and "Rôle : Assistante personnelle" in ame and "Réponds en français." in ame
    # Photo facultative : posée, relue, refusée si ce n'est pas une image, retirée.
    image = "data:image/png;base64," + base64.b64encode(PNG).decode()
    assert client.put("/api/profiles/default/photo", json={"image": image}).status_code == 200
    assert client.get("/api/profiles/default/photo").content == PNG
    assert client.get("/api/accueil").json()["agent"]["photo"] is True
    faux = "data:image/png;base64," + base64.b64encode(b"<svg onload=alert(1)>").decode()
    assert client.put("/api/profiles/default/photo", json={"image": faux}).status_code == 400
    assert client.delete("/api/profiles/default/photo").status_code == 200
    assert client.get("/api/profiles/default/photo").status_code == 404


def test_le_cerveau_ia_mbiling_garde_la_cle_de_l_espace(client, espace):
    racine, _ = espace
    assert client.post("/api/accueil/cerveau", json={"mode": "mbiling", "modele": "inconnu"}).status_code == 400
    assert client.post("/api/accueil/cerveau", json={"mode": "mbiling", "modele": "mbiling-pro"}).json()["applique"]
    modele = yaml.safe_load((racine / "config.yaml").read_text(encoding="utf-8"))["model"]
    assert modele == {"provider": "custom", "base_url": "https://ia.mbiling.test/v1", "default": "mbiling-pro",
                      "key_env": "MBILING_IA_ESSAI_CLE"}


def test_une_cle_refusee_n_est_pas_gardee_une_cle_acceptee_l_est(client, espace, monkeypatch):
    racine, _ = espace
    from mbiling_cli.web_routers import accueil

    async def refusee(fournisseur, cle):
        return {"ok": False, "message": "Cette clé a été refusée par le fournisseur. Vérifiez-la."}

    async def acceptee(fournisseur, cle):
        return {"ok": True, "message": ""}

    monkeypatch.setattr(accueil, "_sonder_cle", refusee)
    rep = client.post("/api/accueil/cerveau", json={"mode": "cle", "fournisseur": "anthropic", "cle": "sk-ant-faux"})
    assert rep.json()["ok"] is False and "sk-ant-faux" not in (racine / ".env").read_text(encoding="utf-8")
    monkeypatch.setattr(accueil, "_sonder_cle", acceptee)
    monkeypatch.setattr(accueil, "_modeles_du_moteur", lambda slug: ["claude-sonnet", "claude-haiku"] if slug == "anthropic" else [])
    rep = client.post("/api/accueil/cerveau", json={"mode": "cle", "fournisseur": "anthropic", "cle": "sk-ant-bonne"})
    assert rep.json() == {"ok": True, "applique": False, "modeles": ["claude-sonnet", "claude-haiku"]}
    assert "ANTHROPIC_API_KEY=sk-ant-bonne" in (racine / ".env").read_text(encoding="utf-8")
    assert "sk-ant-bonne" not in rep.text
    # Un fournisseur ou un mode non proposé par Management est refusé.
    assert client.post("/api/accueil/cerveau", json={"mode": "cle", "fournisseur": "deepseek", "cle": "x"}).status_code == 400
    assert client.post("/api/accueil/cerveau", json={"mode": "abonnement", "fournisseur": "anthropic"}).status_code == 400


def test_terminer_note_la_mission_cree_les_taches_en_attente_et_ferme_l_accueil(client, espace):
    racine, _ = espace
    client.post("/api/accueil/agent", json={"nom": "Directeur", "role": "CEO", "instructions": ""})
    rep = client.post("/api/accueil/terminer", json={
        "mission": "Vendre plus de pièces auto en ligne.",
        "taches": [{"titre": "Préparer un modèle de devis"}], "agents": [{"nom": "Commercial", "role": "Ventes"}]})
    assert rep.status_code == 200, rep.text
    assert rep.json()["taches"] == ["Préparer un modèle de devis"]
    assert "## Mission de l'organisation\n\nVendre plus de pièces auto en ligne." in (racine / "SOUL.md").read_text(encoding="utf-8")
    from contextlib import closing
    from mbiling_cli import kanban_db_connect as kbc
    with closing(kbc.connect()) as conn:
        lignes = conn.execute("SELECT title, status, assignee FROM tasks").fetchall()
    assert [tuple(l) for l in lignes] == [("Préparer un modèle de devis", "triage", "default")]
    etat = client.get("/api/accueil").json()
    assert etat["fait"] is True
    assert json.loads((racine / "accueil.json").read_text(encoding="utf-8"))["agents_proposes"] == [
        {"nom": "Commercial", "role": "Ventes"}]


def test_passer_ferme_l_accueil_sans_rien_creer(client, espace):
    racine, _ = espace
    assert client.post("/api/accueil/terminer", json={"passe": True, "mission": "ignorée"}).status_code == 200
    assert client.get("/api/accueil").json()["fait"] is True
    assert not (racine / "SOUL.md").exists() or "Mission" not in (racine / "SOUL.md").read_text(encoding="utf-8")


def test_apres_l_accueil_le_rappel_dure_jusqu_a_l_ouverture_de_la_fiche(client, espace):
    """Le tableau de bord rappelle de compléter l'agent principal tant que sa fiche n'a pas été ouverte."""
    client.post("/api/accueil/agent", json={"nom": "Alter", "role": "CEO", "instructions": "Dirige."})
    assert client.get("/api/accueil").json()["rappel"] is False  # pas pendant l'accueil
    client.post("/api/accueil/terminer", json={"mission": "Vendre.", "taches": [], "agents": []})
    assert client.get("/api/accueil").json()["rappel"] is True
    assert client.post("/api/accueil/rappel-vu").status_code == 200
    assert client.get("/api/accueil").json()["rappel"] is False


def test_le_rappel_se_coupe_dans_management(client, espace, monkeypatch):
    client.post("/api/accueil/terminer", json={"passe": True})
    from mbiling_cli.web_routers import accueil as module
    reglage = dict(module.reglage())
    reglage["rappel_agent"] = {"actif": False}
    monkeypatch.setattr(module, "reglage", lambda: reglage)
    assert client.get("/api/accueil").json()["rappel"] is False


def test_la_fiche_de_l_agent_se_lit_et_se_modifie_instructions_comprises(client, espace):
    racine, _ = espace
    client.post("/api/accueil/agent", json={"nom": "Alter", "role": "CEO", "instructions": "Dirige l'équipe."})
    client.post("/api/accueil/terminer", json={"mission": "Atteindre 100 clients.", "taches": [], "agents": []})
    fiche = client.get("/api/profiles/default/fiche").json()
    # L'en-tête que Mbiling ajoute n'est pas montré ; les instructions et la mission le sont.
    assert fiche["nom"] == "Alter" and fiche["role"] == "CEO" and fiche["photo"] is False
    assert fiche["instructions"].startswith("Dirige l'équipe.")
    assert "Atteindre 100 clients." in fiche["instructions"]
    rep = client.put("/api/profiles/default/fiche", json={
        "nom": "Alter 2", "role": "Directeur commercial", "instructions": "Priorité : la prospection."})
    assert rep.status_code == 200, rep.text
    assert rep.json()["nom"] == "Alter 2" and rep.json()["instructions"] == "Priorité : la prospection."
    ame = (racine / "SOUL.md").read_text(encoding="utf-8")
    assert ame.startswith("# Alter 2\n\nRôle : Directeur commercial\n") and "Priorité : la prospection." in ame
    assert client.get("/api/accueil").json()["agent"]["role"] == "Directeur commercial"
    assert client.put("/api/profiles/default/fiche", json={"nom": "", "role": "x"}).status_code == 422


def test_l_etape_atteinte_est_gardee_par_l_espace_pour_tous_les_navigateurs(client, espace):
    # Un navigateur fait avancer le parcours ; un autre, en relisant l'état, sait où il en est.
    assert client.get("/api/accueil").json()["etape"] == 1
    assert client.post("/api/accueil/etape", json={"etape": 2}).json()["etape"] == 2
    client.post("/api/accueil/agent", json={"nom": "Awa", "role": "CEO", "instructions": ""})
    assert client.get("/api/accueil").json()["etape"] == 3
    client.post("/api/accueil/cerveau", json={"mode": "mbiling", "modele": "mbiling-pro"})
    assert client.get("/api/accueil").json()["etape"] == 4
    # « Retour » dans un navigateur ne fait pas reculer les autres.
    assert client.post("/api/accueil/etape", json={"etape": 2}).json()["etape"] == 4
    assert client.post("/api/accueil/etape", json={"etape": 9}).status_code == 422
