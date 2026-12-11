/**
 * La voix de Mbiling Mobile passe par la cellule, comme Mbiling Web et le Desktop :
 * - dictée : l'enregistrement part à `POST /api/audio/transcribe`, qui utilise la reconnaissance
 *   vocale choisie pour l'agent (`stt.` de son profil, Whisper par défaut) ;
 * - réponse à voix haute : `POST /api/audio/speak`, avec la voix de l'agent (`tts.`, Edge
 *   « Denise » par défaut).
 * Le téléphone n'a donc pas de voix à lui : c'est la même que sur le PC.
 *
 * Fonctions pures (réseau injecté) : testées sans téléphone.
 */

/** Un appel authentifié à la cellule (`GestionSession.appel`). */
export type AppelCellule = (chemin: string, init?: RequestInit) => Promise<Response>;

export class ErreurVoix extends Error {
  constructor(
    message: string,
    /** 'reglage' : la reconnaissance ou la voix n'est pas configurée pour cet agent. */
    public readonly raison: 'reglage' | 'reseau' | 'serveur',
  ) {
    super(message);
  }
}

export function avecProfil(chemin: string, profil: string): string {
  return profil ? `${chemin}?profile=${encodeURIComponent(profil)}` : chemin;
}

async function detail(reponse: Response): Promise<string> {
  try {
    const corps = (await reponse.json()) as { detail?: unknown; error?: unknown };
    const d = corps?.detail ?? corps?.error;
    return typeof d === 'string' ? d : '';
  } catch {
    return '';
  }
}

/** Erreur d'un fournisseur sans clé, ou dont la clé est refusée : c'est un réglage à faire. */
const REGLAGE = /no stt provider|no tts provider|api key|invalid_api_key|\b401\b|unauthori[sz]ed|not installed|n'est pas install/i;

async function poster<T>(appel: AppelCellule, chemin: string, corps: unknown): Promise<T> {
  let reponse: Response;
  try {
    reponse = await appel(chemin, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
      body: JSON.stringify(corps),
    });
  } catch (e) {
    throw new ErreurVoix(e instanceof Error ? e.message : 'Réseau indisponible.', 'reseau');
  }
  if (!reponse.ok) {
    const d = await detail(reponse);
    throw new ErreurVoix(d || `Erreur ${reponse.status}`, REGLAGE.test(d) ? 'reglage' : 'serveur');
  }
  return (await reponse.json()) as T;
}

/** Enregistrement (base64) → texte. "" : rien d'intelligible n'a été dit. */
export async function transcrire(appel: AppelCellule, profil: string, base64: string, mime: string): Promise<string> {
  const r = await poster<{ transcript?: unknown }>(appel, avecProfil('/api/audio/transcribe', profil), {
    data_url: `data:${mime};base64,${base64}`,
    mime_type: mime,
  });
  return typeof r.transcript === 'string' ? r.transcript.trim() : '';
}

export type SonVoix = { base64: string; mime: string; extension: string };

const EXTENSIONS: Record<string, string> = {
  'audio/mpeg': 'mp3',
  'audio/mp3': 'mp3',
  'audio/ogg': 'ogg',
  'audio/opus': 'ogg',
  'audio/wav': 'wav',
  'audio/x-wav': 'wav',
  'audio/flac': 'flac',
  'audio/mp4': 'm4a',
  'audio/aac': 'aac',
};

/** `data:audio/mpeg;base64,AAA` → son à écrire dans un fichier et à jouer. */
export function lireDataUrl(dataUrl: string): SonVoix {
  const m = /^data:([^;,]+)(?:;[^,]*)?;base64,(.*)$/s.exec(dataUrl.trim());
  if (!m || !m[2]) throw new ErreurVoix('Réponse audio illisible.', 'serveur');
  const mime = m[1].toLowerCase();
  return { base64: m[2], mime, extension: EXTENSIONS[mime] ?? 'mp3' };
}

/** Texte → voix de l'agent. */
export async function demanderVoix(appel: AppelCellule, profil: string, texte: string): Promise<SonVoix> {
  const r = await poster<{ data_url?: unknown }>(appel, avecProfil('/api/audio/speak', profil), { text: texte });
  if (typeof r.data_url !== 'string') throw new ErreurVoix('Réponse audio vide.', 'serveur');
  return lireDataUrl(r.data_url);
}

/** Longueur maximale lue à voix haute : au-delà, la fin est dans la conversation. */
export const LONGUEUR_MAX_LUE = 1500;

/** Markdown → phrases à dire (sans blocs de code ni adresses ; un lien est lu par son texte). */
export function texteADire(markdown: string): string {
  const plat = markdown
    .replace(/```[\s\S]*?```/g, ' ')
    .replace(/MEDIA:\s*\S+/g, ' ')
    .replace(/\[\[(audio_as_voice|as_document)\]\]/g, ' ')
    .replace(/`([^`]*)`/g, '$1')
    .replace(/!\[[^\]]*\]\([^)]*\)/g, ' ')
    .replace(/\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/https?:\/\/\S+/g, ' ')
    .replace(/^\s{0,3}(#{1,6}|>|[-*+]|\d+\.)\s+/gm, '')
    .replace(/[*_~|#]+/g, '')
    .replace(/\s+/g, ' ')
    .trim();
  if (plat.length <= LONGUEUR_MAX_LUE) return plat;
  const coupe = plat.slice(0, LONGUEUR_MAX_LUE);
  const fin = Math.max(coupe.lastIndexOf('. '), coupe.lastIndexOf('! '), coupe.lastIndexOf('? '));
  return (fin > LONGUEUR_MAX_LUE / 2 ? coupe.slice(0, fin + 1) : coupe).trim();
}

/**
 * Détecte la fin d'une phrase pendant un appel, à partir du niveau du micro (dBFS, de -160 à 0).
 * - « parle » dès que le niveau dépasse le seuil de voix ;
 * - « fin » après un silence assez long qui suit de la parole ;
 * - « rien » si personne n'a parlé pendant longtemps (on relance l'écoute sans rien envoyer).
 */
export type EtatEcoute = 'attente' | 'parle' | 'fin' | 'rien';

export type ReglagesSilence = {
  /** Au-dessus : quelqu'un parle. */
  seuilVoixDb: number;
  /** Silence qui termine une phrase. */
  silenceFinMs: number;
  /** Parole minimale pour envoyer (évite les claquements). */
  paroleMinMs: number;
  /** Sans parole pendant ce temps : on recommence l'écoute. */
  attenteMaxMs: number;
  /** Durée maximale d'une prise. */
  priseMaxMs: number;
};

export const SILENCE_PAR_DEFAUT: ReglagesSilence = {
  seuilVoixDb: -40,
  silenceFinMs: 1400,
  paroleMinMs: 400,
  attenteMaxMs: 20000,
  priseMaxMs: 60000,
};

export class DetecteurSilence {
  private debut: number | null = null;
  private debutParole: number | null = null;
  private derniereVoix: number | null = null;

  constructor(private readonly r: ReglagesSilence = SILENCE_PAR_DEFAUT) {}

  mesurer(niveauDb: number | undefined, maintenantMs: number): EtatEcoute {
    if (this.debut === null) this.debut = maintenantMs;
    const voix = typeof niveauDb === 'number' && niveauDb > this.r.seuilVoixDb;
    if (voix) {
      if (this.debutParole === null) this.debutParole = maintenantMs;
      this.derniereVoix = maintenantMs;
    }
    if (this.debutParole === null) {
      return maintenantMs - this.debut >= this.r.attenteMaxMs ? 'rien' : 'attente';
    }
    const parole = (this.derniereVoix ?? maintenantMs) - this.debutParole;
    if (maintenantMs - this.debut >= this.r.priseMaxMs) return parole >= this.r.paroleMinMs ? 'fin' : 'rien';
    if (maintenantMs - (this.derniereVoix ?? maintenantMs) >= this.r.silenceFinMs) {
      return parole >= this.r.paroleMinMs ? 'fin' : 'rien';
    }
    return 'parle';
  }
}
