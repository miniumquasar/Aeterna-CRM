/**
 * Who the messages domain's channels answer (GAP-SC-09; block 11C): each
 * channel of src/shared/contracts/messages.ts, called as a member of staff who
 * has nothing to do with it, as the one the client is given to, as a manager
 * and as a partner (proveClientScoping(), tests/helpers/access.ts).
 *
 * The review list can hold a personal message, and who a message is from can
 * name any client, so it is for managers and partners: both members of staff
 * are refused every channel of it. The message under test comes from the
 * client's own address.
 *
 * The channels are served only with the `enquiries` switch on, so every check
 * here turns it on for itself. Everyone is made up.
 */
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import type { Channel } from '@shared/ipc/contract'
import { messagesChannels } from '@shared/contracts/messages'
import { ENQUIRIES_OFF, setFilesSwitches } from '@main/files/switch'
import { clearSessionBindings } from '@main/ipc/context'
import { clearHandlers } from '@main/ipc/registry'
import { clearJobs } from '@main/jobs'
import { proveClientScoping, scopeKit, type ScopeKit } from '../../helpers/access'
import { registerAllForTest } from '../../helpers/ipc'

const ADDRESS = 'office@alder.example'

/** A message from the client's own address, which waits. */
function held(kit: ScopeKit): number {
  kit.db.prepare('UPDATE clients SET email = ? WHERE id = ?').run(ADDRESS, kit.clientId)
  return Number(
    kit.db
      .prepare("INSERT INTO messages (channel, sender_name, sender_address, sender_key, subject, body, sent_at, delete_on) VALUES ('email', 'Alder Scoping', ?, ?, 'Our accounts', 'Can you help?', '2026-11-01T09:00:00.000Z', '2027-01-30')")
      .run(ADDRESS, ADDRESS).lastInsertRowid
  )
}

beforeEach(() => setFilesSwitches({ enquiries: true }))
afterEach(() => {
  setFilesSwitches(null)
  clearHandlers()
  clearJobs()
  clearSessionBindings()
})

proveClientScoping({
  'messages.held': {
    arrange: (kit) => {
      held(kit)
      return {}
    },
    shows: (page) => page.rows.some((row) => row.senderAddress === ADDRESS) || page.total > 0,
    minRole: 'manager'
  },
  'messages.get': { arrange: (kit) => ({ id: held(kit) }), shows: 'refused', minRole: 'manager' },
  'messages.candidates': { arrange: (kit) => ({ id: held(kit) }), shows: (found, kit) => found.some((c) => c.kind === 'client' && c.id === kit.clientId), minRole: 'manager' }
})

describe('the messages channels', () => {
  it('answer that enquiries aren’t switched on while they are off, whoever asks and whatever for', async () => {
    setFilesSwitches({ clientFolders: true })
    registerAllForTest()
    const kit = scopeKit()
    kit.signInAs('partner')
    for (const channel of Object.keys(messagesChannels) as Channel[]) {
      expect(await kit.ipc.call(channel, {} as never), channel).toMatchObject({ ok: false, error: { code: 'unavailable', message: ENQUIRIES_OFF } })
    }
  })

  it('give a manager the message whole, with whom it may be from', async () => {
    registerAllForTest()
    const kit = scopeKit()
    const id = held(kit)
    kit.signInAs('manager')
    expect(await kit.ipc.ok('messages.held', undefined)).toMatchObject({ total: 1, rows: [{ id, preview: 'Can you help?', deleteOn: '2027-01-30' }] })
    expect(await kit.ipc.ok('messages.get', { id })).toMatchObject({ id, body: 'Can you help?', files: [], fromSender: 1 })
    expect(await kit.ipc.ok('messages.candidates', { id })).toMatchObject([{ id: kit.clientId, by: ['email', 'name'], remembered: false }])
    expect(await kit.ipc.call('messages.get', { id: 0 })).toMatchObject({ ok: false, error: { code: 'invalid', field: 'id' } })
  })
})
