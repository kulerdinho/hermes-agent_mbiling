/**
 * Brouillon des premiers pas, gardé sur le téléphone (comme le `localStorage` de Mbiling Web) :
 * étape, organisation, nom, rôle, instructions. Rien de secret, jamais de clé.
 */
import { File, Paths } from 'expo-file-system';

import { lireBrouillon, type Brouillon } from './accueil';

const NOM = 'mbiling-accueil-brouillon.json';

function fichier(): File {
  return new File(Paths.document, NOM);
}

export function chargerBrouillon(): Brouillon {
  try {
    const f = fichier();
    return f.exists ? lireBrouillon(f.textSync()) : {};
  } catch {
    return {};
  }
}

export function ecrireBrouillon(b: Brouillon): void {
  try {
    void fichier()
      .write(JSON.stringify(b))
      .catch(() => undefined);
  } catch {
    /* stockage plein ou interdit : le brouillon n'est qu'un confort */
  }
}

export function oublierBrouillon(): void {
  try {
    const f = fichier();
    if (f.exists) f.delete();
  } catch {
    /* rien */
  }
}
