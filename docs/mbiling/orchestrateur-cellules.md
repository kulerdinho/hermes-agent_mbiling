# Mbiling 1a.4 — Orchestrateur de cellules (conception)

## Intention

Aujourd'hui, une seule cellule (`cellule`, organisation `org-test`) sert tous les comptes. Le plan de la phase 1 (1a.4) demande :

- une cellule par organisation, créée à l'inscription ;
- la mise en veille d'une cellule inactive, et son réveil à la demande en moins de N secondes ;
- la sauvegarde et la suppression des cellules.

Sans cela, l'inscription (C3) ne peut pas être ouverte : chaque inscrit utiliserait la cellule de test. Le serveur de test a environ 10 Go de RAM, partagés avec d'autres projets. Une cellule au repos occupe environ 450 Mo. La veille n'est donc pas un confort : c'est elle qui permet d'accueillir plus de 4 ou 5 organisations.

## Objectifs

1. **Aiguillage.** Chaque requête d'un client (Desktop, Mbiling Web) arrive à la cellule de son organisation, sans que l'adresse du serveur change pour les clients (`https://<domaine>`).
2. **Création automatique.** La première requête d'un compte sans organisation crée son organisation et sa cellule. Il peut aussi rejoindre l'organisation par défaut, selon le réglage.
3. **Veille et réveil.** Une cellule sans requête depuis `veille_minutes` est arrêtée (conteneur stoppé, données gardées). Elle redémarre à la requête suivante. Pendant le démarrage, le navigateur voit une page « Votre espace démarre… » qui se recharge seule, et l'API reçoit une réponse 503 avec `Retry-After`.
4. **Plafond.** Au plus `cellules_actives_max` cellules tournent en même temps. Au-delà, la moins récemment utilisée est mise en veille avant d'en réveiller une autre.
5. **Pilotage dans Management.** Un écran « Cellules » liste les organisations et leur cellule (état, dernière activité, mémoire). Il permet de réveiller, d'endormir et de supprimer une cellule, cette dernière action avec confirmation et trace au journal. Il porte aussi les réglages : veille, plafond, mémoire et CPU par cellule, délai de démarrage, mode d'affectation des nouveaux comptes.
6. **Sauvegarde.** Les données de chaque cellule sont dans `${MBILING_DONNEES}/cellules/<org>/data`, déjà dans l'archive nocturne. Supprimer une cellule archive d'abord ses données dans `${MBILING_SAUVEGARDES}`.

## Non-objectifs

- La Passerelle complète (1a.3 : abonnement, quotas) et le plan de configuration (1a.6).
- La facturation : toutes les cellules utilisent la même configuration d'IA (celle de `.env`), jusqu'à 1b.
- Plusieurs serveurs : tout tourne sur le serveur unique, par l'API Docker locale.
- Les invitations dans une organisation (plus tard).

## Anti-objectifs (échec même si « ça marche »)

- Un compte qui atteint la cellule d'une autre organisation.
- Une révocation d'appareil (C6) qui ne coupe plus en quelques secondes.
- Une valeur métier écrite en dur : tout se règle dans Management (règle « tout configurable »).

## Fonctionnement

### Nouveau service `orchestrateur`

Le code vit dans `mbiling_cloud/orchestrateur/`. C'est un service FastAPI sur le port 8120, sur le réseau interne seulement, avec la même image que les autres services et le code monté depuis le dépôt. Il possède :

- sa base SQLite (`${MBILING_DONNEES}/orchestrateur/orchestrateur.db`) : les organisations, leurs membres et leur cellule (conteneur, jeton de session chiffré, créée le, dernière activité, toujours active) ;
- son accès à Docker par un mandataire du socket (`tecnativa/docker-socket-proxy`), limité aux conteneurs, à exec et aux réseaux. Le socket Docker n'est monté que dans ce mandataire ;
- le dossier `${MBILING_DONNEES}/cellules`, monté pour préparer les données d'une nouvelle cellule ;
- `serveur/cellule/`, monté en lecture seule : modèle de configuration et thèmes.

### Aiguillage par Caddy (`forward_auth`)

```
handle {
	request_header -X-Mbiling-Cellule
	forward_auth orchestrateur:8120 {
		uri /aiguiller
		copy_headers X-Mbiling-Cellule
	}
	reverse_proxy {http.request.header.X-Mbiling-Cellule}:9119
}
```

`/aiguiller` reçoit les en-têtes de la requête d'origine et répond 200 avec `X-Mbiling-Cellule: <nom du conteneur>`, toujours présent. Le client ne peut pas choisir sa cellule : son propre en-tête est retiré avant l'appel. L'identité est lue dans cet ordre :

1. `Authorization: Bearer <JWT>` (Desktop, connexion native) ;
2. le cookie de session de la cellule (`__Host-mbiling_session_at` ou `mbiling_session_at`), qui contient le jeton d'identité du serveur de comptes ;
3. `?token=<JWT>` ;
4. `?ticket=<org>.<aléa>`, pour les WebSocket. Le ticket est fabriqué par la cellule : on y ajoute le nom de l'organisation en préfixe (petite modification de `mbiling_cli/dashboard_auth/ws_tickets.py`, quand `MBILING_ORGANISATION` est posé).

La signature du JWT est vérifiée avec les clés du serveur de comptes. L'expiration n'est pas exigée : un jeton expiré doit encore conduire à la bonne cellule, qui le rafraîchit ou le refuse. C'est la cellule qui fait la vraie authentification ; l'orchestrateur ne fait qu'aiguiller.

Sans identité, la requête va à la **cellule d'accueil**, la cellule `org-test` actuelle, toujours allumée. Elle sert :

- la page de connexion et les fichiers de l'interface ;
- `/auth/*` : les cookies et jetons qu'elle délivre viennent du serveur de comptes, donc ils valent pour toutes les cellules.

`/auth/*` et `/login` vont toujours à la cellule d'accueil, pour que le début et la fin d'une connexion PKCE tombent dans la même cellule.

### Organisations

Les organisations et leurs membres sont dans la base de l'orchestrateur : tables `organisations` (alias = nom de la cellule `org-<8 caractères>`, nom, créée le) et `membres` (sub du compte → organisation).

On n'utilise pas la fonction Organizations de Keycloak : elle est désactivée sur le royaume, et l'activer changerait la page de connexion, qui demanderait d'abord l'email. Les invitations viendront plus tard. La cellule actuelle devient l'organisation `org-test`.

Compte sans organisation, selon le réglage « affectation des nouveaux comptes » :

- **`defaut`** (valeur de départ, tant que l'inscription est fermée) : le compte rejoint l'organisation par défaut (`org-test`).
- **`personnelle`** : création de l'organisation « Espace de <nom ou email> », avec le compte comme membre, puis de sa cellule.

### Création et démarrage d'une cellule

Préparation des données, une seule fois :

- `config.yaml` à partir de `serveur/cellule/modele-config.yaml` et de la section IA. La même logique que `installer.sh` est portée en Python, à partir des variables `MBILING_MODELE`, `MBILING_IA_URL`, `MBILING_MODELE_SECOURS` et `MBILING_MODELE_VISION`.
- `.env` avec la clé d'IA et `BROWSER_CDP_URL` (Relais + organisation), propriétaire 10000, mode 600.

Conteneur `mbiling-cellule-<org>` :

- **Image et environnement :** même image et même environnement que le service `cellule` de compose. Seuls changent `MBILING_ORGANISATION`, un jeton de session propre à la cellule et `MBILING_DASHBOARD_PUBLIC_URL`.
- **Montages et limites :** le dossier de données, le module des Mains (chemin du dépôt sur l'hôte, `MBILING_DEPOT`, exporté par `installer.sh`), le réseau interne, la mémoire et le CPU réglés dans Management.

Au premier démarrage, l'orchestrateur exécute dans la cellule les mêmes commandes que `installer.sh` :

- création des profils (`MBILING_PROFILS`) ;
- thème et langue ;
- `kc_idp_hint`.

Le réveil se fait par `docker start`, puis l'orchestrateur attend que `/api/status` réponde, jusqu'au délai de démarrage. Passé ce délai, la page « Votre espace démarre… » s'affiche (voir objectif 3).

### Veille

Chaque appel à `/aiguiller` met à jour la dernière activité de la cellule (en mémoire, écrite en base toutes les 30 s au plus). Toutes les minutes, les cellules allumées et inactives depuis `veille_minutes` sont arrêtées. Ne sont jamais arrêtées :

- la cellule d'accueil ;
- les organisations marquées « toujours active » dans Management.

**Limite connue :** une discussion ouverte (WebSocket) sans aucune requête HTTP ne compte pas comme activité. Le délai de départ est de 30 minutes, et les tâches planifiées d'une cellule endormie ne tournent pas. Une organisation qui en dépend doit être marquée « toujours active ».

### Déconnexion poussée (C6)

Le serveur de comptes envoie la déconnexion poussée à `http://orchestrateur:8120/interne/backchannel-logout`. C'est `configurer.sh` qui règle cette adresse. L'orchestrateur la renvoie à toutes les cellules allumées, sur leur route `/auth/backchannel-logout`. Une session révoquée tombe ainsi aussitôt, quelle que soit sa cellule.

### Suppression

Dans Management, la suppression d'une cellule se fait en trois temps :

1. arrêt et suppression du conteneur ;
2. archive `tar.gz` du dossier de données dans `${MBILING_SAUVEGARDES}/cellules-supprimees/`, puis suppression du dossier ;
3. suppression de l'organisation et de ses rattachements (les comptes sont gardés) et trace au journal.

La cellule d'accueil ne peut pas être supprimée.

### Management : écran « Cellules »

Management appelle l'API interne de l'orchestrateur, protégée par un jeton propre (`MBILING_ORCHESTRATEUR_JETON`) :

- `GET /interne/cellules` ;
- `POST /interne/cellules/{org}/reveiller`, `/endormir`, `/supprimer` ;
- `GET` et `PUT /interne/reglages`.

Les réglages vivent chez l'orchestrateur ; les valeurs de départ sont dans `orchestrateur/defauts.json`. Permissions : `cellules.voir` pour Admin et Support, `cellules.modifier` pour Admin.

### Réglages imposés (1a.9)

Certains réglages d'une cellule ne doivent pas pouvoir être changés par ses utilisateurs : le terminal (toujours les Mains du PC) et le mode d'approbation des commandes à risque.

- **Écriture.** L'orchestrateur écrit `cellules/<org>/gere/config.yaml` pour chaque organisation, cellule d'accueil comprise. Il le fait à son démarrage, à la création d'une cellule et à chaque changement des réglages dans Management. L'écriture est un remplacement atomique.
- **Lecture.** Le dossier est monté en lecture seule sur `/opt/mbiling-gere`, hors de `/opt/data`. `MBILING_MANAGED_DIR` le désigne. Le moteur le lit par sa couche « managed » : ces valeurs priment sur `config.yaml` à chaque lecture, y compris dans les profils. Un changement s'applique donc sans redémarrer la cellule.
- **Refus côté moteur :**
  - l'écran des réglages affiche ces champs grisés, avec « Imposé par l'administrateur » ;
  - le choix du terminal répond 403 ;
  - une écriture depuis le chat (`config.set`) répond 4002 ;
  - le mode YOLO (de session ou global) est refusé et sans effet tant que `approvals.mode` est imposé.
- **Plan de configuration (1a.6).** Le catalogue `orchestrateur/catalogue_reglages.json` liste les réglages du moteur qu'un administrateur peut imposer, avec leur forme (choix, oui/non, nombre borné) et leur valeur de départ :
  - mode d'approbation, toujours imposé ;
  - commandes à risque des tâches planifiées ;
  - étapes au plus par demande ;
  - mémoire ;
  - confirmation des écritures en mémoire.
- **Valeurs.** Elles sont rangées dans la table `imposes` de l'orchestrateur, avec deux portées :
  - `*`, pour toutes les organisations ;
  - l'alias d'une organisation, qui remplace la valeur commune.

  Les valeurs de départ du catalogue sont chargées une seule fois. Ensuite, seul Management décide, y compris « libre ».
- **Dans Management.** Écran « Cellules » → « Réglages imposés à toutes les organisations », ou le lien « Réglages imposés » d'une organisation. L'API interne correspondante est `GET` et `PUT /interne/imposes/{toutes|org}`. Chaque changement est journalisé.
- **Ajouter un réglage imposable** revient à ajouter une entrée au catalogue. Aucun code n'est à écrire, tant que le moteur lit déjà cette clé.
- **Reste ouvert.**
  - Une organisation ne peut pas « libérer » un réglage imposé à toutes les organisations : elle peut seulement en changer la valeur.
  - Les tâches planifiées sans personne pour approuver (tours « sans surveillance ») gardent leur contournement d'origine.
  - Le Desktop n'affiche pas encore les champs verrouillés. Le serveur refuse quand même la modification.

## Contraintes

- L'adresse du serveur ne change pas pour les clients, et le Desktop n'a pas besoin d'une nouvelle version.
- Une seule image moteur. Il faut une nouvelle image fine pour le préfixe des tickets (le code de la cellule est dans l'image).
- Les secrets (jetons de session des cellules) sont chiffrés dans la base de l'orchestrateur, avec une clé maîtresse `MBILING_ORCHESTRATEUR_CLE`.

## Laissé au constructeur

- Le détail du code de l'API Docker (httpx sur le mandataire), les noms internes et les tests.
- Le texte exact de la page d'attente.
