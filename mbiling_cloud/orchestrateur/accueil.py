"""Premiers pas d'un nouvel espace (lot 2) : réglage ``accueil`` de l'orchestrateur.

Les valeurs (textes, agent principal proposé, modèles de l'IA Mbiling, fournisseurs proposés, consigne
de l'entretien) viennent de ``defauts.json`` puis de Management → Cellules → Premiers pas. Ce module ne
contient que ce que le moteur sait faire (les modes de connexion possibles par fournisseur) et les
contrôles de forme. L'orchestrateur écrit le réglage dans la couche imposée des cellules
(``mbiling.accueil``), que le routeur ``/api/accueil`` de la cellule lit en direct.
"""
from __future__ import annotations

import re
from typing import Any

# Ce que le moteur de la cellule sait connecter depuis le navigateur, par fournisseur. L'abonnement
# Claude (règle d'Anthropic) et celui de Qwen ne se connectent que depuis un terminal.
MODES_POSSIBLES: dict[str, frozenset[str]] = {
    "openai": frozenset({"abonnement", "api"}),
    "anthropic": frozenset({"api"}),
    "qwen": frozenset({"api"}),
    "deepseek": frozenset({"api"}),
}
_ID_MODELE = re.compile(r"[A-Za-z0-9][A-Za-z0-9._:/@+-]{0,119}")
_SECTIONS = ("textes", "agent", "entretien", "mise_en_place", "rappel_agent")


def complet(defaut: dict[str, Any], stocke: Any) -> dict[str, Any]:
    """Réglage enregistré complété par les valeurs de départ (une clé ajoutée plus tard dans
    ``defauts.json`` apparaît sans que l'administrateur ait à réenregistrer l'écran)."""
    if not isinstance(stocke, dict):
        return dict(defaut)
    resultat = {**defaut, **stocke}
    for section in _SECTIONS:
        if isinstance(defaut.get(section), dict):
            resultat[section] = {**defaut[section], **(stocke.get(section) if isinstance(stocke.get(section), dict) else {})}
    return resultat


def _texte(valeur: Any, bas: int, haut: int) -> bool:
    return isinstance(valeur, str) and bas <= len(valeur.strip()) <= haut


def verifier(accueil: Any) -> list[str]:
    """Erreurs (en français, pour l'écran de Management) d'un réglage ``accueil`` complet."""
    if not isinstance(accueil, dict):
        return ["« premiers pas » : réglage illisible."]
    erreurs: list[str] = []
    if not isinstance(accueil.get("actif"), bool):
        erreurs.append("« premiers pas actifs » doit être oui ou non.")
    if not isinstance(accueil.get("autre_api"), bool):
        erreurs.append("« autre API » doit être oui ou non.")
    textes = accueil.get("textes")
    if not isinstance(textes, dict) or not all(_texte(v, 1, 300) for v in textes.values()):
        erreurs.append("Textes des premiers pas : chacun entre 1 et 300 caractères.")
    agent = accueil.get("agent")
    if not isinstance(agent, dict):
        erreurs.append("Agent principal : réglage illisible.")
    else:
        if not _texte(agent.get("nom"), 1, 64):
            erreurs.append("Nom de l'agent principal : entre 1 et 64 caractères.")
        if not _texte(agent.get("role"), 1, 120):
            erreurs.append("Rôle de l'agent principal : entre 1 et 120 caractères.")
        roles = agent.get("roles")
        if not isinstance(roles, list) or not 1 <= len(roles) <= 30 or not all(_texte(r, 1, 120) for r in roles):
            erreurs.append("Rôles proposés : de 1 à 30 rôles, chacun de 120 caractères au plus.")
        if not _texte(agent.get("instructions"), 0, 4000):
            erreurs.append("Instructions de départ de l'agent : 4000 caractères au plus.")
    modeles = accueil.get("modeles_mbiling")
    if not isinstance(modeles, list) or len(modeles) > 12:
        erreurs.append("Modèles de l'IA Mbiling : 12 au plus.")
    else:
        vus = set()
        for m in modeles:
            if not (isinstance(m, dict) and isinstance(m.get("id"), str) and _ID_MODELE.fullmatch(m["id"])
                    and _texte(m.get("libelle"), 1, 40) and _texte(m.get("description", ""), 0, 120)):
                erreurs.append("Modèles de l'IA Mbiling : une ligne par modèle, « identifiant | libellé | description » "
                               "(identifiant sans espace, libellé de 40 caractères au plus).")
                break
            if m["id"] in vus:
                erreurs.append(f"Modèles de l'IA Mbiling : « {m['id']} » est en double.")
                break
            vus.add(m["id"])
    fournisseurs = accueil.get("fournisseurs")
    if not isinstance(fournisseurs, list):
        erreurs.append("Fournisseurs proposés : réglage illisible.")
    else:
        vus = set()
        for f in fournisseurs:
            ident = f.get("id") if isinstance(f, dict) else None
            modes = f.get("modes") if isinstance(f, dict) else None
            if ident not in MODES_POSSIBLES or ident in vus:
                erreurs.append(f"Fournisseur inconnu ou en double : « {ident} ».")
                break
            vus.add(ident)
            if not isinstance(modes, list) or not modes or not set(modes) <= MODES_POSSIBLES[ident]:
                possibles = " et ".join(sorted(MODES_POSSIBLES[ident]))
                erreurs.append(f"Fournisseur « {ident} » : modes possibles {possibles} (au moins un).")
                break
    entretien = accueil.get("entretien")
    if not isinstance(entretien, dict):
        erreurs.append("Entretien : réglage illisible.")
    else:
        try:
            if not 1 <= int(entretien.get("questions")) <= 8:
                raise ValueError
        except (TypeError, ValueError):
            erreurs.append("Nombre de questions de l'entretien : entre 1 et 8.")
        if not _texte(entretien.get("consigne"), 20, 6000):
            erreurs.append("Consigne de l'entretien : entre 20 et 6000 caractères.")
    mise = accueil.get("mise_en_place")
    if not isinstance(mise, dict) or not isinstance(mise.get("creer_taches"), bool):
        erreurs.append("« créer les premières tâches » doit être oui ou non.")
    rappel = accueil.get("rappel_agent")
    if not isinstance(rappel, dict) or not isinstance(rappel.get("actif"), bool):
        erreurs.append("« rappeler de compléter l'agent principal » doit être oui ou non.")
    return erreurs


_NOM_ORGANISATION = (2, 60)


def nom_organisation(valeur: Any) -> str | None:
    """Nom d'organisation choisi par l'utilisateur, nettoyé ; ``None`` s'il n'est pas acceptable."""
    if not isinstance(valeur, str):
        return None
    nom = " ".join(valeur.split())
    bas, haut = _NOM_ORGANISATION
    if not bas <= len(nom) <= haut or any(ord(c) < 32 for c in nom) or "<" in nom or ">" in nom:
        return None
    return nom
