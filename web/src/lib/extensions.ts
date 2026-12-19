/**
 * Extensions d'un espace Mbiling (voix hors ligne, réunions Google Meet…) : quand une fonction a
 * besoin d'une extension absente, le moteur la note au lieu de l'installer en silence, et Mbiling Web
 * propose de l'installer. Noms, explications et gratuité viennent de Management (Cellules → Extensions).
 */
import { fetchJSON } from "@/lib/api";

export type EtatExtension =
  | "installee"
  | "installation"
  | "echec"
  | "demandee"
  | "refusee"
  | "bloquee"
  | "hors_plan"
  | "disponible";

export interface Extension {
  id: string;
  libelle: string;
  description: string;
  gratuit: boolean;
  etat: EtatExtension;
  erreur?: string;
}

export interface ListeExtensions {
  actif: boolean;
  extensions: Extension[];
}

const poster = <T,>(url: string) => fetchJSON<T>(url, { method: "POST" });

export const apiExtensions = {
  liste: () => fetchJSON<ListeExtensions>("/api/extensions"),
  installer: (id: string) =>
    poster<Extension>(`/api/extensions/${encodeURIComponent(id)}/installer`),
  refuser: (id: string) =>
    poster<Extension>(`/api/extensions/${encodeURIComponent(id)}/refuser`),
};
