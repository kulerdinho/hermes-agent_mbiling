"""Extensions des cellules : réglage ``extensions`` de l'orchestrateur.

Une extension est une fonction facultative du moteur (un « extra » : voix Edge, Whisper, recherche
DuckDuckGo…). Management décide, pour tous les espaces :

* ``depart`` : installées à la création d'une cellule (avant son premier redémarrage) ;
* ``automatiques`` : installées sans rien demander le jour où une fonction en a besoin ;
* ``bloquees`` : jamais installées (payantes, ou sans objet dans le cloud) ;
* toute autre extension est **proposée** : l'utilisateur voit une carte « Installer ? » et décide ;
* ``catalogue`` : nom, explication et gratuité montrés à l'utilisateur sur cette carte ;
* ``reglages_depart`` : réglages du moteur posés à la création (voix et langue par défaut…),
  que l'utilisateur peut ensuite changer.

Les valeurs viennent de ``defauts.json`` puis de Management → Cellules → Extensions. L'orchestrateur
écrit ce qui concerne la cellule dans sa couche imposée (``mbiling.extensions``).
"""
from __future__ import annotations

import re
from typing import Any

_ID = re.compile(r"[a-z0-9][a-z0-9-]{0,39}")
_CLE = re.compile(r"[A-Za-z0-9_]+(\.[A-Za-z0-9_-]+){1,5}")
_LISTES = ("depart", "automatiques", "bloquees")


def complet(defaut: dict[str, Any], stocke: Any) -> dict[str, Any]:
    """Réglage enregistré complété par les valeurs de départ (clé ajoutée plus tard comprise)."""
    if not isinstance(stocke, dict):
        return {**defaut}
    return {**defaut, **stocke}


def pour_cellule(extensions: dict[str, Any]) -> dict[str, Any]:
    """Ce que la cellule lit en direct (couche imposée) : qui s'installe seul, qui est bloqué, quoi
    montrer sur la carte. ``depart`` compte comme automatique : une cellule créée avant l'ajout d'une
    extension de départ l'installe le jour où elle en a besoin."""
    automatiques = sorted(set(extensions.get("depart") or []) | set(extensions.get("automatiques") or []))
    return {"automatiques": automatiques, "bloquees": list(extensions.get("bloquees") or []),
            "catalogue": list(extensions.get("catalogue") or [])}


def _texte(valeur: Any, bas: int, haut: int) -> bool:
    return isinstance(valeur, str) and bas <= len(valeur.strip()) <= haut


def verifier(extensions: Any) -> list[str]:
    """Erreurs (en français, pour l'écran de Management) d'un réglage ``extensions`` complet."""
    if not isinstance(extensions, dict):
        return ["« extensions » : réglage illisible."]
    erreurs: list[str] = []
    for nom in _LISTES:
        liste = extensions.get(nom)
        if not isinstance(liste, list) or len(liste) > 60 or not all(isinstance(e, str) and _ID.fullmatch(e) for e in liste):
            erreurs.append(f"Extensions « {nom} » : identifiants du moteur (minuscules, chiffres, -), 60 au plus.")
    depart = set(extensions.get("depart") or []) | set(extensions.get("automatiques") or [])
    if isinstance(extensions.get("bloquees"), list) and (doubles := depart & set(extensions["bloquees"])):
        erreurs.append(f"Extensions à la fois installées et bloquées : {', '.join(sorted(doubles))}.")
    catalogue = extensions.get("catalogue")
    if not isinstance(catalogue, list) or len(catalogue) > 80:
        erreurs.append("Catalogue des extensions : 80 lignes au plus.")
    else:
        vus: set[str] = set()
        for e in catalogue:
            if not (isinstance(e, dict) and isinstance(e.get("id"), str) and _ID.fullmatch(e["id"])
                    and _texte(e.get("libelle"), 1, 60) and _texte(e.get("description", ""), 0, 240)
                    and isinstance(e.get("gratuit"), bool)):
                erreurs.append("Catalogue des extensions : une ligne par extension, « identifiant | nom | explication | "
                               "gratuit ou payant » (nom de 60 caractères au plus, explication de 240).")
                break
            if e["id"] in vus:
                erreurs.append(f"Catalogue des extensions : « {e['id']} » est en double.")
                break
            vus.add(e["id"])
    reglages = extensions.get("reglages_depart")
    if not isinstance(reglages, dict) or len(reglages) > 40 or not all(
            isinstance(k, str) and _CLE.fullmatch(k) and isinstance(v, (str, int, float, bool)) and len(str(v)) <= 200
            for k, v in reglages.items()):
        erreurs.append("Réglages de départ : une ligne « clé.du.réglage = valeur » (ex. tts.edge.voice = fr-FR-DeniseNeural), "
                       "40 au plus.")
    return erreurs
