import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { personLinks } from '@main/auth'
import { followUpNotices } from '@main/records/comms/communications'
import { setCommsPlatform } from '@main/records/comms/platform'
import { TODAY, manager, partner, practice, staff, type Practice } from './helpers'

describe('conversations', () => {
  let p: Practice
  let alder: number
  let cedar: number
  beforeEach(async () => {
    p = practice()
    alder = await p.client('Alder Bakeries Ltd', { assignedToId: staff.id, phone: '0113 496 0000' })
    cedar = await p.client('Cedar Consulting Ltd', { assignedToId: manager.id })
    await p.ok('partner', 'clients.saveContact', { clientId: alder, values: { name: 'Jo Alder', role: 'director', email: 'jo@alder.example', mobile: '07700 900123', isPrimary: true } })
  })
  afterEach(() => {
    p.close()
    setCommsPlatform(null)
  })

  it('logs a call with a follow-up, as the person signed in, and shows it in the timeline', async () => {
    const c = await p.ok('staff', 'comms.log', { clientId: alder, channel: 'call', body: 'Asked for the September bank statements.', withWhom: 'Jo Alder', durationMinutes: 12, followUpOn: '2026-10-30' })
    expect(c).toMatchObject({
      channel: 'call',
      direction: 'outgoing',
      status: 'logged',
      body: 'Asked for the September bank statements.',
      withWhom: 'Jo Alder',
      durationMinutes: 12,
      happenedAt: '2026-10-27T10:00:00.000Z',
      followUpOn: '2026-10-30',
      followUpState: 'due',
      followUpDaysLeft: 3,
      author: { id: staff.id, name: 'Sam Staff' },
      client: { id: alder, name: 'Alder Bakeries Ltd' },
      can: { change: true, delete: true }
    })
    expect(p.audit('comms.log')[0].summary).toBe('Logged a call with Alder Bakeries Ltd, to follow up on 30 Oct 2026')
    const note = await p.ok('staff', 'comms.log', { clientId: alder, channel: 'note', body: 'Prefers email in the afternoons.', happenedAt: '2026-10-20T09:00:00.000Z' })
    expect(note).toMatchObject({ direction: null, happenedAt: '2026-10-20T09:00:00.000Z', followUpState: 'none' })
    const received = await p.ok('staff', 'comms.log', { clientId: alder, channel: 'whatsapp', body: 'Will send them tomorrow', subject: null })
    expect(received.direction).toBe('incoming')
    const t = await p.ok('staff', 'comms.timeline', { clientId: alder })
    expect(t.items.map((i) => i.channel)).toEqual(['whatsapp', 'call', 'note'])
    expect(t.followUps.map((i) => i.id)).toEqual([c.id])
    expect(t.client).toMatchObject({ id: alder, phone: '0113 496 0000', contacts: [{ name: 'Jo Alder', email: 'jo@alder.example', mobile: '07700 900123', isPrimary: true }] })
    expect(t.today).toBe(TODAY)
  })

  it('checks what is sent', async () => {
    expect((await p.refused('staff', 'comms.log', { clientId: alder, channel: 'call', body: '   ' })).field).toBe('body')
    expect((await p.refused('staff', 'comms.log', { clientId: alder, channel: 'fax' as never, body: 'x' })).field).toBe('channel')
    expect((await p.refused('staff', 'comms.log', { clientId: alder, channel: 'call', body: 'x', happenedAt: '2027-01-01T00:00:00Z' })).message).toMatch(/future/)
    expect((await p.refused('staff', 'comms.log', { clientId: alder, channel: 'call', body: 'x', happenedAt: 'yesterday-ish' })).field).toBe('happenedAt')
    expect((await p.refused('staff', 'comms.log', { clientId: alder, channel: 'call', body: 'x', followUpOn: '2026-02-30' })).field).toBe('followUpOn')
    expect((await p.refused('staff', 'comms.log', { clientId: cedar, channel: 'call', body: 'x' })).code).toBe('forbidden')
    expect((await p.refused('staff', 'comms.log', { clientId: 9999, channel: 'call', body: 'x' })).code).toBe('not_found')
  })

  it('lists conversations with follow-ups needing a look first, searched and filtered', async () => {
    const late = await p.ok('manager', 'comms.log', { clientId: cedar, channel: 'meeting', body: 'Year-end planning', followUpOn: '2026-10-20', happenedAt: '2026-10-01T10:00:00Z' })
    await p.ok('staff', 'comms.log', { clientId: alder, channel: 'call', body: 'Chased the statements', followUpOn: '2026-11-10', happenedAt: '2026-10-26T09:00:00Z' })
    const birch = await p.client('Birch Dental Ltd', { assignedToId: staff.id })
    await p.ok('staff', 'comms.log', { clientId: birch, channel: 'note', body: 'New client, met at the chamber of commerce.' })
    const all = await p.ok('partner', 'comms.conversations', {})
    expect(all.rows.map((r) => [r.client.name, r.attention, r.openFollowUps, r.overdueFollowUps])).toEqual([
      ['Cedar Consulting Ltd', true, 1, 1],
      ['Birch Dental Ltd', false, 0, 0],
      ['Alder Bakeries Ltd', false, 1, 0]
    ])
    expect(all.attention).toBe(1)
    expect(all.rows[0]).toMatchObject({ lastChannel: 'meeting', lastSummary: 'Year-end planning', lastAuthor: { id: manager.id }, items: 1, nextFollowUpOn: '2026-10-20' })
    expect((await p.ok('partner', 'comms.conversations', { filter: 'followUps' })).rows.map((r) => r.client.name)).toEqual(['Cedar Consulting Ltd', 'Alder Bakeries Ltd'])
    expect((await p.ok('staff', 'comms.conversations', { filter: 'mine' })).rows.map((r) => r.client.name)).toEqual(['Birch Dental Ltd', 'Alder Bakeries Ltd'])
    expect((await p.ok('partner', 'comms.conversations', { search: 'chamber' })).rows.map((r) => r.client.name)).toEqual(['Birch Dental Ltd'])
    expect((await p.ok('partner', 'comms.conversations', { search: 'alder' })).total).toBe(1)
    // Staff see only their own clients' conversations.
    expect((await p.ok('staff', 'comms.conversations', {})).rows.map((r) => r.client.name)).toEqual(['Birch Dental Ltd', 'Alder Bakeries Ltd'])
    expect((await p.refused('staff', 'comms.get', { id: late.id })).code).toBe('forbidden')
    const summary = await p.ok('partner', 'comms.summary', undefined)
    expect(summary).toEqual({ followUps: { open: 2, dueToday: 0, overdue: 1, mine: { open: 0, dueToday: 0, overdue: 0 } }, recent: 2, today: TODAY })
  })

  it('completes, reopens and clears follow-ups, telling the notifications', async () => {
    const c = await p.ok('staff', 'comms.log', { clientId: alder, channel: 'call', body: 'Chase', followUpOn: '2026-10-25' })
    expect(c.followUpState).toBe('overdue')
    expect(followUpNotices(p.db, new Date('2026-10-27T10:00:00Z'))).toBe(1)
    const notice = p.db.prepare('SELECT recipient_id, kind, title, body, subject_key, done_at, route, route_params FROM notifications').get() as Record<string, unknown>
    expect(notice).toMatchObject({ recipient_id: staff.id, kind: 'comms.followUpOverdue', title: 'Follow up Alder Bakeries Ltd', subject_key: `followup:${c.id}`, done_at: null, route: 'communications' })
    expect(notice.body).toBe('A call with Alder Bakeries Ltd on 27 Oct 2026 — follow-up 2 days overdue.')
    expect(JSON.parse(notice.route_params as string)).toEqual({ clientId: alder })
    const done = await p.ok('staff', 'comms.completeFollowUp', { id: c.id, done: true })
    expect(done).toMatchObject({ followUpState: 'done', followUpDone: { by: { id: staff.id } } })
    expect((p.db.prepare('SELECT done_at FROM notifications').get() as { done_at: string | null }).done_at).not.toBeNull()
    expect((await p.ok('staff', 'comms.timeline', { clientId: alder })).followUps).toEqual([])
    const back = await p.ok('staff', 'comms.completeFollowUp', { id: c.id, done: false })
    expect(back.followUpState).toBe('overdue')
    const moved = await p.ok('staff', 'comms.setFollowUp', { id: c.id, followUpOn: '2026-11-05' })
    expect(moved).toMatchObject({ followUpOn: '2026-11-05', followUpState: 'due', followUpDone: null })
    const cleared = await p.ok('staff', 'comms.setFollowUp', { id: c.id, followUpOn: null })
    expect(cleared.followUpState).toBe('none')
    expect((await p.refused('staff', 'comms.completeFollowUp', { id: c.id, done: true })).code).toBe('conflict')
    expect(p.audit('comms.followUp').map((a) => a.summary)).toEqual(['Followed up a call with Alder Bakeries Ltd', 'Reopened the follow-up on a call with Alder Bakeries Ltd'])
  })

  it('lets the author, a manager or a partner change and remove logged items, but never the wording of a sent message', async () => {
    const c = await p.ok('staff', 'comms.log', { clientId: alder, channel: 'call', body: 'First version' })
    const sam = await p.ok('staff', 'comms.update', { id: c.id, values: { body: 'Second version', durationMinutes: 5 } })
    expect(sam).toMatchObject({ body: 'Second version', durationMinutes: 5 })
    expect(p.audit('comms.update')[0].summary).toBe('Changed the text, how long it took of a call with Alder Bakeries Ltd')
    await p.ok('partner', 'clients.assign', { ids: [alder], userId: manager.id })
    await p.ok('partner', 'clients.saveContact', { clientId: cedar, values: { name: 'X', role: 'contact' } })
    // Another member of staff who looks after the client can't rewrite Sam's call.
    await p.ok('partner', 'clients.assign', { ids: [alder], userId: staff.id })
    const other = await p.ok('manager', 'comms.log', { clientId: alder, channel: 'note', body: 'Manager’s note' })
    expect((await p.refused('staff', 'comms.update', { id: other.id, values: { body: 'Rewritten' } })).code).toBe('forbidden')
    expect((await p.refused('staff', 'comms.delete', { id: other.id })).code).toBe('forbidden')
    // But anyone who sees the client can change a follow-up.
    expect((await p.ok('staff', 'comms.update', { id: other.id, values: { followUpOn: '2026-11-01' } })).followUpOn).toBe('2026-11-01')
    const sent = await p.ok('staff', 'email.send', { clientId: alder, to: 'jo@alder.example', subject: 'Hello', body: 'Hi Jo' })
    expect(sent.communication.can.change).toBe(false)
    expect((await p.refused('partner', 'comms.update', { id: sent.communication.id, values: { body: 'Changed' } })).code).toBe('conflict')
    await p.ok('manager', 'comms.delete', { id: c.id })
    expect((await p.refused('manager', 'comms.get', { id: c.id })).code).toBe('not_found')
    expect(p.audit('comms.delete')[0].summary).toBe('Removed a call with Alder Bakeries Ltd from the conversation')
  })

  it('opens WhatsApp with the number in international form and records it', async () => {
    const r = await p.ok('staff', 'whatsapp.open', { clientId: alder, phone: '07700 900123', message: 'Hi Jo, a quick reminder about the statements.', followUpOn: '2026-10-29' })
    expect(r.number).toBe('447700900123')
    expect(r.url).toBe('https://wa.me/447700900123?text=Hi%20Jo%2C%20a%20quick%20reminder%20about%20the%20statements.')
    expect(p.platform.opened).toEqual([r.url])
    expect(r.communication).toMatchObject({ channel: 'whatsapp', status: 'opened', sentVia: 'whatsapp', recipients: '+447700900123', followUpOn: '2026-10-29', can: { change: false } })
    expect((await p.refused('staff', 'whatsapp.open', { clientId: alder, phone: 'no number', message: 'x' })).field).toBe('phone')
    expect((await p.refused('staff', 'whatsapp.open', { clientId: cedar, phone: '07700 900123', message: 'x' })).code).toBe('forbidden')
  })

  it('stops a person being removed while items name them', async () => {
    const c = await p.ok('staff', 'comms.log', { clientId: alder, channel: 'call', body: 'Chase', followUpOn: '2026-10-25' })
    await p.ok('partner', 'comms.completeFollowUp', { id: c.id, done: true })
    expect(personLinks(p.db, staff.id).map((l) => l.label)).toContain('1 conversation item they logged or sent')
    expect(personLinks(p.db, partner.id).map((l) => l.label)).toContain('1 follow-up they closed')
  })

  it('goes with its client when the client is deleted', async () => {
    const birch = await p.client('Birch Dental Ltd')
    await p.ok('partner', 'comms.log', { clientId: birch, channel: 'note', body: 'x' })
    expect((await p.ok('partner', 'clients.deleteCheck', { id: birch })).canDelete).toBe(true)
    await p.ok('partner', 'clients.delete', { id: birch })
    expect((p.db.prepare('SELECT count(*) AS n FROM communications WHERE client_id = ?').get(birch) as { n: number }).n).toBe(0)
  })
})
