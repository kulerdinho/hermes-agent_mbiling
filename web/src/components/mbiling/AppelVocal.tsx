/**
 * Voice call with the agent, in place of the composer: the mic listens, a pause ends the
 * user's sentence, the transcript goes to the agent as a normal message (it shows in the
 * conversation), the answer is read aloud, then the mic listens again. Talking over the answer
 * cuts it short when `voice.barge_in` is on.
 */
import { Loader2, Mic, MicOff, PhoneOff, RotateCcw, Square } from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";

import {
  Micro,
  lireReglagesVoix,
  messageErreurMicro,
  prononcer,
  texteAPrononcer,
  transcrire,
  type Lecture,
  type ReglagesVoix,
} from "@/lib/mbiling-voix";
import { cn } from "@/lib/utils";

type Phase = "connexion" | "ecoute" | "transcription" | "attente" | "parole" | "muet" | "erreur";

export interface Reponse {
  cle: string;
  texte: string;
}

interface Props {
  profil: string;
  /** Send a user message, as the composer does. */
  envoyer: (texte: string) => Promise<void>;
  /** The agent is working on a turn. */
  occupe: boolean;
  /** The latest finished answer of the agent in this conversation. */
  derniereReponse: Reponse | null;
  /** Stop the agent's current turn. */
  interrompreAgent: () => void;
  raccrocher: () => void;
}

const LIBELLES: Record<Phase, [string, string]> = {
  connexion: ["Ouverture du micro…", "Autorisez le micro si le navigateur le demande."],
  ecoute: ["Je vous écoute…", "Parlez normalement ; une pause termine votre phrase."],
  transcription: ["Je transcris…", ""],
  attente: ["L'agent réfléchit…", "Sa réponse sera lue à voix haute."],
  parole: ["L'agent répond", ""],
  muet: ["Micro coupé", "Réactivez le micro pour continuer."],
  erreur: ["L'appel est interrompu", ""],
};

export function AppelVocal({ profil, envoyer, occupe, derniereReponse, interrompreAgent, raccrocher }: Props) {
  const [phase, setPhase] = useState<Phase>("connexion");
  const [erreur, setErreur] = useState<string | null>(null);
  const [niveau, setNiveau] = useState(0);
  const phaseRef = useRef<Phase>("connexion");
  const microRef = useRef<Micro | null>(null);
  const reglagesRef = useRef<ReglagesVoix | null>(null);
  const lectureRef = useRef<Lecture | null>(null);
  const vivantRef = useRef(true);
  const muetRef = useRef(false);
  const aVuOccupeRef = useRef(false);
  const reponseAvantRef = useRef<string | null>(null);
  // The parent's latest values, read from async steps that outlive a render.
  const envoyerRef = useRef(envoyer);
  envoyerRef.current = envoyer;
  const occupeRef = useRef(occupe);
  occupeRef.current = occupe;
  const reponseRef = useRef(derniereReponse);
  reponseRef.current = derniereReponse;

  // Read through a call: TypeScript would otherwise keep a narrowing across the awaits.
  const phaseActuelle = (): Phase => phaseRef.current;
  const changerPhase = useCallback((p: Phase) => {
    phaseRef.current = p;
    setPhase(p);
  }, []);

  const echouer = useCallback(
    (message: string) => {
      setErreur(message);
      changerPhase("erreur");
    },
    [changerPhase],
  );

  const ecouter = useCallback(async () => {
    const micro = microRef.current;
    if (!micro || !vivantRef.current) return;
    if (muetRef.current) return changerPhase("muet");
    changerPhase("ecoute");
    let audio: Blob | null;
    try {
      audio = await micro.ecouter({ finSurSilence: true });
    } catch (e) {
      return echouer(messageErreurMicro(e));
    }
    if (!vivantRef.current || phaseActuelle() !== "ecoute") return;
    if (!audio) return void ecouter();

    changerPhase("transcription");
    let texte: string;
    try {
      texte = await transcrire(audio, profil);
    } catch (e) {
      return echouer(e instanceof Error ? e.message : String(e));
    }
    if (!vivantRef.current || phaseActuelle() !== "transcription") return;
    if (!texte) return void ecouter();

    reponseAvantRef.current = reponseRef.current?.cle ?? null;
    aVuOccupeRef.current = false;
    changerPhase("attente");
    await envoyerRef.current(texte);
    // The message was refused before any turn started (agent still busy, connection lost).
    if (vivantRef.current && phaseActuelle() === "attente" && !aVuOccupeRef.current && !occupeRef.current) void ecouter();
  }, [profil, changerPhase, echouer]);

  const parler = useCallback(
    (texte: string) => {
      const micro = microRef.current;
      const reglages = reglagesRef.current;
      const propre = texteAPrononcer(texte);
      if (!micro || !reglages || !propre) return void ecouter();
      changerPhase("parole");
      const lecture = prononcer(propre, profil);
      lectureRef.current = lecture;
      const debut = performance.now();
      const surveillance = reglages.interruption
        ? window.setInterval(() => {
            if (performance.now() - debut < reglages.graceInterruption * 1000 || muetRef.current) return;
            if (micro.niveau() > reglages.seuilSilence * reglages.multiplicateurInterruption) lecture.couper();
          }, 100)
        : null;
      void lecture.fin.then(() => {
        if (surveillance !== null) window.clearInterval(surveillance);
        if (lectureRef.current === lecture) lectureRef.current = null;
        if (vivantRef.current && phaseRef.current === "parole") void ecouter();
      });
    },
    [profil, changerPhase, ecouter],
  );

  // Open the mic once for the whole call.
  useEffect(() => {
    vivantRef.current = true;
    void (async () => {
      try {
        const reglages = await lireReglagesVoix(profil);
        const micro = await Micro.ouvrir(reglages);
        if (!vivantRef.current) return micro.fermer();
        reglagesRef.current = reglages;
        microRef.current = micro;
        void ecouter();
      } catch (e) {
        if (vivantRef.current) echouer(messageErreurMicro(e));
      }
    })();
    return () => {
      vivantRef.current = false;
      lectureRef.current?.couper();
      microRef.current?.fermer();
      microRef.current = null;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // The agent's turn ends: read its new answer aloud, or listen again if there is none.
  useEffect(() => {
    if (phaseRef.current !== "attente") return;
    if (occupe) {
      aVuOccupeRef.current = true;
      return;
    }
    if (!aVuOccupeRef.current) return;
    const r = derniereReponse;
    if (r && r.cle !== reponseAvantRef.current && r.texte) parler(r.texte);
    else void ecouter();
  }, [occupe, derniereReponse, parler, ecouter]);

  // Mic level, for the pulsing circle.
  useEffect(() => {
    let image = 0;
    const animer = () => {
      const micro = microRef.current;
      setNiveau(micro && phaseRef.current === "ecoute" ? Math.min(1, micro.niveau() / 4000) : 0);
      image = requestAnimationFrame(animer);
    };
    image = requestAnimationFrame(animer);
    return () => cancelAnimationFrame(image);
  }, []);

  const basculerMicro = () => {
    muetRef.current = !muetRef.current;
    if (muetRef.current) {
      if (phaseRef.current === "ecoute") {
        changerPhase("muet");
        microRef.current?.abandonner();
      }
    } else if (phaseRef.current === "muet") {
      void ecouter();
    }
  };

  const interrompre = () => {
    if (phaseRef.current === "parole") lectureRef.current?.couper();
    else if (phaseRef.current === "attente") interrompreAgent();
  };

  const reessayer = () => {
    setErreur(null);
    if (microRef.current) void ecouter();
    else raccrocher();
  };

  const [titre, sousTitre] = LIBELLES[phase];
  const detail =
    phase === "erreur"
      ? erreur
      : phase === "parole" && reglagesRef.current?.interruption
        ? "Parlez pour l'interrompre."
        : sousTitre;

  return (
    <div
      className="flex items-center gap-4 rounded-2xl border bg-card p-3 shadow-sm"
      style={{ borderColor: phase === "erreur" ? "var(--mb-danger)" : "var(--mb-accent)" }}
      role="status"
      aria-live="polite"
    >
      <span className="relative flex h-12 w-12 shrink-0 items-center justify-center">
        <span
          className={cn("absolute inset-0 rounded-full bg-[var(--mb-accent)] transition-transform duration-75", phase === "parole" && "animate-pulse")}
          style={{ opacity: phase === "erreur" || phase === "muet" ? 0.25 : 0.9, transform: `scale(${0.7 + niveau * 0.3})` }}
        />
        {(phase === "connexion" || phase === "transcription" || phase === "attente") && (
          <Loader2 className="relative h-5 w-5 animate-spin text-[var(--mb-accent-fg)]" />
        )}
      </span>
      <div className="min-w-0 flex-1">
        <p className="text-[14px] font-medium text-foreground">{titre}</p>
        {detail && (
          <p className="truncate text-xs" style={{ color: phase === "erreur" ? "var(--mb-danger)" : undefined }} title={detail}>
            <span className={phase === "erreur" ? "" : "text-muted-foreground"}>{detail}</span>
          </p>
        )}
      </div>
      <div className="flex shrink-0 items-center gap-2">
        {phase === "erreur" ? (
          <button type="button" onClick={reessayer} className="mb-chip" title="Réessayer">
            <RotateCcw className="h-3.5 w-3.5" /> Réessayer
          </button>
        ) : (
          <>
            {(phase === "parole" || phase === "attente") && (
              <button
                type="button"
                onClick={interrompre}
                aria-label="Interrompre"
                title={phase === "parole" ? "Arrêter la lecture" : "Arrêter l'agent"}
                className="flex h-9 w-9 items-center justify-center rounded-full bg-raised text-foreground"
              >
                <Square className="h-3.5 w-3.5 fill-current" />
              </button>
            )}
            <button
              type="button"
              onClick={basculerMicro}
              disabled={phase === "connexion"}
              aria-label={phase === "muet" ? "Réactiver le micro" : "Couper le micro"}
              aria-pressed={phase === "muet"}
              title={phase === "muet" ? "Réactiver le micro" : "Couper le micro"}
              className="flex h-9 w-9 items-center justify-center rounded-full bg-raised text-foreground disabled:opacity-40"
            >
              {phase === "muet" ? <MicOff className="h-4 w-4" /> : <Mic className="h-4 w-4" />}
            </button>
          </>
        )}
        <button
          type="button"
          onClick={raccrocher}
          aria-label="Raccrocher"
          title="Raccrocher"
          className="flex h-9 items-center gap-1.5 rounded-full px-3 text-[13px] font-medium text-white"
          style={{ background: "var(--mb-danger)" }}
        >
          <PhoneOff className="h-4 w-4" /> Raccrocher
        </button>
      </div>
    </div>
  );
}
