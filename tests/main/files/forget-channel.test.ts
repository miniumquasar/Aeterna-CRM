/**
 * P11.43c: forgetting the record of a file that has gone, through the
 * registry (`files.forget`, src/main/ipc/files.ts; the rules are
 * forgetFile(), src/main/files/change.ts; 08 §5.2).
 *
 * A partner's to do, for a missing file only. Nothing on a disk is touched,
 * so no place has to be chosen. It is audited on the client's history and
 * tells open screens whose files changed.
 *
 * The real handlers and a real database. Clients and names are made up.
 */
import { afterEach, describe, expect, it } from 'vitest'
import type { Role } from '@shared/domain/roles'
import { createSession } from '@main/auth/service'
import type { Db } from '@main/db/connection'
import { NOT_FORGOTTEN } from '@main/files/change'
import { setFilesSwitches } from '@main/files/switch'
import { bindSession } from '@main/ipc/context'
import { clearClientChangeListeners, clearClientDeleteChecks } from '@main/records/clients'
import { actorFor, addClient, createTestDb } from '../../helpers/db'
import { createTestIpc, type TestIpc } from '../../helpers/ipc'

const NOW = new Date('2026-12-27T10:15:30.250Z')
const LOST = '2026-12-20T09:00:00.000Z'

let db: Db
let ipc: TestIpc
let alder = 0
let alderFolder = 0

/** The handlers on a fresh practice with one client, Alder, the member of staff's. No place is chosen. */
function practice(options: { clientFolders?: boolean; readOnly?: boolean } = {}): void {
  setFilesSwitches({ clientFolders: options.clientFolders ?? true })
  db = createTestDb().db
  ipc = createTestIpc(db, { now: () => NOW, readOnly: options.readOnly })
  alder = addClient(db, { code: 'CL0041', name: 'Alder Joinery Ltd', assignedTo: actorFor('staff').id })
  alderFolder = Number(db.prepare('INSERT INTO file_folders (client_id, folder_name) VALUES (?, ?)').run(alder, 'CL0041 Alder Joinery Ltd').lastInsertRowid)
}

function file(name: string, state: 'present' | 'missing' = 'missing'): number {
  const added = db.prepare('INSERT INTO client_files (folder_id, rel_path, file_name, size_bytes, state, missing_since) VALUES (?, ?, ?, 1, ?, ?)')
  return Number(added.run(alderFolder, `General/${name}`, name, state, state === 'missing' ? LOST : null).lastInsertRowid)
}
const exists = (id: number): boolean => db.prepare('SELECT 1 FROM client_files WHERE id = ?').get(id) !== undefined

/** Signs the window in at the test's own time. */
const as = (role: Role): TestIpc => {
  bindSession(ipc.senderId, createSession(db, actorFor(role).id, NOW))
  return ipc
}
const refusal = async (role: Role, req: unknown): Promise<{ code: string; message: string }> => {
  const answer = await as(role).call('files.forget', req as never)
  if (answer.ok) throw new Error('files.forget was not refused.')
  return answer.error
}
const changes = (): unknown[] => ipc.events.filter((e) => e.event === 'files.changed').map((e) => e.payload)
const audits = (): Array<{ action: string; client_id: number; actor_id: number; summary: string; created_at: string }> =>
  db.prepare("SELECT action, client_id, actor_id, summary, created_at FROM audit_log WHERE action LIKE 'files.%' ORDER BY id").all() as never

afterEach(() => {
  setFilesSwitches(null)
  clearClientChangeListeners()
  clearClientDeleteChecks()
})

describe('files.forget', () => {
  it('removes a missing file’s record for a partner, with no place chosen, on the client’s history, and tells open screens', async () => {
    practice()
    const id = file('Lost accounts.pdf')
    const other = file('Also lost.pdf')

    expect(await as('partner').ok('files.forget', { id })).toBeUndefined()

    expect(exists(id)).toBe(false)
    expect(exists(other)).toBe(true)
    expect(audits()).toEqual([{ action: 'files.forget', client_id: alder, actor_id: actorFor('partner').id, summary: 'Forgot the record of the missing file Lost accounts.pdf', created_at: NOW.toISOString() }])
    expect(changes()).toEqual([{ clientIds: [alder], at: NOW.toISOString() }])
    // The list no longer has it.
    expect((await as('partner').ok('files.list', { clientId: alder })).files.map((f) => f.id)).toEqual([other])
  })

  it('refuses a member of staff and a manager, whoever’s client it is', async () => {
    practice()
    const id = file('Lost accounts.pdf')
    for (const role of ['staff', 'manager'] as const) expect(await refusal(role, { id })).toEqual({ code: 'forbidden', message: 'Only a partner can delete a file’s record.' })
    expect(exists(id)).toBe(true)
    expect(changes()).toEqual([])
    expect(audits()).toEqual([])
  })

  it('refuses a file that is in the folder, a record that doesn’t exist and a request that names none, and sends nothing', async () => {
    practice()
    const here = file('Letter.pdf', 'present')
    expect(await refusal('partner', { id: here })).toEqual({ code: 'conflict', message: NOT_FORGOTTEN.present })
    expect((await refusal('partner', { id: 9_999 })).code).toBe('not_found')
    for (const req of [undefined, null, {}, { id: 'one' }, { id: 1n }, { id: [here] }]) expect((await refusal('partner', req)).code).toBe('invalid')
    expect(exists(here)).toBe(true)
    expect(changes()).toEqual([])
    expect(audits()).toEqual([])
  })

  it('is refused while the app is read-only', async () => {
    practice({ readOnly: true })
    const id = file('Lost accounts.pdf')
    expect((await refusal('partner', { id })).code).toBe('read_only')
    expect(exists(id)).toBe(true)
  })

  it('answers unavailable while client folders are switched off, and nothing to anyone signed out', async () => {
    practice({ clientFolders: false })
    const signedOut = await ipc.call('files.forget', { id: 1 })
    expect(signedOut.ok ? 'served' : signedOut.error.code).toBe('unauthenticated')
    expect((await refusal('partner', { id: 1 })).code).toBe('unavailable')
  })
})
