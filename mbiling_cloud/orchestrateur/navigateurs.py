"""Navigateur du nuage : un Chrome par organisation, quand aucun PC n'est relié.

Mode hybride de l'écran de l'agent. L'agent travaille dans le navigateur du PC de l'utilisateur quand
Mbiling Desktop est ouvert ; sinon, si le plan de l'organisation l'autorise (droit
``navigateur_nuage``), le Relais lui ouvre ce navigateur-ci. C'est le Relais qui choisit, à chaque
connexion : la cellule et l'agent gardent la même adresse (``BROWSER_CDP_URL``).

Le conteneur ``mbiling-navigateur-<alias>`` est créé à la première demande, sur le réseau de la cellule
(isolé des autres organisations, 1e.2), et arrêté après ``veille_minutes`` sans demande. Il ne garde
rien d'une session à l'autre : pas de volume, pas de connexion de l'utilisateur.

Réglages (Management → Cellules, clé ``navigateur_nuage`` ; valeurs de départ dans defauts.json) :
image, commande, port, memoire, cpu, veille_minutes. L'image est téléchargée par serveur/installer.sh
(le mandataire Docker de l'orchestrateur n'ouvre pas les images).
"""
from __future__ import annotations

import logging
import threading
import time
from typing import Any, Callable

journal = logging.getLogger("mbiling.orchestrateur.navigateurs")


def _memoire(texte: str) -> int:
    from .cellules import memoire_octets
    return memoire_octets(texte)


class NavigateursNuage:
    def __init__(self, docker: Any, reglages: Callable[[], dict[str, Any]], reseau_de: Callable[[str], str],
                 horloge: Callable[[], float] = time.time) -> None:
        self.docker = docker
        self._reglages = reglages
        self._reseau_de = reseau_de
        self._horloge = horloge
        self._activite: dict[str, float] = {}
        self._verrou = threading.Lock()

    def reglages(self) -> dict[str, Any]:
        return dict(self._reglages().get("navigateur_nuage") or {})

    @staticmethod
    def conteneur(alias: str) -> str:
        return f"mbiling-navigateur-{alias}"

    def adresse(self, alias: str) -> str:
        return f"http://{self.conteneur(alias)}:{int(self.reglages().get('port', 9222))}"

    def spec(self, alias: str) -> dict[str, Any]:
        r = self.reglages()
        nom = self.conteneur(alias)
        spec: dict[str, Any] = {
            "Image": r["image"],
            "Labels": {"mbiling.orchestrateur": "1", "mbiling.organisation": alias, "mbiling.role": "navigateur"},
            "HostConfig": {
                "Memory": _memoire(str(r.get("memoire", "512m"))),
                "NanoCpus": int(float(r.get("cpu", 0.5)) * 1e9),
                "ShmSize": _memoire(str(r.get("memoire_partagee", "256m"))),
                "RestartPolicy": {"Name": "no"},
                "SecurityOpt": ["no-new-privileges"],
            },
            "NetworkingConfig": {"EndpointsConfig": {self._reseau_de(alias): {"Aliases": [nom]}}},
        }
        if r.get("commande"):
            spec["Cmd"] = [str(c) for c in r["commande"]]
        return spec

    def assurer(self, alias: str) -> str:
        """Allume le navigateur de l'organisation (le crée au besoin) ; rend son adresse CDP."""
        nom = self.conteneur(alias)
        with self._verrou:
            self._activite[alias] = self._horloge()
            etat = self.docker.etat(nom)
            if etat is None:
                self.docker.creer(nom, self.spec(alias))
                journal.info("navigateur du nuage créé pour %s", alias)
            if etat != "running":
                self.docker.demarrer(nom)
        return self.adresse(alias)

    def veiller(self) -> list[str]:
        """Arrête les navigateurs sans demande depuis ``veille_minutes`` ; rend leurs alias."""
        delai = float(self.reglages().get("veille_minutes", 10)) * 60
        arretes = []
        with self._verrou:
            for alias, vu in list(self._activite.items()):
                if self._horloge() - vu < delai:
                    continue
                if self.docker.etat(self.conteneur(alias)) == "running":
                    self.docker.arreter(self.conteneur(alias))
                    arretes.append(alias)
                del self._activite[alias]
        return arretes

    def supprimer(self, alias: str) -> None:
        with self._verrou:
            self._activite.pop(alias, None)
            self.docker.supprimer(self.conteneur(alias))
