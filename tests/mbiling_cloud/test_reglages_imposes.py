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
