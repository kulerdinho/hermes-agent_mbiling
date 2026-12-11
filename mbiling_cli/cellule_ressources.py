"""Mbiling cloud: what one cell (one organisation's container) is given and uses.

The System page of a cell must show the organisation's own situation, never the server's: the
memory and CPU its container is allowed (cgroup v2 limits set by the orchestrator from Management),
what it uses of them, the disk its data takes against the space Management gives a cell
(``MBILING_CELLULE_DISQUE``), and how long the container has run. ``None`` outside a cloud cell
(``MBILING_ORGANISATION`` unset) or without cgroup v2, so a desktop install keeps the host view.
"""

from __future__ import annotations

import os
import re
import time
from pathlib import Path
from typing import Any, Optional

CGROUP = Path("/sys/fs/cgroup")
_UNITES = {"": 1, "b": 1, "k": 1024, "m": 1024 ** 2, "g": 1024 ** 3, "t": 1024 ** 4}


def taille_octets(texte: str) -> Optional[int]:
    """« 10g », « 768m », « 2048 » → octets ; None si illisible."""
    m = re.fullmatch(r"\s*(\d+(?:\.\d+)?)\s*([bkmgt]?)i?b?\s*", (texte or "").lower())
    return int(float(m.group(1)) * _UNITES[m.group(2)]) if m else None


def _lire(nom: str, racine: Path) -> Optional[str]:
    try:
        return (racine / nom).read_text(encoding="utf-8").strip()
    except OSError:
        return None


def _stat(nom: str, cle: str, racine: Path) -> Optional[int]:
    for ligne in (_lire(nom, racine) or "").splitlines():
        champs = ligne.split()
        if len(champs) == 2 and champs[0] == cle and champs[1].isdigit():
            return int(champs[1])
    return None


def taille_dossier(dossier: Path, delai: float = 2.0) -> int:
    """Octets occupés sur le disque par ``dossier`` (blocs alloués), parcours borné dans le temps."""
    fin, total, pile = time.monotonic() + delai, 0, [dossier]
    while pile and time.monotonic() < fin:
        try:
            with os.scandir(pile.pop()) as entrees:
                for e in entrees:
                    try:
                        if e.is_dir(follow_symlinks=False):
                            pile.append(Path(e.path))
                        else:
                            st = e.stat(follow_symlinks=False)
                            total += getattr(st, "st_blocks", 0) * 512 or st.st_size
                    except OSError:
                        continue
        except OSError:
            continue
    return total


def ressources_cellule(home: Path, racine: Path = CGROUP, mesure_cpu: float = 0.1) -> Optional[dict[str, Any]]:
    if not os.environ.get("MBILING_ORGANISATION") or _lire("cgroup.controllers", racine) is None:
        return None
    info: dict[str, Any] = {"cellule": True, "organisation": os.environ["MBILING_ORGANISATION"]}

    memoire_max = _lire("memory.max", racine)
    courante = _lire("memory.current", racine)
    if memoire_max and memoire_max.isdigit() and courante and courante.isdigit():
        total = int(memoire_max)
        # Comme « docker stats » : le cache de fichiers inactif est rendu dès qu'il le faut.
        utilisee = max(0, int(courante) - (_stat("memory.stat", "inactive_file", racine) or 0))
        info["memory"] = {"total": total, "used": utilisee, "available": max(0, total - utilisee),
                          "percent": round(100 * utilisee / total, 1) if total else 0}

    cpu_max = (_lire("cpu.max", racine) or "").split()
    if len(cpu_max) == 2 and cpu_max[0].isdigit() and cpu_max[1].isdigit() and int(cpu_max[1]):
        coeurs = int(cpu_max[0]) / int(cpu_max[1])
        info["cpu_count"] = round(coeurs, 2)
        avant = _stat("cpu.stat", "usage_usec", racine)
        if avant is not None and mesure_cpu > 0:
            time.sleep(mesure_cpu)
            apres = _stat("cpu.stat", "usage_usec", racine) or avant
            info["cpu_percent"] = round(min(100.0, 100 * (apres - avant) / (mesure_cpu * 1e6 * coeurs)), 1)

    occupe = taille_dossier(home)
    disque = taille_octets(os.environ.get("MBILING_CELLULE_DISQUE", ""))
    if disque:
        info["disk"] = {"total": disque, "used": occupe, "free": max(0, disque - occupe),
                        "percent": round(100 * occupe / disque, 1)}
    else:
        info["disk"] = {"total": None, "used": occupe, "free": None, "percent": None}

    try:  # le conteneur, pas la machine : son processus 1
        import psutil  # type: ignore

        info["uptime_seconds"] = int(time.time() - psutil.Process(1).create_time())
    except Exception:  # noqa: BLE001 — facultatif
        pass
    return info
