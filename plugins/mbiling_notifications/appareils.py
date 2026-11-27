"""Les téléphones inscrits aux notifications, pour toute la cellule.

Un seul fichier pour la cellule (et non un par agent) : chaque agent doit pouvoir prévenir tous
les téléphones de l'organisation. Il vit à la racine du dossier Mbiling, dans
``plugin-data/mbiling-notifications/appareils.json``, et il est partagé par les processus de la
cellule (interface web et passerelle des messageries) : écriture atomique sous verrou.

Le fichier ne contient aucun secret : un jeton Expo ne permet que d'envoyer une notification
à ce téléphone, par le compte Expo du projet Mbiling.
"""

from __future__ import annotations

import json
import os
import re
import tempfile
import threading
import time
from dataclasses import asdict, dataclass, field
from pathlib import Path
from typing import Iterable

JETON_EXPO = re.compile(r"^Expo(nent)?PushToken\[[A-Za-z0-9_\-]{10,200}\]$")
HEURE = re.compile(r"^([01]\d|2[0-3]):[0-5]\d$")
TYPES = ("approbations", "fin", "echec")

_verrou = threading.Lock()


@dataclass
class HeuresCalmes:
    actif: bool = False
    debut: str = "22:00"
    fin: str = "07:00"


@dataclass
class Appareil:
    jeton: str
    utilisateur: str
    nom: str = ""
    plateforme: str = ""
    fuseau: str = "UTC"
    types: dict[str, bool] = field(default_factory=lambda: {t: True for t in TYPES})
    calme: HeuresCalmes = field(default_factory=HeuresCalmes)
    maj: float = 0.0

    @staticmethod
    def depuis(d: dict) -> Appareil:
        calme = d.get("calme") or {}
        types = d.get("types") or {}
        return Appareil(
            jeton=str(d.get("jeton", "")),
            utilisateur=str(d.get("utilisateur", "")),
            nom=str(d.get("nom", ""))[:120],
            plateforme=str(d.get("plateforme", ""))[:20],
            fuseau=str(d.get("fuseau") or "UTC")[:64],
            types={t: bool(types.get(t, True)) for t in TYPES},
            calme=HeuresCalmes(
                actif=bool(calme.get("actif", False)),
                debut=str(calme.get("debut") or "22:00"),
                fin=str(calme.get("fin") or "07:00"),
            ),
            maj=float(d.get("maj") or 0.0),
        )


def jeton_valide(jeton: str) -> bool:
    return bool(JETON_EXPO.fullmatch(jeton or ""))


def heure_valide(h: str) -> bool:
    return bool(HEURE.fullmatch(h or ""))


class Registre:
    """Lecture et écriture du fichier des téléphones (un fichier par cellule)."""

    def __init__(self, chemin: Path):
        self.chemin = chemin

    @staticmethod
    def de_la_cellule() -> Registre:
        from mbiling_constants import get_default_mbiling_root

        dossier = get_default_mbiling_root() / "plugin-data" / "mbiling-notifications"
        return Registre(dossier / "appareils.json")

    def _lire(self) -> dict[str, Appareil]:
        try:
            brut = json.loads(self.chemin.read_text(encoding="utf-8"))
        except (FileNotFoundError, ValueError):
            return {}
        appareils = (Appareil.depuis(d) for d in (brut.get("appareils") or []) if isinstance(d, dict))
        return {a.jeton: a for a in appareils if jeton_valide(a.jeton)}

    def _ecrire(self, appareils: Iterable[Appareil]) -> None:
        self.chemin.parent.mkdir(parents=True, exist_ok=True)
        contenu = json.dumps({"appareils": [asdict(a) for a in appareils]}, ensure_ascii=False, indent=1)
        fd, temporaire = tempfile.mkstemp(dir=self.chemin.parent, prefix=".appareils-", suffix=".json")
        try:
            with os.fdopen(fd, "w", encoding="utf-8") as f:
                f.write(contenu)
            os.chmod(temporaire, 0o600)
            os.replace(temporaire, self.chemin)
        except BaseException:
            Path(temporaire).unlink(missing_ok=True)
            raise

    def tous(self) -> list[Appareil]:
        with _verrou:
            return list(self._lire().values())

    def un(self, jeton: str) -> Appareil | None:
        with _verrou:
            return self._lire().get(jeton)

    def inscrire(self, jeton: str, utilisateur: str, *, nom: str = "", plateforme: str = "", fuseau: str = "UTC") -> Appareil:
        """Ajoute le téléphone, ou met à jour son nom, garde ses préférences. Un jeton passé à un
        autre utilisateur (téléphone prêté puis reconnecté) repart des préférences par défaut."""
        with _verrou:
            appareils = self._lire()
            ancien = appareils.get(jeton)
            appareil = ancien if ancien and ancien.utilisateur == utilisateur else Appareil(jeton=jeton, utilisateur=utilisateur)
            appareil.nom, appareil.plateforme, appareil.fuseau = nom[:120], plateforme[:20], (fuseau or "UTC")[:64]
            appareil.maj = time.time()
            appareils[jeton] = appareil
            self._ecrire(appareils.values())
            return appareil

    def retirer(self, jetons: Iterable[str], utilisateur: str | None = None) -> int:
        """Retire des jetons ; avec ``utilisateur``, seulement les siens."""
        cibles = set(jetons)
        with _verrou:
            appareils = self._lire()
            partants = [j for j, a in appareils.items() if j in cibles and (utilisateur is None or a.utilisateur == utilisateur)]
            for j in partants:
                del appareils[j]
            if partants:
                self._ecrire(appareils.values())
            return len(partants)

    def regler(self, jeton: str, utilisateur: str, *, types: dict | None = None, calme: dict | None = None) -> Appareil | None:
        with _verrou:
            appareils = self._lire()
            appareil = appareils.get(jeton)
            if appareil is None or appareil.utilisateur != utilisateur:
                return None
            if types is not None:
                appareil.types = {t: bool(types.get(t, appareil.types.get(t, True))) for t in TYPES}
            if calme is not None:
                debut, fin = str(calme.get("debut", appareil.calme.debut)), str(calme.get("fin", appareil.calme.fin))
                if not (heure_valide(debut) and heure_valide(fin)):
                    raise ValueError("heure invalide (attendu HH:MM)")
                appareil.calme = HeuresCalmes(actif=bool(calme.get("actif", appareil.calme.actif)), debut=debut, fin=fin)
            appareil.maj = time.time()
            self._ecrire(appareils.values())
            return appareil
