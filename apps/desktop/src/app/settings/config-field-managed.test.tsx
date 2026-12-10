import { cleanup, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'

import { I18nProvider } from '@/i18n'

import { ConfigField } from './config-field'

afterEach(cleanup)

describe('ConfigField managed (1a.9)', () => {
  it('shows a setting imposed by the administrator as disabled, with a note', () => {
    const onChange = vi.fn()

    const { container } = render(
      <I18nProvider configClient={null} initialLocale="en">
        <ConfigField onChange={onChange} schema={{ managed: true, type: 'boolean' }} schemaKey="memory.memory_enabled" value />
      </I18nProvider>
    )

    const fieldset = container.querySelector('fieldset[data-managed="true"]')
    expect(fieldset).not.toBeNull()
    expect(fieldset?.hasAttribute('disabled')).toBe(true)
    expect(screen.getByText(/administrator|administrateur/i)).toBeTruthy()
  })

  it('leaves a free setting editable', () => {
    const { container } = render(
      <I18nProvider configClient={null} initialLocale="en">
        <ConfigField onChange={vi.fn()} schema={{ type: 'boolean' }} schemaKey="memory.memory_enabled" value />
      </I18nProvider>
    )

    expect(container.querySelector('fieldset')).toBeNull()
  })
})
