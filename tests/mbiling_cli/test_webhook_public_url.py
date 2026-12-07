"""A webhook listener behind a reverse proxy shows the address senders must call
(``platforms.webhook.extra.public_url``), not its bind address."""
from mbiling_cli import webhook as wh


def test_public_url_wins_over_bind_address(monkeypatch):
    monkeypatch.setattr(wh, "_get_webhook_config", lambda: {"extra": {"port": 8644}})
    assert wh._get_webhook_base_url() == "http://localhost:8644"
    monkeypatch.setattr(wh, "_get_webhook_config",
                        lambda: {"extra": {"port": 8644, "public_url": "https://exemple.test/entrant/org-ab12/"}})
    assert wh._get_webhook_base_url() == "https://exemple.test/entrant/org-ab12"
    assert wh._route_url("github", {"profile": "compta"}) == "https://exemple.test/entrant/org-ab12/p/compta/webhooks/github"
