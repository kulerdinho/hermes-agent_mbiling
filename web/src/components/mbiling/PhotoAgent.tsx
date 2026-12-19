/**
 * Photo d'un agent : un rond avec sa photo, ou son initiale quand il n'en a pas (comme avant).
 * Avec `modifiable`, des liens « Ajouter / Changer la photo » et « Retirer » (page Agents).
 */
import { useRef, useState } from "react";

import { accueilApi, adressePhoto, reduirePhoto } from "@/lib/accueil";

export function PhotoAgent({
  agent,
  nom,
  photo,
  taille = 36,
  modifiable = false,
  change,
}: {
  agent: string;
  nom: string;
  photo: boolean;
  taille?: number;
  modifiable?: boolean;
  change?: (photo: boolean) => void;
}) {
  const [repere, setRepere] = useState(0);
  const [erreur, setErreur] = useState("");
  const [enCours, setEnCours] = useState(false);
  const [rate, setRate] = useState(false);
  const champ = useRef<HTMLInputElement | null>(null);
  const initiale = (nom.trim()[0] ?? agent[0] ?? "A").toUpperCase();
  const montre = photo && !rate;

  const poser = async (fichier: File | undefined) => {
    if (!fichier) return;
    setErreur("");
    setEnCours(true);
    try {
      await accueilApi.poserPhoto(await reduirePhoto(fichier), agent);
      setRate(false);
      setRepere(Date.now());
      change?.(true);
    } catch (e) {
      setErreur(e instanceof Error ? e.message : String(e));
    } finally {
      setEnCours(false);
    }
  };

  const retirer = async () => {
    setErreur("");
    try {
      await accueilApi.retirerPhoto(agent);
      change?.(false);
    } catch (e) {
      setErreur(e instanceof Error ? e.message : String(e));
    }
  };

  const rond = (
    <span
      aria-hidden
      className="grid shrink-0 place-items-center overflow-hidden rounded-full font-bold"
      style={{
        width: taille,
        height: taille,
        fontSize: Math.round(taille * 0.42),
        color: "#1b160f",
        background: "radial-gradient(circle at 35% 30%, #f6d9a3, #9a6a2a)",
      }}
    >
      {montre ? (
        <img src={adressePhoto(agent, repere)} alt="" className="h-full w-full object-cover" onError={() => setRate(true)} />
      ) : (
        initiale
      )}
    </span>
  );

  if (!modifiable) return rond;
  return (
    <div className="flex items-center gap-2.5">
      {rond}
      <div className="flex flex-col items-start gap-0.5 text-xs">
        <button type="button" className="underline underline-offset-2 opacity-80 hover:opacity-100" disabled={enCours} onClick={() => champ.current?.click()}>
          {enCours ? "…" : photo ? "Changer la photo" : "Ajouter une photo"}
        </button>
        {photo && (
          <button type="button" className="underline underline-offset-2 opacity-60 hover:opacity-100" onClick={() => void retirer()}>
            Retirer
          </button>
        )}
        {erreur && <span style={{ color: "var(--mb-danger)" }}>{erreur}</span>}
      </div>
      <input
        ref={champ}
        type="file"
        accept="image/png,image/jpeg,image/webp"
        hidden
        onChange={(e) => {
          void poser(e.target.files?.[0]);
          e.target.value = "";
        }}
      />
    </div>
  );
}
