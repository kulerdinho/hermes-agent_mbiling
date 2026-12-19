"""Surveillance du serveur (1e.4) : mémoire, disque, services ; alertes par email ; page d'état publique.

Une tâche de fond de Management (voir ``taches.demarrer``) mesure toutes les ``taches_secondes`` :

- la mémoire de la machine (``/proc/meminfo`` : un conteneur voit celle de l'hôte) ;
- le remplissage des disques des dossiers de ``surveillance_disques`` (``droits.json``) ;
- la réponse de chaque service de ``surveillance_services`` (``droits.json``).

Au franchissement d'un seuil (réglé dans Management → Surveillance), un email part aux destinataires
choisis, avec un rappel tant que le problème dure et un email de retour à la normale. Chaque alerte
s'inscrit au journal. La page publique ``/etat`` ne montre que l'état des services, jamais les mesures.
"""
from __future__ import annotations

import json
import shutil
import time
from pathlib import Path
from typing import Any, Callable

import httpx

CLE = "surveillance"            # réglages (seuils, destinataires, rappel)
CLE_ETAT = "surveillance_etat"  # dernière mesure
CLE_ALERTES = "surveillance_alertes"  # alertes en cours : clé -> {"depuis", "dernier_envoi", "texte"}


def memoire_utilisee(meminfo: Path = Path("/proc/meminfo")) -> float | None:
    """Pourcentage de mémoire utilisée (MemTotal - MemAvailable), ou None si illisible."""
    try:
        valeurs = {}
        for ligne in meminfo.read_text(encoding="ascii").splitlines():
            nom, _, reste = ligne.partition(":")
            valeurs[nom] = int(reste.split()[0])
        return round(100 * (1 - valeurs["MemAvailable"] / valeurs["MemTotal"]), 1)
    except (OSError, KeyError, ValueError, IndexError, ZeroDivisionError):
        return None


def disque_utilise(chemin: str) -> float | None:
    try:
        usage = shutil.disk_usage(chemin)
    except OSError:
        return None
    return round(100 * usage.used / usage.total, 1) if usage.total else None


def verifier_services(services: list[dict[str, str]], client: httpx.Client) -> list[dict[str, Any]]:
    resultats = []
    for service in services:
        debut = time.monotonic()
        try:
            rep = client.get(service["url"])
            ok, detail = rep.status_code < 500, f"HTTP {rep.status_code}"
        except httpx.HTTPError as erreur:
            ok, detail = False, type(erreur).__name__
        resultats.append({"nom": service["nom"], "ok": ok, "detail": detail,
                          "ms": round(1000 * (time.monotonic() - debut))})
    return resultats


def lire_sauvegardes(fichier: Path) -> dict[str, Any] | None:
    """État écrit par les scripts de sauvegarde de l'hôte (serveur/sauvegarde) ; None si ces scripts
    ne tournent pas ici (poste de développement), {} s'il est illisible."""
    if not fichier.exists():
        return None
    try:
        return json.loads(fichier.read_text(encoding="utf-8"))
    except (OSError, ValueError):
        return {}


def mesurer(services: list[dict[str, str]], disques: list[dict[str, str]], client: httpx.Client,
            meminfo: Path = Path("/proc/meminfo"), sauvegardes: dict[str, Any] | None = None) -> dict[str, Any]:
    return {"quand": time.time(), "memoire": memoire_utilisee(meminfo),
            "disques": [{"nom": d["nom"], "pct": disque_utilise(d["chemin"])} for d in disques],
            "services": verifier_services(services, client), "sauvegardes": sauvegardes}


# Âge maximal (heures) avant alerte : une nuit manquée, deux heures sans base, un mois et demi sans essai.
_AGES_SAUVEGARDES = {"complete": ("La sauvegarde complète de la nuit", 26),
                     "bases": ("La sauvegarde horaire des bases", 2.5),
                     "essai": ("Le test de restauration", 24 * 35)}


def problemes_sauvegardes(sauvegardes: dict[str, Any], maintenant: float) -> dict[str, str]:
    trouves = {}
    for genre, (libelle, heures) in _AGES_SAUVEGARDES.items():
        dernier = sauvegardes.get(genre)
        if dernier is None:
            if genre == "complete":
                trouves["sauvegarde:complete"] = "Aucune sauvegarde complète n'a encore réussi."
            continue
        if not dernier.get("ok"):
            trouves[f"sauvegarde:{genre}"] = f"{libelle} a échoué ({dernier.get('erreur', 'voir le serveur')})."
        elif maintenant - float(dernier.get("le", 0)) > heures * 3600:
            trouves[f"sauvegarde:{genre}"] = f"{libelle} n'a pas tourné depuis plus de {heures:g} heures."
    return trouves


def problemes(etat: dict[str, Any], reglages: dict[str, Any]) -> dict[str, str]:
    """Clé d'alerte -> texte, pour chaque seuil dépassé ou service en panne."""
    trouves = {}
    if etat["memoire"] is not None and etat["memoire"] >= float(reglages["memoire_pct"]):
        trouves["memoire"] = f"Mémoire du serveur utilisée à {etat['memoire']} % (seuil {reglages['memoire_pct']} %)."
    for disque in etat["disques"]:
        if disque["pct"] is not None and disque["pct"] >= float(reglages["disque_pct"]):
            trouves[f"disque:{disque['nom']}"] = (f"Disque « {disque['nom']} » rempli à {disque['pct']} % "
                                                  f"(seuil {reglages['disque_pct']} %).")
    for service in etat["services"]:
        if not service["ok"]:
            trouves[f"service:{service['nom']}"] = f"Le service « {service['nom']} » ne répond pas ({service['detail']})."
    if etat.get("sauvegardes") is not None:
        trouves.update(problemes_sauvegardes(etat["sauvegardes"], etat.get("quand", time.time())))
    return trouves


def alerter(etat: dict[str, Any], reglages: dict[str, Any], en_cours: dict[str, dict[str, Any]],
            envoyer: Callable[[str, str], None], journaliser: Callable[[str, dict[str, Any]], None],
            maintenant: float | None = None) -> dict[str, dict[str, Any]]:
    """Compare aux alertes en cours ; envoie nouvelles alertes, rappels et retours à la normale.
    Rend les alertes en cours mises à jour. ``envoyer(sujet, texte)`` peut lever : l'alerte reste
    alors à renvoyer au tour suivant."""
    maintenant = time.time() if maintenant is None else maintenant
    rappel = float(reglages.get("rappel_minutes", 360)) * 60
    actuels = problemes(etat, reglages)
    suivants: dict[str, dict[str, Any]] = {}
    for cle, texte in actuels.items():
        alerte = dict(en_cours.get(cle) or {"depuis": maintenant, "dernier_envoi": 0.0})
        alerte["texte"] = texte
        nouvelle = cle not in en_cours
        if nouvelle:
            journaliser("alerte de surveillance", {"alerte": cle, "texte": texte})
        if not alerte["dernier_envoi"] or maintenant - alerte["dernier_envoi"] >= rappel:
            sujet = ("Mbiling — alerte : " if not alerte["dernier_envoi"] else "Mbiling — toujours en alerte : ") + texte
            try:
                envoyer(sujet, f"{texte}\n\nDepuis le {time.strftime('%d/%m/%Y %H:%M', time.gmtime(alerte['depuis']))} UTC.\n"
                               "Détails : Management → Surveillance.\n\n— Mbiling\n")
                alerte["dernier_envoi"] = maintenant
            except Exception as erreur:  # noqa: BLE001 — l'envoi sera retenté au tour suivant
                if nouvelle:
                    journaliser("alerte de surveillance non envoyée", {"alerte": cle, "erreur": str(erreur)[:200]})
        suivants[cle] = alerte
    for cle, alerte in en_cours.items():
        if cle in actuels:
            continue
        journaliser("fin d'alerte de surveillance", {"alerte": cle, "texte": alerte.get("texte", "")})
        if alerte.get("dernier_envoi"):
            try:
                envoyer("Mbiling — retour à la normale", f"Résolu : {alerte.get('texte', cle)}\n\n— Mbiling\n")
            except Exception:  # noqa: BLE001 — un retour à la normale non envoyé n'est pas bloquant
                pass
    return suivants


def verifier_reglages(corps: dict[str, Any]) -> tuple[dict[str, Any], list[str]]:
    erreurs, propres = [], {}
    for cle, libelle in (("memoire_pct", "Seuil mémoire"), ("disque_pct", "Seuil disque")):
        try:
            propres[cle] = int(str(corps.get(cle, "")).strip())
            if not 30 <= propres[cle] <= 99:
                raise ValueError
        except ValueError:
            erreurs.append(f"« {libelle} » doit être un pourcentage entre 30 et 99.")
    try:
        propres["rappel_minutes"] = int(str(corps.get("rappel_minutes", "")).strip())
        if not 15 <= propres["rappel_minutes"] <= 10080:
            raise ValueError
    except ValueError:
        erreurs.append("« Rappel » doit être un nombre de minutes entre 15 et 10080.")
    adresses = [a.strip().lower() for a in str(corps.get("destinataires", "")).replace(";", ",").split(",") if a.strip()]
    if any("@" not in a or " " in a for a in adresses) or len(adresses) > 20:
        erreurs.append("« Destinataires » : des adresses email séparées par des virgules (20 au plus).")
    propres["destinataires"] = ", ".join(adresses)
    return propres, erreurs


def verifier_reglages_sauvegarde(corps: dict[str, Any]) -> tuple[dict[str, Any], list[str]]:
    erreurs, propres = [], {}
    for cle, libelle, bas, haut in (("jours_complete", "Sauvegardes complètes gardées (jours)", 3, 365),
                                    ("heures_bases", "Sauvegardes des bases gardées (heures)", 6, 720)):
        try:
            propres[cle] = int(str(corps.get(cle, "")).strip())
            if not bas <= propres[cle] <= haut:
                raise ValueError
        except ValueError:
            erreurs.append(f"« {libelle} » doit être un nombre entre {bas} et {haut}.")
    return propres, erreurs
