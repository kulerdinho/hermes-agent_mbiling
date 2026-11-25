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
