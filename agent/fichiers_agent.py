"""Fichiers de l'agent Mbiling lus à la construction du prompt (niveau stable, une fois par session).

En plus de SOUL.md (``prompt_builder.load_soul_md``), le dossier d'un agent peut contenir :

- ``IDENTITY.md`` — qui il est (nom, rôle, façon de se présenter), placé avant SOUL.md ;
- ``AGENTS.md`` — ses règles de travail, sauf s'il est déjà chargé comme contexte du projet ;
- ``TOOLS.md`` — notes sur ses outils et accès ;
- ``BOOTSTRAP.md`` — consigne de sa toute première conversation, une seule fois (repère posé ensuite).

S'y ajoute le bloc « Ton équipe d'agents », calculé depuis l'organigramme (``mbiling_cli.equipe``).
Les fichiers sont écrits par l'utilisateur depuis la page de l'agent : une alerte d'injection est
signalée mais n'empêche pas le chargement, comme pour SOUL.md ; un profil installé depuis une
distribution est traité comme un tiers (alerte bloquante). Fichier absent ou vide : ignoré.
"""
from __future__ import annotations

import logging
from pathlib import Path
from typing import Optional

logger = logging.getLogger(__name__)

PREMIERE_RENCONTRE = "BOOTSTRAP.md"
REPERE_PREMIERE_RENCONTRE = ".premiere-rencontre-faite"


def _ecrit_par_utilisateur(home: Path) -> bool:
    try:
        from mbiling_cli.profile_distribution import read_manifest
        return read_manifest(home) is None
    except Exception as e:  # manifeste illisible : c'est quand même une distribution, on reste prudent
        logger.debug("Could not read distribution manifest in %s: %s", home, e)
        return False


def lire_fichier(home: Path, nom: str, titre: str, context_length: Optional[int]) -> Optional[str]:
    """``## titre`` + contenu analysé et tronqué de ``home/nom`` ; ``None`` s'il est absent ou vide."""
    from agent import prompt_builder as pb
    chemin = home / nom
    contenu = pb._read_context_file(chemin)
    if not contenu:
        return None
    contenu = pb._scan_context_content(contenu, nom, user_authored=_ecrit_par_utilisateur(home))
    return pb._truncate_content(f"## {titre}\n\n{contenu}", nom, context_length=context_length,
                                read_path=str(chemin))


def regles_chargees_par_le_projet(home: Path, cwd: Optional[str], allow_install_tree_fallback: bool) -> bool:
    """Vrai si ``home/AGENTS.md`` entre déjà dans le prompt comme contexte du projet (dossier de travail
    dans le dossier de l'agent) : on ne le met pas deux fois."""
    import os
    from agent import prompt_builder as pb
    cible = (home / "AGENTS.md").resolve()
    try:
        cwd_path = Path(cwd if cwd is not None else os.getcwd()).resolve()
        if pb._project_context_suppressed(cwd, cwd_path, allow_install_tree_fallback):
            return False
        if any(contenu for _l, _p, contenu in pb._mbiling_md_candidates(cwd_path)):
            return False
        return any(contenu and chemin.resolve() == cible for _l, chemin, contenu in pb._agents_md_candidates(cwd_path))
    except OSError:
        return False


def premiere_rencontre(home: Path, context_length: Optional[int]) -> Optional[str]:
    """BOOTSTRAP.md, si la première rencontre n'a pas encore eu lieu ; pose le repère ensuite."""
    repere = home / REPERE_PREMIERE_RENCONTRE
    if repere.exists():
        return None
    bloc = lire_fichier(home, PREMIERE_RENCONTRE, "Première rencontre (cette conversation seulement)", context_length)
    if bloc is None:
        return None
    try:
        repere.write_text("", encoding="utf-8")
    except OSError as e:
        logger.warning("Could not mark first meeting done in %s: %s", home, e)
    return bloc


def nom_de_l_agent(home: Path) -> str:
    """Identifiant de profil de ``home`` (``default`` pour la racine)."""
    from mbiling_cli.equipe import PRINCIPAL, racine
    try:
        if home.resolve() == racine().resolve():
            return PRINCIPAL
    except OSError:
        pass
    return home.name


def bloc_equipe(home: Path) -> Optional[str]:
    try:
        from mbiling_cli.equipe import bloc_equipe as calculer
        return calculer(nom_de_l_agent(home))
    except Exception as e:  # l'organigramme ne doit jamais empêcher une conversation de démarrer
        logger.debug("Could not build team block for %s: %s", home, e)
        return None
