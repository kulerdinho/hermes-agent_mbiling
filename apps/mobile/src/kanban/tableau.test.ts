import {
  actionsStatut,
  avecTableau,
  chargerTableau,
  cheminTableau,
  commenter,
  confirmationRequise,
  corpsAgent,
  corpsCommentaire,
  corpsCreation,
  corpsDeplacement,
  corpsPriorite,
  corpsTitre,
  couloirs,
  creerTache,
  deplacementsPermis,
  derniersEvenements,
  ErreurKanban,
  filtrerTableau,
  FILTRES_VIDES,
  formulaireVide,
  lireAgents,
  lireDetail,
  lirePreferences,
  lireTableau,
  lireTableaux,
  lireWorkflow,
  messageErreur,
  modifierTache,
  resultatFinal,
  sansAgentAssigne,
  solliciterRepartiteur,
} from './tableau';

const BOARD = {
  columns: [
    {
      name: 'triage',
      tasks: [{ id: 't_1', title: 'Idée', status: 'triage', priority: 0, comment_count: 0, link_counts: { parents: 0, children: 0 } }],
    },
    {
      name: 'ready',
      tasks: [
        { id: 't_2', title: 'Devis Kéla', body: 'Envoyer le devis', status: 'ready', assignee: null, tenant: 'kela', priority: 2 },
        { id: 't_3', title: 'Factures', status: 'ready', assignee: 'kofi', latest_summary: 'rapprochement TVA', progress: { done: 1, total: 3 } },
      ],
    },
    {
      name: 'running',
      tasks: [
        { id: 't_4', title: 'Veille', status: 'running', assignee: 'nadia', warnings: { count: 2, highest_severity: 'error' } },
        { id: 't_5', title: 'Relance', status: 'running', assignee: 'ama', comment_count: 3 },
        { id: 't_6', title: 'Brouillon', status: 'running' },
      ],
    },
    { name: 'done', tasks: [] },
  ],
  tenants: ['kela'],
  assignees: ['ama', 'kofi', 'nadia'],
  latest_event_id: 42,
  now: 1766000000,
};

describe('lecture du tableau', () => {
  it('garde les colonnes du serveur et lit les cartes', () => {
    const t = lireTableau(BOARD);
    expect(t.colonnes.map((c) => c.nom)).toEqual(['triage', 'ready', 'running', 'done']);
    expect(t.agents).toEqual(['ama', 'kofi', 'nadia']);
    expect(t.tenants).toEqual(['kela']);
    expect(t.dernierEvenement).toBe(42);
    const devis = t.colonnes[1].taches[0];
    expect(devis).toMatchObject({ id: 't_2', titre: 'Devis Kéla', agent: '', tenant: 'kela', priorite: 2, progression: null });
    expect(t.colonnes[1].taches[1].progression).toEqual({ faites: 1, total: 3 });
    expect(t.colonnes[2].taches[0].alertes).toEqual({ nombre: 2, gravite: 'error' });
    expect(t.colonnes[2].taches[1].commentaires).toBe(3);
  });

  it('supporte une réponse vide ou invalide', () => {
    expect(lireTableau(null).colonnes).toEqual([]);
    expect(lireTableau({ columns: [{ name: 'todo', tasks: [{ title: 'sans id' }] }] }).colonnes[0].taches).toEqual([]);
  });

  it('repère une tâche prête sans agent', () => {
    const t = lireTableau(BOARD);
    expect(sansAgentAssigne(t.colonnes[1].taches[0])).toBe(true);
    expect(sansAgentAssigne(t.colonnes[1].taches[1])).toBe(false);
  });
});

describe('filtres (comme le web)', () => {
  const t = lireTableau(BOARD);
  const ids = (x: ReturnType<typeof filtrerTableau>) => x.colonnes.flatMap((c) => c.taches.map((k) => k.id));

  it('sans filtre, tout reste', () => {
    expect(ids(filtrerTableau(t, FILTRES_VIDES))).toHaveLength(6);
  });
  it('par agent exact', () => {
    expect(ids(filtrerTableau(t, { ...FILTRES_VIDES, agent: 'kofi' }))).toEqual(['t_3']);
  });
  it('par tenant exact', () => {
    expect(ids(filtrerTableau(t, { ...FILTRES_VIDES, tenant: 'kela' }))).toEqual(['t_2']);
  });
  it('recherche dans id, titre, texte, résumé, agent', () => {
    expect(ids(filtrerTableau(t, { ...FILTRES_VIDES, recherche: 'DEVIS' }))).toEqual(['t_2']);
    expect(ids(filtrerTableau(t, { ...FILTRES_VIDES, recherche: 'tva' }))).toEqual(['t_3']);
    expect(ids(filtrerTableau(t, { ...FILTRES_VIDES, recherche: 't_6' }))).toEqual(['t_6']);
    expect(ids(filtrerTableau(t, { ...FILTRES_VIDES, recherche: 'nadia' }))).toEqual(['t_4']);
  });
  it('garde les colonnes vides', () => {
    expect(filtrerTableau(t, { ...FILTRES_VIDES, agent: 'x' }).colonnes).toHaveLength(4);
  });
});

describe('couloirs par agent', () => {
  it('groupe et trie par agent, les tâches sans agent sous le libellé donné', () => {
    const running = lireTableau(BOARD).colonnes[2].taches;
    expect(couloirs(running, '(non assigné)').map((c) => [c.agent, c.taches.length])).toEqual([
      ['(non assigné)', 1],
      ['ama', 1],
      ['nadia', 1],
    ]);
  });
});

const WORKFLOW = {
  columns: [
    { key: 'triage', label: 'Triage', icon: '◇', drag_target: true },
    { key: 'todo', label: 'Todo', icon: '◻', drag_target: true },
    { key: 'scheduled', label: 'Scheduled', icon: '⏱', drag_target: false },
    { key: 'ready', label: 'Ready', icon: '▶', drag_target: true },
    { key: 'running', label: 'Running', icon: '●', drag_target: false },
    { key: 'blocked', label: 'Blocked', icon: '⊘', drag_target: true },
    { key: 'review', label: 'Review', icon: '◎', drag_target: false },
    { key: 'done', label: 'Done', icon: '✓', drag_target: true },
  ],
  manual: {
    triage: ['ready', 'todo'],
    ready: ['blocked', 'done', 'review', 'scheduled', 'todo', 'triage'],
    done: ['ready', 'todo', 'triage'],
  },
  archived: 'archived',
};

describe('workflow', () => {
  it('lit les colonnes et la table des déplacements', () => {
    const w = lireWorkflow(WORKFLOW);
    expect(w.colonnes[2]).toEqual({ cle: 'scheduled', libelle: 'Scheduled', icone: '⏱', cible: false });
    expect(w.archive).toBe('archived');
  });
  it('déplacements permis dans l’ordre des colonnes, sans la colonne actuelle', () => {
    const w = lireWorkflow(WORKFLOW);
    expect(deplacementsPermis(w, 'triage')).toEqual(['todo', 'ready']);
    expect(deplacementsPermis(w, 'ready')).toEqual(['triage', 'todo', 'scheduled', 'blocked', 'review', 'done']);
    expect(deplacementsPermis(w, 'running')).toEqual([]);
    expect(deplacementsPermis(null, 'ready')).toEqual([]);
  });
});

describe('actions de statut du détail', () => {
  const actifs = (s: string) => actionsStatut(s).filter((a) => a.actif).map((a) => a.cle);
  it('mêmes conditions que le web', () => {
    expect(actifs('running')).toEqual(['triage', 'pret', 'bloquer', 'terminer', 'archiver']);
    expect(actifs('ready')).toEqual(['triage', 'bloquer', 'terminer', 'archiver']);
    expect(actifs('blocked')).toEqual(['triage', 'pret', 'debloquer', 'terminer', 'archiver']);
    expect(actifs('triage')).toEqual(['pret', 'archiver']);
    expect(actifs('archived')).toEqual(['triage', 'pret']);
  });
  it('débloquer envoie le statut ready', () => {
    expect(actionsStatut('blocked').find((a) => a.cle === 'debloquer')?.statut).toBe('ready');
  });
  it('confirmation pour terminé, archivé, bloqué', () => {
    expect(confirmationRequise('done')).toBe('done');
    expect(confirmationRequise('archived')).toBe('archived');
    expect(confirmationRequise('blocked')).toBe('blocked');
    expect(confirmationRequise('ready')).toBeNull();
  });
});

describe('corps des requêtes', () => {
  it('déplacement simple et terminé avec résumé', () => {
    expect(corpsDeplacement('ready')).toEqual({ status: 'ready' });
    expect(corpsDeplacement('done', '  Devis envoyé ')).toEqual({ status: 'done', result: 'Devis envoyé', summary: 'Devis envoyé' });
  });
  it('titre, agent, priorité', () => {
    expect(corpsTitre('  ')).toBeNull();
    expect(corpsTitre(' Nouveau ')).toEqual({ title: 'Nouveau' });
    expect(corpsAgent('  ')).toEqual({ assignee: '' });
    expect(corpsAgent(' kofi ')).toEqual({ assignee: 'kofi' });
    expect(corpsPriorite('3')).toEqual({ priority: 3 });
    expect(corpsPriorite('abc')).toEqual({ priority: 0 });
  });
  it('commentaire', () => {
    expect(corpsCommentaire('   ')).toBeNull();
    expect(corpsCommentaire(' Merci ')).toEqual({ body: 'Merci' });
  });
  it('création minimale', () => {
    const f = { ...formulaireVide(), titre: ' Envoyer le devis ' };
    expect(corpsCreation(f, 'todo')).toEqual({ title: 'Envoyer le devis', assignee: null, priority: 0, triage: false });
    expect(corpsCreation(formulaireVide(), 'todo')).toBeNull();
  });
  it('création complète, comme le formulaire du web', () => {
    const f = {
      ...formulaireVide('worktree', '~/projets/app'),
      titre: 'Idée',
      agent: ' kofi ',
      priorite: '2',
      parent: 't_1',
      competences: 'translation, , github-code-review ',
      modeObjectif: true,
      toursMax: '12',
    };
    expect(corpsCreation(f, 'triage')).toEqual({
      title: 'Idée',
      assignee: 'kofi',
      priority: 2,
      triage: true,
      parents: ['t_1'],
      skills: ['translation', 'github-code-review'],
      workspace_kind: 'worktree',
      workspace_path: '~/projets/app',
      goal_mode: true,
      goal_max_turns: 12,
    });
  });
  it('mode objectif sans nombre de tours valable', () => {
    const f = { ...formulaireVide(), titre: 'X', modeObjectif: true, toursMax: '0' };
    expect(corpsCreation(f, 'ready')).toEqual({ title: 'X', assignee: null, priority: 0, triage: false, goal_mode: true });
  });
});

describe('détail', () => {
  const d = lireDetail({
    task: { id: 't_9', title: 'Bilan', status: 'done', result: null, latest_summary: 'Résumé', workspace_kind: 'scratch', skills: ['a'] },
    comments: [{ id: 1, author: 'dashboard', body: 'Ok', created_at: 10 }],
    events: Array.from({ length: 25 }, (_, i) => ({ id: i, kind: `k${i}`, payload: i === 24 ? { status: 'done' } : null, created_at: i })),
    links: { parents: ['t_1'], children: [] },
    link_tasks: [{ id: 't_1', title: 'Parent', status: 'done' }],
    child_results: [],
    runs: [{ id: 3, profile: 'kofi', status: 'done', outcome: 'completed', summary: 'fait', started_at: 1, ended_at: 2 }],
  });
  it('lit la tâche, les commentaires, les liens et les exécutions', () => {
    expect(d.tache.competences).toEqual(['a']);
    expect(d.commentaires[0]).toEqual({ id: '1', auteur: 'dashboard', corps: 'Ok', creeLe: 10 });
    expect(d.parents).toEqual(['t_1']);
    expect(d.executions[0]).toMatchObject({ agent: 'kofi', issue: 'completed', fin: 2 });
  });
  it('20 derniers événements, le plus récent d’abord', () => {
    const e = derniersEvenements(d);
    expect(e).toHaveLength(20);
    expect(e[0]).toMatchObject({ type: 'k24', contenu: '{"status":"done"}' });
  });
  it('résultat final : result, sinon le résumé', () => {
    expect(resultatFinal(d.tache)).toEqual({ texte: 'Résumé', deResume: true });
    expect(resultatFinal({ ...d.tache, resultat: 'R' })).toEqual({ texte: 'R', deResume: false });
    expect(resultatFinal({ ...d.tache, resume: '' })).toBeNull();
  });
});

describe('agents, tableaux, préférences', () => {
  it('agents', () => {
    expect(lireAgents({ assignees: [{ name: 'ama', on_disk: true }, { name: '' }, { name: 'kofi' }] })).toEqual(['ama', 'kofi']);
  });
  it('tableaux', () => {
    const r = lireTableaux({
      boards: [
        { slug: 'default', name: 'Default', is_current: true, total: 3, default_workspace_kind: 'scratch' },
        { slug: 'devis', name: 'Devis Kéla', total: 1, default_workspace_kind: 'worktree', default_workdir: '~/devis', project_name: 'Kéla' },
      ],
      current: 'default',
    });
    expect(r.courant).toBe('default');
    expect(r.tableaux[1]).toMatchObject({ slug: 'devis', espaceDefaut: 'worktree', dossierDefaut: '~/devis', projet: 'Kéla' });
  });
  it('préférences par défaut', () => {
    expect(lirePreferences({})).toEqual({ tenantParDefaut: '', couloirsParAgent: true, archivesParDefaut: false });
    expect(lirePreferences({ default_tenant: 'kela', lane_by_profile: false, include_archived_by_default: true })).toEqual({
      tenantParDefaut: 'kela',
      couloirsParAgent: false,
      archivesParDefaut: true,
    });
  });
});

describe('chemins et réseau', () => {
  it('ajoute le tableau choisi', () => {
    expect(avecTableau('/a', null)).toBe('/a');
    expect(avecTableau('/a', 'devis kéla')).toBe('/a?board=devis%20k%C3%A9la');
    expect(avecTableau('/a?x=1', 'b')).toBe('/a?x=1&board=b');
    expect(cheminTableau(null, '', false)).toBe('/api/plugins/kanban/board');
    expect(cheminTableau('b', 'kela', true)).toBe('/api/plugins/kanban/board?tenant=kela&include_archived=true&board=b');
  });

  it('message d’erreur FastAPI', () => {
    expect(messageErreur('{"detail":"status transition to \'ready\' not valid"}')).toBe("status transition to 'ready' not valid");
    expect(messageErreur('{"detail":{"message":"m"}}')).toBe('m');
    expect(messageErreur('brut')).toBe('brut');
  });

  const reponse = (statut: number, corps: unknown) =>
    ({ ok: statut < 400, status: statut, json: async () => corps, text: async () => JSON.stringify(corps) }) as Response;

  it('charge le tableau', async () => {
    const appel = jest.fn(async () => reponse(200, BOARD));
    const t = await chargerTableau(appel, null, '', false);
    expect(t.colonnes).toHaveLength(4);
    expect(appel).toHaveBeenCalledWith('/api/plugins/kanban/board', { headers: { Accept: 'application/json' } });
  });

  it('crée, modifie, commente et sollicite avec les bons corps', async () => {
    const appels: [string, RequestInit | undefined][] = [];
    const appel = async (chemin: string, init?: RequestInit) => {
      appels.push([chemin, init]);
      return reponse(200, chemin.endsWith('/tasks?board=b') ? { task: { id: 't_10' }, warning: 'aucun répartiteur' } : { ok: true });
    };
    const cree = await creerTache(appel, 'b', { title: 'X', assignee: null, priority: 0, triage: false });
    expect(cree).toEqual({ id: 't_10', avertissement: 'aucun répartiteur' });
    await modifierTache(appel, 't 1', null, { status: 'ready' });
    await commenter(appel, 't_1', null, { body: 'Ok' });
    await solliciterRepartiteur(appel, null);
    expect(appels.map(([c, i]) => [c, i?.method, i?.body])).toEqual([
      ['/api/plugins/kanban/tasks?board=b', 'POST', '{"title":"X","assignee":null,"priority":0,"triage":false}'],
      ['/api/plugins/kanban/tasks/t%201', 'PATCH', '{"status":"ready"}'],
      ['/api/plugins/kanban/tasks/t_1/comments', 'POST', '{"body":"Ok"}'],
      ['/api/plugins/kanban/dispatch?max=8', 'POST', undefined],
    ]);
  });

  it('une erreur porte le détail du serveur', async () => {
    const appel = async () => reponse(409, { detail: 'Cannot move to ready' });
    await expect(modifierTache(appel, 't_1', null, { status: 'ready' })).rejects.toEqual(new ErreurKanban(409, 'Cannot move to ready'));
  });
});
