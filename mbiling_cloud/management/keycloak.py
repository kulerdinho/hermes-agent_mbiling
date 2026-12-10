"""Appels de Management au serveur de comptes (Keycloak), par le réseau interne du serveur.

Deux usages :
- la connexion des administrateurs (échange du code, clés de signature des jetons) ;
- l'API d'administration, avec le compte de service du client ``management-api`` (rôles
  ``manage-realm`` et ``view-users`` du royaume) : réglages d'emails, double authentification.

Les jetons portent l'adresse PUBLIQUE du serveur de comptes (``emetteur``) ; les appels passent par
son adresse INTERNE (``interne``), sans faire le tour par Internet.
"""
from __future__ import annotations

import time
from typing import Any

import httpx
import jwt


class ErreurComptes(RuntimeError):
    pass


class Keycloak:
    def __init__(self, *, interne: str, royaume: str, emetteur: str, client_id: str, client_secret: str,
                 api_client_id: str, api_client_secret: str, transport: httpx.BaseTransport | None = None) -> None:
        self.emetteur = emetteur.rstrip("/")
        self._oidc = f"{interne.rstrip('/')}/realms/{royaume}/protocol/openid-connect"
        self._admin = f"{interne.rstrip('/')}/admin/realms/{royaume}"
        self._client = (client_id, client_secret)
        self._api = (api_client_id, api_client_secret)
        self._http = httpx.Client(timeout=15, transport=transport)
        self._cles: dict[str, Any] = {}
        self._cles_le = 0.0
        self._jeton_api: tuple[str, float] | None = None

    # --- Connexion des administrateurs ----------------------------------------------------------

    @property
    def page_connexion(self) -> str:
        return f"{self.emetteur}/protocol/openid-connect/auth"

    @property
    def page_deconnexion(self) -> str:
        return f"{self.emetteur}/protocol/openid-connect/logout"

    def echanger_code(self, code: str, redirect_uri: str, verificateur: str) -> dict[str, Any]:
        rep = self._http.post(f"{self._oidc}/token", data={
            "grant_type": "authorization_code", "code": code, "redirect_uri": redirect_uri,
            "client_id": self._client[0], "client_secret": self._client[1], "code_verifier": verificateur})
        if rep.status_code != 200:
            raise ErreurComptes(f"échange du code refusé ({rep.status_code})")
        return rep.json()

    def _cle(self, kid: str) -> Any:
        # Les clés changent rarement : relues au plus toutes les 10 min, ou si une clé inconnue arrive.
        if kid not in self._cles or time.time() - self._cles_le > 600:
            rep = self._http.get(f"{self._oidc}/certs")
            rep.raise_for_status()
            self._cles = {k.key_id: k for k in jwt.PyJWKSet.from_dict(rep.json()).keys}
            self._cles_le = time.time()
        if kid not in self._cles:
            raise ErreurComptes("clé de signature inconnue")
        return self._cles[kid].key

    def verifier(self, jeton: str, *, audience: str | None, expiration: bool = True) -> dict[str, Any]:
        """Vérifie signature, émetteur, dates (et audience si donnée) ; rend le contenu du jeton.
        ``expiration=False`` accepte un jeton expiré (aiguillage : la cellule le rafraîchit ou le refuse)."""
        try:
            entete = jwt.get_unverified_header(jeton)
            return jwt.decode(jeton, self._cle(entete.get("kid", "")), algorithms=["RS256", "ES256"],
                              issuer=self.emetteur, audience=audience, leeway=60,
                              options={"verify_aud": audience is not None, "verify_exp": expiration})
        except jwt.PyJWTError as erreur:
            raise ErreurComptes(f"jeton refusé : {erreur}") from erreur

    # --- API d'administration -------------------------------------------------------------------

    def _entetes_api(self) -> dict[str, str]:
        if self._jeton_api is None or self._jeton_api[1] < time.time() + 30:
            rep = self._http.post(f"{self._oidc}/token", data={
                "grant_type": "client_credentials", "client_id": self._api[0], "client_secret": self._api[1]})
            if rep.status_code != 200:
                raise ErreurComptes(f"compte de service refusé ({rep.status_code})")
            corps = rep.json()
            self._jeton_api = (corps["access_token"], time.time() + int(corps.get("expires_in", 60)))
        return {"Authorization": f"Bearer {self._jeton_api[0]}"}

    def a_double_authentification(self, utilisateur: str) -> bool:
        rep = self._http.get(f"{self._admin}/users/{utilisateur}/credentials", headers=self._entetes_api())
        if rep.status_code != 200:
            raise ErreurComptes(f"lecture des facteurs de connexion impossible ({rep.status_code})")
        return any(c.get("type") == "otp" for c in rep.json())

    def chercher(self, texte: str, maximum: int) -> list[dict[str, Any]]:
        """Comptes dont l'email, le nom ou l'identifiant contient ``texte`` (sans ``*``, le serveur de
        comptes ne cherche qu'en début de mot : « gmail » ne trouverait pas marie@gmail.com)."""
        rep = self._http.get(f"{self._admin}/users", headers=self._entetes_api(),
                             params={"search": f"*{texte.strip('*')}*", "max": maximum, "briefRepresentation": "true"})
        if rep.status_code != 200:
            raise ErreurComptes(f"recherche des comptes impossible ({rep.status_code})")
        return rep.json()

    def utilisateur(self, utilisateur: str) -> dict[str, Any] | None:
        rep = self._http.get(f"{self._admin}/users/{utilisateur}", headers=self._entetes_api())
        if rep.status_code == 404:
            return None
        if rep.status_code != 200:
            raise ErreurComptes(f"lecture du compte impossible ({rep.status_code})")
        return rep.json()

    def roles_royaume(self, utilisateur: str) -> list[str]:
        rep = self._http.get(f"{self._admin}/users/{utilisateur}/role-mappings/realm", headers=self._entetes_api())
        if rep.status_code != 200:
            raise ErreurComptes(f"lecture des rôles impossible ({rep.status_code})")
        return [r["name"] for r in rep.json()]

    def activer(self, utilisateur: str, actif: bool) -> None:
        """Suspend (connexion impossible, données gardées) ou réactive un compte."""
        rep = self._http.put(f"{self._admin}/users/{utilisateur}", headers=self._entetes_api(), json={"enabled": actif})
        if rep.status_code != 204:
            raise ErreurComptes(f"le serveur de comptes a refusé le changement ({rep.status_code})")

    def sessions(self, utilisateur: str) -> list[dict[str, Any]]:
        """Sessions ouvertes du compte : id (le ``sid`` des jetons), ipAddress, start, lastAccess (ms),
        clients {id: clientId}."""
        rep = self._http.get(f"{self._admin}/users/{utilisateur}/sessions", headers=self._entetes_api())
        if rep.status_code != 200:
            raise ErreurComptes(f"lecture des sessions impossible ({rep.status_code})")
        return rep.json()

    def fermer_session(self, session: str) -> None:
        """Ferme une session ; le serveur de comptes prévient aussitôt les cellules (déconnexion poussée)."""
        rep = self._http.delete(f"{self._admin}/sessions/{session}", headers=self._entetes_api())
        if rep.status_code not in (204, 404):
            raise ErreurComptes(f"fermeture de la session impossible ({rep.status_code})")

    def deconnecter_partout(self, utilisateur: str) -> None:
        """Ferme toutes les sessions du compte (« Déconnecter tous mes appareils »)."""
        rep = self._http.post(f"{self._admin}/users/{utilisateur}/logout", headers=self._entetes_api())
        if rep.status_code != 204:
            raise ErreurComptes(f"déconnexion du compte impossible ({rep.status_code})")

    # --- Sécurité d'un compte (C7) ---------------------------------------------------------------

    def identifiants(self, utilisateur: str) -> list[dict[str, Any]]:
        """Facteurs de connexion du compte : type (password, otp, recovery-authn-codes…), id, createdDate."""
        rep = self._http.get(f"{self._admin}/users/{utilisateur}/credentials", headers=self._entetes_api())
        if rep.status_code != 200:
            raise ErreurComptes(f"lecture des facteurs de connexion impossible ({rep.status_code})")
        return rep.json()

    def supprimer_identifiant(self, utilisateur: str, identifiant: str) -> None:
        rep = self._http.delete(f"{self._admin}/users/{utilisateur}/credentials/{identifiant}", headers=self._entetes_api())
        if rep.status_code not in (204, 404):
            raise ErreurComptes(f"suppression du facteur de connexion impossible ({rep.status_code})")

    def _modifier_utilisateur(self, utilisateur: str, changer: Any) -> None:
        """Relit le compte entier, applique ``changer`` et le renvoie : un envoi partiel effacerait le reste."""
        compte = self.utilisateur(utilisateur)
        if compte is None:
            raise ErreurComptes("compte introuvable")
        changer(compte)
        rep = self._http.put(f"{self._admin}/users/{utilisateur}", headers=self._entetes_api(), json=compte)
        if rep.status_code != 204:
            raise ErreurComptes(f"le serveur de comptes a refusé le changement ({rep.status_code})")

    def poser_attributs(self, utilisateur: str, attributs: dict[str, str | None]) -> None:
        """Pose (ou retire, valeur ``None``) des attributs Mbiling du compte, invisibles pour l'utilisateur."""
        def changer(compte: dict[str, Any]) -> None:
            actuels = compte.setdefault("attributes", {}) or {}
            for cle, valeur in attributs.items():
                if valeur is None:
                    actuels.pop(cle, None)
                else:
                    actuels[cle] = [valeur]
            compte["attributes"] = actuels
        self._modifier_utilisateur(utilisateur, changer)

    def action_requise(self, utilisateur: str, action: str, presente: bool) -> None:
        """Ajoute ou retire une action demandée à la prochaine connexion (ex. CONFIGURE_TOTP)."""
        def changer(compte: dict[str, Any]) -> None:
            actions = [a for a in compte.get("requiredActions") or [] if a != action]
            compte["requiredActions"] = actions + [action] if presente else actions
        self._modifier_utilisateur(utilisateur, changer)

    def tous(self, par_page: int = 200) -> list[dict[str, Any]]:
        comptes: list[dict[str, Any]] = []
        while True:
            rep = self._http.get(f"{self._admin}/users", headers=self._entetes_api(),
                                 params={"first": len(comptes), "max": par_page, "briefRepresentation": "false"})
            if rep.status_code != 200:
                raise ErreurComptes(f"liste des comptes impossible ({rep.status_code})")
            page = rep.json()
            comptes += page
            if len(page) < par_page:
                return comptes

    def avec_attribut(self, cle: str, valeur: str) -> list[dict[str, Any]]:
        rep = self._http.get(f"{self._admin}/users", headers=self._entetes_api(),
                             params={"q": f"{cle}:{valeur}", "max": 1000, "briefRepresentation": "false"})
        if rep.status_code != 200:
            raise ErreurComptes(f"recherche des comptes impossible ({rep.status_code})")
        return rep.json()

    def supprimer_utilisateur(self, utilisateur: str) -> None:
        rep = self._http.delete(f"{self._admin}/users/{utilisateur}", headers=self._entetes_api())
        if rep.status_code not in (204, 404):
            raise ErreurComptes(f"suppression du compte impossible ({rep.status_code})")

    # --- Inscription depuis le site public ------------------------------------------------------

    def existe(self, *, identifiant: str | None = None, email: str | None = None) -> bool:
        """Un compte porte-t-il exactement cet identifiant (nom d'utilisateur) ou cette adresse ?"""
        params = {"exact": "true", "max": 1, "briefRepresentation": "true"}
        if identifiant is not None:
            params["username"] = identifiant
        if email is not None:
            params["email"] = email
        rep = self._http.get(f"{self._admin}/users", headers=self._entetes_api(), params=params)
        if rep.status_code != 200:
            raise ErreurComptes(f"recherche des comptes impossible ({rep.status_code})")
        return bool(rep.json())

    def creer_utilisateur(self, representation: dict[str, Any]) -> str:
        """Crée un compte ; rend son id. ``ErreurComptes("existe")`` si l'identifiant ou l'email est pris."""
        rep = self._http.post(f"{self._admin}/users", headers=self._entetes_api(), json=representation)
        if rep.status_code == 409:
            raise ErreurComptes("existe")
        if rep.status_code != 201:
            raise ErreurComptes(f"création du compte refusée ({rep.status_code})")
        return rep.headers.get("location", "").rstrip("/").rsplit("/", 1)[-1]

    def poser_mot_de_passe(self, utilisateur: str, mot_de_passe: str) -> str | None:
        """Pose le mot de passe ; rend ``None`` si accepté, sinon la règle refusée (clé du serveur de comptes)."""
        rep = self._http.put(f"{self._admin}/users/{utilisateur}/reset-password", headers=self._entetes_api(),
                             json={"type": "password", "value": mot_de_passe, "temporary": False})
        if rep.status_code == 204:
            return None
        if rep.status_code == 400:
            try:
                corps = rep.json()
            except ValueError:
                corps = {}
            return str(corps.get("error") or corps.get("errorMessage") or "invalidPasswordMessage")
        raise ErreurComptes(f"mot de passe refusé ({rep.status_code})")

    def royaume(self) -> dict[str, Any]:
        rep = self._http.get(self._admin, headers=self._entetes_api())
        if rep.status_code != 200:
            raise ErreurComptes(f"lecture du serveur de comptes impossible ({rep.status_code})")
        return rep.json()

    # --- Réglages partagés du royaume ------------------------------------------------------------
    # Management les règle ; « Mon compte » les lit. Ils vivent dans les attributs du royaume
    # (préfixe « mbiling. »), seul endroit que les deux services voient.

    def reglages(self) -> dict[str, str]:
        rep = self._http.get(self._admin, headers=self._entetes_api())
        if rep.status_code != 200:
            raise ErreurComptes(f"lecture des réglages du serveur de comptes impossible ({rep.status_code})")
        return {k[len("mbiling."):]: v for k, v in (rep.json().get("attributes") or {}).items() if k.startswith("mbiling.")}

    def poser_reglages(self, reglages: dict[str, str]) -> None:
        rep = self._http.get(self._admin, headers=self._entetes_api())
        if rep.status_code != 200:
            raise ErreurComptes(f"lecture des réglages du serveur de comptes impossible ({rep.status_code})")
        attributs = {**(rep.json().get("attributes") or {}), **{f"mbiling.{k}": str(v) for k, v in reglages.items()}}
        rep = self._http.put(self._admin, headers=self._entetes_api(), json={"attributes": attributs})
        if rep.status_code not in (200, 204):
            raise ErreurComptes(f"le serveur de comptes a refusé les réglages ({rep.status_code})")

    def action_par_defaut(self, action: str, active: bool) -> None:
        """Demande (ou non) ``action`` à chaque nouveau compte."""
        rep = self._http.get(f"{self._admin}/authentication/required-actions/{action}", headers=self._entetes_api())
        if rep.status_code != 200:
            raise ErreurComptes(f"lecture de l'action {action} impossible ({rep.status_code})")
        rep = self._http.put(f"{self._admin}/authentication/required-actions/{action}", headers=self._entetes_api(),
                             json={**rep.json(), "enabled": True, "defaultAction": active})
        if rep.status_code not in (200, 204):
            raise ErreurComptes(f"réglage de l'action {action} refusé ({rep.status_code})")

    # --- Journal du serveur de comptes (C8) ------------------------------------------------------

    def evenements(self, *, utilisateur: str | None = None, premier: int = 0, maximum: int = 100) -> list[dict[str, Any]]:
        """Événements des comptes (connexions, échecs, changements de sécurité), du plus récent au plus ancien."""
        parametres: dict[str, Any] = {"first": premier, "max": maximum}
        if utilisateur:
            parametres["user"] = utilisateur
        rep = self._http.get(f"{self._admin}/events", headers=self._entetes_api(), params=parametres)
        if rep.status_code != 200:
            raise ErreurComptes(f"lecture du journal des comptes impossible ({rep.status_code})")
        return rep.json()

    def evenements_admin(self, *, premier: int = 0, maximum: int = 100) -> list[dict[str, Any]]:
        """Changements faits par les services (révocations, suppressions…), du plus récent au plus ancien."""
        rep = self._http.get(f"{self._admin}/admin-events", headers=self._entetes_api(),
                             params={"first": premier, "max": maximum})
        if rep.status_code != 200:
            raise ErreurComptes(f"lecture du journal d'administration impossible ({rep.status_code})")
        return rep.json()

    def regler_evenements(self, jours: int, types: list[str]) -> None:
        """Journal du serveur de comptes allumé pour ``types``, gardé ``jours`` jours (la copie
        inaltérable est chez Management)."""
        rep = self._http.get(f"{self._admin}/events/config", headers=self._entetes_api())
        if rep.status_code != 200:
            raise ErreurComptes(f"lecture du réglage du journal impossible ({rep.status_code})")
        rep = self._http.put(f"{self._admin}/events/config", headers=self._entetes_api(), json={
            **rep.json(), "eventsEnabled": True, "eventsExpiration": jours * 86400, "enabledEventTypes": types,
            "adminEventsEnabled": True, "adminEventsDetailsEnabled": False})
        if rep.status_code not in (200, 204):
            raise ErreurComptes(f"réglage du journal refusé ({rep.status_code})")

    # --- Inscription (C3) ------------------------------------------------------------------------

    def poser_inscription(self, ouverte: bool) -> None:
        """Ouvre ou ferme l'inscription libre. Ouverte, l'adresse email doit être vérifiée avant tout
        usage, ce qui exige que l'envoi des emails soit réglé (écran « Emails »). Les comptes se créent
        par le formulaire de Mbiling (Management → Inscription) : la page d'inscription du serveur de
        comptes lui-même reste fermée, elle ne passerait pas par ses vérifications."""
        rep = self._http.get(self._admin, headers=self._entetes_api())
        if rep.status_code != 200:
            raise ErreurComptes(f"lecture du serveur de comptes impossible ({rep.status_code})")
        royaume = rep.json()
        if ouverte and not (royaume.get("smtpServer") or {}).get("host"):
            raise ErreurComptes("envoi des emails non réglé")
        changement: dict[str, Any] = {"registrationAllowed": False}
        if ouverte:
            changement |= {"verifyEmail": True, "bruteForceProtected": True}
        rep = self._http.put(self._admin, headers=self._entetes_api(), json=changement)
        if rep.status_code not in (200, 204):
            raise ErreurComptes(f"le serveur de comptes a refusé l'inscription ({rep.status_code})")

    # --- Connexion avec Google (C4) --------------------------------------------------------------

    def fournisseur(self, alias: str) -> dict[str, Any] | None:
        rep = self._http.get(f"{self._admin}/identity-provider/instances/{alias}", headers=self._entetes_api())
        if rep.status_code == 404:
            return None
        if rep.status_code != 200:
            raise ErreurComptes(f"lecture du fournisseur {alias} impossible ({rep.status_code})")
        return rep.json()

    def poser_fournisseur(self, representation: dict[str, Any]) -> None:
        alias = representation["alias"]
        if self.fournisseur(alias) is None:
            rep = self._http.post(f"{self._admin}/identity-provider/instances", headers=self._entetes_api(), json=representation)
            attendu = (201,)
        else:
            rep = self._http.put(f"{self._admin}/identity-provider/instances/{alias}", headers=self._entetes_api(),
                                 json=representation)
            attendu = (200, 204)
        if rep.status_code not in attendu:
            raise ErreurComptes(f"le serveur de comptes a refusé le fournisseur {alias} ({rep.status_code})")

    def appliquer_smtp(self, smtp: dict[str, Any], mot_de_passe: str | None) -> None:
        """Pose les réglages d'envoi du royaume, et active la vérification des adresses."""
        serveur = {
            "host": smtp["serveur"], "port": str(smtp["port"]), "from": smtp["expediteur"],
            "fromDisplayName": smtp.get("nom_affiche") or "Mbiling",
            "ssl": "true" if int(smtp["port"]) == 465 else "false",
            "starttls": "true" if smtp.get("starttls", True) and int(smtp["port"]) != 465 else "false",
            "auth": "true" if smtp.get("identifiant") else "false",
            "user": smtp.get("identifiant") or "",
            "password": mot_de_passe or ""}
        rep = self._http.put(self._admin, headers=self._entetes_api(),
                             json={"smtpServer": serveur, "verifyEmail": True})
        if rep.status_code not in (200, 204):
            raise ErreurComptes(f"le serveur de comptes a refusé les réglages d'emails ({rep.status_code})")

    # --- Textes du royaume (1a.7) : remplacent ceux du thème, emails compris ---------------------

    def textes(self, langue: str) -> dict[str, str]:
        rep = self._http.get(f"{self._admin}/localization/{langue}", headers=self._entetes_api())
        if rep.status_code == 404:
            return {}
        if rep.status_code != 200:
            raise ErreurComptes(f"lecture des textes impossible ({rep.status_code})")
        return rep.json()

    def poser_texte(self, langue: str, cle: str, valeur: str) -> None:
        rep = self._http.put(f"{self._admin}/localization/{langue}/{cle}",
                             headers={**self._entetes_api(), "Content-Type": "text/plain; charset=utf-8"},
                             content=valeur.encode("utf-8"))
        if rep.status_code not in (200, 204):
            raise ErreurComptes(f"le serveur de comptes a refusé le texte {cle} ({rep.status_code})")

    def retirer_texte(self, langue: str, cle: str) -> None:
        rep = self._http.delete(f"{self._admin}/localization/{langue}/{cle}", headers=self._entetes_api())
        if rep.status_code not in (200, 204, 404):
            raise ErreurComptes(f"le serveur de comptes a refusé de retirer le texte {cle} ({rep.status_code})")
