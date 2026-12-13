import { pathLabel } from '@/lib/chat-runtime'
import type { ComposerAttachment } from '@/store/composer'

import type { FileAttachResponse } from '../../../types'

import type { GatewayRequest } from './utils'

/** A file staged on the agent's side for a mid-turn steer: what the model is told to open. */
export interface SteerFile {
  label: string
  path: string
}

/**
 * The steer's model-bound text with its files listed by path. A steer lands inside the running turn
 * (no new user turn), so attachments cannot ride as images: the agent opens each path itself
 * (vision_analyze, video_analyze, read_file — see the engine's live-conversation guidance).
 */
export function steerTextWithFiles(text: string, files: SteerFile[]): string {
  if (!files.length) {
    return text
  }

  const lines = files.map(file => `- ${file.label}: ${file.path}`)

  return `${text.trim()}\n\nAttached files:\n${lines.join('\n')}`.trim()
}

/**
 * Stage one composer attachment for a steer with `file.attach`, images included: `image.attach*`
 * parks images on the session's NEXT prompt, which a steer is not. Bytes travel only when the
 * gateway cannot read the local path (remote session); `readBytes` supplies them.
 */
export async function stageSteerAttachment(
  attachment: ComposerAttachment,
  opts: {
    readBytes: (path: string) => Promise<null | string>
    remote: boolean
    requestGateway: GatewayRequest
    sessionId: string
  }
): Promise<SteerFile> {
  const path = attachment.path ?? ''
  const label = attachment.label || pathLabel(path)
  const dataUrl = opts.remote && path ? await opts.readBytes(path) : null

  if (opts.remote && !dataUrl && !attachment.stagedUpload) {
    throw new Error(`Could not read ${label}`)
  }

  const result = await opts.requestGateway<FileAttachResponse>('file.attach', {
    name: label,
    session_id: opts.sessionId,
    ...(attachment.stagedUpload
      ? { staged_upload: attachment.stagedUpload }
      : { path, ...(dataUrl ? { data_url: dataUrl } : {}) })
  })

  if (!result?.attached || !result.path) {
    throw new Error(result?.message || `Could not attach ${label}`)
  }

  return { label, path: result.path }
}
