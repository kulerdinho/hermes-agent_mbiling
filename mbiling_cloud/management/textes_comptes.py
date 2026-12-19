"""Textes des emails du serveur de comptes (1a.7) : l'administrateur écrit un sujet et un corps en
clair, avec des variables nommées (``{lien}``, ``{delai}``…) ; Management les traduit dans le format
du serveur de comptes (MessageFormat : paramètres numérotés, apostrophe doublée) et fabrique la
version HTML. Le catalogue des emails modifiables est dans ``textes_comptes.json``.
"""
from __future__ import annotations

import html
import json
import re
from pathlib import Path
from typing import Any

_VARIABLE = re.compile(r"\{([^{}]*)\}")


def charger(chemin: Path | None = None) -> dict[str, Any]:
    chemin = chemin or Path(__file__).with_name("textes_comptes.json")
    return json.loads(chemin.read_text(encoding="utf-8"))


def verifier(email: dict[str, Any], sujet: str, corps: str) -> list[str]:
    erreurs = []
    if not sujet.strip() or not corps.strip():
        erreurs.append(f"« {email['libelle']} » : sujet et corps obligatoires (videz les deux pour revenir au texte d'origine).")
    for texte in (sujet, corps):
        inconnues = {v for v in _VARIABLE.findall(texte) if v not in email["variables"]}
        if inconnues or texte.count("{") != texte.count("}"):
            erreurs.append(f"« {email['libelle']} » : variable inconnue ou accolade seule "
                           f"({', '.join(sorted(inconnues)) or '{ }'}). Variables possibles : "
                           + ", ".join("{" + v + "}" for v in email["variables"]) + ".")
            break
    if "lien" in email["variables"] and "{lien}" not in corps:
        erreurs.append(f"« {email['libelle']} » : le corps doit contenir {{lien}}, sinon l'email ne sert à rien.")
    return erreurs


def _message_format(texte: str, variables: dict[str, str]) -> str:
    """Texte clair → MessageFormat : apostrophes doublées, variables nommées → paramètres numérotés."""
    texte = texte.replace("'", "''")
    return _VARIABLE.sub(lambda m: variables[m.group(1)], texte)


def _html(corps: str, variables: dict[str, str]) -> str:
    paragraphes = []
    for bloc in re.split(r"\n\s*\n", corps.strip()):
        echappe = html.escape(bloc.strip(), quote=False).replace("\n", "<br>")
        if bloc.strip() == "{lien}":
            echappe = '<a href="{lien}">{lien}</a>'
        else:
            echappe = echappe.replace("{lien}", '<a href="{lien}">{lien}</a>')
        paragraphes.append(f"<p>{echappe}</p>")
    return _message_format("".join(paragraphes), variables)


def traduire(email: dict[str, Any], sujet: str, corps: str) -> dict[str, str]:
    """Clés du serveur de comptes → texte à enregistrer."""
    v = email["variables"]
    corps = corps.replace("\r\n", "\n").strip()
    return {email["cles"]["sujet"]: _message_format(sujet.strip(), v), email["cles"]["corps"]: _message_format(corps, v),
            email["cles"]["html"]: _html(corps, v)}
