import { describe, expect, it } from 'vitest'

import { ACTIVITE_NULLE, cheminDuFragment, fenetreVisible, lireActivite } from './activite'

describe('fenêtre flottante du navigateur du PC', () => {
  it('lit la réponse de la cellule', () => {
    expect(lireActivite({ actif: true, vue: true, flottant: true, debut: 7 })).toEqual({ actif: true, flottant: true, debut: 7 })
    expect(lireActivite({ actif: true, vue: false }).actif).toBe(false)
    expect(lireActivite(undefined)).toEqual(ACTIVITE_NULLE)
  })

  it('suit la page affichée dans le fragment', () => {
    expect(cheminDuFragment('#/navigateur-pc')).toBe('/navigateur-pc')
    expect(cheminDuFragment('#/navigateur-pc/')).toBe('/navigateur-pc')
    expect(cheminDuFragment('#/capabilities?tab=plugins')).toBe('/capabilities')
    expect(cheminDuFragment('')).toBe('/')
  })

  it("s'ouvre partout sauf sur sa propre page, et reste fermée jusqu'à la série suivante", () => {
    const active = { actif: true, flottant: true, debut: 50 }
    expect(fenetreVisible(active, null, '/')).toBe(true)
    expect(fenetreVisible(active, null, '/navigateur-pc')).toBe(false)
    expect(fenetreVisible(active, 50, '/')).toBe(false)
    expect(fenetreVisible({ ...active, debut: 60 }, 50, '/')).toBe(true)
    expect(fenetreVisible({ ...active, flottant: false }, null, '/')).toBe(false)
  })
})
