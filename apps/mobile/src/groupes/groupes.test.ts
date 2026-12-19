import {
  basculerChoix,
  basculerMention,
  chargerSalons,
  citationDe,
  citationReponse,
  corpsEnvoi,
  corpsTeleversement,
  creationValide,
  creerGroupe,
  debutMention,
  decouperMentions,
  discussionEnCours,
  echoLocal,
  filtrerSalons,
  fusionnerEvenements,
  ilYa,
  insererMention,
  lireEtat,
  lireJournal,
  lireSalons,
  membresCreation,
  messagesAffiches,
  natureGroupe,
  nomAgentGroupe,
  prefixerReponse,
  retirerReponse,
  suggestionsMention,
  telechargerJoint,
  televerserPiece,
  vusPar,
  type EvenementGroupe,
  type Membre,
  type Salon,
} from './groupes';

const agents = [
  { nom: 'kofi', nomAffiche: 'Kofi' },
  { nom: 'yao', nomAffiche: 'Yao' },
];

const membres: Membre[] = [
  { member_id: 'kofi', profile: 'kofi', handle: 'kofi' },
  { member_id: 'yao', profile: 'yao', handle: 'yao', display_name: 'Yao Commercial' },
  { member_id: 'default', profile: 'default', handle: 'default' },
];

const salon: Salon = { room_id: 'r1', name: 'Équipe Devis', members: membres, updated_at: 0 };

function ev(seq: number, partiel: Partial<EvenementGroupe> = {}): EvenementGroupe {
  return { seq, event_id: `ev${seq}`, kind: 'message.member', actor: { kind: 'member', id: 'kofi', profile: 'kofi' }, payload: {}, created_at: 0, ...partiel };
}

/** Faux canal : rejoue des réponses par méthode et garde les appels. */
function fauxCanal(reponses: Record<string, unknown[] | ((p: Record<string, unknown>) => unknown)>) {
  const appels: { methode: string; params: Record<string, unknown> }[] = [];
  const requete = async (methode: string, params: Record<string, unknown>) => {
    appels.push({ methode, params });
    const r = reponses[methode];
    if (typeof r === 'function') return r(params);
    return r ? r.shift() : {};
  };
  return { appels, requete };
}

describe('mentions « @ »', () => {
  it('détecte un « @… » en fin de saisie, en début ou après un espace seulement', () => {
    expect(debutMention('@')).toBe('');
    expect(debutMention('Vérifie la TVA, @k')).toBe('k');
    expect(debutMention('bonjour @yao.c')).toBe('yao.c');
    expect(debutMention('mail@kofi')).toBeNull();
    expect(debutMention('@kofi fini')).toBeNull();
    expect(debutMention('rien')).toBeNull();
  });

  it('propose les membres qui correspondent (poignée, nom affiché ou nom de l’agent, sans casse)', () => {
    expect(suggestionsMention('@K', membres, agents).map((m) => m.member_id)).toEqual(['kofi']);
    expect(suggestionsMention('@commer', membres, agents).map((m) => m.member_id)).toEqual(['yao']);
    expect(suggestionsMention('@principal', membres, agents).map((m) => m.member_id)).toEqual(['default']);
    expect(suggestionsMention('@', membres, agents)).toHaveLength(3);
    expect(suggestionsMention('@zzz', membres, agents)).toEqual([]);
    expect(suggestionsMention('sans mention', membres, agents)).toEqual([]);
  });

  it('remplace le « @… » en cours par la poignée du membre choisi, suivie d’un espace', () => {
    expect(insererMention('Vérifie la TVA, @k', membres[0])).toBe('Vérifie la TVA, @kofi ');
    expect(insererMention('@', { member_id: 'm9' })).toBe('@m9 ');
  });

  it('le bouton « @ » ouvre une mention, ou retire celle qui est ouverte', () => {
    expect(basculerMention('')).toBe('@');
    expect(basculerMention('Bonjour')).toBe('Bonjour @');
    expect(basculerMention('Bonjour ')).toBe('Bonjour @');
    expect(basculerMention('Bonjour @ko')).toBe('Bonjour');
  });

  it('découpe le texte pour faire ressortir les mentions', () => {
    expect(decouperMentions("@yao prépare l'offre et @kofi vérifie, mail@x.fr")).toEqual([
      { mention: true, texte: '@yao' },
      { mention: false, texte: " prépare l'offre et " },
      { mention: true, texte: '@kofi' },
      { mention: false, texte: ' vérifie, mail@x.fr' },
    ]);
  });
});

describe('réponse à un agent', () => {
  it('met le « @nom » en tête une seule fois, et le retire à l’annulation', () => {
    expect(prefixerReponse('  merci', membres[0])).toBe('@kofi merci');
    expect(prefixerReponse('@kofi déjà', membres[0])).toBe('@kofi déjà');
    expect(retirerReponse('@kofi merci', membres[0])).toBe('merci');
    expect(retirerReponse('merci', membres[0])).toBe('merci');
  });

  it('cite le dernier message de l’agent visé dans le même fil', () => {
    const evenements = [
      ev(1, { payload: { text: '**Offre** prête\nsuite', thread_id: 'f1' } }),
      ev(2, { payload: { text: 'Autre fil', thread_id: 'f2' } }),
      ev(3, { kind: 'message.user', actor: { kind: 'user', id: 'moi' }, payload: { text: '@kofi merci', thread_id: 'f1' } }),
    ];
    expect(citationReponse(evenements[2], evenements, salon, agents)).toEqual({ nom: 'Kofi', citation: 'Offre prête' });
    const sansMention = ev(4, { kind: 'message.user', actor: { kind: 'user', id: 'moi' }, payload: { text: 'merci', thread_id: 'f1' } });
    expect(citationReponse(sansMention, evenements, salon, agents)).toBeNull();
  });

  it('raccourcit la citation à 140 caractères', () => {
    expect(citationDe('a'.repeat(200))).toBe(`${'a'.repeat(140)}…`);
  });
});

describe('noms', () => {
  it("nomme l'agent principal, l'agent connu, sinon son profil", () => {
    expect(nomAgentGroupe('default', agents)).toBe('Agent principal');
    expect(nomAgentGroupe('kofi', agents)).toBe('Kofi');
    expect(nomAgentGroupe('inconnu', agents)).toBe('inconnu');
    expect(nomAgentGroupe(null, agents)).toBe('Agent');
  });
});

describe('lecture des réponses de la cellule', () => {
  it('lit la liste des salons et ignore les entrées sans identifiant', () => {
    const liste = lireSalons({ rooms: [{ room_id: 'r1', name: 'A', members: [{ member_id: 'kofi', profile: 'kofi', handle: 'kofi' }], updated_at: 5 }, { name: 'sans id' }] });
    expect(liste).toEqual([
      { room_id: 'r1', name: 'A', members: [{ member_id: 'kofi', profile: 'kofi', handle: 'kofi', display_name: null }], updated_at: 5, archived_at: null },
    ]);
    expect(lireSalons(null)).toEqual([]);
  });

  it('lit le sujet et l’activité du salon', () => {
    expect(
      lireEtat({ context: { purpose: 'Devis' }, driver_status: { member_activity: [{ member_id: 'kofi', status: 'running', thread_id: 'f1' }] } }),
    ).toEqual({ sujet: 'Devis', activite: [{ member_id: 'kofi', status: 'running', thread_id: 'f1' }] });
    expect(lireEtat({ context: null })).toEqual({ sujet: '', activite: [] });
  });

  it('filtre la liste sans tenir compte des accents ni de la casse, noms des membres compris', () => {
    const autres: Salon = { room_id: 'r2', name: 'Veille', members: [], updated_at: 0 };
    expect(filtrerSalons([salon, autres], 'equipe', agents).map((s) => s.room_id)).toEqual(['r1']);
    expect(filtrerSalons([salon, autres], 'commercial', agents).map((s) => s.room_id)).toEqual(['r1']);
    expect(filtrerSalons([salon, autres], '', agents)).toHaveLength(2);
  });
});

describe('fil du salon', () => {
  it("un événement du journal remplace l'écho local du même message, sans doublon", () => {
    const echo = echoLocal('id1', 'Bonjour', 'id1', [], 1000);
    const deja = ev(1, { payload: { text: 'avant' } });
    const recu = ev(2, { kind: 'message.user', actor: { kind: 'user', id: 'desktop' }, payload: { text: 'Bonjour', thread_id: 'id1' } });
    expect(fusionnerEvenements([deja, echo], [deja, recu])).toEqual([deja, recu]);
    // Un autre texte ne remplace pas l'écho.
    const autre = ev(3, { kind: 'message.user', actor: { kind: 'user', id: 'desktop' }, payload: { text: 'Salut' } });
    expect(fusionnerEvenements([echo], [autre])).toEqual([echo, autre]);
  });

  it('lit le journal lot après lot depuis le dernier numéro vu', async () => {
    const { appels, requete } = fauxCanal({
      'groups.log': [
        { events: [ev(4), ev(5)], has_more: true },
        { events: [ev(6)], has_more: false },
      ],
    });
    const r = await lireJournal(requete, 'r1', 3);
    expect(r.curseur).toBe(6);
    expect(r.evenements.map((e) => e.seq)).toEqual([4, 5, 6]);
    expect(appels.map((a) => a.params)).toEqual([
      { room_id: 'r1', since_seq: 3, limit: 100 },
      { room_id: 'r1', since_seq: 5, limit: 100 },
    ]);
  });

  it('dit qui a vu un message (événements rattachés et activité sur son fil)', () => {
    const message = ev(1, { kind: 'message.user', actor: { kind: 'user', id: 'moi' }, payload: { text: 'Go', thread_id: 'f1' } });
    const evenements = [message, ev(2, { payload: { discussion_event_id: 'ev1', member_id: 'kofi' } })];
    expect(vusPar(message, evenements, [{ member_id: 'yao', status: 'running', thread_id: 'f1' }, { member_id: 'x', status: 'running', thread_id: 'f9' }])).toEqual([
      'kofi',
      'yao',
    ]);
  });

  it('la discussion est en cours jusqu’à son règlement ou un arrêt demandé après le message', () => {
    const message = ev(1, { kind: 'message.user', actor: { kind: 'user', id: 'moi' } });
    expect(discussionEnCours([])).toBe(false);
    expect(discussionEnCours([message])).toBe(true);
    expect(discussionEnCours([message, ev(2, { kind: 'room.activity', payload: { discussion_event_id: 'ev1' } })])).toBe(false);
    expect(discussionEnCours([message, ev(2, { kind: 'room.stop_requested' })])).toBe(false);
    expect(discussionEnCours([echoLocal('x', 'a', 'x', [], 5)])).toBe(true);
  });

  it('n’affiche que les événements qui ont un texte ou des fichiers', () => {
    const fichier = ev(2, { payload: { attachments: [{ attachment_id: 'att', kind: 'pdf', name: 'a.pdf', mime: 'application/pdf', size: 1 }] } });
    expect(messagesAffiches([ev(1, { payload: { text: '  ' } }), fichier, ev(3, { payload: { content: 'ok' } })]).map((e) => e.seq)).toEqual([2, 3]);
  });
});

describe('création', () => {
  it('exige un nom et au moins deux agents', () => {
    expect(creationValide('  ', ['a', 'b'])).toBe(false);
    expect(creationValide('Équipe', ['a'])).toBe(false);
    expect(creationValide('Équipe', ['a', 'b'])).toBe(true);
    expect(basculerChoix(basculerChoix([], 'a'), 'b')).toEqual(['a', 'b']);
    expect(basculerChoix(['a', 'b'], 'a')).toEqual(['b']);
  });

  it('crée le salon avec un agent local par profil, puis lui donne son sujet', async () => {
    const { appels, requete } = fauxCanal({ 'groups.create': [{ room: { room_id: 'salon-1' } }] });
    let n = 0;
    const id = await creerGroupe(requete, () => `u${++n}`, ' Équipe ', ' Le devis ', ['kofi', 'yao']);
    expect(id).toBe('salon-1');
    expect(appels).toEqual([
      { methode: 'groups.create', params: { room_id: 'u1', name: 'Équipe', members: membresCreation(['kofi', 'yao']) } },
      { methode: 'groups.context', params: { room_id: 'salon-1', event_id: 'u2', purpose: 'Le devis', notes: '', routing: 'everyone' } },
    ]);
    expect(membresCreation(['kofi'])).toEqual([{ member_id: 'kofi', profile: 'kofi', handle: 'kofi', target: { kind: 'local', profile: 'kofi' } }]);
  });

  it('sans sujet, pas de groups.context', async () => {
    const { appels, requete } = fauxCanal({ 'groups.create': [{ room: { room_id: 's' } }] });
    await creerGroupe(requete, () => 'u', 'Équipe', '', ['a', 'b']);
    expect(appels.map((a) => a.methode)).toEqual(['groups.create']);
  });

  it('charge les groupes courants ou archivés', async () => {
    const { appels, requete } = fauxCanal({ 'groups.list': [{ rooms: [] }, { rooms: [] }] });
    await chargerSalons(requete, false);
    await chargerSalons(requete, true);
    expect(appels.map((a) => a.params)).toEqual([
      { limit: 100, archived: 'exclude' },
      { limit: 100, archived: 'only' },
    ]);
  });
});

describe('envoi et fichiers', () => {
  const joint = { attachment_id: 'att_1', kind: 'pdf' as const, name: 'devis.pdf', mime: 'application/pdf', size: 4 };

  it('envoie le texte avec son fil, et les fichiers seulement s’il y en a', () => {
    expect(corpsEnvoi('r1', 'id1', 'Bonjour', 'id1', [])).toEqual({ room_id: 'r1', event_id: 'id1', payload: { text: 'Bonjour', thread_id: 'id1' } });
    expect(corpsEnvoi('r1', 'id2', '', 'f1', [joint])).toEqual({ room_id: 'r1', event_id: 'id2', payload: { text: '', thread_id: 'f1', attachments: [joint] } });
  });

  it("l'écho local a un numéro négatif et la même forme qu'un message de l'utilisateur", () => {
    expect(echoLocal('id1', 'Bonjour', 'id1', [], 2000)).toEqual({
      seq: -2000,
      event_id: 'local:id1',
      kind: 'message.user',
      actor: { kind: 'user', id: 'local' },
      payload: { text: 'Bonjour', thread_id: 'id1' },
      created_at: 2,
    });
  });

  it('classe les fichiers comme le salon : image vue, PDF, autre fichier', () => {
    expect(natureGroupe('image/png', 'a.png')).toBe('image');
    expect(natureGroupe('image/heic', 'a.heic')).toBe('file');
    expect(natureGroupe('', 'Devis.PDF')).toBe('pdf');
    expect(natureGroupe('application/vnd.ms-excel', 'ventes.xls')).toBe('file');
  });

  it('téléverse le fichier au salon et ne garde que sa fiche (pas les détails de stockage)', async () => {
    const { appels, requete } = fauxCanal({
      'groups.attachment.upload': (p) => ({ attachment_id: 'att_1', kind: p.kind, name: p.name, mime: p.mime, size: 4, blob_id: 'stockage' }),
    });
    const r = await televerserPiece(requete, 'r1', 'up1', { nom: 'devis.pdf', mime: 'application/pdf', base64: 'cGRm' });
    expect(r).toEqual(joint);
    expect(appels[0].params).toEqual(corpsTeleversement('r1', 'up1', { nom: 'devis.pdf', mime: 'application/pdf', base64: 'cGRm' }));
    expect(appels[0].params).toEqual({ room_id: 'r1', upload_id: 'up1', kind: 'pdf', name: 'devis.pdf', mime: 'application/pdf', data_base64: 'cGRm' });
  });

  it("relit un fichier d'un message du salon", async () => {
    const { appels, requete } = fauxCanal({ 'groups.attachment.download': [{ data_base64: 'eGxzeA==' }] });
    expect(await telechargerJoint(requete, 'r1', 'ev1', joint)).toEqual({ base64: 'eGxzeA==', nom: 'devis.pdf', mime: 'application/pdf' });
    expect(appels[0].params).toEqual({ room_id: 'r1', event_id: 'ev1', attachment_id: 'att_1' });
  });
});

describe('dates', () => {
  it('dit « il y a … » en secondes comme en millisecondes', () => {
    const maintenant = 1_800_000_000_000;
    expect(ilYa(maintenant / 1000 - 10, maintenant)).toBe('il y a quelques secondes');
    expect(ilYa(maintenant - 5 * 60_000, maintenant)).toBe('il y a 5 min');
    expect(ilYa(maintenant / 1000 - 3 * 3600, maintenant)).toBe('il y a 3 h');
    expect(ilYa(maintenant / 1000 + 2 * 86400, maintenant)).toBe('dans 2 j');
    expect(ilYa(null, maintenant)).toBe('');
  });
});
