import { ErreurCanal, type DemandeServeur, type EtatCanal, type Evenement, type Pret } from '@/cloud/canal';
import { Discussion, type CanalDiscussion } from '@/discussion/discussion';
import type { PieceEnvoi } from '@/discussion/pieces';
import type { Bulle } from '@/discussion/transcription';

/**
 * Faux canal qui joue la cellule : il répond aux requêtes et laisse le test pousser des
 * événements, couper le réseau ou poser une question d'approbation.
 */
class FauxCanal implements CanalDiscussion {
  etat: EtatCanal = 'ouvert';
  pret: Pret | null = { canonique: false, battement: true };
  requetes: { methode: string; params: Record<string, unknown> }[] = [];
  historique: Record<string, unknown>[] = [];
  /** 'ok' | 'jamais-parti' | 'perdu' | 'refuse' pour le prochain prompt.submit */
  prochainEnvoi: 'ok' | 'jamais-parti' | 'perdu' | 'refuse' = 'ok';
  private ev = new Set<(e: Evenement) => void>();
  private ouv = new Set<(p: Pret) => void>();
  private et = new Set<(e: EtatCanal) => void>();
  demande: ((d: DemandeServeur) => Promise<unknown>) | null = null;
  agentLibre = false;

  lireEtat = () => this.etat;
  lirePret = () => this.pret;
  ouvrir = async () => this.pret!;
  surEvenement(r: (e: Evenement) => void) {
    this.ev.add(r);
    return () => this.ev.delete(r);
  }
  surOuverture(r: (p: Pret) => void) {
    this.ouv.add(r);
    return () => this.ouv.delete(r);
  }
  surEtat(r: (e: EtatCanal) => void) {
    this.et.add(r);
    return () => this.et.delete(r);
  }
  surDemande(g: ((d: DemandeServeur) => Promise<unknown>) | null) {
    this.demande = g;
  }

  async requete<T>(methode: string, params: Record<string, unknown>): Promise<T> {
    if (this.etat !== 'ouvert') throw new ErreurCanal('fermé', false);
    this.requetes.push({ methode, params });
    if (methode === 'session.create') return { session_id: 'run-1', stored_session_id: 'st-1', messages: [] } as T;
    if (methode === 'file.attach')
      return { attached: true, path: `/opt/data/uploads/${String(params.name)}`, ref_text: `@file:uploads/${String(params.name)}` } as T;
    if (methode === 'image.attach_bytes') return { attached: true } as T;
    if (methode === 'session.steer') return { status: this.agentLibre ? 'rejected' : 'queued' } as T;
    if (methode === 'slash.exec') {
      if (params.command === 'help') return { output: 'Commandes : /help, /model' } as T;
      throw new Error('skill command: use command.dispatch');
    }
    if (methode === 'command.dispatch') {
      if (params.name === 'resume-ventes') return { type: 'skill', name: 'resume-ventes', message: 'Charge la compétence et résume les ventes' } as T;
      if (params.name === 'prompt') return { type: 'prefill', message: 'Rédige un courrier pour ' } as T;
      throw new Error('not a quick/plugin/skill command');
    }
    if (methode === 'complete.slash') return { items: [{ text: '/help', display: '/help', meta: 'Aide', kind: 'command' }] } as T;
    if (methode === 'session.resume') return { session_id: 'run-1', stored_session_id: 'st-1', messages: this.historique } as T;
    if (methode === 'prompt.submit') {
      const issue = this.prochainEnvoi;
      this.prochainEnvoi = 'ok';
      if (issue === 'jamais-parti') {
        this.requetes.pop();
        throw new ErreurCanal('fermé', false);
      }
      if (issue === 'perdu') throw new ErreurCanal('coupé en route', true);
      if (issue === 'refuse') throw new Error('refusé');
      return { status: 'streaming' } as T;
    }
    return {} as T;
  }

  pousser(type: string, payload: Record<string, unknown>, sessionId = 'run-1') {
    for (const r of this.ev) r({ type, sessionId, payload });
  }
  couper() {
    this.etat = 'reconnexion';
    for (const r of this.et) r('reconnexion');
  }
  rouvrir() {
    this.etat = 'ouvert';
    for (const r of this.et) r('ouvert');
    for (const r of this.ouv) r(this.pret!);
  }
  envois() {
    return this.requetes.filter((r) => r.methode === 'prompt.submit').map((r) => r.params.text);
  }
}

const attendre = () => new Promise((r) => setTimeout(r, 0));
let n = 0;
const id = () => `id-${++n}`;

function resume(bulles: Bulle[]) {
  return bulles.map((b) => {
    switch (b.type) {
      case 'utilisateur':
        return `moi:${b.texte}:${b.etat}${b.mode ? `:${b.mode}` : ''}`;
      case 'agent':
        return `agent:${b.texte}${b.enCours ? '…' : ''}`;
      case 'outil':
        return `outil:${b.nom}:${b.resume}${b.enCours ? '…' : ''}`;
      case 'erreur':
        return `erreur:${b.texte}`;
      case 'info':
        return `info:${b.code}`;
      case 'approbation':
        return `approbation:${b.commande}:${b.reponse ?? '?'}`;
      case 'question':
        return `question:${b.question}:${b.reponse ?? '?'}`;
      case 'sortie':
        return `sortie:${b.texte}`;
    }
  });
}

describe('discussion avec un agent', () => {
  it('crée la conversation au premier message, puis affiche la réponse en direct', async () => {
    const canal = new FauxCanal();
    const d = new Discussion(canal, 'assistant', null, id);
    d.demarrer();
    await attendre();

    d.envoyer('  Crée rapport.txt  ');
    await attendre();
    expect(canal.requetes.map((r) => r.methode)).toEqual(['session.create', 'prompt.submit']);
    expect(canal.requetes[1].params).toEqual({ session_id: 'run-1', text: 'Crée rapport.txt', profile: 'assistant' });
    expect(d.lireEtat().idStocke).toBe('st-1');

    canal.pousser('message.start', {});
    canal.pousser('message.delta', { text: 'Je ' });
    canal.pousser('message.delta', { text: 'regarde.' });
    canal.pousser('tool.start', { tool_id: 't1', name: 'write_file', context: 'Mbiling-Test/rapport.txt' });
    expect(resume(d.lireEtat().transcription.bulles)).toEqual([
      'moi:Crée rapport.txt:envoye',
      'agent:Je regarde.',
      'outil:write_file:…',
    ]);
    expect(d.lireEtat().transcription.enCours).toBe(true);

    canal.pousser('tool.complete', { tool_id: 't1', name: 'write_file', summary: '1 fichier écrit' });
    canal.pousser('message.delta', { text: 'C’est fait.' });
    canal.pousser('message.complete', { text: 'C’est fait.', status: 'complete' });
    canal.pousser('message.delta', { text: 'autre conversation' }, 'run-9');

    expect(resume(d.lireEtat().transcription.bulles)).toEqual([
      'moi:Crée rapport.txt:envoye',
      'agent:Je regarde.',
      'outil:write_file:1 fichier écrit',
      'agent:C’est fait.',
    ]);
    expect(d.lireEtat().transcription.enCours).toBe(false);
    d.arreterEcoute();
  });

  it("reprend l'historique d'une conversation commencée ailleurs", async () => {
    const canal = new FauxCanal();
    canal.historique = [
      { role: 'user', text: 'Bonjour' },
      { role: 'assistant', content: [{ type: 'text', text: 'Bonjour Josué' }] },
      { role: 'tool', name: 'terminal', context: 'ls' },
      { role: 'system', text: 'caché' },
      { role: 'user', text: 'secret', display_kind: 'hidden' },
    ];
    const d = new Discussion(canal, 'assistant', 'st-1', id);
    expect(d.lireEtat().chargement).toBe(true);
    d.demarrer();
    await attendre();

    expect(canal.requetes[0]).toEqual({ methode: 'session.resume', params: { session_id: 'st-1', profile: 'assistant' } });
    expect(resume(d.lireEtat().transcription.bulles)).toEqual([
      'moi:Bonjour:envoye',
      'agent:Bonjour Josué',
      'outil:terminal:',
    ]);
    expect(d.lireEtat().chargement).toBe(false);
  });

  it('sans réseau, le message attend puis part une seule fois au retour', async () => {
    const canal = new FauxCanal();
    const d = new Discussion(canal, 'assistant', null, id);
    d.demarrer();
    await attendre();

    canal.couper();
    d.envoyer('Hors ligne');
    await attendre();
    expect(resume(d.lireEtat().transcription.bulles)).toEqual(['moi:Hors ligne:envoi']);
    expect(canal.envois()).toEqual([]);

    canal.rouvrir();
    await attendre();
    await attendre();
    expect(canal.envois()).toEqual(['Hors ligne']);
    expect(resume(d.lireEtat().transcription.bulles)).toEqual(['moi:Hors ligne:envoye']);

    canal.rouvrir();
    await attendre();
    expect(canal.envois()).toEqual(['Hors ligne']);
  });

  it("un message perdu en route n'est pas renvoyé d'office ; « Renvoyer » le renvoie", async () => {
    const canal = new FauxCanal();
    const d = new Discussion(canal, 'assistant', null, id);
    d.demarrer();
    await attendre();

    canal.prochainEnvoi = 'perdu';
    d.envoyer('Peut-être reçu');
    await attendre();
    await attendre();
    expect(resume(d.lireEtat().transcription.bulles)).toEqual(['moi:Peut-être reçu:incertain']);
    expect(canal.envois()).toEqual(['Peut-être reçu']);

    // Au retour du réseau, l'historique ne le contient pas : il n'est pas arrivé, il reste à renvoyer.
    canal.rouvrir();
    await attendre();
    expect(canal.envois()).toEqual(['Peut-être reçu']);
    expect(resume(d.lireEtat().transcription.bulles)).toEqual(['moi:Peut-être reçu:echec']);

    const cle = d.lireEtat().transcription.bulles[0].cle;
    d.renvoyer(cle);
    await attendre();
    expect(canal.envois()).toEqual(['Peut-être reçu', 'Peut-être reçu']);
  });

  it("un message perdu en route mais reçu par la cellule n'apparaît qu'une fois", async () => {
    const canal = new FauxCanal();
    const d = new Discussion(canal, 'assistant', null, id);
    d.demarrer();
    await attendre();

    canal.prochainEnvoi = 'perdu';
    d.envoyer('Bien reçu');
    await attendre();
    await attendre();

    canal.historique = [{ role: 'user', text: 'Bien reçu' }];
    canal.rouvrir();
    await attendre();
    expect(resume(d.lireEtat().transcription.bulles)).toEqual(['moi:Bien reçu:envoye']);
    expect(canal.envois()).toEqual(['Bien reçu']);
  });

  it("Stop interrompt le tour, et la fin du tour l'indique", async () => {
    const canal = new FauxCanal();
    const d = new Discussion(canal, 'assistant', null, id);
    d.demarrer();
    await attendre();
    d.envoyer('Longue tâche');
    await attendre();

    await d.arreter();
    expect(canal.requetes.at(-1)).toEqual({ methode: 'session.interrupt', params: { session_id: 'run-1', profile: 'assistant' } });
    canal.pousser('message.complete', { status: 'interrupted' });
    expect(resume(d.lireEtat().transcription.bulles).at(-1)).toBe('info:arrete');
  });

  it("répond à une demande d'approbation du dialecte ancien", async () => {
    const canal = new FauxCanal();
    const d = new Discussion(canal, 'assistant', null, id);
    d.demarrer();
    await attendre();
    d.envoyer('Supprime le dossier');
    await attendre();

    const reponse = canal.demande!({
      id: 'srq-1',
      methode: 'approval',
      params: { session_id: 'run-1', request_id: 'q1', command: 'rm -rf a-supprimer', choices: ['once', 'session', 'always', 'deny'] },
    });
    expect(resume(d.lireEtat().transcription.bulles).at(-1)).toBe('approbation:rm -rf a-supprimer:?');

    await d.repondre('q1', 'once');
    await expect(reponse).resolves.toEqual({ choice: 'once' });
    expect(resume(d.lireEtat().transcription.bulles).at(-1)).toBe('approbation:rm -rf a-supprimer:once');
  });

  it('une approbation réglée ailleurs (request.cancel) est marquée « réglée » dans la discussion', async () => {
    const canal = new FauxCanal();
    const d = new Discussion(canal, 'assistant', null, id);
    d.demarrer();
    await attendre();
    d.envoyer('Supprime le dossier');
    await attendre();

    void canal.demande!({ id: 'srq-7', methode: 'approval', params: { session_id: 'run-1', request_id: 'q7', command: 'rm -rf x' } });
    canal.pousser('request.cancel', { id: 'srq-7', method: 'approval', reason: 'resolved' });
    expect(resume(d.lireEtat().transcription.bulles).at(-1)).toBe('approbation:rm -rf x:reglee');
  });

  it('dialecte canonique : identifiants d’envoi, génération et approbation par appel', async () => {
    const canal = new FauxCanal();
    canal.pret = { canonique: true, battement: true };
    const d = new Discussion(canal, 'comptable', null, id);
    d.demarrer();
    await attendre();
    d.envoyer('Bonjour');
    await attendre();

    const [creation, envoi] = canal.requetes;
    expect(creation.params).toMatchObject({ source: 'gui', profile: 'comptable' });
    expect(creation.params.request_id).toEqual(expect.any(String));
    expect(envoi.params.submission_id).toEqual(expect.any(String));

    canal.pousser('session.info', { running: true, execution_generation: 7 });
    canal.pousser('approval.request', { prompt_id: 'p1', command: 'pip install openpyxl', choices: ['once', 'deny'] });
    await d.repondre('p1', 'deny');
    expect(canal.requetes.at(-1)).toEqual({
      methode: 'approval.respond',
      params: { session_id: 'run-1', execution_generation: 7, prompt_id: 'p1', choice: 'deny', profile: 'comptable' },
    });
    await d.arreter();
    expect(canal.requetes.at(-1)?.params).toMatchObject({ execution_generation: 7 });
  });

  it('une erreur de l’agent apparaît dans la conversation', async () => {
    const canal = new FauxCanal();
    const d = new Discussion(canal, 'assistant', null, id);
    d.demarrer();
    await attendre();
    d.envoyer('Test');
    await attendre();
    canal.pousser('message.complete', { status: 'error', error: 'Le modèle ne répond pas.' });
    expect(resume(d.lireEtat().transcription.bulles).at(-1)).toBe('erreur:Le modèle ne répond pas.');
    expect(d.lireEtat().transcription.enCours).toBe(false);
  });
});

describe('questions de l’agent', () => {
  async function ouvrir(canonique: boolean) {
    const canal = new FauxCanal();
    if (canonique) canal.pret = { canonique: true, battement: true };
    const d = new Discussion(canal, 'assistant', null, id);
    d.demarrer();
    await attendre();
    d.envoyer('Prépare le devis');
    await attendre();
    return { canal, d };
  }

  it('dialecte ancien : le lot de questions est répondu quand toutes sont réglées', async () => {
    const { canal, d } = await ouvrir(false);
    const reponse = canal.demande!({
      id: 'srq-3',
      methode: 'clarify',
      params: {
        session_id: 'run-1',
        questions: [
          { qid: 'a', question: 'Quelle devise ?', choices: ['EUR', 'XAF'], multi_select: false },
          { qid: 'b', question: 'Quelles options ?', choices: ['TVA', 'Remise'], multi_select: true },
        ],
      },
    });
    expect(resume(d.lireEtat().transcription.bulles).slice(-2)).toEqual(['question:Quelle devise ?:?', 'question:Quelles options ?:?']);

    await d.repondreQuestion('srq-3:a', 'XAF');
    let fini = false;
    void reponse.then(() => (fini = true));
    await attendre();
    expect(fini).toBe(false);

    await d.repondreQuestion('srq-3:b', ['TVA', 'Remise']);
    await expect(reponse).resolves.toEqual({ answers: { a: 'XAF', b: ['TVA', 'Remise'] }, outcome: 'submitted' });
    expect(resume(d.lireEtat().transcription.bulles).slice(-2)).toEqual(['question:Quelle devise ?:XAF', 'question:Quelles options ?:TVA, Remise']);
  });

  it('dialecte ancien : une question passée part vide, une question réglée ailleurs est marquée', async () => {
    const { canal, d } = await ouvrir(false);
    const reponse = canal.demande!({ id: 'srq-4', methode: 'clarify', params: { session_id: 'run-1', questions: [{ qid: 'a', question: 'Nom ?', choices: [] }] } });
    await d.repondreQuestion('srq-4:a', null);
    await expect(reponse).resolves.toEqual({ answers: { a: null }, outcome: 'submitted' });
    expect(resume(d.lireEtat().transcription.bulles).at(-1)).toBe('question:Nom ?:');

    void canal.demande!({ id: 'srq-5', methode: 'clarify', params: { session_id: 'run-1', questions: [{ qid: 'z', question: 'Date ?' }] } });
    canal.pousser('request.cancel', { id: 'srq-5', method: 'clarify', reason: 'resolved' });
    expect(resume(d.lireEtat().transcription.bulles).at(-1)).toBe('question:Date ?:reglee');
  });

  it('dialecte canonique : la question arrive par événement et la réponse part par clarify.respond', async () => {
    const { canal, d } = await ouvrir(true);
    canal.pousser('session.info', { running: true, execution_generation: 4 });
    canal.pousser('clarify.request', { prompt_id: 'c1', question: 'Quel client ?', choices: ['Afrinum', 'Autre'], multi_select: false });
    expect(resume(d.lireEtat().transcription.bulles).at(-1)).toBe('question:Quel client ?:?');

    await d.repondreQuestion('c1', 'Afrinum');
    expect(canal.requetes.at(-1)).toEqual({
      methode: 'clarify.respond',
      params: { session_id: 'run-1', execution_generation: 4, prompt_id: 'c1', answer: 'Afrinum', profile: 'assistant' },
    });
    canal.pousser('clarify.settled', { prompt_id: 'c1' });
    expect(resume(d.lireEtat().transcription.bulles).at(-1)).toBe('question:Quel client ?:Afrinum');
  });
});

describe('pièces jointes', () => {
  const photo: PieceEnvoi = { cle: 'p1', nom: 'facture.jpg', nature: 'image', mime: 'image/jpeg', uri: 'file:///f.jpg', taille: 3, base64: 'QUJD' };
  const pdf: PieceEnvoi = { cle: 'p2', nom: 'devis.pdf', nature: 'fichier', mime: 'application/pdf', uri: 'file:///d.pdf', taille: 3, base64: 'JVBE' };

  it('joint les pièces à la conversation, puis envoie le message avec les références', async () => {
    const canal = new FauxCanal();
    const d = new Discussion(canal, 'comptable', null, id);
    d.demarrer();
    await attendre();
    d.envoyer('Range ces pièces', [photo, pdf]);
    await attendre();

    expect(canal.requetes.map((r) => r.methode)).toEqual(['session.create', 'image.attach_bytes', 'file.attach', 'prompt.submit']);
    expect(canal.requetes[1].params).toEqual({ session_id: 'run-1', profile: 'comptable', content_base64: 'QUJD', filename: 'facture.jpg' });
    expect(canal.requetes[2].params).toMatchObject({ name: 'devis.pdf', data_url: 'data:application/pdf;base64,JVBE' });
    expect(canal.envois()).toEqual(['Range ces pièces\n@file:uploads/devis.pdf']);
    const bulle = d.lireEtat().transcription.bulles[0];
    expect(bulle).toMatchObject({ type: 'utilisateur', etat: 'envoye', pieces: [{ nom: 'facture.jpg' }, { nom: 'devis.pdf' }] });
    expect(JSON.stringify(bulle)).not.toContain('QUJD');
  });

  it('des pièces sans texte partent avec une ligne qui les nomme', async () => {
    const canal = new FauxCanal();
    const d = new Discussion(canal, 'comptable', null, id);
    d.demarrer();
    await attendre();
    d.envoyer('   ', [photo]);
    await attendre();
    expect(canal.envois()).toEqual(['Fichiers joints : facture.jpg']);
  });

  it('une pièce refusée met le message en échec, et « Renvoyer » renvoie aussi les pièces', async () => {
    const canal = new FauxCanal();
    const requete = canal.requete.bind(canal);
    let refus = true;
    canal.requete = async <T,>(m: string, p: Record<string, unknown>) =>
      (m === 'image.attach_bytes' && refus ? ({ attached: false, message: 'trop grand' } as T) : requete<T>(m, p));
    const d = new Discussion(canal, 'comptable', null, id);
    d.demarrer();
    await attendre();
    d.envoyer('Voici', [photo]);
    await attendre();
    const cle = d.lireEtat().transcription.bulles[0].cle;
    expect(d.lireEtat().transcription.bulles[0]).toMatchObject({ etat: 'echec' });
    expect(canal.envois()).toEqual([]);

    refus = false;
    d.renvoyer(cle);
    await attendre();
    expect(canal.envois()).toEqual(['Voici']);
    expect(d.lireEtat().transcription.bulles[0]).toMatchObject({ etat: 'envoye' });
  });
});

describe('commandes « / »', () => {
  it('montre le résultat d’une commande sans le passer à l’agent', async () => {
    const canal = new FauxCanal();
    const d = new Discussion(canal, 'assistant', null, id);
    d.demarrer();
    await attendre();
    expect(await d.commande('/help')).toBeNull();
    expect(canal.requetes.map((r) => r.methode)).toEqual(['session.create', 'slash.exec']);
    expect(canal.requetes[1].params).toEqual({ session_id: 'run-1', command: 'help' });
    expect(resume(d.lireEtat().transcription.bulles)).toEqual(['moi:/help:envoye', 'sortie:Commandes : /help, /model']);
    expect(await d.suggestions('/he')).toEqual([{ commande: '/help', libelle: '/help', description: 'Aide', competence: false }]);
  });

  it('une compétence part comme un message ; un modèle revient dans la saisie', async () => {
    const canal = new FauxCanal();
    const d = new Discussion(canal, 'assistant', null, id);
    d.demarrer();
    await attendre();
    await d.commande('/resume-ventes décembre');
    await attendre();
    expect(canal.requetes.find((r) => r.methode === 'command.dispatch')?.params).toEqual({ session_id: 'run-1', name: 'resume-ventes', arg: 'décembre' });
    expect(canal.envois()).toEqual(['Charge la compétence et résume les ventes']);
    expect(resume(d.lireEtat().transcription.bulles)).toEqual(['moi:/resume-ventes décembre:envoye']);
    expect(await d.commande('/prompt')).toBe('Rédige un courrier pour ');
  });

  it('une commande inconnue dit pourquoi elle a échoué', async () => {
    const canal = new FauxCanal();
    const d = new Discussion(canal, 'assistant', null, id);
    d.demarrer();
    await attendre();
    await d.commande('/inconnue');
    expect(resume(d.lireEtat().transcription.bulles)).toEqual(['moi:/inconnue:echec', 'erreur:skill command: use command.dispatch']);
  });
});

describe('message pendant que l’agent travaille', () => {
  it('« après sa réponse » part en file ; « glisser » passe sans démarrer de tour', async () => {
    const canal = new FauxCanal();
    const d = new Discussion(canal, 'assistant', null, id);
    d.demarrer();
    await attendre();
    d.envoyer('Fais le rapport');
    await attendre();
    d.envoyer('Ajoute aussi décembre', [], 'apres');
    d.envoyer('Garde le format court', [], 'glisser');
    await attendre();

    const appels = canal.requetes.map((r) => r.methode);
    expect(appels).toEqual(['session.create', 'prompt.submit', 'prompt.submit', 'session.steer']);
    expect(canal.requetes[2].params).toMatchObject({ text: 'Ajoute aussi décembre', queued: true });
    expect(canal.requetes[1].params).not.toHaveProperty('queued');
    expect(canal.requetes[3].params).toMatchObject({ session_id: 'run-1', text: 'Garde le format court' });
    expect(resume(d.lireEtat().transcription.bulles)).toEqual([
      'moi:Fais le rapport:envoye',
      'moi:Ajoute aussi décembre:envoye:apres',
      'moi:Garde le format court:envoye:glisser',
    ]);
  });

  it('un texte glissé quand l’agent a fini part comme un message normal', async () => {
    const canal = new FauxCanal();
    canal.agentLibre = true;
    const d = new Discussion(canal, 'assistant', null, id);
    d.demarrer();
    await attendre();
    d.envoyer('Et la TVA ?', [], 'glisser');
    await attendre();
    expect(canal.requetes.map((r) => r.methode)).toEqual(['session.create', 'session.steer', 'prompt.submit']);
    expect(canal.envois()).toEqual(['Et la TVA ?']);
  });

  it('« glisser » emporte photos et vidéos : déposées près de l’agent, listées par chemin, sans nouveau tour', async () => {
    const canal = new FauxCanal();
    const d = new Discussion(canal, 'assistant', null, id);
    d.demarrer();
    await attendre();
    d.envoyer('Fais le rapport');
    await attendre();
    const photo: PieceEnvoi = { cle: 'p1', nom: 'ticket.jpg', nature: 'image', mime: 'image/jpeg', uri: 'file:///t.jpg', taille: 3, base64: 'QUJD' };
    const video: PieceEnvoi = { cle: 'p2', nom: 'visite.mp4', nature: 'fichier', mime: 'video/mp4', uri: 'file:///v.mp4', taille: 3, base64: 'AAAA' };
    d.envoyer('Regarde ça aussi', [photo, video], 'glisser');
    await attendre();

    expect(canal.requetes.map((r) => r.methode)).toEqual(['session.create', 'prompt.submit', 'file.attach', 'file.attach', 'session.steer']);
    expect(canal.requetes[2].params).toMatchObject({ name: 'ticket.jpg', data_url: 'data:image/jpeg;base64,QUJD' });
    expect(canal.requetes[4].params).toMatchObject({
      session_id: 'run-1',
      text: 'Regarde ça aussi\n\nAttached files:\n- ticket.jpg: /opt/data/uploads/ticket.jpg\n- visite.mp4: /opt/data/uploads/visite.mp4',
    });
    expect(resume(d.lireEtat().transcription.bulles)).toEqual(['moi:Fais le rapport:envoye', 'moi:Regarde ça aussi:envoye:glisser']);
  });

  it('des pièces glissées quand l’agent a fini partent comme un message normal', async () => {
    const canal = new FauxCanal();
    canal.agentLibre = true;
    const d = new Discussion(canal, 'assistant', null, id);
    d.demarrer();
    await attendre();
    const photo: PieceEnvoi = { cle: 'p1', nom: 'ticket.jpg', nature: 'image', mime: 'image/jpeg', uri: 'file:///t.jpg', taille: 3, base64: 'QUJD' };
    d.envoyer('', [photo], 'glisser');
    await attendre();
    expect(canal.requetes.map((r) => r.methode)).toEqual(['session.create', 'file.attach', 'session.steer', 'image.attach_bytes', 'prompt.submit']);
    expect(canal.envois()).toEqual(['Fichiers joints : ticket.jpg']);
  });
});
