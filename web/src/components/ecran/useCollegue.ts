/**
 * L'agent qui travaille à l'écran : sa fiche (nom, rôle, photo), son récit en direct et la lecture des
 * gestes un par un, au rythme d'une personne.
 */
import { useEffect, useState } from "react";

import { adressePhoto } from "@/lib/accueil";
import { fetchJSON } from "@/lib/api";
import { ROUTE_ACTIVITE } from "@/lib/ecran-activite";
import { delaiGeste, type Geste, lireRecit, prochainAJouer, type Recit, RECIT_VIDE } from "@mbiling/shared";

const RYTHME_RECIT_MS = 1_500;

export interface Collegue {
  nom: string;
  role: string;
  photo: string | null;
}

/** Qui est l'agent à l'écran : servi avec l'activité ; sans fiche (cellule plus ancienne), « Votre agent ». */
export function collegue(recit: Recit): Collegue {
  const agent = recit.agent;
  const profil = recit.profil || "default";
  return {
    nom: agent?.nom || "Votre agent",
    role: agent?.role || "",
    photo: agent?.photo ? adressePhoto(profil) : null,
  };
}

export function useRecit(enDirect: boolean): { recit: Recit; charge: boolean } {
  const [etat, setEtat] = useState<{ recit: Recit; charge: boolean }>({ recit: RECIT_VIDE, charge: false });
  useEffect(() => {
    if (!enDirect) return;
    let vivant = true;
    const relever = async () => {
      if (document.visibilityState !== "visible") return;
      try {
        const r = lireRecit(await fetchJSON<unknown>(ROUTE_ACTIVITE));
        if (vivant) setEtat({ recit: r, charge: true });
      } catch {
        if (vivant) setEtat((e) => ({ ...e, charge: true })); // cellule plus ancienne : l'image suffit
      }
    };
    void relever();
    const minuteur = window.setInterval(() => void relever(), RYTHME_RECIT_MS);
    return () => {
      vivant = false;
      window.clearInterval(minuteur);
    };
  }, [enDirect]);
  return etat;
}

/**
 * Rejoue les gestes reçus un par un. `joues` : ceux déjà montrés (le journal), `courant` : celui que
 * l'agent est en train de faire à l'écran. Ce qui précède l'ouverture de l'écran s'affiche d'un coup.
 */
export function useLecture(gestes: Geste[], charge: boolean): { courant: Geste | null; joues: Geste[] } {
  const [dernier, setDernier] = useState<number | null>(null);

  useEffect(() => {
    if (!charge) return;
    if (dernier === null) {
      setDernier(gestes.length ? gestes[gestes.length - 1].n : 0);
      return;
    }
    const suivant = prochainAJouer(gestes, dernier);
    if (!suivant) return;
    const enAttente = gestes.filter((g) => g.n > dernier).length;
    const minuteur = window.setTimeout(() => setDernier(suivant.n), delaiGeste(enAttente));
    return () => window.clearTimeout(minuteur);
  }, [gestes, dernier, charge]);

  const joues = dernier === null ? [] : gestes.filter((g) => g.n <= dernier);
  return { courant: joues[joues.length - 1] ?? null, joues };
}
