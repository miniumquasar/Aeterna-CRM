/**
 * The files kept with an enquiry, and opening a message's file (block 11C;
 * src/main/messages/kept.ts): whose each is to see and to open. Everyone is
 * made up.
 */
import { basename } from 'node:path'
import { readFileSync } from 'node:fs'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Actor } from '@shared/domain/roles'
import { fileToEnquiry } from '@main/messages/file-to-enquiry'
import { NEVER_OPENED } from '@main/messages/held-files'
import { keptFiles, openMessageFile } from '@main/messages/kept'
import { dismissMessage } from '@main/messages/dismiss'
import { actorFor } from '../../helpers/db'
import { contentOf, LETTER, NOW, PASSPORT, practice, type Practice } from './kit'

const manager: Actor = actorFor('manager')
const staff: Actor = actorFor('staff')
let p: Practice
const openPath = vi.fn(async (_path: string) => '')
beforeEach(async () => {
  p = await practice()
  openPath.mockClear()
})
afterEach(() => p.done())

const open = (id: number, actor = manager): Promise<void> => openMessageFile(p.db, actor, id, { heldRoot: p.deps.heldRoot, platform: { openPath } })
/** An enquiry of a member of staff's, made of a message whose passport is kept with it. */
async function kept(ownerId: number | null): Promise<{ enquiryId: number; letter: number; passport: number }> {
  const { id, files } = await p.hold()
  const { enquiryId } = await fileToEnquiry(p.db, manager, { id, enquiryId: null, values: { ownerId }, files: [{ id: files[0], to: 'folder' }, { id: files[1], to: 'encrypted', category: 'identity' }] }, p.deps, NOW)
  return { enquiryId, letter: files[0], passport: files[1] }
}

describe('the files kept with an enquiry', () => {
  it('are listed and opened by whoever may work on it, a member of staff who owns it included', async () => {
    const { enquiryId, passport } = await kept(staff.id)
    for (const actor of [staff, manager]) {
      expect(keptFiles(p.db, actor, enquiryId)).toEqual([{ id: passport, fileName: PASSPORT, sizeBytes: Buffer.byteLength(contentOf(PASSPORT)), category: 'identity', sentAt: '2026-12-29T23:30:00.000Z', opens: true }])
      await open(passport, actor)
    }
    const copy = openPath.mock.calls[0][0]
    expect([basename(copy), readFileSync(copy, 'utf8')]).toEqual([PASSPORT, contentOf(PASSPORT)])
  })

  it('are nobody else’s', async () => {
    const { enquiryId, passport } = await kept(null)
    expect(() => keptFiles(p.db, staff, enquiryId)).toThrow(expect.objectContaining({ code: 'forbidden' }))
    await expect(open(passport, staff)).rejects.toMatchObject({ code: 'forbidden' })
    expect(() => keptFiles(p.db, manager, 99)).toThrow(expect.objectContaining({ code: 'not_found' }))
    expect(openPath).not.toHaveBeenCalled()
  })

  it('no longer have one that went into the folder', async () => {
    const { letter } = await kept(null)
    await expect(open(letter)).rejects.toMatchObject({ code: 'not_found' })
  })
})

describe('a file of a message that still waits', () => {
  it('is opened by managers and partners alone, until the message is dealt with', async () => {
    const { id, files } = await p.hold({}, [LETTER, 'run.exe'])
    await expect(open(files[0], staff)).rejects.toMatchObject({ code: 'forbidden' })
    await open(files[0])
    expect(openPath).toHaveBeenCalledTimes(1)
    await expect(open(files[1])).rejects.toThrow(NEVER_OPENED)
    dismissMessage(p.db, manager, { id }, p.deps.heldRoot, NOW)
    await expect(open(files[0])).rejects.toMatchObject({ code: 'not_found' })
  })
})
