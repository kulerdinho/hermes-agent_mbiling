import Constants from 'expo-constants';

/**
 * Adresse du Cloud Mbiling, gravée dans l'application au moment du build
 * (voir app.config.ts). Elle n'est jamais affichée ni saisie par l'utilisateur.
 */
export function adresseServeur(): string {
  const valeur = Constants.expoConfig?.extra?.serveur;
  if (typeof valeur !== 'string' || valeur.length === 0) {
    throw new Error("Adresse du serveur absente : l'application a été construite sans configuration.");
  }
  return valeur;
}
