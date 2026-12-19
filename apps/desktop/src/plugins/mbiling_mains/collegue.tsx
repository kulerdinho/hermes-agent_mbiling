/**
 * L'agent qui travaille à l'écran, côté Desktop : son visage, ce qu'il raconte de chaque geste, son curseur à
 * son nom dans la fenêtre du navigateur. Même logique que Mbiling Web (lecture du récit, placement du curseur :
 * `@mbiling/shared`, ecran-scene.ts) ; les données arrivent en JSON par la porte REST du plugin.
 */

import { cn } from '@mbiling/plugin-sdk'
import {
  delaiGeste,
  type GenreGeste,
  type Geste,
  initiales,
  lireRecit,
  positionCurseur,
  prochainAJouer,
  type Recit,
  RECIT_VIDE,
  type Scene,
  valeurVisible
} from '@mbiling/shared'
import { Check, Cloud, Globe, Keyboard, Loader2, Lock, Monitor, MousePointerClick, MoveVertical, ScanEye, TriangleAlert } from 'lucide-react'
import { type KeyboardEvent, type MouseEvent, useEffect, useState, type WheelEvent } from 'react'

import type { MainsText } from './i18n'

type Rest = <T>(path: string) => Promise<T>

export const RYTHME_RECIT_MS = 1_500

/** Le récit en direct (`/ecran/activite`) ; `charge` : la première réponse est arrivée. */
export function useRecit(rest: Rest, enDirect: boolean): { charge: boolean; recit: Recit } {
  const [etat, setEtat] = useState<{ charge: boolean; recit: Recit }>({ charge: false, recit: RECIT_VIDE })

  useEffect(() => {
    if (!enDirect) {
      return
    }

    let vivant = true

    const relever = async () => {
      if (document.visibilityState !== 'visible') {
        return
      }

      try {
        const r = lireRecit(await rest<unknown>('/ecran/activite'))

        if (vivant) {
          setEtat({ charge: true, recit: r })
        }
      } catch {
        if (vivant) {
          setEtat(e => ({ ...e, charge: true })) // cellule plus ancienne : l'image suffit
        }
      }
    }

    void relever()
    const minuteur = window.setInterval(() => void relever(), RYTHME_RECIT_MS)

    return () => {
      vivant = false
      window.clearInterval(minuteur)
    }
  }, [enDirect, rest])

  return etat
}

/** Rejoue les gestes un par un, au rythme d'une personne ; ce qui précède l'ouverture s'affiche d'un coup. */
export function useLecture(gestes: Geste[], charge: boolean): { courant: Geste | null; joues: Geste[] } {
  const [dernier, setDernier] = useState<null | number>(null)

  useEffect(() => {
    if (!charge) {
      return
    }

    if (dernier === null) {
      setDernier(gestes.length ? gestes[gestes.length - 1].n : 0)

      return
    }

    const suivant = prochainAJouer(gestes, dernier)

    if (!suivant) {
      return
    }

    const enAttente = gestes.filter(g => g.n > dernier).length
    const minuteur = window.setTimeout(() => setDernier(suivant.n), delaiGeste(enAttente))

    return () => window.clearTimeout(minuteur)
  }, [gestes, dernier, charge])

  const joues = dernier === null ? [] : gestes.filter(g => g.n <= dernier)

  return { courant: joues[joues.length - 1] ?? null, joues }
}

/** La photo de l'agent, en JSON (`/ecran/agent/{profil}/photo`) ; null sans photo. */
export function usePhoto(rest: Rest, profil: string, aUnePhoto: boolean): null | string {
  const [photo, setPhoto] = useState<null | string>(null)

  useEffect(() => {
    setPhoto(null)

    if (!profil || !aUnePhoto) {
      return
    }

    let vivant = true

    rest<{ image: string; type?: string }>(`/ecran/agent/${encodeURIComponent(profil)}/photo`)
      .then(r => vivant && r.image && setPhoto(`data:${r.type || 'image/jpeg'};base64,${r.image}`))
      .catch(() => undefined) // sans photo : l'initiale sur l'or Mbiling

    return () => {
      vivant = false
    }
  }, [aUnePhoto, profil, rest])

  return photo
}

export function AvatarAgent({
  auTravail = false,
  nom,
  photo,
  taille = 44
}: {
  auTravail?: boolean
  nom: string
  photo: null | string
  taille?: number
}) {
  return (
    <span className={cn('mb-ecran-avatar', auTravail && 'mb-ecran-avatar-actif')} style={{ height: taille, width: taille }}>
      {photo ? (
        <img alt="" className="h-full w-full rounded-full object-cover" src={photo} />
      ) : (
        <span aria-hidden className="mb-ecran-initiales" style={{ fontSize: Math.round(taille * 0.38) }}>
          {initiales(nom)}
        </span>
      )}
      {auTravail && <span aria-hidden className="mb-ecran-presence" />}
    </span>
  )
}

const ICONES: Partial<Record<GenreGeste, typeof Globe>> = {
  cliquer: MousePointerClick,
  defiler: MoveVertical,
  ecrire: Keyboard,
  ouvrir: Globe,
  touche: Keyboard
}

const heure = (t: number) =>
  t ? new Date(t * 1000).toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit', second: '2-digit' }) : ''

/** « Ce que je fais » : le plus récent en haut, coché quand il a réussi. */
export function JournalGestes({ gestes, m, max = 12 }: { gestes: Geste[]; m: MainsText; max?: number }) {
  const visibles = gestes.slice(-max).reverse()

  if (!visibles.length) {
    return <p className="text-xs text-muted-foreground">{m.journalVide}</p>
  }

  return (
    <ol aria-label={m.ceQueJeFais} className="flex flex-col gap-1.5">
      {visibles.map((g, i) => {
        const Icone = ICONES[g.genre] ?? ScanEye

        return (
          <li className={cn('mb-ecran-ligne', i === 0 && 'mb-ecran-ligne-neuve')} key={g.n}>
            <span className={cn('mb-ecran-ligne-icone', g.etat === 'echec' && 'text-(--ui-red)')}>
              <Icone className="h-3.5 w-3.5" strokeWidth={2} />
            </span>
            <span className="min-w-0 flex-1">
              <span className="block truncate text-[12.5px]">{g.texte}</span>
              {g.etat === 'echec' && <span className="block text-[11px] text-(--ui-red)">{m.echec}</span>}
            </span>
            <span className="flex shrink-0 items-center gap-1 text-[10.5px] text-muted-foreground tabular-nums">
              {heure(g.t)}
              {g.etat === 'fait' && <Check className="h-3 w-3" style={{ color: 'var(--mb-ok)' }} />}
              {g.etat === 'en_cours' && <Loader2 className="h-3 w-3 animate-spin" />}
              {g.etat === 'echec' && <TriangleAlert className="h-3 w-3 text-(--ui-red)" />}
            </span>
          </li>
        )
      })}
    </ol>
  )
}

/** Le texte apparaît lettre par lettre, comme tapé. */
function TexteTape({ texte, vitesseMs = 38 }: { texte: string; vitesseMs?: number }) {
  const [n, setN] = useState(0)

  useEffect(() => {
    setN(0)
    const minuteur = window.setInterval(() => setN(v => (v >= texte.length ? v : v + 1)), vitesseMs)

    return () => window.clearInterval(minuteur)
  }, [texte, vitesseMs])

  return (
    <>
      {texte.slice(0, n)}
      {n < texte.length && <span aria-hidden className="mb-ecran-caret" />}
    </>
  )
}

function Curseur({ geste, m, main, nom, scene }: { geste: Geste | null; m: MainsText; main: boolean; nom: string; scene: null | Scene }) {
  const [pos, setPos] = useState({ adresse: false, x: 0.5, y: 0.45 })

  useEffect(() => {
    const p = positionCurseur(geste, scene)

    if (p?.zone === 'adresse') {
      setPos({ adresse: true, x: 0.32, y: 0 })
    } else if (p) {
      setPos({ adresse: false, x: p.x, y: p.y })
    }
  }, [geste, scene])

  if (!geste) {
    return null
  }

  const valeur = valeurVisible(geste, scene)

  const style = {
    left: `${pos.x * 100}%`,
    top: pos.adresse ? '18px' : `calc(var(--mb-ecran-barre) + ${pos.y} * (100% - var(--mb-ecran-barre)))`
  }

  return (
    <div aria-hidden className={cn('mb-ecran-curseur', main && 'mb-ecran-curseur-observe')} style={style}>
      {geste.genre === 'cliquer' && <span className="mb-ecran-onde" key={`onde-${geste.n}`} />}
      <svg className="mb-ecran-fleche" height="24" viewBox="0 0 22 24" width="22">
        <path
          d="M2 2 L2 19 L7 14.5 L10.5 22 L13.5 20.6 L10 13.4 L17 13.4 Z"
          fill="var(--mb-accent)"
          stroke="#141317"
          strokeLinejoin="round"
          strokeWidth="1.6"
        />
      </svg>
      <span className="mb-ecran-etiquette">
        {main ? `${nom} ${m.vousRegarde}` : nom}
        {geste.genre === 'attendre' && <Loader2 className="ml-1 inline h-3 w-3 animate-spin" />}
      </span>
      {valeur && !main && (
        <span className="mb-ecran-bulle" key={`bulle-${geste.n}`}>
          <TexteTape texte={valeur} />
        </span>
      )}
    </div>
  )
}

/** Deux couches d'image : la nouvelle apparaît en fondu sur l'ancienne, sans clignotement. */
function Images({ alt, image }: { alt: string; image: string }) {
  const [couches, setCouches] = useState({ dessous: image, dessus: image, numero: 0 })

  useEffect(() => {
    setCouches(c => (c.dessus === image ? c : { dessous: c.dessus, dessus: image, numero: c.numero + 1 }))
  }, [image])

  return (
    <>
      <img alt="" className="block w-full select-none" draggable={false} src={couches.dessous} />
      <img
        alt={alt}
        className="mb-ecran-fondu absolute inset-0 block h-full w-full select-none"
        draggable={false}
        key={couches.numero}
        onAnimationEnd={() => setCouches(c => (c.numero === couches.numero ? { ...c, dessous: c.dessus } : c))}
        src={couches.dessus}
      />
    </>
  )
}

export function SceneNavigateur({
  adresse,
  courant,
  enDirect,
  lieu = '',
  m,
  main,
  nom,
  scene,
  surClic,
  surDefiler,
  surTouche,
  titre
}: {
  adresse: string
  courant: Geste | null
  enDirect: boolean
  lieu?: '' | 'nuage' | 'pc'
  m: MainsText
  main: boolean
  nom: string
  scene: null | Scene
  surClic: (x: number, y: number) => void
  surDefiler: (x: number, y: number, dy: number) => void
  surTouche: (e: KeyboardEvent<HTMLDivElement>) => void
  titre: string
}) {
  const ouvre = courant?.genre === 'ouvrir' && courant.adresse
  const lit = courant && ['lire', 'regarder', 'reperer'].includes(courant.genre)

  const fraction = (e: MouseEvent<HTMLDivElement> | WheelEvent<HTMLDivElement>) => {
    const r = e.currentTarget.getBoundingClientRect()

    return { x: (e.clientX - r.left) / r.width, y: (e.clientY - r.top) / r.height }
  }

  return (
    <div className={cn('mb-ecran-fenetre', main && 'mb-ecran-fenetre-main')}>
      <div className="mb-ecran-barre">
        <span aria-hidden className="mb-ecran-feux">
          <i /> <i /> <i />
        </span>
        <span className="mb-ecran-adresse text-(--ui-text-primary)" title={adresse}>
          <Lock className="h-3 w-3 shrink-0 opacity-60" />
          <span className="truncate">
            {ouvre ? <TexteTape key={`adr-${courant.n}`} texte={courant.adresse ?? ''} vitesseMs={22} /> : adresse || titre}
          </span>
        </span>
        {lieu && (
          <span className="mb-ecran-lieu" title={lieu === 'nuage' ? m.aideNuage : m.aidePc}>
            {lieu === 'nuage' ? <Cloud className="h-3 w-3" /> : <Monitor className="h-3 w-3" />}
            {lieu === 'nuage' ? m.dansNuage : m.surPc}
          </span>
        )}
        <span className={cn('mb-ecran-direct', !enDirect && 'opacity-50')}>
          <span className="mb-ecran-point" /> {enDirect ? m.enDirect : m.fige}
        </span>
      </div>

      <div
        className={cn('mb-ecran-page', main && 'cursor-crosshair')}
        onClick={e => {
          if (main) {
            const p = fraction(e)
            surClic(p.x, p.y)
          }
        }}
        onKeyDown={e => main && surTouche(e)}
        onWheel={e => {
          if (main) {
            const p = fraction(e)
            surDefiler(p.x, p.y, e.deltaY)
          }
        }}
        tabIndex={main ? 0 : -1}
      >
        {scene ? (
          <Images alt={`${m.alt} : ${titre || adresse}`} image={scene.image} />
        ) : (
          <div className="flex aspect-video items-center justify-center gap-2 text-sm text-muted-foreground">
            <Loader2 className="h-4 w-4 animate-spin" /> {m.premiereImage}
          </div>
        )}
        {lit && !main && <span aria-hidden className="mb-ecran-balayage" key={`scan-${courant.n}`} />}
      </div>

      <Curseur geste={courant} m={m} main={main} nom={nom} scene={scene} />
    </div>
  )
}
