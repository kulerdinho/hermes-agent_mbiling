"""Écran « Premiers pas » de Management (lot 2) : le parcours d'accueil d'un nouvel espace.

Tout ce que voit l'utilisateur pendant ses premiers pas se règle ici : textes, agent principal proposé
(nom, rôle, rôles proposés, instructions), modèles de l'IA Mbiling, fournisseurs d'IA proposés et leurs
modes, consigne de l'entretien avec l'agent, création des premières tâches. Le réglage vit dans
l'orchestrateur (clé ``accueil``), qui l'écrit aussitôt dans la couche imposée de chaque cellule.
"""
from __future__ import annotations

from typing import Any, Callable

import httpx
from fastapi import FastAPI, Request
from fastapi.responses import Response

from ..orchestrateur.accueil import CLES_FICHIERS, MODES_POSSIBLES
from .stockage import Stockage

P = "/management"

# Libellés des modèles de fichiers dans l'écran (agent principal / membre de l'équipe).
FICHIERS_AFFICHES = {
    "principal": [("identite", "Identité (IDENTITY.md)"), ("regles", "Règles de travail (AGENTS.md)"),
                  ("outils", "Ses outils (TOOLS.md)"), ("utilisateur", "Ce qu'il sait de vous (USER.md)"),
                  ("routine", "Routine régulière (HEARTBEAT.md)"), ("demarrage", "Au démarrage (BOOT.md)"),
                  ("premiere_rencontre", "Première rencontre (BOOTSTRAP.md)")],
    "membre": [("identite", "Identité (IDENTITY.md)"), ("ame", "Personnalité (SOUL.md)"),
               ("regles", "Règles de travail (AGENTS.md)"), ("outils", "Ses outils (TOOLS.md)"),
               ("routine", "Routine régulière (HEARTBEAT.md)"), ("demarrage", "Au démarrage (BOOT.md)"),
               ("premiere_rencontre", "Première rencontre (BOOTSTRAP.md)")],
}


def _lignes(valeur: Any) -> list[str]:
    return [ligne.strip() for ligne in str(valeur or "").splitlines() if ligne.strip()]


def _modeles(valeur: Any) -> list[dict[str, str]]:
    """« identifiant | libellé | description », une ligne par modèle."""
    modeles = []
    for ligne in _lignes(valeur):
        parties = [p.strip() for p in ligne.split("|")]
        modeles.append({"id": parties[0], "libelle": parties[1] if len(parties) > 1 and parties[1] else parties[0],
                        "description": parties[2] if len(parties) > 2 else ""})
    return modeles


def _frequences(valeur: Any) -> list[dict[str, str]]:
    """« programme | libellé », une ligne par fréquence proposée pour la routine régulière."""
    frequences = []
    for ligne in _lignes(valeur):
        programme, _, libelle = (p.strip() for p in ligne.partition("|"))
        frequences.append({"programme": programme, "libelle": libelle or programme})
    return frequences


def _texte_long(f: Any, nom: str) -> str:
    return str(f.get(nom, "")).replace("\r\n", "\n").strip()


def _fichiers_agent(f: Any) -> dict[str, Any]:
    return {
        "routine_active": f.get("fa:routine_active") == "oui",
        "routine_frequence": str(f.get("fa:routine_frequence", "")).strip(),
        "demarrage_actif": f.get("fa:demarrage_actif") == "oui",
        "frequences": _frequences(f.get("fa:frequences")),
        "consigne_routine": _texte_long(f, "fa:consigne_routine"),
        "consigne_demarrage": _texte_long(f, "fa:consigne_demarrage"),
        **{groupe: {cle: _texte_long(f, f"fa:{groupe}:{cle}") for cle in CLES_FICHIERS
                    if f"fa:{groupe}:{cle}" in f}
           for groupe in ("principal", "membre")},
    }


def lire_formulaire(f: Any, actuel: dict[str, Any]) -> dict[str, Any]:
    """Réglage ``accueil`` complet tiré du formulaire (les textes suivent les clés du réglage actuel)."""
    return {
        "actif": f.get("actif") == "oui",
        "autre_api": f.get("autre_api") == "oui",
        "textes": {cle: str(f.get(f"t:{cle}", "")).strip() for cle in (actuel.get("textes") or {})},
        "agent": {"nom": str(f.get("agent_nom", "")).strip(), "role": str(f.get("agent_role", "")).strip(),
                  "roles": _lignes(f.get("agent_roles")),
                  "instructions": str(f.get("agent_instructions", "")).replace("\r\n", "\n").strip()},
        "modeles_mbiling": _modeles(f.get("modeles_mbiling")),
        "fournisseurs": [{"id": ident, "modes": [m for m in sorted(modes) if f.get(f"f:{ident}:{m}") == "oui"]}
                         for ident, modes in MODES_POSSIBLES.items()
                         if any(f.get(f"f:{ident}:{m}") == "oui" for m in modes)],
        "entretien": {"questions": str(f.get("questions", "")).strip(),
                      "consigne": str(f.get("consigne", "")).replace("\r\n", "\n").strip()},
        "mise_en_place": {"creer_taches": f.get("creer_taches") == "oui"},
        "rappel_agent": {"actif": f.get("rappel_agent") == "oui"},
        "fichiers_agent": _fichiers_agent(f),
    }


def installer(app: FastAPI, *, stockage: Stockage, page: Callable[..., Response], exiger: Callable[[Request, str], Any],
              csrf_valide: Callable[[Any, Any], bool], ip: Callable[[Request], str | None],
              orchestrateur: httpx.Client) -> None:

    def lire() -> dict[str, Any]:
        rep = orchestrateur.get("/interne/reglages")
        rep.raise_for_status()
        return rep.json()["accueil"]

    def ecran(session: Any, statut: int = 200, accueil: dict[str, Any] | None = None, **contexte: Any) -> Response:
        if accueil is None:
            try:
                accueil = lire()
            except (httpx.HTTPError, ValueError, KeyError) as erreur:
                return page("message.html", session, 502, titre="Premiers pas indisponibles",
                            texte=f"L'orchestrateur ne répond pas ({erreur}). Réessayez dans un instant.")
        actifs = {f["id"]: set(f.get("modes") or []) for f in accueil.get("fournisseurs") or []}
        return page("premiers_pas.html", session, statut, rubrique="cellules", accueil=accueil, actifs=actifs,
                    possibles={k: sorted(v) for k, v in MODES_POSSIBLES.items()},
                    fichiers=FICHIERS_AFFICHES, **contexte)

    @app.get(f"{P}/premiers-pas")
    def premiers_pas_voir(request: Request) -> Response:
        session = exiger(request, "cellules.voir")
        return ecran(session) if not isinstance(session, Response) else session

    @app.post(f"{P}/premiers-pas")
    async def premiers_pas_enregistrer(request: Request) -> Response:
        session = exiger(request, "cellules.modifier")
        if isinstance(session, Response):
            return session
        f = await request.form()
        if not csrf_valide(session, f):
            return page("message.html", session, 403, titre="Action refusée", texte="Jeton de formulaire invalide.")
        try:
            avant = lire()
        except (httpx.HTTPError, ValueError, KeyError) as erreur:
            return page("message.html", session, 502, titre="Premiers pas indisponibles",
                        texte=f"L'orchestrateur ne répond pas ({erreur}). Réessayez dans un instant.")
        nouveau = lire_formulaire(f, avant)
        try:
            rep = orchestrateur.put("/interne/reglages", json={"accueil": nouveau})
        except httpx.HTTPError as erreur:
            return ecran(session, 502, accueil=nouveau, erreurs=[f"Réglages non appliqués : {erreur}."])
        if rep.status_code == 400:
            return ecran(session, 400, accueil=nouveau, erreurs=rep.json().get("erreurs"))
        if rep.status_code != 200:
            return ecran(session, 502, accueil=nouveau, erreurs=[f"Réglages refusés ({rep.status_code})."])
        stockage.journaliser(session.email, "réglages des premiers pas modifiés",
                             {"avant": avant, "apres": rep.json()["accueil"]}, ip(request))
        return ecran(session, accueil=rep.json()["accueil"], message="Premiers pas enregistrés : les espaces les "
                                                                       "appliquent tout de suite.")
