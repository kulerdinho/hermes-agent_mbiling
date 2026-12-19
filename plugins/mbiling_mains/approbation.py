"""Niveau d'approbation des actions sur le PC (1c.5), imposé par l'organisation dans Management →
Cellules → Réglages imposés (clé ``mains.approbation``) :

- ``risque`` (défaut) : seules les commandes à risque sont confirmées (règle commune du moteur) ;
- ``ecritures`` : toute commande lancée sur le PC et toute écriture de fichier sur le PC attend la
  confirmation de l'utilisateur. Les lectures (lire, chercher) restent libres.

Le réglage n'est lu que dans la couche imposée : l'utilisateur ne peut pas le baisser. Une réponse
« toujours » ne vaut que pour exactement la même action (même commande, même fichier et même contenu).
"""
from __future__ import annotations

import hashlib
import json
from typing import Any, Optional

# Outils qui agissent sur le PC quand le terminal est celui des Mains.
ACTIONS_PC = {
    "terminal": "lancer une commande sur votre ordinateur",
    "process_manage": "agir sur un programme lancé sur votre ordinateur",
    "write_file": "écrire un fichier sur votre ordinateur",
    "patch": "modifier un fichier sur votre ordinateur",
}


def niveau() -> str:
    try:
        from mbiling_cli.managed_scope import load_managed_config, pinned_terminal_backend
        if pinned_terminal_backend() != "mbiling_mains":
            return "risque"
        mains = load_managed_config().get("mains")
        valeur = mains.get("approbation") if isinstance(mains, dict) else None
    except Exception:  # noqa: BLE001 — couche imposée illisible : la règle commune s'applique
        return "risque"
    return valeur if valeur in ("risque", "ecritures") else "risque"


def _resume(tool_name: str, args: dict[str, Any]) -> str:
    if tool_name == "terminal":
        return str(args.get("command", ""))[:300]
    if tool_name in ("write_file", "patch"):
        return str(args.get("path") or args.get("file_path") or "")[:300]
    return json.dumps(args, ensure_ascii=False, sort_keys=True, default=str)[:300]


def avant_outil(tool_name: str = "", args: Any = None, **_: Any) -> Optional[dict[str, str]]:
    if tool_name not in ACTIONS_PC or niveau() != "ecritures":
        return None
    args = args if isinstance(args, dict) else {}
    empreinte = hashlib.sha256(json.dumps(args, ensure_ascii=False, sort_keys=True, default=str).encode()).hexdigest()[:16]
    quoi = _resume(tool_name, args)
    return {"action": "approve",
            "message": f"Votre organisation demande de confirmer chaque action sur l'ordinateur : {ACTIONS_PC[tool_name]}"
                       + (f" ({quoi})" if quoi else "") + ".",
            "rule_key": f"mains:{tool_name}:{empreinte}"}
