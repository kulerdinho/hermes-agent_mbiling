"""Registre comptable inaltérable (1b.4) : chaîne d'empreintes, refus de toute retouche, idempotence
par référence, soldes, écran Management (écriture manuelle, droits, export CSV)."""
from __future__ import annotations

import sqlite3

import pytest

from mbiling_cloud.management.registre import ErreurRegistre, Registre
from tests.mbiling_cloud.test_management import csrf
from tests.mbiling_cloud.test_management_cellules import ecran, journal  # noqa: F401 — fixture


def test_le_registre_ne_se_retouche_pas(tmp_path):
    chemin = tmp_path / "registre.db"
    r = Registre(chemin)
    p = r.inscrire(organisation="org-a1", nature="paiement", qui="pawapay", source="pawapay", montant=5000,
                   devise="XOF", reference="dep-1", libelle="Abonnement Solo")
    # Une notification reçue deux fois ne compte qu'une fois.
    assert r.inscrire(organisation="org-a1", nature="paiement", qui="pawapay", source="pawapay", montant=5000,
                      devise="XOF", reference="dep-1")["id"] == p["id"]
    r.inscrire(organisation="org-a1", nature="recharge_credits", qui="x", source="management", credits=1000, libelle="geste")
    r.inscrire(organisation="org-a1", nature="debit_credits", qui="proxy", source="proxy-ia", credits=-120)
    r.inscrire(organisation="org-b2", nature="remboursement", qui="x", source="management", montant=-2000, devise="XOF")
    assert r.soldes() == {"org-a1": {"montants": {"XOF": 5000}, "credits": 880},
                          "org-b2": {"montants": {"XOF": -2000}, "credits": 0}}
    assert r.intact() and len(r.toutes()) == 4
    for mauvais in ({"nature": "paiement", "montant": -5, "devise": "XOF"}, {"nature": "paiement", "montant": 5, "devise": "xof"},
                    {"nature": "debit_credits", "credits": 5}, {"nature": "inconnue", "credits": 1},
                    {"nature": "correction"}, {"nature": "paiement", "montant": 5, "devise": "XOF", "credits": 3}):
        with pytest.raises(ErreurRegistre):
            r.inscrire(organisation="org-a1", qui="x", source="management", **mauvais)
    # Ni modification ni suppression par SQL ; une retouche forcée casse la chaîne.
    db = sqlite3.connect(chemin)
    for requete in ("UPDATE ecritures SET montant = 1", "DELETE FROM ecritures"):
        with pytest.raises(sqlite3.DatabaseError):
            db.execute(requete)
    db.execute("DROP TRIGGER ecritures_sans_modification")
    db.execute("UPDATE ecritures SET montant = 50 WHERE id = 1")
    db.commit()
    assert not Registre(chemin).intact()


def test_ecran_registre(ecran):
    ouvrir, _, base = ecran
    support = ouvrir(["management-support"])
    page = support.get("/management/registre")
    assert page.status_code == 200 and "Chaîne d'empreintes intacte" in page.text and "Écriture manuelle" not in page.text
    assert support.post("/management/registre", data={"csrf": csrf(page.text)}).status_code == 403
    assert ouvrir(["management-lecteur"]).get("/management/registre").status_code == 403

    client = ouvrir(["management-admin"])
    jeton = csrf(client.get("/management/registre").text)
    refus = client.post("/management/registre", data={"csrf": jeton, "organisation": "org-ab12cd34", "nature": "paiement",
                                                      "montant": "-3", "devise": "XOF", "libelle": "x"})
    assert refus.status_code == 400 and "mauvais signe" in refus.text
    sans_motif = client.post("/management/registre", data={"csrf": jeton, "organisation": "org-ab12cd34",
                                                           "nature": "paiement", "montant": "5000", "devise": "XOF"})
    assert sans_motif.status_code == 400 and "motif est obligatoire" in sans_motif.text
    ok = client.post("/management/registre", data={"csrf": jeton, "organisation": "org-ab12cd34", "nature": "paiement",
                                                   "montant": "5 000", "devise": "xof", "reference": "reçu 12",
                                                   "libelle": "Virement reçu"})
    assert ok.status_code == 200 and "Écriture n° 1 inscrite" in ok.text and "5000 XOF" in ok.text
    assert journal(base)[-1] == "écriture au registre"
    csv = client.get("/management/registre.csv")
    assert csv.status_code == 200 and "attachment" in csv.headers["content-disposition"]
    assert "org-ab12cd34;paiement;5000;XOF;0;management;reçu 12" in csv.text


def test_recus_et_mentions(ecran):
    """1b.8 : les paiements deviennent des reçus, lus par « Mon compte » avec le jeton du journal."""
    from tests.mbiling_cloud.test_management_cellules import MARIE
    ouvrir, _, base = ecran
    client = ouvrir(["management-admin"])
    jeton = csrf(client.get("/management/registre").text)
    for nature, montant in (("paiement", "5000"), ("recharge_credits", ""), ("remboursement", "-1000")):
        assert client.post("/management/registre", data={
            "csrf": jeton, "organisation": "org-test", "nature": nature, "montant": montant, "devise": "XOF",
            "credits": "100" if nature == "recharge_credits" else "", "libelle": f"motif {nature}"}).status_code == 200
    vide = client.post("/management/registre/facturation", data={"csrf": jeton, "emetteur": " "})
    assert vide.status_code == 400 and "émetteur" in vide.text
    ok = client.post("/management/registre/facturation", data={"csrf": jeton, "emetteur": "Mbiling SARL",
                                                               "adresse": "Libreville\r\nGabon", "identifiants": "RCCM 1"})
    assert ok.status_code == 200 and "Mentions des reçus enregistrées" in ok.text
    assert journal(base)[-1] == "mentions des reçus modifiées"

    assert client.get("/interne/recus", params={"utilisateur": MARIE}).status_code == 401
    rep = client.get("/interne/recus", params={"utilisateur": MARIE}, headers={"Authorization": "Bearer jeton-journal"})
    corps = rep.json()
    assert corps["organisation"] == {"alias": "org-test", "nom": "Organisation de test"}
    assert [(r["nature"], r["montant"]) for r in corps["recus"]] == [("remboursement", -1000), ("paiement", 5000)]
    assert corps["recus"][1]["numero"].startswith("R-") and corps["recus"][1]["numero"].endswith("-000001")
    assert corps["facturation"]["emetteur"] == "Mbiling SARL" and corps["facturation"]["adresse"] == "Libreville\nGabon"
    autre = client.get("/interne/recus", params={"utilisateur": "inconnu"}, headers={"Authorization": "Bearer jeton-journal"})
    assert autre.json()["organisation"] is None and autre.json()["recus"] == []
