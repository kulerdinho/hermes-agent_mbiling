"""Cœur de paiement (1b.3) : une seule interface pour payer, s'abonner, annuler, rembourser, recevoir
les notifications des fournisseurs et rapprocher les paiements restés en attente.

Un paiement est d'abord une **intention** (base ``paiements.db``, à côté du registre) : organisation,
plan, montant, devise, durée payée, fournisseur. Le fournisseur (pawaPay, ou « essai » pour tester
sans argent réel) la fait passer à « réussi » ou « échoué » par une notification, ou par le
rapprochement qui l'interroge. Une intention réussie est inscrite **une seule fois** au registre
(référence = identifiant de l'intention), puis prolonge l'abonnement de l'organisation.

Le cœur ne connaît aucun fournisseur en particulier : chacun est un adaptateur (classe ``Fournisseur``)
déclaré dans ``FOURNISSEURS``. Le fournisseur actif et les durées se règlent dans Management → Paiements.
"""
from __future__ import annotations

import json
import sqlite3
import threading
import time
import uuid
from pathlib import Path
from typing import Any, Callable, Protocol

from .registre import Registre

STATUTS = {"en_attente": "En attente", "reussi": "Réussi", "echoue": "Échoué", "rembourse": "Remboursé"}
FINIS = ("reussi", "echoue", "rembourse")
# Devises sans unité mineure (ISO 4217) : le prix affiché est déjà le montant du registre.
SANS_DECIMALES = {"XOF", "XAF", "GNF", "RWF", "UGX", "BIF", "DJF", "KMF", "MGA", "JPY", "KRW", "CLP", "VND", "PYG", "VUV",
                  "XPF", "ISK"}

_SCHEMA = """
CREATE TABLE IF NOT EXISTS intentions (
    id TEXT PRIMARY KEY,
    creee REAL NOT NULL,
    maj REAL NOT NULL,
    organisation TEXT NOT NULL,
    qui TEXT NOT NULL,
    plan TEXT NOT NULL,
    montant INTEGER NOT NULL,      -- unités mineures
    devise TEXT NOT NULL,
    jours INTEGER NOT NULL,        -- durée d'abonnement payée
    fournisseur TEXT NOT NULL,
    statut TEXT NOT NULL,
    reference_fournisseur TEXT,
    detail TEXT NOT NULL DEFAULT '{}'
);
CREATE INDEX IF NOT EXISTS intentions_organisation ON intentions (organisation, creee);
CREATE INDEX IF NOT EXISTS intentions_statut ON intentions (statut, creee);
"""


def montant_mineur(prix: float, devise: str) -> int:
    """Prix affiché (ex. 5000 XOF, 9.99 EUR) → unités mineures du registre."""
    return int(round(float(prix) * (1 if devise.upper() in SANS_DECIMALES else 100)))


def montant_lisible(montant: int, devise: str) -> str:
    if devise.upper() in SANS_DECIMALES:
        return f"{montant:,}".replace(",", " ") + f" {devise}"
    return f"{montant / 100:,.2f}".replace(",", " ").replace(".", ",") + f" {devise}"


class ErreurPaiement(ValueError):
    pass


class Fournisseur(Protocol):
    """Adaptateur d'un fournisseur de paiement."""
    nom: str
    libelle: str

    def demander(self, intention: dict[str, Any], retour: str) -> dict[str, Any]:
        """Lance le paiement. Rend ``{"statut", "reference_fournisseur", "redirection"}`` ; ``redirection``
        est la page du fournisseur où le client paie (ou None si le paiement est déjà conclu)."""

    def lire_notification(self, corps: bytes, entetes: dict[str, str]) -> dict[str, Any] | None:
        """Notification reçue du fournisseur, vérifiée (signature). Rend ``{"intention", "statut",
        "reference_fournisseur"}`` ou None si elle est refusée."""

    def etat(self, intention: dict[str, Any]) -> str:
        """Statut actuel chez le fournisseur (« en_attente », « reussi », « echoue »), pour le rapprochement."""

    def rembourser(self, intention: dict[str, Any], montant: int) -> dict[str, Any]:
        """Rend ``{"statut": "reussi" | "en_attente" | "echoue", "reference": …}``."""


class FournisseurEssai:
    """Fournisseur d'essai : tout paiement réussit aussitôt, sans argent réel. Pour essayer le parcours
    complet (payer → reçu → abonnement actif) avant d'avoir un compte pawaPay. À couper en production."""
    nom = "essai"
    libelle = "Essai (sans argent réel)"

    def demander(self, intention: dict[str, Any], retour: str) -> dict[str, Any]:
        return {"statut": "reussi", "reference_fournisseur": f"essai-{intention['id']}", "redirection": None}

    def lire_notification(self, corps: bytes, entetes: dict[str, str]) -> dict[str, Any] | None:
        return None  # l'essai ne notifie pas : il conclut tout de suite.

    def etat(self, intention: dict[str, Any]) -> str:
        return "reussi"

    def rembourser(self, intention: dict[str, Any], montant: int) -> dict[str, Any]:
        return {"statut": "reussi", "reference": f"essai-remb-{intention['id']}"}


class Paiements:
    def __init__(self, chemin: Path, registre: Registre, fournisseurs: dict[str, Fournisseur],
                 prolonger: Callable[[str, int, str], None]) -> None:
        """*prolonger(organisation, jours, qui)* : remet l'abonnement en « actif » pour *jours* de plus."""
        chemin.parent.mkdir(parents=True, exist_ok=True)
        self._db = sqlite3.connect(chemin, check_same_thread=False, isolation_level=None)
        self._db.execute("PRAGMA journal_mode=WAL")
        self._db.executescript(_SCHEMA)
        self._verrou = threading.Lock()
        self.registre = registre
        self.fournisseurs = fournisseurs
        self.prolonger = prolonger

    # --- Lecture ----------------------------------------------------------------------------------

    def _lignes(self, clause: str, *args: Any) -> list[dict[str, Any]]:
        curseur = self._db.execute(f"SELECT * FROM intentions {clause}", args)
        noms = [d[0] for d in curseur.description]
        return [{**dict(zip(noms, r)), "detail": json.loads(r[noms.index("detail")])} for r in curseur.fetchall()]

    def intention(self, ident: str) -> dict[str, Any] | None:
        lignes = self._lignes("WHERE id = ?", ident)
        return lignes[0] if lignes else None

    def intentions(self, organisation: str | None = None, limite: int = 200) -> list[dict[str, Any]]:
        if organisation:
            return self._lignes("WHERE organisation = ? ORDER BY creee DESC LIMIT ?", organisation, limite)
        return self._lignes("ORDER BY creee DESC LIMIT ?", limite)

    # --- Payer -----------------------------------------------------------------------------------

    def payer(self, *, organisation: str, qui: str, plan: str, montant: int, devise: str, jours: int,
              fournisseur: str, retour: str) -> dict[str, Any]:
        """Ouvre une intention et la confie au fournisseur. Rend l'intention (avec ``redirection``)."""
        f = self.fournisseurs.get(fournisseur)
        if f is None:
            raise ErreurPaiement("Le paiement en ligne n'est pas ouvert pour l'instant.")
        if montant <= 0 or jours <= 0:
            raise ErreurPaiement("Ce plan n'a pas de prix payable en ligne.")
        maintenant = time.time()
        intention = {"id": str(uuid.uuid4()),  # UUID v4 de 36 caractères, comme pawaPay l'exige
                      "creee": maintenant, "maj": maintenant, "organisation": organisation,
                     "qui": qui, "plan": plan, "montant": int(montant), "devise": devise.upper(), "jours": int(jours),
                     "fournisseur": fournisseur, "statut": "en_attente", "reference_fournisseur": None, "detail": {}}
        with self._verrou:
            self._db.execute(
                "INSERT INTO intentions VALUES (:id, :creee, :maj, :organisation, :qui, :plan, :montant, :devise, :jours,"
                " :fournisseur, :statut, :reference_fournisseur, '{}')", intention)
        try:
            reponse = f.demander(intention, retour)
        except Exception as erreur:  # le fournisseur est injoignable ou refuse : l'intention échoue proprement
            self._maj(intention["id"], "echoue", detail={"erreur": str(erreur)[:300]})
            raise ErreurPaiement("Le paiement n'a pas pu être lancé. Réessayez dans un instant.") from erreur
        self._maj(intention["id"], "en_attente", reference=reponse.get("reference_fournisseur"))
        if reponse.get("statut") in ("reussi", "echoue"):
            self.conclure(intention["id"], reponse["statut"], qui=f"fournisseur:{fournisseur}")
        return {**self.intention(intention["id"]), "redirection": reponse.get("redirection")}

    def _maj(self, ident: str, statut: str, *, reference: str | None = None, detail: dict[str, Any] | None = None) -> None:
        with self._verrou:
            ancien = self.intention(ident) or {"detail": {}}
            self._db.execute(
                "UPDATE intentions SET statut = ?, maj = ?, reference_fournisseur = COALESCE(?, reference_fournisseur),"
                " detail = ? WHERE id = ?",
                (statut, time.time(), reference, json.dumps({**ancien["detail"], **(detail or {})}, ensure_ascii=False), ident))

    def conclure(self, ident: str, statut: str, *, qui: str) -> dict[str, Any] | None:
        """Applique le résultat d'un paiement. Idempotent : une notification reçue deux fois ne compte
        qu'une fois (l'intention déjà conclue reste telle quelle, le registre refuse le doublon)."""
        intention = self.intention(ident)
        if intention is None:
            return None
        if intention["statut"] in FINIS or statut not in ("reussi", "echoue"):  # déjà conclue, ou encore en cours
            return intention
        if statut == "echoue":
            self._maj(ident, "echoue")
            return self.intention(ident)
        self.registre.inscrire(organisation=intention["organisation"], nature="paiement", qui=qui,
                               source=intention["fournisseur"], reference=intention["id"], montant=intention["montant"],
                               devise=intention["devise"], libelle=f"Abonnement {intention['plan']} ({intention['jours']} jours)",
                               detail={"plan": intention["plan"], "jours": intention["jours"],
                                       "reference_fournisseur": intention["reference_fournisseur"]})
        self._maj(ident, "reussi")
        self.prolonger(intention["organisation"], intention["jours"], qui)
        return self.intention(ident)

    # --- Notifications et rapprochement -------------------------------------------------------

    def notification(self, fournisseur: str, corps: bytes, entetes: dict[str, str]) -> dict[str, Any] | None:
        f = self.fournisseurs.get(fournisseur)
        if f is None:
            return None
        lu = f.lire_notification(corps, entetes)
        if not lu or not lu.get("intention"):
            return None
        intention = self.intention(str(lu["intention"]))
        if intention is None or intention["fournisseur"] != fournisseur:
            return None
        return self.conclure(intention["id"], str(lu.get("statut")), qui=f"fournisseur:{fournisseur}")

    def rapprocher(self, attente_minutes: float, maintenant: float | None = None) -> int:
        """Interroge le fournisseur pour chaque intention restée en attente plus de *attente_minutes*
        (notification perdue). Rend le nombre d'intentions conclues."""
        maintenant = time.time() if maintenant is None else maintenant
        conclues = 0
        for intention in self._lignes("WHERE statut = 'en_attente' AND creee <= ?", maintenant - attente_minutes * 60):
            f = self.fournisseurs.get(intention["fournisseur"])
            if f is None:
                continue
            try:
                statut = f.etat(intention)
            except Exception:  # fournisseur injoignable : on réessaiera au prochain tour
                continue
            if statut in ("reussi", "echoue"):
                self.conclure(intention["id"], statut, qui="rapprochement")
                conclues += 1
        return conclues

    # --- Rembourser ------------------------------------------------------------------------------

    def rembourser(self, ident: str, montant: int | None, qui: str) -> dict[str, Any]:
        intention = self.intention(ident)
        if intention is None or intention["statut"] != "reussi":
            raise ErreurPaiement("Seul un paiement réussi se rembourse.")
        montant = intention["montant"] if montant is None else int(montant)
        if not 0 < montant <= intention["montant"]:
            raise ErreurPaiement("Le remboursement est compris entre 1 et le montant payé.")
        f = self.fournisseurs.get(intention["fournisseur"])
        if f is None:
            raise ErreurPaiement("Le fournisseur de ce paiement n'est plus disponible.")
        reponse = f.rembourser(intention, montant)
        if reponse.get("statut") == "echoue":
            raise ErreurPaiement("Le fournisseur a refusé le remboursement.")
        self.registre.inscrire(organisation=intention["organisation"], nature="remboursement", qui=qui,
                               source=intention["fournisseur"], reference=f"remb-{intention['id']}", montant=-montant,
                               devise=intention["devise"], libelle=f"Remboursement de l'abonnement {intention['plan']}",
                               detail={"intention": intention["id"], "reference_fournisseur": reponse.get("reference"),
                                       "statut_fournisseur": reponse.get("statut")})
        self._maj(ident, "rembourse", detail={"rembourse": montant, "par": qui})
        return self.intention(ident)
