import { useMemo } from 'react';
import { View } from 'react-native';
import Svg, { Path } from 'react-native-svg';
import { toQR } from 'toqr';

/**
 * QR code dessiné en SVG (le site utilise la bibliothèque « qrcode » pour une image) : modules
 * noirs sur fond blanc, avec une marge, pour rester lisible quel que soit le thème.
 */
export function QrCode({ valeur, taille = 224, marge = 2, libelle }: { valeur: string; taille?: number; marge?: number; libelle: string }) {
  const { chemin, cote } = useMemo(() => {
    const modules = toQR(valeur);
    const n = Math.round(Math.sqrt(modules.length));
    let d = '';
    for (let y = 0; y < n; y++) {
      for (let x = 0; x < n; x++) {
        if (modules[y * n + x]) d += `M${x + marge} ${y + marge}h1v1h-1z`;
      }
    }
    return { chemin: d, cote: n + marge * 2 };
  }, [valeur, marge]);

  return (
    <View accessible accessibilityRole="image" accessibilityLabel={libelle} style={{ width: taille, height: taille, backgroundColor: '#FFFFFF', borderRadius: 12, overflow: 'hidden' }}>
      <Svg width={taille} height={taille} viewBox={`0 0 ${cote} ${cote}`}>
        <Path d={chemin} fill="#000000" />
      </Svg>
    </View>
  );
}
