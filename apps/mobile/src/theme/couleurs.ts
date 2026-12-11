/**
 * Palette de Mbiling Mobile, reprise de la maquette validée le 4 novembre 2026.
 * Le mode sombre est le mode par défaut ; le mode clair suit les mêmes rôles.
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
  fond: '#0E0F13',
  surface: '#181A21',
  surfaceHaute: '#1C1F27',
  bordure: '#262933',
  barre: '#121319',
  barreBordure: '#23262F',
  texte: '#F2F1EE',
  texteDoux: '#D9D8D3',
  texteDiscret: '#9EA2AC',
  accent: '#F2A93B',
  surAccent: '#14110A',
  succes: '#3DD9B3',
  alerte: '#F2A93B',
  danger: '#FF7A6B',
  info: '#7C8CFF',
  bulleUtilisateur: '#2A2418',
  bulleUtilisateurBordure: '#4A3A1C',
};

export const clair: Palette = {
  estSombre: false,
  fond: '#F7F6F2',
  surface: '#FFFFFF',
  surfaceHaute: '#FFFFFF',
  bordure: '#E3E1DA',
  barre: '#FFFFFF',
  barreBordure: '#E3E1DA',
  texte: '#14151A',
  texteDoux: '#3A3C44',
  texteDiscret: '#62656E',
  accent: '#B8740F',
  surAccent: '#FFFFFF',
  succes: '#0F8A6C',
  alerte: '#B8740F',
  danger: '#C2410C',
  info: '#4B57C9',
  bulleUtilisateur: '#F6E7C8',
  bulleUtilisateurBordure: '#E8CF9C',
};
