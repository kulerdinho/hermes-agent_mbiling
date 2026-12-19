"""Mbiling Projets : catalogue, projet, rôles, cahier des charges vivant, amendements, garde-fous, registre."""

from __future__ import annotations

import argparse
import json
from pathlib import Path

import pytest

from mbiling_cli.projets import amendements, charte, garde_fous, registre, stockage
from mbiling_cli.projets.catalogue import CatalogueError, charger_depart, construire
from mbiling_cli.projets.stockage import ProjetError


@pytest.fixture
def cat():
    return construire(None)


@pytest.fixture
def conn(tmp_path: Path):
    connexion = stockage.ouvrir(tmp_path / "projets.db")
    yield connexion
    connexion.close()


def _projet_it(conn, cat) -> str:
    projet_id = stockage.creer_projet(
        conn, cat, nom="Application de réservation", gabarit_id="dev_logiciel", auteur="kule",
        objectif="Livrer l'application de réservation", client="Hôtel Lumière", responsable="kule",
        date_debut="2027-01-05", date_fin="2027-03-31")
    for agent, role in (("consultant", "consultant_besoins"), ("dev", "developpeur"), ("qa", "testeur"),
                        ("ops", "admin_sys_reseau"), ("pilote", "chef_projet")):
        stockage.ajouter_membre(conn, cat, projet_id, membre_id=agent, nature="agent", role_id=role, auteur="kule")
    stockage.ajouter_membre(conn, cat, projet_id, membre_id="awa", nature="humain", role_id="client", auteur="kule")
    stockage.ajouter_membre(conn, cat, projet_id, membre_id="paul", nature="humain", role_id="observateur",
                            auteur="kule")
    version = stockage.creer_version(conn, projet_id, [
        {"numero": "E1", "titre": "Réserver une chambre", "criteres": "réservation confirmée par courriel"},
        {"numero": "E2", "titre": "Payer en ligne", "criteres": "paiement mobile money"},
        {"numero": "E3", "titre": "Programme de fidélité"},
    ], auteur="consultant")
    stockage.decider_version(conn, projet_id, version, accepte=True, par="awa")
    return projet_id


# ------------------------------------------------------------------------------------------- catalogue

def test_catalogue_de_depart_couvre_les_projets_de_reference(cat):
    gabarits = {g["id"] for g in cat.liste("gabarits")}
    assert {"dev_logiciel", "infra_bancaire", "cabinet_avocats", "administration_bdd", "etats_financiers",
            "implementation_erp", "projet_libre"} <= gabarits
    assert {t["id"] for t in cat.liste("types_groupe")} >= {"discussion", "projet", "reunion", "revue", "crise"}
    assert cat.niveau_maximal() == 4


def test_un_nouveau_type_de_projet_s_ajoute_sans_code(cat):
    surcharge = {
        "roles": [{"id": "community_manager", "nom": "Community manager", "mission": "Animer les réseaux",
                   "niveau_action": 1}],
        "gabarits": [{"id": "marketing", "nom": "Campagne marketing", "roles": ["community_manager", "chef_projet"],
                      "types_groupe": ["projet"], "actions_validation": [{"motif": "Publication", "motifs": ["publi"]}]},
                     {"id": "projet_libre", "retire": True}],
        "methode_commune": ["Une seule règle."],
    }
    nouveau = construire(surcharge)
    assert nouveau.gabarit("marketing")["roles"] == ["community_manager", "chef_projet"]
    assert "projet_libre" not in {g["id"] for g in nouveau.liste("gabarits")}
    assert nouveau.textes("methode_commune") == ["Une seule règle."]
    assert {g["id"] for g in cat.liste("gabarits")} >= {"projet_libre"}  # le départ n'est pas modifié


def test_un_catalogue_incoherent_est_refuse():
    with pytest.raises(CatalogueError, match="rôles inconnus"):
        construire({"gabarits": [{"id": "x", "nom": "X", "roles": ["inexistant"]}]})
    with pytest.raises(CatalogueError, match="motif illisible"):
        construire({"gabarits": [{"id": "y", "nom": "Y", "actions_validation": [{"motifs": ["("]}]}]})


def test_une_surcharge_invalide_garde_le_catalogue_de_depart(monkeypatch):
    from mbiling_cli.projets import catalogue as module

    monkeypatch.setattr(module, "_surcharge_configuree", lambda: {"gabarits": [{"id": "z", "roles": ["?"]}]})
    assert {g["id"] for g in module.charger_catalogue().liste("gabarits")} == {
        g["id"] for g in charger_depart()["gabarits"]}


# --------------------------------------------------------------------------------------- projet et rôles

def test_un_agent_tient_des_roles_differents_selon_le_projet(conn, cat):
    a = _projet_it(conn, cat)
    b = stockage.creer_projet(conn, cat, nom="ERP Sodeco", gabarit_id="implementation_erp", auteur="kule")
    stockage.ajouter_membre(conn, cat, b, membre_id="qa", nature="agent", role_id="formateur", auteur="kule")

    projets = {p["id"]: p for p in stockage.projets_de_membre(conn, "qa")}
    assert [r["role_id"] for r in projets[a]["roles"]] == ["testeur"]
    assert [r["role_id"] for r in projets[b]["roles"]] == ["formateur"]
    assert [j["nom"] for j in stockage.jalons(conn, b)][:2] == ["Cadrage", "Conception"]


def test_le_gabarit_est_copie_dans_le_projet(conn, cat):
    projet_id = _projet_it(conn, cat)
    assert stockage.projet(conn, projet_id)["gabarit"]["id"] == "dev_logiciel"
    with pytest.raises(ProjetError, match="inconnu"):
        stockage.creer_projet(conn, cat, nom="?", gabarit_id="inexistant", auteur="kule")


def test_un_projet_confidentiel_n_est_visible_que_de_ses_membres(conn, cat):
    secret = stockage.creer_projet(conn, cat, nom="Dossier Diallo", gabarit_id="cabinet_avocats", auteur="kule")
    assert stockage.projet(conn, secret)["confidentiel"]  # le gabarit recommande l'étanchéité
    stockage.ajouter_membre(conn, cat, secret, membre_id="maitre", nature="humain", role_id="responsable",
                            auteur="kule")
    assert [p["id"] for p in stockage.lister_projets(conn, visible_pour="maitre")] == [secret]
    assert stockage.lister_projets(conn, visible_pour="stagiaire") == []


def test_le_role_doit_exister(conn, cat):
    projet_id = _projet_it(conn, cat)
    with pytest.raises(ProjetError):
        stockage.ajouter_membre(conn, cat, projet_id, membre_id="x", nature="agent", role_id="astronaute",
                                auteur="kule")


# ---------------------------------------------------------------------------------- amendement complet

class _Tableau:
    def __init__(self):
        self.appels: list[tuple] = []
        self.compteur = 0

    def _nouvelle(self) -> str:
        self.compteur += 1
        return f"t-new-{self.compteur}"

    def creer(self, *, titre, corps, role_id):
        self.appels.append(("creer", titre, role_id))
        return self._nouvelle()

    def modifier(self, tache_id, note):
        self.appels.append(("modifier", tache_id))

    def annuler(self, tache_id, note):
        self.appels.append(("annuler", tache_id))

    def prevenir(self, tache_id, note):
        self.appels.append(("prevenir", tache_id))

    def creer_evolution(self, tache_id, *, titre, corps):
        self.appels.append(("creer_evolution", tache_id))
        assert "non-régression" in corps
        return self._nouvelle()


def test_le_client_change_d_avis_sans_casser_le_travail_valide(conn, cat):
    projet_id = _projet_it(conn, cat)
    for tache, numero in (("t1", "E1"), ("t2", "E2"), ("t3", "E3")):
        stockage.lier_tache(conn, projet_id, tache, [numero], auteur="pilote", role_id="developpeur")
    stockage.enregistrer_revue(conn, projet_id, "t1", relecteur="qa", verdict="conforme")
    stockage.valider_livrable(conn, cat, projet_id, "t1", par="kule")
    statuts = {"t1": "done", "t2": "running", "t3": "todo"}

    amd = amendements.deposer(conn, cat, projet_id, texte="Plus de fidélité ; paiement par carte aussi ; "
                              "confirmation par SMS ; ajouter l'export PDF", auteur="awa", nouvelle_date_fin="2027-04-15")
    analyse = amendements.proposer_changements(conn, amd, [
        {"action": "modifier", "numero": "E1", "criteres": "confirmation par SMS"},
        {"action": "modifier", "numero": "E2", "criteres": "mobile money et carte"},
        {"action": "abandonner", "numero": "E3"},
        {"action": "ajouter", "numero": "E4", "titre": "Exporter les réservations en PDF"},
    ], auteur="pilote", statuts_taches=statuts)

    assert analyse["difference"] == {"ajoutees": ["E4"], "modifiees": ["E1", "E2"], "abandonnees": ["E3"]}
    assert {op["op"]: op["tache_id"] for op in analyse["plan"]} == {
        "creer": "", "creer_evolution": "t1", "prevenir": "t2", "annuler": "t3"}
    assert stockage.version_en_vigueur(conn, projet_id) == 1  # rien ne change avant la décision

    with pytest.raises(ProjetError):
        amendements.decider(conn, cat, amd, accepte=True, par="paul")  # un observateur ne décide pas
    amendements.decider(conn, cat, amd, accepte=True, par="awa")
    assert stockage.version_en_vigueur(conn, projet_id) == 2
    assert stockage.projet(conn, projet_id)["date_fin"] == "2027-04-15"
    assert [v["statut"] for v in stockage.versions(conn, projet_id)] == ["remplacee", "en_vigueur"]

    tableau = _Tableau()
    bilan = amendements.appliquer_plan(conn, amd, tableau, auteur="pilote")
    assert not bilan.erreurs
    assert ("creer_evolution", "t1") in tableau.appels and ("modifier", "t1") not in tableau.appels
    assert ("prevenir", "t2") in tableau.appels and ("annuler", "t3") in tableau.appels
    assert any(a[0] == "creer" and a[2] == "chef_projet" for a in tableau.appels)
    liees = {t["tache_id"]: t["numeros"] for t in stockage.taches(conn, projet_id)}
    assert liees["t-new-1"] == ["E4"] and liees["t-new-2"] == ["E1"]
    assert stockage.tache_verrouillee(conn, projet_id, "t1")
    actions = [j["action"] for j in stockage.lire_journal(conn, projet_id)]
    assert {"amendement_depose", "amendement_analyse", "amendement_accepte", "amendement_applique",
            "date_fin_changee"} <= set(actions)


def test_un_amendement_refuse_ne_change_rien(conn, cat):
    projet_id = _projet_it(conn, cat)
    amd = amendements.deposer(conn, cat, projet_id, texte="Tout refaire en bleu", auteur="awa")
    amendements.proposer_changements(conn, amd, [{"action": "abandonner", "numero": "E1"}], auteur="pilote",
                                     statuts_taches={})
    amendements.decider(conn, cat, amd, accepte=False, par="awa", motif="hors budget")
    assert stockage.version_en_vigueur(conn, projet_id) == 1
    assert [e["numero"] for e in stockage.exigences(conn, projet_id)] == ["E1", "E2", "E3"]
    with pytest.raises(ProjetError):
        amendements.appliquer_plan(conn, amd, _Tableau(), auteur="pilote")


def test_seul_un_role_qui_amende_peut_deposer(conn, cat):
    projet_id = _projet_it(conn, cat)
    with pytest.raises(ProjetError, match="amender"):
        amendements.deposer(conn, cat, projet_id, texte="x", auteur="paul")


# ------------------------------------------------------------------------------------------- garde-fous

def test_le_dba_assistant_ne_casse_jamais_une_base(cat):
    gabarit = cat.gabarit("administration_bdd")
    assert garde_fous.evaluer(cat, gabarit, 1, "SELECT count(*) FROM clients", cible="lecture").decision == "autorise"
    assert garde_fous.evaluer(cat, gabarit, 1, "DROP TABLE clients").decision == "refuse"
    assert garde_fous.evaluer(cat, gabarit, 1, "script de retour arrière", cible="brouillon").decision == "autorise"
    assert garde_fous.evaluer(cat, gabarit, 3, "DROP TABLE clients").decision == "validation"
    autonome = garde_fous.evaluer(cat, gabarit, 4, "DELETE FROM sessions WHERE age > 90")
    assert autonome.decision == "validation" and "Suppression" in autonome.motif
    assert garde_fous.evaluer(cat, gabarit, 4, "SELECT 1").decision == "autorise"
    assert garde_fous.evaluer(cat, gabarit, 0, "brouillon", cible="brouillon").decision == "refuse"


def test_un_livrable_valide_ne_se_modifie_pas(cat):
    verdict = garde_fous.evaluer(cat, cat.gabarit("dev_logiciel"), 4, "modifier le module", livrable_verrouille=True)
    assert verdict.decision == "refuse" and "évolution" in verdict.motif


def test_la_banque_valide_toute_regle_de_pare_feu(cat):
    verdict = garde_fous.evaluer(cat, cat.gabarit("infra_bancaire"), 4, "iptables -A INPUT -p tcp --dport 22 -j ACCEPT")
    assert verdict.decision == "validation"


# --------------------------------------------------------------------------------------------- registre

def test_les_messages_types_alimentent_le_registre(cat):
    entrees = registre.lire_message(
        "Bonjour. [DÉCISION] On garde PostgreSQL 16.\n[Action] @dev migrer le schéma avant 2026-12-20\n"
        "[PROPOSITION] index partiel\n[RISQUE] la sauvegarde n'est pas testée", cat)
    assert [(e.type, e.responsable, e.echeance) for e in entrees] == [
        ("decision", "", ""), ("action", "dev", "2026-12-20"), ("risque", "", "")]
    assert entrees[0].texte == "On garde PostgreSQL 16."


# ----------------------------------------------------------------------------------- carnet et travail

def test_le_carnet_resume_le_projet_pour_les_agents(conn, cat):
    projet_id = _projet_it(conn, cat)
    stockage.ajouter_au_registre(conn, projet_id, type="action", texte="Maquettes", responsable="dev",
                                 echeance="2027-01-20", event_id="e1")
    texte = charte.carnet(conn, projet_id)
    assert "Application de réservation" in texte and "Hôtel Lumière" in texte
    assert "version 1 (3 exigences)" in texte and "E2 Payer en ligne" in texte
    assert "Actions ouvertes" in texte and "@dev" in texte
    travail = charte.mon_travail(conn, "dev")
    assert travail[0]["actions"][0]["texte"] == "Maquettes"


def test_fiche_de_role_avec_niveau_et_actions_a_valider(cat):
    fiche = charte.fiche_role(cat, cat.gabarit("administration_bdd"), "dba_assistant", None, animateur=True)
    assert fiche.startswith("DBA assistant")
    assert "Ton niveau d'action : 1. Proposer" in fiche
    assert "Suppression ou vidage" in fiche and "Tu es l'animateur" in fiche


# ---------------------------------------------------------------------------------------- ligne de commande

def test_la_ligne_de_commande(tmp_path, monkeypatch, capsys):
    from mbiling_cli.projets import commandes

    monkeypatch.setenv("MBILING_PROJETS_DB", str(tmp_path / "cli.db"))
    analyseur = argparse.ArgumentParser()
    commandes.ajouter_commandes(analyseur.add_subparsers(dest="commande"))

    def lancer(*mots):
        args = analyseur.parse_args(["projets", *mots])
        code = args.func(args)
        return code, capsys.readouterr()

    code, sortie = lancer("creer", "--nom", "Bilan 2026", "--gabarit", "etats_financiers", "--par", "kule",
                          "--champs", json.dumps({"exercice": "2026", "referentiel": "SYSCOHADA"}))
    assert code == 0
    projet_id = json.loads(sortie.out)["id"]
    assert lancer("membre", projet_id, "compta", "--role", "comptable", "--par", "kule")[0] == 0
    code, sortie = lancer("verifier", projet_id, "compta", "clôture de l'exercice")
    assert json.loads(sortie.out)["decision"] == "refuse"  # niveau 1 : proposer seulement
    code, sortie = lancer("carnet", projet_id)
    assert "Mission : Bilan 2026" in sortie.out and "Référentiel comptable : SYSCOHADA" in sortie.out
    code, sortie = lancer("membre", projet_id, "x", "--role", "pilote-de-ligne", "--par", "kule")
    assert code == 2 and "inconnu" in sortie.err
