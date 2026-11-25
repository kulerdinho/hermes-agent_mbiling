/**
 * Textes de l'application, en français. Aucun texte n'est écrit en dur dans les écrans :
 * ils passent tous par `t()`. Plus tard, la Console pourra en remplacer une partie
 * (textes envoyés par le serveur, fusionnés par-dessus ceux-ci).
 */
export const fr = {
  'onglet.aujourdhui': "Aujourd'hui",
  'onglet.equipe': 'Équipe',
  'onglet.chat': 'Parler à un agent',
  'onglet.approbations': 'Approbations',
  'onglet.taches': 'Tâches',

  'aujourdhui.titre': "Aujourd'hui",
  'aujourdhui.vide': 'Le brief du matin, vos agents et vos compteurs apparaîtront ici.',
  'equipe.titre': 'Mon équipe',
  'equipe.vide': "L'organigramme de vos agents apparaîtra ici.",
  'chat.titre': 'Parler à un agent',
  'chat.vide': 'Choisissez un agent pour lui écrire ou lui envoyer un message vocal.',
  'approbations.titre': 'Approbations',
  'approbations.vide': 'Les actions qui attendent votre accord apparaîtront ici.',
  'taches.titre': 'Tâches',
  'taches.vide': 'Le tableau des tâches de vos agents apparaîtra ici.',

  'commun.bientot': 'Bientôt disponible',
} as const;

export type CleTexte = keyof typeof fr;
