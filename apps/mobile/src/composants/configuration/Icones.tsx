import type { ColorValue } from 'react-native';
import Svg, { Circle, Path } from 'react-native-svg';

/** Icônes au trait des écrans de configuration (maquettes Modèles, Compétences, MCP, Messageries). */
type Props = { couleur: ColorValue; taille?: number; epaisseur?: number };

function Cadre({ couleur, taille = 20, epaisseur = 1.8, children }: Props & { children: React.ReactNode }) {
  return (
    <Svg
      width={taille}
      height={taille}
      viewBox="0 0 24 24"
      fill="none"
      stroke={couleur}
      strokeWidth={epaisseur}
      strokeLinecap="round"
      strokeLinejoin="round">
      {children}
    </Svg>
  );
}

export const IconeRetour = (p: Props) => (
  <Cadre epaisseur={2} {...p}>
    <Path d="M15 6l-6 6 6 6" />
  </Cadre>
);

export const IconeChevron = (p: Props) => (
  <Cadre {...p}>
    <Path d="M9 6l6 6-6 6" />
  </Cadre>
);

export const IconeModele = (p: Props) => (
  <Cadre {...p}>
    <Path d="M12 4a4 4 0 0 0-4 4 4 4 0 0 0-1 7.8V18a2 2 0 0 0 2 2h1M12 4a4 4 0 0 1 4 4 4 4 0 0 1 1 7.8V18a2 2 0 0 1-2 2h-1M12 4v16" />
  </Cadre>
);

export const IconeCoche = (p: Props) => (
  <Cadre {...p}>
    <Path d="M5 12l5 5 9-10" />
  </Cadre>
);

export const IconeCle = (p: Props) => (
  <Cadre {...p}>
    <Circle cx={8} cy={15} r={4} />
    <Path d="M11 12l9-9M17 6l3 3" />
  </Cadre>
);

export const IconeBulle = (p: Props) => (
  <Cadre {...p}>
    <Path d="M21 12a8 8 0 0 1-11.6 7.1L4 20l1-4.6A8 8 0 1 1 21 12z" />
  </Cadre>
);

export const IconeLoupe = (p: Props) => (
  <Cadre {...p}>
    <Circle cx={11} cy={11} r={7} />
    <Path d="M20 20l-3.5-3.5" />
  </Cadre>
);

export const IconePlus = (p: Props) => (
  <Cadre epaisseur={2} {...p}>
    <Path d="M12 5v14M5 12h14" />
  </Cadre>
);

export const IconeEclair = (p: Props) => (
  <Cadre {...p}>
    <Path d="M13 2 4 14h7l-1 8 9-12h-7z" />
  </Cadre>
);

export const IconeCorbeille = (p: Props) => (
  <Cadre {...p}>
    <Path d="M4 7h16M9 7V4h6v3M6 7l1 13h10l1-13" />
  </Cadre>
);

export const IconeActualiser = (p: Props) => (
  <Cadre {...p}>
    <Path d="M20 11a8 8 0 1 0-2.3 5.7M20 4v7h-7" />
  </Cadre>
);

export const IconeCrayon = (p: Props) => (
  <Cadre {...p}>
    <Path d="M4 20h4L19 9l-4-4L4 16zM14 6l4 4" />
  </Cadre>
);

export const IconeLien = (p: Props) => (
  <Cadre {...p}>
    <Path d="M14 4h6v6M20 4l-9 9M18 14v5a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V7a1 1 0 0 1 1-1h5" />
  </Cadre>
);

export const IconeFermer = (p: Props) => (
  <Cadre epaisseur={2} {...p}>
    <Path d="M6 6l12 12M18 6 6 18" />
  </Cadre>
);

export const IconeOutils = (p: Props) => (
  <Cadre {...p}>
    <Path d="M14.7 6.3a4 4 0 0 0-5.4 5.4L3 18v3h3l6.3-6.3a4 4 0 0 0 5.4-5.4l-2.5 2.5-2.5-.5-.5-2.5z" />
  </Cadre>
);

export const IconeEtoile = (p: Props) => (
  <Cadre {...p}>
    <Path d="m12 3 2.8 5.7 6.2.9-4.5 4.4 1 6.2L12 17.3 6.5 20.2l1-6.2L3 9.6l6.2-.9z" />
  </Cadre>
);
