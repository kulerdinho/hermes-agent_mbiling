import { useCallback } from 'react'

import { useTheme } from './context'
import { BUILTIN_THEMES } from './presets'

// Old names land on a shipped theme so muscle memory works. `gold`
// only ever meant the classic gold look, so it reaches Classic Mbiling; `default` is the
// stock config value (and Mbiling Web's default theme), which Desktop reads as
// "the Desktop default" everywhere else (boot, backend sync, setTheme): the Mbiling theme.
const ALIASES: Record<string, string> = {
  ares: 'ember',
  default: 'mbiling',
  gold: 'classic',
  'mbiling-clair': 'mbiling',
  'nous-light': 'nous'
}

export function useSkinCommand() {
  const { availableThemes, setTheme, themeName } = useTheme()

  return useCallback(
    (rawArg: string) => {
      const arg = rawArg.trim()

      if (!availableThemes.length) {
        return 'No desktop themes are available.'
      }

      const activeIndex = Math.max(
        0,
        availableThemes.findIndex(t => t.name === themeName)
      )

      if (!arg || arg === 'next') {
        const next = availableThemes[(activeIndex + 1) % availableThemes.length]
        setTheme(next.name)

        return `Desktop theme switched to ${next.label}.`
      }

      if (arg === 'list' || arg === 'ls' || arg === 'status') {
        const rows = availableThemes.map(t => `${t.name === themeName ? '*' : ' '} ${t.name.padEnd(10)} ${t.label}`)

        return ['Desktop themes:', ...rows, '', 'Use /skin <name>, or /skin to cycle.'].join('\n')
      }

      const normalized = arg.toLowerCase()
      const targetName = ALIASES[normalized] || normalized

      // Offered themes first, then any built-in by name: one no longer offered (outside Mbiling
      // Web's catalogue, e.g. Classic) is still reachable when asked for explicitly.
      const builtin = BUILTIN_THEMES[targetName]
      const target =
        availableThemes.find(t => t.name.toLowerCase() === targetName || t.label.toLowerCase() === normalized) ??
        (builtin ? { name: builtin.name, label: builtin.label } : undefined)

      if (!target) {
        return `Unknown desktop theme: ${arg}\nAvailable: ${availableThemes.map(t => t.name).join(', ')}`
      }

      setTheme(target.name)

      return `Desktop theme switched to ${target.label}.`
    },
    [availableThemes, setTheme, themeName]
  )
}
