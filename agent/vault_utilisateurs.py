"""Mbiling : un Vault par utilisateur, jamais mélangé.

Dans une cellule du Cloud (``MBILING_ORGANISATION`` défini) ou quand ``vault.par_utilisateur: true``
est réglé, chaque personne connectée a son propre Vault :

- un dossier à elle, ``<MBILING_HOME>/vault/utilisateurs/<empreinte>/``, nommé d'après une empreinte
  SHA-256 de son identité de connexion (fournisseur + identifiant), jamais d'après l'identifiant en clair ;
- sa propre clé de chiffrement (``vault.key`` dans ce dossier, 0600), créée au premier ajout : la clé
  d'une personne n'ouvre pas le Vault d'une autre ;
- aucun gestionnaire externe (1Password, Bitwarden, extensions) : ils appartiennent à la machine,
  donc à tout le monde, et mélangeraient les données.

Le propriétaire est lié à chaque appel par :func:`proprietaire` (le serveur le lit dans l'identité
vérifiée de la connexion, jamais dans un paramètre envoyé par le client). Sans propriétaire lié,
:func:`store_courant` refuse : aucun repli sur un Vault commun.

Hors de ce mode (Mbiling installé pour une seule personne), rien ne change : un seul Vault sous
``<MBILING_HOME>/vault/``.
"""

from __future__ import annotations

import hashlib
import os
from contextlib import contextmanager
from contextvars import ContextVar
from pathlib import Path
from typing import Any, Iterator, Optional

from agent.vault_store import VaultError, VaultStore

_PROPRIETAIRE: ContextVar[Optional[str]] = ContextVar("mbiling_vault_proprietaire", default=None)

MESSAGE_SANS_PROPRIETAIRE = (
    "Le Vault est personnel : aucun utilisateur connecté n'est associé à cette demande, "
    "il reste donc fermé.")


def mode_par_utilisateur() -> bool:
    """Vrai dans une cellule du Cloud, ou quand ``vault.par_utilisateur`` est activé dans la configuration."""
    if (os.environ.get("MBILING_ORGANISATION") or "").strip():
        return True
    try:
        from mbiling_cli.config import load_config_readonly

        section = load_config_readonly().get("vault") or {}
    except Exception:
        return False
    return isinstance(section, dict) and section.get("par_utilisateur") is True


def cle_proprietaire(identite: Any) -> Optional[str]:
    """La clé stable d'un utilisateur connecté (``fournisseur:identifiant``), ou ``None``.

    ``identite`` est l'identité vérifiée d'une connexion (``{"user_id", "provider"}``) ; l'identité
    interne du serveur et toute identité incomplète ne donnent aucun propriétaire."""
    try:
        from gateway.session_identity import is_authenticated_identity
    except Exception:
        return None
    if not is_authenticated_identity(identite):
        return None
    return f"{identite['provider'].strip()}:{identite['user_id'].strip()}"


def empreinte(cle: str) -> str:
    return hashlib.sha256(cle.encode("utf-8")).hexdigest()


def dossier_utilisateur(cle: str) -> Path:
    from mbiling_constants import get_mbiling_home

    return Path(get_mbiling_home()) / "vault" / "utilisateurs" / empreinte(cle)


@contextmanager
def proprietaire(cle: Optional[str]) -> Iterator[None]:
    """Lie le propriétaire du Vault pour la durée du bloc (et des outils lancés dedans)."""
    jeton = _PROPRIETAIRE.set(cle or None)
    try:
        yield
    finally:
        _PROPRIETAIRE.reset(jeton)


def proprietaire_courant() -> Optional[str]:
    return _PROPRIETAIRE.get()


def store_courant() -> VaultStore:
    """Le Vault à utiliser maintenant : celui du propriétaire lié en mode par utilisateur, sinon le Vault unique."""
    if not mode_par_utilisateur():
        return VaultStore()
    cle = proprietaire_courant()
    if not cle:
        raise VaultError(MESSAGE_SANS_PROPRIETAIRE)
    return StoreUtilisateur(dossier_utilisateur(cle))


class StoreUtilisateur(VaultStore):
    """Vault d'une personne : sa clé reste toujours dans un fichier de son dossier, jamais dans le trousseau
    du système, partagé par tous les utilisateurs du serveur."""

    def _create_key(self) -> bytes:
        from cryptography.fernet import Fernet

        cle = Fernet.generate_key()
        self._write_key_file(cle)
        return cle


def proprietaire_de_la_connexion() -> Optional[str]:
    """Le propriétaire de la connexion qui fait la demande en cours (passerelle JSON-RPC : Web, Desktop)."""
    try:
        from tui_gateway.transport import current_transport
    except Exception:
        return None
    return cle_proprietaire(getattr(current_transport(), "auth_identity", None))


@contextmanager
def connexion() -> Iterator[None]:
    """Lie, en mode par utilisateur, le propriétaire de la connexion en cours ; sinon ne change rien."""
    if not mode_par_utilisateur():
        yield
        return
    with proprietaire(proprietaire_de_la_connexion()):
        yield
