import { dupliquer, ErreurConversation, renommer, supprimer } from '@/cloud/gestionConversations';

type Appel = { chemin: string; init?: RequestInit };

function fauxAppel(reponses: Record<string, { status?: number; corps: unknown }>) {
  const appels: Appel[] = [];
  const appel = async (chemin: string, init?: RequestInit) => {
    appels.push({ chemin, init });
    const cle = Object.keys(reponses).find((k) => chemin.includes(k));
    const r = (cle && reponses[cle]) || { status: 404, corps: { detail: 'not_found' } };
    return new Response(JSON.stringify(r.corps), { status: r.status ?? 200 });
  };
  return { appel, appels };
}

const instantane = { corps: { session_id: 's1', exists: true, runtime_revision: 7, runtime_generation: 2 } };
const id = () => 'req-1';

describe('renommer, supprimer, dupliquer', () => {
  it('renomme avec la version lue juste avant', async () => {
    const { appel, appels } = fauxAppel({ 'mutation-snapshot': instantane, '/api/sessions/s1': { corps: { ok: true, title: 'Budget 2027' } } });
    expect(await renommer(appel, 's1', 'comptable', '  Budget 2027 ', id)).toBe('Budget 2027');
    expect(appels[0].chemin).toBe('/api/sessions/s1/mutation-snapshot?profile=comptable');
    expect(appels[1].init?.method).toBe('PATCH');
    expect(JSON.parse(String(appels[1].init?.body))).toEqual({
      title: 'Budget 2027', request_id: 'req-1', expected_revision: 7, expected_generation: 2, profile: 'comptable',
    });
  });

  it('supprime en joignant l’identité dans l’adresse', async () => {
    const { appel, appels } = fauxAppel({ 'mutation-snapshot': instantane, '/api/sessions/s1': { corps: { ok: true } } });
    await supprimer(appel, 's1', 'default', id);
    expect(appels[1].init?.method).toBe('DELETE');
    expect(appels[1].chemin).toBe('/api/sessions/s1?profile=default&request_id=req-1&expected_revision=7&expected_generation=2');
  });

  it('dit quand l’agent travaille encore dans la conversation', async () => {
    const { appel } = fauxAppel({ 'mutation-snapshot': instantane, '/api/sessions/s1': { status: 409, corps: { detail: 'session_busy' } } });
    await expect(supprimer(appel, 's1', 'default', id)).rejects.toMatchObject({ raison: 'occupee' });
    const absent = fauxAppel({ 'mutation-snapshot': { corps: { exists: false, runtime_revision: 0 } } });
    await expect(renommer(absent.appel, 's1', 'default', 'x', id)).rejects.toBeInstanceOf(ErreurConversation);
  });

  it('duplique selon le dialecte de la cellule', async () => {
    const { appel } = fauxAppel({ 'mutation-snapshot': instantane });
    const requetes: { m: string; p: Record<string, unknown> }[] = [];
    const requete = async (m: string, p: Record<string, unknown>) => {
      requetes.push({ m, p });
      return m === 'session.mutate' ? { branched_session_id: 's2' } : { session_id: 'run-9', stored_session_id: 's3' };
    };
    expect(await dupliquer(appel, requete, true, 's1', 'default', 'Budget (copie)', id)).toBe('s2');
    expect(requetes[0]).toEqual({
      m: 'session.mutate',
      p: { session_id: 's1', request_id: 'req-1', expected_revision: 7, expected_generation: 2, operation: 'branch', payload: { title: 'Budget (copie)' }, profile: 'default' },
    });
    expect(await dupliquer(appel, requete, false, 's1', 'default', 'Budget (copie)', id)).toBe('s3');
    expect(requetes[1]).toEqual({ m: 'session.branch_stored', p: { parent_session_id: 's1', title: 'Budget (copie)', profile: 'default' } });
  });
});
