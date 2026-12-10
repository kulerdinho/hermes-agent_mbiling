"""Registre comptable inaltérable (1b.4) : chaque paiement, remboursement, recharge et débit de crédits.

Base SQLite à part (``registre.db``, à côté de la base de Management, sauvegardée avec elle). Le
registre ne peut qu'être complété : des déclencheurs refusent toute modification ou suppression, et
chaque écriture porte l'empreinte de la précédente (une ligne retouchée hors de l'application casse
la chaîne, ce que ``intact()`` détecte). Une erreur se corrige par une écriture de correction, jamais
en effaçant.

Les montants sont des entiers en unités mineures de la devise (centimes ; le franc CFA n'en a pas :
1 = 1 XOF). Une même référence d'une même source n'est inscrite qu'une fois : une notification de
paiement reçue deux fois ne compte pas double (``inscrire`` rend alors l'écriture déjà inscrite).
"""
from __future__ import annotations

import hashlib
import json
import re
import sqlite3
import threading
import time
from pathlib import Path
from typing import Any

NATURES = {
    "paiement": "Paiement reçu",
    "remboursement": "Remboursement",
    "recharge_credits": "Recharge de crédits",
    "debit_credits": "Débit de crédits",
    "correction": "Correction",
}
# Sens de chaque nature : +1 ajoute au solde de l'organisation, -1 en retire, 0 : signe libre.
SENS_MONTANT = {"paiement": 1, "remboursement": -1, "recharge_credits": 0, "debit_credits": 0, "correction": 0}
SENS_CREDITS = {"paiement": 0, "remboursement": 0, "recharge_credits": 1, "debit_credits": -1, "correction": 0}
_DEVISE = re.compile(r"^[A-Z]{3}$")

_SCHEMA = """
CREATE TABLE IF NOT EXISTS ecritures (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    quand REAL NOT NULL,
    organisation TEXT NOT NULL,
    nature TEXT NOT NULL,
    montant INTEGER NOT NULL DEFAULT 0,   -- unités mineures, signé
    devise TEXT NOT NULL DEFAULT '',
    credits INTEGER NOT NULL DEFAULT 0,   -- crédits d'IA, signé
    source TEXT NOT NULL,                 -- « management », « pawapay », « proxy-ia »…
    reference TEXT,                       -- identifiant chez la source (unique par source)
    qui TEXT NOT NULL,
    libelle TEXT NOT NULL DEFAULT '',
    detail TEXT NOT NULL DEFAULT '{}',
    precedent TEXT NOT NULL,
    empreinte TEXT NOT NULL
);
CREATE UNIQUE INDEX IF NOT EXISTS ecritures_reference ON ecritures (source, reference) WHERE reference IS NOT NULL;
CREATE INDEX IF NOT EXISTS ecritures_organisation ON ecritures (organisation, id);
CREATE TRIGGER IF NOT EXISTS ecritures_sans_modification BEFORE UPDATE ON ecritures
BEGIN SELECT RAISE(ABORT, 'registre inaltérable'); END;
CREATE TRIGGER IF NOT EXISTS ecritures_sans_suppression BEFORE DELETE ON ecritures
BEGIN SELECT RAISE(ABORT, 'registre inaltérable'); END;
"""
_CHAMPS = ("quand", "organisation", "nature", "montant", "devise", "credits", "source", "reference", "qui", "libelle",
           "detail")


class ErreurRegistre(ValueError):
    pass


def _empreinte(precedent: str, ligne: dict[str, Any]) -> str:
    contenu = json.dumps([precedent, *(ligne[c] for c in _CHAMPS)], ensure_ascii=False, separators=(",", ":"))
    return hashlib.sha256(contenu.encode("utf-8")).hexdigest()


class Registre:
    def __init__(self, chemin: Path) -> None:
        chemin.parent.mkdir(parents=True, exist_ok=True)
        self._db = sqlite3.connect(chemin, check_same_thread=False, isolation_level=None)
        self._db.execute("PRAGMA journal_mode=WAL")
        self._db.executescript(_SCHEMA)
        self._verrou = threading.Lock()

    def inscrire(self, *, organisation: str, nature: str, qui: str, source: str, montant: int = 0, devise: str = "",
                 credits: int = 0, reference: str | None = None, libelle: str = "", detail: dict[str, Any] | None = None,
                 quand: float | None = None) -> dict[str, Any]:
        """Ajoute une écriture et la rend. Une référence déjà inscrite pour cette source rend l'écriture existante."""
        if nature not in NATURES:
            raise ErreurRegistre(f"nature inconnue : {nature}")
        if not organisation or not source or not qui:
            raise ErreurRegistre("organisation, source et auteur obligatoires")
        montant, credits = int(montant), int(credits)
        if montant and not _DEVISE.fullmatch(devise):
            raise ErreurRegistre("devise : code ISO de 3 lettres (ex. XOF)")
        if not montant:
            devise = ""
        if not montant and not credits:
            raise ErreurRegistre("une écriture porte un montant ou des crédits")
        for valeur, sens, quoi in ((montant, SENS_MONTANT[nature], "montant"), (credits, SENS_CREDITS[nature], "crédits")):
            if (sens == 1 and valeur < 0) or (sens == -1 and valeur > 0):
                raise ErreurRegistre(f"{NATURES[nature]} : {quoi} de mauvais signe")
        if nature in ("paiement", "remboursement") and credits:
            raise ErreurRegistre(f"{NATURES[nature]} : pas de crédits")
        if nature in ("recharge_credits", "debit_credits") and not credits:
            raise ErreurRegistre(f"{NATURES[nature]} : nombre de crédits obligatoire")
        if nature in ("paiement", "remboursement") and not montant:
            raise ErreurRegistre(f"{NATURES[nature]} : montant obligatoire")
        reference = (reference or "").strip() or None
        ligne = {"quand": time.time() if quand is None else float(quand), "organisation": organisation, "nature": nature,
                 "montant": montant, "devise": devise, "credits": credits, "source": source, "reference": reference,
                 "qui": qui, "libelle": libelle[:300], "detail": json.dumps(detail or {}, ensure_ascii=False,
                                                                            sort_keys=True)}
        with self._verrou:
            if reference is not None:
                deja = self._lignes("WHERE source = ? AND reference = ?", source, reference)
                if deja:
                    return deja[0]
            dernier = self._db.execute("SELECT empreinte FROM ecritures ORDER BY id DESC LIMIT 1").fetchone()
            precedent = dernier[0] if dernier else "0" * 64
            curseur = self._db.execute(
                f"INSERT INTO ecritures ({', '.join(_CHAMPS)}, precedent, empreinte) VALUES ({', '.join('?' * (len(_CHAMPS) + 2))})",
                (*(ligne[c] for c in _CHAMPS), precedent, _empreinte(precedent, ligne)))
            return self._lignes("WHERE id = ?", curseur.lastrowid)[0]

    def _lignes(self, clause: str, *args: Any) -> list[dict[str, Any]]:
        noms = ("id", *_CHAMPS)
        lignes = self._db.execute(f"SELECT {', '.join(noms)} FROM ecritures {clause}", args).fetchall()
        return [{**dict(zip(noms, l)), "detail": json.loads(l[-1])} for l in lignes]

    def ecritures(self, organisation: str | None = None, limite: int = 200) -> list[dict[str, Any]]:
        with self._verrou:
            if organisation:
                return self._lignes("WHERE organisation = ? ORDER BY id DESC LIMIT ?", organisation, limite)
            return self._lignes("ORDER BY id DESC LIMIT ?", limite)

    def toutes(self) -> list[dict[str, Any]]:
        with self._verrou:
            return self._lignes("ORDER BY id")

    def soldes(self) -> dict[str, dict[str, Any]]:
        """Par organisation : total encaissé par devise et crédits restants."""
        with self._verrou:
            resultat: dict[str, dict[str, Any]] = {}
            for org, devise, montant, credits in self._db.execute(
                    "SELECT organisation, devise, SUM(montant), SUM(credits) FROM ecritures GROUP BY organisation, devise"):
                s = resultat.setdefault(org, {"montants": {}, "credits": 0})
                if devise:
                    s["montants"][devise] = montant
                s["credits"] += credits
            return resultat

    def intact(self) -> bool:
        precedent = "0" * 64
        with self._verrou:
            for l in self._db.execute(f"SELECT {', '.join(_CHAMPS)}, precedent, empreinte FROM ecritures ORDER BY id"):
                ligne = dict(zip(_CHAMPS, l))
                if l[-2] != precedent or l[-1] != _empreinte(precedent, ligne):
                    return False
                precedent = l[-1]
        return True
