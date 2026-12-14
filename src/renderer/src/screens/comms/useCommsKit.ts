/**
 * The comms kit's state and queries: the queries a change to a conversation,
 * template, document or the email settings makes stale, today's date in
 * London, how "Send" will behave, who a message can go to, and putting text
 * in at the cursor (03_UI_Spec §7.1, OD-2 strict). The kit's drawn pieces
 * are in CommsKitView.tsx; kit.tsx re-exports both, so the Communications
 * screen, the client file's Communications and Documents tabs, the compose,
 * log and template dialogs and the email settings import from it unchanged.
 * Owned by the comms domain.
 *
 * The channel: `email.status`, kept for a minute. The kit changes nothing
 * itself; the screens that do invalidate through COMMS_QUERIES.
 *
 *   const emails = emailRecipients(client, client.contacts)
 *   const next = insertAt(body, start, end, text)
 */
import { useMemo } from 'react'
import type { ContactRole } from '@shared/contracts/clients'
import { CONTACT_ROLE_LABELS } from '@shared/domain/clients'
import type { TimelineContact } from '@shared/contracts/comms'
import { todayInLondon, type CivilDate } from '@shared/domain/dates'
import type { Channel } from '@shared/ipc/contract'
import { useApiQuery } from '@renderer/lib/api'

/** Every query a change to a conversation, template, document or the email settings can affect. */
export const COMMS_QUERIES: readonly Channel[] = ['comms.conversations', 'comms.timeline', 'comms.get', 'comms.summary', 'templates.list', 'templates.get', 'templates.suggest', 'documents.list', 'email.status', 'email.settings', 'clients.deleteCheck']

export const useToday = (): CivilDate => useMemo(() => todayInLondon(), [])

// ── Who a message can go to ─────────────────────────────────────────────────

export interface Recipient {
  value: string
  /** 'Jo Alder (Director)', 'On the client record'. */
  label: string
}

const roleLabel = (role: string): string => (role in CONTACT_ROLE_LABELS ? CONTACT_ROLE_LABELS[role as ContactRole] : role)

/** Email addresses to write to: the client record's first, then each contact's, once each. */
export function emailRecipients(client: { email: string | null }, contacts: readonly TimelineContact[]): Recipient[] {
  const out: Recipient[] = []
  const add = (value: string | null, label: string): void => {
    const v = value?.trim()
    if (v && !out.some((r) => r.value.toLowerCase() === v.toLowerCase())) out.push({ value: v, label })
  }
  add(client.email, 'On the client record')
  for (const c of contacts) add(c.email, `${c.name} (${roleLabel(c.role)})`)
  return out
}

/** Numbers to message on WhatsApp: each contact's mobile, then phones, then the client record's. */
export function phoneRecipients(client: { phone: string | null }, contacts: readonly TimelineContact[]): Recipient[] {
  const out: Recipient[] = []
  const digits = (v: string): string => v.replace(/\D/g, '')
  const add = (value: string | null, label: string): void => {
    const v = value?.trim()
    if (v && digits(v).length >= 8 && !out.some((r) => digits(r.value) === digits(v))) out.push({ value: v, label })
  }
  for (const c of contacts) add(c.mobile, `${c.name} (${roleLabel(c.role)})`)
  for (const c of contacts) add(c.phone, `${c.name} (${roleLabel(c.role)})`)
  add(client.phone, 'On the client record')
  return out
}

// ── Email status ────────────────────────────────────────────────────────────

/** How "Send" will behave, for every screen that sends (read once a minute). */
export function useEmailStatus(): ReturnType<typeof useApiQuery<'email.status'>> {
  return useApiQuery('email.status', undefined, { staleTime: 60_000 })
}

// ── Merge fields ────────────────────────────────────────────────────────────

/** Puts `text` where the cursor is in a textarea or input, and returns the new value with where the cursor should go. */
export function insertAt(value: string, start: number, end: number, text: string): { value: string; cursor: number } {
  const next = `${value.slice(0, start)}${text}${value.slice(end)}`
  return { value: next, cursor: start + text.length }
}
