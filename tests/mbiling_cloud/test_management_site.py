"""Management, écran « Site public » et données publiques du site (/management/public/site.json) :
seuls les plans visibles sortent, avec leur présentation commerciale réglée dans l'écran Plans."""
from __future__ import annotations

from fastapi.testclient import TestClient

from tests.mbiling_cloud.test_management import csrf
from tests.mbiling_cloud.test_management_cellules import ecran, journal  # noqa: F401 — fixture

FORMULAIRE_SOLO = {"libelle": "Solo", "d:etapes_max": "150", "d:memoire_agent": "oui", "d:messageries": "oui",
                   "c:presence": "1", "c:visible": "oui", "c:ordre": "2", "c:prix": "15 000", "c:devise": "xof",
                   "c:periode": "mois", "c:accroche": "Pour l'indépendant.", "c:points": "Un agent\n\nSa mémoire\n",
                   "c:vedette": "oui", "c:ruban": "Le plus choisi", "c:bouton": "Choisir Solo"}


def publiques(client):
    anonyme = TestClient(client.app, base_url="https://exemple.test")
    rep = anonyme.get("/management/public/site.json")
    assert rep.status_code == 200
    return rep.json()


def plan(donnees, ident):
    return next((p for p in donnees["plans"] if p["id"] == ident), None)


def test_les_plans_de_depart_sortent_sans_prix_invente(ecran):
    ouvrir, _, _ = ecran
    donnees = publiques(ouvrir(["management-admin"]))
    # Essai, Solo et Équipe ont une présentation par défaut ; aucun prix tant que Management n'en fixe pas.
    assert [p["id"] for p in donnees["plans"]] == ["essai", "solo", "equipe"]
    assert all(not p["commercial"].get("prix") for p in donnees["plans"])
    assert {e["cle"] for e in donnees["catalogue"]} >= {"credits_ia_mois", "messageries"}
    # Droits techniques (extensions des cellules) : pas sur le site public.
    assert not {e["cle"] for e in donnees["catalogue"]} & {"extensions_depart", "extensions_permises"}
    assert all("extensions_depart" not in p["droits"] for p in donnees["plans"])
    assert donnees["catalogue"][0]["libelle_site"]
    assert donnees["site"] == {"lien_connexion": "/auth/login?provider=self-hosted",
                               "windows_systeme": "Windows 10 ou 11, 64 bits",
                               "mac_systeme": "macOS 13 ou plus récent, puce Apple ou Intel",
                               "linux_systeme": "Ubuntu, Debian, Fedora… 64 bits",
                               "android_systeme": "Android 7 ou plus récent", "inscription_ouverte": False}


def test_un_plan_visible_sort_avec_son_prix(ecran):
    ouvrir, _, base = ecran
    client = ouvrir(["management-admin"])
    jeton = csrf(client.get("/management/plans").text)
    assert client.post("/management/plans/solo", data={"csrf": jeton, **FORMULAIRE_SOLO}).status_code == 200
    page = client.get("/management/plans").text
    assert "Choisir Solo" in page and "Le plus choisi" in page

    donnees = publiques(client)
    solo = plan(donnees, "solo")
    assert solo["commercial"] == {"vedette": True, "ordre": 2, "prix": 15000, "devise": "XOF", "prix_texte": "",
                                  "periode": "mois", "accroche": "Pour l'indépendant.", "ruban": "Le plus choisi",
                                  "bouton": "Choisir Solo", "points": ["Un agent", "Sa mémoire"]}
    assert solo["droits"]["etapes_max"] == 150 and solo["droits"]["messageries"] is True
    assert "organisations" not in donnees and "defaut" not in donnees

    # Un enregistrement sans la partie « site public » (ancien formulaire) la garde intacte.
    client.post("/management/plans/solo", data={"csrf": jeton, "libelle": "Solo", "d:etapes_max": "160"})
    assert plan(publiques(client), "solo")["commercial"]["prix"] == 15000
    # Masqué : il disparaît du site.
    client.post("/management/plans/solo", data={"csrf": jeton, **FORMULAIRE_SOLO, "c:visible": "non"})
    assert plan(publiques(client), "solo") is None
    assert journal(base)[-1] == "plan modifié"


def test_prix_et_devise_invalides_refuses(ecran):
    ouvrir, _, _ = ecran
    client = ouvrir(["management-admin"])
    jeton = csrf(client.get("/management/plans").text)
    rep = client.post("/management/plans/solo", data={"csrf": jeton, **FORMULAIRE_SOLO, "c:prix": "-3", "c:devise": "FRANC"})
    assert rep.status_code == 400 and "nombre positif" in rep.text and "3 lettres" in rep.text
    assert not plan(publiques(client), "solo")["commercial"].get("prix")  # rien n'a été enregistré


def test_ecran_site_public(ecran):
    ouvrir, _, base = ecran
    support = ouvrir(["management-support"]).get("/management/site")
    assert support.status_code == 200 and "Enregistrer" not in support.text
    assert ouvrir(["management-lecteur"]).get("/management/site").status_code == 403

    client = ouvrir(["management-admin"])
    jeton = csrf(client.get("/management/site").text)
    mauvais = client.post("/management/site", data={"csrf": jeton, "contact_email": "pas-une-adresse",
                                                     "windows_url": "http://exemple.test/x.exe",
                                                     "reseaux": "LinkedIn sans lien"})
    assert mauvais.status_code == 400
    assert "adresse email invalide" in mauvais.text and "https://" in mauvais.text and "Nom | https://" in mauvais.text

    ok = client.post("/management/site", data={
        "csrf": jeton, "contact_email": "contact@exemple.test", "lien_connexion": "/auth/login?provider=self-hosted",
        "lien_commencer": "",
        "windows_url": "https://exemple.test/Mbiling.exe", "windows_version": "0.2.0", "windows_taille": "180 Mo",
        "windows_systeme": "", "commande_cli": "", "reseaux": "LinkedIn | https://linkedin.example/mbiling\n"})
    assert ok.status_code == 200 and "enregistrés" in ok.text
    site = publiques(client)["site"]
    assert site == {"contact_email": "contact@exemple.test", "lien_connexion": "/auth/login?provider=self-hosted",
                    "windows_url": "https://exemple.test/Mbiling.exe", "windows_version": "0.2.0",
                    "windows_taille": "180 Mo", "reseaux": [{"nom": "LinkedIn", "url": "https://linkedin.example/mbiling"}],
                    "inscription_ouverte": False}
    assert journal(base)[-1] == "site public modifié"


def test_liens_de_telechargement_par_systeme(ecran):
    """Chaque système (Windows, Mac, Linux, Android, iPhone) a son lien ; un lien vide ne sort pas (« Bientôt »)."""
    ouvrir, _, _ = ecran
    client = ouvrir(["management-admin"])
    page = client.get("/management/site").text
    for titre in ("Windows", "Mac", "Linux", "Android", "iPhone"):
        assert f"Télécharger — {titre} (" in page
    jeton = csrf(page)
    mauvais = client.post("/management/site", data={"csrf": jeton, "linux_deb_url": "http://exemple.test/x.deb"})
    assert mauvais.status_code == 400 and "https://" in mauvais.text

    liens = {"windows_url": "/telechargements/Mbiling.exe", "mac_url": "/telechargements/Mbiling-arm64.dmg",
             "mac_intel_url": "/telechargements/Mbiling-x64.dmg", "linux_url": "/telechargements/Mbiling.AppImage",
             "linux_deb_url": "/telechargements/Mbiling.deb", "android_url": "https://exemple.test/Mbiling.apk",
             "android_taille": "102 Mo", "iphone_url": ""}
    assert client.post("/management/site", data={"csrf": jeton, **liens}).status_code == 200
    site = publiques(client)["site"]
    assert {k: site[k] for k in liens if k != "iphone_url"} == {k: v for k, v in liens.items() if k != "iphone_url"}
    assert "iphone_url" not in site
