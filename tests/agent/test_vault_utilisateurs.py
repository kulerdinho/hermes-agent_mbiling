"""Mbiling : un Vault par utilisateur (agent/vault_utilisateurs.py).

Règle du produit : l'utilisateur X ne voit jamais les données de l'utilisateur Y, administrateur compris.
Ces tests prouvent la séparation au niveau du stockage, des clés, des gestionnaires externes et des
appels JSON-RPC du Web et du Desktop.
"""

from __future__ import annotations

import json
from types import SimpleNamespace

import pytest

from agent.vault_store import VaultError, VaultStore, get_vault_store
from agent import vault_utilisateurs as vu

ALICE = "oidc:alice-sub"
BOB = "oidc:bob-sub"


def _login(store, label="Amazon", pw="mot-de-passe-alice"):
    return store.add_item(
        "login", label,
        {"identifier_type": "email", "identifier": "compte@exemple.com", "password": pw},
        origin="https://www.amazon.fr")


@pytest.fixture
def cellule(tmp_path, monkeypatch):
    home = tmp_path / ".mbiling"
    home.mkdir()
    monkeypatch.setenv("MBILING_HOME", str(home))
    monkeypatch.setenv("MBILING_ORGANISATION", "org-test")
    return home


def test_mode_par_utilisateur_suit_la_cellule(tmp_path, monkeypatch):
    monkeypatch.setenv("MBILING_HOME", str(tmp_path))
    monkeypatch.delenv("MBILING_ORGANISATION", raising=False)
    assert vu.mode_par_utilisateur() is False
    monkeypatch.setenv("MBILING_ORGANISATION", "org-test")
    assert vu.mode_par_utilisateur() is True


def test_hors_cellule_le_vault_unique_reste_inchange(tmp_path, monkeypatch):
    monkeypatch.setenv("MBILING_HOME", str(tmp_path))
    monkeypatch.delenv("MBILING_ORGANISATION", raising=False)
    store = get_vault_store()
    assert type(store) is VaultStore
    assert store._base == tmp_path / "vault"


def test_sans_utilisateur_le_vault_reste_ferme(cellule):
    with pytest.raises(VaultError, match="personnel"):
        get_vault_store()
    with vu.proprietaire(None), pytest.raises(VaultError):
        get_vault_store()


def test_x_ne_voit_jamais_les_donnees_de_y(cellule):
    with vu.proprietaire(ALICE):
        meta = _login(get_vault_store())
    with vu.proprietaire(BOB):
        bob = get_vault_store()
        assert bob.list_items() == []
        assert bob.get_meta(meta.id) is None
        # Bob ne peut ni lire ni supprimer l'élément d'Alice, même en connaissant son identifiant.
        assert bob.remove_item(meta.id) is False
        with pytest.raises(VaultError):
            bob.resolve_secret(meta.id)
    with vu.proprietaire(ALICE):
        assert [m.id for m in get_vault_store().list_items()] == [meta.id]


def test_chaque_utilisateur_a_sa_propre_cle(cellule):
    with vu.proprietaire(ALICE):
        alice = get_vault_store()
        _login(alice)
    with vu.proprietaire(BOB):
        bob = get_vault_store()
        _login(bob, label="Banque", pw="mot-de-passe-bob")
    assert alice._base != bob._base
    cle_alice, cle_bob = alice._key_path.read_bytes(), bob._key_path.read_bytes()
    assert cle_alice != cle_bob
    from cryptography.fernet import Fernet, InvalidToken
    with pytest.raises(InvalidToken):
        Fernet(cle_alice).decrypt(bob._vault_path.read_bytes())
    # Le mot de passe n'est jamais en clair sur le disque.
    assert b"mot-de-passe-alice" not in alice._vault_path.read_bytes()


def test_le_dossier_ne_revele_pas_l_identite(cellule):
    dossier = vu.dossier_utilisateur(ALICE)
    assert "alice" not in str(dossier)
    assert dossier.parent == cellule / "vault" / "utilisateurs"
    assert dossier.name == vu.empreinte(ALICE)


def test_la_cle_ne_va_jamais_dans_le_trousseau_partage(cellule, monkeypatch):
    monkeypatch.setattr("agent.vault_store.configured_key_storage", lambda: "keychain")
    with vu.proprietaire(ALICE):
        store = get_vault_store()
        _login(store)
    assert store._key_path.exists()
    assert not store._keyref_path.exists()


def test_pas_de_gestionnaire_externe_partage(cellule, monkeypatch):
    from agent.vault_backends.base import enabled_backends

    monkeypatch.setattr("agent.vault_backends.base.is_enabled", lambda name: True)
    assert [b.name for b in enabled_backends()] == ["local"]


@pytest.mark.parametrize("identite", [
    None, {}, {"user_id": "", "provider": "oidc"}, {"user_id": "x"}, "texte",
])
def test_identite_incomplete_sans_proprietaire(identite):
    assert vu.cle_proprietaire(identite) is None


def test_identite_interne_sans_proprietaire():
    from mbiling_cli.dashboard_auth.ws_tickets import INTERNAL_PROVIDER, INTERNAL_USER_ID

    assert vu.cle_proprietaire({"user_id": INTERNAL_USER_ID, "provider": INTERNAL_PROVIDER}) is None


def test_meme_identifiant_fournisseurs_differents_ne_se_melangent_pas():
    a = vu.cle_proprietaire({"user_id": "42", "provider": "oidc"})
    b = vu.cle_proprietaire({"user_id": "42", "provider": "basic"})
    assert a and b and a != b


# -- JSON-RPC (Mbiling Web et Desktop) --------------------------------------------------------------

def _appel(methode, params, identite):
    import tui_gateway.server as srv
    from tui_gateway.transport import bind_transport, reset_transport

    jeton = bind_transport(SimpleNamespace(auth_identity=identite))
    try:
        return srv._methods[methode](1, params)
    finally:
        reset_transport(jeton)


_PARAMS = {"kind": "login", "label": "Amazon", "origin": "https://www.amazon.fr",
           "secret": {"identifier_type": "email", "identifier": "compte@exemple.com", "password": "pw-alice-123"}}
_ALICE_ID = {"user_id": "alice-sub", "provider": "oidc"}
_BOB_ID = {"user_id": "bob-sub", "provider": "oidc"}


def test_rpc_chaque_connexion_voit_son_vault(cellule):
    ajout = _appel("vault.add", json.loads(json.dumps(_PARAMS)), _ALICE_ID)
    item_id = ajout["result"]["id"]
    assert _appel("vault.list", {}, _BOB_ID)["result"]["items"] == []
    assert _appel("vault.remove", {"id": item_id}, _BOB_ID)["result"]["removed"] is False
    alice = _appel("vault.list", {}, _ALICE_ID)["result"]["items"]
    assert [i["id"] for i in alice] == [item_id]
    assert "pw-alice-123" not in json.dumps(alice)


def test_rpc_sans_connexion_verifiee_refuse(cellule):
    for identite in (None, {"user_id": "", "provider": "oidc"}):
        out = _appel("vault.list", {}, identite)
        assert "error" in out and "personnel" in out["error"]["message"]
        out = _appel("vault.add", json.loads(json.dumps(_PARAMS)), identite)
        assert "error" in out


def test_rpc_les_sources_externes_sont_masquees(cellule):
    out = _appel("vault.sources", {}, _ALICE_ID)["result"]
    assert out["par_utilisateur"] is True
    assert [s["name"] for s in out["sources"]] == ["local"]
    refus = _appel("vault.source.set", {"name": "onepassword", "enabled": True}, _ALICE_ID)
    assert "error" in refus
