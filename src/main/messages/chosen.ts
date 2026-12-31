/**
 * The files a person has chosen for a message they are adding by hand (block
 * 11C, 08 §6). Owned by the messages domain.
 *
 * The system's dialog gives their paths to the main process, and a screen is
 * given a token and a name for each, never where it lies (04_TRD §5.8). When
 * the message is saved its tokens are turned back into the paths. A token is
 * good for as long as writing a message down can take, and is this run's
 * alone; what isn't saved is forgotten.
 */
import { randomUUID } from 'node:crypto'
import { statSync } from 'node:fs'
import { basename } from 'node:path'
import type { ChosenMessageFile } from '@shared/contracts/messages'
import { MESSAGE_LIMITS } from '@shared/domain/messages'
import { conflict, invalid } from '../ipc/errors'
import { TOO_MANY } from './messages'

const KEPT_FOR_MS = 4 * 60 * 60_000

export const CHOOSE_AGAIN = 'The files you chose are no longer remembered. Choose them again.'

export interface ChosenFiles {
  remember(path: string, nowMs: number): ChosenMessageFile
  /** The paths these tokens stand for, in their order. */
  pathsOf(tokens: unknown, nowMs: number): string[]
  /** Forgets the files of a message that has been saved. */
  forget(tokens: unknown): void
}

export function chosenFiles(): ChosenFiles {
  const files = new Map<string, { path: string; until: number }>()
  return {
    remember(path, nowMs) {
      for (const [token, file] of files) if (file.until < nowMs) files.delete(token)
      const token = randomUUID()
      files.set(token, { path, until: nowMs + KEPT_FOR_MS })
      let sizeBytes = 0
      try {
        sizeBytes = statSync(path).size
      } catch {
        // Gone since it was chosen: saving the message says so.
      }
      return { token, name: basename(path), sizeBytes }
    },
    pathsOf(tokens, nowMs) {
      if (tokens === undefined || tokens === null) return []
      if (!Array.isArray(tokens)) throw invalid(CHOOSE_AGAIN, 'files')
      if (tokens.length > MESSAGE_LIMITS.files) throw invalid(TOO_MANY, 'files')
      return tokens.map((token: unknown) => {
        const file = typeof token === 'string' ? files.get(token) : undefined
        if (!file || file.until < nowMs) throw conflict(CHOOSE_AGAIN, 'files')
        return file.path
      })
    },
    forget(tokens) {
      if (Array.isArray(tokens)) for (const token of tokens) files.delete(String(token))
    }
  }
}
