"""Quotas de crédits d'IA (1b.7) : comptage dans les bases de la cellule, quota atteint écrit dans la
couche imposée puis refus des nouvelles demandes par le greffon, alertes une fois par seuil et par mois."""
from __future__ import annotations

import sqlite3
import time

import mbiling_yaml as yaml

from mbiling_cloud.management.ecran_consommation import alertes_dues
from mbiling_cloud.orchestrateur import quotas
from tests.mbiling_cloud.test_orchestrateur import JETON, orch  # noqa: F401 — fixture

MAINTENANT = 1_796_000_000.0  # novembre 2026
IA_MBILING = "https://ia.exemple/v1"


def base(chemin, sessions):
    chemin.parent.mkdir(parents=True, exist_ok=True)
    db = sqlite3.connect(chemin)
    db.execute("CREATE TABLE sessions (id TEXT, user_id TEXT, started_at REAL, input_tokens INTEGER, output_tokens INTEGER,"
               " reasoning_tokens INTEGER, cache_write_tokens INTEGER, cache_read_tokens INTEGER, estimated_cost_usd REAL,"
               " billing_base_url TEXT)")
    # Par défaut, une session passe par l'IA de Mbiling (celle de la fixture de l'orchestrateur).
    db.executemany("INSERT INTO sessions VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
                   [s if len(s) == 10 else (*s, IA_MBILING + "/") for s in sessions])
    db.commit()
    db.close()


def test_consommation_par_agent_et_par_utilisateur(tmp_path):
    debut = quotas.debut_mois(MAINTENANT)
    base(tmp_path / "state.db", [("a", "u-marie", debut + 10, 1000, 500, 0, 0, 9000, 0.01),
                                 ("b", None, debut + 20, 200, 300, 0, 0, 0, 0.002),
                                 ("vieille", "u-marie", debut - 10, 99999, 0, 0, 0, 0, 1.0)])
    base(tmp_path / "profiles" / "compta" / "state.db", [("c", "u-paul", debut + 30, 400, 100, 400, 100, 0, 0.003)])
    assert quotas.consommation(tmp_path, debut)["jetons"] == 3000  # sans adresse : tout compte
    # 1b.5 : une session faite avec la clé de l'utilisateur ne coûte aucun crédit Mbiling.
    base(tmp_path / "profiles" / "perso" / "state.db",
         [("d", "u-paul", debut + 40, 50000, 0, 0, 0, 0, 0.5, "https://api.openai.com/v1")])
    c = quotas.consommation(tmp_path, debut, IA_MBILING)
    assert quotas.consommation(tmp_path, debut)["jetons"] == 53000
    assert c["jetons"] == 3000 and c["par_agent"] == {"principal": 2000, "compta": 1000}
    assert c["par_utilisateur"] == {"u-marie": 1500, "u-paul": 1000}  # cache lu non compté, session du mois passé non plus
    b = quotas.bilan(c, 3, 1000)
    assert (b["credits"], b["pourcent"], b["atteint"]) == (3, 100, True)
    assert quotas.bilan(c, None, 1000)["atteint"] is False and quotas.bilan(c, None, 1000)["pourcent"] is None


def test_alertes_une_fois_par_seuil():
    assert alertes_dues(None, 80, []) == []
    assert alertes_dues(79, 80, []) == [] and alertes_dues(85, 80, []) == ["alerte"]
    assert alertes_dues(90, 80, ["alerte"]) == [] and alertes_dues(100, 80, ["alerte"]) == ["atteint"]
    assert alertes_dues(130, 80, []) == ["atteint"] and alertes_dues(130, 80, ["atteint"]) == []


def test_quota_atteint_ecrit_dans_la_couche_imposee_puis_leve(orch, tmp_path):
    client, comptes, *_ = orch
    entete = {"Authorization": f"Bearer {JETON}"}
    gere = tmp_path / "cellules" / "org-test" / "gere" / "config.yaml"
    base(tmp_path / "cellules" / "org-test" / "data" / "state.db",
         [("a", "u-1", time.time(), 4000, 1000, 0, 0, 0, 0.05)])
    droits = {"utilisateurs_max": None, "etapes_max": None, "sous_agents_paralleles": None, "memoire_agent": True,
              "messageries": True, "credits_ia_mois": 10}
    assert client.put("/interne/droits/org-test", json={"plan": "solo", "droits": droits}, headers=entete).status_code == 200
    assert client.get("/interne/consommation").status_code == 401
    mesure = client.get("/interne/consommation", headers=entete).json()["organisations"]["org-test"]
    assert (mesure["credits"], mesure["quota"], mesure["pourcent"], mesure["atteint"]) == (5, 10, 50, False)
    assert "quota_atteint" not in (yaml.safe_load(gere.read_text(encoding="utf-8")).get("mbiling") or {})
    # Le Centre de contrôle lit les crédits de l'organisation du compte connecté.
    assert client.get("/mbiling/consommation").status_code == 401
    mienne = client.get("/mbiling/consommation", headers={"Authorization": f"Bearer {comptes.jeton('u-marie')}"}).json()
    assert (mienne["credits"], mienne["quota"], mienne["atteint"]) == (5, 10, False)

    client.put("/interne/droits/org-test", json={"plan": "solo", "droits": {**droits, "credits_ia_mois": 5}}, headers=entete)
    assert client.get("/interne/consommation", headers=entete).json()["organisations"]["org-test"]["atteint"] is True
    imposee = yaml.safe_load(gere.read_text(encoding="utf-8"))
    assert "quota" in imposee["mbiling"]["quota_atteint"] and imposee["mbiling"]["quota_ia"] == IA_MBILING
    assert "fallback_providers" not in imposee  # plus de secours vers l'IA de Mbiling, quota épuisé
    assert client.put("/interne/reglages", json={"quota_message": " "}, headers=entete).status_code == 400
    client.put("/interne/reglages", json={"jetons_par_credit": 10000}, headers=entete)  # 5000 jetons = 1 crédit
    assert client.get("/interne/consommation", headers=entete).json()["organisations"]["org-test"]["atteint"] is False
    assert "quota_atteint" not in (yaml.safe_load(gere.read_text(encoding="utf-8")).get("mbiling") or {})


def test_le_greffon_refuse_les_nouvelles_demandes(monkeypatch):
    from mbiling_cli import managed_scope
    from plugins.mbiling_mains.quota import avant_demande

    monkeypatch.setattr(managed_scope, "load_managed_config", lambda: {})
    assert avant_demande(session_id="s") is None
    monkeypatch.setattr(managed_scope, "load_managed_config", lambda: {"mbiling": {"quota_atteint": "Quota atteint."}})
    assert avant_demande(session_id="s") == {"action": "block", "message": "Quota atteint."}
    # 1b.5 : seule l'IA de Mbiling est coupée ; la clé de l'utilisateur passe.
    monkeypatch.setattr(managed_scope, "load_managed_config",
                        lambda: {"mbiling": {"quota_atteint": "Quota atteint.", "quota_ia": IA_MBILING}})
    assert avant_demande(session_id="s", base_url=IA_MBILING + "/")["action"] == "block"
    assert avant_demande(session_id="s", base_url="https://api.openai.com/v1") is None
