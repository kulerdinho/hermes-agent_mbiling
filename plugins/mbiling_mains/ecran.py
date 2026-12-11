"""Écran du navigateur du PC (points 1c.7 et 1c.8 de la phase 1).

Dans le nuage, l'agent n'agit jamais dans la cellule : son navigateur est celui du PC de
l'utilisateur, joint par le tunnel CDP du Relais (``<relais>/cdp/<jeton>/<organisation>``). Ce module
en tire une vue en direct pour le Centre de contrôle : la liste des onglets, une capture JPEG de
l'onglet choisi, et la reprise de main (clic, saisie, touche, défilement) envoyée au même onglet.

Les sites interdits restent filtrés sur le PC (mbiling_mains_client/navigateur.cjs) : ce module ne
navigue jamais, il regarde et transmet des gestes.
"""
from __future__ import annotations

import asyncio
import base64
import itertools
import json
import os
import time
import urllib.request
from pathlib import Path
from typing import Any, Optional

from plugins.mbiling_mains.transport import ConfigRelais, MainsIndisponibles

QUALITE_JPEG = 60
LARGEUR_MAX = 1280
_compteur = itertools.count(1)
# Touches spéciales acceptées pour la reprise de main (nom DOM -> code Windows).
TOUCHES = {"Enter": 13, "Backspace": 8, "Tab": 9, "Escape": 27, "Delete": 46,
           "ArrowLeft": 37, "ArrowUp": 38, "ArrowRight": 39, "ArrowDown": 40, "PageUp": 33, "PageDown": 34,
           "Home": 36, "End": 35}


def base_cdp() -> str:
    explicite = os.environ.get("BROWSER_CDP_URL", "").strip().rstrip("/")
    if explicite:
        return explicite
    c = ConfigRelais.depuis_environnement()
    return f"{c.url}/cdp/{c.jeton}/{c.organisation}"


def onglets(delai: float = 15) -> list[dict[str, Any]]:
    """Onglets ouverts dans le navigateur piloté du PC (pages seulement)."""
    try:
        with urllib.request.urlopen(f"{base_cdp()}/json/list", timeout=delai) as r:
            liste = json.loads(r.read() or b"[]")
    except MainsIndisponibles:
        raise
    except Exception as exc:  # Relais ou PC injoignable, navigateur fermé
        raise MainsIndisponibles(f"navigateur du PC injoignable ({exc})") from exc
    return [{"id": o.get("id"), "titre": o.get("title") or "", "adresse": o.get("url") or "",
             "ws": o.get("webSocketDebuggerUrl") or ""}
            for o in liste if o.get("type") == "page" and o.get("webSocketDebuggerUrl")]


def _ws_de(onglet: str) -> str:
    for o in onglets():
        if o["id"] == onglet:
            return o["ws"]
    raise MainsIndisponibles("onglet introuvable (fermé ?)")


async def _commandes(ws_url: str, commandes: list[tuple[str, dict]], delai: float = 20) -> list[dict]:
    from websockets.asyncio.client import connect
    resultats: list[dict] = []
    async with connect(ws_url, open_timeout=delai, max_size=32 * 1024 * 1024, proxy=None) as ws:
        for methode, params in commandes:
            ident = next(_compteur)
            await ws.send(json.dumps({"id": ident, "method": methode, "params": params}))
            while True:
                message = json.loads(await asyncio.wait_for(ws.recv(), delai))
                if message.get("id") == ident:
                    break
            if "error" in message:
                raise MainsIndisponibles(f"{methode} refusé : {message['error'].get('message', '')}")
            resultats.append(message.get("result") or {})
    return resultats


async def capture(onglet: str) -> bytes:
    """Capture JPEG de l'onglet (réduite à LARGEUR_MAX de large)."""
    ws_url = await asyncio.to_thread(_ws_de, onglet)
    mesures, = await _commandes(ws_url, [("Page.getLayoutMetrics", {})])
    vue = mesures.get("cssVisualViewport") or mesures.get("visualViewport") or {}
    largeur = float(vue.get("clientWidth") or LARGEUR_MAX)
    echelle = min(1.0, LARGEUR_MAX / largeur) if largeur else 1.0
    params: dict[str, Any] = {"format": "jpeg", "quality": QUALITE_JPEG}
    if echelle < 1.0:
        params["clip"] = {"x": float(vue.get("pageX", 0)), "y": float(vue.get("pageY", 0)), "width": largeur,
                          "height": float(vue.get("clientHeight") or 800), "scale": echelle}
    image, = await _commandes(ws_url, [("Page.captureScreenshot", params)])
    return base64.b64decode(image.get("data") or "")


def gestes(action: dict[str, Any], largeur: float, hauteur: float) -> list[tuple[str, dict]]:
    """Traduit un geste du Centre de contrôle en commandes CDP. x et y sont des fractions (0..1)."""
    genre = action.get("type")
    if genre in ("clic", "defiler"):
        x = max(0.0, min(1.0, float(action.get("x", 0)))) * largeur
        y = max(0.0, min(1.0, float(action.get("y", 0)))) * hauteur
        if genre == "defiler":
            return [("Input.dispatchMouseEvent", {"type": "mouseWheel", "x": x, "y": y, "deltaX": 0,
                                                  "deltaY": max(-3000.0, min(3000.0, float(action.get("dy", 0))))})]
        commun = {"x": x, "y": y, "button": "left", "clickCount": 1}
        return [("Input.dispatchMouseEvent", {"type": "mouseMoved", "x": x, "y": y}),
                ("Input.dispatchMouseEvent", {"type": "mousePressed", **commun}),
                ("Input.dispatchMouseEvent", {"type": "mouseReleased", **commun})]
    if genre == "texte":
        texte = str(action.get("texte", ""))[:2000]
        return [("Input.insertText", {"text": texte})] if texte else []
    if genre == "touche":
        nom = str(action.get("touche", ""))
        if nom not in TOUCHES:
            raise ValueError("touche non prise en charge")
        code = TOUCHES[nom]
        base = {"key": nom, "code": nom, "windowsVirtualKeyCode": code, "nativeVirtualKeyCode": code}
        texte = {"text": "\r"} if nom == "Enter" else {}
        return [("Input.dispatchKeyEvent", {"type": "keyDown", **base, **texte}),
                ("Input.dispatchKeyEvent", {"type": "keyUp", **base})]
    raise ValueError("geste inconnu")


async def agir(onglet: str, action: dict[str, Any]) -> None:
    ws_url = await asyncio.to_thread(_ws_de, onglet)
    mesures, = await _commandes(ws_url, [("Page.getLayoutMetrics", {})])
    vue = mesures.get("cssLayoutViewport") or mesures.get("layoutViewport") or {}
    commandes = gestes(action, float(vue.get("clientWidth") or 0), float(vue.get("clientHeight") or 0))
    if commandes:
        await _commandes(ws_url, commandes)


def _reglages_mains(config: Optional[dict] = None) -> dict:
    """Section ``mains`` de la couche imposée par l'organisation (Management → Cellules → Réglages imposés)."""
    if config is None:
        try:
            from mbiling_cli.managed_scope import load_managed_config
            config = load_managed_config() or {}
        except Exception:
            config = {}
    mains = config.get("mains")
    return mains if isinstance(mains, dict) else {}


def vue_permise(config: Optional[dict] = None) -> bool:
    """La vue en direct est coupée si l'organisation l'impose (Management → Cellules → Réglages imposés,
    clé ``mains.vue_navigateur`` à faux)."""
    return _reglages_mains(config).get("vue_navigateur") is not False


# ---- Activité de l'agent dans le navigateur : la fenêtre flottante des clients ---------------------
# Chaque outil ``browser_*`` lancé par un agent de la cellule note l'heure dans un petit fichier commun à
# tous les profils. Mbiling Web, Desktop et mobile le lisent (``/ecran/activite``) et ouvrent sur toutes
# leurs pages une fenêtre flottante sur le navigateur du PC tant que l'agent s'en sert.

# Valeurs de départ ; la Console les impose par organisation (clés du catalogue des réglages imposés).
ACTIF_SECONDES_DEFAUT = 120
ACTIF_SECONDES_BORNES = (10, 3600)


def _fichier_activite() -> Path:
    from mbiling_constants import get_default_mbiling_root
    return get_default_mbiling_root() / "mbiling_mains" / "activite-navigateur.json"


def actif_secondes(config: Optional[dict] = None) -> int:
    """Temps pendant lequel la fenêtre reste ouverte après la dernière action de l'agent dans le navigateur
    (clé ``mains.ecran_actif_secondes``)."""
    valeur = _reglages_mains(config).get("ecran_actif_secondes")
    if isinstance(valeur, bool) or not isinstance(valeur, (int, float)):
        return ACTIF_SECONDES_DEFAUT
    bas, haut = ACTIF_SECONDES_BORNES
    return int(max(bas, min(haut, valeur)))


def _lire_activite(chemin: Path) -> dict[str, Any]:
    try:
        brut = json.loads(chemin.read_text(encoding="utf-8"))
    except (OSError, ValueError):
        return {}
    return brut if isinstance(brut, dict) else {}


def noter_activite(outil: str, *, maintenant: Optional[float] = None, chemin: Optional[Path] = None,
                   config: Optional[dict] = None) -> None:
    """Note qu'un agent vient de se servir du navigateur du PC. Une pause plus longue que le délai
    d'activité ouvre une nouvelle série : une fenêtre fermée par l'utilisateur se rouvre alors."""
    chemin = chemin or _fichier_activite()
    maintenant = time.time() if maintenant is None else maintenant
    avant = _lire_activite(chemin)
    derniere = avant.get("derniere")
    debut = avant.get("debut")
    if not isinstance(derniere, (int, float)) or not isinstance(debut, (int, float)) \
            or maintenant - derniere > actif_secondes(config):
        debut = maintenant
    chemin.parent.mkdir(parents=True, exist_ok=True)
    provisoire = chemin.with_name(f"{chemin.name}.{os.getpid()}.tmp")
    provisoire.write_text(json.dumps({"debut": debut, "derniere": maintenant, "outil": outil[:80]}),
                          encoding="utf-8")
    os.replace(provisoire, chemin)


def activite(*, maintenant: Optional[float] = None, chemin: Optional[Path] = None,
             config: Optional[dict] = None) -> dict[str, Any]:
    """État lu par les clients : ``actif`` tant que la dernière action date de moins du délai,
    ``flottant`` si l'organisation laisse la fenêtre s'ouvrir seule (clé ``mains.ecran_flottant``)."""
    mains = _reglages_mains(config)
    vue = mains.get("vue_navigateur") is not False
    flottant = mains.get("ecran_flottant") is not False
    brut = _lire_activite(chemin or _fichier_activite())
    derniere = brut.get("derniere")
    debut = brut.get("debut")
    maintenant = time.time() if maintenant is None else maintenant
    actif = vue and isinstance(derniere, (int, float)) and maintenant - derniere <= actif_secondes(config)
    return {"actif": bool(actif), "vue": vue, "flottant": flottant,
            "debut": debut if actif and isinstance(debut, (int, float)) else None,
            "derniere": derniere if isinstance(derniere, (int, float)) else None,
            "outil": str(brut.get("outil") or "") if actif else ""}


def avant_outil_navigateur(tool_name: str = "", args: Any = None, **_: Any) -> None:
    """Crochet ``pre_tool_call`` : note l'activité pour chaque outil du navigateur. Ne bloque jamais l'outil."""
    if not str(tool_name).startswith("browser_"):
        return None
    try:
        noter_activite(str(tool_name))
    except Exception:  # noqa: BLE001 — l'écran des clients ne doit jamais gêner l'agent
        pass
    return None
