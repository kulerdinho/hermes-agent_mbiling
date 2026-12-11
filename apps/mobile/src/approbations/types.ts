/** Une action d'un agent qui attend l'accord de l'utilisateur, quelle que soit sa conversation. */
export type ApprobationEnAttente = {
  /** Unique sur le téléphone : conversation + question. */
  cle: string;
  idQuestion: string;
  sessionId: string;
  /** Profil (agent) qui demande, s'il est connu. */
  profil: string;
  /** Titre de la conversation, pour situer la demande quand l'agent n'est pas connu. */
  titreConversation: string;
  commande: string;
  description: string;
  choix: string[];
  /** Reçue à (millisecondes) : sert à l'ordre de la pile et à « il y a 4 min ». */
  recueA: number;
  /** Dialecte canonique : à rendre avec la réponse. */
  generation?: number;
  /** Demande l'empreinte ou Face ID avant d'être approuvée. */
  critique: boolean;
};
