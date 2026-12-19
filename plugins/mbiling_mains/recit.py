"""Récit des gestes de l'agent dans le navigateur : l'écran des clients le montre comme un collègue.

Chaque appel d'un outil ``browser_*`` devient une ou plusieurs étapes à la première personne
(« J'ouvre mbiling.com », « J'écris « tarifs » », « Je clique ») avec, quand le code le dit, le point
exact du clic en pixels de la page. L'outil principal, ``browser_exec``, reçoit un petit programme
Python (``new_tab``, ``goto_url``, ``fill_input``, ``click_at_xy``, ``cdp``…) : on le lit avec ``ast``
sans jamais l'exécuter.

Ce qui est saisi dans un champ de mot de passe, ou rempli depuis le coffre, n'est jamais recopié.
"""
from __future__ import annotations

import ast
import re
from typing import Any, Optional
from urllib.parse import urlsplit

MAX_ETAPES = 6
MAX_VALEUR = 80
_SECRET = re.compile(r"pass|pwd|mot.?de.?passe|secret|otp|code|cvc|cvv|carte|card|iban|token|jeton", re.I)
MASQUE = "••••••"


def _domaine(adresse: str) -> str:
    try:
        parties = urlsplit(adresse if "://" in adresse else f"https://{adresse}")
    except ValueError:
        return adresse[:60]
    hote = (parties.hostname or "").removeprefix("www.")
    return hote or adresse[:60]


def _texte(noeud: Optional[ast.AST]) -> Optional[str]:
    if isinstance(noeud, ast.Constant) and isinstance(noeud.value, str):
        return noeud.value
    if isinstance(noeud, ast.JoinedStr):  # f-string : on garde les morceaux fixes
        return "".join(v.value for v in noeud.values if isinstance(v, ast.Constant) and isinstance(v.value, str))
    return None


def _nombre(noeud: Optional[ast.AST]) -> Optional[float]:
    if isinstance(noeud, ast.Constant) and isinstance(noeud.value, (int, float)) and not isinstance(noeud.value, bool):
        return float(noeud.value)
    if isinstance(noeud, ast.UnaryOp) and isinstance(noeud.op, ast.USub):
        v = _nombre(noeud.operand)
        return -v if v is not None else None
    return None


def _arg(appel: ast.Call, rang: int, nom: str) -> Optional[ast.AST]:
    for mot in appel.keywords:
        if mot.arg == nom:
            return mot.value
    return appel.args[rang] if len(appel.args) > rang else None


def _valeur(texte: Optional[str], selecteur: str = "") -> Optional[str]:
    if texte is None:
        return None
    if _SECRET.search(selecteur):
        return MASQUE
    texte = " ".join(texte.split())
    return texte if len(texte) <= MAX_VALEUR else texte[: MAX_VALEUR - 1] + "…"


def _etape(genre: str, texte: str, **extra: Any) -> dict[str, Any]:
    return {"genre": genre, "texte": texte, **{k: v for k, v in extra.items() if v is not None}}


def _ouvrir(appel: ast.Call) -> dict[str, Any]:
    adresse = _texte(_arg(appel, 0, "url")) or ""
    return _etape("ouvrir", f"J'ouvre {_domaine(adresse)}" if adresse else "J'ouvre un nouvel onglet",
                  adresse=adresse[:300] or None)


def _ecrire(appel: ast.Call) -> dict[str, Any]:
    selecteur = _texte(_arg(appel, 0, "selector")) or ""
    valeur = _valeur(_texte(_arg(appel, 1, "text")), selecteur)
    return _etape("ecrire", f"J'écris « {valeur} »" if valeur else "Je remplis un champ", valeur=valeur)


def _cliquer(appel: ast.Call) -> dict[str, Any]:
    return _etape("cliquer", "Je clique", x=_nombre(_arg(appel, 0, "x")), y=_nombre(_arg(appel, 1, "y")))


def _js(appel: ast.Call) -> dict[str, Any]:
    code = _texte(_arg(appel, 0, "expr")) or ""
    if re.search(r"scroll", code, re.I):
        return _etape("defiler", "Je fais défiler la page")
    if re.search(r"\.click\(\)", code):
        return _etape("cliquer", "Je clique sur un élément")
    if re.search(r"\.value\s*=|dispatchEvent\(new\s+(Input)?Event", code):
        return _etape("ecrire", "Je remplis un champ")
    return _etape("lire", "Je lis la page")


def _chaine(v: Any) -> str:
    return v if isinstance(v, str) else ""


def _reel(v: Any) -> Optional[float]:
    return float(v) if isinstance(v, (int, float)) and not isinstance(v, bool) else None


def etape_cdp(methode: str, params: dict[str, Any]) -> Optional[dict[str, Any]]:
    """Une commande CDP brute (``cdp(...)`` dans le code, ou l'outil ``browser_cdp``)."""
    if methode == "Input.dispatchMouseEvent":
        genre = _chaine(params.get("type"))
        x, y = _reel(params.get("x")), _reel(params.get("y"))
        if genre == "mouseWheel":
            return _etape("defiler", "Je fais défiler la page", x=x, y=y)
        if genre == "mousePressed":
            return _etape("cliquer", "Je clique", x=x, y=y)
        return None  # mouseMoved / mouseReleased : le clic est déjà raconté
    if methode == "Input.insertText":
        valeur = _valeur(_chaine(params.get("text")) or None)
        return _etape("ecrire", f"J'écris « {valeur} »" if valeur else "J'écris", valeur=valeur)
    if methode == "Input.dispatchKeyEvent":
        touche = _chaine(params.get("key"))
        if _chaine(params.get("type")) in ("keyDown", "rawKeyDown") and touche:
            return _etape("touche", "J'appuie sur Entrée" if touche == "Enter" else f"J'appuie sur {touche}")
        return None
    if methode.startswith(("Accessibility.", "DOM.")):
        return _etape("reperer", "Je repère les éléments de la page")
    if methode == "Page.navigate":
        adresse = _chaine(params.get("url"))
        return _etape("ouvrir", f"J'ouvre {_domaine(adresse)}", adresse=adresse[:300] or None)
    return None


def _cdp(appel: ast.Call) -> Optional[dict[str, Any]]:
    params: dict[str, Any] = {}
    for mot in appel.keywords:
        if mot.arg:
            try:
                params[mot.arg] = ast.literal_eval(mot.value)
            except (ValueError, SyntaxError, TypeError):
                continue  # valeur calculée à l'exécution : inconnue ici
    return etape_cdp(_texte(_arg(appel, 0, "method")) or "", params)


_FONCTIONS = {
    "new_tab": _ouvrir,
    "goto_url": _ouvrir,
    "fill_input": _ecrire,
    "click_at_xy": _cliquer,
    "js": _js,
    "cdp": _cdp,
    "wait_for_load": lambda _a: _etape("attendre", "J'attends que la page se charge"),
    "page_info": lambda _a: _etape("regarder", "Je regarde la page"),
    "capture_screenshot": lambda _a: _etape("regarder", "Je regarde la page"),
    "ensure_real_tab": lambda _a: _etape("regarder", "Je reprends le bon onglet"),
}


def raconter_code(code: str) -> list[dict[str, Any]]:
    """Étapes d'un programme ``browser_exec``, dans l'ordre où elles apparaissent."""
    try:
        arbre = ast.parse(code or "")
    except (SyntaxError, ValueError):
        return [_etape("agir", "Je travaille dans le navigateur")]
    appels = [n for n in ast.walk(arbre) if isinstance(n, ast.Call) and isinstance(n.func, ast.Name)]
    appels.sort(key=lambda n: (n.lineno, n.col_offset))
    etapes: list[dict[str, Any]] = []
    for appel in appels:
        fonction = _FONCTIONS.get(appel.func.id)  # type: ignore[union-attr]
        etape = fonction(appel) if fonction else None
        if etape and not (etapes and etapes[-1] == etape):
            etapes.append(etape)
    if not etapes:
        return [_etape("agir", "Je travaille dans le navigateur")]
    # Les dernières étapes disent ce qui se passe à l'écran ; le début d'un long programme est résumé.
    return etapes[-MAX_ETAPES:]


def raconter(outil: str, args: Any) -> list[dict[str, Any]]:
    """Étapes d'un appel d'outil du navigateur (jamais d'exception : au pire, une phrase générale)."""
    args = args if isinstance(args, dict) else {}
    if outil == "browser_exec":
        return raconter_code(str(args.get("code") or ""))
    if outil == "browser_vault":
        return [_etape("ecrire", "Je remplis mes identifiants depuis le coffre", valeur=MASQUE)]
    if outil == "browser_dialog":
        return [_etape("cliquer", "Je réponds à une boîte de dialogue")]
    if outil == "browser_cdp":
        params = args.get("params") if isinstance(args.get("params"), dict) else {}
        etape = etape_cdp(str(args.get("method") or ""), params)
        return [etape or _etape("agir", "Je travaille dans le navigateur")]
    return [_etape("agir", "Je travaille dans le navigateur")]
