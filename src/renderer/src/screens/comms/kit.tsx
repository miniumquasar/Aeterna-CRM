/**
 * Small pieces the comms screens share: the icon and words for each kind of
 * item, the status and follow-up pills, the form dialog every comms record
 * uses (its save button explains itself while read-only), the merge-field
 * picker, and the queries a change makes stale. Owned by the comms domain.
 */
import { useId, useMemo, type FormEvent, type ReactNode } from 'react'
import { Mail, MessageCircle, Phone, StickyNote, TriangleAlert, Users, type LucideIcon } from 'lucide-react'
import { CONTACT_ROLE_LABELS, type ContactRole } from '@shared/contracts/clients'
import { COMM_CHANNEL_LABELS, MERGE_FIELDS, MERGE_GROUP_LABELS, followUpWords, statusWords, type CommChannel, type Communication, type TimelineContact } from '@shared/contracts/comms'
import { todayInLondon, type CivilDate } from '@shared/domain/dates'
import type { Channel } from '@shared/ipc/contract'
import { GlassBadge, GlassButton, GlassModal, Select, type BadgeTone, type ModalSize, type SelectOption } from '@renderer/components/ui'
import { ReadOnlyNote } from '@renderer/components/licence/ReadOnlyNote'
import { WriteButton } from '@renderer/components/licence/WriteButton'
import { useApiQuery } from '@renderer/lib/api'
import { formatDateTime } from '@renderer/lib/format'

/** Every query a change to a conversation, template, document or the email settings can affect. */
export const COMMS_QUERIES: readonly Channel[] = ['comms.conversations', 'comms.timeline', 'comms.get', 'comms.summary', 'templates.list', 'templates.get', 'templates.suggest', 'documents.list', 'email.status', 'email.settings', 'clients.deleteCheck']

export const useToday = (): CivilDate => useMemo(() => todayInLondon(), [])

// ── Kinds of item ───────────────────────────────────────────────────────────

export const CHANNEL_ICONS: Record<CommChannel, LucideIcon> = { email: Mail, whatsapp: MessageCircle, call: Phone, meeting: Users, note: StickyNote }

export function ChannelIcon({ channel, size = 15, className }: { channel: CommChannel; size?: number; className?: string }): JSX.Element {
  const Icon = CHANNEL_ICONS[channel]
  return <Icon size={size} aria-hidden strokeWidth={1.9} className={className} />
}

/** What an item is, in a few words: 'Call to the client', 'Email from the client', 'Meeting', 'Note'. */
export function kindWords(item: Pick<Communication, 'channel' | 'direction'>): string {
  const label = COMM_CHANNEL_LABELS[item.channel]
  if (item.channel === 'note' || item.channel === 'meeting' || !item.direction) return label
  return item.direction === 'incoming' ? `${label} from the client` : `${label} to the client`
}

/** The line an item is headed with: its subject, or what it was. */
export const itemTitle = (item: Pick<Communication, 'channel' | 'direction' | 'subject'>): string => item.subject?.trim() || kindWords(item)

const STATUS_TONE: Record<Communication['status'], BadgeTone> = { logged: 'neutral', opened: 'info', pending: 'warning', sent: 'success', failed: 'danger' }

export function StatusBadge({ item, size = 'sm' }: { item: Pick<Communication, 'channel' | 'status' | 'sentVia' | 'direction'>; size?: 'sm' | 'md' }): JSX.Element {
  const tone = item.status === 'logged' && item.direction === 'incoming' ? 'accent' : STATUS_TONE[item.status]
  return (
    <GlassBadge tone={tone} dot size={size}>
      {statusWords(item)}
    </GlassBadge>
  )
}

export function FollowUpBadge({ item, size = 'sm' }: { item: Pick<Communication, 'followUpState' | 'followUpOn' | 'followUpDaysLeft'>; size?: 'sm' | 'md' }): JSX.Element | null {
  if (item.followUpState === 'none') return null
  const tone: BadgeTone = item.followUpState === 'overdue' ? 'danger' : item.followUpState === 'done' ? 'success' : item.followUpDaysLeft === 0 ? 'warning' : 'info'
  return (
    <GlassBadge tone={tone} dot size={size}>
      {followUpWords(item.followUpState, item.followUpOn, item.followUpDaysLeft)}
    </GlassBadge>
  )
}

/** When it happened, with how long and who with: '27 Oct 2026, 10:00 · 12 min · with Jo Alder'. */
export function happenedWords(item: Pick<Communication, 'happenedAt' | 'durationMinutes' | 'withWhom'>): string {
  const parts = [formatDateTime(item.happenedAt)]
  if (item.durationMinutes) parts.push(`${item.durationMinutes} min`)
  if (item.withWhom) parts.push(`with ${item.withWhom}`)
  return parts.join(' · ')
}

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

const MERGE_OPTIONS: Array<SelectOption<string>> = MERGE_FIELDS.map((f) => ({ value: f.key, label: `${MERGE_GROUP_LABELS[f.group]}: ${f.label}` }))

/**
 * A select that inserts a merge field. With `values` (a client chosen) it
 * inserts the value itself when known; otherwise the {field}, to be filled
 * in later.
 */
export function MergeFieldPicker({ onInsert, values, label = 'Insert a field', size = 'sm', className }: { onInsert: (text: string) => void; values?: Record<string, string> | null; label?: string; size?: 'sm' | 'md'; className?: string }): JSX.Element {
  return (
    <Select
      aria-label={label}
      size={size}
      className={className}
      value=""
      placeholder={`${label}…`}
      options={MERGE_OPTIONS}
      onChange={(key) => {
        if (!key) return
        const v = values?.[key]
        onInsert(v ? v : `{${key}}`)
      }}
    />
  )
}

// ── The form dialog ─────────────────────────────────────────────────────────

export interface CommsFormDialogProps {
  open: boolean
  onClose: () => void
  title: ReactNode
  description?: ReactNode
  size?: ModalSize
  saveLabel: ReactNode
  saving: boolean
  onSave: () => void
  /** Shows a Remove button at the left. */
  onRemove?: () => void
  removeLabel?: string
  removing?: boolean
  /** A refusal that names no field, shown above the buttons. */
  problem?: string | null
  /** Another action beside the main one. */
  secondary?: ReactNode
  /** What saving does, for the read-only note ('send emails'). */
  what: string
  /** The save button can't work yet (nothing to send). */
  saveDisabled?: boolean
  children: ReactNode
  testId?: string
}

export function CommsFormDialog({ open, onClose, title, description, size = 'md', saveLabel, saving, onSave, onRemove, removeLabel = 'Remove', removing, problem, secondary, what, saveDisabled, children, testId }: CommsFormDialogProps): JSX.Element {
  const problemId = useId()
  return (
    <GlassModal
      open={open}
      onClose={saving ? () => undefined : onClose}
      title={title}
      description={description}
      size={size}
      closeOnBackdrop={false}
      onSubmit={(e: FormEvent<HTMLFormElement>) => {
        e.preventDefault()
        onSave()
      }}
      footer={
        <>
          {onRemove && (
            <WriteButton variant="ghost" className="mr-auto text-danger" onClick={onRemove} loading={removing} disabled={saving}>
              {removeLabel}
            </WriteButton>
          )}
          <GlassButton variant="ghost" onClick={onClose} disabled={saving}>
            Cancel
          </GlassButton>
          {secondary}
          <WriteButton variant="primary" type="submit" loading={saving} disabled={saveDisabled} aria-describedby={problem ? problemId : undefined} data-testid={testId}>
            {saveLabel}
          </WriteButton>
        </>
      }
    >
      <div className="flex flex-col gap-4 pt-1">
        <ReadOnlyNote what={what} />
        {children}
      </div>
      {problem && <Problem id={problemId}>{problem}</Problem>}
    </GlassModal>
  )
}

export function Problem({ id, children }: { id?: string; children: ReactNode }): JSX.Element {
  return (
    <p id={id} role="alert" className="mt-4 flex items-start gap-2 rounded-xl bg-danger-soft px-3 py-2 text-[13px] leading-5 text-danger">
      <TriangleAlert size={15} className="mt-0.5 shrink-0" aria-hidden />
      {children}
    </p>
  )
}

/** Two fields side by side on a wide window, one above the other on a narrow one. */
export function Pair({ children }: { children: ReactNode }): JSX.Element {
  return <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">{children}</div>
}

/** A line of facts under a title. */
export function Sub({ children, className }: { children: ReactNode; className?: string }): JSX.Element {
  return <span className={`block truncate text-xs text-fg-muted ${className ?? ''}`}>{children}</span>
}
