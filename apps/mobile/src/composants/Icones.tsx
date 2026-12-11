import type { ColorValue } from 'react-native';
import Svg, { Circle, Path, Rect } from 'react-native-svg';

/** Icônes au trait de la maquette (24 × 24). */
type Props = { couleur: ColorValue; taille?: number; epaisseur?: number };

function Cadre({ couleur, taille = 24, epaisseur = 1.8, children }: Props & { children: React.ReactNode }) {
  return (
    <Svg
      width={taille}
      height={taille}
      viewBox="0 0 24 24"
      fill="none"
      stroke={couleur}
      strokeWidth={epaisseur}
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      {children}
    </Svg>
  );
}

export function IconeAujourdhui(p: Props) {
  return (
    <Cadre {...p}>
      <Path d="M3 10.5 12 3l9 7.5V20a1 1 0 0 1-1 1h-5v-6h-6v6H4a1 1 0 0 1-1-1z" />
    </Cadre>
  );
}

export function IconeEquipe(p: Props) {
  return (
    <Cadre {...p}>
      <Circle cx={9} cy={8} r={3.5} />
      <Path d="M2.5 20c.6-3.6 3.3-5.5 6.5-5.5s5.9 1.9 6.5 5.5" />
      <Circle cx={17} cy={9} r={2.5} />
      <Path d="M16 14.6c2.9.2 4.9 2 5.5 5.4" />
    </Cadre>
  );
}

export function IconeMicro(p: Props) {
  return (
    <Cadre epaisseur={2} {...p}>
      <Rect x={9} y={3} width={6} height={11} rx={3} />
      <Path d="M5 11a7 7 0 0 0 14 0M12 18v3" />
    </Cadre>
  );
}

export function IconeTelephone(p: Props) {
  return (
    <Cadre {...p}>
      <Path d="M21 16.9v3a2 2 0 0 1-2.2 2 19.8 19.8 0 0 1-8.6-3.1 19.5 19.5 0 0 1-6-6A19.8 19.8 0 0 1 1.1 4.2 2 2 0 0 1 3.1 2h3a2 2 0 0 1 2 1.7c.1 1 .4 1.9.7 2.8a2 2 0 0 1-.5 2.1L7 9.9a16 16 0 0 0 6 6l1.3-1.3a2 2 0 0 1 2.1-.4c.9.3 1.8.6 2.8.7a2 2 0 0 1 1.7 2z" />
    </Cadre>
  );
}

export function IconeTrombone(p: Props) {
  return (
    <Cadre {...p}>
      <Path d="m21 11.5-8.6 8.6a5.5 5.5 0 0 1-7.8-7.8l8.6-8.6a3.7 3.7 0 0 1 5.2 5.2l-8.6 8.6a1.8 1.8 0 0 1-2.6-2.6l7.9-7.9" />
    </Cadre>
  );
}

export function IconeDocument(p: Props) {
  return (
    <Cadre {...p}>
      <Path d="M14 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8z" />
      <Path d="M14 3v5h5M9 13h6M9 17h6" />
    </Cadre>
  );
}

export function IconeApprobations(p: Props) {
  return (
    <Cadre {...p}>
      <Path d="M12 3 4.5 6v5.5c0 4.6 3.2 8.2 7.5 9.5 4.3-1.3 7.5-4.9 7.5-9.5V6z" />
      <Path d="m8.8 12 2.2 2.2 4.4-4.4" />
    </Cadre>
  );
}

export function IconeTaches(p: Props) {
  return (
    <Cadre {...p}>
      <Rect x={3} y={4} width={5} height={16} rx={1.5} />
      <Rect x={10} y={4} width={5} height={10} rx={1.5} />
      <Rect x={17} y={4} width={4} height={13} rx={1.5} />
    </Cadre>
  );
}
