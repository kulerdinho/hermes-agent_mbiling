"""Récit des gestes de l'agent : l'écran raconte à la première personne ce qu'il fait dans le navigateur."""
from __future__ import annotations

import pytest

from plugins.mbiling_mains import ecran, recit


def test_programme_browser_exec_raconte_dans_l_ordre():
    code = (
        'new_tab("https://www.mbiling.com/tarifs")\n'
        "wait_for_load()\n"
        'fill_input("#recherche", "offre équipe")\n'
        "click_at_xy(412, 230)\n"
        "print(page_info())\n"
    )
    etapes = recit.raconter("browser_exec", {"code": code})
    assert [e["texte"] for e in etapes] == [
        "J'ouvre mbiling.com", "J'attends que la page se charge", "J'écris « offre équipe »", "Je clique",
        "Je regarde la page"]
    assert etapes[0]["adresse"] == "https://www.mbiling.com/tarifs"
    assert (etapes[3]["x"], etapes[3]["y"]) == (412.0, 230.0)


def test_mots_de_passe_jamais_recopies():
    etapes = recit.raconter("browser_exec", {"code": 'fill_input("input[type=password]", "S3cret!")'})
    assert etapes[0]["valeur"] == recit.MASQUE and "S3cret" not in str(etapes)
    assert "S3cret" not in str(recit.raconter("browser_vault", {"action": "fill", "secret": "S3cret"}))


def test_cdp_brut_clic_touche_et_saisie():
    code = (
        "cdp('Input.dispatchMouseEvent', type='mouseMoved', x=5, y=6)\n"
        "cdp('Input.dispatchMouseEvent', type='mousePressed', x=5, y=6, button='left')\n"
        "cdp('Input.insertText', text='bonjour')\n"
        "cdp('Input.dispatchKeyEvent', type='keyDown', key='Enter')\n"
    )
    assert [(e["genre"], e["texte"]) for e in recit.raconter("browser_exec", {"code": code})] == [
        ("cliquer", "Je clique"), ("ecrire", "J'écris « bonjour »"), ("touche", "J'appuie sur Entrée")]
    outil = recit.raconter("browser_cdp", {"method": "Input.dispatchMouseEvent",
                                           "params": {"type": "mousePressed", "x": 1, "y": 2}})
    assert outil == [{"genre": "cliquer", "texte": "Je clique", "x": 1.0, "y": 2.0}]


def test_code_illisible_ou_inconnu_reste_une_phrase_generale():
    assert recit.raconter("browser_exec", {"code": "def ("})[0]["texte"] == "Je travaille dans le navigateur"
    assert recit.raconter("browser_exec", {"code": "x = 1"})[0]["genre"] == "agir"
    assert recit.raconter("browser_autre", None)[0]["genre"] == "agir"


def test_long_programme_garde_les_dernieres_etapes():
    code = "\n".join(f'goto_url("https://site{i}.fr")' for i in range(10))
    etapes = recit.raconter("browser_exec", {"code": code})
    assert len(etapes) == recit.MAX_ETAPES and etapes[-1]["texte"] == "J'ouvre site9.fr"


def test_journal_des_gestes_coches_par_le_resultat(tmp_path):
    """Les étapes rejoignent le journal avec l'agent qui agit ; le résultat de l'outil les coche ou les
    marque en échec ; une nouvelle série repart d'un journal vide."""
    fichier = tmp_path / "activite.json"
    ecran.noter_activite("browser_exec", maintenant=100.0, chemin=fichier, config={}, profil="ada", appel="c1",
                         etapes=[{"genre": "ouvrir", "texte": "J'ouvre a.fr"}])
    ecran.noter_activite("browser_exec", maintenant=101.0, chemin=fichier, config={}, appel="c2",
                         etapes=[{"genre": "cliquer", "texte": "Je clique", "x": 3.0, "y": 4.0}])
    ecran.noter_resultat("c1", True, chemin=fichier)
    ecran.noter_resultat("c2", False, chemin=fichier)
    etat = ecran.activite(maintenant=102.0, chemin=fichier, config={})
    assert etat["profil"] == "ada"
    assert [(g["n"], g["texte"], g["etat"]) for g in etat["gestes"]] == [
        (1, "J'ouvre a.fr", "fait"), (2, "Je clique", "echec")]
    assert "appel" not in etat["gestes"][0] and etat["gestes"][1]["x"] == 3.0

    ecran.noter_activite("browser_exec", maintenant=100.0 + 10_000, chemin=fichier, config={}, appel="c3",
                         etapes=[{"genre": "lire", "texte": "Je lis la page"}])
    assert [g["texte"] for g in ecran.activite(maintenant=10_101.0, chemin=fichier, config={})["gestes"]] == [
        "Je lis la page"]
    assert ecran.activite(maintenant=10_101.0, chemin=fichier, config={"mains": {"vue_navigateur": False}})["gestes"] == []


def test_crochets_avant_et_apres(monkeypatch, tmp_path):
    fichier = tmp_path / "activite.json"
    monkeypatch.setattr(ecran, "_fichier_activite", lambda: fichier)
    monkeypatch.setattr(ecran, "_profil_courant", lambda: "ada")
    ecran.avant_outil_navigateur(tool_name="browser_exec", args={"code": "click_at_xy(1, 2)"}, tool_call_id="t9")
    ecran.apres_outil_navigateur(tool_name="browser_exec", tool_call_id="t9", status="ok")
    ecran.apres_outil_navigateur(tool_name="terminal", tool_call_id="t9", status="error")
    gestes = ecran.activite(chemin=fichier, config={})["gestes"]
    assert [(g["texte"], g["etat"]) for g in gestes] == [("Je clique", "fait")]


def test_fiche_et_photo_de_l_agent_pour_tous_les_clients(monkeypatch, tmp_path):
    """L'activité dit qui agit (nom, rôle, photo) : Desktop et mobile n'ont que les routes de ce plugin."""
    import asyncio
    import base64
    from types import SimpleNamespace

    from fastapi import HTTPException

    from mbiling_cli.web_routers import accueil
    from plugins.mbiling_mains.dashboard import plugin_api

    dossier = tmp_path / "ada"
    dossier.mkdir()
    (dossier / "photo.png").write_bytes(b"PNG")
    monkeypatch.setattr(accueil, "lire_fiche", lambda p: {"nom": "Ada", "role": "Recherche", "photo": True})
    monkeypatch.setattr(accueil, "_dossier_agent", lambda p: dossier)
    monkeypatch.setattr(ecran, "activite", lambda: {"actif": True, "profil": "ada", "gestes": []})
    connecte = SimpleNamespace(state=SimpleNamespace(session=object()), headers={})

    etat = asyncio.run(plugin_api.ecran_activite(connecte))
    assert etat["agent"] == {"nom": "Ada", "role": "Recherche", "photo": True}
    photo = asyncio.run(plugin_api.ecran_photo_agent("ada", connecte))
    assert photo["type"] == "image/png" and base64.b64decode(photo["image"]) == b"PNG"

    (dossier / "photo.png").unlink()
    with pytest.raises(HTTPException) as absente:
        asyncio.run(plugin_api.ecran_photo_agent("ada", connecte))
    assert absente.value.status_code == 404

    def illisible(_p):
        raise FileNotFoundError("profil supprimé")

    monkeypatch.setattr(accueil, "lire_fiche", illisible)
    assert ecran.fiche_agent("ada") == {"nom": "", "role": "", "photo": False}
