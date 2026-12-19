import { describe, expect, it } from 'vitest'

import { deriveBusySubmitState, type BusySubmitInputs } from './busy-submit-state'

const base: BusySubmitInputs = {
  attachmentCount: 0,
  blockingPrompt: false,
  busy: true,
  busyInputMode: 'interrupt',
  compacting: false,
  hasComposerPayload: true,
  hasSteerHandler: true,
  isSteerableText: true
}

describe('deriveBusySubmitState', () => {
  it('keeps text-only routing unchanged: steer allowed, busy Send follows the backend policy', () => {
    expect(deriveBusySubmitState(base)).toEqual({
      busyAction: 'interrupt',
      canSteer: true,
      canSteerWithFiles: false,
      canSubmit: true
    })
  })

  it('lets the Steer button carry attachments while busy Send still queues them', () => {
    const state = deriveBusySubmitState({ ...base, attachmentCount: 2 })

    expect(state.busyAction).toBe('queue')
    expect(state.canSteer).toBe(false)
    expect(state.canSteerWithFiles).toBe(true)
  })

  it('never steers files while idle, compacting or parked on a prompt', () => {
    for (const patch of [{ busy: false }, { compacting: true }, { blockingPrompt: true }, { hasSteerHandler: false }]) {
      expect(deriveBusySubmitState({ ...base, attachmentCount: 1, ...patch }).canSteerWithFiles).toBe(false)
    }
  })
})
