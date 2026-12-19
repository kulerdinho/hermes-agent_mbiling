/**
 * Premiers pas d'un espace Mbiling (lot 2) : appels du parcours `/accueil` et petit état partagé
 * avec la garde de l'application (tant que l'accueil n'est pas fait, on y reste).
 *
 * Tout ce qui est métier (textes, agent proposé, modèles, fournisseurs, consigne de l'entretien)
 * vient du réglage de Management, servi par `GET /api/accueil`.
 */
import { useSyncExternalStore } from "react";

import { MBILING_BASE_PATH, fetchJSON } from "@/lib/api";

export interface ModeleMbiling {
  id: string;
  libelle: string;
  description?: string;
}

export type IdFournisseur = "openai" | "anthropic" | "qwen" | "deepseek";
export type ModeConnexion = "abonnement" | "api";

export interface ReglageAccueil {
  actif: boolean;
  autre_api: boolean;
  textes: Record<string, string>;
  agent: { nom: string; role: string; roles: string[]; instructions: string };
  modeles_mbiling: ModeleMbiling[];
  fournisseurs: Array<{ id: IdFournisseur; modes: ModeConnexion[] }>;
  entretien: { questions: number | string; consigne: string };
  mise_en_place: { creer_taches: boolean };
  rappel_agent?: { actif: boolean };
}

export interface EtatAccueil {
  actif: boolean;
  fait: boolean;
  /** Étape atteinte, gardée par l'espace : un autre navigateur du même compte reprend là. */
  etape?: number;
  reglages?: ReglageAccueil;
  agent?: { nom: string; role: string; photo: boolean };
  /** Après l'accueil : rappeler de compléter l'agent principal (jusqu'à l'ouverture de sa fiche). */
  rappel?: boolean;
}

export interface FicheAgent {
  agent: string;
  nom: string;
  role: string;
  instructions: string;
  photo: boolean;
}

export interface ReponseCerveau {
  ok: boolean;
  applique?: boolean;
  modeles?: string[];
  adresse?: string;
  message?: string;
}

export interface Mission {
  mission: string;
  taches: Array<{ titre: string }>;
  agents: Array<{ nom: string; role: string }>;
}

const json = (corps: unknown): RequestInit => ({
  method: "POST",
  headers: { "Content-Type": "application/json" },
  body: JSON.stringify(corps),
});

export const accueilApi = {
  etat: () => fetchJSON<EtatAccueil>("/api/accueil"),
  agent: (corps: { nom: string; role: string; instructions: string }) =>
    fetchJSON<{ ok: boolean }>("/api/accueil/agent", json(corps)),
  poserPhoto: (image: string, agent = "default") =>
    fetchJSON<{ ok: boolean }>(`/api/profiles/${encodeURIComponent(agent)}/photo`, {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ image }),
    }),
  retirerPhoto: (agent = "default") =>
    fetchJSON<{ ok: boolean }>(`/api/profiles/${encodeURIComponent(agent)}/photo`, { method: "DELETE" }),
  cerveau: (corps: Record<string, string>) => fetchJSON<ReponseCerveau>("/api/accueil/cerveau", json(corps)),
  noterEtape: (etape: number) => fetchJSON<{ ok: boolean; etape: number }>("/api/accueil/etape", json({ etape })),
  rappelVu: () => fetchJSON<{ ok: boolean }>("/api/accueil/rappel-vu", json({})),
  fiche: (agent: string) => fetchJSON<FicheAgent>(`/api/profiles/${encodeURIComponent(agent)}/fiche`),
  ecrireFiche: (agent: string, corps: { nom: string; role: string; instructions: string }) =>
    fetchJSON<FicheAgent>(`/api/profiles/${encodeURIComponent(agent)}/fiche`, {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(corps),
    }),
  terminer: (corps: { passe?: boolean; organisation?: string; mission?: string; taches?: Mission["taches"]; agents?: Mission["agents"] }) =>
    fetchJSON<{ ok: boolean; taches: string[] }>("/api/accueil/terminer", json(corps)),
};

/** Adresse de la photo d'un agent (avec un repère qui force le rechargement après un changement). */
export function adressePhoto(agent = "default", repere = 0): string {
  return `${MBILING_BASE_PATH}/api/profiles/${encodeURIComponent(agent)}/photo${repere ? `?v=${repere}` : ""}`;
}

const PHOTO_COTE = 320;

/** Réduit l'image choisie (carré de 320 px, JPEG) avant l'envoi : rapide et léger. */
export function reduirePhoto(fichier: File): Promise<string> {
  return new Promise((resoudre, rejeter) => {
    if (!/^image\/(png|jpeg|webp)$/.test(fichier.type)) {
      rejeter(new Error("Choisissez une image PNG, JPEG ou WebP."));
      return;
    }
    const url = URL.createObjectURL(fichier);
    const img = new Image();
    img.onload = () => {
      URL.revokeObjectURL(url);
      const cote = Math.min(img.width, img.height);
      const toile = document.createElement("canvas");
      toile.width = toile.height = PHOTO_COTE;
      const ctx = toile.getContext("2d");
      if (!ctx) {
        rejeter(new Error("Image illisible."));
        return;
      }
      ctx.drawImage(img, (img.width - cote) / 2, (img.height - cote) / 2, cote, cote, 0, 0, PHOTO_COTE, PHOTO_COTE);
      resoudre(toile.toDataURL("image/jpeg", 0.88));
    };
    img.onerror = () => {
      URL.revokeObjectURL(url);
      rejeter(new Error("Image illisible."));
    };
    img.src = url;
  });
}

/** Organisation du compte connecté (service de l'orchestrateur, hors de la cellule). */
export async function lireOrganisation(): Promise<{ nom: string; utilisateur: string } | null> {
  try {
    const rep = await fetch("/mbiling/compte", { credentials: "include", headers: { Accept: "application/json" } });
    if (!rep.ok) return null;
    const c = (await rep.json()) as { nom?: string; organisation?: { nom?: string } };
    return { nom: c.organisation?.nom ?? "", utilisateur: c.nom ?? "" };
  } catch {
    return null;
  }
}

export async function nommerOrganisation(nom: string): Promise<string> {
  const rep = await fetch("/mbiling/organisation", {
    method: "POST",
    credentials: "include",
    headers: { "Content-Type": "application/json", Accept: "application/json" },
    body: JSON.stringify({ nom }),
  });
  const corps = (await rep.json().catch(() => ({}))) as { nom?: string; erreur?: string };
  if (!rep.ok) throw new Error(corps.erreur || `Le nom n'a pas pu être enregistré (HTTP ${rep.status}).`);
  return corps.nom ?? nom;
}

/** Remplace {organisation}, {agent}, {role}, {utilisateur}, {questions} dans un texte du réglage. */
export function remplir(texte: string, valeurs: Record<string, string | number>): string {
  return texte.replace(/\{(\w+)\}/g, (tout, cle: string) => (cle in valeurs ? String(valeurs[cle]) : tout));
}

const BLOC_MISSION = /```mission\s*([\s\S]*?)(```|$)/;

/**
 * Sépare le texte montré à l'utilisateur du bloc ```mission``` que l'agent ajoute en fin d'entretien.
 * `mission` vaut `null` tant que le bloc est absent, incomplet ou illisible.
 */
export function lireMission(texte: string): { visible: string; mission: Mission | null } {
  const trouve = BLOC_MISSION.exec(texte);
  if (!trouve) return { visible: texte, mission: null };
  const visible = texte.slice(0, trouve.index).trim();
  if (trouve[2] !== "```") return { visible, mission: null };
  try {
    const brut = JSON.parse(trouve[1].trim()) as Partial<Mission>;
    if (typeof brut.mission !== "string" || !brut.mission.trim()) return { visible, mission: null };
    const taches = (Array.isArray(brut.taches) ? brut.taches : [])
      .filter((t): t is { titre: string } => !!t && typeof (t as { titre?: unknown }).titre === "string")
      .map((t) => ({ titre: t.titre.trim().slice(0, 200) }))
      .filter((t) => t.titre)
      .slice(0, 5);
    const agents = (Array.isArray(brut.agents) ? brut.agents : [])
      .filter((a): a is { nom: string; role: string } => !!a && typeof (a as { nom?: unknown }).nom === "string")
      .map((a) => ({ nom: a.nom.trim().slice(0, 64), role: String(a.role ?? "").trim().slice(0, 200) }))
      .filter((a) => a.nom)
      .slice(0, 5);
    return { visible, mission: { mission: brut.mission.trim().slice(0, 1000), taches, agents } };
  } catch {
    return { visible, mission: null };
  }
}

// --- Brouillon (rien de secret : jamais de clé) ---------------------------------------------------------

const CLE_BROUILLON = "mbiling.accueil.brouillon";

export interface Brouillon {
  etape?: number;
  organisation?: string;
  nom?: string;
  role?: string;
  instructions?: string;
}

export function lireBrouillon(): Brouillon {
  try {
    const brut = window.localStorage.getItem(CLE_BROUILLON);
    return brut ? (JSON.parse(brut) as Brouillon) : {};
  } catch {
    return {};
  }
}

export function ecrireBrouillon(b: Brouillon): void {
  try {
    window.localStorage.setItem(CLE_BROUILLON, JSON.stringify(b));
  } catch {
    /* stockage plein ou interdit : le brouillon n'est qu'un confort */
  }
}

export function oublierBrouillon(): void {
  try {
    window.localStorage.removeItem(CLE_BROUILLON);
  } catch {
    /* rien */
  }
}

// --- État partagé avec la garde de l'application ------------------------------------------------------

export type EtatGarde = {
  charge: boolean;
  actif: boolean;
  fait: boolean;
  /** Rappel « complétez votre agent principal » à faire clignoter sur le tableau de bord. */
  rappel: boolean;
  textes: Record<string, string>;
  agent: string;
};
let garde: EtatGarde = { charge: false, actif: false, fait: true, rappel: false, textes: {}, agent: "" };
let demande: Promise<void> | null = null;
const abonnes = new Set<() => void>();

function publier(suite: EtatGarde) {
  garde = suite;
  abonnes.forEach((f) => f());
}

export function chargerGarde(): Promise<void> {
  if (!demande) {
    demande = accueilApi
      .etat()
      .then((e) =>
        publier({
          charge: true,
          actif: !!e.actif,
          fait: !!e.fait,
          rappel: !!e.rappel,
          textes: e.reglages?.textes ?? {},
          agent: e.agent?.nom ?? "",
        }),
      )
      .catch(() => publier({ charge: true, actif: false, fait: true, rappel: false, textes: {}, agent: "" }));
  }
  return demande;
}

/** Appelé à la fin du parcours : la garde laisse passer vers le tableau de bord. */
export function marquerAccueilFait(): void {
  publier({ ...garde, charge: true, fait: true });
  // Relit l'état : le rappel « complétez votre agent » commence maintenant.
  demande = null;
  void chargerGarde();
}

/** La fiche de l'agent principal a été ouverte : le rappel s'arrête (ici et sur le serveur). */
export function marquerRappelVu(): void {
  if (!garde.rappel) return;
  publier({ ...garde, rappel: false });
  void accueilApi.rappelVu().catch(() => undefined);
}

export function useGardeAccueil(): EtatGarde {
  return useSyncExternalStore(
    (f) => {
      abonnes.add(f);
      void chargerGarde();
      return () => abonnes.delete(f);
    },
    () => garde,
    () => garde,
  );
}
