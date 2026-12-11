"""Vue en direct du navigateur du PC (1c.7, 1c.8) contre un faux navigateur CDP."""
from __future__ import annotations

import asyncio
import base64
import http.server
import json
import threading

import pytest

from plugins.mbiling_mains import ecran


class FauxNavigateur:
    def __init__(self):
        self.recues: list[dict] = []
        self.boucle = asyncio.new_event_loop()
        prets = threading.Event()

        async def gerer(ws):
            async for brut in ws:
                m = json.loads(brut)
                self.recues.append(m)
                if m["method"] == "Page.getLayoutMetrics":
                    r = {"cssVisualViewport": {"clientWidth": 2560, "clientHeight": 1440, "pageX": 0, "pageY": 0},
                         "cssLayoutViewport": {"clientWidth": 1000, "clientHeight": 500}}
                elif m["method"] == "Page.captureScreenshot":
                    r = {"data": base64.b64encode(b"JPEG").decode()}
                else:
                    r = {}
                await ws.send(json.dumps({"id": m["id"], "result": r}))

        def tourner():
            from websockets.asyncio.server import serve
            asyncio.set_event_loop(self.boucle)

            async def demarrer():
                self.serveur_ws = await serve(gerer, "127.0.0.1", 0)
                self.port_ws = self.serveur_ws.sockets[0].getsockname()[1]
                prets.set()
            self.boucle.run_until_complete(demarrer())
            self.boucle.run_forever()

        threading.Thread(target=tourner, daemon=True).start()
        prets.wait(5)
        fn = self

        class Http(http.server.BaseHTTPRequestHandler):
            def log_message(self, *a):
                pass

            def do_GET(self):
                assert self.path.endswith("/json/list")
                corps = json.dumps([
                    {"id": "P1", "type": "page", "title": "Accueil", "url": "https://exemple.org",
                     "webSocketDebuggerUrl": f"ws://127.0.0.1:{fn.port_ws}/devtools/page/P1"},
                    {"id": "W", "type": "service_worker", "url": "x", "webSocketDebuggerUrl": "ws://x"},
                ]).encode()
                self.send_response(200)
                self.end_headers()
                self.wfile.write(corps)

        self.http = http.server.HTTPServer(("127.0.0.1", 0), Http)
        threading.Thread(target=self.http.serve_forever, daemon=True).start()
        self.base = f"http://127.0.0.1:{self.http.server_address[1]}/cdp/j/org"


@pytest.fixture
def navigateur(monkeypatch):
    n = FauxNavigateur()
    monkeypatch.setenv("BROWSER_CDP_URL", n.base)
    yield n
    n.http.shutdown()


def test_onglets_pages_seulement(navigateur):
    assert [(o["id"], o["titre"]) for o in ecran.onglets()] == [("P1", "Accueil")]


def test_capture_reduite(navigateur):
    assert asyncio.run(ecran.capture("P1")) == b"JPEG"
    capture = [m for m in navigateur.recues if m["method"] == "Page.captureScreenshot"][0]
    assert capture["params"]["format"] == "jpeg" and capture["params"]["clip"]["scale"] == 0.5


def test_clic_en_fractions_et_touche(navigateur):
    asyncio.run(ecran.agir("P1", {"type": "clic", "x": 0.5, "y": 0.2}))
    presse = [m for m in navigateur.recues if m["params"].get("type") == "mousePressed"][0]
    assert (presse["params"]["x"], presse["params"]["y"]) == (500.0, 100.0)
    asyncio.run(ecran.agir("P1", {"type": "touche", "touche": "Enter"}))
    assert any(m["params"].get("type") == "keyDown" and m["params"]["key"] == "Enter" for m in navigateur.recues)


def test_onglet_inconnu(navigateur):
    with pytest.raises(ecran.MainsIndisponibles, match="introuvable"):
        asyncio.run(ecran.capture("ZZ"))


def test_gestes_refuses():
    with pytest.raises(ValueError):
        ecran.gestes({"type": "touche", "touche": "F12"}, 100, 100)
    with pytest.raises(ValueError):
        ecran.gestes({"type": "naviguer"}, 100, 100)
    assert ecran.gestes({"type": "texte", "texte": ""}, 100, 100) == []


def test_vue_coupee_par_la_console():
    assert ecran.vue_permise({}) is True
    assert ecran.vue_permise({"mains": {"vue_navigateur": False}}) is False


def test_image_en_json_pour_desktop_et_mobile(monkeypatch):
    """La route /ecran/{onglet}/image rend la capture en base64 ; sans connexion, 401 ;
    vue coupée par l'organisation, 403."""
    from types import SimpleNamespace

    from fastapi import HTTPException

    from plugins.mbiling_mains.dashboard import plugin_api

    async def fausse_capture(onglet):
        assert onglet == "P1"
        return b"JPEG"

    monkeypatch.setattr(ecran, "capture", fausse_capture)
    monkeypatch.setattr(ecran, "vue_permise", lambda config=None: True)
    connecte = SimpleNamespace(state=SimpleNamespace(session=object()))
    corps = asyncio.run(plugin_api.ecran_image("P1", connecte))
    assert corps == {"type": "image/jpeg", "image": base64.b64encode(b"JPEG").decode()}

    anonyme = SimpleNamespace(state=SimpleNamespace())
    with pytest.raises(HTTPException) as refus:
        asyncio.run(plugin_api.ecran_image("P1", anonyme))
    assert refus.value.status_code == 401

    monkeypatch.setattr(ecran, "vue_permise", lambda config=None: False)
    with pytest.raises(HTTPException) as coupee:
        asyncio.run(plugin_api.ecran_image("P1", connecte))
    assert coupee.value.status_code == 403
