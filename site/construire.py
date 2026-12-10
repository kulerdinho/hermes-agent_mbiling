"""Assemble les pages du site public Mbiling.

Chaque page de ``sources/`` commence par trois commentaires (titre, description, fichier de sortie)
suivis de son contenu (<main>…</main>). L'en-tête et le pied de page sont communs
(``sources/_entete.html`` et ``sources/_pied.html``). Les pages produites sont commitées : le serveur
les sert telles quelles, sans étape de construction. Relancer après chaque modification :

    python site/construire.py
"""
from __future__ import annotations

import hashlib
import html
import re
from pathlib import Path

ICI = Path(__file__).resolve().parent
SOURCES = ICI / "sources"

TETE = """<!doctype html>
<html lang="fr">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>{titre}</title>
  <meta name="description" content="{description}">
  <meta name="theme-color" content="#141317">
  <meta property="og:title" content="{titre}">
  <meta property="og:description" content="{description}">
  <meta property="og:image" content="/site/assets/mbiling-320.png">
  <link rel="icon" href="/site/assets/favicon.ico">
  <link rel="stylesheet" href="/site/assets/site.css">
  <script>document.documentElement.classList.add("js");try{{if(localStorage.getItem("mbiling-site-theme")==="clair")document.documentElement.setAttribute("data-theme","clair")}}catch(e){{}}</script>
</head>
<body>
  <div class="decor" aria-hidden="true"></div>

"""
FIN = """  <script src="/site/assets/site.js" defer></script>
</body>
</html>
"""
_META = re.compile(r"^<!--(titre|description|sortie|lien):\s*(.*?)-->\n", re.M)


def versionner(page: str) -> str:
    """Ajoute ?v=<empreinte> aux feuilles et scripts du site : un changement change l'adresse,
    donc le cache (Cloudflare, navigateur) sert toujours la bonne version."""
    for nom in ("site.css", "site.js"):
        empreinte = hashlib.sha256((ICI / "assets" / nom).read_bytes()).hexdigest()[:10]
        page = page.replace(f"/site/assets/{nom}\"", f"/site/assets/{nom}?v={empreinte}\"")
    return page


def construire() -> list[Path]:
    entete = (SOURCES / "_entete.html").read_text(encoding="utf-8")
    pied = (SOURCES / "_pied.html").read_text(encoding="utf-8")
    produits = []
    for source in sorted(SOURCES.glob("[!_]*.html")):
        texte = source.read_text(encoding="utf-8")
        meta = dict(_META.findall(texte))
        corps = _META.sub("", texte)
        # Lien actif de la navigation (ex. « /tarifs ») : aria-current sur ce lien de l'en-tête.
        tete_page = entete
        if meta.get("lien"):
            tete_page = tete_page.replace(f'<a href="{meta["lien"]}">', f'<a href="{meta["lien"]}" aria-current="page">', 1)
        page = (TETE.format(titre=html.escape(meta["titre"]), description=html.escape(meta["description"]))
                + tete_page + corps + pied + FIN)
        page = versionner(page)
        sortie = ICI / meta["sortie"]
        sortie.write_text(page, encoding="utf-8", newline="\n")
        produits.append(sortie)
    return produits


if __name__ == "__main__":
    for chemin in construire():
        print(f"écrit : {chemin.relative_to(ICI)}")
