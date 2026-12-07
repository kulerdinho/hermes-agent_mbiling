"""Adresses publiques entrantes (1d.4) : /entrant/<organisation>/… va à la cellule de l'organisation
(réveillée au besoin), et la cellule connaît son adresse publique pour l'afficher."""
from __future__ import annotations

import time

import mbiling_yaml as yaml

from tests.mbiling_cloud.test_orchestrateur import JETON, orch  # noqa: F401 — fixture


def entrant(client, uri):
    return client.get("/aiguiller-entrant", headers={"X-Forwarded-Uri": uri})


def test_appel_entrant_aiguille_vers_la_cellule(orch, tmp_path):
    client, comptes, docker, _, app = orch
    entete = {"Authorization": f"Bearer {JETON}"}
    assert entrant(client, "/org-test/webhooks/github").headers["X-Mbiling-Cellule"] == "cellule"
    assert entrant(client, "/entrant/org-test/webhooks/github").headers["X-Mbiling-Cellule"] == "cellule"
    for mauvais in ("/org-inconnue/webhooks/x", "/../webhooks/x", "/", "/ORG-TEST/x"):
        assert entrant(client, mauvais).status_code == 404, mauvais
    alias = client.post("/interne/organisations", json={"nom": "Cabinet"}, headers=entete).json()["alias"]
    rep = entrant(client, f"/{alias}/webhooks/stripe")
    if rep.status_code == 503:  # démarrage en arrière-plan : l'expéditeur réessaie
        for _ in range(100):
            time.sleep(0.05)
            rep = entrant(client, f"/{alias}/webhooks/stripe")
            if rep.status_code == 200:
                break
    assert rep.status_code == 200 and rep.headers["X-Mbiling-Cellule"] == f"mbiling-cellule-{alias}"
    # Abonnement suspendu : appels refusés.
    assert client.put(f"/interne/abonnement/{alias}", json={"etat": "suspendu", "echeance": None, "bandeau": ""},
                      headers=entete).status_code == 200
    assert entrant(client, f"/{alias}/webhooks/stripe").status_code == 402
    # La cellule connaît son adresse publique.
    gere = yaml.safe_load((tmp_path / "cellules" / alias / "gere" / "config.yaml").read_text(encoding="utf-8"))
    assert gere["platforms"]["webhook"]["extra"]["public_url"] == f"https://exemple.test/entrant/{alias}"
    assert "enabled" not in gere["platforms"]["webhook"]
