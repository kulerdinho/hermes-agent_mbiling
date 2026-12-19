"""Base de l'orchestrateur (SQLite) : organisations, membres, cellules, réglages."""
from __future__ import annotations

import json
import sqlite3
import threading
import time
from pathlib import Path
from typing import Any

from cryptography.fernet import Fernet

_SCHEMA = """
CREATE TABLE IF NOT EXISTS organisations (
    alias TEXT PRIMARY KEY,
    nom TEXT NOT NULL,
    conteneur TEXT NOT NULL,
    geree INTEGER NOT NULL,          -- 1 : créée et pilotée par l'orchestrateur ; 0 : cellule d'accueil (compose)
    jeton BLOB,                      -- jeton de session de la cellule, chiffré
    prete INTEGER NOT NULL DEFAULT 0,
    toujours_active INTEGER NOT NULL DEFAULT 0,
    activite REAL NOT NULL DEFAULT 0,
    creee_le REAL NOT NULL
);
CREATE TABLE IF NOT EXISTS membres (
    sub TEXT PRIMARY KEY,
    organisation TEXT NOT NULL REFERENCES organisations(alias),
    nom TEXT NOT NULL DEFAULT '',
    depuis REAL NOT NULL
);
CREATE TABLE IF NOT EXISTS reglages (
    cle TEXT PRIMARY KEY,
    valeur TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS droits (
    portee TEXT PRIMARY KEY,         -- « * » : plan par défaut ; sinon l'alias d'une organisation
    plan TEXT NOT NULL,
    valeurs TEXT NOT NULL            -- droits du plan (JSON), poussés par Management
);
CREATE TABLE IF NOT EXISTS imposes (
    portee TEXT NOT NULL,            -- « * » : toutes les organisations ; sinon l'alias d'une organisation
    cle TEXT NOT NULL,
    valeur TEXT NOT NULL,
    PRIMARY KEY (portee, cle)
);
CREATE TABLE IF NOT EXISTS plans_infos (
    plan TEXT PRIMARY KEY,           -- présentation d'un plan pour ses clients (nom, prix), poussée par Management
    libelle TEXT NOT NULL,
    commercial TEXT NOT NULL DEFAULT '{}'
);
CREATE TABLE IF NOT EXISTS abonnements (
    alias TEXT PRIMARY KEY,          -- état poussé par Management (1b.2)
    etat TEXT NOT NULL,
    echeance REAL,
    bandeau TEXT NOT NULL DEFAULT ''
);
"""

_COLONNES = ("alias", "nom", "conteneur", "geree", "prete", "toujours_active", "activite", "creee_le")


class Stockage:
    def __init__(self, chemin: Path, fernet: Fernet) -> None:
        chemin.parent.mkdir(parents=True, exist_ok=True)
        self._db = sqlite3.connect(chemin, check_same_thread=False, isolation_level=None)
        self._db.executescript(_SCHEMA)
        self._fernet = fernet
        self._verrou = threading.Lock()

    def _lire(self, requete: str, *args: Any) -> list[tuple]:
        with self._verrou:
            return self._db.execute(requete, args).fetchall()

    def _ecrire(self, requete: str, *args: Any) -> None:
        with self._verrou:
            self._db.execute(requete, args)

    # --- Organisations ---------------------------------------------------------------------------

    def organisation(self, alias: str) -> dict[str, Any] | None:
        lignes = self._lire(f"SELECT {', '.join(_COLONNES)} FROM organisations WHERE alias = ?", alias)
        return dict(zip(_COLONNES, lignes[0])) if lignes else None

    def organisations(self) -> list[dict[str, Any]]:
        lignes = self._lire(f"SELECT {', '.join(_COLONNES)}, (SELECT COUNT(*) FROM membres m WHERE m.organisation = o.alias) "
                            f"FROM organisations o ORDER BY creee_le")
        return [{**dict(zip(_COLONNES, l[:-1])), "membres": l[-1]} for l in lignes]

    def ajouter_organisation(self, alias: str, nom: str, conteneur: str, *, geree: bool, jeton: str | None) -> None:
        chiffre = self._fernet.encrypt(jeton.encode()) if jeton else None
        self._ecrire("INSERT OR IGNORE INTO organisations (alias, nom, conteneur, geree, jeton, prete, creee_le) "
                     "VALUES (?, ?, ?, ?, ?, ?, ?)", alias, nom, conteneur, int(geree), chiffre, int(not geree), time.time())

    def jeton(self, alias: str) -> str | None:
        lignes = self._lire("SELECT jeton FROM organisations WHERE alias = ?", alias)
        return self._fernet.decrypt(lignes[0][0]).decode() if lignes and lignes[0][0] else None

    def marquer(self, alias: str, **valeurs: Any) -> None:
        for cle, valeur in valeurs.items():
            if cle not in ("prete", "toujours_active", "activite", "nom"):
                raise ValueError(cle)
            self._ecrire(f"UPDATE organisations SET {cle} = ? WHERE alias = ?", valeur, alias)

    def supprimer_organisation(self, alias: str) -> None:
        with self._verrou:
            self._db.execute("DELETE FROM membres WHERE organisation = ?", (alias,))
            self._db.execute("DELETE FROM imposes WHERE portee = ?", (alias,))
            self._db.execute("DELETE FROM droits WHERE portee = ?", (alias,))
            self._db.execute("DELETE FROM abonnements WHERE alias = ?", (alias,))
            self._db.execute("DELETE FROM organisations WHERE alias = ?", (alias,))

    # --- Membres ---------------------------------------------------------------------------------

    def organisation_de(self, sub: str) -> str | None:
        lignes = self._lire("SELECT organisation FROM membres WHERE sub = ?", sub)
        return lignes[0][0] if lignes else None

    def rattacher(self, sub: str, organisation: str, nom: str = "") -> None:
        self._ecrire("INSERT INTO membres (sub, organisation, nom, depuis) VALUES (?, ?, ?, ?) "
                     "ON CONFLICT(sub) DO UPDATE SET organisation = excluded.organisation, depuis = excluded.depuis",
                     sub, organisation, nom, time.time())

    def membres(self, organisation: str) -> list[dict[str, Any]]:
        return [{"sub": l[0], "nom": l[1], "depuis": l[2]}
                for l in self._lire("SELECT sub, nom, depuis FROM membres WHERE organisation = ? ORDER BY depuis", organisation)]

    # --- Réglages ----------------------------------------------------------------------------------

    def reglages(self) -> dict[str, Any]:
        return {l[0]: json.loads(l[1]) for l in self._lire("SELECT cle, valeur FROM reglages")}

    def poser_reglages(self, valeurs: dict[str, Any]) -> None:
        for cle, valeur in valeurs.items():
            self._ecrire("INSERT INTO reglages (cle, valeur) VALUES (?, ?) ON CONFLICT(cle) DO UPDATE SET valeur = excluded.valeur",
                         cle, json.dumps(valeur))

    # --- Réglages imposés aux cellules (1a.6) ----------------------------------------------------

    def imposes(self, portee: str) -> dict[str, Any]:
        return {l[0]: json.loads(l[1]) for l in self._lire("SELECT cle, valeur FROM imposes WHERE portee = ?", portee)}

    def poser_imposes(self, portee: str, valeurs: dict[str, Any]) -> None:
        """``None`` retire la valeur (hériter de la valeur commune, ou laisser libre)."""
        for cle, valeur in valeurs.items():
            if valeur is None:
                self._ecrire("DELETE FROM imposes WHERE portee = ? AND cle = ?", portee, cle)
            else:
                self._ecrire("INSERT INTO imposes (portee, cle, valeur) VALUES (?, ?, ?) "
                             "ON CONFLICT(portee, cle) DO UPDATE SET valeur = excluded.valeur", portee, cle, json.dumps(valeur))

    # --- Droits du plan (1b.1) -------------------------------------------------------------------

    def droits(self, portee: str) -> dict[str, Any] | None:
        lignes = self._lire("SELECT plan, valeurs FROM droits WHERE portee = ?", portee)
        return {"plan": lignes[0][0], "valeurs": json.loads(lignes[0][1])} if lignes else None

    def poser_droits(self, portee: str, plan: str, valeurs: dict[str, Any]) -> None:
        self._ecrire("INSERT INTO droits (portee, plan, valeurs) VALUES (?, ?, ?) ON CONFLICT(portee) DO UPDATE "
                     "SET plan = excluded.plan, valeurs = excluded.valeurs", portee, plan, json.dumps(valeurs))

    def presentation(self, plan: str) -> dict[str, Any] | None:
        lignes = self._lire("SELECT libelle, commercial FROM plans_infos WHERE plan = ?", plan)
        return {"libelle": lignes[0][0], "commercial": json.loads(lignes[0][1])} if lignes else None

    def poser_presentation(self, plan: str, libelle: str, commercial: dict[str, Any]) -> None:
        self._ecrire("INSERT INTO plans_infos (plan, libelle, commercial) VALUES (?, ?, ?) ON CONFLICT(plan) DO UPDATE "
                     "SET libelle = excluded.libelle, commercial = excluded.commercial", plan, libelle, json.dumps(commercial))

    def supprimer_droits(self, portee: str) -> None:
        self._ecrire("DELETE FROM droits WHERE portee = ?", portee)

    # --- État d'abonnement (1b.2) ------------------------------------------------------------------

    def abonnement(self, alias: str) -> dict[str, Any] | None:
        lignes = self._lire("SELECT etat, echeance, bandeau FROM abonnements WHERE alias = ?", alias)
        return {"etat": lignes[0][0], "echeance": lignes[0][1], "bandeau": lignes[0][2]} if lignes else None

    def poser_abonnement(self, alias: str, etat: str, echeance: float | None, bandeau: str) -> None:
        self._ecrire("INSERT INTO abonnements (alias, etat, echeance, bandeau) VALUES (?, ?, ?, ?) ON CONFLICT(alias) "
                     "DO UPDATE SET etat = excluded.etat, echeance = excluded.echeance, bandeau = excluded.bandeau",
                     alias, etat, echeance, bandeau)
