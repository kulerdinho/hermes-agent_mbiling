"""Appels à l'API Docker locale, par le mandataire du socket (réseau interne seulement)."""
from __future__ import annotations

from typing import Any

import httpx


class ErreurDocker(RuntimeError):
    pass


class Docker:
    def __init__(self, url: str, transport: httpx.BaseTransport | None = None) -> None:
        self._http = httpx.Client(base_url=url.rstrip("/") + "/v1.43", timeout=60, transport=transport)

    def _verifier(self, rep: httpx.Response, quoi: str, ok: tuple[int, ...]) -> httpx.Response:
        if rep.status_code not in ok:
            raise ErreurDocker(f"{quoi} : {rep.status_code} {rep.text[:200]}")
        return rep

    def etat(self, nom: str) -> str | None:
        """« running », « exited », « created »… ou ``None`` si le conteneur n'existe pas."""
        rep = self._http.get(f"/containers/{nom}/json")
        if rep.status_code == 404:
            return None
        return self._verifier(rep, f"lecture de {nom}", (200,)).json()["State"]["Status"]

    def creer(self, nom: str, spec: dict[str, Any]) -> None:
        self._verifier(self._http.post("/containers/create", params={"name": nom}, json=spec), f"création de {nom}", (201,))

    def demarrer(self, nom: str) -> None:
        self._verifier(self._http.post(f"/containers/{nom}/start"), f"démarrage de {nom}", (204, 304))

    def arreter(self, nom: str) -> None:
        self._verifier(self._http.post(f"/containers/{nom}/stop", params={"t": 20}), f"arrêt de {nom}", (204, 304, 404))

    def redemarrer(self, nom: str) -> None:
        self._verifier(self._http.post(f"/containers/{nom}/restart", params={"t": 20}), f"redémarrage de {nom}", (204,))

    def supprimer(self, nom: str) -> None:
        self._verifier(self._http.delete(f"/containers/{nom}", params={"force": "true"}), f"suppression de {nom}", (204, 404))

    def conteneur(self, nom: str) -> dict[str, Any] | None:
        rep = self._http.get(f"/containers/{nom}/json")
        if rep.status_code == 404:
            return None
        return self._verifier(rep, f"lecture de {nom}", (200,)).json()

    # ---- Réseaux (1e.2 : un réseau par cellule) ----------------------------------------------

    def reseau(self, nom: str) -> dict[str, Any] | None:
        rep = self._http.get(f"/networks/{nom}")
        if rep.status_code == 404:
            return None
        return self._verifier(rep, f"lecture du réseau {nom}", (200,)).json()

    def reseaux(self) -> list[dict[str, Any]]:
        return self._verifier(self._http.get("/networks"), "liste des réseaux", (200,)).json()

    def creer_reseau(self, nom: str, sous_reseau: str, etiquettes: dict[str, str]) -> None:
        self._verifier(self._http.post("/networks/create", json={
            "Name": nom, "Driver": "bridge", "CheckDuplicate": True, "Labels": etiquettes,
            "IPAM": {"Config": [{"Subnet": sous_reseau}]}}), f"création du réseau {nom}", (201,))

    def relier(self, reseau: str, conteneur: str, alias: list[str] | None = None) -> None:
        rep = self._http.post(f"/networks/{reseau}/connect", json={
            "Container": conteneur, "EndpointConfig": {"Aliases": alias or []}})
        if rep.status_code == 403 and "already" in rep.text:
            return  # déjà relié
        self._verifier(rep, f"liaison de {conteneur} à {reseau}", (200,))

    def delier(self, reseau: str, conteneur: str) -> None:
        self._verifier(self._http.post(f"/networks/{reseau}/disconnect", json={"Container": conteneur, "Force": True}),
                       f"retrait de {conteneur} de {reseau}", (200, 404))

    def supprimer_reseau(self, nom: str) -> None:
        self._verifier(self._http.delete(f"/networks/{nom}"), f"suppression du réseau {nom}", (204, 404))

    def executer(self, nom: str, commande: list[str], *, utilisateur: str = "", env: list[str] | None = None) -> tuple[int, str]:
        """Exécute ``commande`` dans le conteneur, attend la fin ; rend (code de sortie, sortie)."""
        rep = self._verifier(self._http.post(f"/containers/{nom}/exec", json={
            "Cmd": commande, "User": utilisateur, "Env": env or [], "AttachStdout": True, "AttachStderr": True}),
            f"exécution dans {nom}", (201,))
        identifiant = rep.json()["Id"]
        sortie = self._verifier(self._http.post(f"/exec/{identifiant}/start", json={"Detach": False, "Tty": False},
                                                timeout=300), "exécution", (200,)).content
        code = self._verifier(self._http.get(f"/exec/{identifiant}/json"), "résultat d'exécution", (200,)).json().get("ExitCode")
        return int(code if code is not None else -1), _demultiplexer(sortie)


def _demultiplexer(flux: bytes) -> str:
    """Le flux d'exec sans TTY est découpé en trames (en-tête de 8 octets) : on n'en garde que le texte."""
    morceaux, i = [], 0
    while i + 8 <= len(flux):
        taille = int.from_bytes(flux[i + 4:i + 8], "big")
        morceaux.append(flux[i + 8:i + 8 + taille])
        i += 8 + taille
    return b"".join(morceaux).decode("utf-8", "replace") if morceaux else flux.decode("utf-8", "replace")
