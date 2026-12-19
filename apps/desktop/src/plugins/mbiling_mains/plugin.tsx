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
  cn,
  Codicon,
  host,
  type MbilingPlugin,
  PALETTE_AREA,
  type PaletteContribution,
  type PluginRestOptions,
  type RouteContribution,
  ROUTES_AREA,
  SIDEBAR_NAV_AREA,
  type SidebarNavContribution,
  TITLEBAR_AREAS
} from '@mbiling/plugin-sdk'
import { lireScene, type Scene } from '@mbiling/shared'
import { type KeyboardEvent, useCallback, useEffect, useState } from 'react'
import { createPortal } from 'react-dom'

import {
  ACTIVITE_NULLE,
  type Activite,
  CHEMIN,
  cheminDuFragment,
  fenetreVisible,
  lireActivite,
  lireFermeePour,
  noterFermeePour,
  RYTHME_ACTIVITE_MS
} from './activite'
import { AvatarAgent, JournalGestes, SceneNavigateur, useLecture, usePhoto, useRecit } from './collegue'
import './ecran.css'
import { MAINS_LOCALES, type MainsMessages, useMains } from './i18n'

type Rest = <T>(path: string, opts?: PluginRestOptions) => Promise<T>

interface Onglet {
  id: string
  titre: string
  adresse: string
}

const RYTHME_IMAGE_MS = 1_000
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

/** L'image et ce qu'il faut pour y dessiner l'agent ; une cellule plus ancienne n'a que `/image`. */
function useScene(rest: Rest, onglet: string, enDirect: boolean): null | Scene {
  const [scene, setScene] = useState<null | Scene>(null)
  const [sansScene, setSansScene] = useState(false)

  useEffect(() => setScene(null), [onglet])

  useEffect(() => {
    if (!onglet || !enDirect) {
      return
    }

    let vivant = true
    let enCours = false

    const rafraichir = async () => {
      if (enCours || document.visibilityState !== 'visible') {
        return
      }

      enCours = true

      try {
        const route = sansScene ? 'image' : 'scene'
        const r = await rest<unknown>(`/ecran/${encodeURIComponent(onglet)}/${route}`)
        const s = lireScene(r)

        if (vivant && s) {
          setScene(s)
        }
      } catch (e) {
        // Une cellule plus ancienne n'a pas /scene : on se contente de l'image seule.
        if (!sansScene && /404|not found/i.test(message(e))) {
          setSansScene(true)
        }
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
  }, [enDirect, onglet, rest, sansScene])

  return scene
}

/**
 * L'écran de l'agent, montré comme celui d'un collègue au travail : son visage et son nom, ce qu'il fait à la
 * première personne, son curseur à son nom dans la fenêtre du navigateur, le journal « Ce que je fais ».
 * `compact` : sans titre ni marges, pour la fenêtre flottante.
 */
export function NavigateurPC({ compact = false, rest }: { compact?: boolean; rest: Rest }) {
  const m = useMains()
  const [onglets, setOnglets] = useState<null | Onglet[]>(null)
  const [lieu, setLieu] = useState<'' | 'nuage' | 'pc'>('')
  const [choisi, setChoisi] = useState('')
  const [erreur, setErreur] = useState('')
  const [enDirect, setEnDirect] = useState(true)
  const [main, setMain] = useState(false)

  const { charge, recit } = useRecit(rest, enDirect)
  const { courant, joues } = useLecture(recit.gestes, charge)
  const scene = useScene(rest, choisi, enDirect)
  const nom = recit.agent?.nom || m.votreAgent
  const prenom = nom.split(/\s+/)[0] || nom
  const photo = usePhoto(rest, recit.profil, recit.agent?.photo === true)

  const chargerOnglets = useCallback(async () => {
    try {
      const r = await rest<{ lieu?: string; onglets: Onglet[] }>('/ecran/onglets')
      setOnglets(r.onglets)
      setLieu(r.lieu === 'pc' || r.lieu === 'nuage' ? r.lieu : '')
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

  const onglet = onglets?.find(o => o.id === choisi)
  const auTravail = recit.actif && !!choisi

  const statut = !choisi
    ? onglets === null
      ? m.recherche
      : erreur
        ? m.indisponible(erreur)
        : m.disponible
    : main
      ? m.laisseMain
      : auTravail && courant
        ? courant.texte
        : m.disponible

  return (
    <div className={cn('mb-ecran', compact ? 'flex min-h-0 flex-col gap-2' : 'flex h-full min-h-0 flex-col gap-3 overflow-auto p-4')}>
      {!compact && (
        <h1 className="flex items-center gap-2 text-sm font-semibold">
          <Codicon name="globe" /> {m.titre}
        </h1>
      )}
      <header className="flex flex-wrap items-center gap-3">
        <AvatarAgent auTravail={auTravail && !main} nom={nom} photo={photo} taille={compact ? 34 : 44} />
        <div className="min-w-0 flex-1">
          <p className="flex flex-wrap items-baseline gap-x-2 text-[14px] leading-tight font-semibold">
            <span className="truncate">{nom}</span>
            {!compact && recit.agent?.role && <span className="truncate text-xs font-normal text-muted-foreground">{recit.agent.role}</span>}
          </p>
          <p aria-live="polite" className="mb-ecran-statut">
            <span className="truncate">{statut}</span>
            {auTravail && !main && courant?.etat === 'en_cours' && (
              <span aria-hidden className="mb-ecran-points">
                <i />
                <i />
                <i />
              </span>
            )}
          </p>
        </div>
        {choisi && (
          <div className="flex flex-wrap items-center gap-2">
            {onglets && onglets.length > 1 && (
              <select
                aria-label={m.ongletAffiche}
                className="max-w-[180px] rounded-[4px] border border-(--ui-stroke-secondary) bg-transparent px-2 py-1 text-xs"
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
            <Button onClick={() => setMain(v => !v)} size="xs" variant={main ? 'default' : 'secondary'}>
              <Codicon name="edit" /> {main ? m.rendreMain : m.prendreMain}
            </Button>
          </div>
        )}
      </header>

      {onglets === null ? null : !choisi ? (
        <div className="mb-ecran-repos">
          <AvatarAgent nom={nom} photo={photo} taille={compact ? 48 : 64} />
          <p className="text-sm text-muted-foreground">{erreur ? m.indisponible(erreur) : m.aucunOnglet}</p>
        </div>
      ) : (
        <div className={cn('grid gap-3', !compact && 'xl:grid-cols-[minmax(0,1fr)_260px]')}>
          <SceneNavigateur
            adresse={onglet?.adresse ?? ''}
            courant={auTravail ? courant : null}
            enDirect={enDirect}
            lieu={lieu}
            m={m}
            main={main}
            nom={prenom}
            scene={scene}
            surClic={(x, y) => void geste({ type: 'clic', x, y })}
            surDefiler={(x, y, dy) => void geste({ type: 'defiler', x, y, dy })}
            surTouche={e => {
              const g = gesteClavier(e)

              if (g) {
                e.preventDefault()
                void geste(g)
              }
            }}
            titre={onglet?.titre ?? ''}
          />
          <aside className={cn('mb-ecran-journal', compact && 'mb-ecran-journal-compact')}>
            {!compact && <h3 className="mb-2 text-[12px] font-semibold tracking-wide text-muted-foreground uppercase">{m.ceQueJeFais}</h3>}
            <JournalGestes gestes={joues} m={m} max={compact ? 3 : 14} />
          </aside>
        </div>
      )}
      {main && <p className="text-xs text-muted-foreground">{m.aide}</p>}
      {erreur && choisi && <p className="text-xs text-(--ui-red)">{erreur}</p>}
    </div>
  )
}

/** Page affichée par le Desktop (routes dans le fragment d'adresse). */
function useChemin(): string {
  const [chemin, setChemin] = useState(() => cheminDuFragment(window.location.hash))

  useEffect(() => {
    const suivre = () => setChemin(cheminDuFragment(window.location.hash))
    window.addEventListener('hashchange', suivre)

    return () => window.removeEventListener('hashchange', suivre)
  }, [])

  return chemin
}

/**
 * Fenêtre flottante : dès qu'un agent se sert du navigateur du PC, une petite vue en direct (avec reprise
 * de main) s'ouvre au-dessus de toutes les pages, sans prendre le focus. Montée dans la barre de titre
 * (emplacement permanent) : fermée, elle y laisse une pastille pour la rouvrir.
 */
export function FenetreFlottante({ rest }: { rest: Rest }) {
  const m = useMains()
  const chemin = useChemin()
  const [activite, setActivite] = useState<Activite>(ACTIVITE_NULLE)
  const [fermeePour, setFermeePour] = useState<null | number>(lireFermeePour)
  const [reduite, setReduite] = useState(false)

  const relever = useCallback(async () => {
    if (document.visibilityState !== 'visible') {
      return
    }

    try {
      setActivite(lireActivite(await rest<unknown>('/ecran/activite')))
    } catch {
      setActivite(ACTIVITE_NULLE) // cellule plus ancienne ou injoignable : rien à montrer
    }
  }, [rest])

  useEffect(() => {
    void relever()
    const minuteur = window.setInterval(() => void relever(), RYTHME_ACTIVITE_MS)
    document.addEventListener('visibilitychange', relever)

    return () => {
      window.clearInterval(minuteur)
      document.removeEventListener('visibilitychange', relever)
    }
  }, [relever])

  const ouverte = fenetreVisible(activite, fermeePour, chemin)
  const fermee = !ouverte && activite.actif && activite.flottant && chemin !== CHEMIN

  const choisirFermee = (debut: null | number) => {
    noterFermeePour(debut)
    setFermeePour(debut)
  }

  return (
    <>
      {fermee && (
        <button
          className="flex items-center gap-1 rounded-full border border-(--ui-stroke-secondary) px-2 py-0.5 text-xs [-webkit-app-region:no-drag]"
          onClick={() => choisirFermee(null)}
          title={m.rouvrir}
          type="button"
        >
          <Codicon name="globe" /> {m.agentNavigue}
        </button>
      )}
      {ouverte &&
        createPortal(
          <aside
            aria-label={m.titre}
            className="fixed right-4 bottom-10 z-70 flex max-h-[75vh] w-[min(420px,calc(100vw-2rem))] flex-col overflow-hidden rounded-lg border border-(--ui-stroke-secondary) bg-(--ui-bg-elevated) shadow-2xl"
          >
            <header className="flex items-center gap-2 border-b border-(--ui-stroke-secondary) px-3 py-2">
              <span className="relative flex size-2.5 shrink-0">
                <span className="absolute inline-flex size-full animate-ping rounded-full bg-primary opacity-60" />
                <span className="relative inline-flex size-2.5 rounded-full bg-primary" />
              </span>
              <button
                className="flex min-w-0 flex-1 items-center gap-1.5 truncate text-left text-xs font-semibold"
                onClick={() => setReduite(v => !v)}
                type="button"
              >
                <span className="truncate">{m.agentNavigue}</span>
              </button>
              <Button aria-label={reduite ? m.afficher : m.reduire} onClick={() => setReduite(v => !v)} size="xs" variant="ghost">
                <Codicon name={reduite ? 'chevron-up' : 'chevron-down'} />
              </Button>
              <Button aria-label={m.agrandir} onClick={() => host.navigate(CHEMIN)} size="xs" variant="ghost">
                <Codicon name="screen-full" />
              </Button>
              <Button aria-label={m.fermer} onClick={() => choisirFermee(activite.debut)} size="xs" variant="ghost">
                <Codicon name="close" />
              </Button>
            </header>
            {!reduite && (
              <div className="min-h-0 overflow-y-auto p-3">
                <NavigateurPC compact rest={rest} />
              </div>
            )}
          </aside>,
          document.body
        )}
    </>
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

    // Emplacement permanent de la barre de titre : la fenêtre survit à la navigation entre les pages.
    ctx.register({
      id: 'fenetre',
      area: TITLEBAR_AREAS.center,
      render: () => <FenetreFlottante rest={rest} />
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
