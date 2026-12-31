/**
 * The files of held messages in a backup and in a restore (block 11C;
 * docs/04_TRD.md §9.6, §9.21). They lie encrypted among the stored documents,
 * so a backup has them and a restore brings them back with no rule of their
 * own; this holds that to be so, and that a file no message was recorded for
 * is in no backup. Everyone is made up.
 */
import { existsSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { basename, join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { SYSTEM_ACTOR } from '@main/access/audit'
import { makeBackup } from '@main/backup/create'
import { applyPendingRestore, stageRestore, testBackup } from '@main/backup/restore'
import { openDatabase } from '@main/db/connection'
import { dismissMessage } from '@main/messages/dismiss'
import { takeIn } from '@main/messages/held-files'
import { openMessageFile } from '@main/messages/kept'
import { filesOf, heldMessage, holdMessage, type IncomingMessage } from '@main/messages/messages'
import { folderFor, removeOpenedCopies, setDocumentsKey } from '@main/records/comms/documents'
import { actorFor } from '../../helpers/db'
import { cleanUp, KEY, practice, scratch, track, type Practice } from './helpers'

const NOW = new Date('2026-12-30T10:00:00.000Z')
const partner = actorFor('partner')
afterEach(() => {
  removeOpenedCopies()
  setDocumentsKey(undefined)
  cleanUp()
})

/** A practice with one message that waits, with a file. */
async function withMessage(): Promise<{ p: Practice; id: number; fileId: number; deps: { heldRoot: string; dataRoot: string } }> {
  const p = practice()
  setDocumentsKey(KEY)
  const deps = { heldRoot: p.paths.held, dataRoot: p.paths.root }
  const outside = scratch()
  writeFileSync(join(outside, 'Passport.jpg'), 'a made-up passport')
  const message: IncomingMessage = {
    channel: 'email', source: 'mailbox', outsideId: '<1>', senderName: 'Ann Lee', senderAddress: 'ann.lee@example.com', subject: null, body: 'Here it is', sentAt: NOW.toISOString(),
    files: [join(outside, 'Passport.jpg')]
  }
  const got = await holdMessage(p.db, SYSTEM_ACTOR, message, deps, NOW)
  if (got.outcome !== 'held') throw new Error(got.outcome)
  return { p, id: got.id, fileId: filesOf(p.db, got.id)[0].id, deps }
}
const backUp = (p: Practice): ReturnType<typeof makeBackup> =>
  makeBackup(
    { db: p.db, dbPath: p.paths.database, docsDir: p.paths.documents, workDir: join(p.paths.root, 'backup-work'), databaseKey: KEY, appVersion: '1.0.0-test', fileName: (title, ext) => `${title}.${ext}`, now: () => NOW },
    p.paths.backups,
    { kind: 'manual', actor: partner, note: null }
  )

describe('a held message’s file', () => {
  it('comes back with its message from a backup made while it waited, and opens', async () => {
    const { p, id, fileId, deps } = await withMessage()
    const made = await backUp(p)
    expect(made.header.documents).toMatchObject({ listed: 1, stored: 1, missing: 0 })
    expect(await testBackup(made.path, KEY, { workDir: join(p.paths.root, 'backup-work'), now: NOW })).toMatchObject({ ok: true, documents: { checked: 1, damaged: 0, notInFolder: 0 } })

    dismissMessage(p.db, partner, { id }, deps.heldRoot, NOW)
    expect(readdirSync(deps.heldRoot)).toEqual([])

    const staged = await stageRestore(made.path, KEY, { dataDir: p.paths.root, docsDir: p.paths.documents, writeKey: false, actor: partner, now: NOW })
    expect(staged.documents).toMatchObject({ toRestore: 1, outside: 0 })
    p.close()
    expect(applyPendingRestore({ root: p.paths.root, database: p.paths.database, keyFile: p.paths.keyFile, documents: p.paths.documents }, NOW)).toMatchObject({ restored: true })

    const db = track(openDatabase({ file: p.paths.database, key: KEY }).db)
    expect(heldMessage(db, partner, id)).toMatchObject({ body: 'Here it is', files: [{ id: fileId, fileName: 'Passport.jpg' }] })
    const openPath = vi.fn(async (_path: string) => '')
    await openMessageFile(db, partner, fileId, { heldRoot: deps.heldRoot, platform: { openPath } })
    const copy = openPath.mock.calls[0][0]
    expect([basename(copy), readFileSync(copy, 'utf8')]).toEqual(['Passport.jpg', 'a made-up passport'])
  })

  it('is in no backup until its message is recorded', async () => {
    const { p, deps } = await withMessage()
    const outside = scratch()
    writeFileSync(join(outside, 'late.pdf'), 'still being taken in')
    const taken = await takeIn(p.db, join(outside, 'late.pdf'), deps)
    if ('skip' in taken) throw new Error(taken.skip)
    expect(readdirSync(deps.heldRoot)).toHaveLength(2)
    expect((await backUp(p)).header.documents.listed).toBe(1)
    taken.discard()
  })

  it('lies where no client’s folder can be, whatever the client’s code', () => {
    const p = practice()
    const name = basename(p.paths.held)
    for (const code of [name, name.slice(1), `.${name}`, `./${name}`, name.toUpperCase()]) expect(folderFor(code).startsWith('.')).toBe(false)
    expect(existsSync(p.paths.held)).toBe(false)
    rmSync(p.paths.documents, { recursive: true })
  })
})
