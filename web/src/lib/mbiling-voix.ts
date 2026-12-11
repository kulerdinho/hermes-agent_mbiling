/**
 * Voice for the Mbiling chat: dictation (mic → text in the composer) and the voice call
 * (listen → agent turn → spoken answer → listen again).
 *
 * Speech-to-text and text-to-speech go through the server (/api/audio/transcribe and
 * /api/audio/speak), so they use the providers chosen in the profile's `stt.` / `tts.`
 * settings. The listening thresholds come from the profile's `voice.` settings
 * (silence_threshold, silence_duration, max_recording_seconds, barge_in…): nothing here
 * decides them.
 */
import { api, fetchJSON } from "@/lib/api";

export interface ReglagesVoix {
  /** RMS on the 16-bit scale (0-32767) below which the room counts as silent. */
  seuilSilence: number;
  /** Seconds of silence after speech that end a spoken turn. */
  dureeSilence: number;
  /** Hard cap on one recording, in seconds; 0 = none. */
  dureeMax: number;
  /** Talking over the spoken answer stops it and hands the turn back to the user. */
  interruption: boolean;
  /** Speech must be this many times louder than the silence threshold to interrupt. */
  multiplicateurInterruption: number;
  /** Seconds after the answer starts playing during which the user cannot interrupt. */
  graceInterruption: number;
}

function nombre(valeur: unknown, secours: number): number {
  return typeof valeur === "number" && Number.isFinite(valeur) ? valeur : secours;
}

/** The profile's `voice.` settings. /api/config merges the server defaults, so the
 * fallbacks below only matter when the server cannot be read at all. */
export async function lireReglagesVoix(profil: string): Promise<ReglagesVoix> {
  let voix: Record<string, unknown> = {};
  try {
    const config = await api.getConfig(profil);
    voix = (config.voice as Record<string, unknown> | undefined) ?? {};
  } catch {
    /* keep the fallbacks: the mic must still work when the settings page is unreachable */
  }
  return {
    seuilSilence: nombre(voix.silence_threshold, 200),
    dureeSilence: nombre(voix.silence_duration, 3),
    dureeMax: nombre(voix.max_recording_seconds, 120),
    interruption: voix.barge_in !== false,
    multiplicateurInterruption: nombre(voix.barge_in_threshold_multiplier, 3),
    graceInterruption: nombre(voix.barge_in_grace_seconds, 0.5),
  };
}

/** Mic and recorder support in this browser (needs a secure context: https or localhost). */
export function voixDisponible(): boolean {
  return typeof window !== "undefined" && !!navigator.mediaDevices?.getUserMedia && typeof MediaRecorder !== "undefined";
}

/** A message the user can act on, from a getUserMedia / recorder failure. */
export function messageErreurMicro(e: unknown): string {
  const nom = e instanceof DOMException ? e.name : "";
  if (nom === "NotAllowedError" || nom === "SecurityError") {
    return "Le micro est bloqué. Autorisez-le pour ce site dans le navigateur, puis réessayez.";
  }
  if (nom === "NotFoundError" || nom === "OverconstrainedError") return "Aucun micro n'a été trouvé sur cet appareil.";
  if (nom === "NotReadableError") return "Le micro est déjà utilisé par une autre application.";
  return e instanceof Error ? e.message : String(e);
}

const TYPES_AUDIO = ["audio/webm;codecs=opus", "audio/webm", "audio/ogg;codecs=opus", "audio/mp4"];

function typeAudio(): string {
  return TYPES_AUDIO.find((t) => MediaRecorder.isTypeSupported(t)) ?? "";
}

interface OptionsEcoute {
  /** End the recording by itself once the user spoke and then stayed silent. */
  finSurSilence: boolean;
}

/**
 * One open microphone: a level meter that runs all the time, and recordings taken from it.
 * Keeping the stream open for a whole call avoids a permission prompt and a click per turn.
 */
export class Micro {
  private contexte: AudioContext;
  private analyseur: AnalyserNode;
  private tampon: Float32Array<ArrayBuffer>;
  private enregistreur: MediaRecorder | null = null;
  private morceaux: Blob[] = [];
  private minuterie: number | null = null;
  private flux: MediaStream;
  private reglages: ReglagesVoix;

  private constructor(flux: MediaStream, reglages: ReglagesVoix) {
    this.flux = flux;
    this.reglages = reglages;
    this.contexte = new AudioContext();
    const source = this.contexte.createMediaStreamSource(flux);
    this.analyseur = this.contexte.createAnalyser();
    this.analyseur.fftSize = 2048;
    source.connect(this.analyseur);
    this.tampon = new Float32Array(this.analyseur.fftSize);
  }

  static async ouvrir(reglages: ReglagesVoix): Promise<Micro> {
    const flux = await navigator.mediaDevices.getUserMedia({
      audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true },
    });
    const micro = new Micro(flux, reglages);
    await micro.contexte.resume();
    return micro;
  }

  /** Current input level, RMS on the 16-bit scale used by `voice.silence_threshold`. */
  niveau(): number {
    this.analyseur.getFloatTimeDomainData(this.tampon);
    let somme = 0;
    for (const v of this.tampon) somme += v * v;
    return Math.sqrt(somme / this.tampon.length) * 32767;
  }

  get enCours(): boolean {
    return this.enregistreur?.state === "recording";
  }

  /**
   * Record until `arreter()` (dictation) or, with `finSurSilence`, until the user has spoken
   * and then stayed silent for `voice.silence_duration` (call). Resolves with the audio, or
   * null when the recording was abandoned or held no speech.
   */
  ecouter(options: OptionsEcoute): Promise<Blob | null> {
    if (this.enCours) throw new Error("Le micro enregistre déjà.");
    const type = typeAudio();
    const enregistreur = new MediaRecorder(this.flux, type ? { mimeType: type } : undefined);
    this.enregistreur = enregistreur;
    this.morceaux = [];
    let parole = false;
    let debutSilence = 0;
    const debut = performance.now();

    return new Promise((resoudre, rejeter) => {
      enregistreur.ondataavailable = (e) => {
        if (e.data.size) this.morceaux.push(e.data);
      };
      enregistreur.onerror = () => rejeter(new Error("L'enregistrement a échoué."));
      enregistreur.onstop = () => {
        this.arreterMinuterie();
        const abandonne = (enregistreur as MediaRecorder & { abandonne?: boolean }).abandonne;
        if (abandonne || (options.finSurSilence && !parole) || !this.morceaux.length) {
          resoudre(null);
          return;
        }
        resoudre(new Blob(this.morceaux, { type: (type || enregistreur.mimeType || "audio/webm").split(";")[0] }));
      };
      enregistreur.start(250);

      this.minuterie = window.setInterval(() => {
        const maintenant = performance.now();
        if (this.reglages.dureeMax > 0 && maintenant - debut > this.reglages.dureeMax * 1000) {
          this.arreter();
          return;
        }
        if (!options.finSurSilence) return;
        if (this.niveau() > this.reglages.seuilSilence) {
          parole = true;
          debutSilence = 0;
        } else if (parole) {
          debutSilence ||= maintenant;
          if (maintenant - debutSilence > this.reglages.dureeSilence * 1000) this.arreter();
        }
      }, 100);
    });
  }

  /** Stop the recording and keep what was said. */
  arreter(): void {
    if (this.enCours) this.enregistreur!.stop();
  }

  /** Stop the recording and throw it away. */
  abandonner(): void {
    if (!this.enCours) return;
    (this.enregistreur as MediaRecorder & { abandonne?: boolean }).abandonne = true;
    this.enregistreur!.stop();
  }

  fermer(): void {
    this.abandonner();
    this.arreterMinuterie();
    this.flux.getTracks().forEach((piste) => piste.stop());
    void this.contexte.close();
  }

  private arreterMinuterie(): void {
    if (this.minuterie !== null) window.clearInterval(this.minuterie);
    this.minuterie = null;
  }
}

function enDataUrl(blob: Blob): Promise<string> {
  return new Promise((resoudre, rejeter) => {
    const lecteur = new FileReader();
    lecteur.onload = () => resoudre(String(lecteur.result));
    lecteur.onerror = () => rejeter(lecteur.error ?? new Error("Lecture de l'enregistrement impossible."));
    lecteur.readAsDataURL(blob);
  });
}

function avecProfil(url: string, profil: string): string {
  return profil ? `${url}?profile=${encodeURIComponent(profil)}` : url;
}

/** Speech → text with the profile's STT provider. "" means nothing intelligible was said. */
export async function transcrire(audio: Blob, profil: string): Promise<string> {
  try {
    const r = await fetchJSON<{ transcript?: string }>(avecProfil("/api/audio/transcribe", profil), {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ data_url: await enDataUrl(audio), mime_type: audio.type }),
    });
    return (r.transcript ?? "").trim();
  } catch (e) {
    const message = e instanceof Error ? e.message : String(e);
    // No provider, or a provider whose key is refused: both mean the setup needs fixing, and the
    // raw provider error can quote part of the key.
    if (/no stt provider|api key|invalid_api_key|\b401\b|unauthori[sz]ed/i.test(message)) {
      throw new Error(
        "La reconnaissance vocale n'est pas configurée (ou sa clé est refusée) pour cet agent : ajoutez une clé de transcription " +
          "(Groq, OpenAI, Mistral…) dans Clés et secrets, ou choisissez un fournisseur dans Paramètres › Reconnaissance vocale.",
      );
    }
    throw e;
  }
}

/** Markdown → plain sentences worth saying aloud (no code blocks, links read as their text). */
export function texteAPrononcer(markdown: string): string {
  return markdown
    .replace(/```[\s\S]*?```/g, " ")
    .replace(/`([^`]*)`/g, "$1")
    .replace(/!\[[^\]]*\]\([^)]*\)/g, " ")
    .replace(/\[([^\]]*)\]\([^)]*\)/g, "$1")
    .replace(/^\s{0,3}(#{1,6}|>|[-*+]|\d+\.)\s+/gm, "")
    .replace(/[*_~|]+/g, "")
    .replace(/\s+/g, " ")
    .trim();
}

/** A spoken answer that can be cut short (hang up, or the user talks over it). */
export interface Lecture {
  fin: Promise<void>;
  couper: () => void;
}

/**
 * Text → speech with the profile's TTS provider; the browser's own voice takes over when the
 * server cannot synthesize, so the call keeps answering.
 */
export function prononcer(texte: string, profil: string): Lecture {
  let coupe = false;
  let audio: HTMLAudioElement | null = null;
  let finir: () => void = () => undefined;
  const fin = new Promise<void>((resoudre) => {
    finir = resoudre;
  });

  const voixNavigateur = () => {
    if (coupe || !("speechSynthesis" in window)) return finir();
    const phrase = new SpeechSynthesisUtterance(texte);
    phrase.lang = document.documentElement.lang || navigator.language;
    phrase.onend = () => finir();
    phrase.onerror = () => finir();
    window.speechSynthesis.speak(phrase);
  };

  fetchJSON<{ data_url: string }>(avecProfil("/api/audio/speak", profil), {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ text: texte }),
  })
    .then((r) => {
      if (coupe) return finir();
      audio = new Audio(r.data_url);
      audio.onended = () => finir();
      audio.onerror = () => voixNavigateur();
      audio.play().catch(() => voixNavigateur());
    })
    .catch(() => voixNavigateur());

  return {
    fin,
    couper: () => {
      coupe = true;
      audio?.pause();
      if ("speechSynthesis" in window) window.speechSynthesis.cancel();
      finir();
    },
  };
}
