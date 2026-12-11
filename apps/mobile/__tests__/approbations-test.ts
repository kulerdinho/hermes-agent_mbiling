import { ErreurRpc, type EtatCanal, type Evenement, type Pret } from '@/cloud/canal';
import { decisionGeste } from '@/approbations/geste';
import { choixApprobation, empreintePourChoix, lireEnAttente, lireInstantane, reponseRetenue } from '@/approbations/lecture';
import { RegistreApprobations, type CanalRegistre } from '@/approbations/registre';

describe('geste sur une carte', () => {
  it('décide au-delà d’un tiers de la largeur, ou sur un lancer franc', () => {
    expect(decisionGeste(150, 0, 390)).toBe('approuver');
    expect(decisionGeste(-140, 0, 390)).toBe('refuser');
    expect(decisionGeste(60, 0.2, 390)).toBeNull();
    expect(decisionGeste(60, 1.2, 390)).toBe('approuver');
    expect(decisionGeste(60, -1.2, 390)).toBeNull();
    expect(decisionGeste(10, 3, 390)).toBeNull();
  });
});

describe('lecture des approbations', () => {
  it('ne garde que les conversations qui attendent l’utilisateur', () => {
    expect(
      lireEnAttente({ sessions: [{ id: 'a', status: 'waiting', title: 'Rapport' }, { id: 'b', status: 'working' }, { status: 'waiting' }] }),
    ).toEqual([{ id: 'a', titre: 'Rapport' }]);
  });

  it('reconstitue les choix du dialecte ancien, sans accord durable si l’IA de contrôle a dit non', () => {
    expect(choixApprobation({ allow_session: true, allow_permanent: true })).toEqual(['once', 'session', 'always', 'deny']);
    expect(choixApprobation({ allow_session: false })).toEqual(['once', 'deny']);
    expect(choixApprobation({ allow_permanent: true, smart_denied: true })).toEqual(['once', 'deny']);
    expect(choixApprobation({ choices: ['once', 'deny'] })).toEqual(['once', 'deny']);
  });

  it('demande l’empreinte pour un accord durable ou une action critique, jamais pour refuser', () => {
    expect(empreintePourChoix({ critique: false }, 'once')).toBe(false);
    expect(empreintePourChoix({ critique: false }, 'session')).toBe(true);
    expect(empreintePourChoix({ critique: false }, 'always')).toBe(true);
    expect(empreintePourChoix({ critique: true }, 'once')).toBe(true);
    expect(empreintePourChoix({ critique: true }, 'deny')).toBe(false);
  });

  it('lit les questions d’un instantané canonique avec leur génération', () => {
    const i = lireInstantane(
      {
        session_id: 's1',
        execution_generation: 4,
        prompts: [
          { kind: 'clarify', prompt_id: 'c1' },
          { kind: 'approval', prompt_id: 'p1', execution_generation: 5, command: 'rm x', description: 'Supprimer', choices: ['once', 'deny'] },
          { kind: 'approval', command: 'sans identifiant' },
        ],
      },
      { profil: 'comptable', titre: 'Factures', recueA: 10 },
    );
    expect(i.generation).toBe(4);
    expect(i.cartes).toHaveLength(1);
    expect(i.cartes[0]).toMatchObject({ cle: 's1:p1', idQuestion: 'p1', generation: 5, profil: 'comptable', choix: ['once', 'deny'] });
  });

  it('sait si notre réponse l’a emporté', () => {
    expect(reponseRetenue({ resolved: 1 })).toBe(true);
    expect(reponseRetenue({ resolved: 0 })).toBe(false);
    expect(reponseRetenue({ status: 'resolved' })).toBe(true);
    expect(reponseRetenue({ status: 'already_resolved' })).toBe(false);
  });
});

/** Faux canal jouant une cellule avec des conversations en attente. */
class CelluleFausse implements CanalRegistre {
  etat: EtatCanal = 'ouvert';
  pret: Pret = { canonique: false, battement: true };
  requetes: { methode: string; params: Record<string, unknown> }[] = [];
  /** Dialecte ancien : session → demandes en attente. */
  attentes = new Map<string, Record<string, unknown>[]>();
  /** Réponses déjà données ailleurs. */
  dejaReglees = new Set<string>();
  panne = false;
  private ev = new Set<(e: Evenement) => void>();
  private ouv = new Set<(p: Pret) => void>();

  lireEtat = () => this.etat;
  lirePret = () => this.pret;
  surEvenement(r: (e: Evenement) => void) {
    this.ev.add(r);
    return () => this.ev.delete(r);
  }
  surOuverture(r: (p: Pret) => void) {
    this.ouv.add(r);
    return () => this.ouv.delete(r);
  }
  pousser(type: string, payload: Record<string, unknown>, sessionId = '') {
    for (const r of this.ev) r({ type, sessionId, payload });
  }

  async requete<T>(methode: string, params: Record<string, unknown>): Promise<T> {
    this.requetes.push({ methode, params });
    if (this.panne && methode === 'approval.respond') throw new Error('réseau');
    const sid = String(params.session_id ?? '');
    switch (methode) {
      case 'session.active_list':
        return { sessions: [...this.attentes.entries()].filter(([, a]) => a.length).map(([id]) => ({ id, status: 'waiting', title: `Conv ${id}` })) } as T;
      case 'approval.pending':
        return { approvals: this.attentes.get(sid) ?? [] } as T;
      case 'session.resume':
        return {
          session_id: sid,
          execution_generation: 2,
          prompts: (this.attentes.get(sid) ?? []).map((a) => ({ kind: 'approval', prompt_id: a.request_id, ...a })),
        } as T;
      case 'approval.respond': {
        const id = String(params.request_id ?? params.prompt_id);
        if (this.pret.canonique && params.execution_generation !== 2) throw new ErreurRpc('stale', 4001, 'stale_generation');
        const deja = this.dejaReglees.has(id);
        this.attentes.set(sid, (this.attentes.get(sid) ?? []).filter((a) => a.request_id !== id));
        if (this.pret.canonique) return { status: deja ? 'already_resolved' : 'resolved', prompt_id: id } as T;
        return { resolved: deja ? 0 : 1 } as T;
      }
      default:
        return {} as T;
    }
  }
}

function monter(cellule: CelluleFausse, profils = ['assistant', 'comptable']) {
  let t = 1000;
  const registre = new RegistreApprobations(cellule, async () => profils, () => (t += 1000));
  registre.demarrer();
  return registre;
}

const attendre = () => new Promise((r) => setTimeout(r, 0));

/** Attend la première vérification, lancée par `demarrer()`. */
async function premiereVerification(registre: RegistreApprobations) {
  for (let i = 0; i < 20 && !registre.lireEtat().charge; i++) await attendre();
}

describe('registre des approbations', () => {
  it('dialecte ancien : rassemble les demandes de toutes les conversations en attente', async () => {
    const cellule = new CelluleFausse();
    cellule.attentes.set('s1', [{ request_id: 'q1', command: 'rm -rf a-supprimer', description: 'Suppression', allow_session: true }]);
    cellule.attentes.set('s2', [{ request_id: 'q2', command: 'pip install openpyxl', smart_denied: true }]);
    const registre = monter(cellule);
    await registre.rafraichir();

    const { cartes, charge } = registre.lireEtat();
    expect(charge).toBe(true);
    expect(cartes.map((c) => [c.cle, c.titreConversation, c.critique, c.choix.join('|')])).toEqual([
      ['s1:q1', 'Conv s1', false, 'once|session|deny'],
      ['s2:q2', 'Conv s2', true, 'once|deny'],
    ]);
  });

  it('répondre retire la carte et envoie la bonne réponse', async () => {
    const cellule = new CelluleFausse();
    cellule.attentes.set('s1', [{ request_id: 'q1', command: 'rm x' }]);
    const registre = monter(cellule);
    await registre.rafraichir();

    const issue = await registre.repondre(registre.lireEtat().cartes[0], 'once');
    expect(issue).toBe('approuvee');
    expect(cellule.requetes.at(-1)).toEqual({ methode: 'approval.respond', params: { session_id: 's1', choice: 'once', request_id: 'q1' } });
    expect(registre.lireEtat().cartes).toEqual([]);
    expect(registre.lireEtat().derniere?.issue).toBe('approuvee');
  });

  it('la première réponse l’emporte : une demande réglée ailleurs disparaît', async () => {
    const cellule = new CelluleFausse();
    cellule.attentes.set('s1', [{ request_id: 'q1' }, { request_id: 'q2' }]);
    const registre = monter(cellule);
    await registre.rafraichir();

    // Le Desktop répond à q1 avant nous : la cellule ne la liste plus.
    cellule.attentes.set('s1', [{ request_id: 'q2' }]);
    cellule.pousser('sessions.changed', {});
    await attendre();
    await attendre();
    expect(registre.lireEtat().cartes.map((c) => c.idQuestion)).toEqual(['q2']);

    // Le Desktop répond aussi à q2, mais notre réponse part avant la mise à jour.
    cellule.dejaReglees.add('q2');
    expect(await registre.repondre(registre.lireEtat().cartes[0], 'deny')).toBe('reglee');
  });

  it('les approbations annulées (arrêt du tour) disparaissent', async () => {
    const cellule = new CelluleFausse();
    cellule.attentes.set('s1', [{ request_id: 'q1' }, { request_id: 'q2' }]);
    const registre = monter(cellule);
    await registre.rafraichir();
    cellule.pousser('approval.cancelled', { request_ids: ['q1'] });
    expect(registre.lireEtat().cartes.map((c) => c.idQuestion)).toEqual(['q2']);
  });

  it('si l’envoi échoue, la carte revient et l’échec est signalé', async () => {
    const cellule = new CelluleFausse();
    cellule.attentes.set('s1', [{ request_id: 'q1' }]);
    const registre = monter(cellule);
    await registre.rafraichir();
    cellule.panne = true;

    expect(await registre.repondre(registre.lireEtat().cartes[0], 'once')).toBe('echec');
    expect(registre.lireEtat().cartes.map((c) => c.idQuestion)).toEqual(['q1']);
  });

  it('dialecte canonique : s’abonne aux conversations en attente, puis répond avec la génération', async () => {
    const cellule = new CelluleFausse();
    cellule.pret = { canonique: true, battement: true };
    cellule.attentes.set('s1', [{ request_id: 'p1', command: 'rm x', choices: ['once', 'session', 'deny'] }]);
    const registre = monter(cellule, ['comptable']);
    await premiereVerification(registre);

    expect(cellule.requetes.map((r) => r.methode)).toEqual(['session.active_list', 'session.resume']);
    expect(cellule.requetes[0].params).toEqual({ profile: 'comptable' });
    const carte = registre.lireEtat().cartes[0];
    expect(carte).toMatchObject({ profil: 'comptable', generation: 2 });

    // Deuxième vérification : déjà abonné, on relit seulement les demandes.
    await registre.rafraichir();
    expect(cellule.requetes.at(-1)?.methode).toBe('approval.pending');

    expect(await registre.repondre(registre.lireEtat().cartes[0], 'once')).toBe('approuvee');
    expect(cellule.requetes.at(-1)?.params).toEqual({
      session_id: 's1',
      execution_generation: 2,
      prompt_id: 'p1',
      choice: 'once',
      profile: 'comptable',
    });
  });

  it('dialecte canonique : les événements des conversations suivies tiennent la pile à jour', async () => {
    const cellule = new CelluleFausse();
    cellule.pret = { canonique: true, battement: true };
    cellule.attentes.set('s1', [{ request_id: 'p1' }]);
    const registre = monter(cellule, ['comptable']);
    await registre.rafraichir();

    cellule.pousser('approval.request', { prompt_id: 'p2', command: 'curl x', choices: ['once', 'deny'], execution_generation: 3 }, 's1');
    cellule.pousser('approval.request', { prompt_id: 'p9' }, 'inconnue');
    expect(registre.lireEtat().cartes.map((c) => [c.idQuestion, c.generation])).toEqual([
      ['p1', 2],
      ['p2', 3],
    ]);

    cellule.pousser('approval.settled', { prompt_id: 'p1' }, 's1');
    expect(registre.lireEtat().cartes.map((c) => c.idQuestion)).toEqual(['p2']);
  });

  it('ne fait rien sans canal ouvert', async () => {
    const cellule = new CelluleFausse();
    cellule.etat = 'reconnexion';
    const registre = monter(cellule);
    await registre.rafraichir();
    expect(cellule.requetes).toEqual([]);
  });
});
