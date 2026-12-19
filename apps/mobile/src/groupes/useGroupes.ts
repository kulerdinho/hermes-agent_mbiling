import * as Crypto from 'expo-crypto';
import type { Href } from 'expo-router';
import { useCallback, useMemo } from 'react';

import { useAgents, useCanal, useEtatCanal } from '@/cloud/CanalContexte';

import type { AgentConnu, Requete } from './groupes';

/**
 * Les appels JSON-RPC des groupes, par le canal en direct. Le canal se coupe quand le serveur
 * redémarre : on attend qu'il soit rouvert avant la requête (comme Mbiling Web).
 */
export function useRequeteGroupes(): { requete: Requete; connecte: boolean } {
  const canal = useCanal();
  const etat = useEtatCanal();
  const requete = useCallback<Requete>(
    async (methode, params) => {
      if (canal.lireEtat() !== 'ouvert') await canal.ouvrir();
      return canal.requete(methode, params);
    },
    [canal],
  );
  return { requete, connecte: etat === 'ouvert' };
}

/** Les agents de la cellule, sous la forme qu'utilisent les groupes. */
export function useAgentsGroupes(): { agents: AgentConnu[]; liste: ReturnType<typeof useAgents> } {
  const liste = useAgents();
  const agents = useMemo(() => (liste.donnees ?? []).map((a) => ({ nom: a.nom, nomAffiche: a.nomAffiche })), [liste.donnees]);
  return { agents, liste };
}

export const nouvelId = (): string => Crypto.randomUUID();

/** Adresses des écrans de groupes (les routes typées sont générées au lancement d'Expo). */
export const routes = {
  liste: '/groupes' as Href,
  creation: '/groupes/nouveau' as Href,
  groupe: (roomId: string, archive: boolean) =>
    ({ pathname: '/groupes/[salon]', params: { salon: roomId, archive: archive ? '1' : '0' } }) as unknown as Href,
};
