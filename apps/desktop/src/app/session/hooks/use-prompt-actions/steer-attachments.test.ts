import { describe, expect, it, vi } from 'vitest'

import type { ComposerAttachment } from '@/store/composer'

import { stageSteerAttachment, steerTextWithFiles } from './steer-attachments'

vi.mock('@/lib/chat-runtime', () => ({ pathLabel: (path: string) => path.split(/[\\/]/).pop() ?? path }))

const image = { id: 'a1', kind: 'image', label: 'ticket.png', path: '/home/me/ticket.png' } as ComposerAttachment

describe('steerTextWithFiles', () => {
  it('leaves a text-only steer untouched', () => {
    expect(steerTextWithFiles('Garde le format court', [])).toBe('Garde le format court')
  })

  it('lists staged files by path after the text (same shape as the mobile app)', () => {
    expect(
      steerTextWithFiles('Regarde ça', [
        { label: 'ticket.png', path: '/opt/data/uploads/ticket.png' },
        { label: 'visite.mp4', path: '/opt/data/uploads/visite.mp4' }
      ])
    ).toBe(
      'Regarde ça\n\nAttached files:\n- ticket.png: /opt/data/uploads/ticket.png\n- visite.mp4: /opt/data/uploads/visite.mp4'
    )
  })
})

describe('stageSteerAttachment', () => {
  it('stages images through file.attach (not image.attach, which waits for the next prompt)', async () => {
    const requestGateway = vi.fn(async () => ({ attached: true, path: '/opt/data/uploads/ticket.png' }))

    const file = await stageSteerAttachment(image, {
      readBytes: async () => null,
      remote: false,
      requestGateway: requestGateway as never,
      sessionId: 'run-1'
    })

    expect(requestGateway).toHaveBeenCalledWith('file.attach', {
      name: 'ticket.png',
      path: '/home/me/ticket.png',
      session_id: 'run-1'
    })
    expect(file).toEqual({ label: 'ticket.png', path: '/opt/data/uploads/ticket.png' })
  })

  it('sends the bytes to a remote gateway and fails loudly when it refuses', async () => {
    const requestGateway = vi.fn(async () => ({ attached: false, message: 'too big' }))

    await expect(
      stageSteerAttachment(image, {
        readBytes: async () => 'data:image/png;base64,QUJD',
        remote: true,
        requestGateway: requestGateway as never,
        sessionId: 'run-1'
      })
    ).rejects.toThrow('too big')
    expect(requestGateway).toHaveBeenCalledWith(
      'file.attach',
      expect.objectContaining({ data_url: 'data:image/png;base64,QUJD' })
    )
  })
})
