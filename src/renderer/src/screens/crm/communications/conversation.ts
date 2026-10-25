/**
 * Communications, the parts that are plain data: one conversation from the
 * messages sent and the calls and meetings logged, where each follow-up stands,
 * who a message can go to, and WhatsApp numbers. No React, so
 * tests/renderer/communications.test.ts checks them.
 */
import type { ClientContact, CommunicationLog, Interaction } from '@shared/types'

export type ConversationItem =
  | { kind: 'message'; key: string; at: string; message: CommunicationLog }
  | { kind: 'call'; key: string; at: string; call: Interaction }

/** "2026-10-12 09:30:00", "2026-10-12T09:30:00.000Z" → "2026-10-12T09:30:00", for ordering. */
export const sortableTime = (value: string | null | undefined): string => {
  if (!value) return ''
  return value.replace(' ', 'T').replace(/(\.\d+)?Z?$/, '').slice(0, 19)
}

/**
 * When a call happened, for ordering: the moment it was logged when it was
 * logged on its own date, otherwise midday on its date (a call logged later).
 */
export function callTime(call: Pick<Interaction, 'date' | 'created_at'>): string {
  const day = (call.date ?? '').slice(0, 10)
  const logged = sortableTime(call.created_at)
  if (logged && logged.slice(0, 10) === day) return logged
  return day ? `${day}T12:00:00` : logged
}

/** Messages and calls together, newest first. */
export function conversation(messages: readonly CommunicationLog[], calls: readonly Interaction[]): ConversationItem[] {
  const items: ConversationItem[] = [
    ...messages.map((m) => ({ kind: 'message' as const, key: `m${m.id}`, at: sortableTime(m.sent_at), message: m })),
    ...calls.map((c) => ({ kind: 'call' as const, key: `c${c.id}`, at: callTime(c), call: c }))
  ]
  return items.sort((a, b) => b.at.localeCompare(a.at) || b.key.localeCompare(a.key))
}

export type FollowUpState = 'none' | 'done' | 'overdue' | 'today' | 'soon' | 'later'

const daysBetween = (from: string, to: string): number => Math.round((Date.parse(`${to}T12:00:00Z`) - Date.parse(`${from}T12:00:00Z`)) / 86_400_000)

/** Where a call's follow-up stands today: overdue, today, within a week, later, done or none. */
export function followUpState(call: Pick<Interaction, 'followup_date' | 'followup_done'>, today: string): FollowUpState {
  const date = call.followup_date?.slice(0, 10)
  if (!date) return 'none'
  if (call.followup_done === 1) return 'done'
  const days = daysBetween(today, date)
  return days < 0 ? 'overdue' : days === 0 ? 'today' : days <= 7 ? 'soon' : 'later'
}

/** Follow-ups not done that are overdue or due within `withinDays`, soonest first. */
export function followUpsDue(calls: readonly Interaction[], today: string, withinDays = 7): Interaction[] {
  return calls
    .filter((c) => {
      const s = followUpState(c, today)
      return (s === 'overdue' || s === 'today' || s === 'soon' || s === 'later') && daysBetween(today, (c.followup_date as string).slice(0, 10)) <= withinDays
    })
    .sort((a, b) => (a.followup_date as string).localeCompare(b.followup_date as string) || a.id - b.id)
}

/** How many follow-ups each client has overdue or due today. */
export function followUpsByClient(calls: readonly Interaction[], today: string): Map<string, number> {
  const out = new Map<string, number>()
  for (const c of calls) {
    const s = followUpState(c, today)
    if (c.client_ref && (s === 'overdue' || s === 'today')) out.set(c.client_ref, (out.get(c.client_ref) ?? 0) + 1)
  }
  return out
}

export interface Recipient {
  /** "Jo Bloggs (director)", or "On the client record". */
  label: string
  value: string
  /** How a letter to them opens, for {contact_name}: "Ms Bloggs", or their name; null when not known. */
  salutation: string | null
}

/** "Ms Ava Alder" → "Ms Alder"; with no title, the name as written. */
export function salutationFor(c: Pick<ClientContact, 'title' | 'name'>): string | null {
  const name = c.name?.trim()
  if (!name) return null
  const title = c.title?.trim()
  return title ? `${title} ${name.split(/\s+/).pop()}` : name
}

const sameEmail = (a: string, b: string): boolean => a.trim().toLowerCase() === b.trim().toLowerCase()

type ClientLike = { email: string | null; phone: string | null; contact_name?: string | null }

const primaryFirst = (contacts: readonly ClientContact[]): ClientContact[] => [...contacts].sort((a, b) => b.is_primary - a.is_primary)

/** Who an email can go to: the client record's address first, then each contact's. */
export function emailRecipients(client: ClientLike, contacts: readonly ClientContact[]): Recipient[] {
  const out: Recipient[] = []
  const add = (label: string, email: string | null, salutation: string | null): void => {
    const e = email?.trim()
    if (e && !out.some((r) => sameEmail(r.value, e))) out.push({ label, value: e, salutation })
  }
  add('On the client record', client.email, client.contact_name?.trim() || null)
  for (const c of primaryFirst(contacts)) add(contactLabel(c), c.email, salutationFor(c))
  return out
}

/** Who a WhatsApp message can go to: the client record's number, then each contact's. */
export function phoneRecipients(client: ClientLike, contacts: readonly ClientContact[]): Recipient[] {
  const out: Recipient[] = []
  const add = (label: string, phone: string | null, salutation: string | null): void => {
    const p = phone?.trim()
    if (p && whatsAppNumber(p) && !out.some((r) => whatsAppNumber(r.value) === whatsAppNumber(p))) out.push({ label, value: p, salutation })
  }
  add('On the client record', client.phone, client.contact_name?.trim() || null)
  for (const c of primaryFirst(contacts)) add(contactLabel(c), c.phone, salutationFor(c))
  return out
}

/**
 * Who a letter to the client is addressed to, for {contact_name}: the person
 * the email goes to when known, else the client record's contact, else the
 * main contact. Null leaves the placeholder for the person to fill in.
 */
export function salutationTo(to: string, client: Pick<ClientLike, 'contact_name'>, contacts: readonly ClientContact[], recipients: readonly Recipient[]): string | null {
  const chosen = recipients.find((r) => sameEmail(r.value, to))?.salutation
  if (chosen) return chosen
  if (client.contact_name?.trim()) return client.contact_name.trim()
  const main = primaryFirst(contacts).find((c) => c.name?.trim())
  return main ? salutationFor(main) : null
}

const contactLabel = (c: ClientContact): string => {
  const name = [c.title, c.name].filter(Boolean).join(' ') || 'Contact'
  const what = c.role || (c.contact_type && c.contact_type !== 'other' ? c.contact_type : '')
  return what ? `${name} (${what})` : name
}

/**
 * A phone number as WhatsApp's link wants it: digits, with the country code.
 * UK numbers written the usual way (07700 900123) become 447700900123; numbers
 * written with + or 00 keep their own country code. Empty when there are too
 * few digits to be a number.
 */
export function whatsAppNumber(phone: string | null | undefined): string {
  if (!phone) return ''
  const trimmed = phone.trim()
  let digits = trimmed.replace(/\D/g, '')
  if (trimmed.startsWith('+')) {
    // +44 (0)20 … : the (0) is not dialled from abroad.
    digits = digits.replace(/^440/, '44')
  } else if (digits.startsWith('00')) {
    digits = digits.slice(2).replace(/^440/, '44')
  } else if (digits.startsWith('0')) {
    digits = `44${digits.slice(1)}`
  } else if (/^7\d{9}$/.test(digits)) {
    digits = `44${digits}`
  }
  return digits.length >= 10 && digits.length <= 15 ? digits : ''
}
