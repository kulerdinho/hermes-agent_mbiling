/// <reference types="node" />
import { existsSync } from 'node:fs';

import type { ConfigContext, ExpoConfig } from 'expo/config';

/**
 * Configuration de build de Mbiling Mobile.
 *
 * L'adresse du Cloud est gravée dans l'application ici, au build, comme pour le Desktop :
 * l'utilisateur ne la voit ni ne la saisit jamais. On la change sans toucher au code :
 *   MBILING_SERVEUR=https://api.mbiling.com npx expo start
 * Sans variable, c'est le domaine provisoire de la phase 0/1.
 */

/**
 * Vérifie l'adresse du Cloud fournie au build. Elle doit être en https (une adresse
 * locale en http est tolérée pour le développement) et sans chemin ni paramètres.
 * Un build avec une mauvaise adresse échoue tout de suite.
 */
export function verifierAdresseServeur(brute: string): string {
  let url: URL;
  try {
    url = new URL(brute.trim());
  } catch {
    throw new Error(`Adresse du serveur invalide : « ${brute} »`);
  }
  const locale = url.hostname === 'localhost' || url.hostname === '127.0.0.1' || url.hostname.endsWith('.localhost');
  if (url.protocol !== 'https:' && !(locale && url.protocol === 'http:')) {
    throw new Error(`L'adresse du serveur doit être en https : « ${brute} »`);
  }
  if ((url.pathname !== '/' && url.pathname !== '') || url.search || url.hash) {
    throw new Error(`L'adresse du serveur ne doit contenir ni chemin ni paramètres : « ${brute} »`);
  }
  return url.origin;
}

const SERVEUR_PROVISOIRE = 'https://mbiling.chloe-consulting.bid';
const serveur = verifierAdresseServeur(process.env.MBILING_SERVEUR ?? SERVEUR_PROVISOIRE);

const FOND = '#0E0F13';
const IDENTIFIANT = process.env.MBILING_IDENTIFIANT_APPLI ?? 'com.mbiling.app';
/** Projet Expo (EAS Build) « mbiling », créé sur expo.dev le 26 novembre 2026. */
const PROJET_EXPO = process.env.MBILING_PROJET_EXPO ?? 'a9ab86fd-0e38-4c5f-8251-b1efa3e5a72e';
/**
 * Fichier Firebase du projet Android (identifiants publics, téléchargé depuis la console Firebase).
 * Sans lui, l'application se construit mais ne reçoit pas de notifications.
 */
const FIREBASE = './google-services.json';

export default ({ config }: ConfigContext): ExpoConfig => ({
  ...config,
  name: 'Mbiling',
  slug: 'mbiling',
  scheme: 'mbiling',
  version: '0.1.0',
  orientation: 'portrait',
  icon: './assets/icone.png',
  userInterfaceStyle: 'automatic',
  backgroundColor: FOND,
  ios: {
    bundleIdentifier: IDENTIFIANT,
    supportsTablet: false,
  },
  android: {
    package: IDENTIFIANT,
    adaptiveIcon: {
      foregroundImage: './assets/icone-android-avant-plan.png',
      backgroundColor: FOND,
    },
    predictiveBackGestureEnabled: false,
    ...(existsSync(FIREBASE) ? { googleServicesFile: FIREBASE } : {}),
  },
  web: {
    favicon: './assets/favicon.png',
  },
  plugins: [
    'expo-router',
    [
      'expo-image-picker',
      {
        photosPermission: 'Mbiling accède à vos photos pour les envoyer à vos agents.',
        cameraPermission: 'Mbiling utilise l’appareil photo pour envoyer une photo à vos agents.',
        microphonePermission: false,
      },
    ],
    [
      'expo-audio',
      {
        microphonePermission: 'Mbiling utilise le micro pour dicter vos messages et parler à vos agents.',
        enableBackgroundRecording: false,
      },
    ],
    [
      'expo-splash-screen',
      {
        image: './assets/demarrage.png',
        imageWidth: 220,
        backgroundColor: FOND,
      },
    ],
    'expo-secure-store',
    'expo-web-browser',
    [
      'expo-local-authentication',
      { faceIDPermission: 'Mbiling utilise Face ID pour verrouiller l’application.' },
    ],
    [
      'expo-notifications',
      { icon: './assets/icone-notification.png', color: '#F2A93B', defaultChannel: 'activite' },
    ],
  ],
  experiments: {
    typedRoutes: true,
  },
  extra: {
    serveur,
    eas: { projectId: PROJET_EXPO },
  },
});
