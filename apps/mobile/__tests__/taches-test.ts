import { enSecondes, lireExecutions, lireTaches, planificationLisible } from '@/cloud/taches';
import { destination } from '@/notifications/action';

const deux = (n: number) => String(n).padStart(2, '0');

describe('tâches planifiées', () => {
  it('lit les tâches de la cellule, actives d’abord', () => {
    const taches = lireTaches([
      { id: 'b', prompt: 'Relancer les clients', enabled: false, schedule: { expr: '0 9 * * 1' }, profile: 'comptable' },
      {
        id: 'a', name: 'Morning briefing', profile_name: 'default', schedule_display: '0 8 * * *', enabled: true,
        state: 'scheduled', last_status: 'blocked_config', last_error: 'Aucun modèle', next_run_at: '2026-12-12T08:00:00+00:00',
      },
      { pas: 'une tâche' },
    ]);
    expect(taches.map((j) => [j.id, j.nom, j.profil, j.etat])).toEqual([
      ['a', 'Morning briefing', 'default', 'echec'],
      ['b', 'Relancer les clients', 'comptable', 'pause'],
    ]);
    expect(taches[0].prochaine).toBe(Date.parse('2026-12-12T08:00:00Z') / 1000);
    expect(taches[0].erreur).toBe('Aucun modèle');
  });

  it('distingue une conversation de la sortie d’un script', () => {
    const r = lireExecutions({ runs: [
      { id: 'local-97a', title: null, preview: '', source: 'cron', started_at: 1796976080.3 },
      { id: 'cron_output:a:exec:0', title: 'Script-only run', source: 'cron_output', started_at: 1796889655 },
    ] });
    expect(r.map((e) => [e.id, e.conversation])).toEqual([['local-97a', true], ['cron_output:a:exec:0', false]]);
    expect(enSecondes(1796976080309)).toBe(1796976080);
  });

  it('écrit la planification en clair', () => {
    expect(planificationLisible('every 30m')).toBe('Toutes les 30 min');
    expect(planificationLisible('*/15 * * * *')).toBe('Toutes les 15 min');
    expect(planificationLisible('0 */2 * * *')).toBe('Toutes les 2 h');
    const maintenant = new Date(Date.UTC(2026, 11, 12, 12));
    const h = new Date(Date.UTC(2026, 11, 12, 8, 0));
    expect(planificationLisible('0 8 * * *', maintenant)).toBe(`Chaque jour à ${deux(h.getHours())}:${deux(h.getMinutes())}`);
    expect(planificationLisible('0 8 * * 1', maintenant)).toBe(`Chaque lundi à ${deux(h.getHours())}:${deux(h.getMinutes())}`);
    expect(planificationLisible('0 8 1 * *')).toBe('0 8 1 * *');
  });

  it('une notification de résultat ouvre la conversation de l’exécution', () => {
    expect(destination({ type: 'resultat', profil: 'default', sessionId: 's1' })).toEqual({
      pathname: '/discussion/[profil]/[session]',
      params: { profil: 'default', session: 's1' },
    });
  });
});
