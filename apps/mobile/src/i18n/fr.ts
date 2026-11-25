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
  'commun.annuler': 'Annuler',

  'connexion.titre': 'Bienvenue sur Mbiling',
  'connexion.sousTitre': 'Pilotez votre équipe d’agents depuis votre téléphone.',
  'connexion.bouton': 'Se connecter',
  'connexion.enCours': 'Connexion…',
  'connexion.explication': 'La page de connexion Mbiling va s’ouvrir. Vous reviendrez ici automatiquement.',
  'connexion.erreur.annulee': 'Connexion annulée.',
  'connexion.erreur.refusee': 'La connexion n’a pas abouti. Réessayez.',
  'connexion.erreur.reseau': 'Mbiling est injoignable. Vérifiez votre connexion internet.',
  'connexion.erreur.expiree': 'Votre session a pris fin. Reconnectez-vous.',
  'connexion.erreur.inconnue': 'Une erreur est survenue. Réessayez.',

  'reglages.titre': 'Réglages',
  'reglages.ouvrir': 'Ouvrir les réglages',
  'reglages.fermer': 'Fermer',
  'reglages.compte': 'Compte',
  'reglages.securite': 'Sécurité',
  'reglages.verrou': 'Verrouiller avec l’empreinte ou Face ID',
  'reglages.verrouAide': 'Mbiling demandera votre empreinte à l’ouverture.',
  'reglages.verrouIndisponible': 'Aucune empreinte ni Face ID n’est configuré sur ce téléphone.',
  'reglages.deconnexion': 'Se déconnecter',
  'reglages.deconnexionTitre': 'Se déconnecter ?',
  'reglages.deconnexionTexte': 'Vous devrez vous reconnecter pour piloter vos agents depuis ce téléphone.',

  'verrou.titre': 'Mbiling est verrouillé',
  'verrou.bouton': 'Déverrouiller',
  'verrou.invite': 'Déverrouiller Mbiling',

  'aujourdhui.bonjour': 'Bonjour',
} as const;

export type CleTexte = keyof typeof fr;
