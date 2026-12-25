/**
 * The switches of Phase 11 (src/shared/files-and-messages.ts): each stage's
 * behaviour merges switched off, and only its own switch-on task turns it on
 * (docs/06_Plan.md, block 11B: P11.71 for `clientFolders`).
 */
import { describe, expect, it } from 'vitest'
import { FILES_AND_MESSAGES, type FilesAndMessagesSwitches } from '@shared/files-and-messages'

describe('the switches for client files, messages and onboarding', () => {
  it('keeps client folders off until their switch-on task', () => {
    expect(FILES_AND_MESSAGES.clientFolders).toBe(false)
  })

  it('names every switch, and only those', () => {
    const expected: Record<keyof FilesAndMessagesSwitches, boolean> = { clientFolders: false }
    expect(FILES_AND_MESSAGES).toEqual(expected)
  })

  it('cannot be changed while the app runs', () => {
    expect(Object.isFrozen(FILES_AND_MESSAGES)).toBe(true)
    expect(() => {
      ;(FILES_AND_MESSAGES as { clientFolders: boolean }).clientFolders = true
    }).toThrow(TypeError)
    expect(FILES_AND_MESSAGES.clientFolders).toBe(false)
  })
})
