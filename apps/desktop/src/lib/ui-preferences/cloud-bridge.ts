// Native Desktop connected to a remote gateway (a Mbiling cloud cell): the
// preferences live on the cell, one store per signed-in account
// (`/api/ui-preferences`, mbiling_cli/web_routers/ui_preferences.py), so
// Mbiling Web, this Desktop and the account's other devices show the same
// ones. A local Desktop keeps the machine store it shares with its Webapp.
//
// The cell's snapshot is mirrored into the machine store, which the preload
// reads before the first paint: the next launch paints the account's values
// at once instead of this machine's older ones.
import type { MbilingApiRequest } from '@/global'
import { createBrowserUiPreferences } from '@/lib/browser-ui-preferences'

import type { UiPreferencesBridge, UiPreferencesSnapshot } from './sync'

export interface CloudBridgeDeps {
  api: <T>(request: MbilingApiRequest) => Promise<T>
  /** True when this window talks to a remote gateway rather than this machine's. */
  isRemote: () => Promise<boolean>
  native: UiPreferencesBridge
}

export function connectionAwareUiPreferences({ api, isRemote, native }: CloudBridgeDeps): UiPreferencesBridge {
  const cloud = createBrowserUiPreferences(api)
  let mirrored = ''

  const mirror = (snapshot: UiPreferencesSnapshot) => {
    const values = JSON.stringify(snapshot.values)

    if (snapshot.exists && values !== mirrored) {
      mirrored = values
      native.write({ values: snapshot.values }).catch(() => undefined)
    }

    return snapshot
  }

  const target = isRemote().then(
    remote =>
      remote
        ? ({
            read: () => cloud.read().then(mirror),
            write: payload => cloud.write(payload).then(mirror),
            onChanged: callback => cloud.onChanged?.(snapshot => callback(mirror(snapshot))) ?? (() => undefined)
          } satisfies UiPreferencesBridge)
        : native,
    () => native
  )

  return {
    read: () => target.then(bridge => bridge.read()),
    write: payload => target.then(bridge => bridge.write(payload)),
    onChanged: callback => {
      let stop = () => undefined as void
      let stopped = false

      void target.then(bridge => {
        if (!stopped) {
          stop = bridge.onChanged?.(callback) ?? stop
        }
      })

      return () => {
        stopped = true
        stop()
      }
    }
  }
}
