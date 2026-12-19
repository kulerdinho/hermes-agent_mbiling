interface SessionPruneResult {
  removed: number
  skipped_open: number
}

export function formatSessionPruneResult(result: SessionPruneResult): string {
  const s = (n: number) => (n === 1 ? '' : 's')
  const removed = `${result.removed} conversation${s(result.removed)} purgée${s(result.removed)}`
  if (!result.skipped_open) return removed

  return `${removed}. ${result.skipped_open} conversation${s(result.skipped_open)} en cours conservée${s(result.skipped_open)} : la purge ne retire que les conversations terminées.`
}
