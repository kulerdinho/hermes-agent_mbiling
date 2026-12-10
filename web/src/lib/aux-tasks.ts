import type { AuxiliaryTaskAssignment } from "./api";

export interface AuxTaskMeta {
  key: string;
  label: string;
  hint: string;
  /** Plugin task that follows this slot until it is pinned itself. */
  inheritFrom?: string;
}

// Built-in auxiliary tasks, in the order `_AUX_TASK_SLOTS`
// (mbiling_cli/web_server_config.py) serves them. Plugin-registered tasks are
// not listed here: the backend appends them to `/api/model/auxiliary` with the
// plugin's own `label`/`hint` and `auxTaskRows` folds them in after these.
export const BUILTIN_AUX_TASKS: readonly AuxTaskMeta[] = [
  { key: "vision", label: "Vision", hint: "Analyse d'images" },
  { key: "compression", label: "Compression", hint: "Résumé du contexte" },
  { key: "skills_hub", label: "Catalogue de compétences", hint: "Recherche de compétences" },
  { key: "approval", label: "Autorisations", hint: "Approbation automatique intelligente" },
  { key: "mcp", label: "MCP", hint: "Choix des outils MCP" },
  { key: "title_generation", label: "Titres", hint: "Titres des conversations" },
  { key: "review", label: "Relecture", hint: "Sous-agent /review" },
  { key: "voice_chat", label: "Discussion vocale", hint: "Réponses parlées en mode vocal" },
  { key: "triage_specifier", label: "Précision des tâches", hint: "Détaille les tâches du tableau" },
  { key: "kanban_decomposer", label: "Découpage des tâches", hint: "Découpe une tâche en sous-tâches" },
  { key: "profile_describer", label: "Description des agents", hint: "Décrit automatiquement les agents" },
  { key: "curator", label: "Curateur", hint: "Revue de l'usage des compétences" },
] as const;

/**
 * Rows the Models page renders: the built-ins, then every task the backend
 * reported that is not a built-in — plugin-registered auxiliary tasks
 * (`PluginContext.register_auxiliary_task`), labelled by the plugin. Older
 * backends never send extra rows, so this is a no-op against them; built-ins
 * stay first so the layout is stable.
 */
export function auxTaskRows(
  tasks: readonly AuxiliaryTaskAssignment[] | null | undefined,
): AuxTaskMeta[] {
  const builtin = new Set(BUILTIN_AUX_TASKS.map((t) => t.key));
  const extra = (tasks ?? [])
    .filter((entry) => !builtin.has(entry.task))
    .map((entry) => ({
      key: entry.task,
      label: entry.label || entry.task,
      hint: entry.hint || "",
      ...(entry.inherit_from ? { inheritFrom: entry.inherit_from } : {}),
    }));
  return extra.length ? [...BUILTIN_AUX_TASKS, ...extra] : [...BUILTIN_AUX_TASKS];
}

export function auxTaskLabel(
  tasks: readonly AuxiliaryTaskAssignment[] | null | undefined,
  key: string,
): string {
  return auxTaskRows(tasks).find((t) => t.key === key)?.label ?? key;
}
