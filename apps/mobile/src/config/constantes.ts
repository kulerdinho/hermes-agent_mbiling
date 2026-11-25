/**
 * Réglages techniques de l'application (délais, marges). Ce ne sont pas des valeurs
 * commerciales : rien ici ne dépend d'un plan ni d'un client.
 */

/** Adresse de retour de la connexion. Elle doit figurer dans `dashboard.oauth.retours_applis` de la cellule. */
export const RETOUR_CONNEXION = 'mbiling://connexion';

/** On renouvelle le jeton d'accès quand il lui reste moins de ce temps (secondes). */
export const MARGE_RENOUVELLEMENT_S = 60;

/** Vérification de la session (appareil révoqué ?) pendant que l'application est ouverte. */
export const INTERVALLE_VERIFICATION_MS = 60_000;

/** Délai en arrière-plan au-delà duquel le verrou par empreinte se réenclenche. */
export const DELAI_VERROU_MS = 30_000;

/** Délai maximal d'un appel au Cloud avant de le considérer comme perdu. */
export const DELAI_RESEAU_MS = 15_000;
