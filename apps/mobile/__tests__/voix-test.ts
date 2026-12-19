import type { Transcription } from '@/discussion/transcription';
import { suiteAgent } from '@/voix/appel';
import { AppelVocal } from '@/voix/appelVocal';
import { naturePiece, tailleLisible } from '@/discussion/pieces';
import {
  avecProfil,
  demanderVoix,
  DetecteurSilence,
  ErreurVoix,
  lireDataUrl,
  LONGUEUR_MAX_LUE,
  SILENCE_PAR_DEFAUT,
  texteADire,
  transcrire,
} from '@/voix/voix';

type Envoi = { chemin: string; init?: RequestInit };

function fauxAppel(statut: number, corps: unknown) {
  const envois: Envoi[] = [];
  const appel = async (chemin: string, init?: RequestInit) => {
    envois.push({ chemin, init });
    return new Response(JSON.stringify(corps), { status: statut, headers: { 'Content-Type': 'application/json' } });
  };
  return { appel, envois };
}

describe('voix par la cellule', () => {
  it('envoie la dictée à la reconnaissance vocale de l’agent', async () => {
    const { appel, envois } = fauxAppel(200, { transcript: '  Bonjour Denise ' });
    expect(await transcrire(appel, 'comptable', 'QUJD', 'audio/mp4')).toBe('Bonjour Denise');
    expect(envois[0].chemin).toBe('/api/audio/transcribe?profile=comptable');
    expect(JSON.parse(String(envois[0].init?.body))).toEqual({ data_url: 'data:audio/mp4;base64,QUJD', mime_type: 'audio/mp4' });
  });

  it('demande la voix de l’agent et lit le son rendu', async () => {
    const { appel, envois } = fauxAppel(200, { data_url: 'data:audio/mpeg;base64,SUQz' });
    expect(await demanderVoix(appel, '', 'Bonjour')).toEqual({ base64: 'SUQz', mime: 'audio/mpeg', extension: 'mp3' });
    expect(envois[0].chemin).toBe('/api/audio/speak');
  });

  it('distingue un réglage manquant d’une panne', async () => {
    const reglage = fauxAppel(400, { detail: 'No STT provider configured' });
    await expect(transcrire(reglage.appel, 'a', 'QQ==', 'audio/mp4')).rejects.toMatchObject({ raison: 'reglage' });
    const panne = fauxAppel(500, { detail: 'Speech synthesis failed' });
    await expect(demanderVoix(panne.appel, 'a', 'x')).rejects.toMatchObject({ raison: 'serveur' });
    const reseau = async () => {
      throw new Error('Network request failed');
    };
    await expect(transcrire(reseau, 'a', 'QQ==', 'audio/mp4')).rejects.toBeInstanceOf(ErreurVoix);
  });

  it('refuse une réponse audio illisible', () => {
    expect(() => lireDataUrl('pas un son')).toThrow(ErreurVoix);
    expect(lireDataUrl('data:audio/ogg;codecs=opus;base64,T2dn').extension).toBe('ogg');
  });

  it('encode le nom du profil', () => {
    expect(avecProfil('/api/audio/speak', 'agent rh')).toBe('/api/audio/speak?profile=agent%20rh');
  });
});

describe('texte dit à voix haute', () => {
  it('retire le code, les liens et la mise en forme', () => {
    const md = '## Bilan\n- **Total** : 12 €\n```js\nconsole.log(1)\n```\nVoir [le rapport](https://x.y/z) ou https://a.b';
    expect(texteADire(md)).toBe('Bilan Total : 12 € Voir le rapport ou');
  });

  it('coupe les longues réponses à la fin d’une phrase', () => {
    const long = 'Une phrase assez longue pour remplir. '.repeat(100);
    const dit = texteADire(long);
    expect(dit.length).toBeLessThanOrEqual(LONGUEUR_MAX_LUE);
    expect(dit.endsWith('.')).toBe(true);
  });
});

describe('fin de phrase pendant un appel', () => {
  const r = SILENCE_PAR_DEFAUT;

  it('envoie après de la parole suivie d’un silence', () => {
    const d = new DetecteurSilence();
    expect(d.mesurer(-60, 0)).toBe('attente');
    expect(d.mesurer(-20, 100)).toBe('parle');
    expect(d.mesurer(-22, 900)).toBe('parle');
    expect(d.mesurer(-60, 900 + r.silenceFinMs - 1)).toBe('parle');
    expect(d.mesurer(-60, 900 + r.silenceFinMs)).toBe('fin');
  });

  it('ignore un bruit bref', () => {
    const d = new DetecteurSilence();
    d.mesurer(-60, 0);
    d.mesurer(-20, 100);
    expect(d.mesurer(-60, 100 + r.silenceFinMs)).toBe('rien');
  });

  it('recommence si personne ne parle', () => {
    const d = new DetecteurSilence();
    expect(d.mesurer(undefined, 0)).toBe('attente');
    expect(d.mesurer(undefined, r.attenteMaxMs)).toBe('rien');
  });

  it('coupe une prise trop longue', () => {
    const d = new DetecteurSilence();
    d.mesurer(-20, 0);
    expect(d.mesurer(-20, r.priseMaxMs)).toBe('fin');
  });
});

describe('réponse de l’agent pendant un appel', () => {
  const base: Transcription = {
    bulles: [{ cle: 'h1', type: 'agent', texte: 'Ancienne réponse', enCours: false }],
    enCours: false,
    texteDuTour: '',
  };

  it('attend que le tour commence, puis qu’il finisse', () => {
    expect(suiteAgent(base, 1)).toEqual({ type: 'attente' });
    const enCours: Transcription = {
      ...base,
      enCours: true,
      bulles: [...base.bulles, { cle: 'u', type: 'utilisateur', texte: 'Salut', etat: 'envoye' }, { cle: 'a', type: 'agent', texte: 'Bon', enCours: true }],
    };
    expect(suiteAgent(enCours, 1)).toEqual({ type: 'attente' });
    const fini: Transcription = {
      ...enCours,
      enCours: false,
      bulles: [...enCours.bulles.slice(0, 2), { cle: 'a', type: 'agent', texte: 'Bonjour !', enCours: false }],
    };
    expect(suiteAgent(fini, 1)).toEqual({ type: 'reponse', texte: 'Bonjour !' });
  });

  it('signale une approbation en attente et une erreur', () => {
    const approbation: Transcription = {
      ...base,
      enCours: true,
      bulles: [...base.bulles, { cle: 'q', type: 'approbation', idQuestion: '1', commande: 'rm', description: '', choix: ['once'] }],
    };
    expect(suiteAgent(approbation, 1)).toEqual({ type: 'approbation' });
    const erreur: Transcription = { ...base, bulles: [...base.bulles, { cle: 'e', type: 'erreur', texte: 'x' }] };
    expect(suiteAgent(erreur, 1)).toEqual({ type: 'erreur' });
  });
});

describe('déroulé d’un appel vocal', () => {
  /** Faux téléphone + fausse cellule : le test règle le niveau du micro et l'horloge. */
  function monter(options: { micro?: boolean; transcription?: string } = {}) {
    const journal: string[] = [];
    let niveau: number | undefined = -60;
    let heure = 0;
    let mesure: (() => void) | null = null;
    let finLecture: () => void = () => undefined;
    let bulles = 0;
    const appel = new AppelVocal({
      autoriserMicro: async () => options.micro ?? true,
      demarrerEnregistrement: async () => void journal.push('micro'),
      terminerEnregistrement: async () => 'QUJD',
      niveauMicro: () => niveau,
      transcrire: async () => options.transcription ?? 'Quel temps fait-il ?',
      demanderVoix: async (texte) => {
        journal.push(`voix:${texte}`);
        return { base64: 'SUQz', mime: 'audio/mpeg', extension: 'mp3' };
      },
      jouer: async () => ({
        fin: new Promise<void>((r) => {
          finLecture = r;
        }),
        couper: () => finLecture(),
      }),
      liberer: async () => undefined,
      envoyer: (texte) => void journal.push(`envoi:${texte}`),
      arreterAgent: () => void journal.push('stop'),
      nombreBulles: () => bulles,
      maintenant: () => heure,
      repeter: (f) => {
        mesure = f;
        return () => {
          mesure = null;
        };
      },
    });
    const tic = (db: number | undefined, ms: number) => {
      niveau = db;
      heure += ms;
      mesure?.();
    };
    return { appel, journal, tic, finirLecture: () => finLecture(), fixerBulles: (n: number) => (bulles = n) };
  }
  const attendre = () => new Promise((r) => setTimeout(r, 0));

  it('écoute, envoie la phrase au silence, dit la réponse, puis réécoute', async () => {
    const { appel, journal, tic, finirLecture, fixerBulles } = monter();
    fixerBulles(1);
    await appel.decrocher();
    expect(appel.lireEtat().phase).toBe('ecoute');
    tic(-20, 100);
    tic(-20, 800);
    tic(-60, SILENCE_PAR_DEFAUT.silenceFinMs);
    await attendre();
    expect(journal).toContain('envoi:Quel temps fait-il ?');
    expect(appel.lireEtat()).toMatchObject({ phase: 'reflexion', entendu: 'Quel temps fait-il ?' });

    appel.suivre({
      enCours: false,
      texteDuTour: '',
      bulles: [
        { cle: 'h', type: 'agent', texte: 'Ancienne', enCours: false },
        { cle: 'u', type: 'utilisateur', texte: 'Quel temps fait-il ?', etat: 'envoye' },
        { cle: 'a', type: 'agent', texte: 'Il fait **beau**.', enCours: false },
      ],
    });
    await attendre();
    expect(appel.lireEtat().phase).toBe('parle');
    expect(journal).toContain('voix:Il fait beau.');
    finirLecture();
    await attendre();
    await attendre();
    expect(appel.lireEtat().phase).toBe('ecoute');
    expect(journal.filter((l) => l === 'micro')).toHaveLength(2);
  });

  it('« J’ai fini » envoie sans attendre le silence', async () => {
    const { appel, journal } = monter();
    await appel.decrocher();
    appel.action();
    await attendre();
    expect(journal).toContain('envoi:Quel temps fait-il ?');
  });

  it('ne fait rien sans le micro', async () => {
    const { appel, journal } = monter({ micro: false });
    await appel.decrocher();
    expect(appel.lireEtat()).toMatchObject({ phase: 'pause', probleme: 'microRefuse' });
    expect(journal).toEqual([]);
  });

  it('réécoute sans rien envoyer quand rien n’est compris', async () => {
    const { appel, journal } = monter({ transcription: '' });
    await appel.decrocher();
    appel.action();
    await attendre();
    await attendre();
    expect(journal.some((l) => l.startsWith('envoi:'))).toBe(false);
    expect(appel.lireEtat().phase).toBe('ecoute');
  });

  it('raccrocher arrête tout', async () => {
    const { appel, tic, journal } = monter();
    await appel.decrocher();
    await appel.raccrocher();
    tic(-20, 100);
    tic(-60, SILENCE_PAR_DEFAUT.silenceFinMs);
    await attendre();
    expect(journal.some((l) => l.startsWith('envoi:'))).toBe(false);
    expect(appel.lireEtat().phase).toBe('pause');
  });
});

describe('pièces : fonctions pures', () => {
  it('reconnaît une image et lit les tailles', () => {
    expect(naturePiece('image/png', 'a.png')).toBe('image');
    expect(naturePiece('application/pdf', 'a.pdf')).toBe('fichier');
    expect(naturePiece('', 'photo.JPG')).toBe('image');
    expect(naturePiece('image/heic', 'x.heic')).toBe('fichier');
    expect(tailleLisible(2048)).toBe('2 Ko');
    expect(tailleLisible(3.4 * 1024 * 1024)).toBe('3,4 Mo');
  });
});
