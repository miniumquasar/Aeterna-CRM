/**
 * Communications (screens/crm/communications/conversation.ts): one
 * conversation from messages and calls, follow-ups, who a message can go to,
 * and WhatsApp numbers. Plain functions, no React.
 */
import { describe, expect, it } from 'vitest'
import type { ClientContact, CommunicationLog, Interaction } from '../../src/shared/types'
import {
  callTime, conversation, emailRecipients, followUpsByClient, followUpsDue, followUpState, phoneRecipients, salutationFor, salutationTo, sortableTime,
  whatsAppNumber
} from '../../src/renderer/src/screens/crm/communications/conversation'

const message = (id: number, sent_at: string): CommunicationLog =>
  ({ id, client_ref: 'C1', client_name: 'Alpha', channel: 'email', template_key: null, subject: `M${id}`, body_preview: null, status: 'sent', sent_by: 'P', sent_at, notes: null })
const call = (id: number, date: string, created_at: string, extra: Partial<Interaction> = {}): Interaction =>
  ({ id, date, client_ref: 'C1', client_name: 'Alpha', type: 'Call', contact_method: 'Phone', staff_member: 'P', summary: `C${id}`, followup_date: null, followup_done: 0, created_at, ...extra })
const contact = (c: Partial<ClientContact>): ClientContact =>
  ({ id: 1, client_ref: 'C1', contact_type: 'other', title: null, name: null, role: null, phone: null, email: null, is_primary: 0, ch_personal_code: null, idv_status: 'unknown', idv_verified_on: null, notes: null, created_at: '', updated_at: '', ...c })

describe('the conversation', () => {
  it('puts messages and calls together, newest first', () => {
    expect(sortableTime('2026-10-12 09:30:00')).toBe('2026-10-12T09:30:00')
    expect(sortableTime('2026-10-12T09:30:00.123Z')).toBe('2026-10-12T09:30:00')
    // A call logged on the day keeps the moment it was logged; one logged later sits at midday.
    expect(callTime({ date: '2026-10-12', created_at: '2026-10-12 15:00:00' })).toBe('2026-10-12T15:00:00')
    expect(callTime({ date: '2026-10-10', created_at: '2026-10-12 15:00:00' })).toBe('2026-10-10T12:00:00')
    const items = conversation(
      [message(1, '2026-10-12 09:30:00'), message(2, '2026-10-11T08:00:00.000Z')],
      [call(1, '2026-10-12', '2026-10-12 15:00:00'), call(2, '2026-10-10', '2026-10-12 16:00:00')]
    )
    expect(items.map((i) => i.key)).toEqual(['c1', 'm1', 'm2', 'c2'])
  })
})

describe('follow-ups', () => {
  const today = '2026-10-13'
  it('says where each follow-up stands', () => {
    expect(followUpState({ followup_date: null, followup_done: 0 }, today)).toBe('none')
    expect(followUpState({ followup_date: '2026-10-01', followup_done: 1 }, today)).toBe('done')
    expect(followUpState({ followup_date: '2026-10-12', followup_done: 0 }, today)).toBe('overdue')
    expect(followUpState({ followup_date: '2026-10-13', followup_done: 0 }, today)).toBe('today')
    expect(followUpState({ followup_date: '2026-10-20', followup_done: 0 }, today)).toBe('soon')
    expect(followUpState({ followup_date: '2026-10-21', followup_done: null }, today)).toBe('later')
  })

  it('lists the ones due in the next week, soonest first, and counts each client’s overdue ones', () => {
    const calls = [
      call(1, '2026-10-01', '2026-10-01 10:00:00', { followup_date: '2026-10-20' }),
      call(2, '2026-10-01', '2026-10-01 10:00:00', { followup_date: '2026-10-05' }),
      call(3, '2026-10-01', '2026-10-01 10:00:00', { followup_date: '2026-10-05', followup_done: 1 }),
      call(4, '2026-10-01', '2026-10-01 10:00:00', { followup_date: '2026-11-30' }),
      call(5, '2026-10-01', '2026-10-01 10:00:00', { followup_date: '2026-10-13', client_ref: 'C2' })
    ]
    expect(followUpsDue(calls, today).map((c) => c.id)).toEqual([2, 5, 1])
    expect(followUpsDue(calls, today, 60).map((c) => c.id)).toEqual([2, 5, 1, 4])
    expect([...followUpsByClient(calls, today)]).toEqual([['C1', 1], ['C2', 1]])
  })
})

describe('who a message goes to', () => {
  it('offers the client record’s address, then each contact’s, once each', () => {
    const contacts = [
      contact({ id: 2, name: 'Sam Books', contact_type: 'bookkeeper', email: 'sam@alpha.example' }),
      contact({ id: 3, name: 'Jo Bloggs', role: 'Director', email: 'JO@alpha.example', is_primary: 1, phone: '07700 900123' }),
      contact({ id: 4, name: 'No Email' })
    ]
    const record = { email: 'jo@alpha.example', phone: '+44 7700 900123', contact_name: null }
    const emails = emailRecipients(record, contacts)
    expect(emails).toEqual([
      { label: 'On the client record', value: 'jo@alpha.example', salutation: null },
      { label: 'Sam Books (bookkeeper)', value: 'sam@alpha.example', salutation: 'Sam Books' }
    ])
    expect(phoneRecipients(record, contacts)).toEqual([{ label: 'On the client record', value: '+44 7700 900123', salutation: null }])
    expect(phoneRecipients({ ...record, phone: null }, contacts)).toEqual([{ label: 'Jo Bloggs (Director)', value: '07700 900123', salutation: 'Jo Bloggs' }])
  })

  it('opens a letter to the person it goes to', () => {
    expect(salutationFor({ title: 'Ms', name: 'Ava  Alder' })).toBe('Ms Alder')
    expect(salutationFor({ title: null, name: 'Ben Books' })).toBe('Ben Books')
    expect(salutationFor({ title: 'Mr', name: null })).toBeNull()
    const contacts = [contact({ id: 2, name: 'Ben Books', email: 'ben@x.example' }), contact({ id: 3, title: 'Ms', name: 'Ava Alder', email: 'ava@x.example', is_primary: 1 })]
    const record = { email: null, phone: null, contact_name: null }
    const emails = emailRecipients(record, contacts)
    expect(salutationTo('BEN@x.example', record, contacts, emails)).toBe('Ben Books')
    expect(salutationTo('someone@else.example', record, contacts, emails)).toBe('Ms Alder') // the main contact
    expect(salutationTo('someone@else.example', { contact_name: 'Mrs Patel' }, contacts, emails)).toBe('Mrs Patel')
    expect(salutationTo('', record, [], [])).toBeNull()
  })

  it('writes WhatsApp numbers with the country code', () => {
    expect(whatsAppNumber('07700 900123')).toBe('447700900123')
    expect(whatsAppNumber('+44 (0)20 7946 0000')).toBe('442079460000')
    expect(whatsAppNumber('0044 7700 900123')).toBe('447700900123')
    expect(whatsAppNumber('+353 85 123 4567')).toBe('353851234567')
    expect(whatsAppNumber('7700900123')).toBe('447700900123')
    expect(whatsAppNumber('123')).toBe('')
    expect(whatsAppNumber(null)).toBe('')
  })
})
