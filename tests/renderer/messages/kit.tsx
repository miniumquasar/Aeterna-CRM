/**
 * The review list screens' test kit: the files domain's stand-in bridge and
 * render (tests/renderer/files/kit.tsx), with made-up messages. Everyone is
 * made up; the numbers are Ofcom's for drama.
 */
import type { HeldMessage, HeldMessageDetail, HeldMessagePage, MessageCandidate, MessageSender } from '@shared/contracts/messages'

export { callsTo, hearEvents, installBridge, ok, refuse, renderWithApp, type Answer, type FakeBridge } from '../files/kit'

/** A message from Ann Lee with a letter, a passport and a program. */
export function message(over: Partial<HeldMessageDetail> = {}): HeldMessageDetail {
  return {
    id: 7, channel: 'email', senderName: 'Ann Lee', senderAddress: 'ann.lee@example.com', subject: 'Accounts for our café', body: 'We are six people.\nWhat would it cost?',
    sentAt: '2026-12-29T18:30:00.000Z', deleteOn: '2999-03-30', fromSender: 1,
    files: [{ id: 1, fileName: 'Letter.pdf', sizeBytes: 2048, can: 'opens' }, { id: 2, fileName: 'Passport.jpg', sizeBytes: 4096, can: 'opens' }, { id: 3, fileName: 'run.exe', sizeBytes: 100, can: 'refused' }],
    ...over
  }
}
export const BY_WHATSAPP = { id: 8, channel: 'whatsapp' as const, senderName: null, senderAddress: '07700 900123', subject: null, body: 'Do you do self assessment?', files: [] }

export function row(over: Partial<HeldMessage> = {}): HeldMessage {
  return {
    id: 7, channel: 'email', senderName: 'Ann Lee', senderAddress: 'ann.lee@example.com', subject: 'Accounts for our café', preview: 'We are six people. What would it cost?',
    sentAt: '2026-12-29T18:30:00.000Z', files: 3, deleteOn: '2999-03-30', ...over
  }
}
const on = (rows: HeldMessage[], channel: HeldMessage['channel']): number => rows.filter((r) => r.channel === channel).length
export const page = (rows: HeldMessage[], over: Partial<HeldMessagePage> = {}): HeldMessagePage => ({
  rows, total: rows.length, page: 1, pageSize: 50, pages: 1, counts: { email: on(rows, 'email'), whatsapp: on(rows, 'whatsapp') }, ...over
})

export const HARBOUR: MessageCandidate = { kind: 'client', id: 41, name: 'Harbour Test Ltd', code: 'CL0101', by: ['email'], remembered: false }
export const ROBIN: MessageCandidate = { kind: 'enquiry', id: 5, name: 'Robin Lee', code: null, by: ['name'], remembered: false }

export function sender(over: Partial<MessageSender> = {}): MessageSender {
  return { id: 3, channel: 'email', address: 'offers@post.example', rule: 'blocked', client: null, turnedAway: 4, since: '2026-12-01T09:00:00.000Z', ...over }
}
