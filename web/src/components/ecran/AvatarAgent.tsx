/** Le visage de l'agent : sa photo (ou ses initiales sur l'or Mbiling), avec un halo qui respire quand il travaille. */
import { useState } from "react";

import { initiales } from "@/lib/ecran-scene";
import { cn } from "@/lib/utils";

export function AvatarAgent({
  nom,
  photo,
  taille = 44,
  auTravail = false,
}: { nom: string; photo: string | null; taille?: number; auTravail?: boolean }) {
  const [photoCassee, setPhotoCassee] = useState(false);
  return (
    <span className={cn("mb-ecran-avatar", auTravail && "mb-ecran-avatar-actif")} style={{ width: taille, height: taille }}>
      {photo && !photoCassee ? (
        <img src={photo} alt="" className="h-full w-full rounded-full object-cover" onError={() => setPhotoCassee(true)} />
      ) : (
        <span className="mb-ecran-initiales" style={{ fontSize: Math.round(taille * 0.38) }} aria-hidden>
          {initiales(nom)}
        </span>
      )}
      {auTravail && <span className="mb-ecran-presence" aria-hidden />}
    </span>
  );
}
