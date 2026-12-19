/**
 * Palette de Mbiling Mobile, reprise du site public (site/assets/site.css), modes sombre et clair.
 * Le mode sombre est le mode par défaut. `accent` est l'or des boutons et des remplissages ;
 * `accentTexte` est l'or lisible pour le texte (plus foncé en mode clair, comme sur le site).
 */
export type Palette = {
  estSombre: boolean;
  fond: string;
  surface: string;
  surfaceHaute: string;
  bordure: string;
  barre: string;
  barreBordure: string;
  texte: string;
  texteDoux: string;
  texteDiscret: string;
  accent: string;
  accentTexte: string;
  accentDoux: string;
  surAccent: string;
  succes: string;
  alerte: string;
  danger: string;
  info: string;
  bulleUtilisateur: string;
  bulleUtilisateurBordure: string;
};

export const sombre: Palette = {
  estSombre: true,
  fond: '#141317',
  surface: '#212024',
  surfaceHaute: '#29272B',
  bordure: '#2F2D32',
  barre: '#1C1A1E',
  barreBordure: '#2A282C',
  texte: '#ECE8EE',
  texteDoux: '#CFCBD1',
  texteDiscret: '#9F9CA2',
  accent: '#E3AD6A',
  accentTexte: '#E5B984',
  accentDoux: 'rgba(227, 173, 106, 0.14)',
  surAccent: '#1F160B',
  succes: '#4ADE80',
  alerte: '#F5A524',
  danger: '#F87171',
  info: '#60A5FA',
  bulleUtilisateur: '#2E2620',
  bulleUtilisateurBordure: '#5A4428',
};

export const clair: Palette = {
  estSombre: false,
  fond: '#F4F3F1',
  surface: '#FFFFFF',
  surfaceHaute: '#ECEBE9',
  bordure: '#DCDAD7',
  barre: '#ECEBE9',
  barreBordure: '#DCDAD7',
  texte: '#1C1A1F',
  texteDoux: '#3A383D',
  texteDiscret: '#625F66',
  accent: '#E3AD6A',
  accentTexte: '#9A6A1F',
  accentDoux: 'rgba(227, 173, 106, 0.22)',
  surAccent: '#1F160B',
  succes: '#15803D',
  alerte: '#B45309',
  danger: '#DC2626',
  info: '#1D4ED8',
  bulleUtilisateur: '#F6E6CC',
  bulleUtilisateurBordure: '#E3C493',
};
