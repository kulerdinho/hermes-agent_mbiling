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
import threading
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


# Où travaille l'agent : « pc » (navigateur du PC de l'utilisateur) ou « nuage » (navigateur du serveur,
# quand aucun PC n'est relié et que le plan le permet). Dit par le Relais à chaque découverte.
_LIEU = {"valeur": ""}


def lieu() -> str:
    return _LIEU["valeur"]


def onglets(delai: float = 15) -> list[dict[str, Any]]:
    """Onglets ouverts dans le navigateur piloté (celui du PC, ou celui du nuage ; pages seulement)."""
    try:
        with urllib.request.urlopen(f"{base_cdp()}/json/list", timeout=delai) as r:
            liste = json.loads(r.read() or b"[]")
            _LIEU["valeur"] = {"pc": "pc", "nuage": "nuage"}.get(r.headers.get("X-Mbiling-Navigateur") or "", "")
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


# Ce que la page dit d'elle-même à chaque image : taille de la vue (pour placer le curseur de l'agent, dont
# les clics sont en pixels de la page) et le champ qui a le focus (où l'agent écrit). Lecture seule.
_SONDE = """(() => {
  const e = document.activeElement;
  let champ = null;
  if (e && e !== document.body && e !== document.documentElement && e.getBoundingClientRect) {
    const r = e.getBoundingClientRect();
    if (r.width > 0 && r.height > 0) champ = {x: r.left, y: r.top, l: r.width, h: r.height,
      secret: (e.type || '').toLowerCase() === 'password'};
  }
  return {l: window.innerWidth, h: window.innerHeight, champ};
})()"""


async def scene(onglet: str) -> dict[str, Any]:
    """L'image de l'onglet et ce qu'il faut pour y dessiner l'agent : taille de la vue en pixels CSS
    (``largeur``, ``hauteur``) et le champ qui a le focus (``champ`` : x, y, l, h en pixels, ``secret``)."""
    image = await capture(onglet)
    sonde: dict[str, Any] = {}
    try:
        ws_url = await asyncio.to_thread(_ws_de, onglet)
        resultat, = await _commandes(ws_url, [("Runtime.evaluate", {"expression": _SONDE, "returnByValue": True})], 5)
        valeur = (resultat.get("result") or {}).get("value")
        sonde = valeur if isinstance(valeur, dict) else {}
    except (MainsIndisponibles, OSError, asyncio.TimeoutError, ValueError):
        sonde = {}  # page en plein chargement : l'image suffit
    return {"type": "image/jpeg", "image": base64.b64encode(image).decode("ascii"),
            "largeur": sonde.get("l"), "hauteur": sonde.get("h"), "champ": sonde.get("champ")}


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


MAX_GESTES = 40  # journal « Ce que je fais » gardé pour les clients
_VERROU = threading.Lock()  # crochets avant/après d'un même processus : pas d'écriture perdue


def _ecrire_activite(chemin: Path, etat: dict[str, Any]) -> None:
    chemin.parent.mkdir(parents=True, exist_ok=True)
    provisoire = chemin.with_name(f"{chemin.name}.{os.getpid()}.tmp")
    provisoire.write_text(json.dumps(etat, ensure_ascii=False), encoding="utf-8")
    os.replace(provisoire, chemin)


def noter_activite(outil: str, *, maintenant: Optional[float] = None, chemin: Optional[Path] = None,
                   config: Optional[dict] = None, etapes: Optional[list[dict[str, Any]]] = None,
                   profil: str = "", appel: str = "") -> None:
    """Note qu'un agent vient de se servir du navigateur du PC. Une pause plus longue que le délai
    d'activité ouvre une nouvelle série : une fenêtre fermée par l'utilisateur se rouvre alors.

    ``etapes`` (voir ``recit.raconter``) s'ajoutent au journal des gestes que les clients racontent à la
    première personne ; ``profil`` dit quel agent agit ; ``appel`` relie les étapes au résultat de l'outil."""
    chemin = chemin or _fichier_activite()
    maintenant = time.time() if maintenant is None else maintenant
    with _VERROU:
        _noter(chemin, outil, maintenant, config, etapes or [], profil, appel)


def _noter(chemin: Path, outil: str, maintenant: float, config: Optional[dict], etapes: list[dict[str, Any]],
           profil: str, appel: str) -> None:
    avant = _lire_activite(chemin)
    derniere = avant.get("derniere")
    debut = avant.get("debut")
    nouvelle_serie = not isinstance(derniere, (int, float)) or not isinstance(debut, (int, float)) \
        or maintenant - derniere > actif_secondes(config)
    if nouvelle_serie:
        debut = maintenant
    gestes = [] if nouvelle_serie else [g for g in avant.get("gestes") or [] if isinstance(g, dict)]
    numero = int(avant.get("numero") or 0)
    for etape in etapes:
        numero += 1
        gestes.append({**etape, "n": numero, "t": maintenant, "appel": appel[:80], "etat": "en_cours"})
    _ecrire_activite(chemin, {"debut": debut, "derniere": maintenant, "outil": outil[:80],
                              "profil": (profil or str(avant.get("profil") or ""))[:80],
                              "numero": numero, "gestes": gestes[-MAX_GESTES:]})


def noter_resultat(appel: str, reussi: bool, *, chemin: Optional[Path] = None) -> None:
    """Le résultat de l'outil coche les étapes de cet appel (réussies) ou les marque en échec."""
    if not appel:
        return
    chemin = chemin or _fichier_activite()
    with _VERROU:
        etat = _lire_activite(chemin)
        gestes = etat.get("gestes")
        if not isinstance(gestes, list):
            return
        touche = False
        for g in gestes:
            if isinstance(g, dict) and g.get("appel") == appel and g.get("etat") == "en_cours":
                g["etat"] = "fait" if reussi else "echec"
                touche = True
        if touche:
            _ecrire_activite(chemin, etat)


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
    gestes = [g for g in brut.get("gestes") or [] if isinstance(g, dict)] if vue else []
    return {"actif": bool(actif), "vue": vue, "flottant": flottant,
            "debut": debut if actif and isinstance(debut, (int, float)) else None,
            "derniere": derniere if isinstance(derniere, (int, float)) else None,
            "outil": str(brut.get("outil") or "") if actif else "",
            # Qui agit et ce qu'il raconte : l'écran le montre comme un collègue au travail.
            "profil": str(brut.get("profil") or "") if vue else "",
            "gestes": [{k: g[k] for k in ("n", "t", "genre", "texte", "valeur", "x", "y", "adresse", "etat") if k in g}
                       for g in gestes]}


def _profil_courant() -> str:
    try:
        from mbiling_constants import get_mbiling_home, profile_name_for_home
        return profile_name_for_home(get_mbiling_home()) or "default"
    except Exception:  # noqa: BLE001
        return ""


def avant_outil_navigateur(tool_name: str = "", args: Any = None, tool_call_id: str = "", **_: Any) -> None:
    """Crochet ``pre_tool_call`` : note l'activité et le récit de chaque outil du navigateur.
    Ne bloque jamais l'outil."""
    if not str(tool_name).startswith("browser_"):
        return None
    try:
        from plugins.mbiling_mains.recit import raconter
        noter_activite(str(tool_name), etapes=raconter(str(tool_name), args), profil=_profil_courant(),
                       appel=str(tool_call_id or ""))
    except Exception:  # noqa: BLE001 — l'écran des clients ne doit jamais gêner l'agent
        pass
    return None


def apres_outil_navigateur(tool_name: str = "", tool_call_id: str = "", status: Optional[str] = None,
                           **_: Any) -> None:
    """Crochet ``post_tool_call`` : coche les gestes de l'appel, ou les marque en échec."""
    if not str(tool_name).startswith("browser_"):
        return None
    try:
        noter_resultat(str(tool_call_id or ""), status != "error")
    except Exception:  # noqa: BLE001
        pass
    return None


# ---- Qui est l'agent à l'écran : nom, rôle et photo, pour tous les clients ------------------------------

def fiche_agent(profil: str) -> dict[str, Any]:
    """Nom, rôle et présence d'une photo de l'agent (fiche de « Premiers pas » / page Agents). Les clients
    qui ne joignent que les routes de ce plugin (Desktop, mobile) l'ont ainsi avec l'activité."""
    if not profil:
        return {"nom": "", "role": "", "photo": False}
    try:
        from mbiling_cli.web_routers.accueil import lire_fiche
        fiche = lire_fiche(profil)
    except Exception:  # noqa: BLE001 — profil supprimé ou illisible : l'écran garde « Votre agent »
        return {"nom": "", "role": "", "photo": False}
    return {"nom": str(fiche.get("nom") or "")[:80], "role": str(fiche.get("role") or "")[:120],
            "photo": bool(fiche.get("photo"))}


def photo_agent(profil: str) -> Optional[tuple[str, bytes]]:
    """La photo de l'agent (type, octets), ou None."""
    if not profil:
        return None
    try:
        from mbiling_cli.web_routers.accueil import _dossier_agent, photo_de
        chemin = photo_de(_dossier_agent(profil))
    except Exception:  # noqa: BLE001
        return None
    if chemin is None:
        return None
    types = {".png": "image/png", ".jpg": "image/jpeg", ".webp": "image/webp"}
    return types.get(chemin.suffix.lower(), "image/jpeg"), chemin.read_bytes()
