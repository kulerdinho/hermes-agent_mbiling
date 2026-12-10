/**
 * Mbiling: one read of "what the system is doing", shared by the top bar (agents,
 * notifications) and the home dashboard. Every source is optional: a failing endpoint
 * leaves its slice empty instead of breaking the page (the existing pages still show
 * the detailed error).
 */
import { useCallback, useEffect, useState } from "react";

import { api, fetchJSON } from "@/lib/api";
import type { CronJob, PairingResponse, ProfileInfo, SessionInfo, StatusResponse } from "@/lib/api";

export interface TacheKanban {
  id: string | number;
  title: string;
  assignee?: string | null;
  status: string;
  priority?: number | string | null;
}

export interface ColonneKanban {
  name: string;
  tasks: TacheKanban[];
}

export type Gravite = "urgent" | "alerte" | "info";

export interface Notification {
  id: string;
  gravite: Gravite;
  titre: string;
  detail: string;
  lien: string;
}

export interface Activite {
  statut: StatusResponse | null;
  conversations: SessionInfo[];
  planifiees: CronJob[];
  kanban: ColonneKanban[] | null;
  profils: ProfileInfo[];
  appairage: PairingResponse | null;
  notifications: Notification[];
  charge: boolean;
}

const VIDE: Activite = {
  statut: null,
  conversations: [],
  planifiees: [],
  kanban: null,
  profils: [],
  appairage: null,
  notifications: [],
  charge: true,
};

async function sansErreur<T>(promesse: Promise<T>): Promise<T | null> {
  try {
    return await promesse;
  } catch {
    return null;
  }
}

/** Notifications derived from the system state: what needs the user, most urgent first. */
export function deduireNotifications(a: Omit<Activite, "notifications" | "charge">): Notification[] {
  const liste: Notification[] = [];
  if (a.statut && a.statut.gateway_running === false) {
    liste.push({
      id: "passerelle",
      gravite: "urgent",
      titre: "Passerelle arrêtée",
      detail: "Les messageries et les tâches planifiées sont en pause.",
      lien: "/channels",
    });
  }
  const enAttente = a.appairage?.pending?.length ?? 0;
  if (enAttente > 0) {
    liste.push({
      id: "appairage",
      gravite: "alerte",
      titre: enAttente > 1 ? `${enAttente} appareils demandent l'accès` : "Un appareil demande l'accès",
      detail: "Approuvez ou refusez la demande d'appairage.",
      lien: "/pairing",
    });
  }
  for (const job of a.planifiees) {
    const statut = String((job as { last_status?: string | null }).last_status ?? "").toLowerCase();
    if (statut && !["ok", "success", "succeeded", "completed", "done"].includes(statut)) {
      liste.push({
        id: `cron-${job.id}`,
        gravite: "alerte",
        titre: `Tâche planifiée en échec : ${job.name || job.id}`,
        detail: String((job as { last_error?: string | null }).last_error ?? "Voir le détail de la tâche."),
        lien: "/cron",
      });
    }
  }
  const bloquees = a.kanban?.find((c) => c.name === "blocked")?.tasks ?? [];
  for (const t of bloquees.slice(0, 5)) {
    liste.push({
      id: `kanban-${t.id}`,
      gravite: "alerte",
      titre: `Tâche bloquée : ${t.title}`,
      detail: t.assignee ? `Assignée à ${t.assignee}` : "Sans agent assigné",
      lien: "/kanban",
    });
  }
  const ordre: Record<Gravite, number> = { urgent: 0, alerte: 1, info: 2 };
  return liste.sort((x, y) => ordre[x.gravite] - ordre[y.gravite]);
}

/** Polls the system activity (default every 20 s). */
export function useActivite(intervalleMs = 20_000): Activite & { recharger: () => void } {
  const [etat, setEtat] = useState<Activite>(VIDE);

  const charger = useCallback(async () => {
    const [statut, sessions, planifiees, kanban, profils, appairage] = await Promise.all([
      sansErreur(api.getStatus()),
      sansErreur(api.getSessions(8, 0, undefined, "recent")),
      sansErreur(api.getCronJobs()),
      sansErreur(fetchJSON<{ columns: ColonneKanban[] }>("/api/plugins/kanban/board")),
      sansErreur(api.getProfiles()),
      sansErreur(api.getPairing()),
    ]);
    const base = {
      statut,
      conversations: sessions?.sessions ?? [],
      planifiees: planifiees ?? [],
      kanban: kanban?.columns ?? null,
      profils: profils?.profiles ?? [],
      appairage,
    };
    setEtat({ ...base, notifications: deduireNotifications(base), charge: false });
  }, []);

  useEffect(() => {
    void charger();
    const minuteur = window.setInterval(() => void charger(), intervalleMs);
    return () => window.clearInterval(minuteur);
  }, [charger, intervalleMs]);

  return { ...etat, recharger: () => void charger() };
}

/** "il y a 5 min" style relative time, from unix seconds or an ISO string. */
export function ilYa(quand: number | string | null | undefined): string {
  if (quand == null || quand === "") return "";
  const ms = typeof quand === "number" ? (quand < 1e12 ? quand * 1000 : quand) : Date.parse(quand);
  if (!Number.isFinite(ms)) return "";
  const s = Math.round((Date.now() - ms) / 1000);
  const futur = s < 0;
  const a = Math.abs(s);
  const texte =
    a < 60 ? "quelques secondes" : a < 3600 ? `${Math.round(a / 60)} min` : a < 86400 ? `${Math.round(a / 3600)} h` : `${Math.round(a / 86400)} j`;
  return futur ? `dans ${texte}` : `il y a ${texte}`;
}
