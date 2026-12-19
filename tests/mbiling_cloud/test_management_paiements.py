"""Cœur de paiement (1b.3) : intentions, inscription unique au registre, prolongation de l'abonnement,
annulation du renouvellement, rapprochement, remboursement, routes internes de « Mon compte »."""
from __future__ import annotations

import pytest

from mbiling_cloud import abonnements as ab
from mbiling_cloud.management.paiements import (ErreurPaiement, FournisseurEssai, Paiements, montant_lisible,
                                                montant_mineur)
from mbiling_cloud.management.registre import Registre
from tests.mbiling_cloud.test_management import csrf
from tests.mbiling_cloud.test_management_abonnements import ecran  # noqa: F401  (fixture)

J = ab.JOUR
INTERNE = {"Authorization": "Bearer jeton-journal"}
PAUL = "inconnu"  # membre de org-ab12cd34 seulement, dans le faux orchestrateur


class FournisseurLent(FournisseurEssai):
    """Comme un vrai fournisseur : le paiement reste en attente jusqu'à la notification."""
    nom, libelle = "lent", "Lent"

    def __init__(self) -> None:
        self.reponse = "en_attente"

    def demander(self, intention, retour):
        return {"statut": "en_attente", "reference_fournisseur": "ext-1", "redirection": "https://payer.exemple/x"}

    def lire_notification(self, corps, entetes):
        if entetes.get("signature") != "bonne":
            return None
        intention, statut = corps.decode().split(":")
        return {"intention": intention, "statut": statut}

    def etat(self, intention):
        return self.reponse


@pytest.fixture
def coeur(tmp_path):
    prolongations = []
    p = Paiements(tmp_path / "p.db", Registre(tmp_path / "r.db"), {"essai": FournisseurEssai(), "lent": FournisseurLent()},
                  lambda alias, jours, qui: prolongations.append((alias, jours)))
    return p, prolongations


def payer(p, fournisseur="essai"):
    return p.payer(organisation="org-ab12cd34", qui="marie@exemple.test", plan="solo", montant=5000, devise="XOF",
                   jours=30, fournisseur=fournisseur, retour="https://exemple.test/compte/abonnement")


def test_montants():
    assert montant_mineur(5000, "xof") == 5000 and montant_mineur(9.99, "EUR") == 999
    assert montant_lisible(150000, "XOF") == "150 000 XOF" and montant_lisible(999, "EUR") == "9,99 EUR"


def test_un_paiement_reussi_est_inscrit_une_fois_et_prolonge(coeur):
    p, prolongations = coeur
    intention = payer(p)
    assert intention["statut"] == "reussi" and intention["redirection"] is None
    assert prolongations == [("org-ab12cd34", 30)]
    # Une seconde conclusion (notification en double) ne compte pas double.
    p.conclure(intention["id"], "reussi", qui="x")
    paiements = [e for e in p.registre.ecritures("org-ab12cd34") if e["nature"] == "paiement"]
    assert len(paiements) == 1 and paiements[0]["montant"] == 5000 and prolongations == [("org-ab12cd34", 30)]
    with pytest.raises(ErreurPaiement):
        payer(p, "inconnu")


def test_notification_signee_et_rapprochement(coeur):
    p, prolongations = coeur
    a = payer(p, "lent")
    assert a["statut"] == "en_attente" and a["redirection"] == "https://payer.exemple/x"
    assert p.notification("lent", f"{a['id']}:reussi".encode(), {"signature": "fausse"}) is None
    assert p.notification("lent", f"{a['id']}:reussi".encode(), {"signature": "bonne"})["statut"] == "reussi"
    b = payer(p, "lent")
    assert p.rapprocher(15, maintenant=b["creee"] + 60) == 0          # trop tôt
    p.fournisseurs["lent"].reponse = "echoue"
    assert p.rapprocher(15, maintenant=b["creee"] + 16 * 60) == 1
    assert p.intention(b["id"])["statut"] == "echoue" and len(prolongations) == 1


def test_remboursement(coeur):
    p, _ = coeur
    a = payer(p)
    with pytest.raises(ErreurPaiement):
        p.rembourser(a["id"], 6000, "admin")
    assert p.rembourser(a["id"], 2000, "admin")["statut"] == "rembourse"
    assert sum(e["montant"] for e in p.registre.ecritures("org-ab12cd34")) == 3000
    with pytest.raises(ErreurPaiement):
        p.rembourser(a["id"], None, "admin")


def test_prolonger_et_annuler_le_renouvellement():
    R = {"essai_jours": 14, "rappel_jours": 3, "grace_jours": 7, "suspension_jours": 30}
    actif = ab.prolonger({"etat": "essai", "echeance": 5 * J}, 30, 2 * J)
    assert actif == {"etat": "actif", "depuis": 2 * J, "echeance": 32 * J}
    assert ab.prolonger(actif, 30, 10 * J)["echeance"] == 62 * J           # payer en avance ne fait rien perdre
    assert ab.prolonger({"etat": "suspendu", "echeance": 99 * J}, 30, 10 * J)["echeance"] == 40 * J
    assert ab.avancer({**actif, "annule": True}, R, 32 * J) == {"etat": "resilie", "depuis": 32 * J, "echeance": None}
    assert "annule" not in ab.prolonger({**actif, "annule": True}, 30, 10 * J)


def test_parcours_mon_compte_et_management(ecran):  # noqa: F811
    ouvrir, orch, _, _ = ecran
    client, app = ouvrir(["management-admin"])
    # Paiement en ligne fermé par défaut, et aucun plan n'a de prix.
    rep = client.get("/interne/abonnement", params={"utilisateur": PAUL}, headers=INTERNE)
    assert rep.status_code == 200 and rep.json()["ouvert"] is False
    assert client.get("/interne/abonnement", params={"utilisateur": PAUL}).status_code == 401
    # Un prix sur le plan Solo, et le fournisseur d'essai ouvert dans Management.
    plans = app.state.stockage.lire("plans")
    plans["plans"]["solo"]["commercial"] = {"prix": 5000, "devise": "XOF", "ordre": 1}
    app.state.stockage.ecrire("plans", plans, "test")
    jeton = csrf(client.get("/management/paiements").text)
    assert client.post("/management/paiements/reglages", data={"csrf": jeton, "fournisseur": "essai",
                                                               "periode_jours": "31", "attente_minutes": "15"}).status_code == 200
    app.state.tourner_abonnements(0.0)  # ouvre l'abonnement à l'essai de chaque organisation
    donnees = client.get("/interne/abonnement", params={"utilisateur": PAUL}, headers=INTERNE).json()
    assert donnees["organisation"]["alias"] == "org-ab12cd34" and donnees["ouvert"] is True
    assert donnees["plans"] == [{"id": "solo", "libelle": "Solo", "montant": 5000, "devise": "XOF", "prix": "5 000 XOF",
                                 "periode": "", "jours": 31, "ordre": 1}]
    assert client.post("/interne/paiements", json={"utilisateur": PAUL, "plan": "inconnu"},
                       headers=INTERNE).status_code == 400
    rep = client.post("/interne/paiements", json={"utilisateur": PAUL, "email": "marie@exemple.test", "plan": "solo"},
                      headers=INTERNE)
    assert rep.status_code == 200 and rep.json()["statut"] == "reussi"
    etat = app.state.etats_abonnement()["org-ab12cd34"]
    assert etat["etat"] == "actif" and orch.abonnements["org-ab12cd34"]["etat"] == "actif"
    # Annuler puis rétablir le renouvellement.
    rep = client.post("/interne/abonnement/annuler", json={"utilisateur": PAUL, "annule": True}, headers=INTERNE)
    assert rep.json()["abonnement"]["annule"] is True
    # Le paiement est visible et remboursable dans Management.
    page = client.get("/management/paiements").text
    assert "5 000 XOF" in page and "Rembourser" in page
    ident = app.state.paiements.intentions("org-ab12cd34")[0]["id"]
    rep = client.post(f"/management/paiements/{ident}/rembourser", data={"csrf": jeton, "montant": "1000"})
    assert rep.status_code == 200 and "Remboursement inscrit" in rep.text
    assert sum(e["montant"] for e in app.state.registre.ecritures("org-ab12cd34")) == 4000
    # Une notification d'un fournisseur inconnu est refusée.
    assert client.post("/management/paiements/notification/inconnu", content=b"{}").status_code == 404
