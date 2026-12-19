/**
 * L'écran de l'agent comme un collègue au travail : qui agit, ce qu'il raconte de chaque geste
 * (« J'ouvre mbiling.com », « J'écris « … » », « Je clique ») et où placer son curseur sur l'image.
 *
 * Données : `GET /api/plugins/mbiling_mains/ecran/activite` (récit, voir plugins/mbiling_mains/recit.py)
 * et `GET …/ecran/{onglet}/scene` (image, taille de la vue, champ qui a le focus).
 * Partagé par Mbiling Web et Mbiling Desktop : une seule façon de lire le récit et de placer le curseur.
 */

export type GenreGeste =
  | 'ouvrir' | 'ecrire' | 'cliquer' | 'defiler' | 'touche' | 'lire' | 'regarder' | 'reperer' | 'attendre' | 'agir'

export interface Geste {
  n: number
  t: number
  genre: GenreGeste
  texte: string
  valeur?: string
  x?: number
  y?: number
  adresse?: string
  etat: 'en_cours' | 'fait' | 'echec'
}

/** Qui est l'agent à l'écran (fiche de l'agent, servie avec l'activité). */
export interface AgentEcran {
  nom: string
  role: string
  photo: boolean
}

export interface Recit {
  actif: boolean
  debut: number | null
  profil: string
  agent: AgentEcran | null
  gestes: Geste[]
}

export const RECIT_VIDE: Recit = { actif: false, debut: null, profil: '', agent: null, gestes: [] }

const GENRES = new Set<GenreGeste>(['ouvrir', 'ecrire', 'cliquer', 'defiler', 'touche', 'lire', 'regarder', 'reperer', 'attendre', 'agir'])

function nombre(v: unknown): number | undefined {
  return typeof v === 'number' && Number.isFinite(v) ? v : undefined
}

export function lireRecit(corps: unknown): Recit {
  if (!corps || typeof corps !== 'object') return RECIT_VIDE
  const brut = corps as Record<string, unknown>
  const gestes: Geste[] = []
  for (const g of Array.isArray(brut.gestes) ? brut.gestes : []) {
    if (!g || typeof g !== 'object') continue
    const o = g as Record<string, unknown>
    const n = nombre(o.n)
    if (n === undefined || typeof o.texte !== 'string') continue
    gestes.push({
      n,
      t: nombre(o.t) ?? 0,
      genre: GENRES.has(o.genre as GenreGeste) ? (o.genre as GenreGeste) : 'agir',
      texte: o.texte,
      valeur: typeof o.valeur === 'string' ? o.valeur : undefined,
      x: nombre(o.x),
      y: nombre(o.y),
      adresse: typeof o.adresse === 'string' ? o.adresse : undefined,
      etat: o.etat === 'fait' || o.etat === 'echec' ? o.etat : 'en_cours',
    })
  }
  const a = brut.agent as Record<string, unknown> | null | undefined
  return {
    actif: brut.actif === true && brut.vue !== false,
    debut: nombre(brut.debut) ?? null,
    profil: typeof brut.profil === 'string' ? brut.profil : '',
    agent: a && typeof a === 'object'
      ? { nom: typeof a.nom === 'string' ? a.nom : '', role: typeof a.role === 'string' ? a.role : '', photo: a.photo === true }
      : null,
    gestes,
  }
}

export interface Champ {
  x: number
  y: number
  l: number
  h: number
  secret?: boolean
}

export interface Scene {
  image: string
  largeur: number | null
  hauteur: number | null
  champ: Champ | null
}

export function lireScene(corps: unknown): Scene | null {
  if (!corps || typeof corps !== 'object') return null
  const brut = corps as Record<string, unknown>
  if (typeof brut.image !== 'string' || !brut.image) return null
  const c = brut.champ as Record<string, unknown> | null | undefined
  const champ = c && typeof c === 'object' && [c.x, c.y, c.l, c.h].every((v) => nombre(v) !== undefined)
    ? { x: c.x as number, y: c.y as number, l: c.l as number, h: c.h as number, secret: c.secret === true }
    : null
  return {
    image: `data:${typeof brut.type === 'string' ? brut.type : 'image/jpeg'};base64,${brut.image}`,
    largeur: nombre(brut.largeur) ?? null,
    hauteur: nombre(brut.hauteur) ?? null,
    champ,
  }
}

/** Où se trouve le curseur de l'agent : en fractions de l'image (0..1), ou sur la barre d'adresse. */
export type Position = { zone: 'page'; x: number; y: number } | { zone: 'adresse' }

const borne = (v: number) => Math.max(0.01, Math.min(0.99, v))

export function positionCurseur(geste: Geste | null, scene: Scene | null): Position | null {
  if (!geste) return null
  if (geste.genre === 'ouvrir') return { zone: 'adresse' }
  const l = scene?.largeur
  const h = scene?.hauteur
  if (geste.x !== undefined && geste.y !== undefined && l && h) {
    return { zone: 'page', x: borne(geste.x / l), y: borne(geste.y / h) }
  }
  const champ = scene?.champ
  if ((geste.genre === 'ecrire' || geste.genre === 'touche') && champ && l && h) {
    return { zone: 'page', x: borne((champ.x + Math.min(champ.l, 160) * 0.6) / l), y: borne((champ.y + champ.h * 0.7) / h) }
  }
  return null // lire, regarder, attendre… : le curseur reste où il était
}

/** Une valeur écrite ne s'affiche jamais quand le champ visé est un mot de passe. */
export function valeurVisible(geste: Geste | null, scene: Scene | null): string | null {
  if (!geste || geste.genre !== 'ecrire' || !geste.valeur) return null
  return scene?.champ?.secret ? '••••••' : geste.valeur
}

/**
 * Lecture « humaine » des gestes : un programme de l'agent en contient plusieurs d'un coup ; on les
 * rejoue un par un, au rythme d'une personne, pour que le curseur et le récit les suivent.
 * Renvoie le premier geste reçu qui n'a pas encore été joué.
 */
export function prochainAJouer(gestes: Geste[], dernierJoue: number): Geste | null {
  return gestes.find((g) => g.n > dernierJoue) ?? null
}

/** Délai avant le geste suivant : plus court quand beaucoup attendent, pour ne jamais prendre de retard. */
export function delaiGeste(enAttente: number): number {
  if (enAttente > 8) return 250
  if (enAttente > 3) return 550
  return 900
}

export function dureeTravail(debut: number | null, maintenant = Date.now() / 1000): string {
  if (!debut) return ''
  const s = Math.max(0, Math.round(maintenant - debut))
  if (s < 60) return "à l'instant"
  const m = Math.round(s / 60)
  return m < 60 ? `depuis ${m} min` : `depuis ${Math.floor(m / 60)} h ${String(m % 60).padStart(2, '0')}`
}

export function initiales(nom: string): string {
  const mots = nom.trim().split(/\s+/).filter(Boolean)
  return (mots.length > 1 ? mots[0][0] + mots[1][0] : (mots[0] ?? 'A')[0]).toUpperCase()
}
