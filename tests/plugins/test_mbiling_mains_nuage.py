"""Mode hybride de l'écran de l'agent, côté Relais : sans PC relié, l'agent travaille dans le navigateur du
nuage de son organisation (si son plan le permet) ; dès que le PC se connecte, il retrouve le PC.

Un faux Chrome (découverte /json et WebSocket /devtools) et un faux orchestrateur tournent dans un vrai
serveur uvicorn, comme le Relais : la connexion de l'agent traverse vraiment le Relais.
"""
from __future__ import annotations

import json
import secrets
import socket
import threading
import time

import httpx
import pytest
import uvicorn
from fastapi import FastAPI, Header, WebSocket
from fastapi.responses import JSONResponse
from websockets.sync.client import connect

JETON_INTERNE = secrets.token_urlsafe(32)
JETON_PC = secrets.token_urlsafe(32)
DELAI = 10


def _port_libre() -> int:
    with socket.socket() as s:
        s.bind(("127.0.0.1", 0))
        return s.getsockname()[1]


def _servir(app) -> tuple[uvicorn.Server, threading.Thread, int]:
    port = _port_libre()
    serveur = uvicorn.Server(uvicorn.Config(app, host="127.0.0.1", port=port, log_level="warning"))
    fil = threading.Thread(target=serveur.run, daemon=True)
    fil.start()
    limite = time.monotonic() + DELAI
    while not serveur.started:
        assert time.monotonic() < limite, "serveur non démarré"
        time.sleep(0.05)
    return serveur, fil, port


def _faux_nuage(demandes: list[str]) -> FastAPI:
    """Orchestrateur (plan : org-nuage oui, org-sans non) et Chrome, sur le même port."""
    app = FastAPI()
    etat = {"port": 0}

    @app.post("/interne/navigateur-nuage/{alias}")
    def navigateur(alias: str, authorization: str = Header("")):
        demandes.append(alias)
        if authorization != f"Bearer {JETON_INTERNE}":
            return JSONResponse({"erreur": "non autorisé"}, status_code=401)
        if alias != "org-nuage":
            return JSONResponse({"permis": False}, status_code=403)
        return {"permis": True, "adresse": f"http://localhost:{etat['port']}"}

    @app.get("/json/list")
    def liste():
        p = etat["port"]
        return [{"id": "p1", "type": "page", "title": "Wikipédia", "url": "https://fr.wikipedia.org/",
                 "webSocketDebuggerUrl": f"ws://127.0.0.1:{p}/devtools/page/p1"}]

    @app.websocket("/devtools/page/{ident}")
    async def devtools(ws: WebSocket, ident: str):
        await ws.accept()
        while True:
            message = json.loads(await ws.receive_text())
            await ws.send_text(json.dumps({"id": message["id"], "result": {"page": ident, "nuage": True}}))

    app.state.etat = etat
    return app


@pytest.fixture
def banc(tmp_path, monkeypatch):
    demandes: list[str] = []
    nuage_app = _faux_nuage(demandes)
    s_nuage, f_nuage, port_nuage = _servir(nuage_app)
    nuage_app.state.etat["port"] = port_nuage

    config = tmp_path / "relais.yaml"
    config.write_text(json.dumps({
        "jeton_interne_env": "ESSAI_JETON_INTERNE",
        "appareils": [{"identifiant": "pc-1", "organisation": "org-nuage", "jeton_env": "ESSAI_JETON_PC"}],
        "limites": {"delai_bonjour_s": 5, "taille_script_max": 100000, "file_sortie_max": 100, "delai_navigateur_s": 5},
        "navigateur_nuage": {"orchestrateur_url": f"http://127.0.0.1:{port_nuage}", "delai_s": 60},
    }), encoding="utf-8")
    monkeypatch.setenv("MBILING_RELAIS_CONFIG", str(config))
    monkeypatch.setenv("ESSAI_JETON_INTERNE", JETON_INTERNE)
    monkeypatch.setenv("ESSAI_JETON_PC", JETON_PC)
    from mbiling_cloud.relais.app import creer_app

    s_relais, f_relais, port_relais = _servir(creer_app())
    yield f"127.0.0.1:{port_relais}", demandes
    for serveur, fil in ((s_relais, f_relais), (s_nuage, f_nuage)):
        serveur.should_exit = True
        fil.join(DELAI)


def test_sans_pc_l_agent_travaille_dans_le_navigateur_du_nuage(banc):
    relais, demandes = banc
    base = f"http://{relais}/cdp/{JETON_INTERNE}/org-nuage"
    rep = httpx.get(f"{base}/json/list", timeout=DELAI)
    assert rep.status_code == 200
    assert rep.headers["X-Mbiling-Navigateur"] == "nuage"
    page = rep.json()[0]
    # L'agent joint le navigateur À TRAVERS le Relais, jamais directement.
    assert page["webSocketDebuggerUrl"] == f"ws://{relais}/cdp/{JETON_INTERNE}/org-nuage/devtools/page/p1"
    assert page["url"] == "https://fr.wikipedia.org/"
    with connect(page["webSocketDebuggerUrl"], open_timeout=DELAI) as ws:
        ws.send(json.dumps({"id": 7, "method": "Page.navigate", "params": {}}))
        assert json.loads(ws.recv(DELAI)) == {"id": 7, "result": {"page": "p1", "nuage": True}}
    # L'adresse est gardée : une seule demande à l'orchestrateur pour la découverte et le canal.
    assert demandes == ["org-nuage"]


def test_hors_plan_il_n_y_a_pas_de_navigateur_sans_pc(banc):
    relais, demandes = banc
    rep = httpx.get(f"http://{relais}/cdp/{JETON_INTERNE}/org-sans/json/list", timeout=DELAI)
    assert rep.status_code == 503
    assert "plan" in rep.json()["detail"]
    assert demandes == ["org-sans"]
    # Mauvais jeton : refusé avant toute demande à l'orchestrateur.
    assert httpx.get(f"http://{relais}/cdp/mauvais-jeton/org-nuage/json/list", timeout=DELAI).status_code == 401
    assert demandes == ["org-sans"]


def test_le_pc_relie_passe_avant_le_nuage(banc):
    relais, demandes = banc
    pc = connect(f"ws://{relais}/mains", open_timeout=DELAI)
    pc.send(json.dumps({"t": "bonjour", "jeton": JETON_PC, "info": {}}))
    assert json.loads(pc.recv(DELAI))["t"] == "bienvenue"
    resultat: dict = {}

    def agent():
        resultat["rep"] = httpx.get(f"http://{relais}/cdp/{JETON_INTERNE}/org-nuage/json/list", timeout=DELAI)

    fil = threading.Thread(target=agent)
    fil.start()
    demande = json.loads(pc.recv(DELAI))
    assert demande["t"] == "cdp_http" and demande["chemin"] == "/json/list"
    pc.send(json.dumps({"t": "cdp_http_rep", "id": demande["id"], "statut": 200, "corps": "[]"}))
    fil.join(DELAI)
    assert resultat["rep"].headers["X-Mbiling-Navigateur"] == "pc"
    assert demandes == []  # le nuage n'a même pas été demandé
    pc.close()


def test_la_cellule_sait_ou_travaille_l_agent(banc, monkeypatch):
    """Le plugin de l'écran lit le lieu dit par le Relais : l'écran l'affiche (« Dans le nuage »)."""
    from plugins.mbiling_mains import ecran

    relais, _ = banc
    monkeypatch.setenv("BROWSER_CDP_URL", f"http://{relais}/cdp/{JETON_INTERNE}/org-nuage")
    assert [o["titre"] for o in ecran.onglets(delai=DELAI)] == ["Wikipédia"]
    assert ecran.lieu() == "nuage"
