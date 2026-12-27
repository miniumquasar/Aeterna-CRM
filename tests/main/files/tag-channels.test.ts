/**
 * P11.31 to P11.31b: the tag channels through the registry (`fileTags.list`,
 * `fileTags.save`, `fileTags.remove`; src/main/ipc/files.ts; 08 §5.3;
 * docs/02_AppFlow.md §13.12).
 *
 * Anyone signed in is given the practice's list of tags and may add to it
 * or change a tag; a manager or a partner removes one. All three answer
 * `unavailable` while client folders are switched off. The two that change
 * the list are refused while the app is read-only, as other writes are,
 * and each change they make is audited. What a broken screen could send is
 * answered `invalid`, never `internal`. The rules themselves are tested
 * with the code that holds them (tags.test.ts); who sees which counts, in
 * tests/main/access/files.test.ts.
 *
 * The real handlers and a real database; no file and no folder is needed,
 * since a tag never touches one. Made-up names only.
 */
import { afterEach, describe, expect, it } from 'vitest'
import { createSession } from '@main/auth/service'
import type { Db } from '@main/db/connection'
import { setFilesSwitches } from '@main/files/switch'
import { bindSession } from '@main/ipc/context'
import { clearClientChangeListeners, clearClientDeleteChecks } from '@main/records/clients'
import type { FileTag } from '@shared/contracts/files'
import type { Channel } from '@shared/ipc/contract'
import type { Role } from '@shared/domain/roles'
import { actorFor, createTestDb } from '../../helpers/db'
import { createTestIpc, type TestIpc } from '../../helpers/ipc'

const NOW = new Date('2026-12-27T10:15:30.250Z')
const READY_MADE = 16

let db: Db
let ipc: TestIpc

/** The handlers registered with the switch as given, on a fresh practice. */
function practice(clientFolders: boolean, options: { readOnly?: boolean } = {}): void {
  setFilesSwitches({ clientFolders })
  db = createTestDb().db
  ipc = createTestIpc(db, { now: () => NOW, readOnly: options.readOnly })
}

/** Signs the window in at the test's own time, so a session's age never depends on the day the test runs. */
const as = (role: Role): TestIpc => {
  bindSession(ipc.senderId, createSession(db, actorFor(role).id, NOW))
  return ipc
}
/** The refusal a call is answered with; a call that is served fails the test. */
async function refused(channel: Channel, req: unknown): Promise<{ code: string; message: string; field?: string }> {
  const answer = await ipc.call(channel, req as never)
  if (answer.ok) throw new Error(`${channel} was served: ${JSON.stringify(answer.data)}`)
  return answer.error
}
const tags = (): number => Number(db.prepare('SELECT count(*) FROM file_tags').pluck().get())
const names = (list: readonly FileTag[]): string[] => list.map((tag) => tag.name)
/** A tag added straight to the list, for a test that is about something else. */
const added = (name: string): number => Number(db.prepare('INSERT INTO file_tags (name) VALUES (?)').run(name).lastInsertRowid)

afterEach(() => {
  setFilesSwitches(null)
  clearClientChangeListeners()
  clearClientDeleteChecks()
})

describe('the tag channels', () => {
  it.each(['staff', 'manager', 'partner'] as const)('give a %s the practice’s list of tags', async (role) => {
    practice(true)
    const list = await as(role).ok('fileTags.list', undefined)
    expect(names(list)).toEqual(['Category', 'Tax year', 'Source'])
    expect(list.flatMap((tag) => tag.children)).toHaveLength(READY_MADE - 3)
    // Reading the list writes nothing.
    expect(ipc.auditCount()).toBe(0)
  })

  it('let anyone signed in add a tag and change it, each change audited', async () => {
    practice(true)
    const saved = await as('staff').ok('fileTags.save', { name: '  Awaiting  signature ', colour: 'warning' })
    expect(saved).toEqual({ id: saved.id, name: 'Awaiting signature', colour: 'warning', kind: 'custom', parentId: null })
    expect(ipc.auditCount()).toBe(1)
    const changed = await as('manager').ok('fileTags.save', { id: saved.id, name: 'Waiting for a signature' })
    expect(changed).toEqual({ ...saved, name: 'Waiting for a signature' })
    expect(ipc.auditCount()).toBe(2)
    expect(names(await as('partner').ok('fileTags.list', undefined))).toEqual(['Category', 'Tax year', 'Source', 'Waiting for a signature'])
    expect(db.prepare("SELECT actor_id, action, summary FROM audit_log WHERE action = 'files.tag.save' ORDER BY id").all()).toEqual([
      { actor_id: 3, action: 'files.tag.save', summary: 'Added the file tag Awaiting signature' },
      { actor_id: 2, action: 'files.tag.save', summary: 'Changed the file tag Awaiting signature' }
    ])
  })

  it('let a manager or a partner remove a tag, and refuse a member of staff', async () => {
    practice(true)
    const first = added('Awaiting signature')
    as('staff')
    expect(await refused('fileTags.remove', { id: first })).toEqual({ code: 'forbidden', message: 'Only a manager or a partner can remove a tag from the practice’s list.' })
    expect(tags()).toBe(READY_MADE + 1)
    expect(ipc.auditCount()).toBe(0)
    expect(await as('manager').ok('fileTags.remove', { id: first })).toEqual({ removed: true, files: 0 })
    expect(await as('partner').ok('fileTags.remove', { id: added('Year end') })).toEqual({ removed: true, files: 0 })
    expect(tags()).toBe(READY_MADE)
    expect(ipc.auditCount()).toBe(2)
  })

  it('answer unavailable while client folders are switched off, and write nothing', async () => {
    practice(false)
    const id = added('Awaiting signature')
    as('partner')
    for (const [channel, req] of [
      ['fileTags.list', undefined],
      ['fileTags.save', { name: 'Year end' }],
      ['fileTags.save', { id, colour: 'info' }],
      ['fileTags.remove', { id }],
      // Not even what was sent is looked at.
      ['fileTags.save', 'not a tag'],
      ['fileTags.remove', null]
    ] as const) {
      expect((await refused(channel, req)).code, `${channel} ${JSON.stringify(req)}`).toBe('unavailable')
    }
    expect(db.prepare('SELECT name, colour FROM file_tags WHERE id = ?').get(id)).toEqual({ name: 'Awaiting signature', colour: 'neutral' })
    expect(tags()).toBe(READY_MADE + 1)
    expect(ipc.auditCount()).toBe(0)
  })

  it('serve the list while the app is read-only, and refuse both changes', async () => {
    practice(true, { readOnly: true })
    const id = added('Awaiting signature')
    as('partner')
    expect(names(await ipc.ok('fileTags.list', undefined))).toEqual(['Category', 'Tax year', 'Source', 'Awaiting signature'])
    expect((await refused('fileTags.save', { name: 'Year end' })).code).toBe('read_only')
    expect((await refused('fileTags.save', { id, colour: 'info' })).code).toBe('read_only')
    expect((await refused('fileTags.remove', { id })).code).toBe('read_only')
    expect(db.prepare('SELECT name, colour FROM file_tags WHERE id = ?').get(id)).toEqual({ name: 'Awaiting signature', colour: 'neutral' })
    expect(tags()).toBe(READY_MADE + 1)
    expect(ipc.auditCount()).toBe(0)
  })

  it('refuse someone who is not signed in', async () => {
    practice(true)
    const id = added('Awaiting signature')
    for (const [channel, req] of [['fileTags.list', undefined], ['fileTags.save', { name: 'Year end' }], ['fileTags.remove', { id }]] as const) {
      expect((await refused(channel, req)).code, channel).toBe('unauthenticated')
    }
    expect(tags()).toBe(READY_MADE + 1)
  })

  it.each([
    ['nothing', undefined],
    ['null', null],
    ['text', 'Year end'],
    ['a number', 7],
    ['a list', [{ name: 'Year end' }]],
    ['no name', {}],
    ['a name that is a number', { name: 2026 }],
    ['a name that is a list', { name: ['Year end'] }],
    ['a name of spaces', { name: '   ' }],
    ['a colour that is a number', { name: 'Year end', colour: 7 }],
    ['a colour that is not one of the six', { name: 'Year end', colour: '#be123c' }],
    ['a tag to go under that is text', { name: 'Year end', parentId: 'Category' }],
    ['a tag to go under that is an object', { name: 'Year end', parentId: { id: 1 } }],
    ['an id that is text', { id: 'one', name: 'Year end' }],
    ['an id that is no whole number', { id: 1.5, name: 'Year end' }]
  ])('answer invalid to a tag sent as %s', async (_what, req) => {
    practice(true)
    as('partner')
    expect((await refused('fileTags.save', req)).code).toBe('invalid')
    expect(tags()).toBe(READY_MADE)
    expect(ipc.auditCount()).toBe(0)
  })

  it.each([
    ['nothing', undefined],
    ['null', null],
    ['text', 'Category'],
    ['no id', {}],
    ['an id that is text', { id: 'Category' }],
    ['an id that is no whole number', { id: 1.5 }],
    ['an id that is a list', { id: [1] }]
  ])('answer invalid to a removal sent as %s', async (_what, req) => {
    practice(true)
    as('partner')
    expect((await refused('fileTags.remove', req)).code).toBe('invalid')
    expect(tags()).toBe(READY_MADE)
  })

  it('say that a tag is no longer there, and name the field when a name is taken', async () => {
    practice(true)
    as('partner')
    expect(await refused('fileTags.save', { id: 9999, colour: 'info' })).toEqual({ code: 'not_found', message: 'That tag is no longer in the list.' })
    expect(await refused('fileTags.remove', { id: 9999 })).toEqual({ code: 'not_found', message: 'That tag is no longer in the list.' })
    expect(await refused('fileTags.save', { name: 'category' })).toEqual({ code: 'conflict', message: 'There is already a tag called Category at the top of the list.', field: 'name' })
    const category = (await ipc.ok('fileTags.list', undefined))[0]
    expect(await refused('fileTags.remove', { id: category.id })).toEqual({ code: 'conflict', message: 'Category is a ready-made tag, so it stays in the list.' })
    expect(await refused('fileTags.save', { id: category.id, name: 'Kinds' })).toMatchObject({ code: 'conflict' })
    expect(ipc.auditCount()).toBe(0)
  })
})
