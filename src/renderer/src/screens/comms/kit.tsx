/**
 * Small pieces the comms screens share: the icon and words for each kind of
 * item, the status and follow-up pills, the form dialog every comms record
 * uses (its save button explains itself while read-only), the merge-field
 * picker, and the queries a change makes stale. Owned by the comms domain.
 *
 * The drawn pieces are in CommsKitView.tsx and re-exported here, so
 * importers do not change.
 */
import { useMemo } from 'react'
import { CONTACT_ROLE_LABELS, type ContactRole } from '@shared/contracts/clients'
import type { TimelineContact } from '@shared/contracts/comms'
import { todayInLondon, type CivilDate } from '@shared/domain/dates'
import type { Channel } from '@shared/ipc/contract'
import { useApiQuery } from '@renderer/lib/api'

export { CHANNEL_ICONS, ChannelIcon, CommsFormDialog, FollowUpBadge, MergeFieldPicker, StatusBadge, Sub, happenedWords, itemTitle, kindWords } from './CommsKitView'
export type { CommsFormDialogProps } from './CommsKitView'

/** The design system's form problem and field pair, under the names this kit's screens use (D-05). */
export { FormProblem as Problem, FieldPair as Pair } from '@renderer/components/ui'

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
