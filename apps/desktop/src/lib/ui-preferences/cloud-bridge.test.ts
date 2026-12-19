import { expect, it } from 'vitest'

import { connectionAwareUiPreferences } from './cloud-bridge'
import type { UiPreferencesBridge, UiPreferencesSnapshot, UiPreferencesWrite } from './sync'

const MODE = 'mbiling-desktop-mode-v1'

function memoryBridge(values: Record<string, string> = {}) {
  let snapshot: UiPreferencesSnapshot = { exists: true, generation: 'g', revision: 1, values }
  const writes: UiPreferencesWrite[] = []

  const bridge: UiPreferencesBridge = {
    read: async () => snapshot,
    write: async payload => {
      writes.push(payload)
      const next = { ...snapshot.values }

      for (const [key, value] of Object.entries(payload.values)) {
        if (value === null) {
          delete next[key]
        } else {
          next[key] = value
        }
      }

      snapshot = { ...snapshot, revision: snapshot.revision + 1, values: next }

      return snapshot
    }
  }

  return { bridge, writes }
}

it('connected to a cloud cell, preferences come from the account’s store and are mirrored on this machine', async () => {
  const cell = memoryBridge({ [MODE]: 'dark' })
  const machine = memoryBridge({ [MODE]: 'light' })
  const paths: string[] = []

  const bridge = connectionAwareUiPreferences({
    api: async <T>(request: { body?: unknown; method?: string; path: string }) => {
      paths.push(request.path)

      return (request.method === 'PATCH'
        ? cell.bridge.write(request.body as UiPreferencesWrite)
        : cell.bridge.read()) as Promise<T>
    },
    isRemote: async () => true,
    native: machine.bridge
  })

  expect((await bridge.read()).values[MODE]).toBe('dark')
  expect(paths).toEqual(['/api/ui-preferences'])
  // The next launch paints the account's value before the cell answers.
  expect(machine.writes.at(-1)?.values[MODE]).toBe('dark')
})

it('a local Desktop keeps the machine store', async () => {
  const machine = memoryBridge({ [MODE]: 'light' })

  const bridge = connectionAwareUiPreferences({
    api: () => Promise.reject(new Error('no cell')),
    isRemote: async () => false,
    native: machine.bridge
  })

  expect((await bridge.read()).values[MODE]).toBe('light')
})
