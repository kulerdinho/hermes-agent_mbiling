"""Plan de configuration (1a.6) : réglages imposés aux cellules, communs puis par organisation.

Le catalogue (``catalogue_reglages.json``) dit quels réglages du moteur un administrateur peut imposer
et sous quelle forme. Les valeurs vivent dans la base de l'orchestrateur : portée ``*`` pour toutes
les organisations, ou l'alias d'une organisation (qui remplace la valeur commune). Le résultat est
écrit dans le fichier « managed » de chaque cellule (voir ``Parc.ecrire_verrous``) ; la cellule le
relit à chaque chargement de sa configuration, sans redémarrage.
"""
from __future__ import annotations

import json
from pathlib import Path
from typing import Any

TOUTES = "*"
_OUI = {"oui", "true", "1", "on"}
_NON = {"non", "false", "0", "off"}


def charger_catalogue(chemin: Path | None = None) -> list[dict[str, Any]]:
    chemin = chemin or Path(__file__).with_name("catalogue_reglages.json")
    return json.loads(chemin.read_text(encoding="utf-8"))["reglages"]


def normaliser(entree: dict[str, Any], valeur: Any) -> Any:
    """Valeur saisie (texte de formulaire ou JSON) → valeur du moteur ; ValueError si refusée.
    ``None`` ou texte vide → ``None`` (hériter / laisser libre)."""
    if valeur is None or (isinstance(valeur, str) and not valeur.strip()):
        return None
    libelle = entree["libelle"]
    if entree["type"] == "choix":
        if str(valeur) not in entree["options"]:
            raise ValueError(f"« {libelle} » : valeur inconnue.")
        return str(valeur)
    if entree["type"] == "booleen":
        if isinstance(valeur, bool):
            return valeur
        mot = str(valeur).strip().lower()
        if mot in _OUI | _NON:
            return mot in _OUI
        raise ValueError(f"« {libelle} » : oui ou non.")
    if entree["type"] == "entier":
        try:
            nombre = int(str(valeur).strip())
        except ValueError:
            nombre = None
        if nombre is None or not entree.get("min", nombre) <= nombre <= entree.get("max", nombre):
            raise ValueError(f"« {libelle} » doit être un nombre entre {entree.get('min')} et {entree.get('max')}.")
        return nombre
    raise ValueError(f"« {libelle} » : type {entree['type']} inconnu.")


def verifier(catalogue: list[dict[str, Any]], portee: str, valeurs: dict[str, Any]) -> tuple[dict[str, Any], list[str]]:
    """Valide une saisie ; rend (clé → valeur normalisée ou None, erreurs)."""
    par_cle = {e["cle"]: e for e in catalogue}
    propres, erreurs = {}, []
    for cle, valeur in valeurs.items():
        entree = par_cle.get(cle)
        if entree is None:
            erreurs.append(f"Réglage inconnu : {cle}.")
            continue
        try:
            propres[cle] = normaliser(entree, valeur)
        except ValueError as erreur:
            erreurs.append(str(erreur))
            continue
        if propres[cle] is None and portee == TOUTES and entree.get("toujours_impose"):
            erreurs.append(f"« {entree['libelle']} » est toujours imposé : choisissez une valeur.")
    return propres, erreurs


def effectifs(catalogue: list[dict[str, Any]], communs: dict[str, Any], organisation: dict[str, Any]) -> dict[str, Any]:
    """Valeurs imposées à une organisation : la valeur commune, remplacée par celle de l'organisation."""
    resultat = {}
    for entree in catalogue:
        cle = entree["cle"]
        valeur = organisation.get(cle, communs.get(cle))
        if valeur is not None:
            resultat[cle] = valeur
    return resultat


def initialiser(catalogue: list[dict[str, Any]], stockage: Any) -> None:
    """Charge une seule fois la valeur de départ de chaque réglage du catalogue (y compris d'un
    réglage ajouté plus tard) ; ensuite seul Management décide, « libre » compris."""
    faites = set(stockage.reglages().get("imposes_inities", []))
    communs = stockage.imposes(TOUTES)
    nouveaux = {e["cle"]: e["defaut"] for e in catalogue
                if e["cle"] not in faites and e["cle"] not in communs and e.get("defaut") is not None}
    stockage.poser_imposes(TOUTES, nouveaux)
    stockage.poser_reglages({"imposes_inities": sorted(faites | {e["cle"] for e in catalogue})})


def document(valeurs: dict[str, Any], terminal: str, secours: list[dict[str, str]] | None = None) -> str:
    """Contenu du config.yaml « managed » (JSON, que YAML lit tel quel). *secours* : l'IA d'essai de
    Mbiling, imposée en bascule (``fallback_providers``) derrière l'IA choisie par l'utilisateur."""
    arbre: dict[str, Any] = {"terminal": {"backend": terminal}}
    if secours:
        arbre["fallback_providers"] = secours
    for cle, valeur in sorted(valeurs.items()):
        noeud = arbre
        *parents, feuille = cle.split(".")
        for partie in parents:
            noeud = noeud.setdefault(partie, {})
        noeud[feuille] = valeur
    return ("# Réglages imposés par Mbiling (écrits par l'orchestrateur, réglés dans Management).\n"
            "# La cellule les lit en lecture seule : l'utilisateur ne peut pas les changer.\n"
            + json.dumps(arbre, ensure_ascii=False, indent=2) + "\n")
