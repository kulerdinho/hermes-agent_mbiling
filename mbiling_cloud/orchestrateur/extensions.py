"""Extensions des cellules : réglage ``extensions`` de l'orchestrateur.

Une extension est une fonction facultative du moteur (un « extra » : voix Edge, Whisper, recherche
DuckDuckGo…). Ce qu'une organisation reçoit dépend de **son plan** (droits ``extensions_depart`` :
installées à la création de sa cellule, et ``extensions_permises`` : celles qu'elle peut ajouter ;
écran Plans de Management). Pour tous les espaces, Management → Cellules → Extensions règle :

* ``automatiques`` : installées sans rien demander le jour où une fonction en a besoin (si le plan les permet) ;
* ``bloquees`` : jamais installées, quel que soit le plan (sans objet dans le cloud…) ;
* ``catalogue`` : nom, explication et gratuité montrés à l'utilisateur sur la carte « Installer ? » ;
* ``reglages_depart`` : réglages du moteur posés à la création (voix et langue par défaut…),
  que l'utilisateur peut ensuite changer.

Une extension permise par le plan, ni automatique ni bloquée, est **proposée** : l'utilisateur décide.
L'orchestrateur écrit ce qui concerne la cellule dans sa couche imposée (``mbiling.extensions``).
"""
from __future__ import annotations

import re
from typing import Any

_ID = re.compile(r"[a-z0-9][a-z0-9-]{0,39}")
_CLE = re.compile(r"[A-Za-z0-9_]+(\.[A-Za-z0-9_-]+){1,5}")
_LISTES = ("automatiques", "bloquees")


def complet(defaut: dict[str, Any], stocke: Any) -> dict[str, Any]:
    """Réglage enregistré complété par les valeurs de départ (clé ajoutée plus tard comprise)."""
    if not isinstance(stocke, dict):
        return {**defaut}
    return {**defaut, **stocke}


def pour_cellule(extensions: dict[str, Any], depart: list[str] | None, permises: list[str] | None) -> dict[str, Any]:
    """Ce que la cellule lit en direct (couche imposée). *depart* et *permises* : droits du plan de
    l'organisation (``permises`` à ``None`` : toutes). Une extension de départ compte comme automatique
    (une cellule créée avant son ajout au plan l'installe le jour où elle en a besoin) et comme permise."""
    bloquees = list(extensions.get("bloquees") or [])
    depart = [e for e in depart or [] if e not in bloquees]
    if permises is None:
        automatiques = sorted(set(depart) | set(extensions.get("automatiques") or []))
    else:
        permises = sorted((set(permises) | set(depart)) - set(bloquees))
        automatiques = sorted(set(depart) | (set(extensions.get("automatiques") or []) & set(permises)))
    return {"depart": depart, "automatiques": automatiques, "permises": permises, "bloquees": bloquees,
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
    automatiques = set(extensions.get("automatiques") or []) if isinstance(extensions.get("automatiques"), list) else set()
    if isinstance(extensions.get("bloquees"), list) and (doubles := automatiques & set(extensions["bloquees"])):
        erreurs.append(f"Extensions à la fois automatiques et bloquées : {', '.join(sorted(doubles))}.")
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
