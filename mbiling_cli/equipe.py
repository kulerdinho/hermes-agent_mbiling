"""Équipe d'agents Mbiling : rattachement (organigramme) et fichiers de chaque agent.

Chaque agent est un profil. Son responsable est la clé ``rattache_a`` de son ``profile.yaml`` :
absente, l'agent principal (``default``) est rattaché à l'utilisateur et tout autre agent à l'agent
principal. Un responsable qui n'existe plus (agent supprimé) vaut l'agent principal : l'organigramme
reste toujours un arbre, sans qu'un effacement ait à réécrire les autres agents.

Les fichiers .md d'un agent sont désignés par une clé (jamais par un chemin libre) ; le moteur en lit
une partie à chaque conversation (``agent/fichiers_agent.py``), les routines en lisent d'autres.
"""
from __future__ import annotations

import logging
import re
from dataclasses import dataclass
from pathlib import Path
from typing import Any, Optional

_log = logging.getLogger(__name__)

PRINCIPAL = "default"
CLE_RATTACHEMENT = "rattache_a"
REPERE_PREMIERE_RENCONTRE = ".premiere-rencontre-faite"


@dataclass(frozen=True)
class Fichier:
    cle: str
    chemin: str          # relatif au dossier de l'agent
    titre: str
    limite: int


# Ordre d'affichage dans la page de l'agent. Les limites de la mémoire suivent celles du moteur
# (``memory.*_char_limit``) : elles sont relues dans la configuration par ``limite_de``.
FICHIERS: dict[str, Fichier] = {f.cle: f for f in (
    Fichier("identite", "IDENTITY.md", "Identité", 8000),
    Fichier("ame", "SOUL.md", "Personnalité", 20000),
    Fichier("regles", "AGENTS.md", "Règles de travail", 20000),
    Fichier("outils", "TOOLS.md", "Ses outils", 12000),
    Fichier("utilisateur", "memories/USER.md", "Ce qu'il sait de vous", 1375),
    Fichier("memoire", "memories/MEMORY.md", "Sa mémoire", 2200),
    Fichier("routine", "HEARTBEAT.md", "Routine régulière", 8000),
    Fichier("demarrage", "BOOT.md", "Au démarrage de l'espace", 8000),
    Fichier("premiere_rencontre", "BOOTSTRAP.md", "Première rencontre", 8000),
)}
MEMOIRES = {"utilisateur": ("user_char_limit", 1375), "memoire": ("memory_char_limit", 2200)}


# --- Agents et rattachement ------------------------------------------------------------------------

def racine() -> Path:
    from mbiling_cli.profiles import _get_default_mbiling_home
    return Path(_get_default_mbiling_home())


_NOM_AGENT = re.compile(r"[a-z0-9][a-z0-9_-]{0,63}")


def dossier_de(agent: str) -> Path:
    if agent == PRINCIPAL:
        return racine()
    if not _NOM_AGENT.fullmatch(agent or ""):
        raise ValueError(f"Nom d'agent invalide : {agent!r}")
    from mbiling_cli.profiles import _get_profiles_root
    return Path(_get_profiles_root()) / agent


def _lire_yaml(chemin: Path) -> dict[str, Any]:
    from mbiling_cli.profiles import _load_yaml_dict
    return _load_yaml_dict(chemin) or {}


def noms_des_agents() -> list[str]:
    """L'agent principal puis les autres, par ordre alphabétique (dossiers de profils existants)."""
    from mbiling_cli.profiles import _get_profiles_root
    noms = [PRINCIPAL] if racine().is_dir() else []
    profils = Path(_get_profiles_root())
    if profils.is_dir():
        noms += sorted(p.name for p in profils.iterdir() if p.is_dir() and not p.name.startswith("."))
    return noms


def _responsable_brut(agent: str) -> Optional[str]:
    valeur = _lire_yaml(dossier_de(agent) / "profile.yaml").get(CLE_RATTACHEMENT)
    return str(valeur).strip() or None if valeur else None


def responsables() -> dict[str, Optional[str]]:
    """``{agent: responsable}`` (``None`` = l'utilisateur), toujours un arbre enraciné sous l'utilisateur."""
    noms = noms_des_agents()
    existants = set(noms)
    resultat: dict[str, Optional[str]] = {}
    for nom in noms:
        if nom == PRINCIPAL:
            resultat[nom] = None
            continue
        brut = _responsable_brut(nom)
        resultat[nom] = brut if brut in existants and brut != nom else (PRINCIPAL if PRINCIPAL in existants else None)
    # Une boucle écrite à la main (A → B → A) est rompue : ses membres remontent à l'agent principal.
    for nom in noms:
        vus, courant = {nom}, resultat[nom]
        while courant is not None:
            if courant in vus:
                resultat[nom] = PRINCIPAL if nom != PRINCIPAL else None
                break
            vus.add(courant)
            courant = resultat.get(courant)
    return resultat


def poser_responsable(agent: str, responsable: Optional[str]) -> None:
    """Rattache ``agent`` à ``responsable`` (``None`` = l'utilisateur). Refuse une boucle."""
    from utils import atomic_yaml_write
    noms = noms_des_agents()
    if agent not in noms:
        raise FileNotFoundError(agent)
    if responsable is not None and responsable not in noms:
        raise ValueError(f"L'agent « {responsable} » n'existe pas.")
    if responsable == agent:
        raise ValueError("Un agent ne peut pas être son propre responsable.")
    if agent == PRINCIPAL and responsable is not None:
        raise ValueError("L'agent principal est rattaché directement à vous.")
    actuels = responsables()
    courant = responsable
    while courant is not None:
        if courant == agent:
            raise ValueError("Ce rattachement ferait une boucle dans l'organigramme.")
        courant = actuels.get(courant)
    chemin = dossier_de(agent) / "profile.yaml"
    donnees = _lire_yaml(chemin)
    if responsable is None or (agent != PRINCIPAL and responsable == PRINCIPAL):
        donnees.pop(CLE_RATTACHEMENT, None)
    else:
        donnees[CLE_RATTACHEMENT] = responsable
    atomic_yaml_write(chemin, donnees, sort_keys=False)


def fiche_courte(agent: str) -> dict[str, str]:
    donnees = _lire_yaml(dossier_de(agent) / "profile.yaml")
    return {"nom": str(donnees.get("display_name") or "").strip() or agent,
            "role": str(donnees.get("description") or "").strip()}


def bloc_equipe(agent: str) -> Optional[str]:
    """Texte « Ton équipe » pour le prompt de ``agent`` ; ``None`` s'il est seul."""
    tous = responsables()
    if agent not in tous or len(tous) < 2:
        return None

    def decrire(nom: str) -> str:
        f = fiche_courte(nom)
        return f"{f['nom']} (`{nom}`)" + (f" — {f['role']}" if f["role"] else "")

    lignes = ["## Ton équipe d'agents"]
    chef = tous[agent]
    lignes.append(f"Tu rends compte à : {decrire(chef)}." if chef else "Tu rends compte directement à l'utilisateur.")
    equipe = [n for n, r in tous.items() if r == agent]
    if equipe:
        lignes.append("Agents qui te sont rattachés (confie-leur le travail de leur rôle, "
                      "par exemple en leur assignant une tâche avec leur identifiant) :")
        lignes += [f"- {decrire(n)}" for n in equipe]
    return "\n".join(lignes)


# --- Fichiers --------------------------------------------------------------------------------------

def limite_de(cle: str, agent: str) -> int:
    if cle not in MEMOIRES:
        return FICHIERS[cle].limite
    nom_reglage, defaut = MEMOIRES[cle]
    memoire = _lire_yaml(dossier_de(agent) / "config.yaml").get("memory")
    try:
        return int((memoire or {}).get(nom_reglage) or defaut)
    except (TypeError, ValueError):
        return defaut


def chemin_de(agent: str, cle: str) -> Path:
    if cle not in FICHIERS:
        raise KeyError(cle)
    return dossier_de(agent) / FICHIERS[cle].chemin


def lire(agent: str, cle: str) -> str:
    chemin = chemin_de(agent, cle)
    try:
        return chemin.read_text(encoding="utf-8-sig")
    except FileNotFoundError:
        return ""


def ecrire(agent: str, cle: str, texte: str) -> None:
    from utils import atomic_write_text
    if not dossier_de(agent).is_dir():
        raise FileNotFoundError(agent)
    texte = texte.replace("\r\n", "\n")
    if len(texte) > limite_de(cle, agent) * 4 and cle not in MEMOIRES:
        raise ValueError("Texte trop long.")
    chemin = chemin_de(agent, cle)
    chemin.parent.mkdir(parents=True, exist_ok=True)
    contenu = texte.strip()
    atomic_write_text(chemin, (contenu + "\n") if contenu else "", preserve_mode=True, create_mode=0o644)


# --- Modèles par défaut (réglés dans Management) ---------------------------------------------------

def remplir(modele: str, valeurs: dict[str, str]) -> str:
    texte = modele
    for nom, valeur in valeurs.items():
        texte = texte.replace("{" + nom + "}", valeur)
    return texte


def valeurs_de(agent: str, organisation: str = "", mission: str = "") -> dict[str, str]:
    f = fiche_courte(agent)
    chef = responsables().get(agent)
    return {"agent": f["nom"], "role": f["role"] or "agent", "organisation": organisation or "votre organisation",
            "responsable": fiche_courte(chef)["nom"] if chef else "l'utilisateur", "mission": mission}


def modeles_pour(agent: str, reglage: Optional[dict[str, Any]]) -> dict[str, str]:
    """Modèles ``{cle: texte}`` qui s'appliquent à ``agent`` (agent principal ou membre)."""
    bloc = (reglage or {}).get("fichiers_agent")
    if not isinstance(bloc, dict):
        return {}
    modeles = bloc.get("principal" if agent == PRINCIPAL else "membre")
    return {c: t for c, t in (modeles or {}).items() if c in FICHIERS and isinstance(t, str)}


def assurer_fichiers(agent: str, reglage: Optional[dict[str, Any]], organisation: str = "",
                     mission: str = "") -> list[str]:
    """Écrit depuis les modèles les fichiers manquants ou vides de ``agent``. N'écrase jamais un
    fichier qui a du contenu. Retourne les clés écrites."""
    modeles = modeles_pour(agent, reglage)
    if not modeles or not dossier_de(agent).is_dir():
        return []
    valeurs = valeurs_de(agent, organisation, mission)
    ecrites = []
    for cle, modele in modeles.items():
        if not modele.strip() or lire(agent, cle).strip():
            continue
        try:
            ecrire(agent, cle, remplir(modele, valeurs))
            ecrites.append(cle)
        except (OSError, ValueError) as e:
            _log.warning("Fichier %s de l'agent %s non écrit : %s", cle, agent, e)
    return ecrites
