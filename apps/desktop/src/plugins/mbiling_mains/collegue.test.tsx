// @vitest-environment jsdom
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('@mbiling/plugin-sdk', () => ({
  Button: ({ children, onClick }: { children: unknown; onClick?: () => void }) => (
    <button onClick={onClick} type="button">
      {children as never}
    </button>
  ),
  cn: (...c: unknown[]) => c.filter(Boolean).join(' '),
  Codicon: () => null,
  host: { navigate: vi.fn() },
  PALETTE_AREA: 'palette',
  ROUTES_AREA: 'routes',
  SIDEBAR_NAV_AREA: 'nav',
  TITLEBAR_AREAS: { center: 'centre' },
  usePluginI18n: () => (cle: string, arg?: string) => `${cle}${arg ? `:${arg}` : ''}`
}))

const { NavigateurPC } = await import('./plugin')

;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true

const IMAGE = 'iVBORw0KGgo='

function celluleQuiTravaille(gestes: Record<string, unknown>[]) {
  const appels: string[] = []

  const rest = vi.fn(async (chemin: string) => {
    appels.push(chemin)

    if (chemin === '/ecran/onglets') {
      return { lieu: 'nuage', onglets: [{ adresse: 'https://fr.wikipedia.org/', id: 'o1', titre: 'Wikipédia' }] }
    }

    if (chemin === '/ecran/activite') {
      return { actif: true, agent: { nom: 'Ada Lovelace', photo: true, role: 'Recherche' }, debut: 1, gestes, profil: 'ada' }
    }

    if (chemin === '/ecran/agent/ada/photo') {
      return { image: IMAGE, type: 'image/png' }
    }

    if (chemin === '/ecran/o1/scene') {
      return { champ: { h: 30, l: 300, secret: false, x: 100, y: 50 }, hauteur: 600, image: IMAGE, largeur: 1000, type: 'image/png' }
    }

    throw new Error(`404 ${chemin}`)
  })

  return { appels, rest }
}

describe("l'écran de l'agent sur le Desktop : un collègue au travail", () => {
  let racine: Root
  let hote: HTMLDivElement

  beforeEach(() => {
    vi.useFakeTimers()
    hote = document.createElement('div')
    document.body.append(hote)
    racine = createRoot(hote)
  })

  afterEach(() => {
    act(() => racine.unmount())
    hote.remove()
    vi.useRealTimers()
  })

  const attendre = async (ms: number) => {
    await act(async () => {
      await vi.advanceTimersByTimeAsync(ms)
    })
  }

  it("montre son visage, son nom, ce qu'il fait à la première personne et son journal", async () => {
    const { appels, rest } = celluleQuiTravaille([
      { etat: 'fait', genre: 'ouvrir', n: 1, t: 1, texte: "J'ouvre fr.wikipedia.org", adresse: 'https://fr.wikipedia.org' },
      { etat: 'en_cours', genre: 'ecrire', n: 2, t: 2, texte: "J'écris « Intelligence artificielle »", valeur: 'Intelligence artificielle' }
    ])

    act(() => racine.render(<NavigateurPC rest={rest as never} />))
    await attendre(50)

    const texte = hote.textContent ?? ''
    expect(texte).toContain('Ada Lovelace')
    expect(texte).toContain('Recherche')
    expect(texte).toContain("J'écris « Intelligence artificielle »") // statut et journal
    expect(texte).toContain("J'ouvre fr.wikipedia.org")
    expect(hote.querySelector('.mb-ecran-etiquette')?.textContent).toContain('Ada') // curseur à son nom
    expect(hote.querySelector('.mb-ecran-avatar img')?.getAttribute('src')).toBe(`data:image/png;base64,${IMAGE}`)
    expect(appels).toContain('/ecran/o1/scene')
    expect(hote.querySelector('.mb-ecran-lieu')?.textContent).toContain('dansNuage') // aucun PC relié : le nuage
  })

  it('prendre la main : il laisse la main et regarde', async () => {
    const { rest } = celluleQuiTravaille([{ etat: 'fait', genre: 'cliquer', n: 1, t: 1, texte: 'Je clique', x: 10, y: 10 }])

    act(() => racine.render(<NavigateurPC rest={rest as never} />))
    await attendre(50)
    const bouton = [...hote.querySelectorAll('button')].find(b => b.textContent?.includes('prendreMain'))
    act(() => bouton?.click())

    expect(hote.textContent).toContain('laisseMain')
    expect(hote.querySelector('.mb-ecran-etiquette')?.textContent).toContain('vousRegarde')
    expect(hote.querySelector('.mb-ecran-fenetre-main')).not.toBeNull()
  })

  it("une cellule plus ancienne (sans /scene ni fiche) garde l'image seule et « Votre agent »", async () => {
    const rest = vi.fn(async (chemin: string) => {
      if (chemin === '/ecran/onglets') {
        return { onglets: [{ adresse: 'https://exemple.org/', id: 'o1', titre: 'Exemple' }] }
      }

      if (chemin === '/ecran/activite') {
        return { actif: true, debut: 1 }
      }

      if (chemin === '/ecran/o1/image') {
        return { image: IMAGE, type: 'image/jpeg' }
      }

      throw new Error('404 Not Found')
    })

    act(() => racine.render(<NavigateurPC rest={rest as never} />))
    await attendre(50)
    await attendre(1_100)

    expect(hote.textContent).toContain('votreAgent')
    expect(rest).toHaveBeenCalledWith('/ecran/o1/image')
    expect(hote.querySelector('.mb-ecran-page img')?.getAttribute('src')).toBe(`data:image/jpeg;base64,${IMAGE}`)
  })
})
