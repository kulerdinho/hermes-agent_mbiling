"""Inscription depuis le site public (formulaire de « Commencer ») et écrans « Inscription » et
« Landing page » de Management. Le serveur de comptes et le fournisseur de SMS sont des doubles."""
from __future__ import annotations

import json
import re
from urllib.parse import parse_qs

import httpx
import pytest
from fastapi.testclient import TestClient

from mbiling_cloud.management.app import Config, _fernet, creer_app
from mbiling_cloud.management.inscription import normaliser_telephone
from mbiling_cloud.management.stockage import Stockage
from tests.mbiling_cloud.test_management import EMETTEUR, INTERNE, URL, FauxComptes, connecter, csrf

ORIGINE = {"Origin": "https://exemple.test"}
# Coordonnées demandées par défaut (pays, ville, code pays et téléphone).
COORD = {"pays": "CI", "ville": "Abidjan", "indicatif": "+225", "telephone_contact": "07 00 00 00 01"}
ADMIN = "/comptes/admin/realms/mbiling"


class ComptesInscription(FauxComptes):
    def __init__(self) -> None:
        super().__init__()
        self.utilisateurs: dict[str, dict] = {"x1": {"id": "x1", "username": "marie@exemple.test",
                                                       "email": "marie@exemple.test"},
                                              "x2": {"id": "x2", "username": "paul"}}
        self.mots_de_passe: dict[str, str] = {}

    def __call__(self, requete: httpx.Request) -> httpx.Response:
        chemin, methode = requete.url.path, requete.method
        if chemin == ADMIN and methode == "GET":
            return httpx.Response(200, json={"passwordPolicy": "length(10) and notUsername and notEmail",
                                             "verifyEmail": True})
        if chemin == f"{ADMIN}/users" and methode == "GET":
            q = parse_qs(requete.url.query.decode())
            if "q" in q:
                cle, _, valeur = q["q"][0].partition(":")
                return httpx.Response(200, json=[u for u in self.utilisateurs.values()
                                                 if valeur in (u.get("attributes") or {}).get(cle, [])])
            trouves = [u for u in self.utilisateurs.values()
                       if ("username" in q and u["username"] == q["username"][0])
                       or ("email" in q and u.get("email") == q["email"][0])]
            return httpx.Response(200, json=trouves)
        if chemin == f"{ADMIN}/users" and methode == "POST":
            rep = json.loads(requete.content)
            if any(u["username"] == rep["username"] for u in self.utilisateurs.values()):
                return httpx.Response(409)
            ident = f"n{len(self.utilisateurs)}"
            self.utilisateurs[ident] = {**rep, "id": ident}
            return httpx.Response(201, headers={"Location": f"http://comptes{ADMIN}/users/{ident}"})
        trouve = re.fullmatch(rf"{ADMIN}/users/([^/]+)/reset-password", chemin)
        if trouve and methode == "PUT":
            valeur = json.loads(requete.content)["value"]
            if "123" in valeur:  # règle du double : refuse les mots de passe trop prévisibles
                return httpx.Response(400, json={"error": "invalidPasswordBlacklistedMessage"})
            self.mots_de_passe[trouve.group(1)] = valeur
            return httpx.Response(204)
        trouve = re.fullmatch(rf"{ADMIN}/users/([^/]+)", chemin)
        if trouve and methode == "DELETE":
            self.utilisateurs.pop(trouve.group(1), None)
            return httpx.Response(204)
        return super().__call__(requete)


@pytest.fixture
def env(tmp_path, monkeypatch):
    for nom in ("MBILING_EMAIL_SERVEUR", "MBILING_EMAIL_MOT_DE_PASSE"):
        monkeypatch.delenv(nom, raising=False)
    comptes, sms_envoyes = ComptesInscription(), []

    def twilio(requete: httpx.Request) -> httpx.Response:
        sms_envoyes.append(parse_qs(requete.content.decode()))
        return httpx.Response(201, json={"sid": "SM1"})

    config = Config(url_publique=URL, emetteur=EMETTEUR, comptes_interne=INTERNE, royaume="mbiling",
                    client_secret="s-client", api_secret="s-api", cle="c" * 40, base=tmp_path / "m.db",
                    relais_url="http://relais:8000", relais_jeton="jeton-relais", journal_jeton="jeton-journal",
                    taches=False)
    app = creer_app(config, transport=httpx.MockTransport(comptes), transport_sms=httpx.MockTransport(twilio))
    stockage = Stockage(tmp_path / "m.db", _fernet(config.cle, b"secrets"))

    def ouvrir_inscription(**securite) -> None:
        stockage.ecrire("securite", {"inscription_ouverte": True, **securite}, "test")

    return TestClient(app, base_url="https://exemple.test", follow_redirects=False), comptes, stockage, \
        ouvrir_inscription, sms_envoyes


def test_fermee_par_defaut_rien_ne_se_cree(env):
    client, comptes, _, _, _ = env
    conf = client.get("/management/public/inscription").json()
    assert conf["ouverte"] is False and conf["mot_de_passe_min"] == 10
    assert conf["modes"] == ["email", "identifiant"]  # téléphone caché : aucun fournisseur de SMS
    rep = client.post("/management/public/inscription", headers=ORIGINE,
                      json={**COORD, "mode": "identifiant", "identifiant": "awa", "mot_de_passe": "un-long-secret"})
    assert rep.status_code == 403 and "fermées" in rep.json()["erreur"]
    assert len(comptes.utilisateurs) == 2


def test_disponibilite_dit_clairement_ce_qui_est_pris(env):
    client, _, _, ouvrir, _ = env
    ouvrir()
    pris = client.get("/management/public/inscription/disponible",
                      params={"champ": "email", "valeur": " Marie@Exemple.test "}).json()
    assert pris["disponible"] is False and "existe déjà" in pris["message"] and "Mot de passe oublié" in pris["message"]
    libre = client.get("/management/public/inscription/disponible", params={"champ": "email", "valeur": "awa@exemple.test"}).json()
    assert libre == {"disponible": True, "format": True, "valeur": "awa@exemple.test", "message": ""}
    nom = client.get("/management/public/inscription/disponible", params={"champ": "identifiant", "valeur": "Paul"}).json()
    assert nom["disponible"] is False and "déjà pris" in nom["message"] and "Essayez par exemple « paul" in nom["message"]
    mauvais = client.get("/management/public/inscription/disponible", params={"champ": "identifiant", "valeur": "12"}).json()
    assert mauvais["format"] is False and "3 à 32" in mauvais["message"]


def test_creer_un_compte_par_nom_d_utilisateur_puis_email(env):
    client, comptes, _, ouvrir, _ = env
    ouvrir()
    # Sans l'en-tête Origin du site : refusé (une autre page ne peut pas créer de comptes).
    assert client.post("/management/public/inscription",
                       json={**COORD, "mode": "identifiant", "identifiant": "awa", "mot_de_passe": "un-long-secret"}).status_code == 403
    court = client.post("/management/public/inscription", headers=ORIGINE,
                        json={**COORD, "mode": "identifiant", "identifiant": "awa", "mot_de_passe": "court"})
    assert court.status_code == 400 and court.json() == {"erreur": "Le mot de passe doit faire au moins 10 caractères.",
                                                         "champ": "mot_de_passe"}
    refuse = client.post("/management/public/inscription", headers=ORIGINE,
                         json={**COORD, "mode": "identifiant", "identifiant": "awa", "mot_de_passe": "motdepasse123"})
    assert refuse.status_code == 400 and "règles de sécurité" in refuse.json()["erreur"]
    assert len(comptes.utilisateurs) == 2  # le compte à moitié créé a été retiré

    ok = client.post("/management/public/inscription", headers=ORIGINE,
                     json={**COORD, "mode": "identifiant", "identifiant": "Awa", "mot_de_passe": "un-long-secret", "nom": "Awa Koné"})
    assert ok.status_code == 201 and ok.json() == {"identifiant": "awa", "verification_email": False}
    cree = next(u for u in comptes.utilisateurs.values() if u["username"] == "awa")
    assert cree["firstName"] == "Awa" and cree["lastName"] == "Koné" and "email" not in cree
    assert comptes.mots_de_passe[cree["id"]] == "un-long-secret"

    double = client.post("/management/public/inscription", headers=ORIGINE,
                         json={**COORD, "mode": "identifiant", "identifiant": "awa", "mot_de_passe": "un-long-secret"})
    assert double.status_code == 409 and double.json()["champ"] == "identifiant"

    email = client.post("/management/public/inscription", headers=ORIGINE,
                        json={**COORD, "mode": "email", "email": "Kofi@Exemple.test", "mot_de_passe": "un-long-secret"})
    assert email.status_code == 201 and email.json() == {"identifiant": "kofi@exemple.test", "verification_email": True}
    cree = next(u for u in comptes.utilisateurs.values() if u["username"] == "kofi@exemple.test")
    assert cree["email"] == "kofi@exemple.test" and cree["emailVerified"] is False


def test_champ_piege_et_mode_ferme_refuses(env):
    client, comptes, stockage, ouvrir, _ = env
    ouvrir()
    piege = client.post("/management/public/inscription", headers=ORIGINE,
                        json={**COORD, "mode": "identifiant", "identifiant": "robot", "mot_de_passe": "un-long-secret",
                              "site_web": "http://spam.test"})
    assert piege.status_code == 400
    stockage.ecrire("inscription", {"modes": ["email"]}, "test")
    ferme = client.post("/management/public/inscription", headers=ORIGINE,
                        json={**COORD, "mode": "identifiant", "identifiant": "awa", "mot_de_passe": "un-long-secret"})
    assert ferme.status_code == 400 and "pas proposée" in ferme.json()["erreur"]
    assert len(comptes.utilisateurs) == 2


def test_inscription_par_telephone_avec_code_sms(env):
    client, comptes, stockage, ouvrir, sms_envoyes = env
    ouvrir(google_actif=True, google_creation=True)
    stockage.ecrire("inscription", {"sms_fournisseur": "twilio", "sms_compte": "AC1", "sms_expediteur": "+2250100000000"},
                    "test", secret="jeton-twilio")
    conf = client.get("/management/public/inscription").json()
    assert conf["modes"] == ["email", "telephone", "identifiant"] and conf["google"] is True

    envoi = client.post("/management/public/inscription/code", headers=ORIGINE, json={"telephone": "07 08 09 10 11"})
    assert envoi.status_code == 200 and envoi.json()["telephone"] == "+2250708091011"
    assert sms_envoyes[0]["To"] == ["+2250708091011"] and sms_envoyes[0]["From"] == ["+2250100000000"]
    code = re.search(r"\d{6}", sms_envoyes[0]["Body"][0]).group(0)
    # Redemander aussitôt : freiné.
    assert client.post("/management/public/inscription/code", headers=ORIGINE,
                       json={"telephone": "+225 07 08 09 10 11"}).status_code == 429

    faux = client.post("/management/public/inscription", headers=ORIGINE,
                       json={**COORD, "mode": "telephone", "telephone": "0708091011", "code": "000000" if code != "000000" else "111111",
                             "mot_de_passe": "un-long-secret"})
    assert faux.status_code == 400 and faux.json()["champ"] == "code" and "4 essai" in faux.json()["erreur"]
    ok = client.post("/management/public/inscription", headers=ORIGINE,
                     json={**COORD, "mode": "telephone", "telephone": "0708091011", "code": code, "mot_de_passe": "un-long-secret"})
    assert ok.status_code == 201 and ok.json()["identifiant"] == "+2250708091011"
    cree = next(u for u in comptes.utilisateurs.values() if u["username"] == "+2250708091011")
    assert cree["attributes"] == {"pays": ["CI"], "ville": ["Abidjan"], "indicatif": ["225"],
                                  "telephone": ["+2250708091011"], "telephone_verifie": ["oui"]}

    pris = client.get("/management/public/inscription/disponible",
                      params={"champ": "telephone", "valeur": "+225 07 08 09 10 11"}).json()
    assert pris["disponible"] is False and "déjà relié" in pris["message"]


def test_pays_ville_et_telephone_demandes_et_enregistres(env):
    client, comptes, stockage, ouvrir, _ = env
    ouvrir()
    conf = client.get("/management/public/inscription").json()
    assert conf["champs"] == {"pays": "obligatoire", "ville": "obligatoire", "telephone": "obligatoire"}
    assert conf["pays_defaut"] == "CI"
    assert {"code": "CM", "nom": "Cameroun", "indicatif": "237"} in conf["pays"]

    base = {"mode": "email", "email": "awa@exemple.test", "mot_de_passe": "un-long-secret"}

    def inscrire(**coord):
        return client.post("/management/public/inscription", headers=ORIGINE, json={**base, **coord})

    manque = inscrire(ville="Abidjan", telephone_contact="0700000001")
    assert manque.status_code == 400 and manque.json() == {"erreur": "Choisissez votre pays.", "champ": "pays"}
    assert inscrire(pays="ZZ", ville="Abidjan", telephone_contact="0700000001").json()["champ"] == "pays"
    assert inscrire(pays="CI", telephone_contact="0700000001").json()["champ"] == "ville"
    assert inscrire(pays="CI", ville="12345", telephone_contact="0700000001").json()["champ"] == "ville"
    assert inscrire(pays="CI", ville="Abidjan").json()["champ"] == "telephone_contact"
    assert inscrire(pays="CI", ville="Abidjan", telephone_contact="abc").json()["champ"] == "telephone_contact"
    assert inscrire(pays="CI", ville="Abidjan", indicatif="12a", telephone_contact="0700000001").json()["champ"] == "indicatif"
    assert len(comptes.utilisateurs) == 2

    # Le code pays vient du pays quand il n'est pas saisi.
    ok = inscrire(pays="cm", ville="  Yaoundé  ", telephone_contact="6 99 00 00 00")
    assert ok.status_code == 201
    cree = next(u for u in comptes.utilisateurs.values() if u["username"] == "awa@exemple.test")
    assert cree["attributes"] == {"pays": ["CM"], "ville": ["Yaoundé"], "indicatif": ["237"],
                                  "telephone_contact": ["+237699000000"]}

    # Réglés « facultatif » / « non demandé » dans Management.
    stockage.ecrire("inscription", {"champs": {"pays": "facultatif", "ville": "masque", "telephone": "masque"}}, "test")
    conf = client.get("/management/public/inscription").json()
    assert conf["champs"] == {"pays": "facultatif", "ville": "masque", "telephone": "masque"}
    libre = client.post("/management/public/inscription", headers=ORIGINE,
                        json={"mode": "identifiant", "identifiant": "kofi", "mot_de_passe": "un-long-secret",
                              "ville": "ignorée", "telephone_contact": "0700000001"})
    assert libre.status_code == 201
    cree = next(u for u in comptes.utilisateurs.values() if u["username"] == "kofi")
    assert "attributes" not in cree


def test_normaliser_telephone():
    assert normaliser_telephone("07 00 00 00 00", "225") == "+2250700000000"
    assert normaliser_telephone("+33 6 12 34 56 78", "225") == "+33612345678"
    assert normaliser_telephone("0033612345678", "225") == "+33612345678"
    assert normaliser_telephone("pas un numéro", "225") is None
    assert normaliser_telephone("12", "") is None


def _admin(client: TestClient, comptes: ComptesInscription) -> TestClient:
    assert connecter(client, comptes).status_code == 303
    return client


def test_ecran_inscription(env):
    client, _, stockage, _, _ = env
    admin = _admin(client, env[1])
    page = admin.get("/management/inscription")
    assert page.status_code == 200 and "caché sur le site" in page.text
    jeton = csrf(page.text)
    formulaire = {"csrf": jeton, "mode_email": "on", "mode_telephone": "on", "indicatif_defaut": "221",
                  "sms_fournisseur": "orange", "sms_compte": "id-orange", "sms_expediteur": "+221770000000",
                  "sms_message": "Code : {code}", "sms_secret": "secret-orange", "code_minutes": "10", "code_essais": "5",
                  "sms_par_heure_numero": "3", "sms_par_heure_ip": "10", "inscriptions_par_heure_ip": "10",
                  "verifications_par_minute_ip": "60", "delai_api_secondes": "10",
                  "twilio_api": "https://api.twilio.com/2010-04-01", "orange_api": "https://api.orange.com"}
    mauvais = admin.post("/management/inscription", data={**formulaire, "sms_message": "sans code", "indicatif_defaut": "x"})
    assert mauvais.status_code == 400 and "{code}" in mauvais.text and "1 à 4 chiffres" in mauvais.text
    ok = admin.post("/management/inscription", data=formulaire)
    assert ok.status_code == 200 and "enregistrés" in ok.text and "secret-orange" not in ok.text
    r = stockage.lire("inscription")
    assert r["modes"] == ["email", "telephone"] and r["indicatif_defaut"] == "221"
    assert stockage.secret("inscription") == "secret-orange"
    assert r["champs"] == {"pays": "obligatoire", "ville": "obligatoire", "telephone": "obligatoire"}

    page = admin.get("/management/inscription")
    assert "Coordonnées demandées" in page.text and "Sénégal (+221)" in page.text
    choix = {**formulaire, "csrf": csrf(page.text), "champ_ville": "facultatif", "champ_telephone": "masque",
             "pays_defaut": "SN"}
    assert admin.post("/management/inscription", data={**choix, "pays_defaut": "XX"}).status_code == 400
    assert admin.post("/management/inscription", data=choix).status_code == 200
    r = stockage.lire("inscription")
    assert r["champs"] == {"pays": "obligatoire", "ville": "facultatif", "telephone": "masque"}
    assert r["pays_defaut"] == "SN"
    assert client.get("/management/public/inscription").json()["pays_defaut"] == "SN"


def test_landing_page_reglable_et_publiee(env):
    client, comptes, _, _, _ = env
    publiques = client.get("/management/public/site.json").json()
    assert len(publiques["landing"]["diapositives"]) == 3 and publiques["landing"]["defilement"] is True
    admin = _admin(client, comptes)
    page = admin.get("/management/landing")
    assert page.status_code == 200 and "Ajouter une diapositive" in page.text
    jeton = csrf(page.text)
    mauvais = admin.post("/management/landing", data={"csrf": jeton, "intervalle_secondes": "1",
                                                      "d0:titre": "Un *titre", "d0:lien2": "javascript:x"})
    assert mauvais.status_code == 400 and "entre 3 et 60" in mauvais.text and "par deux" in mauvais.text
    ok = admin.post("/management/landing", data={
        "csrf": jeton, "intervalle_secondes": "5",
        "d0:ordre": "2", "d0:titre": "Second *titre*", "d0:texte": "B",
        "d1:ordre": "1", "d1:titre": "Premier", "d1:bouton": "Essayer", "d1:bouton2": "Voir", "d1:lien2": "/tarifs",
        "d2:titre": "Retirée", "d2:retirer": "on"})
    assert ok.status_code == 200 and "enregistrée" in ok.text
    landing = client.get("/management/public/site.json").json()["landing"]
    assert landing["defilement"] is False and landing["intervalle_secondes"] == 5
    assert [d["titre"] for d in landing["diapositives"]] == ["Premier", "Second *titre*"]


def test_stockage_supporte_les_lectures_simultanees(tmp_path):
    """Les routes publiques lisent les réglages depuis plusieurs fils à la fois : aucune erreur SQLite."""
    import threading
    from cryptography.fernet import Fernet

    stockage = Stockage(tmp_path / "s.db", Fernet(Fernet.generate_key()))
    stockage.ecrire("inscription", {"modes": ["email"]}, "test", secret="s")
    erreurs: list[BaseException] = []

    def lire() -> None:
        try:
            for _ in range(300):
                assert stockage.lire("inscription")["modes"] == ["email"] and stockage.secret("inscription") == "s"
        except BaseException as erreur:  # noqa: BLE001 — remontée au fil principal
            erreurs.append(erreur)

    fils = [threading.Thread(target=lire) for _ in range(8)]
    for f in fils:
        f.start()
    for _ in range(50):
        stockage.journaliser("test", "lecture simultanée")
    for f in fils:
        f.join()
    assert erreurs == [] and stockage.journal_intact()
