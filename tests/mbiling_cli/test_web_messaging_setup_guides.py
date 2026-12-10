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
    other = next((p for pid, p in platforms.items() if pid not in ("telegram", "discord", "slack", "whatsapp", "whatsapp_cloud")), None)
    if other is not None:
        assert other["assistant"] is None


def test_official_whatsapp_guide_shows_the_organisation_address(client, monkeypatch):
    from mbiling_cli import webhook
    monkeypatch.setattr(webhook, "_get_webhook_config",
                        lambda: {"extra": {"public_url": "https://exemple.test/entrant/org-ab12"}})
    platforms = {p["id"]: p for p in client.get("/api/messaging/platforms").json()["platforms"]}
    textes = " ".join(e["texte"] for e in platforms["whatsapp_cloud"]["assistant"]["etapes"])
    assert "https://exemple.test/entrant/org-ab12/whatsapp/webhook" in textes and "{adresse_publique}" not in textes
