/**
 * The composer's mic: click to speak, click again to stop; what was said is transcribed by the
 * server (the profile's STT provider) and added to the message being written, not sent.
 */
import { Loader2, Mic } from "lucide-react";
import { useEffect, useRef, useState } from "react";

import { Micro, lireReglagesVoix, messageErreurMicro, transcrire } from "@/lib/mbiling-voix";
import { cn } from "@/lib/utils";

interface Props {
  profil: string;
  desactive?: boolean;
  ajouter: (texte: string) => void;
  signalerErreur: (message: string | null) => void;
}

type Etat = "repos" | "enregistre" | "transcrit";

export function BoutonDictee({ profil, desactive, ajouter, signalerErreur }: Props) {
  const [etat, setEtat] = useState<Etat>("repos");
  const microRef = useRef<Micro | null>(null);

  useEffect(() => () => microRef.current?.fermer(), []);

  const demarrer = async () => {
    signalerErreur(null);
    let micro: Micro;
    try {
      micro = await Micro.ouvrir(await lireReglagesVoix(profil));
    } catch (e) {
      signalerErreur(messageErreurMicro(e));
      return;
    }
    microRef.current = micro;
    setEtat("enregistre");
    try {
      const audio = await micro.ecouter({ finSurSilence: false });
      micro.fermer();
      microRef.current = null;
      if (!audio) return;
      setEtat("transcrit");
      const texte = await transcrire(audio, profil);
      if (texte) ajouter(texte);
      else signalerErreur("Aucune parole n'a été reconnue. Rapprochez-vous du micro et réessayez.");
    } catch (e) {
      signalerErreur(e instanceof Error ? e.message : String(e));
    } finally {
      microRef.current?.fermer();
      microRef.current = null;
      setEtat("repos");
    }
  };

  const enregistre = etat === "enregistre";
  const titre = enregistre ? "Arrêter et transcrire" : etat === "transcrit" ? "Transcription…" : "Dicter un message";

  return (
    <button
      type="button"
      onClick={() => (enregistre ? microRef.current?.arreter() : etat === "repos" && void demarrer())}
      disabled={desactive || etat === "transcrit"}
      aria-label={titre}
      aria-pressed={enregistre}
      title={titre}
      className={cn(
        "relative flex h-9 w-9 items-center justify-center rounded-full text-muted-foreground transition-colors hover:bg-raised hover:text-foreground disabled:opacity-40",
        enregistre && "text-[var(--mb-danger)] hover:text-[var(--mb-danger)]",
      )}
    >
      {enregistre && <span className="absolute inset-1 animate-ping rounded-full bg-[var(--mb-danger)] opacity-20" />}
      {etat === "transcrit" ? <Loader2 className="h-4 w-4 animate-spin" /> : <Mic className="h-[18px] w-[18px]" />}
    </button>
  );
}
