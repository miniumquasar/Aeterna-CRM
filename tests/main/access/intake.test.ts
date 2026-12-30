/**
 * Client scoping for the intake domain's channels (GAP-SC-09; block 11C): each
 * channel of src/shared/contracts/intake.ts, called as a member of staff whose
 * enquiry it isn't, as the one whose it is, as a manager and as a partner
 * (proveClientScoping(), tests/helpers/access.ts).
 *
 * An enquiry is not a client, and is kept to the person who owns it in the
 * same way: the one under test is Sam Staff's, and the outsider has one of
 * their own, so that their answers have something in them. What an enquiry may
 * duplicate names clients too, so that channel is proved with the client.
 *
 * The channels are served only with the `enquiries` switch on, so every check
 * here turns it on for itself. Everyone is made up; the numbers are Ofcom's
 * for drama.
 */
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import type { Channel } from '@shared/ipc/contract'
import { intakeChannels } from '@shared/contracts/intake'
import { grantReauth } from '@main/auth/reauth'
import { createSession } from '@main/auth/service'
import { ENQUIRIES_OFF, setFilesSwitches } from '@main/files/switch'
import { writeEntry } from '@main/intake/timeline'
import { bindSession, clearSessionBindings } from '@main/ipc/context'
import { clearHandlers } from '@main/ipc/registry'
import { clearJobs } from '@main/jobs'
import { OUTSIDER, proveClientScoping, scopeKit, type ScopeKit } from '../../helpers/access'
import { actorFor } from '../../helpers/db'
import { createTestIpc, registerAllForTest } from '../../helpers/ipc'

const ENQUIRY = 'Harbour Test Ltd'

/** Sam Staff's enquiry, and one of the outsider's own. */
function enquiries(kit: ScopeKit): number {
  const add = kit.db.prepare('INSERT INTO enquiries (name, email, owner_id) VALUES (?, ?, ?)')
  add.run('Outsider’s Enquiry', 'own@example.com', OUTSIDER.id)
  return Number(add.run(ENQUIRY, 'ann.lee@example.com', actorFor('staff').id).lastInsertRowid)
}

/** Sam Staff's enquiry, lost. */
function lostOne(kit: ScopeKit): number {
  const id = enquiries(kit)
  kit.db.prepare("UPDATE enquiries SET status = 'lost', lost_reason = 'price', lost_on = '2026-11-02', erase_on = '2027-01-31' WHERE id = ?").run(id)
  return id
}

/** Each caller signs in having just entered the password again, as erasing asks. */
function withPasswordEntered(kit: ScopeKit): void {
  kit.signInAs = (who) => {
    const session = createSession(kit.db, who === 'outsider' ? OUTSIDER.id : actorFor(who).id, kit.now())
    bindSession(kit.ipc.senderId, session)
    grantReauth(session, kit.now())
  }
}

beforeEach(() => setFilesSwitches({ enquiries: true }))
afterEach(() => {
  setFilesSwitches(null)
  clearHandlers()
  clearJobs()
  clearSessionBindings()
})

proveClientScoping({
  'enquiries.list': {
    arrange: (kit) => {
      enquiries(kit)
      return {}
    },
    shows: (page) => page.rows.some((row) => row.name === ENQUIRY) || page.total > 1 || page.counts.new > 1
  },
  'enquiries.get': { arrange: (kit) => ({ id: enquiries(kit) }), shows: 'refused' },
  'enquiries.duplicates': {
    arrange: (kit) => {
      kit.db.prepare("UPDATE clients SET phone = '07700 900123' WHERE id = ?").run(kit.clientId)
      return { values: { name: 'Somebody Else', phone: '+44 7700 900123' } }
    },
    shows: (found, kit) => found.matches.some((match) => match.kind === 'client' && match.id === kit.clientId)
  },
  'enquiries.timeline': { arrange: (kit) => ({ id: enquiries(kit) }), shows: 'refused' },
  'enquiries.save': { arrange: (kit) => ({ id: enquiries(kit), values: { wants: 'Payroll' } }), shows: 'refused' },
  'enquiries.setStatus': { arrange: (kit) => ({ id: enquiries(kit), status: 'lost', reason: 'price' }), shows: 'refused' },
  'enquiries.logEntry': { arrange: (kit) => ({ enquiryId: enquiries(kit), values: { kind: 'note', body: 'Rang back' } }), shows: 'refused' },
  'enquiries.removeEntry': {
    arrange: (kit) => ({ id: writeEntry(kit.db, { enquiryId: enquiries(kit), kind: 'note', body: 'Rang back', happenedAt: '2026-11-01T09:00:00.000Z', authorId: actorFor('staff').id }, null, kit.now()) }),
    shows: 'refused'
  },
  'enquiries.convert': { arrange: (kit) => ({ id: enquiries(kit), type: 'company' }), shows: 'refused' },
  'enquiries.erase': {
    arrange: (kit) => {
      withPasswordEntered(kit)
      return { id: lostOne(kit) }
    },
    shows: 'refused',
    minRole: 'partner'
  }
})

describe('the intake channels', () => {
  it('answer that enquiries aren’t switched on while they are off, whoever asks and whatever for', async () => {
    setFilesSwitches({ clientFolders: true })
    registerAllForTest()
    const kit = scopeKit()
    kit.signInAs('partner')
    for (const channel of Object.keys(intakeChannels) as Channel[]) {
      expect(await kit.ipc.call(channel, {} as never), channel).toMatchObject({ ok: false, error: { code: 'unavailable', message: ENQUIRIES_OFF } })
    }
  })

  it('give an enquiry whole with its timeline to the person whose it is', async () => {
    registerAllForTest()
    const kit = scopeKit()
    const id = enquiries(kit)
    writeEntry(kit.db, { enquiryId: id, kind: 'email', direction: 'incoming', body: 'Can you help?', happenedAt: '2026-11-01T09:00:00.000Z', authorId: null }, null, kit.now())
    kit.signInAs('staff')
    expect(await kit.ipc.ok('enquiries.get', { id })).toMatchObject({ id, name: ENQUIRY, status: 'new', owner: { id: actorFor('staff').id } })
    expect(await kit.ipc.ok('enquiries.timeline', { id })).toMatchObject([{ kind: 'email', body: 'Can you help?', author: null }])
    expect(await kit.ipc.call('enquiries.get', { id: 0 })).toMatchObject({ ok: false, error: { code: 'invalid', field: 'id' } })
  })

  it('take one from the first note to lost, telling open screens each time which one, and nobody’s name', async () => {
    registerAllForTest()
    const kit = scopeKit()
    kit.signInAs('staff')
    const { id } = await kit.ipc.ok('enquiries.save', { values: { name: ENQUIRY, source: 'phone' } })
    const entry = await kit.ipc.ok('enquiries.logEntry', { enquiryId: id, values: { kind: 'call', direction: 'incoming', body: 'Asked about payroll' } })
    await kit.ipc.ok('enquiries.setStatus', { id, status: 'contacted' })
    await kit.ipc.ok('enquiries.removeEntry', { id: entry.id })
    expect((await kit.ipc.ok('enquiries.setStatus', { id, status: 'lost', reason: 'no_reply' })).lost?.eraseOn).toBe('2027-01-31')
    expect((await kit.ipc.ok('enquiries.timeline', { id })).map((e) => e.movedTo)).toEqual(['lost', 'contacted'])
    const told = kit.ipc.events.filter((e) => e.event === 'enquiries.changed')
    expect(told.map((e) => e.payload)).toEqual(Array.from({ length: 5 }, () => ({ enquiryId: id, at: kit.now().toISOString() })))
  })

  it('make one a client for the person whose it is, who then looks after it', async () => {
    registerAllForTest()
    const kit = scopeKit()
    const id = enquiries(kit)
    kit.signInAs('staff')
    expect(await kit.ipc.call('enquiries.convert', { id })).toMatchObject({ ok: false, error: { code: 'invalid', field: 'type' } })
    const { client, enquiry } = await kit.ipc.ok('enquiries.convert', { id, type: 'company' })
    expect(enquiry).toMatchObject({ id, status: 'won', client })
    expect(await kit.ipc.ok('clients.get', { id: client.id })).toMatchObject({ code: client.code, name: ENQUIRY, status: 'onboarding', assignedTo: { id: actorFor('staff').id } })
    expect(kit.ipc.events.filter((e) => e.event === 'enquiries.changed').map((e) => e.payload)).toEqual([{ enquiryId: id, at: kit.now().toISOString() }])
    kit.signInAs('outsider')
    expect(await kit.ipc.call('clients.get', { id: client.id })).toMatchObject({ ok: false, error: { code: 'forbidden' } })
  })

  it('erase a lost one for a partner who has just entered the password, and tell open screens', async () => {
    registerAllForTest()
    const kit = scopeKit()
    const id = lostOne(kit)
    kit.signInAs('partner')
    expect(await kit.ipc.call('enquiries.erase', { id })).toMatchObject({ ok: false, error: { code: 'forbidden', field: 'reauth' } })
    withPasswordEntered(kit)
    kit.signInAs('partner')
    await kit.ipc.ok('enquiries.erase', { id })
    expect(await kit.ipc.call('enquiries.get', { id })).toMatchObject({ ok: false, error: { code: 'not_found' } })
    expect(kit.ipc.events.filter((e) => e.event === 'enquiries.changed').map((e) => e.payload)).toEqual([{ enquiryId: id, at: kit.now().toISOString() }])
  })

  it('keep the periods to managers, change them for a partner, and ask before a shorter one brings any due', async () => {
    registerAllForTest()
    const kit = scopeKit()
    kit.db.prepare("UPDATE enquiries SET lost_on = '2026-09-20', erase_on = '2026-12-19' WHERE id = ?").run(lostOne(kit))
    kit.signInAs('staff')
    expect(await kit.ipc.call('intake.settings', undefined)).toMatchObject({ ok: false, error: { code: 'forbidden' } })
    kit.signInAs('manager')
    expect(await kit.ipc.ok('intake.settings', undefined)).toEqual({ lostDays: 90, heldDays: 90 })
    expect(await kit.ipc.call('intake.saveSettings', { lostDays: 40 })).toMatchObject({ ok: false, error: { code: 'forbidden' } })
    kit.signInAs('partner')
    expect(await kit.ipc.ok('intake.saveSettings', { lostDays: 40 })).toEqual({ confirm: { enquiries: 1, messages: 0 } })
    expect(kit.ipc.events.filter((e) => e.event === 'enquiries.changed')).toEqual([])
    expect(await kit.ipc.ok('intake.saveSettings', { lostDays: 40, confirm: true })).toEqual({ saved: { lostDays: 40, heldDays: 90 } })
    expect(kit.ipc.events.filter((e) => e.event === 'enquiries.changed').map((e) => e.payload)).toEqual([{ enquiryId: null, at: kit.now().toISOString() }])
  })

  it('change nothing, and say so, while the app is read-only', async () => {
    registerAllForTest()
    const kit = scopeKit()
    const id = enquiries(kit)
    const ipc = createTestIpc(kit.db, { now: kit.now, register: false, readOnly: true })
    ipc.signInAs('partner')
    expect(await ipc.call('enquiries.save', { id, values: { name: 'Other' } })).toMatchObject({ ok: false, error: { code: 'read_only' } })
    expect((await ipc.ok('enquiries.get', { id })).name).toBe(ENQUIRY)
  })

  it('tell a member of staff that somebody they may not see is a likely duplicate, and nothing more', async () => {
    registerAllForTest()
    const kit = scopeKit()
    enquiries(kit)
    kit.signInAs('outsider')
    expect(await kit.ipc.ok('enquiries.duplicates', { values: { email: 'ann.lee@example.com' } })).toEqual({ matches: [], more: 0, hidden: 1 })
  })
})
