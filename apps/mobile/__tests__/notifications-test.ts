import { ACTION_APPROUVER, ACTION_REFUSER, CHEMIN, destination, repondreDepuisNotification } from '@/notifications/action';
import { lireAppui, traiterAppui, type DependancesReponse } from '@/notifications/reponse';

const APPROBATION = { type: 'approbation', idDemande: 'r1', profil: 'comptable', sessionId: 's1', critique: false };

function cellule(statut: number, corps: unknown = {}) {
  const appels: { chemin: string; init: RequestInit }[] = [];
  const appel = async (chemin: string, init: RequestInit) => {
    appels.push({ chemin, init });
    return new Response(JSON.stringify(corps), { status: statut });
  };
  return { appel, appels };
}

describe('répondre depuis la notification', () => {
  it('« Approuver une fois » envoie once à la bonne demande', async () => {
    const c = cellule(200, { resultat: 'retenue' });
    expect(await repondreDepuisNotification(APPROBATION, ACTION_APPROUVER, c.appel)).toBe('retenue');
    expect(c.appels[0].chemin).toBe(`${CHEMIN}/approbations/r1`);
    expect(JSON.parse(String(c.appels[0].init.body))).toEqual({ choix: 'once' });
  });

  it('« Refuser » envoie deny, même pour une action critique', async () => {
    const c = cellule(200, { resultat: 'retenue' });
    expect(await repondreDepuisNotification({ ...APPROBATION, critique: true }, ACTION_REFUSER, c.appel)).toBe('retenue');
    expect(JSON.parse(String(c.appels[0].init.body))).toEqual({ choix: 'deny' });
  });

  it("n'approuve jamais une action critique depuis la notification", async () => {
    const c = cellule(200);
    expect(await repondreDepuisNotification({ ...APPROBATION, critique: true }, ACTION_APPROUVER, c.appel)).toBe('a_ouvrir');
    expect(c.appels).toEqual([]);
  });

  it('dit quand la demande était déjà réglée, ou à régler dans l’application', async () => {
    expect(await repondreDepuisNotification(APPROBATION, ACTION_APPROUVER, cellule(200, { resultat: 'deja_reglee' }).appel)).toBe('deja_reglee');
    expect(await repondreDepuisNotification(APPROBATION, ACTION_APPROUVER, cellule(404).appel)).toBe('a_ouvrir');
    expect(await repondreDepuisNotification(APPROBATION, ACTION_APPROUVER, cellule(403).appel)).toBe('a_ouvrir');
    expect(await repondreDepuisNotification(APPROBATION, ACTION_APPROUVER, cellule(503).appel)).toBe('echec');
    const enPanne = async () => {
      throw new TypeError('Network request failed');
    };
    expect(await repondreDepuisNotification(APPROBATION, ACTION_APPROUVER, enPanne)).toBe('echec');
  });

  it('ignore un bouton inconnu ou une notification qui n’est pas une approbation', async () => {
    const c = cellule(200);
    expect(await repondreDepuisNotification(APPROBATION, 'autre', c.appel)).toBe('a_ouvrir');
    expect(await repondreDepuisNotification({ type: 'fin' }, ACTION_APPROUVER, c.appel)).toBe('a_ouvrir');
    expect(c.appels).toEqual([]);
  });
});

describe('lecture d’un appui', () => {
  it('lit la forme de l’écouteur (application ouverte)', () => {
    expect(
      lireAppui({
        actionIdentifier: ACTION_APPROUVER,
        notification: { request: { identifier: 'n1', content: { data: APPROBATION } } },
      }),
    ).toEqual({ action: ACTION_APPROUVER, idNotification: 'n1', donnees: APPROBATION });
  });

  it('lit la forme de la tâche d’arrière-plan, où Android livre les données en texte', () => {
    const appui = lireAppui({
      actionIdentifier: ACTION_REFUSER,
      notification: { request: { identifier: 'n2', content: { dataString: JSON.stringify(APPROBATION) } } },
    });
    expect(appui?.donnees.idDemande).toBe('r1');
  });

  it('refuse ce qui n’est pas un appui', () => {
    expect(lireAppui({ notification: {} })).toBeNull();
    expect(lireAppui('n’importe quoi')).toBeNull();
  });
});

describe('traitement complet d’un appui', () => {
  function dependances(statut: number, corps: unknown) {
    const journal: string[] = [];
    const d: DependancesReponse = {
      appel: cellule(statut, corps).appel,
      fermer: async (id) => {
        journal.push(`fermer:${id}`);
      },
      signaler: async (texte) => {
        journal.push(`signaler:${texte}`);
      },
    };
    return { d, journal };
  }

  it('répond, retire la notification et confirme', async () => {
    const { d, journal } = dependances(200, { resultat: 'retenue' });
    const issue = await traiterAppui({ action: ACTION_APPROUVER, idNotification: 'n1', donnees: APPROBATION }, d);
    expect(issue).toBe('retenue');
    expect(journal).toEqual(['fermer:n1', 'signaler:Approuvé depuis la notification']);
  });

  it('garde la notification si la réponse n’est pas partie', async () => {
    const { d, journal } = dependances(503, {});
    await traiterAppui({ action: ACTION_REFUSER, idNotification: 'n1', donnees: APPROBATION }, d);
    expect(journal).toEqual(['signaler:Réponse non envoyée : ouvrez Mbiling']);
  });
});

describe('où mène un toucher', () => {
  it('ouvre les approbations, ou la conversation de la tâche', () => {
    expect(destination(APPROBATION)).toEqual({ pathname: '/approbations' });
    expect(destination({ type: 'fin', profil: 'comptable', sessionId: 's1' })).toEqual({
      pathname: '/discussion/[profil]/[session]',
      params: { profil: 'comptable', session: 's1' },
    });
    expect(destination({ type: 'essai' })).toEqual({ pathname: '/' });
  });
});
