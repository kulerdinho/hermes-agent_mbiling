"""Écran « Plans » de Management (1b.1) : un plan est une liste de droits nommés (catalogue commun
``mbiling_cloud/catalogue_droits.json``). Les plans de départ viennent de ``plans.json``, chargés une
seule fois ; ensuite tout se règle ici. Management pousse à l'orchestrateur le plan de chaque
organisation (et le plan par défaut), qui en tire les réglages imposés aux cellules.
"""
from __future__ import annotations

import json
import re
from pathlib import Path
from typing import Any, Callable

import httpx
from fastapi import FastAPI, Request
from fastapi.responses import Response

from .. import plans_droits
from .ecran_site import verifier_commercial
from .stockage import Stockage

P = "/management"
CLE_PLANS = "plans"
CLE_ABONNEMENTS = "abonnements"
_ID_PLAN = re.compile(r"^[a-z0-9-]{2,30}$")
_ALIAS = re.compile(r"^org-[a-z0-9-]{2,40}$")


def installer(app: FastAPI, *, stockage: Stockage, page: Callable[..., Response], exiger: Callable[[Request, str], Any],
              csrf_valide: Callable[[Any, Any], bool], ip: Callable[[Request], str | None],
              orchestrateur: httpx.Client, actif: bool, depart: Path, devise_defaut: str = "") -> Callable[[], None]:
    """Ajoute les routes ; rend la tâche de fond qui synchronise l'orchestrateur après un démarrage."""
    catalogue = plans_droits.charger_catalogue()
    if stockage.lire(CLE_PLANS) is None:
        initial = json.loads(depart.read_text(encoding="utf-8"))
        stockage.ecrire(CLE_PLANS, {"defaut": initial["defaut"], "plans": initial["plans"]}, "système")
    synchronise = {"fait": not actif}

    def plans() -> dict[str, Any]:
        return {k: v for k, v in (stockage.lire(CLE_PLANS) or {}).items() if not k.startswith("_")}

    def abonnements() -> dict[str, str]:
        return (stockage.lire(CLE_ABONNEMENTS) or {}).get("organisations", {})

    def pousser(nom: str, plan_id: str) -> None:
        plan = plans()["plans"][plan_id]
        rep = orchestrateur.put(f"/interne/droits/{nom}", json={"plan": plan_id, "droits": plan["droits"],
                                                                 "libelle": plan.get("libelle", plan_id),
                                                                 "commercial": plan.get("commercial") or {}})
        if rep.status_code == 404:
            return  # organisation supprimée depuis : rien à appliquer
        rep.raise_for_status()

    def pousser_plan(plan_id: str) -> None:
        """Applique un plan modifié partout où il sert."""
        if plans()["defaut"] == plan_id:
            pousser("toutes", plan_id)
        for alias, p in abonnements().items():
            if p == plan_id:
                pousser(alias, plan_id)

    def synchroniser() -> None:
        """Après un démarrage, une fois : l'orchestrateur reçoit le plan par défaut et ceux des organisations."""
        if synchronise["fait"]:
            return
        pousser("toutes", plans()["defaut"])
        for alias, plan_id in abonnements().items():
            if plan_id in plans()["plans"]:
                pousser(alias, plan_id)
        synchronise["fait"] = True

    def ecran(session: Any, statut: int = 200, **contexte: Any) -> Response:
        organisations = None  # None : orchestrateur absent ou injoignable (la liste n'est pas montrée)
        if actif:
            try:
                rep = orchestrateur.get("/interne/cellules")
                rep.raise_for_status()
                organisations = [{"alias": c["alias"], "nom": c["nom"]} for c in rep.json()["cellules"]]
            except (httpx.HTTPError, ValueError, KeyError):
                pass
        return page("plans.html", session, statut, catalogue=catalogue, plans=plans(), abonnements=abonnements(),
                    organisations=organisations, **contexte)

    def formulaire_valide(request: Request, session: Any, formulaire: Any) -> Response | None:
        if not csrf_valide(session, formulaire):
            return page("message.html", session, 403, titre="Action refusée", texte="Jeton de formulaire invalide.")
        return None

    def appliquer(session: Any, request: Request, action: str, detail: dict[str, Any],
                  appliquer_: Callable[[], None], message: str) -> Response:
        try:
            appliquer_()
        except httpx.HTTPError as erreur:
            stockage.journaliser(session.email, f"{action} (non appliqué aux cellules)", {**detail, "erreur": str(erreur)},
                                 ip(request))
            return ecran(session, 502, erreurs=[f"Enregistré, mais pas encore appliqué aux cellules : {erreur}. "
                                                "Ce sera refait au prochain démarrage de Management."])
        stockage.journaliser(session.email, action, detail, ip(request))
        return ecran(session, message=message)

    @app.get(f"{P}/plans")
    def voir(request: Request) -> Response:
        session = exiger(request, "plans.voir")
        return session if isinstance(session, Response) else ecran(session)

    @app.post(f"{P}/plans/nouveau")
    async def creer(request: Request) -> Response:
        session = exiger(request, "plans.modifier")
        if isinstance(session, Response):
            return session
        f = await request.form()
        if (refus := formulaire_valide(request, session, f)) is not None:
            return refus
        tous = plans()
        plan_id, libelle = str(f.get("id", "")).strip().lower(), str(f.get("libelle", "")).strip()[:60]
        modele = tous["plans"].get(str(f.get("copie_de", "")))
        if (not _ID_PLAN.fullmatch(plan_id) or plan_id in tous["plans"] or plan_id in ("nouveau", "defaut")
                or not libelle or modele is None):
            return ecran(session, 400, erreurs=["Identifiant (2 à 30 caractères : a-z, 0-9, -) libre, nom et plan "
                                                "modèle obligatoires."])
        tous["plans"][plan_id] = {"libelle": libelle, "droits": dict(modele["droits"])}
        stockage.ecrire(CLE_PLANS, tous, session.email)
        stockage.journaliser(session.email, "plan créé", {"plan": plan_id, "copie_de": f.get("copie_de")}, ip(request))
        return ecran(session, message=f"Plan « {libelle} » créé.")

    @app.post(f"{P}/plans/defaut")
    async def choisir_defaut(request: Request) -> Response:
        session = exiger(request, "plans.modifier")
        if isinstance(session, Response):
            return session
        f = await request.form()
        if (refus := formulaire_valide(request, session, f)) is not None:
            return refus
        tous, plan_id = plans(), str(f.get("plan", ""))
        if plan_id not in tous["plans"]:
            return ecran(session, 400, erreurs=["Plan inconnu."])
        avant, tous["defaut"] = tous["defaut"], plan_id
        stockage.ecrire(CLE_PLANS, tous, session.email)
        return appliquer(session, request, "plan par défaut changé", {"avant": avant, "apres": plan_id},
                         lambda: pousser("toutes", plan_id), "Plan par défaut enregistré.")

    @app.post(f"{P}/plans/{{plan_id}}")
    async def modifier(request: Request, plan_id: str) -> Response:
        session = exiger(request, "plans.modifier")
        if isinstance(session, Response):
            return session
        f = await request.form()
        if (refus := formulaire_valide(request, session, f)) is not None:
            return refus
        tous = plans()
        if plan_id not in tous["plans"]:
            return ecran(session, 404, erreurs=["Plan inconnu."])
        droits, erreurs = plans_droits.verifier(catalogue, {k.removeprefix("d:"): v for k, v in f.multi_items()
                                                            if k.startswith("d:")})
        libelle = str(f.get("libelle", "")).strip()[:60]
        if not libelle:
            erreurs.append("Le nom du plan est obligatoire.")
        avant = tous["plans"][plan_id]
        # Partie « Sur le site public » : seulement si le formulaire la contient (sinon gardée telle quelle).
        commercial = avant.get("commercial")
        if "c:presence" in f:
            commercial, erreurs_site = verifier_commercial(dict(f), devise_defaut)
            erreurs += erreurs_site
        if erreurs:
            return ecran(session, 400, erreurs=erreurs)
        tous["plans"][plan_id] = {"libelle": libelle, "droits": droits}
        if commercial is not None:
            tous["plans"][plan_id]["commercial"] = commercial
        stockage.ecrire(CLE_PLANS, tous, session.email)
        return appliquer(session, request, "plan modifié", {"plan": plan_id, "avant": avant, "apres": tous["plans"][plan_id]},
                         lambda: pousser_plan(plan_id), f"Plan « {libelle} » enregistré et appliqué aux organisations qui l'ont.")

    @app.post(f"{P}/cellules/{{alias}}/plan")
    async def donner_plan(request: Request, alias: str) -> Response:
        session = exiger(request, "plans.modifier")
        if isinstance(session, Response):
            return session
        f = await request.form()
        if (refus := formulaire_valide(request, session, f)) is not None:
            return refus
        plan_id = str(f.get("plan", ""))
        if not _ALIAS.fullmatch(alias) or (plan_id and plan_id not in plans()["plans"]):
            return ecran(session, 400, erreurs=["Organisation ou plan inconnu."])
        tous = abonnements()
        avant = tous.get(alias)
        if plan_id:
            tous[alias] = plan_id
        else:
            tous.pop(alias, None)
        stockage.ecrire(CLE_ABONNEMENTS, {"organisations": tous}, session.email)

        def appliquer_plan() -> None:
            if plan_id:
                pousser(alias, plan_id)
            else:
                orchestrateur.delete(f"/interne/droits/{alias}").raise_for_status()
        return appliquer(session, request, "plan d'une organisation changé",
                         {"organisation": alias, "avant": avant, "apres": plan_id or "(par défaut)"}, appliquer_plan,
                         f"{alias} : plan {'« ' + plans()['plans'][plan_id]['libelle'] + ' »' if plan_id else 'par défaut'}.")

    return synchroniser
