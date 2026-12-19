"""``/api/accueil`` : premiers pas d'un nouvel espace Mbiling (lot 2).

Avant le premier tableau de bord, la page ``/accueil`` de Mbiling Web fait nommer l'organisation,
crée l'agent principal (nom, rôle, instructions, photo), branche son cerveau (IA Mbiling, clé d'un
fournisseur, abonnement ChatGPT ou autre API compatible), puis mène un court entretien avec l'agent.

Le réglage vient de Management, par la couche imposée de la cellule (``mbiling.accueil``) ; l'état
(étape atteinte, fait, mission) est gardé dans ``accueil.json`` à la racine de l'espace : un autre
navigateur ou appareil du même compte reprend donc là où le parcours en est. Hors d'une cellule Mbiling
(pas de ``MBILING_ORGANISATION``) ou sans réglage, l'accueil n'existe pas. Un espace déjà utilisé (au
moins une conversation enregistrée) est considéré comme fait : personne n'est jamais bloqué.
"""
from __future__ import annotations

import base64
import binascii
import json
import logging
import os
import re
import sqlite3
import threading
import time
from pathlib import Path
from typing import Any, Optional

from fastapi import APIRouter, HTTPException
from fastapi.responses import FileResponse
from pydantic import BaseModel, Field
from starlette.concurrency import run_in_threadpool

_log = logging.getLogger("mbiling_cli.web_server")
router = APIRouter()

ETAT = "accueil.json"
CLE_IA_MBILING = "MBILING_IA_ESSAI_CLE"
PHOTO_MAX = 1024 * 1024
_PHOTO_TYPES = {"image/png": "png", "image/jpeg": "jpg", "image/webp": "webp"}
_DATA_URL = re.compile(r"data:(image/(?:png|jpeg|webp));base64,([A-Za-z0-9+/=\s]+)")

# Fournisseurs que l'accueil sait brancher : variable de la clé, fournisseur du moteur, sonde de la clé.
FOURNISSEURS: dict[str, dict[str, str]] = {
    "openai": {"variable": "OPENAI_API_KEY", "moteur": "openai-api", "abonnement": "openai-codex",
               "sonde": "https://api.openai.com/v1/models", "auth": "bearer"},
    "anthropic": {"variable": "ANTHROPIC_API_KEY", "moteur": "anthropic",
                  "sonde": "https://api.anthropic.com/v1/models", "auth": "x-api-key"},
    "qwen": {"variable": "DASHSCOPE_API_KEY", "moteur": "alibaba",
             "sonde": "https://dashscope-intl.aliyuncs.com/compatible-mode/v1/models", "auth": "bearer"},
    "deepseek": {"variable": "DEEPSEEK_API_KEY", "moteur": "deepseek",
                 "sonde": "https://api.deepseek.com/models", "auth": "bearer"},
}


# --- Réglage, état ---------------------------------------------------------------------------------

def reglage() -> Optional[dict[str, Any]]:
    """Le réglage ``accueil`` venu de Management, ou ``None`` hors d'une cellule Mbiling."""
    if not os.environ.get("MBILING_ORGANISATION"):
        return None
    try:
        from mbiling_cli.managed_scope import load_managed_config
        bloc = (load_managed_config().get("mbiling") or {}).get("accueil")
    except Exception:  # noqa: BLE001 — couche imposée illisible : pas d'accueil plutôt qu'un blocage
        return None
    return bloc if isinstance(bloc, dict) else None


def racine() -> Path:
    from mbiling_cli.profiles import _get_default_mbiling_home
    return Path(_get_default_mbiling_home())


def _conversations(base: Path) -> int:
    chemin = base / "state.db"
    if not chemin.is_file():
        return 0
    try:
        with sqlite3.connect(f"file:{chemin}?mode=ro", uri=True, timeout=2) as db:
            return int(db.execute("SELECT COUNT(*) FROM sessions").fetchone()[0])
    except sqlite3.Error:
        return 0


def lire_etat(base: Optional[Path] = None) -> dict[str, Any]:
    base = base or racine()
    chemin = base / ETAT
    try:
        etat = json.loads(chemin.read_text(encoding="utf-8"))
        if isinstance(etat, dict):
            return etat
    except (OSError, ValueError):
        pass
    # Première lecture : un espace qui a déjà servi ne repasse pas par l'accueil.
    etat = {"fait": _conversations(base) > 0}
    if etat["fait"]:
        etat["raison"] = "espace déjà utilisé"
        ecrire_etat(etat, base)
    return etat


def ecrire_etat(etat: dict[str, Any], base: Optional[Path] = None) -> None:
    from utils import atomic_write_text
    atomic_write_text((base or racine()) / ETAT, json.dumps(etat, ensure_ascii=False, indent=2) + "\n",
                      create_mode=0o644)


_VERROU_ETAT = threading.Lock()


def avancer(etape: int, base: Optional[Path] = None) -> int:
    """Note l'étape atteinte (jamais en arrière : « Retour » dans un navigateur ne recule pas les autres)."""
    with _VERROU_ETAT:
        etat = lire_etat(base)
        atteinte = max(int(etat.get("etape") or 1), etape)
        if atteinte != etat.get("etape"):
            etat["etape"] = atteinte
            ecrire_etat(etat, base)
        return atteinte


def _exiger_actif() -> dict[str, Any]:
    r = reglage()
    if r is None or not r.get("actif"):
        raise HTTPException(status_code=404, detail="Pas de premiers pas dans cet espace.")
    return r


# --- Agent principal ---------------------------------------------------------------------------------

def _dossier_agent(nom: str) -> Path:
    from mbiling_cli.web_routers.profiles import _resolve_profile_dir
    return Path(_resolve_profile_dir(nom))


def photo_de(dossier: Path) -> Optional[Path]:
    for ext in ("png", "jpg", "webp"):
        if (dossier / f"photo.{ext}").is_file():
            return dossier / f"photo.{ext}"
    return None


def _agent_principal() -> dict[str, Any]:
    from mbiling_cli import profiles as profiles_mod
    dossier = racine()
    meta: dict[str, Any] = {}
    try:
        meta = profiles_mod.read_profile_meta(dossier) or {}
    except Exception:  # noqa: BLE001
        meta = {}
    return {"nom": meta.get("display_name") or "", "role": meta.get("description") or "",
            "photo": photo_de(dossier) is not None}


def ame(nom: str, role: str, instructions: str) -> str:
    """SOUL.md de l'agent principal : qui il est, puis les instructions de l'utilisateur."""
    texte = f"# {nom}\n\nRôle : {role}\n"
    if instructions.strip():
        texte += f"\n{instructions.strip()}\n"
    return texte


_ENTETE_AME = re.compile(r"\A# (?P<nom>[^\n]*)\n\nRôle : (?P<role>[^\n]*)\n(?:\n)?")


def lire_fiche(agent: str) -> dict[str, Any]:
    """Nom, rôle et instructions d'un agent, tels que l'utilisateur les a écrits (sans l'en-tête
    « # nom / Rôle : … » que Mbiling ajoute en tête de son SOUL.md)."""
    from mbiling_cli import profiles as profiles_mod
    dossier = _dossier_agent(agent)
    try:
        meta = profiles_mod.read_profile_meta(dossier) or {}
    except Exception:  # noqa: BLE001
        meta = {}
    ame_actuelle = (dossier / "SOUL.md").read_text(encoding="utf-8-sig") if (dossier / "SOUL.md").is_file() else ""
    entete = _ENTETE_AME.match(ame_actuelle)
    instructions = ame_actuelle[entete.end():] if entete else ame_actuelle
    return {"agent": agent, "nom": meta.get("display_name") or (entete.group("nom") if entete else ""),
            "role": meta.get("description") or (entete.group("role") if entete else ""),
            "instructions": instructions.strip(), "photo": photo_de(dossier) is not None}


def ecrire_fiche(agent: str, nom: str, role: str, instructions: str) -> None:
    from mbiling_cli import profiles as profiles_mod
    from utils import atomic_write_text
    dossier = _dossier_agent(agent)
    profiles_mod.set_profile_display_name(agent, nom)
    profiles_mod.write_profile_meta(dossier, description=role, description_auto=False)
    atomic_write_text(dossier / "SOUL.md", ame(nom, role, instructions), preserve_mode=True, create_mode=0o644)


class AgentAccueil(BaseModel):
    nom: str = Field(min_length=1, max_length=64)
    role: str = Field(min_length=1, max_length=120)
    instructions: str = Field(default="", max_length=4000)


class FicheAgent(BaseModel):
    nom: str = Field(min_length=1, max_length=64)
    role: str = Field(min_length=1, max_length=200)
    instructions: str = Field(default="", max_length=20000)


class PhotoAgent(BaseModel):
    image: str = Field(max_length=2 * PHOTO_MAX)


class CerveauAccueil(BaseModel):
    mode: str
    fournisseur: str = ""
    cle: str = Field(default="", max_length=400)
    modele: str = Field(default="", max_length=200)
    adresse: str = Field(default="", max_length=300)
    nom: str = Field(default="", max_length=60)


class TacheProposee(BaseModel):
    titre: str = Field(min_length=1, max_length=200)


class AgentPropose(BaseModel):
    nom: str = Field(min_length=1, max_length=64)
    role: str = Field(default="", max_length=200)


class EtapeAccueil(BaseModel):
    etape: int = Field(ge=1, le=4)


class FinAccueil(BaseModel):
    passe: bool = False
    organisation: str = Field(default="", max_length=120)
    mission: str = Field(default="", max_length=1000)
    taches: list[TacheProposee] = Field(default_factory=list, max_length=5)
    agents: list[AgentPropose] = Field(default_factory=list, max_length=5)


# --- Routes ------------------------------------------------------------------------------------------

@router.get("/api/accueil")
async def etat_accueil() -> dict[str, Any]:
    r = reglage()
    if r is None or not r.get("actif"):
        return {"actif": False, "fait": True}
    etat = await run_in_threadpool(lire_etat)
    reponse: dict[str, Any] = {"actif": True, "fait": bool(etat.get("fait")), "reglages": r,
                               "etape": int(etat.get("etape") or 1),
                               "agent": await run_in_threadpool(_agent_principal)}
    # Après l'accueil, un rappel invite à compléter l'agent principal jusqu'à ce qu'il soit ouvert.
    reponse["rappel"] = bool(etat.get("fait") and etat.get("rappel_agent")
                             and (r.get("rappel_agent") or {}).get("actif", True))
    return reponse


@router.post("/api/accueil/etape")
async def noter_etape(body: EtapeAccueil) -> dict[str, Any]:
    """L'organisation est nommée hors de la cellule (orchestrateur) : la page signale l'étape atteinte."""
    _exiger_actif()
    return {"ok": True, "etape": await run_in_threadpool(avancer, body.etape)}


@router.post("/api/accueil/rappel-vu")
async def rappel_vu() -> dict[str, Any]:
    """L'utilisateur a ouvert la fiche de son agent principal : le rappel s'arrête."""
    def _marquer() -> None:
        etat = lire_etat()
        if etat.get("rappel_agent"):
            etat["rappel_agent"] = False
            etat["rappel_vu_le"] = time.time()
            ecrire_etat(etat)

    await run_in_threadpool(_marquer)
    return {"ok": True}


@router.get("/api/profiles/{name}/fiche")
async def fiche_agent(name: str) -> dict[str, Any]:
    try:
        return await run_in_threadpool(lire_fiche, name)
    except (FileNotFoundError, ValueError) as erreur:
        raise HTTPException(status_code=404, detail=str(erreur)) from erreur


@router.put("/api/profiles/{name}/fiche")
async def modifier_fiche_agent(name: str, body: FicheAgent) -> dict[str, Any]:
    nom, role = " ".join(body.nom.split()), " ".join(body.role.split())
    try:
        await run_in_threadpool(ecrire_fiche, name, nom, role, body.instructions)
    except (FileNotFoundError, ValueError) as erreur:
        raise HTTPException(status_code=400, detail=str(erreur)) from erreur
    return await run_in_threadpool(lire_fiche, name)


@router.post("/api/accueil/agent")
async def creer_agent_principal(body: AgentAccueil) -> dict[str, Any]:
    _exiger_actif()
    from mbiling_cli import profiles as profiles_mod
    from utils import atomic_write_text
    nom, role = " ".join(body.nom.split()), " ".join(body.role.split())

    def _ecrire() -> None:
        dossier = racine()
        profiles_mod.set_profile_display_name("default", nom)
        profiles_mod.write_profile_meta(dossier, description=role, description_auto=False)
        atomic_write_text(dossier / "SOUL.md", ame(nom, role, body.instructions), preserve_mode=True,
                          create_mode=0o644)

    await run_in_threadpool(_ecrire)
    await run_in_threadpool(avancer, 3)
    return {"ok": True, "nom": nom, "role": role}


@router.get("/api/profiles/{name}/photo")
async def lire_photo(name: str):
    photo = photo_de(_dossier_agent(name))
    if photo is None:
        raise HTTPException(status_code=404, detail="Pas de photo.")
    return FileResponse(photo, headers={"Cache-Control": "no-cache"})


@router.put("/api/profiles/{name}/photo")
async def poser_photo(name: str, body: PhotoAgent) -> dict[str, Any]:
    trouve = _DATA_URL.fullmatch(body.image.strip())
    if not trouve:
        raise HTTPException(status_code=400, detail="Image PNG, JPEG ou WebP attendue.")
    try:
        octets = base64.b64decode(re.sub(r"\s", "", trouve.group(2)), validate=True)
    except (binascii.Error, ValueError):
        raise HTTPException(status_code=400, detail="Image illisible.")
    if not octets or len(octets) > PHOTO_MAX:
        raise HTTPException(status_code=400, detail="Image trop lourde (1 Mo au plus).")
    signatures = {"png": (b"\x89PNG",), "jpg": (b"\xff\xd8\xff",), "webp": (b"RIFF",)}
    ext = _PHOTO_TYPES[trouve.group(1)]
    if not octets.startswith(signatures[ext]) or (ext == "webp" and octets[8:12] != b"WEBP"):
        raise HTTPException(status_code=400, detail="Le contenu ne correspond pas à une image.")
    dossier = _dossier_agent(name)

    def _ecrire() -> None:
        for ancienne in ("png", "jpg", "webp"):
            (dossier / f"photo.{ancienne}").unlink(missing_ok=True)
        temporaire = dossier / f".photo.{ext}.tmp"
        temporaire.write_bytes(octets)
        os.replace(temporaire, dossier / f"photo.{ext}")

    await run_in_threadpool(_ecrire)
    return {"ok": True}


@router.delete("/api/profiles/{name}/photo")
async def retirer_photo(name: str) -> dict[str, Any]:
    dossier = _dossier_agent(name)
    for ext in ("png", "jpg", "webp"):
        (dossier / f"photo.{ext}").unlink(missing_ok=True)
    return {"ok": True}


async def _sonder_cle(fournisseur: str, cle: str) -> dict[str, Any]:
    """Appel en lecture seule chez le fournisseur : la clé est-elle acceptée ?"""
    import httpx
    f = FOURNISSEURS[fournisseur]
    entetes = {"Accept": "application/json"}
    if f["auth"] == "x-api-key":
        entetes.update({"x-api-key": cle, "anthropic-version": "2023-06-01"})
    else:
        entetes["Authorization"] = f"Bearer {cle}"
    try:
        async with httpx.AsyncClient(timeout=httpx.Timeout(12.0)) as client:
            rep = await client.get(f["sonde"], headers=entetes)
    except Exception:  # noqa: BLE001
        return {"ok": False, "message": "Impossible de joindre le fournisseur pour vérifier la clé. Réessayez."}
    if rep.status_code in (401, 403):
        return {"ok": False, "message": "Cette clé a été refusée par le fournisseur. Vérifiez-la."}
    if rep.is_success or rep.status_code == 429:
        return {"ok": True, "message": ""}
    return {"ok": False, "message": f"Le fournisseur a répondu HTTP {rep.status_code}."}


def _modeles_du_moteur(slug: str) -> list[str]:
    """Modèles proposés par le moteur pour un fournisseur (liste choisie, comme le sélecteur de modèle)."""
    from mbiling_cli.inventory import build_model_options_payload, load_picker_context
    try:
        charge = build_model_options_payload(load_picker_context(), include_unconfigured=True, refresh=True)
    except Exception:  # noqa: BLE001
        _log.exception("modèles du fournisseur %s illisibles", slug)
        return []
    for p in charge.get("providers") or []:
        if p.get("slug") == slug:
            return [str(m) for m in (p.get("models") or [])][:12]
    return []


async def _appliquer(provider: str, modele: str, base_url: str = "") -> None:
    from mbiling_cli.web_models import ModelAssignment
    from mbiling_cli.web_routers.models import set_model_assignment
    rep = await set_model_assignment(ModelAssignment(scope="main", task="", provider=provider, model=modele,
                                                     base_url=base_url, confirm_expensive_model=True))
    if isinstance(rep, dict) and rep.get("ok") is False:
        raise HTTPException(status_code=400, detail=rep.get("error") or rep.get("confirm_message")
                            or "Ce modèle n'a pas pu être choisi.")


def _ia_mbiling() -> Optional[dict[str, str]]:
    """Adresse de l'IA Mbiling, telle que l'orchestrateur l'impose en secours à la cellule."""
    try:
        from mbiling_cli.managed_scope import load_managed_config
        for entree in load_managed_config().get("fallback_providers") or []:
            if isinstance(entree, dict) and entree.get("base_url") and entree.get("key_env") == CLE_IA_MBILING:
                return {"base_url": str(entree["base_url"]), "model": str(entree.get("model") or "")}
    except Exception:  # noqa: BLE001
        pass
    return None


def _choisir_ia_mbiling(modele: str) -> None:
    from mbiling_cli.config import load_config, save_config
    from mbiling_cli.web_routers._common import _CONFIG_MUTATION_LOCK
    ia = _ia_mbiling()
    with _CONFIG_MUTATION_LOCK:
        cfg = load_config()
        actuel = cfg.get("model") if isinstance(cfg.get("model"), dict) else {}
        base_url = (ia or {}).get("base_url") or str(actuel.get("base_url") or "")
        if not base_url:
            raise HTTPException(status_code=409, detail="L'IA Mbiling n'est pas disponible dans cet espace.")
        cfg["model"] = {"provider": "custom", "base_url": base_url,
                        "default": modele or str(actuel.get("default") or (ia or {}).get("model") or "")}
        if ia:
            cfg["model"]["key_env"] = CLE_IA_MBILING
        save_config(cfg)


@router.post("/api/accueil/cerveau")
async def brancher_cerveau(body: CerveauAccueil) -> dict[str, Any]:
    reponse = await _brancher_cerveau(body)
    if reponse.get("applique"):
        await run_in_threadpool(avancer, 4)
    return reponse


async def _brancher_cerveau(body: CerveauAccueil) -> dict[str, Any]:
    r = _exiger_actif()
    mode, fournisseur = body.mode, body.fournisseur
    proposes = {f.get("id"): set(f.get("modes") or []) for f in r.get("fournisseurs") or []}

    if mode == "mbiling":
        ids = [m.get("id") for m in r.get("modeles_mbiling") or []]
        if ids and body.modele not in ids:
            raise HTTPException(status_code=400, detail="Modèle inconnu.")
        await run_in_threadpool(_choisir_ia_mbiling, body.modele if ids else "")
        return {"ok": True, "applique": True}

    if mode in ("cle", "abonnement"):
        genre = "api" if mode == "cle" else "abonnement"
        if fournisseur not in FOURNISSEURS or genre not in proposes.get(fournisseur, set()):
            raise HTTPException(status_code=400, detail="Ce fournisseur n'est pas proposé ici.")
        f = FOURNISSEURS[fournisseur]
        slug = f["moteur"] if mode == "cle" else f.get("abonnement", "")
        if not slug:
            raise HTTPException(status_code=400, detail="Pas d'abonnement pour ce fournisseur.")
        cle = body.cle.strip()
        if mode == "cle" and cle:
            verdict = await _sonder_cle(fournisseur, cle)
            if not verdict["ok"]:
                return {"ok": False, "message": verdict["message"]}
            from mbiling_cli.credential_lifecycle import save_provider_env_credential
            await run_in_threadpool(save_provider_env_credential, f["variable"], cle)
        if body.modele:
            await _appliquer(slug, body.modele)
            return {"ok": True, "applique": True}
        modeles = await run_in_threadpool(_modeles_du_moteur, slug)
        return {"ok": True, "applique": False, "modeles": modeles}

    if mode == "autre":
        if not r.get("autre_api"):
            raise HTTPException(status_code=400, detail="« Autre API » n'est pas proposée ici.")
        adresse = body.adresse.strip()
        if not re.fullmatch(r"https?://[^\s]{3,290}", adresse):
            raise HTTPException(status_code=400, detail="Adresse de l'API invalide (https://…).")
        if not body.modele:
            from mbiling_cli.web_routers.config_env import _parse_model_entries, _probe_openai_compatible_models
            entetes = {"Authorization": f"Bearer {body.cle.strip()}"} if body.cle.strip() else None
            resolue, rep = await _probe_openai_compatible_models(adresse, entetes)
            if rep is None:
                return {"ok": False, "message": "Impossible de joindre cette adresse."}
            if rep.status_code in (401, 403):
                return {"ok": False, "message": "La clé a été refusée par ce service."}
            modeles = [e["id"] for e in _parse_model_entries(rep)][:30]
            if not modeles:
                return {"ok": False, "message": f"Aucun modèle trouvé (HTTP {rep.status_code})."}
            return {"ok": True, "applique": False, "modeles": modeles, "adresse": resolue}
        from mbiling_cli.web_models import CustomEndpointUpdate
        from mbiling_cli.web_routers.config_env import upsert_custom_endpoint
        nom = " ".join(body.nom.split()) or "Autre API"
        await run_in_threadpool(upsert_custom_endpoint, CustomEndpointUpdate(
            name=nom, base_url=adresse, api_key=body.cle.strip() or None, model=body.modele,
            make_default=True))
        return {"ok": True, "applique": True}

    raise HTTPException(status_code=400, detail="Mode inconnu.")


@router.post("/api/accueil/terminer")
async def terminer_accueil(body: FinAccueil) -> dict[str, Any]:
    r = _exiger_actif()
    taches_creees: list[str] = []

    def _finir() -> None:
        base = racine()
        if not body.passe and body.mission.strip():
            from utils import atomic_write_text
            ame_actuelle = (base / "SOUL.md").read_text(encoding="utf-8-sig") if (base / "SOUL.md").is_file() else ""
            if "## Mission de l'organisation" not in ame_actuelle:
                atomic_write_text(base / "SOUL.md", ame_actuelle.rstrip() + "\n\n## Mission de l'organisation\n\n"
                                  + body.mission.strip() + "\n", preserve_mode=True, create_mode=0o644)
        if not body.passe and body.taches and (r.get("mise_en_place") or {}).get("creer_taches"):
            from contextlib import closing
            from mbiling_cli import kanban_db
            from mbiling_cli import kanban_db_connect as kbc
            kanban_db.init_db()
            with closing(kbc.connect()) as conn:
                for t in body.taches:
                    kanban_db.create_task(conn, title=t.titre.strip(), assignee="default", triage=True,
                                          created_by="accueil")
                    taches_creees.append(t.titre.strip())
        ecrire_etat({"fait": True, "le": time.time(), "passe": body.passe, "rappel_agent": True,
                     "mission": "" if body.passe else body.mission.strip(),
                     "agents_proposes": [] if body.passe else [a.model_dump() for a in body.agents],
                     "taches": taches_creees, "organisation": body.organisation.strip()}, base)
        from mbiling_cli import equipe
        equipe.assurer_fichiers(equipe.PRINCIPAL, r, organisation=body.organisation.strip(),
                                mission="" if body.passe else body.mission.strip())

    await run_in_threadpool(_finir)
    return {"ok": True, "taches": taches_creees}
