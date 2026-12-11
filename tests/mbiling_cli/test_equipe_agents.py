"""Équipe d'agents Mbiling : organigramme, fichiers de l'agent (page de l'agent), routines et lecture par
le moteur. Vraie application web et vrais fichiers sous un dossier temporaire."""
from __future__ import annotations

import json

import mbiling_yaml as yaml
import pytest

pytest.importorskip("fastapi")
from starlette.testclient import TestClient

FICHIERS_AGENT = {
    "routine_active": False, "routine_frequence": "every 1h", "demarrage_actif": False,
    "frequences": [{"programme": "every 1h", "libelle": "1 h"}],
    "consigne_routine": "Routine de {agent} :\n\n{contenu}",
    "consigne_demarrage": "Redémarrage :\n\n{contenu}",
    "principal": {"identite": "Tu es {agent}, {role} de {organisation}.", "regles": "Dirige l'équipe.",
                  "routine": "Regarde les tâches."},
    "membre": {"identite": "Tu es {agent}, {role}. Tu rends compte à {responsable}.", "ame": "Tu es {agent}.",
               "regles": "Rends compte à {responsable}."},
}


@pytest.fixture
def espace(tmp_path, monkeypatch):
    racine, gere = tmp_path / "data", tmp_path / "gere"
    racine.mkdir()
    gere.mkdir()
    (racine / "config.yaml").write_text(yaml.safe_dump({"model": {"provider": "custom", "default": "m"}}),
                                        encoding="utf-8")
    (racine / ".env").write_text("", encoding="utf-8")
    (racine / "profile.yaml").write_text(yaml.safe_dump({"display_name": "Alter", "description": "CEO"}),
                                         encoding="utf-8")
    (racine / "accueil.json").write_text(json.dumps({"fait": True, "organisation": "Afrinum",
                                                     "agents_proposes": [{"nom": "Prospero", "role": "Prospection"}]}),
                                         encoding="utf-8")
    (gere / "config.yaml").write_text(json.dumps({"mbiling": {"accueil": {
        "actif": True, "fichiers_agent": FICHIERS_AGENT}}}), encoding="utf-8")
    from mbiling_cli import managed_scope
    for nom in ("_CONFIG_CACHE", "_ENV_CACHE"):
        cache = getattr(managed_scope, nom, None)
        if hasattr(cache, "clear"):
            cache.clear()
    monkeypatch.setenv("MBILING_HOME", str(racine))
    monkeypatch.setenv("MBILING_MANAGED_DIR", str(gere))
    monkeypatch.setenv("MBILING_ORGANISATION", "org-essai")
    from agent import secret_scope
    from tui_gateway import launch_profile_policy as lpp
    monkeypatch.setattr(secret_scope, "_MULTIPLEX_ACTIVE", False)
    monkeypatch.setattr(lpp, "_snapshot", None)
    return racine


def _agent(racine, nom, affichage, role, **meta):
    dossier = racine / "profiles" / nom
    dossier.mkdir(parents=True)
    (dossier / "profile.yaml").write_text(yaml.safe_dump({"display_name": affichage, "description": role, **meta}),
                                          encoding="utf-8")
    return dossier


@pytest.fixture
def client(espace):
    from mbiling_cli.web_server import _SESSION_HEADER_NAME, _SESSION_TOKEN, app
    c = TestClient(app)
    c.headers[_SESSION_HEADER_NAME] = _SESSION_TOKEN
    return c


def test_l_organigramme_part_de_l_agent_principal_et_reste_un_arbre(client, espace):
    _agent(espace, "prospero", "Prospero", "Prospection")
    _agent(espace, "suivi", "FollowUp", "Suivi client", rattache_a="prospero")
    _agent(espace, "orphelin", "Orphelin", "Test", rattache_a="disparu")
    rep = client.get("/api/equipe").json()
    chefs = {a["agent"]: a["responsable"] for a in rep["agents"]}
    assert chefs == {"default": None, "prospero": "default", "suivi": "prospero", "orphelin": "default"}
    # Les agents proposés pendant l'accueil qui existent déjà ne sont plus proposés.
    assert rep["proposes"] == []

    # Une boucle est refusée ; un agent principal ne se rattache à personne d'autre que vous.
    assert client.put("/api/profiles/prospero/rattachement", json={"responsable": "suivi"}).status_code == 400
    assert client.put("/api/profiles/default/rattachement", json={"responsable": "suivi"}).status_code == 400
    assert client.put("/api/profiles/suivi/rattachement", json={"responsable": None}).json()["responsable"] == "default"
    assert client.put("/api/profiles/x..y/rattachement", json={}).status_code == 400


def test_bloc_equipe_dit_a_chacun_a_qui_il_rend_compte_et_qui_lui_est_rattache(espace):
    from mbiling_cli import equipe
    assert equipe.bloc_equipe("default") is None  # seul : rien à dire
    _agent(espace, "prospero", "Prospero", "Prospection")
    principal = equipe.bloc_equipe("default")
    assert "directement à l'utilisateur" in principal and "Prospero (`prospero`) — Prospection" in principal
    assert "Tu rends compte à : Alter (`default`) — CEO." in equipe.bloc_equipe("prospero")


def test_fichiers_de_l_agent_lus_et_ecrits_par_cle_jamais_par_chemin(client, espace):
    liste = client.get("/api/profiles/default/fichiers").json()["fichiers"]
    assert [f["cle"] for f in liste][:3] == ["identite", "ame", "regles"]
    assert client.get("/api/profiles/default/fichiers/..%2Fconfig").status_code == 404
    assert client.get("/api/profiles/inconnu/fichiers").status_code == 404

    rep = client.put("/api/profiles/default/fichiers/outils", json={"contenu": "Utilise le CRM.\r\n"})
    assert rep.status_code == 200 and (espace / "TOOLS.md").read_text(encoding="utf-8") == "Utilise le CRM.\n"
    assert client.get("/api/profiles/default/fichiers/outils").json()["contenu"] == "Utilise le CRM.\n"
    # Le modèle de Management, rempli pour cet agent, sans rien écrire.
    modele = client.get("/api/profiles/default/fichiers/identite/modele").json()["contenu"]
    assert modele == "Tu es Alter, CEO de Afrinum." and not (espace / "IDENTITY.md").exists()


def test_la_memoire_garde_le_format_de_l_outil_memoire_et_sa_limite(client, espace):
    from tools.memory_tool_store import ENTRY_DELIMITER
    rep = client.put("/api/profiles/default/fichiers/utilisateur",
                     json={"contenu": f"Kule, fondateur.{ENTRY_DELIMITER}Préfère le français.{ENTRY_DELIMITER}"})
    assert rep.status_code == 200
    assert (espace / "memories" / "USER.md").read_text(encoding="utf-8") == f"Kule, fondateur.{ENTRY_DELIMITER}Préfère le français."
    trop = client.put("/api/profiles/default/fichiers/utilisateur", json={"contenu": "x" * 5000})
    assert trop.status_code == 400 and "Trop long" in trop.json()["detail"]


def test_les_modeles_remplissent_les_fichiers_manquants_sans_jamais_ecraser(espace):
    from mbiling_cli import equipe
    from mbiling_cli.web_routers.accueil import reglage
    dossier = _agent(espace, "prospero", "Prospero", "Prospection")
    (dossier / "AGENTS.md").write_text("Mes règles à moi.\n", encoding="utf-8")
    (dossier / "SOUL.md").write_text("", encoding="utf-8")
    ecrites = equipe.assurer_fichiers("prospero", reglage(), organisation="Afrinum")
    assert sorted(ecrites) == ["ame", "identite"]
    assert (dossier / "AGENTS.md").read_text(encoding="utf-8") == "Mes règles à moi.\n"
    assert (dossier / "IDENTITY.md").read_text(encoding="utf-8") == "Tu es Prospero, Prospection. Tu rends compte à Alter.\n"
    assert (dossier / "SOUL.md").read_text(encoding="utf-8") == "Tu es Prospero.\n"
    assert equipe.assurer_fichiers("prospero", reglage()) == []


def test_routine_reguliere_devient_une_tache_planifiee_tenue_a_jour(client, espace):
    from mbiling_cli.web_server_cron import _call_cron_for_profile

    def routines():
        return [j for j in _call_cron_for_profile("default", "list_jobs", True) if j.get("mbiling_routine") == "routine"]

    client.put("/api/profiles/default/fichiers/routine", json={"contenu": "Regarde les tâches en retard."})
    assert routines() == []  # pas activée
    rep = client.put("/api/profiles/default/routines", json={"routine": {"actif": True, "frequence": "every 30m"}})
    assert rep.status_code == 200 and rep.json()["routine"] == {"actif": True, "frequence": "every 30m"}
    (tache,) = routines()
    assert tache["prompt"] == "Routine de Alter :\n\nRegarde les tâches en retard."

    client.put("/api/profiles/default/fichiers/routine", json={"contenu": "Nouvelle consigne."})
    (tache2,) = routines()
    assert tache2["id"] == tache["id"] and tache2["prompt"].endswith("Nouvelle consigne.")

    assert client.put("/api/profiles/default/routines", json={"routine": {"frequence": "in 5m"}}).status_code == 400
    client.put("/api/profiles/default/routines", json={"routine": {"actif": False}})
    assert routines() == []


def test_au_demarrage_pose_une_tache_unique_si_l_agent_l_a_demande(client, espace):
    from mbiling_cli import equipe_routines
    from mbiling_cli.web_server_cron import _call_cron_for_profile
    client.put("/api/profiles/default/fichiers/demarrage", json={"contenu": "Vérifie les tâches."})
    client.put("/api/profiles/default/routines", json={"demarrage": {"actif": True}})
    equipe_routines.au_demarrage_de_l_espace()
    equipe_routines.au_demarrage_de_l_espace()  # deux démarrages : toujours une seule tâche en attente
    taches = [j for j in _call_cron_for_profile("default", "list_jobs", True) if j.get("mbiling_routine") == "demarrage"]
    assert len(taches) == 1 and taches[0]["prompt"] == "Redémarrage :\n\nVérifie les tâches."
    # Les fichiers manquants de l'agent principal ont été écrits depuis les modèles.
    assert (espace / "IDENTITY.md").read_text(encoding="utf-8") == "Tu es Alter, CEO de Afrinum.\n"


def test_le_moteur_lit_identite_regles_outils_et_la_premiere_rencontre_une_seule_fois(espace):
    from agent import fichiers_agent as fa
    (espace / "IDENTITY.md").write_text("Je suis Alter.", encoding="utf-8")
    (espace / "BOOTSTRAP.md").write_text("Présente-toi.", encoding="utf-8")
    assert fa.lire_fichier(espace, "IDENTITY.md", "Identité", None) == "## Identité\n\nJe suis Alter."
    assert fa.lire_fichier(espace, "TOOLS.md", "Ses outils", None) is None
    assert "Présente-toi." in fa.premiere_rencontre(espace, None)
    assert fa.premiere_rencontre(espace, None) is None  # déjà faite

    # Règles de travail : pas deux fois quand le dossier de travail est le dossier de l'agent.
    (espace / "AGENTS.md").write_text("Règles.", encoding="utf-8")
    assert fa.regles_chargees_par_le_projet(espace, str(espace), False) is True
    assert fa.regles_chargees_par_le_projet(espace, str(espace.parent), False) is False


def test_le_prompt_systeme_contient_les_fichiers_de_l_agent(espace, monkeypatch):
    from types import SimpleNamespace
    from agent import system_prompt
    (espace / "SOUL.md").write_text("Âme d'Alter.", encoding="utf-8")
    (espace / "IDENTITY.md").write_text("Identité d'Alter.", encoding="utf-8")
    (espace / "TOOLS.md").write_text("Outils d'Alter.", encoding="utf-8")
    monkeypatch.setattr(system_prompt, "_agent_home", lambda agent: espace)
    agent = SimpleNamespace(load_soul_identity=True, skip_context_files=True, platform="cron")
    parts, soul = system_prompt._identity_parts(agent, None)
    texte = "\n".join(parts)
    assert soul is True
    assert texte.index("Identité d'Alter.") < texte.index("Âme d'Alter.") < texte.index("Outils d'Alter.")


def test_ajouter_un_agent_dans_l_equipe_lui_donne_ses_fichiers_et_son_responsable(client, espace):
    (espace / "SOUL.md").write_text("Âme de l'agent principal.", encoding="utf-8")
    rep = client.post("/api/equipe/agents", json={"nom": "Prospère", "role": "Prospection"})
    assert rep.status_code == 200, rep.text
    agent = rep.json()["agent"]
    assert agent == "prospere"
    dossier = espace / "profiles" / agent
    # Sa propre personnalité (modèle « membre »), pas celle de l'agent principal.
    assert (dossier / "SOUL.md").read_text(encoding="utf-8") == "Tu es Prospère.\n"
    assert (dossier / "IDENTITY.md").read_text(encoding="utf-8") == "Tu es Prospère, Prospection. Tu rends compte à Alter.\n"
    chefs = {a["agent"]: a["responsable"] for a in client.get("/api/equipe").json()["agents"]}
    assert chefs[agent] == "default"
    # Même nom : un identifiant distinct ; responsable inconnu : refusé.
    assert client.post("/api/equipe/agents", json={"nom": "Prospère", "role": "Bis"}).json()["agent"] == "prospere-2"
    assert client.post("/api/equipe/agents", json={"nom": "X", "role": "Y", "responsable": "absent"}).status_code == 404
