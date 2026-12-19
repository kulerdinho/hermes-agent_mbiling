/**
 * Ce que l'utilisateur voit de chaque fournisseur d'IA à l'étape « Son cerveau » : nom, page où
 * créer une clé, début d'une clé, nom de l'abonnement. Mêmes fiches que Mbiling Web
 * (components/accueil/LogosFournisseurs.tsx). Quels fournisseurs et quels modes sont proposés vient
 * du réglage de Management.
 */
import { t } from '@/i18n';

import type { IdFournisseur, ModeConnexion } from './accueil';

export type Fiche = { nom: string; pageCles: string; exemple: string; abonnement?: string; teinte: [string, string] };

export const FICHES: Record<IdFournisseur, Fiche> = {
  openai: { nom: 'OpenAI GPT', pageCles: 'https://platform.openai.com/api-keys', exemple: 'sk-…', abonnement: 'ChatGPT', teinte: ['#1b1b1f', '#0d3b30'] },
  anthropic: { nom: 'Claude', pageCles: 'https://console.anthropic.com/settings/keys', exemple: 'sk-ant-…', teinte: ['#3a2118', '#7a3b26'] },
  qwen: { nom: 'Qwen', pageCles: 'https://modelstudio.console.alibabacloud.com/', exemple: 'sk-…', teinte: ['#221a4d', '#4b35c9'] },
  deepseek: { nom: 'DeepSeek', pageCles: 'https://platform.deepseek.com/api_keys', exemple: 'sk-…', teinte: ['#14204f', '#2c49d6'] },
};

/** Sous-titre fermé : « clé API · abonnement ChatGPT ». */
export function libelleModes(modes: ModeConnexion[], fiche: Fiche): string {
  return modes
    .map((m) => (m === 'api' ? t('premiersPas.cerveau.modeCle') : t('premiersPas.cerveau.modeAbonnement').replace('{nom}', fiche.abonnement ?? '').trim()))
    .join(' · ');
}

/** Bouton de mode : « Clé API » ou « Mon abonnement ChatGPT ». */
export function libelleBoutonMode(mode: ModeConnexion, fiche: Fiche): string {
  return mode === 'api' ? t('premiersPas.cerveau.boutonCle') : t('premiersPas.cerveau.boutonAbonnement').replace('{nom}', fiche.abonnement ?? '').trim();
}
