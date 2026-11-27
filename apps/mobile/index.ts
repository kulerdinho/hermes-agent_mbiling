// Point d'entrée : la tâche des notifications doit être définie avant le reste de l'application
// (Expo la réveille seule quand un bouton de notification est touché, application fermée).
import './src/notifications/tache';
import 'expo-router/entry';
