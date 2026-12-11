import { describe, expect, it } from 'vitest'

import { gesteClavier } from './plugin'

const touche = (key: string, mods: Partial<{ altKey: boolean; ctrlKey: boolean; metaKey: boolean }> = {}) => ({
  altKey: false,
  ctrlKey: false,
  metaKey: false,
  key,
  ...mods
})

describe('gesteClavier (reprise de main du navigateur du PC)', () => {
  it('envoie les touches spéciales acceptées par la cellule', () => {
    expect(gesteClavier(touche('Enter'))).toEqual({ type: 'touche', touche: 'Enter' })
    expect(gesteClavier(touche('ArrowDown'))).toEqual({ type: 'touche', touche: 'ArrowDown' })
  })

  it('tape les caractères simples', () => {
    expect(gesteClavier(touche('é'))).toEqual({ type: 'texte', texte: 'é' })
  })

  it('garde les raccourcis et les touches inconnues sur le Desktop', () => {
    expect(gesteClavier(touche('c', { ctrlKey: true }))).toBeNull()
    expect(gesteClavier(touche('F12'))).toBeNull()
    expect(gesteClavier(touche('Shift'))).toBeNull()
  })
})
