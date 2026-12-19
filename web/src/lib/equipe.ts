/**
 * Équipe d'agents Mbiling : organigramme (`/api/equipe`), fichiers d'un agent par clé
 * (`/api/profiles/{nom}/fichiers/{cle}`) et ses routines. Voir `mbiling_cli/web_routers/equipe.py`.
 */
import { fetchJSON } from "@/lib/api";

export type CleFichier =
  | "identite"
  | "ame"
  | "regles"
  | "outils"
  | "utilisateur"
  | "memoire"
  | "routine"
  | "demarrage"
  | "premiere_rencontre";

export interface MembreEquipe {
  agent: string;
  nom: string;
  role: string;
  responsable: string | null;
  photo: boolean;
}

export interface Equipe {
  principal: string;
  agents: MembreEquipe[];
  proposes: Array<{ nom: string; role?: string }>;
}

export interface ResumeFichier {
  cle: CleFichier;
  fichier: string;
  titre: string;
  taille: number;
  limite: number;
  modifie_le: number | null;
  modele: boolean;
}

export interface Fichier extends ResumeFichier {
  contenu: string;
}

export interface Routines {
  routine: { actif: boolean; frequence: string };
  demarrage: { actif: boolean };
  premiere_rencontre: { faite: boolean };
  frequences?: Array<{ programme: string; libelle: string }>;
}

/** Séparateur des entrées de USER.md / MEMORY.md (outil mémoire du moteur). */
export const SEPARATEUR_MEMOIRE = "\n§\n";

const json = (corps: unknown, method = "PUT"): RequestInit => ({
  method,
  headers: { "Content-Type": "application/json" },
  body: JSON.stringify(corps),
});

const chemin = (agent: string) => `/api/profiles/${encodeURIComponent(agent)}`;

export const equipeApi = {
  equipe: () => fetchJSON<Equipe>("/api/equipe"),
  creerAgent: (corps: { nom: string; role: string; responsable?: string | null }) =>
    fetchJSON<{ ok: boolean; agent: string; fichiers: CleFichier[] }>("/api/equipe/agents", json(corps, "POST")),
  rattacher: (agent: string, responsable: string | null) =>
    fetchJSON<{ ok: boolean; responsable: string | null }>(`${chemin(agent)}/rattachement`, json({ responsable })),
  fichiers: (agent: string) => fetchJSON<{ agent: string; fichiers: ResumeFichier[] }>(`${chemin(agent)}/fichiers`),
  fichier: (agent: string, cle: CleFichier) => fetchJSON<Fichier>(`${chemin(agent)}/fichiers/${cle}`),
  ecrire: (agent: string, cle: CleFichier, contenu: string) =>
    fetchJSON<Fichier>(`${chemin(agent)}/fichiers/${cle}`, json({ contenu })),
  modele: (agent: string, cle: CleFichier) =>
    fetchJSON<{ cle: CleFichier; contenu: string }>(`${chemin(agent)}/fichiers/${cle}/modele`),
  routines: (agent: string) => fetchJSON<Routines>(`${chemin(agent)}/routines`),
  poserRoutines: (
    agent: string,
    choix: { routine?: { actif?: boolean; frequence?: string }; demarrage?: { actif?: boolean } },
  ) => fetchJSON<Routines>(`${chemin(agent)}/routines`, json(choix)),
  rejouerPremiereRencontre: (agent: string) =>
    fetchJSON<{ ok: boolean }>(`${chemin(agent)}/premiere-rencontre/rejouer`, json({}, "POST")),
};

/** Arbre de l'organigramme : enfants par responsable (`null` = l'utilisateur). */
export function enfantsParResponsable(agents: MembreEquipe[]): Map<string | null, MembreEquipe[]> {
  const carte = new Map<string | null, MembreEquipe[]>();
  for (const a of agents) {
    const liste = carte.get(a.responsable) ?? [];
    liste.push(a);
    carte.set(a.responsable, liste);
  }
  return carte;
}

/** Ce qui manque pour qu'un agent soit « complet » (anneau de la page de l'agent). */
export function completude(
  fichiers: ResumeFichier[],
  extra: { photo: boolean; role: boolean; routine: boolean },
): { pourcent: number; manques: Array<{ libelle: string; onglet: string }>; faits: string[] } {
  const rempli = (cle: CleFichier) => (fichiers.find((f) => f.cle === cle)?.taille ?? 0) > 0;
  const points: Array<[boolean, string, string]> = [
    [extra.photo && extra.role, "Photo, nom et rôle", "qui"],
    [rempli("ame"), "Personnalité", "qui"],
    [rempli("identite"), "Identité", "qui"],
    [rempli("regles"), "Règles de travail", "qui"],
    [rempli("utilisateur"), "Ce qu'il sait de vous", "sait"],
    [extra.routine, "Routine régulière", "routines"],
  ];
  const faits = points.filter(([ok]) => ok).map(([, l]) => l);
  const manques = points.filter(([ok]) => !ok).map(([, libelle, onglet]) => ({ libelle, onglet }));
  return { pourcent: Math.round((faits.length / points.length) * 100), manques, faits };
}
