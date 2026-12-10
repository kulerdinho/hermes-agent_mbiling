#!/usr/bin/env python3
"""Outil des scripts de sauvegarde (bibliothèque standard seulement : il tourne sur l'hôte).

  outil.py instantanes SOURCE DESTINATION   copie cohérente de chaque base SQLite de SOURCE (API de
                                            sauvegarde de SQLite, sûre en pleine écriture) sous DESTINATION
  outil.py verifier DOSSIER                 « PRAGMA integrity_check » de chaque base ; code 1 si l'une échoue
  outil.py reglage FICHIER CLE DEFAUT       une valeur des réglages écrits par Management (ou DEFAUT)
  outil.py noter FICHIER CLE JSON           enregistre CLE = JSON dans l'état lu par Management
"""
from __future__ import annotations

import json
import os
import sqlite3
import sys
import tempfile
import time
from pathlib import Path

SUFFIXES = (".db", ".sqlite", ".sqlite3")


def bases(racine: Path) -> list[Path]:
    trouvees = []
    for dossier, sous, fichiers in os.walk(racine):
        sous[:] = [s for s in sous if s != "postgres"]  # le serveur de comptes : exporté par pg_dump
        trouvees += [Path(dossier) / f for f in fichiers if f.endswith(SUFFIXES)]
    return sorted(trouvees)


def instantanes(source: Path, destination: Path) -> int:
    total = 0
    for base in bases(source):
        cible = destination / base.relative_to(source)
        cible.parent.mkdir(parents=True, exist_ok=True)
        try:
            with sqlite3.connect(f"file:{base}?mode=ro", uri=True, timeout=30) as lecture, sqlite3.connect(cible) as copie:
                lecture.backup(copie)
        except sqlite3.DatabaseError as erreur:  # fichier qui n'est pas une base : on le signale, on continue
            print(f"base ignorée : {base} ({erreur})", file=sys.stderr)
            cible.unlink(missing_ok=True)
            continue
        total += 1
    print(f"{total} base(s) copiée(s)")
    return 0


def verifier(dossier: Path) -> int:
    echecs = 0
    for base in bases(dossier):
        with sqlite3.connect(base) as c:
            resultat = c.execute("PRAGMA integrity_check").fetchone()[0]
        if resultat != "ok":
            echecs += 1
            print(f"base abîmée : {base.relative_to(dossier)} : {resultat}", file=sys.stderr)
    print(f"{len(bases(dossier))} base(s) vérifiée(s), {echecs} en échec")
    return 1 if echecs else 0


def reglage(fichier: Path, cle: str, defaut: str) -> int:
    try:
        valeur = json.loads(fichier.read_text(encoding="utf-8")).get(cle)
    except (OSError, ValueError):
        valeur = None
    print(defaut if valeur in (None, "") else valeur)
    return 0


def noter(fichier: Path, cle: str, valeur: str) -> int:
    try:
        etat = json.loads(fichier.read_text(encoding="utf-8"))
    except (OSError, ValueError):
        etat = {}
    etat[cle] = {**json.loads(valeur), "le": time.time()}
    fichier.parent.mkdir(parents=True, exist_ok=True)
    with tempfile.NamedTemporaryFile("w", encoding="utf-8", dir=fichier.parent, delete=False) as t:
        json.dump(etat, t, ensure_ascii=False, indent=2)
    os.chmod(t.name, 0o640)
    if getattr(os, "geteuid", lambda: -1)() == 0:
        os.chown(t.name, 10000, 10000)  # lu par Management (utilisateur 10000)
    os.replace(t.name, fichier)
    return 0


if __name__ == "__main__":
    commande, *args = sys.argv[1:]
    fonctions = {"instantanes": lambda s, d: instantanes(Path(s), Path(d)), "verifier": lambda d: verifier(Path(d)),
                 "reglage": lambda f, c, d: reglage(Path(f), c, d), "noter": lambda f, c, v: noter(Path(f), c, v)}
    sys.exit(fonctions[commande](*args))
