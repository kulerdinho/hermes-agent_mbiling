"""Magasin de Mbiling Projets, partagé par tous les agents d'une cellule.

Il vit à la racine de la cellule (``<racine>/projets/projets.db``), comme le tableau de tâches et
``shared-state.db`` : un projet appartient à l'organisation, pas à un agent. ``MBILING_PROJETS_DB`` le
déplace (essais). Le gabarit est copié dans le projet à sa création (avec sa version) : une modification
du catalogue ne change pas un projet en cours sans qu'on le décide.
"""

from __future__ import annotations

import json
import os
import secrets
import sqlite3
import time
from collections.abc import Iterable, Mapping
from pathlib import Path
from typing import Any

from mbiling_cli.projets.catalogue import Catalogue, CatalogueError

STATUTS_PROJET = ("brouillon", "en_cours", "en_pause", "termine", "archive")
SANTES = ("bon", "a_surveiller", "en_danger")
NATURES = ("agent", "humain")

_SCHEMA = """
CREATE TABLE IF NOT EXISTS projets (
    id               TEXT PRIMARY KEY,
    nom              TEXT NOT NULL,
    gabarit_id       TEXT NOT NULL,
    gabarit_version  INTEGER NOT NULL,
    gabarit_json     TEXT NOT NULL,
    description      TEXT NOT NULL DEFAULT '',
    objectif         TEXT NOT NULL DEFAULT '',
    client           TEXT NOT NULL DEFAULT '',
    responsable      TEXT NOT NULL DEFAULT '',
    date_debut       TEXT NOT NULL DEFAULT '',
    date_fin         TEXT NOT NULL DEFAULT '',
    statut           TEXT NOT NULL DEFAULT 'brouillon',
    sante            TEXT NOT NULL DEFAULT 'bon',
    sante_manuelle   INTEGER NOT NULL DEFAULT 0,
    confidentiel     INTEGER NOT NULL DEFAULT 0,
    champs_json      TEXT NOT NULL DEFAULT '{}',
    tableau          TEXT NOT NULL DEFAULT '',
    cree_le          REAL NOT NULL,
    modifie_le       REAL NOT NULL
);
CREATE TABLE IF NOT EXISTS jalons (
    id         INTEGER PRIMARY KEY AUTOINCREMENT,
    projet_id  TEXT NOT NULL,
    nom        TEXT NOT NULL,
    echeance   TEXT NOT NULL DEFAULT '',
    statut     TEXT NOT NULL DEFAULT 'a_venir'
);
CREATE TABLE IF NOT EXISTS membres (
    projet_id      TEXT NOT NULL,
    membre_id      TEXT NOT NULL,
    nature         TEXT NOT NULL,
    role_id        TEXT NOT NULL,
    niveau_action  INTEGER,
    ajoute_le      REAL NOT NULL,
    PRIMARY KEY (projet_id, membre_id, role_id)
);
CREATE TABLE IF NOT EXISTS cahier_versions (
    projet_id   TEXT NOT NULL,
    version     INTEGER NOT NULL,
    statut      TEXT NOT NULL,
    motif       TEXT NOT NULL DEFAULT '',
    auteur      TEXT NOT NULL DEFAULT '',
    cree_le     REAL NOT NULL,
    decide_par  TEXT NOT NULL DEFAULT '',
    decide_le   REAL,
    PRIMARY KEY (projet_id, version)
);
CREATE TABLE IF NOT EXISTS exigences (
    projet_id  TEXT NOT NULL,
    version    INTEGER NOT NULL,
    numero     TEXT NOT NULL,
    titre      TEXT NOT NULL,
    texte      TEXT NOT NULL DEFAULT '',
    priorite   TEXT NOT NULL DEFAULT '',
    criteres   TEXT NOT NULL DEFAULT '',
    source     TEXT NOT NULL DEFAULT '',
    statut     TEXT NOT NULL DEFAULT 'acceptee',
    PRIMARY KEY (projet_id, version, numero)
);
CREATE TABLE IF NOT EXISTS amendements (
    id               TEXT PRIMARY KEY,
    projet_id        TEXT NOT NULL,
    texte            TEXT NOT NULL,
    auteur           TEXT NOT NULL,
    version_base     INTEGER,
    version_cible    INTEGER,
    nouvelle_date_fin TEXT NOT NULL DEFAULT '',
    statut           TEXT NOT NULL DEFAULT 'soumis',
    analyse_json     TEXT NOT NULL DEFAULT '{}',
    cree_le          REAL NOT NULL,
    decide_par       TEXT NOT NULL DEFAULT '',
    decide_le        REAL,
    motif_decision   TEXT NOT NULL DEFAULT '',
    source_event_id  TEXT NOT NULL DEFAULT ''
);
CREATE TABLE IF NOT EXISTS taches (
    projet_id        TEXT NOT NULL,
    tache_id         TEXT NOT NULL,
    numeros_json     TEXT NOT NULL DEFAULT '[]',
    version          INTEGER,
    role_id          TEXT NOT NULL DEFAULT '',
    livrable_valide  INTEGER NOT NULL DEFAULT 0,
    PRIMARY KEY (projet_id, tache_id)
);
CREATE TABLE IF NOT EXISTS groupes (
    room_id      TEXT PRIMARY KEY,
    projet_id    TEXT NOT NULL,
    type_groupe  TEXT NOT NULL,
    animateur    TEXT NOT NULL DEFAULT '',
    objectif     TEXT NOT NULL DEFAULT '',
    critere_fin  TEXT NOT NULL DEFAULT '',
    ordre_du_jour TEXT NOT NULL DEFAULT '',
    echeance     TEXT NOT NULL DEFAULT '',
    dernier_seq  INTEGER NOT NULL DEFAULT 0,
    lie_le       REAL NOT NULL
);
CREATE TABLE IF NOT EXISTS registre (
    id           INTEGER PRIMARY KEY AUTOINCREMENT,
    projet_id    TEXT NOT NULL,
    room_id      TEXT NOT NULL DEFAULT '',
    event_id     TEXT NOT NULL DEFAULT '',
    type         TEXT NOT NULL,
    texte        TEXT NOT NULL,
    auteur       TEXT NOT NULL DEFAULT '',
    responsable  TEXT NOT NULL DEFAULT '',
    echeance     TEXT NOT NULL DEFAULT '',
    statut       TEXT NOT NULL DEFAULT 'ouvert',
    cree_le      REAL NOT NULL,
    UNIQUE (event_id, type, texte)
);
CREATE TABLE IF NOT EXISTS journal (
    id          INTEGER PRIMARY KEY AUTOINCREMENT,
    projet_id   TEXT NOT NULL,
    acteur      TEXT NOT NULL,
    action      TEXT NOT NULL,
    details_json TEXT NOT NULL DEFAULT '{}',
    cree_le     REAL NOT NULL
);
CREATE TABLE IF NOT EXISTS revues (
    id           INTEGER PRIMARY KEY AUTOINCREMENT,
    projet_id    TEXT NOT NULL,
    tache_id     TEXT NOT NULL,
    relecteur    TEXT NOT NULL,
    role_id      TEXT NOT NULL,
    verdict      TEXT NOT NULL,
    commentaire  TEXT NOT NULL DEFAULT '',
    cree_le      REAL NOT NULL
);
-- Mémoire de l'organisation : leçons apprises, sans nom de projet ni de client.
CREATE TABLE IF NOT EXISTS lecons (
    id           INTEGER PRIMARY KEY AUTOINCREMENT,
    gabarit_id   TEXT NOT NULL,
    texte        TEXT NOT NULL,
    origine      TEXT NOT NULL,
    validee      INTEGER NOT NULL DEFAULT 1,
    cree_le      REAL NOT NULL,
    UNIQUE (gabarit_id, texte)
);
-- Bibliothèque de documents du projet (cahier, maquettes, plaintes, relevés…) : le fichier est rangé à côté de
-- la base ; son texte extrait permet aux agents de le lire et de le citer. Une nouvelle version d'un même nom
-- remplace l'ancienne sans l'effacer.
CREATE TABLE IF NOT EXISTS documents (
    id           TEXT PRIMARY KEY,
    projet_id    TEXT NOT NULL,
    nom          TEXT NOT NULL,
    categorie    TEXT NOT NULL DEFAULT '',
    description  TEXT NOT NULL DEFAULT '',
    version      INTEGER NOT NULL DEFAULT 1,
    fichier      TEXT NOT NULL,
    taille       INTEGER NOT NULL,
    sha256       TEXT NOT NULL,
    texte        TEXT NOT NULL DEFAULT '',
    lecture      TEXT NOT NULL DEFAULT '',
    etat         TEXT NOT NULL DEFAULT 'actuel',
    ajoute_par   TEXT NOT NULL,
    ajoute_le    REAL NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_documents_projet ON documents(projet_id, etat);
CREATE INDEX IF NOT EXISTS idx_membres_membre ON membres(membre_id);
CREATE INDEX IF NOT EXISTS idx_registre_projet ON registre(projet_id, statut);
CREATE INDEX IF NOT EXISTS idx_journal_projet ON journal(projet_id, id);
"""


class ProjetError(ValueError):
    """Demande refusée : projet inconnu, rôle absent du gabarit, droit manquant, état incompatible."""


def chemin_base() -> Path:
    if override := os.environ.get("MBILING_PROJETS_DB", "").strip():
        return Path(override).expanduser()
    from mbiling_constants import get_default_mbiling_root

    return get_default_mbiling_root() / "projets" / "projets.db"


def ouvrir(chemin: Path | str | None = None) -> sqlite3.Connection:
    from mbiling_cli.sqlite_util import open_db

    return open_db(chemin or chemin_base(), db_label="projets", initialize=lambda c: c.executescript(_SCHEMA))


def _maintenant() -> float:
    return time.time()


def _ligne(row: sqlite3.Row | None) -> dict[str, Any] | None:
    return dict(row) if row is not None else None


def journaliser(conn: sqlite3.Connection, projet_id: str, acteur: str, action: str, **details: Any) -> None:
    conn.execute("INSERT INTO journal (projet_id, acteur, action, details_json, cree_le) VALUES (?,?,?,?,?)",
                 (projet_id, acteur, action, json.dumps(details, ensure_ascii=False, default=str), _maintenant()))


def lire_journal(conn: sqlite3.Connection, projet_id: str, limite: int = 200) -> list[dict[str, Any]]:
    rows = conn.execute("SELECT * FROM journal WHERE projet_id=? ORDER BY id DESC LIMIT ?", (projet_id, limite))
    return [{**dict(r), "details": json.loads(r["details_json"])} for r in rows]


# ---------------------------------------------------------------------------------------------- projets

def creer_projet(
    conn: sqlite3.Connection, catalogue: Catalogue, *, nom: str, gabarit_id: str, auteur: str,
    objectif: str = "", description: str = "", client: str = "", responsable: str = "",
    date_debut: str = "", date_fin: str = "", confidentiel: bool | None = None,
    champs: Mapping[str, Any] | None = None, tableau: str = "",
) -> str:
    if not nom.strip():
        raise ProjetError("le projet a besoin d'un nom")
    try:
        gabarit = catalogue.gabarit(gabarit_id)
    except CatalogueError as exc:
        raise ProjetError(str(exc)) from exc
    if date_debut and date_fin and date_fin < date_debut:
        raise ProjetError("la date de fin précède la date de début")
    projet_id = "prj-" + secrets.token_hex(6)
    maintenant = _maintenant()
    if confidentiel is None:
        confidentiel = bool(gabarit.get("etancheite_recommandee"))
    with conn:
        conn.execute(
            """INSERT INTO projets (id, nom, gabarit_id, gabarit_version, gabarit_json, description, objectif,
               client, responsable, date_debut, date_fin, statut, sante, confidentiel, champs_json, tableau,
               cree_le, modifie_le) VALUES (?,?,?,?,?,?,?,?,?,?,?,'brouillon','bon',?,?,?,?,?)""",
            (projet_id, nom.strip(), gabarit_id, int(catalogue.donnees.get("version", 1)),
             json.dumps(gabarit, ensure_ascii=False), description, objectif, client, responsable, date_debut,
             date_fin, int(bool(confidentiel)), json.dumps(dict(champs or {}), ensure_ascii=False), tableau,
             maintenant, maintenant))
        for phase in gabarit.get("phases", []):
            conn.execute("INSERT INTO jalons (projet_id, nom) VALUES (?, ?)", (projet_id, phase))
        journaliser(conn, projet_id, auteur, "projet_cree", gabarit=gabarit_id, nom=nom)
    return projet_id


def projet(conn: sqlite3.Connection, projet_id: str) -> dict[str, Any]:
    row = _ligne(conn.execute("SELECT * FROM projets WHERE id=?", (projet_id,)).fetchone())
    if row is None:
        raise ProjetError(f"projet « {projet_id} » inconnu")
    row["gabarit"] = json.loads(row.pop("gabarit_json"))
    row["champs"] = json.loads(row.pop("champs_json"))
    row["confidentiel"] = bool(row["confidentiel"])
    row["sante_manuelle"] = bool(row["sante_manuelle"])
    return row


def lister_projets(conn: sqlite3.Connection, *, visible_pour: str | None = None,
                   statuts: Iterable[str] | None = None) -> list[dict[str, Any]]:
    """Tous les projets ; avec ``visible_pour``, un projet confidentiel n'apparaît qu'à ses membres."""
    rows = [dict(r) for r in conn.execute("SELECT id, nom, gabarit_id, statut, sante, confidentiel, date_debut, "
                                           "date_fin, client FROM projets ORDER BY cree_le")]
    if statuts is not None:
        statuts = set(statuts)
        rows = [r for r in rows if r["statut"] in statuts]
    if visible_pour is not None:
        siens = {r["projet_id"] for r in conn.execute("SELECT projet_id FROM membres WHERE membre_id=?",
                                                      (visible_pour,))}
        rows = [r for r in rows if not r["confidentiel"] or r["id"] in siens]
    return rows


def modifier_projet(conn: sqlite3.Connection, projet_id: str, auteur: str, **valeurs: Any) -> None:
    permis = {"nom", "description", "objectif", "client", "responsable", "date_debut", "statut", "sante",
              "confidentiel", "tableau"}
    if inconnus := set(valeurs) - permis:
        raise ProjetError(f"champs non modifiables ici : {sorted(inconnus)}")
    if "statut" in valeurs and valeurs["statut"] not in STATUTS_PROJET:
        raise ProjetError(f"statut inconnu ; valeurs : {', '.join(STATUTS_PROJET)}")
    if "sante" in valeurs and valeurs["sante"] not in (*SANTES, "auto"):
        raise ProjetError(f"santé inconnue ; valeurs : {', '.join(SANTES)}, ou auto (rendre la main au pilote)")
    if "sante" in valeurs:
        # Une santé posée par un humain n'est plus recalculée par le pilote ; « auto » la lui rend.
        if valeurs["sante"] == "auto":
            valeurs.pop("sante")
            valeurs["sante_manuelle"] = 0
        else:
            valeurs["sante_manuelle"] = 1
    projet(conn, projet_id)
    if not valeurs:
        return
    if "confidentiel" in valeurs:
        valeurs["confidentiel"] = int(bool(valeurs["confidentiel"]))
    with conn:
        conn.execute(f"UPDATE projets SET {', '.join(f'{k}=?' for k in valeurs)}, modifie_le=? WHERE id=?",
                     (*valeurs.values(), _maintenant(), projet_id))
        journaliser(conn, projet_id, auteur, "projet_modifie", **valeurs)


def changer_date_fin(conn: sqlite3.Connection, projet_id: str, date_fin: str, *, valide_par: str) -> None:
    """La date de fin ne change que par une décision humaine nommée (``valide_par``)."""
    if not valide_par.strip():
        raise ProjetError("changer la date de fin demande la validation d'un humain")
    with conn:
        conn.execute("UPDATE projets SET date_fin=?, modifie_le=? WHERE id=?", (date_fin, _maintenant(), projet_id))
        journaliser(conn, projet_id, valide_par, "date_fin_changee", date_fin=date_fin)


def jalons(conn: sqlite3.Connection, projet_id: str) -> list[dict[str, Any]]:
    return [dict(r) for r in conn.execute("SELECT * FROM jalons WHERE projet_id=? ORDER BY id", (projet_id,))]


def dater_jalon(conn: sqlite3.Connection, projet_id: str, nom: str, echeance: str, auteur: str,
                statut: str | None = None) -> None:
    with conn:
        cur = conn.execute("UPDATE jalons SET echeance=?, statut=COALESCE(?, statut) WHERE projet_id=? AND nom=?",
                           (echeance, statut, projet_id, nom))
        if cur.rowcount == 0:
            conn.execute("INSERT INTO jalons (projet_id, nom, echeance, statut) VALUES (?,?,?,COALESCE(?, 'a_venir'))",
                         (projet_id, nom, echeance, statut))
        journaliser(conn, projet_id, auteur, "jalon_date", jalon=nom, echeance=echeance)


# ---------------------------------------------------------------------------------------------- équipe

def ajouter_membre(conn: sqlite3.Connection, catalogue: Catalogue, projet_id: str, *, membre_id: str,
                   nature: str, role_id: str, auteur: str, niveau_action: int | None = None) -> None:
    """Le rôle appartient à la participation au projet : le même agent peut tenir un autre rôle ailleurs."""
    if nature not in NATURES:
        raise ProjetError("nature : agent ou humain")
    if not membre_id.strip():
        raise ProjetError("membre sans identifiant")
    projet(conn, projet_id)
    try:
        role = catalogue.role(role_id) if nature == "agent" else catalogue.role_humain(role_id)
    except CatalogueError as exc:
        raise ProjetError(str(exc)) from exc
    if nature == "agent":
        niveau = int(role.get("niveau_action", 0)) if niveau_action is None else int(niveau_action)
        try:
            catalogue.niveau(niveau)
        except CatalogueError as exc:
            raise ProjetError(str(exc)) from exc
    else:
        niveau = None
    with conn:
        conn.execute("""INSERT INTO membres (projet_id, membre_id, nature, role_id, niveau_action, ajoute_le)
                        VALUES (?,?,?,?,?,?) ON CONFLICT(projet_id, membre_id, role_id)
                        DO UPDATE SET niveau_action=excluded.niveau_action, nature=excluded.nature""",
                     (projet_id, membre_id.strip(), nature, role_id, niveau, _maintenant()))
        journaliser(conn, projet_id, auteur, "membre_ajoute", membre=membre_id, role=role_id, niveau=niveau)


def retirer_membre(conn: sqlite3.Connection, projet_id: str, membre_id: str, auteur: str,
                   role_id: str | None = None) -> None:
    with conn:
        if role_id is None:
            conn.execute("DELETE FROM membres WHERE projet_id=? AND membre_id=?", (projet_id, membre_id))
        else:
            conn.execute("DELETE FROM membres WHERE projet_id=? AND membre_id=? AND role_id=?",
                         (projet_id, membre_id, role_id))
        journaliser(conn, projet_id, auteur, "membre_retire", membre=membre_id, role=role_id)


def membres(conn: sqlite3.Connection, projet_id: str) -> list[dict[str, Any]]:
    return [dict(r) for r in conn.execute(
        "SELECT * FROM membres WHERE projet_id=? ORDER BY nature, ajoute_le", (projet_id,))]


def roles_de(conn: sqlite3.Connection, projet_id: str, membre_id: str) -> list[dict[str, Any]]:
    return [dict(r) for r in conn.execute(
        "SELECT * FROM membres WHERE projet_id=? AND membre_id=?", (projet_id, membre_id))]


def droits_humain(conn: sqlite3.Connection, catalogue: Catalogue, projet_id: str, membre_id: str) -> set[str]:
    droits: set[str] = set()
    for ligne in roles_de(conn, projet_id, membre_id):
        if ligne["nature"] == "humain":
            try:
                droits |= set(catalogue.role_humain(ligne["role_id"]).get("droits", []))
            except CatalogueError:
                continue
    return droits


def exiger_droit(conn: sqlite3.Connection, catalogue: Catalogue, projet_id: str, membre_id: str, droit: str) -> None:
    """Le responsable du projet a tous les droits humains ; les autres, ceux de leurs rôles humains."""
    if membre_id and membre_id == projet(conn, projet_id)["responsable"]:
        return
    if droit not in droits_humain(conn, catalogue, projet_id, membre_id):
        raise ProjetError(f"« {membre_id} » n'a pas le droit « {droit} » sur ce projet")


def projets_de_membre(conn: sqlite3.Connection, membre_id: str) -> list[dict[str, Any]]:
    """Les projets d'un agent ou d'un humain, chacun avec ses rôles (un agent peut en avoir plusieurs)."""
    rows = conn.execute(
        """SELECT p.id, p.nom, p.statut, p.date_fin, m.role_id, m.niveau_action FROM membres m
           JOIN projets p ON p.id = m.projet_id WHERE m.membre_id=? AND p.statut NOT IN ('termine','archive')
           ORDER BY p.date_fin = '', p.date_fin, p.nom""", (membre_id,))
    resultat: dict[str, dict[str, Any]] = {}
    for r in rows:
        entree = resultat.setdefault(r["id"], {"id": r["id"], "nom": r["nom"], "statut": r["statut"],
                                               "date_fin": r["date_fin"], "roles": []})
        entree["roles"].append({"role_id": r["role_id"], "niveau_action": r["niveau_action"]})
    return list(resultat.values())


# ---------------------------------------------------------------------------------- cahier des charges

def version_en_vigueur(conn: sqlite3.Connection, projet_id: str) -> int | None:
    row = conn.execute("SELECT MAX(version) FROM cahier_versions WHERE projet_id=? AND statut='en_vigueur'",
                       (projet_id,)).fetchone()
    return int(row[0]) if row and row[0] is not None else None


def versions(conn: sqlite3.Connection, projet_id: str) -> list[dict[str, Any]]:
    return [dict(r) for r in conn.execute(
        "SELECT * FROM cahier_versions WHERE projet_id=? ORDER BY version", (projet_id,))]


def exigences(conn: sqlite3.Connection, projet_id: str, version: int | None = None) -> list[dict[str, Any]]:
    if version is None:
        version = version_en_vigueur(conn, projet_id)
        if version is None:
            return []
    return [dict(r) for r in conn.execute(
        "SELECT * FROM exigences WHERE projet_id=? AND version=? ORDER BY numero", (projet_id, version))]


def _champs_exigence(exigence: Mapping[str, Any]) -> tuple[str, ...]:
    numero = str(exigence.get("numero") or "").strip()
    titre = str(exigence.get("titre") or "").strip()
    if not numero or not titre:
        raise ProjetError("une exigence a un numéro et un titre")
    return (numero, titre, str(exigence.get("texte") or ""), str(exigence.get("priorite") or ""),
            str(exigence.get("criteres") or ""), str(exigence.get("source") or ""),
            str(exigence.get("statut") or "acceptee"))


def creer_version(conn: sqlite3.Connection, projet_id: str, exigences_version: Iterable[Mapping[str, Any]], *,
                  auteur: str, motif: str = "") -> int:
    """Nouvelle version en brouillon. Elle ne remplace la version en vigueur qu'une fois validée."""
    projet(conn, projet_id)
    lignes = [_champs_exigence(e) for e in exigences_version]
    if len({ligne[0] for ligne in lignes}) != len(lignes):
        raise ProjetError("deux exigences ont le même numéro")
    with conn:
        version = int(conn.execute("SELECT COALESCE(MAX(version), 0) + 1 FROM cahier_versions WHERE projet_id=?",
                                   (projet_id,)).fetchone()[0])
        conn.execute("INSERT INTO cahier_versions (projet_id, version, statut, motif, auteur, cree_le) "
                     "VALUES (?,?,?,?,?,?)", (projet_id, version, "brouillon", motif, auteur, _maintenant()))
        conn.executemany(
            "INSERT INTO exigences (projet_id, version, numero, titre, texte, priorite, criteres, source, statut) "
            "VALUES (?,?,?,?,?,?,?,?,?)", [(projet_id, version, *ligne) for ligne in lignes])
        journaliser(conn, projet_id, auteur, "version_creee", version=version, motif=motif, exigences=len(lignes))
    return version


def decider_version(conn: sqlite3.Connection, projet_id: str, version: int, *, accepte: bool, par: str,
                    motif: str = "") -> None:
    row = conn.execute("SELECT statut FROM cahier_versions WHERE projet_id=? AND version=?",
                       (projet_id, version)).fetchone()
    if row is None:
        raise ProjetError(f"version {version} inconnue")
    if row["statut"] != "brouillon":
        raise ProjetError(f"la version {version} est déjà {row['statut']}")
    with conn:
        if accepte:
            conn.execute("UPDATE cahier_versions SET statut='remplacee' WHERE projet_id=? AND statut='en_vigueur'",
                         (projet_id,))
        conn.execute("UPDATE cahier_versions SET statut=?, decide_par=?, decide_le=?, motif=CASE WHEN ?='' "
                     "THEN motif ELSE ? END WHERE projet_id=? AND version=?",
                     ("en_vigueur" if accepte else "refusee", par, _maintenant(), motif, motif, projet_id, version))
        journaliser(conn, projet_id, par, "version_acceptee" if accepte else "version_refusee", version=version)


# ---------------------------------------------------------------------------------------------- tâches

def lier_tache(conn: sqlite3.Connection, projet_id: str, tache_id: str, numeros: Iterable[str], *,
               auteur: str, role_id: str = "") -> None:
    numeros = sorted({str(n) for n in numeros})
    version = version_en_vigueur(conn, projet_id)
    with conn:
        conn.execute("""INSERT INTO taches (projet_id, tache_id, numeros_json, version, role_id) VALUES (?,?,?,?,?)
                        ON CONFLICT(projet_id, tache_id) DO UPDATE SET numeros_json=excluded.numeros_json,
                        version=excluded.version, role_id=CASE WHEN excluded.role_id='' THEN taches.role_id
                        ELSE excluded.role_id END""",
                     (projet_id, tache_id, json.dumps(numeros), version, role_id))
        journaliser(conn, projet_id, auteur, "tache_liee", tache=tache_id, exigences=numeros, version=version)


def taches(conn: sqlite3.Connection, projet_id: str) -> list[dict[str, Any]]:
    return [{**dict(r), "numeros": json.loads(r["numeros_json"]), "livrable_valide": bool(r["livrable_valide"])}
            for r in conn.execute("SELECT * FROM taches WHERE projet_id=? ORDER BY tache_id", (projet_id,))]


def enregistrer_revue(conn: sqlite3.Connection, projet_id: str, tache_id: str, *, relecteur: str, verdict: str,
                      commentaire: str = "") -> None:
    """Revue croisée : le relecteur tient dans le projet un autre rôle que celui de la tâche."""
    if verdict not in ("conforme", "a_corriger"):
        raise ProjetError("verdict : conforme ou a_corriger")
    ligne = conn.execute("SELECT role_id FROM taches WHERE projet_id=? AND tache_id=?", (projet_id, tache_id)).fetchone()
    if ligne is None:
        raise ProjetError(f"la tâche {tache_id} n'est pas reliée à ce projet")
    roles = [r["role_id"] for r in roles_de(conn, projet_id, relecteur)]
    autres = [r for r in roles if r != ligne["role_id"]]
    if not autres:
        raise ProjetError("la revue croisée demande un relecteur d'un autre rôle que celui de la tâche")
    with conn:
        conn.execute("INSERT INTO revues (projet_id, tache_id, relecteur, role_id, verdict, commentaire, cree_le) "
                     "VALUES (?,?,?,?,?,?,?)", (projet_id, tache_id, relecteur, autres[0], verdict, commentaire,
                                                _maintenant()))
        journaliser(conn, projet_id, relecteur, "revue", tache=tache_id, verdict=verdict)


def revues(conn: sqlite3.Connection, projet_id: str, tache_id: str) -> list[dict[str, Any]]:
    return [dict(r) for r in conn.execute(
        "SELECT * FROM revues WHERE projet_id=? AND tache_id=? ORDER BY id", (projet_id, tache_id))]


def valider_livrable(conn: sqlite3.Connection, catalogue: Catalogue, projet_id: str, tache_id: str, *,
                     par: str) -> None:
    """Un livrable validé est verrouillé : on ne le modifie plus, on crée une évolution. Si le gabarit exige
    une revue croisée, la dernière revue de la tâche doit être « conforme »."""
    exiger_droit(conn, catalogue, projet_id, par, "valider_livrable")
    if projet(conn, projet_id)["gabarit"].get("revue_obligatoire"):
        dernieres = revues(conn, projet_id, tache_id)
        if not dernieres or dernieres[-1]["verdict"] != "conforme":
            raise ProjetError("ce gabarit exige une revue croisée « conforme » avant de valider le livrable")
    with conn:
        cur = conn.execute("UPDATE taches SET livrable_valide=1 WHERE projet_id=? AND tache_id=?",
                           (projet_id, tache_id))
        if cur.rowcount == 0:
            raise ProjetError(f"la tâche {tache_id} n'est pas reliée à ce projet")
        journaliser(conn, projet_id, par, "livrable_valide", tache=tache_id)


def tache_verrouillee(conn: sqlite3.Connection, projet_id: str, tache_id: str) -> bool:
    row = conn.execute("SELECT livrable_valide FROM taches WHERE projet_id=? AND tache_id=?",
                       (projet_id, tache_id)).fetchone()
    return bool(row and row[0])


# ---------------------------------------------------------------------------------------------- groupes

def lier_groupe(conn: sqlite3.Connection, catalogue: Catalogue, projet_id: str, room_id: str, *, auteur: str,
                type_groupe: str = "projet", animateur: str = "", objectif: str = "", critere_fin: str = "",
                ordre_du_jour: str = "", echeance: str = "") -> None:
    projet(conn, projet_id)
    try:
        type_info = catalogue.type_groupe(type_groupe)
    except CatalogueError as exc:
        raise ProjetError(str(exc)) from exc
    with conn:
        conn.execute(
            """INSERT INTO groupes (room_id, projet_id, type_groupe, animateur, objectif, critere_fin, ordre_du_jour,
               echeance, lie_le) VALUES (?,?,?,?,?,?,?,?,?) ON CONFLICT(room_id) DO UPDATE SET
               projet_id=excluded.projet_id, type_groupe=excluded.type_groupe, animateur=excluded.animateur,
               objectif=excluded.objectif, critere_fin=excluded.critere_fin, ordre_du_jour=excluded.ordre_du_jour,
               echeance=excluded.echeance""",
            (room_id, projet_id, type_groupe, animateur, objectif,
             critere_fin or str(type_info.get("critere_fin_defaut") or ""), ordre_du_jour, echeance, _maintenant()))
        journaliser(conn, projet_id, auteur, "groupe_lie", groupe=room_id, type=type_groupe)


def groupe(conn: sqlite3.Connection, room_id: str) -> dict[str, Any] | None:
    return _ligne(conn.execute("SELECT * FROM groupes WHERE room_id=?", (room_id,)).fetchone())


def groupes_du_projet(conn: sqlite3.Connection, projet_id: str) -> list[dict[str, Any]]:
    return [dict(r) for r in conn.execute("SELECT * FROM groupes WHERE projet_id=? ORDER BY lie_le", (projet_id,))]


def avancer_groupe(conn: sqlite3.Connection, room_id: str, seq: int) -> None:
    with conn:
        conn.execute("UPDATE groupes SET dernier_seq=MAX(dernier_seq, ?) WHERE room_id=?", (int(seq), room_id))


# ---------------------------------------------------------------------------------------------- registre

def ajouter_au_registre(conn: sqlite3.Connection, projet_id: str, *, type: str, texte: str, auteur: str = "",
                        room_id: str = "", event_id: str = "", responsable: str = "", echeance: str = "") -> bool:
    """Idempotent par (message, type, texte) : relire un groupe n'inscrit rien deux fois."""
    with conn:
        cur = conn.execute(
            """INSERT OR IGNORE INTO registre (projet_id, room_id, event_id, type, texte, auteur, responsable,
               echeance, cree_le) VALUES (?,?,?,?,?,?,?,?,?)""",
            (projet_id, room_id, event_id, type, texte.strip(), auteur, responsable, echeance, _maintenant()))
        return cur.rowcount > 0


def registre(conn: sqlite3.Connection, projet_id: str, *, statut: str | None = "ouvert",
             types: Iterable[str] | None = None, limite: int = 200) -> list[dict[str, Any]]:
    sql, params = "SELECT * FROM registre WHERE projet_id=?", [projet_id]
    if statut is not None:
        sql, params = sql + " AND statut=?", [*params, statut]
    if types is not None:
        types = list(types)
        sql += f" AND type IN ({','.join('?' * len(types))})"
        params += types
    return [dict(r) for r in conn.execute(sql + " ORDER BY id DESC LIMIT ?", (*params, limite))]


def clore_entree(conn: sqlite3.Connection, projet_id: str, entree_id: int, auteur: str) -> None:
    with conn:
        conn.execute("UPDATE registre SET statut='clos' WHERE projet_id=? AND id=?", (projet_id, entree_id))
        journaliser(conn, projet_id, auteur, "registre_clos", entree=entree_id)


# ------------------------------------------------------------------------------ mémoire de l'organisation

def _anonymiser(texte: str, mots: list[str]) -> str:
    for mot in sorted((m for m in mots if m and len(m) > 2), key=len, reverse=True):
        texte = texte.replace(mot, "[…]")
    return texte


def capitaliser_lecons(conn: sqlite3.Connection, projet_id: str, *, par: str) -> dict[str, int]:
    """Verse les leçons du projet ([LEÇON] dans ses groupes) dans la mémoire de l'organisation, sans le nom du
    projet ni du client. Un projet confidentiel les verse en attente de validation humaine."""
    p = projet(conn, projet_id)
    entrees = registre(conn, projet_id, statut=None, types=["lecon"], limite=10_000)
    ajoutees = 0
    with conn:
        for e in entrees:
            texte = _anonymiser(e["texte"], [p["nom"], p["client"]]).strip()
            cur = conn.execute("INSERT OR IGNORE INTO lecons (gabarit_id, texte, origine, validee, cree_le) "
                               "VALUES (?,?,?,?,?)", (p["gabarit_id"], texte, "projet", int(not p["confidentiel"]),
                                                      _maintenant()))
            ajoutees += cur.rowcount
        journaliser(conn, projet_id, par, "lecons_capitalisees", nombre=ajoutees)
    return {"lecons": ajoutees, "en_attente": ajoutees if p["confidentiel"] else 0}


def valider_lecon(conn: sqlite3.Connection, lecon_id: int) -> None:
    with conn:
        conn.execute("UPDATE lecons SET validee=1 WHERE id=?", (lecon_id,))


def lecons(conn: sqlite3.Connection, gabarit_id: str, *, limite: int = 10, en_attente: bool = False
           ) -> list[dict[str, Any]]:
    return [dict(r) for r in conn.execute(
        "SELECT * FROM lecons WHERE gabarit_id=? AND validee=? ORDER BY id DESC LIMIT ?",
        (gabarit_id, 0 if en_attente else 1, limite))]
