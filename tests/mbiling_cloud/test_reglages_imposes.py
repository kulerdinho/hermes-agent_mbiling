"""Réglages imposés d'une cellule (1a.9) : le dossier « managed » que l'orchestrateur monte en
lecture seule fixe le terminal et le mode d'approbation. L'utilisateur ne peut ni les changer
(écran des réglages, chat, choix du terminal) ni contourner les approbations avec le mode YOLO.
Vrai moteur, vrais fichiers sous un MBILING_HOME temporaire."""
from __future__ import annotations

import mbiling_yaml as yaml
import pytest

pytest.importorskip("fastapi")
from starlette.testclient import TestClient

from mbiling_cli import managed_scope


@pytest.fixture
def cellule(tmp_path, monkeypatch):
    home = tmp_path / "home"
    home.mkdir()
    (home / "config.yaml").write_text(yaml.safe_dump({"terminal": {"backend": "local"}}), encoding="utf-8")
    gere = tmp_path / "gere"
    gere.mkdir()
    (gere / "config.yaml").write_text(
        "terminal:\n  backend: mbiling_mains\napprovals:\n  mode: manual\n", encoding="utf-8")
    monkeypatch.setenv("MBILING_HOME", str(home))
    monkeypatch.setenv("MBILING_MANAGED_DIR", str(gere))
    managed_scope.invalidate_managed_cache()
    yield home, gere
    managed_scope.invalidate_managed_cache()


def test_le_mode_yolo_est_sans_effet(cellule):
    from tools import approval
    approval.enable_session_yolo("s-1")
    assert not approval.is_session_yolo_enabled("s-1")
    assert not approval.is_approval_bypass_active_for_session("s-1")
    approval.clear_session("s-1")


def test_le_mode_yolo_revient_si_rien_n_est_impose(cellule):
    _, gere = cellule
    (gere / "config.yaml").write_text("terminal:\n  backend: mbiling_mains\n", encoding="utf-8")
    managed_scope.invalidate_managed_cache()
    from tools import approval
    approval.enable_session_yolo("s-2")
    try:
        assert approval.is_session_yolo_enabled("s-2")
    finally:
        approval.clear_session("s-2")


def test_le_chat_ne_peut_pas_ecrire_un_reglage_impose(cellule):
    home, _ = cellule
    from mbiling_cli.config_backend import ConfigLockedError
    from tui_gateway import server
    with pytest.raises(ConfigLockedError):
        server._write_config_keys({"approvals.mode": "off"})
    assert "approvals" not in yaml.safe_load((home / "config.yaml").read_text(encoding="utf-8"))


def test_l_ecran_des_reglages_montre_les_champs_imposes(cellule):
    from mbiling_cli.web_server_config import _schema_with_dynamic_provider_options
    schema = _schema_with_dynamic_provider_options()
    assert schema["approvals.mode"]["managed"] is True
    assert schema["terminal.backend"]["managed"] is True
    assert not schema["display.skin"].get("managed")


def test_le_terminal_impose_ne_se_change_pas(cellule):
    from mbiling_cli.web_server import _SESSION_HEADER_NAME, _SESSION_TOKEN, app
    client = TestClient(app)
    client.headers[_SESSION_HEADER_NAME] = _SESSION_TOKEN
    rep = client.put("/api/tools/terminal/backend", json={"backend": "local"})
    assert rep.status_code == 403 and "imposé" in rep.json()["detail"]
    from mbiling_cli.config import load_config
    assert load_config()["terminal"]["backend"] == "mbiling_mains"


def test_niveau_toute_action_sur_le_pc(cellule):
    """1c.5 : au niveau « ecritures », toute commande et toute écriture sur le PC passent par
    l'approbation ; les lectures restent libres ; « toujours » ne vaut que pour la même action."""
    _, gere = cellule
    from plugins.mbiling_mains.approbation import avant_outil
    assert avant_outil("terminal", {"command": "ls"}) is None  # par défaut : règle commune
    (gere / "config.yaml").write_text("terminal:\n  backend: mbiling_mains\nmains:\n  approbation: ecritures\n",
                                      encoding="utf-8")
    managed_scope.invalidate_managed_cache()
    d = avant_outil("terminal", {"command": "ls -la"})
    assert d["action"] == "approve" and "ls -la" in d["message"] and d["rule_key"].startswith("mains:terminal:")
    assert avant_outil("terminal", {"command": "rm x"})["rule_key"] != d["rule_key"]
    assert avant_outil("write_file", {"path": "/c/a.txt", "content": "x"})["action"] == "approve"
    assert avant_outil("patch", {"path": "/c/a.txt"})["action"] == "approve"
    assert avant_outil("read_file", {"path": "/c/a.txt"}) is None
    assert avant_outil("search_files", {"pattern": "x"}) is None
    # Sans les Mains (terminal non imposé), le niveau ne s'applique pas.
    (gere / "config.yaml").write_text("mains:\n  approbation: ecritures\n", encoding="utf-8")
    managed_scope.invalidate_managed_cache()
    assert avant_outil("terminal", {"command": "ls"}) is None


def test_le_plugin_des_mains_enregistre_le_controle():
    import plugins.mbiling_mains as mains

    class Ctx:
        def __init__(self):
            self.hooks = []

        def register_terminal_environment_provider(self, _):
            pass

        def register_hook(self, nom, fn, **_):
            self.hooks.append(nom)

    ctx = Ctx()
    mains.register(ctx)
    assert ctx.hooks == ["pre_tool_call", "pre_llm_call"]


def test_les_messageries_coupees_par_le_plan_ne_se_rallument_pas(cellule, monkeypatch):
    """1d.1 : droit « messageries » à non → plateformes coupées dans la couche imposée ; un jeton de
    bot posé par l'utilisateur ne les rallume pas. Sans ce réglage, le même jeton allume Telegram."""
    _, gere = cellule
    from mbiling_cloud import plans_droits
    from mbiling_cloud.orchestrateur.imposes import document
    from gateway.config import Platform, load_gateway_config
    monkeypatch.setenv("TELEGRAM_BOT_TOKEN", "123456:AAEexempledejetonvalide_x1y2z3")
    assert load_gateway_config().platforms[Platform.TELEGRAM].enabled
    valeurs = plans_droits.configuration(plans_droits.charger_catalogue(), {"messageries": False})
    assert valeurs["platforms.telegram.enabled"] is False
    (gere / "config.yaml").write_text(document(valeurs, "mbiling_mains"), encoding="utf-8")
    managed_scope.invalidate_managed_cache()
    config = load_gateway_config()
    assert Platform.TELEGRAM not in config.platforms or not config.platforms[Platform.TELEGRAM].enabled
    assert plans_droits.configuration(plans_droits.charger_catalogue(), {"messageries": True}) == {}
