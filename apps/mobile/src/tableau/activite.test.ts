import { chargerActivite, chiffres, deduireNotifications, ilYa, lireConversations, prochaines, type Traduire } from './activite';

const tr: Traduire = (cle, valeurs) => `${cle}${valeurs ? JSON.stringify(valeurs) : ''}`;

const reponses: Record<string, unknown> = {
  '/api/status': { active_sessions: 3, gateway_running: false },
  '/api/sessions?limit=8&offset=0&order=recent': {
    sessions: [
      { id: 's1', title: null, preview: 'Devis Kéla', profile: 'ama', last_active: 100, message_count: 4 },
      { id: '', title: 'ignorée' },
    ],
  },
  '/api/cron/jobs?profile=all': [
    { id: 'j1', name: 'Rapport', enabled: true, next_run_at: '2026-12-20T08:00:00Z', last_status: 'ok' },
    { id: 'j2', prompt: 'Veille', enabled: true, next_run_at: '2026-12-19T18:00:00Z', last_status: 'error', last_error: 'Délai dépassé' },
    { id: 'j3', name: 'Pause', enabled: false },
  ],
  '/api/plugins/kanban/board': {
    columns: [
      { name: 'running', tasks: [{ id: 1, title: 'Facture', assignee: 'kofi' }] },
      { name: 'todo', tasks: [{ id: 2, title: 'Relance' }] },
      { name: 'blocked', tasks: [{ id: 3, title: 'TVA' }] },
      { name: 'done', tasks: [{ id: 4, title: 'Fini' }] },
    ],
  },
  '/api/profiles': { profiles: [{ name: 'default', gateway_running: true }, { name: 'kofi', gateway_running: false }] },
  '/api/pairing': { pending: [{ code: 'A' }, { code: 'B' }] },
};

describe('activité du tableau de bord', () => {
  it('lit toutes les sources et calcule les chiffres comme le web', async () => {
    const a = await chargerActivite(async (chemin) => reponses[chemin] ?? null, tr);
    expect(chiffres(a)).toEqual({
      conversationsActives: 3,
      conversationsRecentes: 1,
      agentsActifs: 1,
      agentsTotal: 2,
      tachesEnCours: 1,
      tachesOuvertes: 3,
      planifieesActives: 2,
      planifieesEnPause: 1,
    });
    expect(a.conversations[0]).toEqual({ id: 's1', titre: 'Devis Kéla', profil: 'ama', derniereActivite: 100, messages: 4 });
    expect(prochaines(a).map((j) => j.id)).toEqual(['j2', 'j1']);
    expect(a.notifications.map((n) => n.id)).toEqual(['passerelle', 'appairage', 'cron-j2', 'kanban-3']);
    expect(a.notifications[2].detail).toBe('Délai dépassé');
  });

  it('une source en échec laisse sa part vide', async () => {
    const a = await chargerActivite(async (chemin) => {
      if (chemin === '/api/plugins/kanban/board') throw new Error('absent');
      return null;
    }, tr);
    expect(a.kanban).toBeNull();
    expect(a.passerelleEnMarche).toBeNull();
    expect(a.notifications).toEqual([]);
  });

  it('notifications : un seul appareil, tâche bloquée sans agent', () => {
    const n = deduireNotifications(
      {
        conversationsActives: 0,
        passerelleEnMarche: true,
        conversations: [],
        planifiees: [],
        kanban: [{ nom: 'blocked', taches: [{ id: '9', titre: 'X', agent: '' }] }],
        profils: [],
        appareilsEnAttente: 1,
      },
      tr,
    );
    expect(n.map((x) => x.titre)).toEqual(['tableau.notif.appareil', 'tableau.notif.bloquee{"titre":"X"}']);
    expect(n[1].detail).toBe('tableau.notif.sansAgent');
  });

  it('conversation sans titre ni aperçu : titre vide, profil par défaut', () => {
    expect(lireConversations({ sessions: [{ id: 'a' }] })[0]).toMatchObject({ titre: '', profil: 'default' });
  });

  it('ilYa : passé et futur', () => {
    const maintenant = Date.parse('2026-12-19T12:00:00Z');
    expect(ilYa(maintenant / 1000 - 30, tr, maintenant)).toBe('tableau.temps.ilYa{"duree":"tableau.temps.secondes"}');
    expect(ilYa('2026-12-19T14:00:00Z', tr, maintenant)).toBe('tableau.temps.dans{"duree":"tableau.temps.heures{\\"n\\":2}"}');
    expect(ilYa('', tr, maintenant)).toBe('');
  });
});
