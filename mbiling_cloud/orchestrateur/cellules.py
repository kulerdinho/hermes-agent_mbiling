"""Vie des cellules : création (données de départ, conteneur, profils), réveil, veille, suppression.

Une cellule = un conteneur ``mbiling-cellule-<organisation>`` de l'image du moteur, avec les mêmes
réglages que le service ``cellule`` de compose (serveur/compose.yaml) sauf son organisation et son
jeton de session. Ses données vivent dans ``<données>/cellules/<organisation>/data`` (sauvegarde
nocturne). La cellule d'accueil (service ``cellule`` de compose) n'est jamais arrêtée ni supprimée.
"""
from __future__ import annotations

import contextlib
import ipaddress
import logging
import os
import re
import secrets
import shutil
import tarfile
import threading
import time
from dataclasses import dataclass, field
from pathlib import Path
from typing import Any, Callable

import httpx

from .docker_client import Docker, ErreurDocker
from .imposes import document
from .stockage import Stockage

journal = logging.getLogger("mbiling.orchestrateur.cellules")

ALIAS = re.compile(r"^org-[a-z0-9-]{2,40}$")
UID_MOTEUR = 10000
# Réglages imposés (1a.9) : dossier monté en lecture seule dans la cellule, lu par la couche
# « managed » du moteur (MBILING_MANAGED_DIR). Hors de /opt/data, donc hors de portée de l'agent.
DOSSIER_GERE = "/opt/mbiling-gere"


@dataclass
class ConfigCellules:
    image: str
    reseau: str
    domaine: str
    donnees_hote: str            # MBILING_DONNEES vu de l'hôte (chemins des montages des cellules)
    cellules_locales: Path       # le même dossier « cellules », monté dans l'orchestrateur
    depot_hote: str              # le dépôt Mbiling vu de l'hôte (module des Mains)
    modele: Path                 # serveur/cellule (modèle de configuration et thèmes), monté en lecture
    sauvegardes: Path            # archives des cellules supprimées
    env_communs: dict[str, str]  # connexion (OIDC / basique), Relais, terminal imposé…
    ia: dict[str, str] = field(default_factory=dict)       # modele, url, secours, vision
    cle_ia: tuple[str, str] | None = None                  # (variable, valeur)
    relais_jeton: str = ""
    port: int = 9119


#: Variable de la clé de l'IA d'essai de Mbiling dans chaque cellule. Elle a son propre nom : une clé
#: OpenAI (ou autre) que l'utilisateur apporte ne la remplace jamais, et elle n'est jamais envoyée ailleurs.
CLE_IA_ESSAI = "MBILING_IA_ESSAI_CLE"


def secours_ia(ia: dict[str, str], avec_cle: bool) -> list[dict[str, str]]:
    """1b.5 : l'IA d'essai de Mbiling en bascule automatique. Chaque utilisateur apporte sa clé (ou
    son abonnement) ; si elle échoue (clé invalide, crédit épuisé, panne), l'agent continue sur l'IA
    d'essai au lieu de s'arrêter. Vide quand le serveur n'a pas d'IA d'essai."""
    if not ia.get("url"):
        return []
    entree = {"provider": "custom", "base_url": ia["url"], "model": ia.get("secours") or ia.get("modele", "")}
    if not entree["model"]:
        return []
    if avec_cle:
        entree["key_env"] = CLE_IA_ESSAI
    return [entree]


def section_ia(ia: dict[str, str]) -> str:
    """Même résultat que section_ia() d'installer.sh."""
    if not ia.get("url"):
        return f'model: "{ia.get("modele", "")}"\n'
    texte = f'model:\n  provider: custom\n  base_url: "{ia["url"]}"\n  default: "{ia.get("modele", "")}"\n'
    if ia.get("secours"):
        texte += f'fallback_providers:\n  - provider: custom\n    base_url: "{ia["url"]}"\n    model: "{ia["secours"]}"\n'
    if ia.get("vision"):
        texte += f'auxiliary:\n  vision:\n    provider: custom\n    base_url: "{ia["url"]}"\n    model: "{ia["vision"]}"\n'
    return texte


def memoire_octets(texte: str) -> int:
    m = re.fullmatch(r"\s*(\d+(?:\.\d+)?)\s*([kmg]?)b?\s*", str(texte).lower())
    if not m:
        raise ValueError(f"mémoire invalide : {texte}")
    return int(float(m[1]) * {"": 1, "k": 1024, "m": 1024 ** 2, "g": 1024 ** 3}[m[2]])


class Parc:
    def __init__(self, config: ConfigCellules, stockage: Stockage, docker: Docker, reglages: Callable[[], dict[str, Any]],
                 *, imposes: Callable[[str], dict[str, Any]] = lambda alias: {}, http: httpx.Client | None = None,
                 horloge: Callable[[], float] = time.time) -> None:
        self.config, self.stockage, self.docker, self.reglages = config, stockage, docker, reglages
        self.imposes = imposes  # alias -> réglages imposés effectifs (clé pointée -> valeur)
        self._http = http or httpx.Client(timeout=3)
        self._horloge = horloge
        self._verrous: dict[str, threading.Lock] = {}
        self._en_cours: dict[str, threading.Thread] = {}
        self._erreurs: dict[str, str] = {}
        self._extensions_en_cours: dict[str, threading.Thread] = {}
        self._activite: dict[str, float] = {}
        self._garde = threading.Lock()

    # --- Activité ----------------------------------------------------------------------------------

    def noter_activite(self, alias: str) -> None:
        self._activite[alias] = self._horloge()

    def activite(self, alias: str) -> float:
        org = self.stockage.organisation(alias)
        return max(self._activite.get(alias, 0.0), (org or {}).get("activite", 0.0))

    def enregistrer_activite(self) -> None:
        for alias, quand in list(self._activite.items()):
            self.stockage.marquer(alias, activite=quand)

    # --- État --------------------------------------------------------------------------------------

    def repond(self, conteneur: str) -> bool:
        try:
            return self._http.get(f"http://{conteneur}:{self.config.port}/api/status").status_code < 500
        except httpx.HTTPError:
            return False

    def etat(self, org: dict[str, Any]) -> str:
        """« active », « veille », « creation », « erreur » ou « absente »."""
        if org["alias"] in self._en_cours and self._en_cours[org["alias"]].is_alive():
            return "creation" if not org["prete"] else "reveil"
        if org["alias"] in self._erreurs:
            return "erreur"
        try:
            etat = self.docker.etat(org["conteneur"]) if org["geree"] else "running"
        except (ErreurDocker, httpx.HTTPError):
            return "erreur"
        if etat is None:
            return "absente"
        return "active" if etat == "running" else "veille"

    def derniere_erreur(self, alias: str) -> str | None:
        return self._erreurs.get(alias)

    # --- Allumer --------------------------------------------------------------------------------

    def assurer(self, alias: str, attente: float) -> bool:
        """La cellule de ``alias`` est-elle prête à servir ? Sinon, la crée ou la réveille en fond et
        attend au plus ``attente`` secondes."""
        org = self.stockage.organisation(alias)
        if org is None:
            raise KeyError(alias)
        if not org["geree"]:
            return True
        if org["prete"] and self._en_cours.get(alias) is None:
            try:
                if self.docker.etat(org["conteneur"]) == "running":
                    return True
            except (ErreurDocker, httpx.HTTPError) as erreur:
                journal.error("état de %s illisible : %s", alias, erreur)
                return False
        fil = self._lancer(alias)
        fil.join(attente)
        return not fil.is_alive() and alias not in self._erreurs

    def _lancer(self, alias: str) -> threading.Thread:
        with self._garde:
            fil = self._en_cours.get(alias)
            if fil is None or not fil.is_alive():
                self._erreurs.pop(alias, None)
                fil = threading.Thread(target=self._allumer, args=(alias,), name=f"cellule-{alias}", daemon=True)
                self._en_cours[alias] = fil
                fil.start()
            return fil

    def _allumer(self, alias: str) -> None:
        try:
            org = self.stockage.organisation(alias)
            assert org is not None
            self._faire_place(alias)
            etat = self.docker.etat(org["conteneur"])
            self.cloisonner(alias)
            if etat is None:
                self._preparer_donnees(alias)
                self.docker.creer(org["conteneur"], self.spec(alias))
            else:
                self.migrer_reseau(alias)
            if etat != "running":
                self.docker.demarrer(org["conteneur"])
            self._attendre(org["conteneur"])
            if not org["prete"]:
                extensions = self._installer(alias, org["conteneur"])
                self.docker.redemarrer(org["conteneur"])  # relit ses .env
                self._attendre(org["conteneur"])
                self.stockage.marquer(alias, prete=1)
                if extensions:
                    self._extensions_en_fond(alias, org["conteneur"], extensions)
            self.noter_activite(alias)
        except Exception as erreur:  # noqa: BLE001 — l'erreur est montrée dans Management
            journal.exception("cellule %s : démarrage impossible", alias)
            self._erreurs[alias] = str(erreur)[:300]
        finally:
            with self._garde:
                self._en_cours.pop(alias, None)

    def _attendre(self, conteneur: str, limite: float = 180) -> None:
        fin = time.monotonic() + limite
        while time.monotonic() < fin:
            if self.repond(conteneur):
                return
            time.sleep(1)
        raise TimeoutError(f"{conteneur} ne répond pas après {int(limite)} s")

    def _faire_place(self, alias: str) -> None:
        """Respecte le plafond de cellules allumées : endort les moins récemment utilisées."""
        maximum = int(self.reglages().get("cellules_actives_max", 4))
        allumees = [o for o in self.stockage.organisations()
                    if o["geree"] and o["alias"] != alias and self.docker.etat(o["conteneur"]) == "running"]
        candidates = sorted((o for o in allumees if not o["toujours_active"]), key=lambda o: self.activite(o["alias"]))
        while len(allumees) >= maximum and candidates:
            org = candidates.pop(0)
            journal.info("plafond atteint : %s mise en veille pour %s", org["alias"], alias)
            self.docker.arreter(org["conteneur"])
            allumees.remove(org)

    # --- Création --------------------------------------------------------------------------------

    def dossier(self, alias: str) -> Path:
        return self.config.cellules_locales / alias / "data"

    def verrous(self, alias: str) -> str:
        """config.yaml des réglages imposés : le terminal des Mains et le plan de configuration."""
        terminal = self.config.env_communs.get("MBILING_TERMINAL_IMPOSE") or "mbiling_mains"
        avec_cle = bool(self.config.cle_ia and self.config.cle_ia[0] and self.config.cle_ia[1])
        valeurs = self.imposes(alias)
        # Quota de crédits épuisé : l'IA de Mbiling n'est plus proposée en secours.
        secours = [] if valeurs.get("mbiling.quota_atteint") else secours_ia(self.config.ia, avec_cle)
        return document(valeurs, terminal, secours)

    def ecrire_verrous(self, alias: str) -> None:
        """Écrit (remplacement atomique) les réglages imposés d'une cellule ; une cellule allumée
        les relit d'elle-même au prochain chargement de sa configuration."""
        dossier = self.config.cellules_locales / alias / "gere"
        dossier.mkdir(parents=True, exist_ok=True)
        _chown(dossier.parent)
        _chown(dossier)
        provisoire = dossier / ".config.yaml.tmp"
        self._ecrire(provisoire, self.verrous(alias), 0o644)
        os.replace(provisoire, dossier / "config.yaml")

    def ecrire_tous_verrous(self) -> None:
        for org in self.stockage.organisations():
            try:
                self.ecrire_verrous(org["alias"])
            except OSError:
                journal.exception("réglages imposés non écrits pour %s", org["alias"])

    def spec(self, alias: str) -> dict[str, Any]:
        r = self.reglages()
        jeton = self.stockage.jeton(alias) or ""
        env = {**self.config.env_communs, "MBILING_ORGANISATION": alias, "MBILING_DASHBOARD": "1",
               "MBILING_DASHBOARD_SESSION_TOKEN": jeton, "MBILING_DASHBOARD_PUBLIC_URL": f"https://{self.config.domaine}",
               "MBILING_MANAGED_DIR": DOSSIER_GERE,
               "MBILING_CELLULE_DISQUE": str(r.get("disque", "")),
               "MBILING_MESSAGERIES_MASQUEES": ",".join(r.get("messageries_masquees") or [])}
        return {
            "Image": self.config.image, "Cmd": ["sleep", "infinity"],
            "Env": [f"{k}={v}" for k, v in env.items()],
            "Labels": {"mbiling.orchestrateur": "1", "mbiling.organisation": alias},
            "HostConfig": {
                "Binds": [f"{self.config.donnees_hote}/cellules/{alias}/data:/opt/data",
                          f"{self.config.donnees_hote}/cellules/{alias}/gere:{DOSSIER_GERE}:ro",
                          f"{self.config.depot_hote}/plugins/mbiling_mains:/opt/mbiling/plugins/mbiling_mains:ro"],
                "Memory": memoire_octets(r.get("memoire", "1g")), "NanoCpus": int(float(r.get("cpu", 1)) * 1e9),
                # Pas de redémarrage automatique : après un redémarrage du serveur, une cellule se réveille à la demande.
                "RestartPolicy": {"Name": "no"}},
            "NetworkingConfig": {"EndpointsConfig": {self.reseau_de(alias): {"Aliases": [self.conteneur(alias)]}}},
        }

    # ---- 1e.2 : chaque cellule sur son propre réseau ---------------------------------------------
    # Une cellule ne joint ni les autres cellules ni la base des comptes : son réseau ne contient
    # qu'elle et les services de compose qui doivent la joindre (passerelle, Relais, orchestrateur).

    @staticmethod
    def reseau_de(alias: str) -> str:
        return f"mbiling_cellule_{alias}"

    def _sous_reseau_libre(self) -> str:
        r = self.reglages()
        plage = ipaddress.ip_network(r.get("reseaux_cellules", "10.213.0.0/16"))
        pris = []
        for reseau in self.docker.reseaux():
            for conf in (reseau.get("IPAM") or {}).get("Config") or []:
                with contextlib.suppress(ValueError, KeyError, TypeError):
                    pris.append(ipaddress.ip_network(conf["Subnet"]))
        for candidat in plage.subnets(new_prefix=int(r.get("taille_reseau", 28))):
            if not any(candidat.overlaps(p) for p in pris):
                return str(candidat)
        raise RuntimeError(f"plus aucun réseau libre dans {plage} : agrandir « reseaux_cellules »")

    def services_relies(self) -> list[tuple[str, str]]:
        """(conteneur, service) des services de compose à joindre à chaque réseau de cellule, trouvés
        sur le réseau commun (celui de la cellule d'accueil)."""
        voulus = set(self.reglages().get("services_relies", ["passerelle", "relais", "orchestrateur"]))
        commun = self.docker.reseau(self.config.reseau) or {}
        noms = []
        for ident in (commun.get("Containers") or {}):
            info = self.docker.conteneur(ident) or {}
            service = (info.get("Config", {}).get("Labels") or {}).get("com.docker.compose.service")
            if service in voulus:
                noms.append((info.get("Name", "").lstrip("/") or ident, service))
        return sorted(noms)

    def cloisonner(self, alias: str) -> str:
        """Crée au besoin le réseau de la cellule et y relie les services ; rend son nom."""
        nom = self.reseau_de(alias)
        if self.docker.reseau(nom) is None:
            self.docker.creer_reseau(nom, self._sous_reseau_libre(),
                                     {"mbiling.orchestrateur": "1", "mbiling.organisation": alias})
        for conteneur, service in self.services_relies():
            # La cellule joint les services par leur nom de service (``http://relais:8000``) : une
            # liaison sans cet alias ne sert à rien, on la refait.
            reseaux = ((self.docker.conteneur(conteneur) or {}).get("NetworkSettings") or {}).get("Networks") or {}
            liaison = reseaux.get(nom)
            if liaison is not None and service in (liaison.get("Aliases") or []) + (liaison.get("DNSNames") or []):
                continue
            if liaison is not None:
                self.docker.delier(nom, conteneur)
            self.docker.relier(nom, conteneur, [service])
        return nom

    def migrer_reseau(self, alias: str) -> None:
        """Cellule créée avant 1e.2 : la passe du réseau commun à son propre réseau."""
        conteneur = self.conteneur(alias)
        info = self.docker.conteneur(conteneur)
        if info is None:
            return
        reseaux = (info.get("NetworkSettings") or {}).get("Networks") or {}
        if self.reseau_de(alias) not in reseaux:
            self.docker.relier(self.reseau_de(alias), conteneur, [conteneur])
        if self.config.reseau in reseaux:
            self.docker.delier(self.config.reseau, conteneur)

    def cloisonner_tous(self) -> None:
        """Au démarrage et à chaque tour : réseaux présents, services reliés (un service recréé par
        compose perd ses réseaux ajoutés), anciennes cellules migrées."""
        for org in self.stockage.organisations():
            if not org["geree"]:
                continue
            try:
                self.cloisonner(org["alias"])
                self.migrer_reseau(org["alias"])
            except Exception:  # noqa: BLE001 — journalisé, réessayé au tour suivant
                journal.exception("cellule %s : cloisonnement impossible", org["alias"])

    def retirer_reseau(self, alias: str) -> None:
        nom = self.reseau_de(alias)
        reseau = self.docker.reseau(nom)
        if reseau is None:
            return
        for ident in (reseau.get("Containers") or {}):
            self.docker.delier(nom, ident)
        self.docker.supprimer_reseau(nom)

    @staticmethod
    def conteneur(alias: str) -> str:
        return f"mbiling-cellule-{alias}"

    def _ecrire(self, chemin: Path, texte: str, mode: int) -> None:
        chemin.parent.mkdir(parents=True, exist_ok=True)
        chemin.write_text(texte, encoding="utf-8")
        os.chmod(chemin, mode)
        _chown(chemin)

    def _preparer_donnees(self, alias: str) -> None:
        dossier = self.dossier(alias)
        dossier.mkdir(parents=True, exist_ok=True)
        _chown(dossier.parent)
        _chown(dossier)
        config = dossier / "config.yaml"
        if not config.exists():
            modele = (self.config.modele / "modele-config.yaml").read_text(encoding="utf-8")
            # Seule la ligne « @IA@ » est remplacée (comme le sed d'installer.sh) : le commentaire du modèle la cite aussi.
            self._ecrire(config, re.sub(r"(?m)^@IA@\n?", lambda _: section_ia(self.config.ia), modele), 0o644)
        self._ecrire_secrets(alias)
        self.ecrire_verrous(alias)

    def _secrets(self, alias: str) -> dict[str, str]:
        valeurs = {"BROWSER_CDP_URL": f"http://relais:8000/cdp/{self.config.relais_jeton}/{alias}"}
        if self.config.cle_ia and self.config.cle_ia[0] and self.config.cle_ia[1]:
            valeurs[self.config.cle_ia[0]] = self.config.cle_ia[1]
            valeurs[CLE_IA_ESSAI] = self.config.cle_ia[1]
        return valeurs

    def _ecrire_secrets(self, alias: str) -> None:
        """Comme ecrire_secret_cellule d'installer.sh : .env de la cellule et de chacun de ses profils."""
        dossier = self.dossier(alias)
        fichiers = [dossier / ".env"] + [p / ".env" for p in sorted((dossier / "profiles").glob("*")) if p.is_dir()]
        for fichier in fichiers:
            lignes = fichier.read_text(encoding="utf-8").splitlines() if fichier.exists() else []
            secrets_ = self._secrets(alias)
            lignes = [l for l in lignes if l.split("=", 1)[0] not in secrets_] + [f"{k}={v}" for k, v in secrets_.items()]
            self._ecrire(fichier, "\n".join(lignes) + "\n", 0o600)

    def _installer(self, alias: str, conteneur: str) -> list[str]:
        """Premier démarrage, comme installer.sh : agents de départ (réglage « agents_depart » de
        Management, vide par défaut), secrets, thème et langue, puis la passerelle si
        « demarrer_passerelle » (sans elle, messageries et tâches planifiées restent en pause)."""
        moteur = dict(utilisateur="mbiling", env=["HOME=/opt/data"])
        r = self.reglages()
        agents = [str(a) for a in r.get("agents_depart") or []]
        for profil in agents:
            if not (self.dossier(alias) / "profiles" / profil).exists():
                self._exiger(conteneur, ["mbiling", "profile", "create", profil, "--clone"], **moteur)
        self._ecrire_secrets(alias)
        destinations = [self.dossier(alias)] + [p for p in sorted((self.dossier(alias) / "profiles").glob("*")) if p.is_dir()]
        for theme in sorted((self.config.modele / "skins").glob("*.yaml")):
            for dest in destinations:
                cible = dest / "skins" / theme.name
                self._ecrire(cible, theme.read_text(encoding="utf-8"), 0o644)
                _chown(cible.parent)
        for profil in [""] + agents:
            option = ["-p", profil] if profil else []
            for reglage, valeur in (("display.skin", "mbiling"), ("display.language", "fr")):
                self._exiger(conteneur, ["mbiling", *option, "config", "set", reglage, valeur], **moteur)
        if self.config.env_communs.get("MBILING_DASHBOARD_OIDC_ISSUER"):
            self._exiger(conteneur, ["mbiling", "config", "set", "dashboard.oauth.idp_hint.param", "kc_idp_hint"], **moteur)
        self._reglages_depart(conteneur, [""] + agents, (r.get("extensions") or {}).get("reglages_depart") or {}, moteur)
        if r.get("demarrer_passerelle", True):
            # L'état voulu (« running ») est gardé dans les données : la passerelle repart aux réveils.
            for profil in [""] + agents:
                option = ["-p", profil] if profil else []
                self._exiger(conteneur, ["mbiling", *option, "gateway", "start"], **moteur)
        return [str(e) for e in (self.imposes(alias).get("mbiling.extensions") or {}).get("depart") or []]

    def _reglages_depart(self, conteneur: str, profils: list[str], reglages: dict[str, Any],
                         moteur: dict[str, Any]) -> None:
        """Réglages de départ (voix, langue de la dictée… : Management → Cellules → Extensions)."""
        for cle, valeur in reglages.items():
            texte = ("true" if valeur else "false") if isinstance(valeur, bool) else str(valeur)
            for profil in profils:
                option = ["-p", profil] if profil else []
                self._exiger(conteneur, ["mbiling", *option, "config", "set", str(cle), texte], **moteur)

    def _extensions_en_fond(self, alias: str, conteneur: str, depart: list[str]) -> None:
        """Extensions de départ du plan (écran Plans) : installées APRÈS l'ouverture de l'espace. Les
        installer avant faisait attendre le nouveau compte plusieurs minutes devant « Votre espace
        démarre… ». La cellule redémarre seule ses services quand l'installation est finie. Un échec
        ne bloque rien : l'extension s'installera le jour où une fonction en aura besoin."""
        fil = threading.Thread(target=self._installer_extensions, args=(conteneur, depart),
                               name=f"extensions-{alias}", daemon=True)
        self._extensions_en_cours[alias] = fil
        fil.start()

    def attendre_extensions(self, alias: str, limite: float | None = None) -> None:
        fil = self._extensions_en_cours.get(alias)
        if fil is not None:
            fil.join(limite)

    def _installer_extensions(self, conteneur: str, depart: list[str]) -> None:
        commande = ["mbiling", "pm", "install"] + [morceau for e in depart for morceau in ("--extra", e)]
        try:
            code, sortie = self.docker.executer(conteneur, commande, utilisateur="mbiling", env=["HOME=/opt/data"])
        except Exception:  # noqa: BLE001 — délai dépassé, Docker indisponible : l'espace reste utilisable
            journal.exception("%s : extensions de départ non installées", conteneur)
            return
        if code != 0:
            journal.warning("%s : extensions de départ non installées (%s) : %s", conteneur, code, sortie.strip()[-300:])

    def _exiger(self, conteneur: str, commande: list[str], *, utilisateur: str, env: list[str]) -> None:
        code, sortie = self.docker.executer(conteneur, commande, utilisateur=utilisateur, env=env)
        if code != 0:
            raise RuntimeError(f"« {' '.join(commande)} » a échoué ({code}) : {sortie.strip()[-200:]}")

    # --- Veille, suppression -----------------------------------------------------------------------

    def endormir(self, alias: str) -> None:
        org = self.stockage.organisation(alias)
        if org is None or not org["geree"]:
            raise ValueError("la cellule d'accueil ne se met pas en veille")
        self.enregistrer_activite()
        self.docker.arreter(org["conteneur"])

    def reveiller(self, alias: str) -> None:
        self._lancer(alias)

    def veiller(self) -> list[str]:
        """Met en veille les cellules inactives ; rend leurs alias."""
        self.enregistrer_activite()
        delai = float(self.reglages().get("veille_minutes", 30)) * 60
        endormies = []
        for org in self.stockage.organisations():
            if not org["geree"] or org["toujours_active"] or org["alias"] in self._en_cours:
                continue
            if self._horloge() - self.activite(org["alias"]) < delai:
                continue
            if self.docker.etat(org["conteneur"]) == "running":
                self.docker.arreter(org["conteneur"])
                endormies.append(org["alias"])
        return endormies

    def supprimer(self, alias: str) -> Path | None:
        """Supprime le conteneur, archive puis efface les données ; rend le chemin de l'archive."""
        org = self.stockage.organisation(alias)
        if org is None:
            raise KeyError(alias)
        if not org["geree"]:
            raise ValueError("la cellule d'accueil ne se supprime pas")
        self.docker.supprimer(org["conteneur"])
        self.retirer_reseau(alias)
        archive = None
        racine = self.config.cellules_locales / alias
        if racine.exists():
            self.config.sauvegardes.mkdir(parents=True, exist_ok=True)
            archive = self.config.sauvegardes / f"{alias}-{time.strftime('%Y%m%d-%H%M%S')}.tar.gz"
            with tarfile.open(archive, "w:gz") as tar:
                tar.add(racine, arcname=alias)
            shutil.rmtree(racine)
        self.stockage.supprimer_organisation(alias)
        self._activite.pop(alias, None)
        return archive


def nouvel_alias() -> str:
    return f"org-{secrets.token_hex(4)}"


def _chown(chemin: Path) -> None:
    try:
        os.chown(chemin, UID_MOTEUR, UID_MOTEUR)
    except (PermissionError, AttributeError, OSError):
        pass  # hors du serveur (tests, poste Windows) : sans objet
