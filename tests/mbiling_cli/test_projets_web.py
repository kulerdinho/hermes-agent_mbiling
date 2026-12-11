"""Routes ``/api/projets`` du menu Projets de Mbiling Web."""

from __future__ import annotations

from pathlib import Path
from types import SimpleNamespace

import pytest
from fastapi import FastAPI, Request
from starlette.testclient import TestClient

from gateway import hosted_room_context as context
from gateway import hosted_rooms
from mbiling_cli.web_routers import projets as routes


@pytest.fixture
def client(tmp_path: Path, monkeypatch):
    monkeypatch.setenv("MBILING_PROJETS_DB", str(tmp_path / "projets.db"))
    room_db = tmp_path / "state.db"
    monkeypatch.setattr(routes, "_room_db", lambda: room_db)
    hosted_rooms.create_room(room_db, room_id="room-1", name="Atlas",
                             members=[{"member_id": f"member-{p}", "profile": p, "handle": p} for p in ("dev", "qa")],
                             authority_gateway_id=hosted_rooms.local_authority_gateway_id(), now=1)
    app = FastAPI()
    qui = {"compte": "kule"}

    @app.middleware("http")
    async def session(request: Request, call_next):
        request.state.session = SimpleNamespace(user_id=qui["compte"])
        return await call_next(request)

    app.include_router(routes.router)
    c = TestClient(app)
    c.qui = qui
    c.room_db = room_db
    return c


def test_creer_suivre_et_rattacher_un_groupe(client):
    cat = client.get("/api/projets/catalogue").json()
    assert {g["id"] for g in cat["gabarits"]} >= {"dev_logiciel", "infra_bancaire", "cabinet_avocats"}

    creation = client.post("/api/projets", json={"nom": "Portail Atlas", "gabarit_id": "dev_logiciel",
                                                  "client": "Atlas SA", "date_fin": "2027-06-30"})
    projet_id = creation.json()["id"]
    assert client.post(f"/api/projets/{projet_id}/membres",
                       json={"membre_id": "dev", "role_id": "developpeur"}).status_code == 200
    assert client.post(f"/api/projets/{projet_id}/membres",
                       json={"membre_id": "dev", "role_id": "inconnu"}).status_code == 400

    assert client.post(f"/api/projets/{projet_id}/cahier", json={"exigences": [
        {"numero": "E1", "titre": "Connexion"}]}).json() == {"version": 1}
    assert client.post(f"/api/projets/{projet_id}/cahier/1/decision", json={"accepte": True}).status_code == 200

    lien = client.post(f"/api/projets/{projet_id}/groupes", json={"room_id": "room-1", "animateur": "dev"})
    assert lien.status_code == 200, lien.text
    charte = context.room_context(client.room_db, room_id="room-1")
    assert charte["project_id"] == projet_id and "dev" in charte["roles"]

    fiche = client.get(f"/api/projets/{projet_id}").json()
    assert fiche["nom"] == "Portail Atlas" and fiche["exigences"][0]["numero"] == "E1"
    assert fiche["groupes"][0]["room_id"] == "room-1" and "Portail Atlas" in fiche["carnet"]

    liste = client.get("/api/projets").json()
    assert [p["id"] for p in liste["projets"]] == [projet_id]
    groupes = client.get("/api/projets/groupes-disponibles").json()["groupes"]
    assert groupes[0]["projet_id"] == projet_id

    amd = client.post(f"/api/projets/{projet_id}/amendements", json={"texte": "Ajouter l'export PDF"}).json()
    analyse = client.post(f"/api/projets/amendements/{amd['id']}/analyse",
                          json={"changements": [{"action": "ajouter", "numero": "E2", "titre": "Export PDF"}]})
    assert analyse.status_code == 200, analyse.text
    assert client.post(f"/api/projets/amendements/{amd['id']}/decision", json={"accepte": True}).status_code == 200
    assert [e["numero"] for e in client.get(f"/api/projets/{projet_id}").json()["exigences"]] == ["E1", "E2"]


def test_un_projet_confidentiel_reste_cache_aux_autres_comptes(client):
    projet_id = client.post("/api/projets", json={"nom": "Dossier Mbala", "gabarit_id": "cabinet_avocats"}).json()["id"]
    client.qui["compte"] = "autre"
    assert client.get("/api/projets").json()["projets"] == []
    assert client.get(f"/api/projets/{projet_id}").status_code == 404


def test_bibliotheque_de_documents(client, tmp_path):
    projet_id = client.post("/api/projets", json={"nom": "Portail Atlas", "gabarit_id": "dev_logiciel"}).json()["id"]
    envoi = client.post(f"/api/projets/{projet_id}/documents",
                        files={"fichier": ("cahier.md", b"# Cahier\nE1 : connexion par mot de passe\n", "text/markdown")},
                        data={"categorie": "cahier des charges", "description": "version du client"})
    assert envoi.status_code == 200, envoi.text
    doc = envoi.json()
    assert doc["version"] == 1 and doc["lecture"] == "texte" and "connexion" in doc["apercu"]

    nouvelle = client.post(f"/api/projets/{projet_id}/documents",
                           files={"fichier": ("cahier.md", b"# Cahier v2\nE1 : connexion par SMS\n", "text/markdown")}).json()
    assert nouvelle["version"] == 2
    fiche = client.get(f"/api/projets/{projet_id}").json()
    assert [d["id"] for d in fiche["documents"]] == [nouvelle["id"]]
    assert "cahier des charges" in fiche["categories_documents"]
    assert nouvelle["id"] in fiche["carnet"] and "mbiling projets document lire" in fiche["carnet"]

    assert "SMS" in client.get(f"/api/projets/documents/{nouvelle['id']}/texte").json()["texte"]
    assert client.get(f"/api/projets/documents/{nouvelle['id']}/fichier").content.startswith(b"# Cahier v2")

    import base64

    encode = client.post(f"/api/projets/{projet_id}/documents/json", json={
        "nom": "notes.txt", "contenu_base64": base64.b64encode(b"Notes de cadrage").decode(), "categorie": "notes"})
    assert encode.status_code == 200 and encode.json()["categorie"] == "notes"
    assert client.post(f"/api/projets/{projet_id}/documents/json",
                       json={"nom": "x.txt", "contenu_base64": "@@@"}).status_code == 400
    client.delete(f"/api/projets/documents/{encode.json()['id']}")

    image = client.post(f"/api/projets/{projet_id}/documents",
                        files={"fichier": ("maquette.png", b"\x89PNG\r\n", "image/png")}).json()
    assert image["lecture"] == "image"

    assert client.delete(f"/api/projets/documents/{image['id']}").status_code == 200
    assert [d["nom"] for d in client.get(f"/api/projets/{projet_id}").json()["documents"]] == ["cahier.md"]

    client.qui["compte"] = "autre"
    confidentiel = client.post("/api/projets", json={"nom": "Dossier", "gabarit_id": "cabinet_avocats"}).json()["id"]
    piece = client.post(f"/api/projets/{confidentiel}/documents",
                        files={"fichier": ("plainte.txt", b"Plainte de M. X", "text/plain")}).json()
    client.qui["compte"] = "kule"
    assert client.get(f"/api/projets/documents/{piece['id']}/texte").status_code == 404
