"""``/api/projets`` : Mbiling Projets pour Mbiling Web (menu Projets).

HTTP mince au-dessus de :mod:`mbiling_cli.projets`. Comme toute route ``/api/``, elle n'est servie qu'après la
connexion. La personne qui agit est le compte connecté (``request.state.session.user_id``) ; sans session
(poste local), c'est « proprietaire ». Un projet confidentiel n'est listé que pour ses membres et son
responsable.
"""

from __future__ import annotations

import secrets
from contextlib import contextmanager
from datetime import date
from typing import Any, Iterator, Optional

from fastapi import APIRouter, File, Form, HTTPException, Request, UploadFile
from fastapi.responses import FileResponse
from pydantic import BaseModel, Field

from mbiling_cli.projets import amendements, charte, documents, pilote, planification, stockage
from mbiling_cli.projets.catalogue import CatalogueError, charger_catalogue

router = APIRouter()


def _acteur(request: Request) -> str:
    session = getattr(request.state, "session", None)
    return str(getattr(session, "user_id", "") or "") or "proprietaire"


@contextmanager
def _magasin() -> Iterator[Any]:
    conn = stockage.ouvrir()
    try:
        yield conn
    except (stockage.ProjetError, CatalogueError) as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    finally:
        conn.close()


def _room_db():
    from gateway import hosted_rooms

    return hosted_rooms.default_db_path()


def _visible(conn, projet_id: str, acteur: str) -> dict[str, Any]:
    p = stockage.projet(conn, projet_id)
    if p["confidentiel"] and acteur != p["responsable"] and not stockage.roles_de(conn, projet_id, acteur):
        raise HTTPException(status_code=404, detail="projet inconnu")
    return p


def _statuts_tableau(p: dict[str, Any], ids: list[str]) -> dict[str, str]:
    if not ids:
        return {}
    try:
        from mbiling_cli import kanban_db

        with kanban_db.connect_closing(board=p["tableau"] or None) as conn:
            return {t: getattr(kanban_db.get_task(conn, t), "status", "") or "" for t in ids}
    except Exception:  # tableau absent ou illisible : les tâches restent « inconnues » dans l'analyse
        return {}


# ------------------------------------------------------------------------------------------- lecture

@router.get("/api/projets/catalogue")
def lire_catalogue() -> dict:
    cat = charger_catalogue()
    return {
        "gabarits": [{k: g.get(k) for k in ("id", "nom", "description", "roles", "phases", "champs",
                                            "types_groupe", "vocabulaire", "etancheite_recommandee")}
                     for g in cat.liste("gabarits")],
        "roles": [{k: r.get(k) for k in ("id", "nom", "mission", "niveau_action")} for r in cat.liste("roles")],
        "roles_humains": cat.liste("roles_humains"),
        "types_groupe": [{k: t.get(k) for k in ("id", "nom", "description", "critere_fin_defaut")}
                         for t in cat.liste("types_groupe")],
        "niveaux_action": [{k: n.get(k) for k in ("id", "nom", "description")} for n in cat.liste("niveaux_action")],
    }


@router.get("/api/projets")
def lister(request: Request) -> dict:
    cat = charger_catalogue()
    with _magasin() as conn:
        vue = pilote.portefeuille(conn, cat, aujourdhui=date.today(), visible_pour=None)
        if vue["projets"]:
            planification.assurer(cat)
        acteur = _acteur(request)
        vue["projets"] = [p for p in vue["projets"] if not p["confidentiel"]
                          or acteur == stockage.projet(conn, p["id"])["responsable"]
                          or stockage.roles_de(conn, p["id"], acteur)]
        return vue


@router.get("/api/projets/charge")
def charge() -> dict:
    with _magasin() as conn:
        return {"agents": pilote.charge_agents(conn, charger_catalogue())}


@router.get("/api/projets/groupes-disponibles")
def groupes_disponibles() -> dict:
    from gateway import hosted_rooms

    try:
        salles = hosted_rooms.list_rooms(_room_db())
    except Exception:
        salles = []
    with _magasin() as conn:
        return {"groupes": [{"room_id": s["room_id"], "nom": s.get("name", ""),
                             "membres": [m.get("handle") or m.get("profile") for m in s.get("members") or ()],
                             "projet_id": (stockage.groupe(conn, s["room_id"]) or {}).get("projet_id", "")}
                            for s in salles]}


@router.get("/api/projets/{projet_id}")
def voir(projet_id: str, request: Request) -> dict:
    with _magasin() as conn:
        p = _visible(conn, projet_id, _acteur(request))
        gabarit = p.pop("gabarit", None) or {}
        return {
            **p,
            "membres": stockage.membres(conn, projet_id),
            "jalons": stockage.jalons(conn, projet_id),
            "versions": stockage.versions(conn, projet_id),
            "exigences": stockage.exigences(conn, projet_id),
            "brouillon": next(([*stockage.exigences(conn, projet_id, v["version"])] for v in
                               reversed(stockage.versions(conn, projet_id)) if v["statut"] == "brouillon"), []),
            "taches": stockage.taches(conn, projet_id),
            "groupes": stockage.groupes_du_projet(conn, projet_id),
            "amendements": amendements.amendements(conn, projet_id),
            "registre": stockage.registre(conn, projet_id),
            "sante_detail": pilote.evaluer_sante(conn, charger_catalogue(), projet_id, aujourdhui=date.today()),
            "carnet": charte.carnet(conn, projet_id),
            "documents": documents.lister(conn, projet_id),
            "categories_documents": list(gabarit.get("documents_types") or []),
        }


@router.get("/api/projets/{projet_id}/journal")
def journal(projet_id: str, request: Request) -> dict:
    with _magasin() as conn:
        _visible(conn, projet_id, _acteur(request))
        return {"journal": stockage.lire_journal(conn, projet_id)}


# ------------------------------------------------------------------------------------------ écriture

class NouveauProjet(BaseModel):
    nom: str
    gabarit_id: str
    objectif: str = ""
    description: str = ""
    client: str = ""
    date_debut: str = ""
    date_fin: str = ""
    confidentiel: Optional[bool] = None
    champs: dict[str, str] = Field(default_factory=dict)


@router.post("/api/projets")
def creer(body: NouveauProjet, request: Request) -> dict:
    acteur = _acteur(request)
    cat = charger_catalogue()
    with _magasin() as conn:
        projet_id = stockage.creer_projet(
            conn, cat, nom=body.nom, gabarit_id=body.gabarit_id, auteur=acteur,
            objectif=body.objectif, description=body.description, client=body.client, responsable=acteur,
            date_debut=body.date_debut, date_fin=body.date_fin, confidentiel=body.confidentiel, champs=body.champs)
    planification.assurer(cat)
    return {"id": projet_id}


class ModificationProjet(BaseModel):
    nom: Optional[str] = None
    objectif: Optional[str] = None
    client: Optional[str] = None
    statut: Optional[str] = None
    sante: Optional[str] = None
    date_debut: Optional[str] = None


@router.patch("/api/projets/{projet_id}")
def modifier(projet_id: str, body: ModificationProjet, request: Request) -> dict:
    with _magasin() as conn:
        _visible(conn, projet_id, _acteur(request))
        stockage.modifier_projet(conn, projet_id, _acteur(request),
                                 **{k: v for k, v in body.model_dump().items() if v is not None})
        return {"ok": True}


class Membre(BaseModel):
    membre_id: str
    nature: str = "agent"
    role_id: str
    niveau_action: Optional[int] = None


@router.post("/api/projets/{projet_id}/membres")
def ajouter_membre(projet_id: str, body: Membre, request: Request) -> dict:
    with _magasin() as conn:
        _visible(conn, projet_id, _acteur(request))
        stockage.ajouter_membre(conn, charger_catalogue(), projet_id, membre_id=body.membre_id, nature=body.nature,
                                role_id=body.role_id, auteur=_acteur(request), niveau_action=body.niveau_action)
        return {"membres": stockage.membres(conn, projet_id)}


@router.delete("/api/projets/{projet_id}/membres/{membre_id}")
def retirer_membre(projet_id: str, membre_id: str, request: Request, role_id: Optional[str] = None) -> dict:
    with _magasin() as conn:
        _visible(conn, projet_id, _acteur(request))
        stockage.retirer_membre(conn, projet_id, membre_id, _acteur(request), role_id)
        return {"membres": stockage.membres(conn, projet_id)}


class Exigence(BaseModel):
    numero: str
    titre: str
    texte: str = ""
    priorite: str = ""
    criteres: str = ""
    source: str = ""


class Cahier(BaseModel):
    exigences: list[Exigence]
    motif: str = ""


@router.post("/api/projets/{projet_id}/cahier")
def nouvelle_version(projet_id: str, body: Cahier, request: Request) -> dict:
    with _magasin() as conn:
        _visible(conn, projet_id, _acteur(request))
        version = stockage.creer_version(conn, projet_id, [e.model_dump() for e in body.exigences],
                                         auteur=_acteur(request), motif=body.motif)
        return {"version": version}


class Decision(BaseModel):
    accepte: bool
    motif: str = ""


@router.post("/api/projets/{projet_id}/cahier/{version}/decision")
def decider_version(projet_id: str, version: int, body: Decision, request: Request) -> dict:
    acteur = _acteur(request)
    with _magasin() as conn:
        _visible(conn, projet_id, acteur)
        stockage.exiger_droit(conn, charger_catalogue(), projet_id, acteur, "valider_amendement")
        stockage.decider_version(conn, projet_id, version, accepte=body.accepte, par=acteur, motif=body.motif)
        return {"versions": stockage.versions(conn, projet_id)}


class Amendement(BaseModel):
    texte: str
    nouvelle_date_fin: str = ""


@router.post("/api/projets/{projet_id}/amendements")
def amender(projet_id: str, body: Amendement, request: Request) -> dict:
    with _magasin() as conn:
        _visible(conn, projet_id, _acteur(request))
        ident = amendements.deposer(conn, charger_catalogue(), projet_id, texte=body.texte, auteur=_acteur(request),
                                    nouvelle_date_fin=body.nouvelle_date_fin)
        return amendements.amendement(conn, ident)


class Changements(BaseModel):
    changements: list[dict[str, Any]]


@router.post("/api/projets/amendements/{amendement_id}/analyse")
def analyser(amendement_id: str, body: Changements, request: Request) -> dict:
    with _magasin() as conn:
        amd = amendements.amendement(conn, amendement_id)
        p = _visible(conn, amd["projet_id"], _acteur(request))
        statuts = _statuts_tableau(p, [t["tache_id"] for t in stockage.taches(conn, p["id"])])
        return amendements.proposer_changements(conn, amendement_id, body.changements, auteur=_acteur(request),
                                                statuts_taches=statuts)


@router.post("/api/projets/amendements/{amendement_id}/decision")
def decider_amendement(amendement_id: str, body: Decision, request: Request) -> dict:
    with _magasin() as conn:
        amd = amendements.amendement(conn, amendement_id)
        _visible(conn, amd["projet_id"], _acteur(request))
        return amendements.decider(conn, charger_catalogue(), amendement_id, accepte=body.accepte,
                                   par=_acteur(request), motif=body.motif)


@router.post("/api/projets/amendements/{amendement_id}/replanifier")
def replanifier(amendement_id: str, request: Request) -> dict:
    from mbiling_cli import kanban_db

    with _magasin() as conn:
        amd = amendements.amendement(conn, amendement_id)
        p = _visible(conn, amd["projet_id"], _acteur(request))
        agents = {}
        for m in stockage.membres(conn, p["id"]):
            if m["nature"] == "agent":
                agents.setdefault(m["role_id"], m["membre_id"])
        with kanban_db.connect_closing(board=p["tableau"] or None) as conn_tableau:
            bilan = amendements.appliquer_plan(
                conn, amendement_id,
                amendements.ExecuteurTableau(conn_tableau, auteur=_acteur(request), projet=p, agents_par_role=agents),
                auteur=_acteur(request))
        return {"faites": bilan.faites, "erreurs": bilan.erreurs}


class LienGroupe(BaseModel):
    room_id: str
    type_groupe: str = "projet"
    animateur: str = ""
    objectif: str = ""
    critere_fin: str = ""
    ordre_du_jour: str = ""
    echeance: str = ""


@router.post("/api/projets/{projet_id}/groupes")
def lier_groupe(projet_id: str, body: LienGroupe, request: Request) -> dict:
    """Rattache un groupe et lui donne aussitôt sa charte (rôles, carnet, méthode)."""
    cat = charger_catalogue()
    with _magasin() as conn:
        _visible(conn, projet_id, _acteur(request))
        stockage.lier_groupe(conn, cat, projet_id, body.room_id, auteur=_acteur(request),
                             type_groupe=body.type_groupe, animateur=body.animateur, objectif=body.objectif,
                             critere_fin=body.critere_fin, ordre_du_jour=body.ordre_du_jour, echeance=body.echeance)
        charte.publier(conn, cat, room_db_path=_room_db(), room_id=body.room_id,
                       event_id="projets:" + secrets.token_hex(8))
        return {"groupe": stockage.groupe(conn, body.room_id)}


@router.post("/api/projets/{projet_id}/pilote")
def lancer_pilote(projet_id: str, request: Request) -> dict:
    with _magasin() as conn:
        _visible(conn, projet_id, _acteur(request))
        return pilote.cycle(conn, charger_catalogue(), projet_id, aujourdhui=date.today(), room_db_path=_room_db())


@router.post("/api/projets/{projet_id}/registre/{entree_id}/clore")
def clore(projet_id: str, entree_id: int, request: Request) -> dict:
    with _magasin() as conn:
        _visible(conn, projet_id, _acteur(request))
        stockage.clore_entree(conn, projet_id, entree_id, _acteur(request))
        return {"ok": True}


# ------------------------------------------------------------------------------------- documents

@router.post("/api/projets/{projet_id}/documents")
async def deposer_document(projet_id: str, request: Request, fichier: UploadFile = File(...),
                           categorie: str = Form(""), description: str = Form("")) -> dict:
    cat = charger_catalogue()
    limite = documents.reglages(cat)["taille_max_mo"] * 1024 * 1024
    donnees = await fichier.read(limite + 1)
    with _magasin() as conn:
        _visible(conn, projet_id, _acteur(request))
        if len(donnees) > limite:
            raise stockage.ProjetError(f"document trop gros : {limite // (1024 * 1024)} Mo au plus")
        return documents.ajouter(conn, cat, projet_id, nom=fichier.filename or "document", donnees=donnees,
                                 auteur=_acteur(request), categorie=categorie, description=description)


class DocumentEncode(BaseModel):
    nom: str
    contenu_base64: str
    categorie: str = ""
    description: str = ""


@router.post("/api/projets/{projet_id}/documents/json")
def deposer_document_json(projet_id: str, body: DocumentEncode, request: Request) -> dict:
    """Même dépôt, fichier encodé en base64 : pour Mbiling Desktop, dont le pont ne fait pas de multipart
    vers une cellule du Cloud."""
    import base64
    import binascii

    cat = charger_catalogue()
    limite = documents.reglages(cat)["taille_max_mo"] * 1024 * 1024
    if len(body.contenu_base64) > limite * 4 // 3 + 8:
        raise HTTPException(status_code=400, detail=f"document trop gros : {limite // (1024 * 1024)} Mo au plus")
    try:
        donnees = base64.b64decode(body.contenu_base64, validate=True)
    except (binascii.Error, ValueError) as exc:
        raise HTTPException(status_code=400, detail="contenu illisible (base64 attendu)") from exc
    with _magasin() as conn:
        _visible(conn, projet_id, _acteur(request))
        return documents.ajouter(conn, cat, projet_id, nom=body.nom, donnees=donnees, auteur=_acteur(request),
                                 categorie=body.categorie, description=body.description)


def _document_visible(conn, document_id: str, request: Request) -> dict[str, Any]:
    fiche = documents.document(conn, document_id)
    _visible(conn, fiche["projet_id"], _acteur(request))
    return fiche


@router.get("/api/projets/documents/{document_id}/fichier")
def telecharger_document(document_id: str, request: Request):
    with _magasin() as conn:
        fiche = _document_visible(conn, document_id, request)
        chemin = documents.chemin(conn, document_id)
    if not chemin.is_file():
        raise HTTPException(status_code=404, detail="fichier introuvable")
    return FileResponse(chemin, filename=fiche["nom"])


@router.get("/api/projets/documents/{document_id}/texte")
def lire_document(document_id: str, request: Request, debut: int = 0) -> dict:
    with _magasin() as conn:
        _document_visible(conn, document_id, request)
        return documents.lire(conn, document_id, debut=debut)


@router.delete("/api/projets/documents/{document_id}")
def retirer_document(document_id: str, request: Request) -> dict:
    with _magasin() as conn:
        _document_visible(conn, document_id, request)
        documents.retirer(conn, document_id, auteur=_acteur(request))
        return {"ok": True}
