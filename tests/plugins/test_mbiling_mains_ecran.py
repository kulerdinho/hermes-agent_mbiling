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
                elif m["method"] == "Runtime.evaluate":
                    r = {"result": {"type": "object", "value": {
                        "l": 1000, "h": 500, "champ": {"x": 10, "y": 20, "l": 200, "h": 30, "secret": False}}}}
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

    anonyme = SimpleNamespace(state=SimpleNamespace(), headers={})
    with pytest.raises(HTTPException) as refus:
        asyncio.run(plugin_api.ecran_image("P1", anonyme))
    assert refus.value.status_code == 401

    monkeypatch.setattr(ecran, "vue_permise", lambda config=None: False)
    with pytest.raises(HTTPException) as coupee:
        asyncio.run(plugin_api.ecran_image("P1", connecte))
    assert coupee.value.status_code == 403


def test_activite_du_navigateur_pour_la_fenetre_flottante(tmp_path):
    """Chaque outil browser_* note l'heure ; la fenêtre reste ouverte le délai réglé dans la Console, et
    une pause plus longue ouvre une nouvelle série (une fenêtre fermée se rouvre alors)."""
    fichier = tmp_path / "activite.json"
    assert ecran.activite(chemin=fichier, config={})["actif"] is False

    ecran.noter_activite("browser_navigate", maintenant=1000.0, chemin=fichier, config={})
    ecran.noter_activite("browser_click", maintenant=1030.0, chemin=fichier, config={})
    etat = ecran.activite(maintenant=1100.0, chemin=fichier, config={})
    assert {k: etat[k] for k in ("actif", "vue", "flottant", "debut", "derniere", "outil")} == {
        "actif": True, "vue": True, "flottant": True, "debut": 1000.0, "derniere": 1030.0, "outil": "browser_click"}
    assert ecran.activite(maintenant=1030.0 + ecran.ACTIF_SECONDES_DEFAUT + 1, chemin=fichier, config={})["actif"] is False

    ecran.noter_activite("browser_type", maintenant=2000.0, chemin=fichier, config={})
    assert ecran.activite(maintenant=2001.0, chemin=fichier, config={})["debut"] == 2000.0

    courte = {"mains": {"ecran_actif_secondes": 30}}
    assert ecran.activite(maintenant=2040.0, chemin=fichier, config=courte)["actif"] is False
    assert ecran.actif_secondes({"mains": {"ecran_actif_secondes": 5}}) == ecran.ACTIF_SECONDES_BORNES[0]
    assert ecran.actif_secondes({"mains": {"ecran_actif_secondes": True}}) == ecran.ACTIF_SECONDES_DEFAUT

    coupee = ecran.activite(maintenant=2001.0, chemin=fichier, config={"mains": {"vue_navigateur": False}})
    assert coupee["actif"] is False and coupee["vue"] is False and coupee["debut"] is None
    sans_fenetre = ecran.activite(maintenant=2001.0, chemin=fichier, config={"mains": {"ecran_flottant": False}})
    assert sans_fenetre["actif"] is True and sans_fenetre["flottant"] is False

    fichier.write_text("pas du json", encoding="utf-8")
    assert ecran.activite(chemin=fichier, config={})["actif"] is False


def test_crochet_des_outils_du_navigateur(monkeypatch):
    """Le crochet ne note que les outils browser_*, et ne bloque jamais l'outil même si le disque refuse."""
    notes: list[str] = []
    monkeypatch.setattr(ecran, "noter_activite", lambda outil, **_: notes.append(outil))
    assert ecran.avant_outil_navigateur(tool_name="terminal", args={}) is None
    assert ecran.avant_outil_navigateur(tool_name="browser_navigate", args={"url": "https://exemple.fr"}) is None
    assert notes == ["browser_navigate"]

    def refus(outil, **_):
        raise OSError("disque plein")

    monkeypatch.setattr(ecran, "noter_activite", refus)
    assert ecran.avant_outil_navigateur(tool_name="browser_click") is None


def test_route_activite(monkeypatch):
    """/ecran/activite : 401 sans connexion, sinon l'état de la cellule (jamais 403)."""
    from types import SimpleNamespace

    from fastapi import HTTPException

    from plugins.mbiling_mains.dashboard import plugin_api

    monkeypatch.setattr(ecran, "activite", lambda: {"actif": False, "vue": False, "flottant": True,
                                                    "debut": None, "derniere": None, "outil": ""})
    connecte = SimpleNamespace(state=SimpleNamespace(session=object()), headers={})
    assert asyncio.run(plugin_api.ecran_activite(connecte))["vue"] is False
    with pytest.raises(HTTPException) as refus:
        asyncio.run(plugin_api.ecran_activite(SimpleNamespace(state=SimpleNamespace(), headers={})))
    assert refus.value.status_code == 401


def test_routes_de_l_ecran_sur_un_tableau_de_bord_local(monkeypatch):
    """Installation locale, sans compte : le jeton de session du tableau de bord ouvre l'écran comme le
    reste de /api ; un mauvais jeton reste refusé."""
    from types import SimpleNamespace

    from fastapi import HTTPException

    from mbiling_cli import web_server
    from plugins.mbiling_mains.dashboard import plugin_api

    monkeypatch.setattr(ecran, "activite", lambda: {"actif": False})
    entete = web_server._SESSION_HEADER_NAME
    local = SimpleNamespace(state=SimpleNamespace(), headers={entete: web_server._SESSION_TOKEN})
    assert asyncio.run(plugin_api.ecran_activite(local)) == {"actif": False}
    with pytest.raises(HTTPException) as refus:
        asyncio.run(plugin_api.ecran_activite(SimpleNamespace(state=SimpleNamespace(), headers={entete: "faux"})))
    assert refus.value.status_code == 401


def test_scene_image_taille_et_champ(navigateur):
    """La scène donne l'image, la taille de la vue et le champ qui a le focus, lus sans rien modifier."""
    vue = asyncio.run(ecran.scene("P1"))
    assert base64.b64decode(vue["image"]) == b"JPEG"
    assert (vue["largeur"], vue["hauteur"]) == (1000, 500)
    assert vue["champ"] == {"x": 10, "y": 20, "l": 200, "h": 30, "secret": False}
    sonde = [m for m in navigateur.recues if m["method"] == "Runtime.evaluate"][0]
    assert sonde["params"]["returnByValue"] is True and "activeElement" in sonde["params"]["expression"]
