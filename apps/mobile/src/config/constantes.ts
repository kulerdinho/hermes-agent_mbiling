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

/**
 * Choix d'approbation qui demandent l'empreinte ou Face ID : les accords durables. Une action
 * déconseillée par l'IA de contrôle la demande aussi, quel que soit le choix. Réglage par défaut,
 * en attendant qu'il vienne de la Console.
 */
export const EMPREINTE_POUR_CHOIX: readonly string[] = ['session', 'always'];

/** Vérification des approbations en attente tant que l'application est ouverte (filet de sécurité). */
export const INTERVALLE_APPROBATIONS_MS = 20_000;
