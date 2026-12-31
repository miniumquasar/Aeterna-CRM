/**
 * The comms kit's drawn pieces: the icon and words for each kind of item,
 * the status and follow-up pills, when an item happened, the merge-field
 * picker, the form dialog every comms record uses (its save button explains
 * itself while read-only) and a line of facts under a title. Visual only
 * (CLAUDE.md, State Separation; 03_UI_Spec §7.1): each takes what it shows
 * as props and gives callbacks out; the kit's state and queries are kept
 * apart from these, and kit.tsx re-exports both, so the Communications
 * screen, the client file's Communications and Documents tabs, the compose,
 * log and template dialogs and the email settings import from it unchanged.
 * Owned by the comms domain.
 */
import { useId, type FormEvent, type ReactNode } from 'react'
import { Mail, MessageCircle, Phone, StickyNote, Users, type LucideIcon } from 'lucide-react'
import type { Communication } from '@shared/contracts/comms'
import { COMM_CHANNEL_LABELS, MERGE_FIELDS, MERGE_GROUP_LABELS, followUpWords, statusWords, type CommChannel } from '@shared/domain/comms'
import { FormProblem, GlassBadge, GlassButton, GlassModal, Select, type BadgeTone, type ModalSize, type SelectOption } from '@renderer/components/ui'
import { ReadOnlyNote } from '@renderer/components/licence/ReadOnlyNote'
import { WriteButton } from '@renderer/components/licence/WriteButton'
import { formatDateTime } from '@renderer/lib/format'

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

/** Where a message stands. An email that came back was sent, and didn't arrive, which is what matters. */
export function StatusBadge({ item, size = 'sm' }: { item: Pick<Communication, 'channel' | 'status' | 'sentVia' | 'direction' | 'cameBack'>; size?: 'sm' | 'md' }): JSX.Element {
  if (item.cameBack) {
    return (
      <GlassBadge tone="danger" dot size={size}>
        Came back
      </GlassBadge>
    )
  }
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

// ── Merge fields ────────────────────────────────────────────────────────────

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
      <FormProblem id={problemId}>{problem}</FormProblem>
    </GlassModal>
  )
}

/** A line of facts under a title. */
export function Sub({ children, className }: { children: ReactNode; className?: string }): JSX.Element {
  return <span className={`block truncate text-xs text-fg-muted ${className ?? ''}`}>{children}</span>
}
