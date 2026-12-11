# Mbiling Mobile

L'application téléphone de Mbiling (Android et iPhone), pour **piloter son équipe d'agents en
quelques secondes** : voir, approuver, relancer, déléguer. Elle ne fait tourner aucun agent :
tout se passe dans le Cloud Mbiling.

Plan complet : `Mbiling_Mobile_Plan.md` (lots M0 à M10). Ce dossier en est le lot **M0 (socle)**.

## Ce qu'il y a dedans

| Dossier | Contenu |
|---|---|
| `src/app/` | Les écrans (Expo Router : un fichier = un écran). `(onglets)/` contient les 5 onglets de la maquette. |
| `src/composants/` | Éléments d'interface réutilisables (icônes, bouton central, écran « à venir »). |
| `src/theme/` | Couleurs (mode sombre par défaut, mode clair) et polices (Sora, Inter) de la maquette. |
| `src/i18n/` | Tous les textes, en français. Aucun texte n'est écrit dans les écrans. Le serveur pourra en remplacer (Console). |
| `src/config/` | Adresse du Cloud, gravée au build et vérifiée. |
| `__tests__/` | Tests (Jest). |
| `app.config.ts` | Nom, icônes, écran de démarrage, identifiant de l'application, adresse du Cloud. |
| `eas.json` | Profils de construction : `developpement`, `essai` (APK à installer directement), `production`. |

Ce dossier a **ses propres dépendances** (`package-lock.json`, `node_modules`) : il n'est pas un
espace de travail npm de la racine, pour ne pas mélanger Expo avec le Desktop.

## Lancer l'application sur un téléphone

```powershell
cd apps/mobile
npm install
npx expo start
```

Puis scanner le QR code avec l'application **Expo Go** (Android). Le téléphone et le PC doivent
être sur le même réseau ; sinon `npx expo start --tunnel`.

**Limite d'Expo Go :** la connexion ne peut pas aboutir dans Expo Go, qui ne reçoit pas les
adresses `mbiling://`. Pour se connecter, il faut l'APK (profil `essai` ou `developpement`,
voir plus bas).

## Connexion (lot M1)

L'application se connecte **comme le Desktop** : par la cellule, jamais directement au serveur de
comptes. L'utilisateur touche « Se connecter », la page de connexion Mbiling s'ouvre dans le
navigateur du téléphone, puis il revient dans l'application. Aucune adresse ni aucun jeton à saisir.

1. `{serveur}/auth/native/authorize` avec un code PKCE (S256) et le retour `mbiling://connexion` ;
2. la cellule renvoie `mbiling://connexion?code=…&state=…` ; l'application vérifie l'état ;
3. `POST {serveur}/auth/native/token` avec le code et le vérificateur → jetons ;
4. les jetons sont rangés dans le coffre du téléphone (Keychain / Keystore), renouvelés par
   `POST /auth/native/refresh`, jamais affichés.

L'application vérifie la session à chaque retour au premier plan et chaque minute : si le serveur
la refuse (téléphone révoqué, session expirée), elle revient à la connexion et vide le coffre.
Sans réseau, elle garde la session.

**Côté cellule**, l'adresse de retour doit être autorisée dans `config.yaml` (déjà dans
`serveur/cellule/modele-config.yaml` pour les nouvelles cellules ; à ajouter à la main dans une
cellule existante) :

```yaml
dashboard:
  oauth:
    retours_applis: ["mbiling://connexion"]
```

**Verrou par empreinte ou Face ID :** facultatif, dans Réglages (bouton en haut à droite
d'« Aujourd'hui »). Activer ou désactiver l'option demande l'empreinte.

## Changer l'adresse du Cloud

Par défaut : le domaine provisoire `https://mbiling.chloe-consulting.bid`. Pour un autre serveur,
sans toucher au code :

```powershell
$env:MBILING_SERVEUR = 'https://api.mbiling.com'; npx expo start
```

L'adresse doit être en https, sans chemin. Elle n'est jamais affichée à l'utilisateur.

## Construire un APK à installer

```powershell
npx eas-cli@latest build --profile essai --platform android
```

Il faut un compte Expo (gratuit). L'APK s'installe directement sur un téléphone Android, sans store.

## Vérifier

```powershell
npm run verifier
```

Lance la vérification des types (`tsc`), le lint et les tests.

## Notifications (lot M4)

Quand un agent demande un accord, termine une tâche longue ou échoue, la cellule prévient le
téléphone. Depuis la notification d'une approbation, on peut **Approuver une fois** ou **Refuser**
sans ouvrir l'application (Android : tâche d'arrière-plan `mbiling-reponse-notification`, définie
dans `src/notifications/tache.ts` et chargée par `index.ts`). Un accord durable, ou une action
déconseillée par l'IA de contrôle, se donne seulement dans l'application, avec l'empreinte.

**Côté cellule :** plugin `plugins/mbiling_notifications` (monté par `serveur/compose.yaml`,
activé dans `plugins.enabled`). Réglages facultatifs dans le `config.yaml` de la cellule :

```yaml
plugins:
  entries:
    mbiling-notifications:
      settings:
        fin_apres_s: 60          # une tâche n'est signalée « terminée » qu'au-delà de cette durée
        textes:
          approbation_titre: "{agent} demande votre accord"
```

**Prérequis Firebase (une fois, pour Android) :**

1. Console Firebase : créer un projet, y ajouter une application Android d'identifiant
   `com.mbiling.app`, télécharger `google-services.json` et le poser dans `apps/mobile/`
   (identifiants publics, il peut être versionné). Sans lui, l'application se construit mais ne
   reçoit pas de notifications.
2. Console Firebase → Paramètres → Comptes de service → « Générer une nouvelle clé privée ».
   Ce fichier est **secret** : ne jamais le mettre dans le dépôt.
3. expo.dev → projet `mbiling` → Credentials → Android → `com.mbiling.app` → FCM V1 service
   account key → téléverser ce fichier.
4. Reconstruire l'APK.
