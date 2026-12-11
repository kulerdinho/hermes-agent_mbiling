/**
 * Navigateur du PC (points 1c.7 et 1c.8, côté Desktop) : la vue en direct de l'onglet que l'agent
 * pilote sur le PC de l'utilisateur, et la reprise de main (clic, défilement, saisie, touches).
 *
 * Même service que le Centre de contrôle de Mbiling Web : les routes de la cellule
 * `/api/plugins/mbiling_mains/ecran/…` (plugins/mbiling_mains/ecran.py), jointes par `ctx.rest`,
 * dont l'espace de noms est celui de ce plugin (`mbiling_mains`). La capture arrive en JSON
 * (`/ecran/{onglet}/image`) car la porte REST du Desktop ne lit que du JSON.
 */

import {
  Button,
  Codicon,
  host,
  type MbilingPlugin,
  PALETTE_AREA,
  type PaletteContribution,
  type PluginRestOptions,
  type RouteContribution,
  ROUTES_AREA,
  SIDEBAR_NAV_AREA,
  type SidebarNavContribution
} from '@mbiling/plugin-sdk'
import { type KeyboardEvent, type MouseEvent, useCallback, useEffect, useState, type WheelEvent } from 'react'

import { MAINS_LOCALES, type MainsMessages, useMains } from './i18n'

type Rest = <T>(path: string, opts?: PluginRestOptions) => Promise<T>

interface Onglet {
  id: string
  titre: string
  adresse: string
}

const CHEMIN = '/navigateur-pc'
const RYTHME_IMAGE_MS = 1_200
const RYTHME_ONGLETS_MS = 5_000

export const TOUCHES = new Set([
  'Enter',
  'Backspace',
  'Tab',
  'Escape',
  'Delete',
  'ArrowLeft',
  'ArrowUp',
  'ArrowRight',
  'ArrowDown',
  'PageUp',
  'PageDown',
  'Home',
  'End'
])

/** Le geste à envoyer pour une touche du clavier, ou null si elle ne part pas vers le PC. */
export function gesteClavier(e: Pick<KeyboardEvent, 'altKey' | 'ctrlKey' | 'key' | 'metaKey'>): null | Record<string, string> {
  if (TOUCHES.has(e.key)) {
    return { type: 'touche', touche: e.key }
  }

  if (e.key.length === 1 && !e.ctrlKey && !e.metaKey && !e.altKey) {
    return { type: 'texte', texte: e.key }
  }

  return null
}

function message(e: unknown): string {
  return e instanceof Error ? e.message : String(e)
}

export function NavigateurPC({ rest }: { rest: Rest }) {
  const m = useMains()
  const [onglets, setOnglets] = useState<null | Onglet[]>(null)
  const [choisi, setChoisi] = useState('')
  const [image, setImage] = useState('')
  const [erreur, setErreur] = useState('')
  const [enDirect, setEnDirect] = useState(true)
  const [main, setMain] = useState(false)

  const chargerOnglets = useCallback(async () => {
    try {
      const r = await rest<{ onglets: Onglet[] }>('/ecran/onglets')
      setOnglets(r.onglets)
      setErreur('')
      setChoisi(c => (c && r.onglets.some(o => o.id === c) ? c : (r.onglets[0]?.id ?? '')))
    } catch (e) {
      setOnglets([])
      setErreur(message(e))
    }
  }, [rest])

  useEffect(() => {
    void chargerOnglets()
    const minuteur = window.setInterval(() => void chargerOnglets(), RYTHME_ONGLETS_MS)

    return () => window.clearInterval(minuteur)
  }, [chargerOnglets])

  useEffect(() => {
    if (!choisi || !enDirect) {
      return
    }

    let vivant = true
    let enCours = false

    const rafraichir = async () => {
      if (enCours) {
        return
      }

      enCours = true

      try {
        const r = await rest<{ image: string; type?: string }>(`/ecran/${encodeURIComponent(choisi)}/image`)

        if (vivant && r.image) {
          setImage(`data:${r.type || 'image/jpeg'};base64,${r.image}`)
        }
      } catch {
        // Le prochain tour réessaie ; la liste des onglets dit si le navigateur a disparu.
      } finally {
        enCours = false
      }
    }

    void rafraichir()
    const minuteur = window.setInterval(() => void rafraichir(), RYTHME_IMAGE_MS)

    return () => {
      vivant = false
      window.clearInterval(minuteur)
    }
  }, [choisi, enDirect, rest])

  const geste = useCallback(
    async (corps: Record<string, unknown>) => {
      if (!choisi) {
        return
      }

      try {
        await rest(`/ecran/${encodeURIComponent(choisi)}/geste`, { method: 'POST', body: corps })
      } catch (e) {
        setErreur(message(e))
      }
    },
    [choisi, rest]
  )

  const position = (e: MouseEvent<HTMLImageElement> | WheelEvent<HTMLImageElement>) => {
    const r = e.currentTarget.getBoundingClientRect()

    return { x: (e.clientX - r.left) / r.width, y: (e.clientY - r.top) / r.height }
  }

  const onglet = onglets?.find(o => o.id === choisi)

  return (
    <div className="flex h-full min-h-0 flex-col gap-3 overflow-auto p-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h1 className="flex items-center gap-2 text-sm font-semibold">
          <Codicon name="globe" /> {m.titre}
        </h1>
        <div className="flex flex-wrap items-center gap-2">
          {onglets && onglets.length > 1 && (
            <select
              aria-label={m.ongletAffiche}
              className="rounded-[4px] border border-(--ui-stroke-secondary) bg-transparent px-2 py-1 text-xs"
              onChange={e => setChoisi(e.target.value)}
              value={choisi}
            >
              {onglets.map(o => (
                <option key={o.id} value={o.id}>
                  {o.titre || o.adresse}
                </option>
              ))}
            </select>
          )}
          <Button onClick={() => setEnDirect(v => !v)} size="xs" variant="secondary">
            <Codicon name={enDirect ? 'debug-pause' : 'play'} /> {enDirect ? m.figer : m.enDirect}
          </Button>
          <Button disabled={!choisi} onClick={() => setMain(v => !v)} size="xs" variant={main ? 'default' : 'secondary'}>
            <Codicon name="edit" /> {main ? m.rendreMain : m.prendreMain}
          </Button>
        </div>
      </div>

      {onglets === null ? (
        <p className="text-sm text-muted-foreground">{m.recherche}</p>
      ) : !choisi ? (
        <p className="text-sm text-muted-foreground">{erreur ? m.indisponible(erreur) : m.aucunOnglet}</p>
      ) : (
        <div className="flex min-h-0 flex-col gap-2">
          {onglet && (
            <p className="truncate text-xs text-muted-foreground">
              {onglet.titre} · {onglet.adresse}
            </p>
          )}
          {image ? (
            <img
              alt={m.alt}
              className={
                main
                  ? 'w-full cursor-crosshair rounded-md border-2 border-primary outline-none'
                  : 'w-full rounded-md border border-(--ui-stroke-secondary)'
              }
              onClick={e => main && void geste({ type: 'clic', ...position(e) })}
              onKeyDown={e => {
                const g = main ? gesteClavier(e) : null

                if (g) {
                  e.preventDefault()
                  void geste(g)
                }
              }}
              onWheel={e => main && void geste({ type: 'defiler', ...position(e), dy: e.deltaY })}
              src={image}
              tabIndex={main ? 0 : -1}
            />
          ) : (
            <p className="text-sm text-muted-foreground">{m.premiereImage}</p>
          )}
          {main && <p className="text-xs text-muted-foreground">{m.aide}</p>}
          {erreur && <p className="text-xs text-destructive">{erreur}</p>}
        </div>
      )}
    </div>
  )
}

const plugin: MbilingPlugin = {
  id: 'mbiling_mains',
  name: 'Navigateur du PC',
  description: "Vue en direct du navigateur que l'agent pilote sur ce PC, avec la reprise de main.",
  register(ctx) {
    ctx.i18n.register(MAINS_LOCALES)
    const rest: Rest = (path, opts) => ctx.rest(path, opts)
    const t = (cle: keyof MainsMessages) => String(ctx.i18n.t(cle))

    ctx.register({
      id: 'page',
      area: ROUTES_AREA,
      data: { path: CHEMIN } satisfies RouteContribution,
      render: () => <NavigateurPC rest={rest} />
    })

    const registerLabels = () =>
      ctx.registerMany([
        {
          id: 'nav',
          area: SIDEBAR_NAV_AREA,
          order: 40,
          data: { codicon: 'globe', label: t('titre'), path: CHEMIN } satisfies SidebarNavContribution
        },
        {
          id: 'open',
          area: PALETTE_AREA,
          data: {
            id: 'mbiling_mains.navigateur',
            label: t('ouvrir'),
            keywords: ['navigateur', 'browser', 'écran', 'screen', 'agent', 'direct', 'live'],
            run: () => host.navigate(CHEMIN)
          } satisfies PaletteContribution
        }
      ])

    let disposeLabels = registerLabels()
    ctx.i18n.onLocaleChange(() => {
      disposeLabels()
      disposeLabels = registerLabels()
    })
  }
}

export default plugin
