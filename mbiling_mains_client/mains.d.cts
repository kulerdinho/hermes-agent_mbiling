// Types of mains.cjs, for Mbiling Desktop (TypeScript) which embeds it.

export interface MainsConfig {
  relais_url: string
  jeton_env?: string
  bash?: string | null
  marge_timeout_s: number
  /** En dessous de cet espace libre (Mo), les commandes sont refusées avec un message clair (0 : pas de contrôle). */
  disque_min_mo?: number
  reconnexion: { delai_initial_ms: number; delai_max_ms: number }
  politique?: { dossiers_autorises?: string[]; interdits?: string[]; sites_interdits?: string[] }
  /** Lot 6 : navigateur du PC piloté par l'agent (tunnel CDP). */
  navigateur?: NavigateurConfig
}

export interface NavigateurConfig {
  actif?: boolean
  /** « edge » ou « chrome » : celui essayé en premier. */
  prefere?: string
  /** Chemin explicite du navigateur (sinon Edge ou Chrome trouvés sur le PC). */
  chemin?: string | null
  /** Profil réservé à Mbiling, séparé du profil personnel de l'utilisateur. */
  profil?: string | null
  delai_lancement_s?: number
  arguments?: string[]
}

export interface MainsEtat {
  connecte: boolean
  appareil: string | null
  raison: string | null
}

export interface MainsOptions {
  journal?: (...elements: unknown[]) => void
  jeton?: string
  bashEmbarques?: string[]
  /** python.exe livrés avec l'application : « python3 » et « python » y mènent dans bash. */
  pythonEmbarques?: string[]
  surEtat?: (etat: MainsEtat) => void
  WebSocket?: unknown
}

export function demarrer(config: MainsConfig, options?: MainsOptions): { arreter(): void }
export function trouverBash(config: { bash?: string | null }, autres?: string[]): string
/** Chemin du navigateur qui sera lancé (Edge ou Chrome) ; lève une erreur si aucun n'est trouvé. */
export function trouverNavigateur(config: { chemin?: string | null; prefere?: string }): string
export function versCheminBash(chemin: string): string
export function preparerPython(candidats: string[], dossierBin: string): string | null
export function espaceLibreMo(dossier: string): number | null
export function avecPath(env: Record<string, string | undefined>, dossier: string | null): Record<string, string | undefined>
