import type { StatusResponse } from "@/lib/api";
import { ApiError } from "@/lib/api-error";

/** Profiles a gateway restart would blip when the managed profile is carried by the shared
 *  multiplexer (default first). `null` for a standalone gateway or an older backend without
 *  `gateway_shared_with`; those keep the plain restart copy. */
export function sharedGatewayProfiles(
  status: Pick<StatusResponse, "gateway_shared_with"> | null | undefined,
): string[] | null {
  const shared = status?.gateway_shared_with;
  if (!Array.isArray(shared)) return null;
  const names = [...new Set(shared.map((n) => String(n).trim()).filter(Boolean))];
  if (names.length < 2) return null;
  return names.sort((a, b) =>
    a === "default" ? -1 : b === "default" ? 1 : a.localeCompare(b),
  );
}

export function sharedGatewayRestartDescription(profiles: string[]): string {
  return `Tous les bots de cet appareil se reconnectent : ${profiles.join(", ")}`;
}

export function sharedGatewayRestartedMessage(count: number): string {
  return `Passerelle partagée redémarrée (${count} ${count === 1 ? "bot" : "bots"})`;
}

/** Raw `gateway_state` values (gateway/status.py) → what they mean for the user. */
const GATEWAY_STATE_COPY: Record<string, string> = {
  running: "En marche : les messageries sont en ligne",
  starting: "Démarrage en cours",
  degraded: "En marche, mais certaines messageries sont hors ligne : voir les journaux",
  stopped: "Arrêtée : les messageries sont hors ligne",
  startup_failed: "Échec du démarrage : voir les journaux",
};

/** A `degraded` record of a dead process is a watchdog exit, not a live gateway with channels down. */
const GATEWAY_EXITED_DEGRADED_COPY = "Arrêtée : la surveillance a coupé une passerelle bloquée. Voir les journaux";

/** Plain description of the gateway's state; null/unknown falls back to running/stopped. */
export function gatewayStateDescription(
  state: string | null | undefined,
  running: boolean | undefined,
): string {
  if (state === "degraded" && running === false) return GATEWAY_EXITED_DEGRADED_COPY;
  if (state && GATEWAY_STATE_COPY[state]) return GATEWAY_STATE_COPY[state];
  return running ? GATEWAY_STATE_COPY.running : GATEWAY_STATE_COPY.stopped;
}

/** True when the state points at Logs as the next step. */
export function gatewayStateNeedsLogs(state: string | null | undefined): boolean {
  return state === "startup_failed" || state === "degraded";
}

const GATEWAY_VERB_COPY: Record<"start" | "stop" | "restart", string> = {
  start: "La passerelle n'a pas pu démarrer",
  stop: "La passerelle n'a pas pu s'arrêter",
  restart: "La passerelle n'a pas pu redémarrer",
};

/** Toast for a failed Start/Stop/Restart: lead with the outcome, then the detail, then the fix.
 *  `error` (the caught value) decides whether the Logs pointer makes sense: when the dashboard
 *  itself is unreachable (ApiError.status 0) the Logs page cannot load either, so it is omitted. */
export function gatewayActionFailedMessage(
  verb: "start" | "stop" | "restart",
  detail: string,
  error?: unknown,
): string {
  const trimmed = detail.trim().replace(/\.+$/, "");
  const ended = /[!?]$/.test(trimmed);
  const head = trimmed
    ? `${GATEWAY_VERB_COPY[verb]}: ${trimmed}${ended ? "" : "."}`
    : `${GATEWAY_VERB_COPY[verb]}.`;
  const unreachable = error instanceof ApiError && error.status === 0;
  return unreachable ? head : `${head} Open Logs for details.`;
}

/** A 409 on gateway start/stop for a served profile carries the multiplexer explanation in
 *  `detail`, which `fetchJSON` already lifts into `ApiError.message`. Return it, else null. */
export function servedProfileRefusal(error: unknown): string | null {
  if (error instanceof ApiError) {
    return error.status === 409 ? error.message : null;
  }
  // Pre-ApiError shape (`"409: {...}"`) from callers that still hand-roll fetch.
  const text = error instanceof Error ? error.message : String(error ?? "");
  if (!text.startsWith("409")) return null;
  const detail = text.match(/"detail"\s*:\s*"([^"]+)"/)?.[1];
  return detail ?? text.replace(/^409:\s*/, "");
}
