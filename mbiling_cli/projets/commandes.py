"""``mbiling projets`` : piloter Mbiling Projets en ligne de commande (et depuis les agents).

Toutes les réponses sont en JSON, pour être lues par un humain, un script ou un agent.
"""

from __future__ import annotations

import argparse
import json
import sys
from datetime import date
from pathlib import Path
from typing import Any

from mbiling_cli.projets import amendements, charte, garde_fous, registre, stockage
from mbiling_cli.projets.catalogue import CatalogueError, charger_catalogue


def _sortie(valeur: Any) -> int:
    print(json.dumps(valeur, ensure_ascii=False, indent=2, default=str))
    return 0


def _json_fichier(chemin: str) -> Any:
    return json.loads(sys.stdin.read() if chemin == "-" else Path(chemin).read_text(encoding="utf-8"))


def _statuts_tableau(projet: dict[str, Any], ids: list[str]) -> dict[str, str]:
    """Statut actuel de chaque tâche reliée, lu dans le tableau de tâches du projet."""
    if not ids:
        return {}
    from mbiling_cli import kanban_db

    statuts: dict[str, str] = {}
    with kanban_db.connect_closing(board=projet["tableau"] or None) as conn:
        for tache_id in ids:
            tache = kanban_db.get_task(conn, tache_id)
            statuts[tache_id] = getattr(tache, "status", "") if tache else ""
    return statuts


def _agents_par_role(conn, projet_id: str) -> dict[str, str]:
    resultat: dict[str, str] = {}
    for m in stockage.membres(conn, projet_id):
        if m["nature"] == "agent":
            resultat.setdefault(m["role_id"], m["membre_id"])
    return resultat


def _room_db() -> Path:
    from gateway import hosted_rooms

    return hosted_rooms.default_db_path()


def executer(args: argparse.Namespace) -> int:
    catalogue = charger_catalogue()
    action = args.projets_action
    if action == "catalogue":
        return _sortie(catalogue.liste(args.liste) if args.liste else
                       {cle: [e.get("id") for e in catalogue.liste(cle)] for cle in
                        ("gabarits", "roles", "roles_humains", "types_groupe", "niveaux_action", "types_contribution")})
    conn = stockage.ouvrir()
    try:
        if action == "creer":
            projet_id = stockage.creer_projet(
                conn, catalogue, nom=args.nom, gabarit_id=args.gabarit, auteur=args.par, objectif=args.objectif,
                description=args.description, client=args.client, responsable=args.responsable or args.par,
                date_debut=args.debut, date_fin=args.fin, tableau=args.tableau,
                confidentiel=None if args.confidentiel is None else args.confidentiel == "oui",
                champs=json.loads(args.champs) if args.champs else None)
            from mbiling_cli.projets import planification

            planification.assurer(catalogue)
            return _sortie(stockage.projet(conn, projet_id))
        if action == "liste":
            return _sortie(stockage.lister_projets(conn, visible_pour=args.pour))
        if action == "voir":
            p = stockage.projet(conn, args.projet)
            p.pop("gabarit")
            return _sortie({**p, "membres": stockage.membres(conn, args.projet),
                            "jalons": stockage.jalons(conn, args.projet),
                            "versions": stockage.versions(conn, args.projet),
                            "exigences": stockage.exigences(conn, args.projet),
                            "taches": stockage.taches(conn, args.projet),
                            "groupes": stockage.groupes_du_projet(conn, args.projet),
                            "amendements": [{k: a[k] for k in ("id", "statut", "texte", "version_cible")}
                                            for a in amendements.amendements(conn, args.projet)]})
        if action == "modifier":
            valeurs = {k: v for k, v in (("nom", args.nom), ("objectif", args.objectif), ("statut", args.statut),
                                         ("sante", args.sante), ("client", args.client), ("tableau", args.tableau))
                       if v is not None}
            stockage.modifier_projet(conn, args.projet, args.par, **valeurs)
            return _sortie(stockage.projet(conn, args.projet))
        if action == "jalon":
            stockage.dater_jalon(conn, args.projet, args.nom, args.echeance, args.par, args.statut)
            return _sortie(stockage.jalons(conn, args.projet))
        if action == "membre":
            stockage.ajouter_membre(conn, catalogue, args.projet, membre_id=args.membre, nature=args.nature,
                                    role_id=args.role, auteur=args.par, niveau_action=args.niveau)
            return _sortie(stockage.membres(conn, args.projet))
        if action == "cahier":
            version = stockage.creer_version(conn, args.projet, _json_fichier(args.fichier), auteur=args.par,
                                             motif=args.motif)
            return _sortie({"version": version, "statut": "brouillon"})
        if action == "valider-cahier":
            stockage.exiger_droit(conn, catalogue, args.projet, args.par, "valider_amendement")
            stockage.decider_version(conn, args.projet, args.version, accepte=not args.refuser, par=args.par)
            return _sortie(stockage.versions(conn, args.projet))
        if action == "lier-tache":
            stockage.lier_tache(conn, args.projet, args.tache, args.exigences, auteur=args.par, role_id=args.role)
            return _sortie(stockage.taches(conn, args.projet))
        if action == "valider-livrable":
            stockage.valider_livrable(conn, catalogue, args.projet, args.tache, par=args.par)
            return _sortie(stockage.taches(conn, args.projet))
        if action == "amender":
            ident = amendements.deposer(conn, catalogue, args.projet, texte=args.texte, auteur=args.par,
                                        nouvelle_date_fin=args.date_fin)
            return _sortie(amendements.amendement(conn, ident))
        if action == "analyser":
            amd = amendements.amendement(conn, args.amendement)
            p = stockage.projet(conn, amd["projet_id"])
            statuts = _statuts_tableau(p, [t["tache_id"] for t in stockage.taches(conn, p["id"])])
            return _sortie(amendements.proposer_changements(conn, args.amendement, _json_fichier(args.fichier),
                                                            auteur=args.par, statuts_taches=statuts))
        if action == "decider":
            return _sortie(amendements.decider(conn, catalogue, args.amendement, accepte=not args.refuser,
                                               par=args.par, motif=args.motif))
        if action == "replanifier":
            from mbiling_cli import kanban_db

            amd = amendements.amendement(conn, args.amendement)
            p = stockage.projet(conn, amd["projet_id"])
            with kanban_db.connect_closing(board=p["tableau"] or None) as conn_tableau:
                executeur = amendements.ExecuteurTableau(conn_tableau, auteur=args.par, projet=p,
                                                         agents_par_role=_agents_par_role(conn, p["id"]))
                bilan = amendements.appliquer_plan(conn, args.amendement, executeur, auteur=args.par)
            return _sortie({"faites": bilan.faites, "erreurs": bilan.erreurs})
        if action == "lier-groupe":
            stockage.lier_groupe(conn, catalogue, args.projet, args.groupe, auteur=args.par, type_groupe=args.type,
                                 animateur=args.animateur, objectif=args.objectif, critere_fin=args.critere,
                                 ordre_du_jour=args.ordre_du_jour, echeance=args.echeance)
            return _sortie(stockage.groupe(conn, args.groupe))
        if action == "publier-charte":
            return _sortie(charte.publier(conn, catalogue, room_db_path=_room_db(), room_id=args.groupe,
                                          event_id=args.evenement or amendements.nouvel_id_evenement()))
        if action == "synchroniser":
            from gateway import hosted_rooms

            etat = hosted_rooms.room_state(_room_db(), room_id=args.groupe)
            handles = {str(m.get("member_id")): str(m.get("handle") or m.get("profile") or "")
                       for m in etat.get("members") or ()}
            return _sortie(registre.synchroniser(conn, catalogue, room_db_path=_room_db(), room_id=args.groupe,
                                                 handles=handles))
        if action == "registre":
            return _sortie(stockage.registre(conn, args.projet, statut=None if args.tout else "ouvert"))
        if action == "verifier":
            p = stockage.projet(conn, args.projet)
            niveaux = [r["niveau_action"] for r in stockage.roles_de(conn, args.projet, args.membre)
                       if r["nature"] == "agent" and r["niveau_action"] is not None]
            if not niveaux:
                return _sortie({"decision": "refuse", "motif": "ce membre n'a pas de rôle d'agent dans ce projet"})
            verdict = garde_fous.evaluer(catalogue, p["gabarit"], max(niveaux), args.action, cible=args.cible,
                                         livrable_verrouille=bool(args.tache) and stockage.tache_verrouillee(
                                             conn, args.projet, args.tache))
            return _sortie(verdict.__dict__)
        if action == "travail":
            return _sortie(charte.mon_travail(conn, args.membre))
        if action == "carnet":
            print(charte.carnet(conn, args.projet))
            return 0
        if action == "journal":
            return _sortie(stockage.lire_journal(conn, args.projet))
        if action == "pilote":
            from mbiling_cli.projets import pilote

            jour = date.fromisoformat(args.jour) if args.jour else date.today()
            if args.projet:
                return _sortie(pilote.cycle(conn, catalogue, args.projet, aujourdhui=jour, room_db_path=_room_db(),
                                            publier_point=not args.sans_point))
            return _sortie(pilote.cycle_tous(conn, catalogue, aujourdhui=jour, room_db_path=_room_db()))
        if action == "document":
            from mbiling_cli.projets import documents

            if args.operation == "ajouter":
                fichier = Path(args.fichier or "")
                if not fichier.is_file():
                    raise stockage.ProjetError("--fichier : chemin d'un fichier existant")
                return _sortie(documents.ajouter(conn, catalogue, args.cible, nom=fichier.name,
                                                 donnees=fichier.read_bytes(), auteur=args.par or "cli",
                                                 categorie=args.categorie, description=args.description))
            if args.operation == "liste":
                return _sortie(documents.lister(conn, args.cible, tous=args.tous))
            if args.operation == "lire":
                lu = documents.lire(conn, args.cible, debut=args.debut)
                if args.json:
                    return _sortie(lu)
                print(lu["texte"])
                if lu["suite"] is not None:
                    print(f"\n[… suite : mbiling projets document lire {lu['id']} --debut {lu['suite']}]")
                return 0
            documents.retirer(conn, args.cible, auteur=args.par or "cli")
            return _sortie({"retire": args.cible})
        if action == "planifier":
            from mbiling_cli.projets import planification

            if args.arreter:
                return _sortie({"retire": planification.retirer()})
            tache = planification.installer(catalogue, horaire=args.horaire or None)
            return _sortie({"tache": tache.get("id"), "horaire": tache.get("schedule_display"),
                            "script": planification.NOM_SCRIPT})
        if action == "portefeuille":
            from mbiling_cli.projets import pilote

            return _sortie(pilote.portefeuille(conn, catalogue, aujourdhui=date.today(), visible_pour=args.pour))
        if action == "charge":
            from mbiling_cli.projets import pilote

            return _sortie(pilote.charge_agents(conn, catalogue))
        if action == "revue":
            stockage.enregistrer_revue(conn, args.projet, args.tache, relecteur=args.par, verdict=args.verdict,
                                       commentaire=args.commentaire)
            return _sortie(stockage.revues(conn, args.projet, args.tache))
        if action == "capitaliser":
            return _sortie(stockage.capitaliser_lecons(conn, args.projet, par=args.par))
        if action == "lecons":
            if args.valider:
                stockage.valider_lecon(conn, args.valider)
            return _sortie(stockage.lecons(conn, args.gabarit, en_attente=args.en_attente))
    except (stockage.ProjetError, CatalogueError) as exc:
        print(json.dumps({"erreur": str(exc)}, ensure_ascii=False), file=sys.stderr)
        return 2
    finally:
        conn.close()
    raise SystemExit(f"action inconnue : {action}")


def ajouter_commandes(subparsers: argparse._SubParsersAction) -> argparse.ArgumentParser:
    racine = subparsers.add_parser("projets", help="Mbiling Projets : projets, rôles, cahier des charges, groupes")
    actions = racine.add_subparsers(dest="projets_action", required=True)

    def cmd(nom: str, aide: str, *, par: bool = True) -> argparse.ArgumentParser:
        sous = actions.add_parser(nom, help=aide)
        if par:
            sous.add_argument("--par", required=True, help="qui agit (humain ou agent)")
        return sous

    c = cmd("catalogue", "gabarits, rôles, niveaux… en vigueur", par=False)
    c.add_argument("liste", nargs="?", help="gabarits, roles, roles_humains, types_groupe, niveaux_action…")
    c = cmd("creer", "créer un projet à partir d'un gabarit")
    for opt, req in (("--nom", True), ("--gabarit", True)):
        c.add_argument(opt, required=req)
    for opt in ("--objectif", "--description", "--client", "--responsable", "--debut", "--fin", "--tableau",
                "--champs"):
        c.add_argument(opt, default="")
    c.add_argument("--confidentiel", choices=("oui", "non"))
    c = cmd("liste", "lister les projets", par=False)
    c.add_argument("--pour", help="seulement les projets visibles pour ce membre")
    cmd("voir", "tout le projet", par=False).add_argument("projet")
    c = cmd("modifier", "modifier un projet")
    c.add_argument("projet")
    for opt in ("--nom", "--objectif", "--statut", "--sante", "--client", "--tableau"):
        c.add_argument(opt)
    c = cmd("jalon", "dater un jalon")
    c.add_argument("projet"); c.add_argument("nom"); c.add_argument("echeance"); c.add_argument("--statut")
    c = cmd("membre", "ajouter un membre avec son rôle")
    c.add_argument("projet"); c.add_argument("membre")
    c.add_argument("--nature", choices=("agent", "humain"), default="agent")
    c.add_argument("--role", required=True); c.add_argument("--niveau", type=int)
    c = cmd("cahier", "nouvelle version du cahier des charges (JSON : liste d'exigences)")
    c.add_argument("projet"); c.add_argument("fichier", help="fichier JSON, ou - pour l'entrée standard")
    c.add_argument("--motif", default="")
    c = cmd("valider-cahier", "valider (ou refuser) une version du cahier des charges")
    c.add_argument("projet"); c.add_argument("version", type=int); c.add_argument("--refuser", action="store_true")
    c = cmd("lier-tache", "relier une tâche du tableau à des exigences")
    c.add_argument("projet"); c.add_argument("tache"); c.add_argument("exigences", nargs="+")
    c.add_argument("--role", default="")
    c = cmd("valider-livrable", "valider (et verrouiller) le livrable d'une tâche")
    c.add_argument("projet"); c.add_argument("tache")
    c = cmd("amender", "déposer un amendement du client")
    c.add_argument("projet"); c.add_argument("--texte", required=True); c.add_argument("--date-fin", default="")
    c = cmd("analyser", "traduire un amendement en changements d'exigences et en analyser l'impact")
    c.add_argument("amendement"); c.add_argument("fichier", help="JSON : [{action, numero, …}], ou -")
    c = cmd("decider", "accepter ou refuser un amendement analysé")
    c.add_argument("amendement"); c.add_argument("--refuser", action="store_true"); c.add_argument("--motif", default="")
    cmd("replanifier", "appliquer au tableau de tâches le plan d'un amendement accepté").add_argument("amendement")
    c = cmd("lier-groupe", "rattacher un groupe au projet")
    c.add_argument("projet"); c.add_argument("groupe")
    c.add_argument("--type", default="projet")
    for opt in ("--animateur", "--objectif", "--critere", "--ordre-du-jour", "--echeance"):
        c.add_argument(opt, default="")
    c = cmd("publier-charte", "donner aux agents du groupe leur rôle, le carnet et la méthode", par=False)
    c.add_argument("groupe"); c.add_argument("--evenement", default="")
    cmd("synchroniser", "inscrire au registre les messages typés du groupe", par=False).add_argument("groupe")
    c = cmd("registre", "décisions, actions, questions, risques", par=False)
    c.add_argument("projet"); c.add_argument("--tout", action="store_true")
    c = cmd("verifier", "ce membre peut-il faire cette action ?", par=False)
    c.add_argument("projet"); c.add_argument("membre"); c.add_argument("action")
    c.add_argument("--cible", choices=garde_fous.CIBLES, default="reel"); c.add_argument("--tache", default="")
    cmd("travail", "la file « Mon travail » d'un membre, tous projets", par=False).add_argument("membre")
    cmd("carnet", "l'état du projet tel que les agents le lisent", par=False).add_argument("projet")
    cmd("journal", "le journal du projet", par=False).add_argument("projet")
    c = cmd("pilote", "cycle du pilote automatique (un projet, ou tous les projets en cours)", par=False)
    c.add_argument("projet", nargs="?"); c.add_argument("--jour", default="")
    c.add_argument("--sans-point", action="store_true", help="ne pas publier le point d'avancement")
    c = cmd("document", "bibliothèque de documents : ajouter, liste, lire, retirer", par=False)
    c.add_argument("operation", choices=("ajouter", "liste", "lire", "retirer"))
    c.add_argument("cible", help="projet (ajouter, liste) ou document (lire, retirer)")
    c.add_argument("--fichier", default=""); c.add_argument("--categorie", default="")
    c.add_argument("--description", default=""); c.add_argument("--par", default="")
    c.add_argument("--debut", type=int, default=0, help="lire : reprendre à ce caractère")
    c.add_argument("--tous", action="store_true", help="liste : versions remplacées et retraits compris")
    c.add_argument("--json", action="store_true", help="lire : sortie JSON (texte, suite, total)")
    c = cmd("planifier", "installer (ou arrêter) le pilote automatique planifié de la cellule", par=False)
    c.add_argument("--horaire", default="", help="horaire cron ; par défaut celui du catalogue (pilote_auto)")
    c.add_argument("--arreter", action="store_true")
    cmd("portefeuille", "tous les projets et leur santé", par=False).add_argument("--pour")
    cmd("charge", "charge de chaque agent, tous projets confondus", par=False)
    c = cmd("revue", "revue croisée d'un livrable par un autre rôle")
    c.add_argument("projet"); c.add_argument("tache")
    c.add_argument("--verdict", choices=("conforme", "a_corriger"), required=True)
    c.add_argument("--commentaire", default="")
    cmd("capitaliser", "verser les leçons du projet dans la mémoire de l'organisation").add_argument("projet")
    c = cmd("lecons", "leçons apprises d'un type de projet", par=False)
    c.add_argument("gabarit"); c.add_argument("--en-attente", action="store_true")
    c.add_argument("--valider", type=int, help="valider la leçon portant ce numéro")
    racine.set_defaults(func=executer)
    return racine
