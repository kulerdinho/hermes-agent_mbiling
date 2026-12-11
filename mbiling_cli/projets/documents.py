"""Bibliothèque de documents d'un projet : ce que le client fournit (cahier des charges, maquettes, plaintes,
relevés, exports, images…) et ce que l'équipe produit.

Le fichier est rangé à côté de la base des projets (``documents/<projet>/``) ; son texte est extrait une fois
(texte brut, Word, Excel, et PDF ou autres formats bureautiques quand le convertisseur du moteur est installé)
pour que les agents le lisent et citent leur source. Le carnet du projet liste les documents ; un agent lit
l'un d'eux avec ``mbiling projets document lire <id>``.

Rien ne s'efface : une nouvelle version d'un même nom remplace l'ancienne (état « remplace »), un retrait
passe l'état à « retire ». Les limites (taille, texte gardé) viennent du catalogue (« documents »).
"""

from __future__ import annotations

import hashlib
import re
import secrets
import sqlite3
from pathlib import Path
from typing import Any

from mbiling_cli.projets import stockage
from mbiling_cli.projets.catalogue import Catalogue
from mbiling_cli.projets.stockage import ProjetError

_SECOURS = {"taille_max_mo": 50, "texte_max_caracteres": 200_000, "apercu_caracteres": 160}
_TEXTE_BRUT = {".txt", ".md", ".csv", ".tsv", ".json", ".xml", ".html", ".htm", ".log", ".sql", ".yaml", ".yml",
               ".ini", ".conf", ".py", ".js", ".ts", ".java", ".cs", ".php", ".rb", ".go", ".sh", ".ps1"}
_IMAGES = {".png", ".jpg", ".jpeg", ".gif", ".webp", ".bmp", ".svg", ".tif", ".tiff"}


def reglages(catalogue: Catalogue) -> dict[str, int]:
    return {cle: int(valeur) for cle, valeur in
            {**_SECOURS, **dict(catalogue.donnees.get("documents") or {})}.items()}


def dossier(projet_id: str) -> Path:
    return stockage.chemin_base().parent / "documents" / projet_id


def _nom_sur(nom: str) -> str:
    nom = Path(str(nom or "").replace("\\", "/")).name.strip()
    if not nom or nom in {".", ".."}:
        raise ProjetError("le document doit avoir un nom de fichier")
    return re.sub(r"[^\w.\- ]+", "_", nom)[:180]


def extraire_texte(chemin: Path) -> tuple[str, str]:
    """(texte, lecture) : « texte », « image », « non_lu » (format sans lecteur) ou « erreur »."""
    extension = chemin.suffix.lower()
    if extension in _TEXTE_BRUT:
        return chemin.read_text(encoding="utf-8", errors="replace"), "texte"
    if extension in _IMAGES:
        return "", "image"
    try:
        from tools.read_extract import extract_document_text, is_extractable_document

        if not is_extractable_document(str(chemin)):
            return "", "non_lu"
        return extract_document_text(str(chemin)), "texte"
    except Exception as exc:  # document abîmé ou convertisseur absent : le fichier reste, sans texte
        return f"(texte non extrait : {exc})"[:500], "erreur"


def ajouter(conn: sqlite3.Connection, catalogue: Catalogue, projet_id: str, *, nom: str, donnees: bytes,
            auteur: str, categorie: str = "", description: str = "") -> dict[str, Any]:
    stockage.projet(conn, projet_id)
    limites = reglages(catalogue)
    if len(donnees) > limites["taille_max_mo"] * 1024 * 1024:
        raise ProjetError(f"document trop gros : {limites['taille_max_mo']} Mo au plus")
    nom = _nom_sur(nom)
    ident = "doc-" + secrets.token_hex(6)
    cible = dossier(projet_id) / f"{ident}-{nom}"
    cible.parent.mkdir(parents=True, exist_ok=True)
    cible.write_bytes(donnees)
    texte, lecture = extraire_texte(cible)
    texte = texte[:limites["texte_max_caracteres"]]
    precedent = conn.execute("SELECT id, version FROM documents WHERE projet_id=? AND nom=? AND etat='actuel'",
                             (projet_id, nom)).fetchone()
    version = int(precedent["version"]) + 1 if precedent else 1
    with conn:
        if precedent:
            conn.execute("UPDATE documents SET etat='remplace' WHERE id=?", (precedent["id"],))
        conn.execute(
            "INSERT INTO documents (id, projet_id, nom, categorie, description, version, fichier, taille, sha256, "
            "texte, lecture, etat, ajoute_par, ajoute_le) VALUES (?,?,?,?,?,?,?,?,?,?,?, 'actuel', ?, ?)",
            (ident, projet_id, nom, categorie.strip(), description.strip(), version, cible.name, len(donnees),
             hashlib.sha256(donnees).hexdigest(), texte, lecture, auteur, stockage._maintenant()))
        stockage.journaliser(conn, projet_id, auteur, "document_ajoute", document=ident, nom=nom, version=version)
    return document(conn, ident)


def _fiche(row: sqlite3.Row, apercu: int) -> dict[str, Any]:
    fiche = {k: row[k] for k in row.keys() if k != "texte"}
    fiche["apercu"] = " ".join(str(row["texte"]).split())[:apercu]
    fiche["caracteres"] = len(row["texte"])
    return fiche


def document(conn: sqlite3.Connection, document_id: str, *, apercu: int = _SECOURS["apercu_caracteres"]
             ) -> dict[str, Any]:
    row = conn.execute("SELECT * FROM documents WHERE id=?", (document_id,)).fetchone()
    if row is None:
        raise ProjetError(f"document « {document_id} » inconnu")
    return _fiche(row, apercu)


def lister(conn: sqlite3.Connection, projet_id: str, *, tous: bool = False,
           apercu: int = _SECOURS["apercu_caracteres"]) -> list[dict[str, Any]]:
    sql = "SELECT * FROM documents WHERE projet_id=?" + ("" if tous else " AND etat='actuel'")
    return [_fiche(r, apercu) for r in conn.execute(sql + " ORDER BY categorie, nom, version", (projet_id,))]


def lire(conn: sqlite3.Connection, document_id: str, *, debut: int = 0, longueur: int = 20_000) -> dict[str, Any]:
    """Le texte d'un document, par morceaux : ``suite`` dit où reprendre, ``None`` à la fin."""
    row = conn.execute("SELECT * FROM documents WHERE id=?", (document_id,)).fetchone()
    if row is None:
        raise ProjetError(f"document « {document_id} » inconnu")
    texte = str(row["texte"])
    debut = max(0, int(debut))
    morceau = texte[debut:debut + max(1, int(longueur))]
    fin = debut + len(morceau)
    return {"id": row["id"], "nom": row["nom"], "version": row["version"], "lecture": row["lecture"],
            "texte": morceau, "debut": debut, "suite": fin if fin < len(texte) else None, "total": len(texte)}


def chemin(conn: sqlite3.Connection, document_id: str) -> Path:
    fiche = document(conn, document_id)
    return dossier(fiche["projet_id"]) / fiche["fichier"]


def retirer(conn: sqlite3.Connection, document_id: str, *, auteur: str) -> None:
    fiche = document(conn, document_id)
    with conn:
        conn.execute("UPDATE documents SET etat='retire' WHERE id=?", (document_id,))
        stockage.journaliser(conn, fiche["projet_id"], auteur, "document_retire", document=document_id,
                             nom=fiche["nom"])


def lignes_carnet(conn: sqlite3.Connection, projet_id: str, *, limite: int = 30) -> list[str]:
    docs = lister(conn, projet_id, apercu=100)
    if not docs:
        return []
    lignes = [f"Documents du projet ({len(docs)}) — lis-en un avec « mbiling projets document lire <id> » "
              "et cite-le par son nom :"]
    for d in docs[:limite]:
        etiquette = f"[{d['categorie']}] " if d["categorie"] else ""
        version = f" v{d['version']}" if d["version"] > 1 else ""
        etat = {"image": " (image)", "non_lu": " (format non lu)", "erreur": " (texte non extrait)"}.get(d["lecture"], "")
        lignes.append(f"  {d['id']} {etiquette}{d['nom']}{version}{etat}" + (f" — {d['description']}" if d["description"] else ""))
    if len(docs) > limite:
        lignes.append(f"  … {len(docs) - limite} autres documents dans la bibliothèque du projet")
    return lignes
