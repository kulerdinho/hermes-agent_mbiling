"""Adaptateur pawaPay (Merchant API v2) du cœur de paiement (1b.3).

Mode « Payment Page » : pawaPay héberge la page où le client choisit son opérateur mobile money et
saisit son numéro ; Mbiling n'a donc ni numéro de téléphone ni écran d'opérateur à gérer.

- Payer : ``POST /v2/paymentpage`` (``depositId`` = identifiant de l'intention, UUID v4) → page de
  pawaPay, valable 15 minutes ; au retour, le client revient sur « Mon abonnement ».
- Notification : pawaPay appelle ``/management/paiements/notification/pawapay``. On ne croit pas le
  corps sur parole : le statut est relu par ``GET /v2/deposits/{id}`` (« trust but verify »), ce qui
  dispense de vérifier la signature des notifications.
- Rapprochement : même lecture de statut ; ``NOT_FOUND`` = jamais arrivé chez pawaPay = échoué.
- Rembourser : ``POST /v2/refunds``.

Tous les réglages (environnement, adresses, langue, motif, pays, délai) viennent de Management ;
le jeton d'API y est chiffré. Aucun réglage n'est codé ici.
"""
from __future__ import annotations

import json
import logging
import re
import unicodedata
import uuid
from decimal import Decimal
from typing import Any, Callable

import httpx

from .paiements import SANS_DECIMALES

journal = logging.getLogger("mbiling.management.pawapay")

# Statut d'un dépôt chez pawaPay → statut d'une intention. Un statut inconnu reste « en attente » (et
# est journalisé) : ni succès ni échec par défaut.
_STATUTS = {"COMPLETED": "reussi", "FAILED": "echoue", "ACCEPTED": "en_attente", "ENQUEUED": "en_attente",
            "PROCESSING": "en_attente", "IN_RECONCILIATION": "en_attente"}


def montant_texte(montant: int, devise: str) -> str:
    """Unités mineures → chaîne décimale de pawaPay, sans zéros de fin (« 5000 », « 9.9 »)."""
    if devise.upper() in SANS_DECIMALES:
        return str(int(montant))
    texte = format(Decimal(int(montant)) / 100, "f")
    return texte.rstrip("0").rstrip(".") if "." in texte else texte


def message_client(texte: str) -> str | None:
    """« customerMessage » : 4 à 22 caractères [a-zA-Z0-9 ] ; sinon rien."""
    propre = unicodedata.normalize("NFKD", texte).encode("ascii", "ignore").decode()
    propre = re.sub(r"\s+", " ", re.sub(r"[^a-zA-Z0-9 ]", " ", propre)).strip()[:22].strip()
    return propre if len(propre) >= 4 else None


class ErreurPawapay(RuntimeError):
    pass


class FournisseurPawapay:
    nom = "pawapay"
    libelle = "pawaPay (mobile money)"

    def __init__(self, reglages: Callable[[], dict[str, Any]], jeton: Callable[[], str | None],
                 transport: httpx.BaseTransport | None = None) -> None:
        self._reglages = reglages
        self._jeton = jeton
        self._transport = transport

    def _client(self) -> tuple[httpx.Client, dict[str, Any]]:
        r = self._reglages()
        jeton = self._jeton()
        if not jeton:
            raise ErreurPawapay("jeton d'API pawaPay absent (Management → Paiements)")
        base = (r.get("urls") or {}).get(r.get("environnement", ""))
        if not base:
            raise ErreurPawapay(f"adresse de l'API pawaPay inconnue pour « {r.get('environnement')} »")
        return httpx.Client(base_url=base, timeout=float(r.get("delai_secondes") or 30), transport=self._transport,
                            headers={"Authorization": f"Bearer {jeton}"}), r

    # --- Payer -------------------------------------------------------------------------------------

    def demander(self, intention: dict[str, Any], retour: str) -> dict[str, Any]:
        client, r = self._client()
        corps: dict[str, Any] = {
            "depositId": intention["id"], "returnUrl": retour,
            "amountDetails": {"amount": montant_texte(intention["montant"], intention["devise"]),
                              "currency": intention["devise"]},
            "language": r.get("langue") or "FR", "reason": str(r.get("raison") or "")[:50] or None,
            "metadata": [{"organisation": intention["organisation"]}, {"plan": intention["plan"]}]}
        if r.get("pays"):
            corps["country"] = r["pays"]
        if (message := message_client(str(r.get("raison") or ""))) is not None:
            corps["customerMessage"] = message
        with client:
            rep = client.post("/v2/paymentpage", json={k: v for k, v in corps.items() if v is not None})
        donnees = _json(rep)
        if rep.status_code != 200 or not donnees.get("redirectUrl"):
            code = (donnees.get("failureReason") or {}).get("failureCode") or rep.status_code
            raise ErreurPawapay(f"page de paiement refusée ({code})")
        return {"statut": "en_attente", "reference_fournisseur": intention["id"], "redirection": donnees["redirectUrl"]}

    # --- Notifications et statut ------------------------------------------------------------------

    def lire_notification(self, corps: bytes, entetes: dict[str, str]) -> dict[str, Any] | None:
        try:
            donnees = json.loads(corps or b"{}")
        except ValueError:
            return None
        donnees = donnees.get("data", donnees) if isinstance(donnees, dict) else {}
        ident = str(donnees.get("depositId") or "")
        if not _uuid(ident):
            return None  # notification de remboursement ou inconnue : le rapprochement s'en charge
        # Le corps n'est qu'un signal : le statut fait foi chez pawaPay.
        return {"intention": ident, "statut": self.etat({"id": ident})}

    def etat(self, intention: dict[str, Any]) -> str:
        client, _ = self._client()
        with client:
            rep = client.get(f"/v2/deposits/{intention['id']}")
        rep.raise_for_status()
        donnees = _json(rep)
        if donnees.get("status") == "NOT_FOUND":
            return "echoue"
        statut = str((donnees.get("data") or {}).get("status") or "")
        if statut not in _STATUTS:
            journal.warning("statut pawaPay inconnu pour %s : %r (laissé en attente)", intention["id"], statut)
        return _STATUTS.get(statut, "en_attente")

    # --- Rembourser -------------------------------------------------------------------------------

    def rembourser(self, intention: dict[str, Any], montant: int) -> dict[str, Any]:
        client, _ = self._client()
        ident = str(uuid.uuid4())
        with client:
            rep = client.post("/v2/refunds", json={"refundId": ident, "depositId": intention["id"],
                                                   "amount": montant_texte(montant, intention["devise"]),
                                                   "currency": intention["devise"]})
        donnees = _json(rep)
        if rep.status_code != 200 or donnees.get("status") not in ("ACCEPTED", "DUPLICATE_IGNORED"):
            return {"statut": "echoue", "reference": ident}
        return {"statut": "en_attente", "reference": ident}


def _json(rep: httpx.Response) -> dict[str, Any]:
    try:
        donnees = rep.json()
    except ValueError:
        return {}
    return donnees if isinstance(donnees, dict) else {}


def _uuid(texte: str) -> bool:
    try:
        return str(uuid.UUID(texte)) == texte.lower()
    except ValueError:
        return False
