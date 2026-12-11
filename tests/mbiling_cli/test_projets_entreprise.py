"""Mbiling Projets, entreprise d'agents : pilote automatique, portefeuille, charge, revue croisée, leçons apprises."""

from __future__ import annotations

from datetime import date
from pathlib import Path

import pytest

from gateway import hosted_room_context as context
from gateway import hosted_rooms
from mbiling_cli.projets import charte, pilote, stockage
from mbiling_cli.projets.catalogue import construire
from mbiling_cli.projets.stockage import ProjetError

ROOM_ID = "room-pilote"
MEMBERS = [{"member_id": f"member-{p}", "profile": p, "handle": p} for p in ("dev", "qa")]
JOUR = date(2027, 2, 1)


@pytest.fixture
def cat():
    return construire(None)


@pytest.fixture
def conn(tmp_path: Path):
    connexion = stockage.ouvrir(tmp_path / "projets.db")
    yield connexion
    connexion.close()


@pytest.fixture
def room_db(tmp_path: Path) -> Path:
    db = tmp_path / "state.db"
    hosted_rooms.create_room(db, room_id=ROOM_ID, name="Projet", members=MEMBERS,
                             authority_gateway_id=hosted_rooms.local_authority_gateway_id(), now=1)
    return db


def _projet(conn, cat, **valeurs) -> str:
    projet_id = stockage.creer_projet(conn, cat, nom="Portail Atlas", gabarit_id="dev_logiciel", auteur="kule",
                                      responsable="kule", client="Atlas SA", **valeurs)
    stockage.ajouter_membre(conn, cat, projet_id, membre_id="dev", nature="agent", role_id="developpeur", auteur="kule")
    stockage.ajouter_membre(conn, cat, projet_id, membre_id="qa", nature="agent", role_id="testeur", auteur="kule")
    stockage.modifier_projet(conn, projet_id, "kule", statut="en_cours")
    return projet_id


# ------------------------------------------------------------------------------------------------ santé

def test_la_sante_suit_les_dates_les_retards_et_les_blocages(conn, cat):
    projet_id = _projet(conn, cat, date_fin="2027-02-05")
    assert pilote.evaluer_sante(conn, cat, projet_id, aujourdhui=JOUR)["sante"] == "a_surveiller"  # fin proche

    for n in range(3):
        stockage.ajouter_au_registre(conn, projet_id, type="action", texte=f"Maquette {n}", responsable="dev",
                                     echeance="2027-01-20", event_id=f"e{n}")
        sante = pilote.evaluer_sante(conn, cat, projet_id, aujourdhui=JOUR)
        assert sante["sante"] == ("en_danger" if n == 2 else "a_surveiller")
    assert "3 action(s) en retard" in sante["raisons"]

    loin = _projet(conn, cat, date_fin="2027-12-31")
    assert pilote.evaluer_sante(conn, cat, loin, aujourdhui=JOUR)["sante"] == "bon"
    stockage.ajouter_au_registre(conn, loin, type="blocage", texte="Accès au serveur refusé", event_id="e2")
    assert pilote.evaluer_sante(conn, cat, loin, aujourdhui=JOUR)["sante"] == "en_danger"


def test_les_seuils_se_reglent_dans_le_catalogue(conn, cat):
    strict = construire({"pilotage": {"actions_retard_danger": 1, "jours_alerte_fin": 0, "blocages_danger": 1,
                                      "capacite_agent": 5}})
    projet_id = _projet(conn, cat, date_fin="2027-12-31")
    stockage.ajouter_au_registre(conn, projet_id, type="action", texte="x", echeance="2027-01-01", event_id="e")
    assert pilote.evaluer_sante(conn, cat, projet_id, aujourdhui=JOUR)["sante"] == "a_surveiller"
    assert pilote.evaluer_sante(conn, strict, projet_id, aujourdhui=JOUR)["sante"] == "en_danger"


# ----------------------------------------------------------------------------------------- pilote auto

def test_le_pilote_relance_les_retards_dans_le_groupe_et_tient_la_charte(conn, cat, room_db):
    projet_id = _projet(conn, cat, date_fin="2027-06-30")
    stockage.lier_groupe(conn, cat, projet_id, ROOM_ID, auteur="kule", animateur="dev")
    hosted_rooms.append_event(
        room_db, room_id=ROOM_ID, event_id="u1", kind="message.user", actor={"kind": "user", "id": "desktop"},
        payload={"text": "[ACTION] @qa écrire le plan de test pour 2027-01-25", "thread_id": "t1"},
        authority_gateway_id=hosted_rooms.local_authority_gateway_id(), authority_epoch=1)

    bilan = pilote.cycle(conn, cat, projet_id, aujourdhui=JOUR, room_db_path=room_db)
    assert bilan["groupes"][0]["inscrits"] == 1
    assert bilan["sante"]["sante"] == "a_surveiller" and stockage.projet(conn, projet_id)["sante"] == "a_surveiller"
    assert bilan["chartes_publiees"] == [ROOM_ID]
    assert context.room_context(room_db, room_id=ROOM_ID)["project_id"] == projet_id

    posts = [e for e in hosted_rooms.read_events(room_db, room_id=ROOM_ID)["events"]
             if e["actor"].get("id", "").startswith("cron:pilote-")]
    assert len(posts) == 1 and "@qa : écrire le plan de test" in posts[0]["payload"]["text"]

    # Même jour : rien n'est republié ni reposté ; la charte inchangée n'est pas réécrite.
    encore = pilote.cycle(conn, cat, projet_id, aujourdhui=JOUR, room_db_path=room_db)
    assert encore["chartes_publiees"] == []
    assert len([e for e in hosted_rooms.read_events(room_db, room_id=ROOM_ID)["events"]
                if e["actor"].get("id", "").startswith("cron:pilote-")]) == 1


def test_une_sante_posee_par_un_humain_n_est_pas_ecrasee(conn, cat):
    projet_id = _projet(conn, cat, date_fin="2026-01-01")
    stockage.modifier_projet(conn, projet_id, "kule", sante="bon")
    pilote.cycle(conn, cat, projet_id, aujourdhui=JOUR)
    assert stockage.projet(conn, projet_id)["sante"] == "bon"
    stockage.modifier_projet(conn, projet_id, "kule", sante="auto")
    pilote.cycle(conn, cat, projet_id, aujourdhui=JOUR)
    assert stockage.projet(conn, projet_id)["sante"] == "en_danger"


# --------------------------------------------------------------------------------- portefeuille, charge

def test_portefeuille_et_charge_des_agents(conn, cat):
    a = _projet(conn, cat, date_fin="2027-12-31")
    b = _projet(conn, cat, date_fin="2026-12-31")
    for n in range(4):
        stockage.ajouter_au_registre(conn, a, type="action", texte=f"tâche {n}", responsable="dev", event_id=f"a{n}")
    for n in range(3):
        stockage.ajouter_au_registre(conn, b, type="action", texte=f"tâche {n}", responsable="dev", event_id=f"b{n}")

    vue = pilote.portefeuille(conn, cat, aujourdhui=JOUR)
    par_id = {p["id"]: p for p in vue["projets"]}
    assert par_id[a]["sante_calculee"] == "bon" and par_id[b]["sante_calculee"] == "en_danger"

    charge = pilote.charge_agents(conn, cat)
    assert charge["dev"]["projets"] == 2 and charge["dev"]["travail_ouvert"] == 7
    assert charge["dev"]["surcharge"] and not charge["qa"]["surcharge"]


# --------------------------------------------------------------------------------------- revue croisée

def test_pas_de_livrable_valide_sans_revue_croisee_conforme(conn, cat):
    projet_id = _projet(conn, cat)
    stockage.lier_tache(conn, projet_id, "t1", ["E1"], auteur="kule", role_id="developpeur")
    with pytest.raises(ProjetError, match="revue croisée"):
        stockage.valider_livrable(conn, cat, projet_id, "t1", par="kule")
    with pytest.raises(ProjetError, match="autre rôle"):
        stockage.enregistrer_revue(conn, projet_id, "t1", relecteur="dev", verdict="conforme")
    stockage.enregistrer_revue(conn, projet_id, "t1", relecteur="qa", verdict="a_corriger", commentaire="cas limite")
    with pytest.raises(ProjetError):
        stockage.valider_livrable(conn, cat, projet_id, "t1", par="kule")
    stockage.enregistrer_revue(conn, projet_id, "t1", relecteur="qa", verdict="conforme")
    stockage.valider_livrable(conn, cat, projet_id, "t1", par="kule")
    assert stockage.tache_verrouillee(conn, projet_id, "t1")


# ---------------------------------------------------------------------------------- leçons apprises

def test_les_lecons_servent_aux_projets_suivants_sans_le_nom_du_client(conn, cat):
    ancien = _projet(conn, cat)
    stockage.ajouter_au_registre(conn, ancien, type="lecon", event_id="l1",
                                 texte="Chez Atlas SA, valider les maquettes avant de coder a évité deux semaines de reprise.")
    assert stockage.capitaliser_lecons(conn, ancien, par="kule") == {"lecons": 1, "en_attente": 0}

    nouveau = stockage.creer_projet(conn, cat, nom="Boutique Kivu", gabarit_id="dev_logiciel", auteur="kule")
    carnet = charte.carnet(conn, nouveau)
    assert "Leçons des projets précédents du même type" in carnet
    assert "valider les maquettes avant de coder" in carnet and "Atlas SA" not in carnet


def test_un_projet_confidentiel_verse_ses_lecons_en_attente(conn, cat):
    dossier = stockage.creer_projet(conn, cat, nom="Dossier Mbala", gabarit_id="cabinet_avocats", auteur="kule",
                                    responsable="kule")
    stockage.ajouter_au_registre(conn, dossier, type="lecon", texte="Vérifier la prescription dès la réception.",
                                 event_id="l1")
    assert stockage.capitaliser_lecons(conn, dossier, par="kule")["en_attente"] == 1
    assert stockage.lecons(conn, "cabinet_avocats") == []
    attente = stockage.lecons(conn, "cabinet_avocats", en_attente=True)
    stockage.valider_lecon(conn, attente[0]["id"])
    assert [l["texte"] for l in stockage.lecons(conn, "cabinet_avocats")] == ["Vérifier la prescription dès la réception."]


# --------------------------------------------------------------------------------- pilote planifié

def test_le_pilote_planifie_s_installe_une_fois_et_suit_le_catalogue(tmp_path, monkeypatch):
    from cron import jobs

    from mbiling_cli.projets import planification

    monkeypatch.setenv("MBILING_HOME", str(tmp_path / "home"))
    cat = construire(None)
    tache = planification.assurer(cat)
    assert tache and tache["no_agent"] and tache["script"] == planification.NOM_SCRIPT
    assert (tmp_path / "home" / "scripts" / planification.NOM_SCRIPT).read_text(encoding="utf-8") == planification.SCRIPT
    assert planification.assurer(cat)["id"] == tache["id"]
    assert [j["name"] for j in jobs.list_jobs(include_disabled=True)] == [planification.NOM_TACHE]

    autre = planification.installer(cat, horaire="30 6 * * 1-5")
    assert autre["id"] == tache["id"] and "30 6" in str(autre["schedule"])
    assert planification.retirer() and jobs.list_jobs(include_disabled=True) == []

    assert planification.assurer(construire({"pilote_auto": {"actif": False}})) is None
    assert jobs.list_jobs(include_disabled=True) == []

    # Réglage de la Console : seul l'horaire est imposé, le pilote se met à l'heure et reste actif.
    console = construire({"pilote_auto": {"horaire": "0 7 * * 1-5"}})
    assert "1-5" in str(planification.assurer(console)["schedule"])
    assert construire({"pilotage": {"capacite_agent": 9}}).donnees["pilotage"]["blocages_danger"] == 1


def test_le_script_planifie_pilote_les_projets_en_cours(conn, cat, room_db, tmp_path, monkeypatch, capsys):
    import runpy

    from mbiling_cli.projets import planification

    projet_id = _projet(conn, cat, date_fin="2020-01-01")
    stockage.lier_groupe(conn, cat, projet_id, ROOM_ID, auteur="kule")
    chemin_db = conn.execute("PRAGMA database_list").fetchone()[2]
    monkeypatch.setenv("MBILING_PROJETS_DB", chemin_db)
    monkeypatch.setattr(hosted_rooms, "default_db_path", lambda: room_db)
    script = tmp_path / planification.NOM_SCRIPT
    script.write_text(planification.SCRIPT, encoding="utf-8")
    runpy.run_path(str(script), run_name="__main__")
    assert capsys.readouterr().out == ""  # rien à signaler : exécution silencieuse
    assert stockage.projet(conn, projet_id)["sante"] == "en_danger"
    assert context.room_context(room_db, room_id=ROOM_ID)["project_id"] == projet_id


# ------------------------------------------------------------------------------------------ documents

def test_un_agent_lit_un_document_par_morceaux_et_un_gros_fichier_est_refuse(conn, cat):
    from mbiling_cli.projets import documents

    projet_id = _projet(conn, cat)
    texte = "ligne de contrat\n" * 3000
    doc = documents.ajouter(conn, cat, projet_id, nom="../../contrat.txt", donnees=texte.encode(), auteur="kule")
    assert doc["nom"] == "contrat.txt" and documents.chemin(conn, doc["id"]).is_file()
    premier = documents.lire(conn, doc["id"], longueur=1000)
    assert len(premier["texte"]) == 1000 and premier["suite"] == 1000
    dernier = documents.lire(conn, doc["id"], debut=premier["total"] - 10)
    assert dernier["suite"] is None

    petit = construire({"documents": {"taille_max_mo": 0}})
    with pytest.raises(ProjetError, match="trop gros"):
        documents.ajouter(conn, petit, projet_id, nom="gros.txt", donnees=b"x", auteur="kule")
