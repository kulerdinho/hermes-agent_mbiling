"""Channels page setup guides (1d.3): each main messaging platform ships a step-by-step guide from
the data file, with the links it needs, so a user can create a bot without leaving Mbiling."""
import pytest


@pytest.fixture
def client(monkeypatch, _isolate_mbiling_home):
    from starlette.testclient import TestClient

    import mbiling_state
    from mbiling_constants import get_mbiling_home
    from mbiling_cli.web_server import app, _SESSION_HEADER_NAME, _SESSION_TOKEN

    monkeypatch.setattr(mbiling_state, "DEFAULT_DB_PATH", get_mbiling_home() / "state.db")
    c = TestClient(app)
    c.headers[_SESSION_HEADER_NAME] = _SESSION_TOKEN
    return c


def test_main_platforms_carry_a_setup_guide(client):
    platforms = {p["id"]: p for p in client.get("/api/messaging/platforms").json()["platforms"]}
    for pid in ("telegram", "discord", "slack", "whatsapp"):
        guide = platforms[pid]["assistant"]
        assert guide["titre"] and len(guide["etapes"]) >= 3, pid
        assert all(e["texte"] for e in guide["etapes"]), pid
        assert all(e["lien"].startswith("https://") for e in guide["etapes"] if "lien" in e), pid
    assert any(e.get("lien") == "https://t.me/BotFather" for e in platforms["telegram"]["assistant"]["etapes"])
    other = next((p for pid, p in platforms.items() if pid not in ("telegram", "discord", "slack", "whatsapp")), None)
    if other is not None:
        assert other["assistant"] is None
