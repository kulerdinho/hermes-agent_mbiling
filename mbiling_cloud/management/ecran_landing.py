"""Écran « Landing page » de Management : le haut de la page d'accueil du site (le « hero »).

Le hero est un diaporama : chaque diapositive a sa pastille, sa phrase d'accroche, son titre (les
mots entre astérisques s'affichent en or), son texte et ses deux boutons. Le défilement automatique
et son rythme se règlent ici. Le site lit le tout sur /site/donnees.json (clé « landing ») ; la page
garde la première diapositive en dur pour les moteurs de recherche et les navigateurs sans script.
"""
from __future__ import annotations

from typing import Any, Callable

from fastapi import FastAPI, Request
from fastapi.responses import Response

from .stockage import Stockage

P = "/management"
CLE = "landing"
MAX_DIAPOSITIVES = 6
# clé : (libellé, longueur max, sorte) ; sorte : texte, long, lien
CHAMPS = {
    "pastille": ("Pastille (ex. Nouveau)", 24, "texte"),
    "surtitre": ("Phrase à côté de la pastille", 120, "texte"),
    "titre": ("Titre (mettez entre *astérisques* les mots en or)", 120, "texte"),
    "texte": ("Texte sous le titre", 400, "long"),
    "bouton": ("Bouton principal (vide : pas de bouton)", 40, "texte"),
    "lien": ("Lien du bouton principal (vide : ouvre l'inscription)", 300, "lien"),
    "bouton2": ("Second bouton (vide : pas de bouton)", 40, "texte"),
    "lien2": ("Lien du second bouton", 300, "lien"),
}


def _lien_valide(v: str) -> bool:
    return v.startswith("https://") or (v.startswith("/") and not v.startswith("//"))


def lire_formulaire(f: Any) -> tuple[dict[str, Any], list[str]]:
    erreurs: list[str] = []
    diapositives: list[tuple[int, dict[str, str]]] = []
    for i in range(MAX_DIAPOSITIVES + 1):
        d = {cle: str(f.get(f"d{i}:{cle}", "") or "").strip() for cle in CHAMPS}
        if not d["titre"]:
            continue  # titre vide : diapositive retirée (ou case vide d'ajout)
        if f.get(f"d{i}:retirer") == "on":
            continue
        for cle, (libelle, longueur, sorte) in CHAMPS.items():
            if len(d[cle]) > longueur:
                erreurs.append(f"Diapositive « {d['titre'][:30]} » : « {libelle} » fait {longueur} caractères au plus.")
            if sorte == "lien" and d[cle] and not _lien_valide(d[cle]):
                erreurs.append(f"Diapositive « {d['titre'][:30]} » : un lien commence par https:// ou par /.")
        if d["titre"].count("*") % 2:
            erreurs.append(f"Diapositive « {d['titre'][:30]} » : les astérisques vont par deux (*mots en or*).")
        if d["bouton2"] and not d["lien2"]:
            erreurs.append(f"Diapositive « {d['titre'][:30]} » : le second bouton a besoin d'un lien.")
        try:
            ordre = int(str(f.get(f"d{i}:ordre", i)).strip() or i)
        except ValueError:
            ordre = i
        diapositives.append((ordre, d))
    if not diapositives:
        erreurs.append("Gardez au moins une diapositive (un titre).")
    if len(diapositives) > MAX_DIAPOSITIVES:
        erreurs.append(f"{MAX_DIAPOSITIVES} diapositives au plus.")
    try:
        intervalle = int(str(f.get("intervalle_secondes", "")).strip())
        if not 3 <= intervalle <= 60:
            raise ValueError
    except ValueError:
        erreurs.append("Le rythme du défilement est un nombre de secondes entre 3 et 60.")
        intervalle = 7
    diapositives.sort(key=lambda e: e[0])
    return {"defilement": f.get("defilement") == "on", "intervalle_secondes": intervalle,
            "diapositives": [d for _, d in diapositives][:MAX_DIAPOSITIVES]}, erreurs


def installer(app: FastAPI, *, stockage: Stockage, page: Callable[..., Response], exiger: Callable[[Request, str], Any],
              csrf_valide: Callable[[Any, Any], bool], ip: Callable[[Request], str | None],
              defauts: dict[str, Any]) -> Callable[[], dict[str, Any]]:
    """Installe l'écran ; rend la fonction qui donne les réglages publics (pour /site/donnees.json)."""

    def reglages() -> dict[str, Any]:
        propres = {k: v for k, v in (stockage.lire(CLE) or {}).items() if not k.startswith("_")}
        return {**defauts, **propres}

    def ecran(session: Any, statut: int = 200, **contexte: Any) -> Response:
        contexte.setdefault("reglages", reglages())
        diapositives = list(contexte["reglages"].get("diapositives") or [])
        if len(diapositives) < MAX_DIAPOSITIVES:
            diapositives.append({})  # une case vide pour en ajouter une
        return page("landing.html", session, statut, champs=CHAMPS, diapositives=diapositives, **contexte)

    @app.get(f"{P}/landing")
    def voir(request: Request) -> Response:
        session = exiger(request, "site.voir")
        return session if isinstance(session, Response) else ecran(session)

    @app.post(f"{P}/landing")
    async def enregistrer(request: Request) -> Response:
        session = exiger(request, "site.modifier")
        if isinstance(session, Response):
            return session
        f = await request.form()
        if not csrf_valide(session, f):
            return page("message.html", session, 403, titre="Action refusée", texte="Jeton de formulaire invalide.")
        nouveau, erreurs = lire_formulaire(f)
        if erreurs:
            return ecran(session, 400, reglages=nouveau, erreurs=erreurs)
        avant = reglages()
        stockage.ecrire(CLE, nouveau, session.email)
        stockage.journaliser(session.email, "landing page modifiée", {"avant": avant, "apres": nouveau}, ip(request))
        return ecran(session, message="Landing page enregistrée. Le site l'affiche aussitôt.")

    return reglages
