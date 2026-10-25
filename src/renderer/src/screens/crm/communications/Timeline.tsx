import { CalendarClock, FileText, Mail, MessageCircle, Phone, Send, Users } from 'lucide-react'
import type { CommunicationLog, Interaction } from '@shared/types'
import { dayText, shortWhen } from '@renderer/lib/dates'
import { smallButton } from '../references/ui'
import { CALL_KIND_LABELS } from './CallDialog'
import { followUpState, type ConversationItem } from './conversation'

/** What happened to a message, in words. */
export const messageStatus = (m: CommunicationLog): string =>
  m.status === 'sent' ? 'Sent'
    : m.status === 'failed' ? 'Not sent'
      : m.status === 'pending' ? 'Sending'
        : m.sent_via === 'whatsapp' || m.channel === 'whatsapp' ? 'Opened in WhatsApp' : 'Opened in the mail app'

const STATUS_TONE: Record<CommunicationLog['status'], string> = {
  sent: 'border-emerald-400/30 text-emerald-200/90',
  failed: 'border-rose-400/40 text-rose-200',
  pending: 'border-amber-300/30 text-amber-100/90',
  opened: 'border-sky-300/30 text-sky-200/90'
}

const VIA: Record<string, string> = { smtp: 'SMTP', microsoft365: 'Microsoft 365', resend: 'Resend' }

function callIcon(type: string | null): JSX.Element {
  switch ((type ?? '').toLowerCase()) {
    case 'meeting':
      return <Users size={13} aria-hidden />
    case 'email':
      return <Mail size={13} aria-hidden />
    case 'note':
    case 'letter':
      return <FileText size={13} aria-hidden />
    default:
      return <Phone size={13} aria-hidden />
  }
}

const FOLLOW_UP_TEXT: Record<string, { text: (d: string) => string; tone: string }> = {
  overdue: { text: (d) => `Follow-up was due ${d}`, tone: 'text-rose-300' },
  today: { text: () => 'Follow up today', tone: 'text-amber-200/90' },
  soon: { text: (d) => `Follow up by ${d}`, tone: 'text-amber-100/80' },
  later: { text: (d) => `Follow up by ${d}`, tone: 'text-white/50' },
  done: { text: (d) => `Followed up (${d})`, tone: 'text-emerald-200/80' }
}

/**
 * One conversation, newest first: messages sent (email, WhatsApp) and calls,
 * meetings and notes logged. Calls can be changed, their follow-ups marked
 * done, and either kind removed. `showClient` names the client on each entry
 * (the practice-wide view).
 */
export function Timeline({
  items,
  today,
  showClient = false,
  onOpenClient,
  onEditCall,
  onFollowUpDone,
  onDeleteCall,
  onDeleteMessage
}: {
  items: readonly ConversationItem[]
  today: string
  showClient?: boolean
  onOpenClient?: (ref: string) => void
  onEditCall: (call: Interaction) => void
  onFollowUpDone: (call: Interaction) => void
  onDeleteCall: (call: Interaction) => void
  onDeleteMessage: (message: CommunicationLog) => void
}): JSX.Element {
  const clientName = (ref: string | null, name: string | null): JSX.Element | null =>
    showClient && ref ? (
      <button type="button" className="mr-2 text-white/90 underline-offset-2 hover:text-aether hover:underline" onClick={() => onOpenClient?.(ref)}>
        {name ?? ref}
      </button>
    ) : null

  return (
    <ol className="space-y-2" data-testid="conversation">
      {items.map((item) => {
        if (item.kind === 'message') {
          const m = item.message
          return (
            <li key={item.key} className="group rounded-xl border border-white/10 bg-white/[0.015] px-4 py-3" data-testid="conversation-message">
              <div className="flex flex-wrap items-start justify-between gap-2">
                <p className="flex min-w-0 items-center gap-2 text-sm">
                  <span className={m.channel === 'whatsapp' ? 'text-green-300' : 'text-sky-300'} aria-hidden>
                    {m.channel === 'whatsapp' ? <MessageCircle aria-hidden size={13} /> : m.channel === 'both' ? <Send aria-hidden size={13} /> : <Mail aria-hidden size={13} />}
                  </span>
                  {clientName(m.client_ref, m.client_name)}
                  <span className="truncate text-white/85">{m.subject || (m.channel === 'whatsapp' ? 'WhatsApp message' : 'Email')}</span>
                  <span className={`rounded-full border px-2 py-0.5 text-[10px] ${STATUS_TONE[m.status]}`}>{messageStatus(m)}</span>
                </p>
                <span className="text-xs text-white/60">{shortWhen(m.sent_at)}</span>
              </div>
              {m.recipients && <p className="mt-0.5 truncate text-xs text-white/60">To {m.recipients}</p>}
              {m.error && <p className="mt-0.5 text-xs text-rose-300">{m.error}</p>}
              {m.body_preview && <p className="mt-1 line-clamp-2 text-xs text-white/55">{m.body_preview}</p>}
              <div className="mt-1 flex flex-wrap items-center justify-between gap-2">
                <p className="text-[11px] text-white/60">
                  {m.sent_by ? `By ${m.sent_by}` : ''}
                  {m.sent_via && VIA[m.sent_via] ? ` · via ${VIA[m.sent_via]}` : ''}
                  {m.template_key ? ` · template ${m.template_key.replace(/_/g, ' ')}` : ''}
                </p>
                <button type="button" className={`${smallButton} opacity-0 focus:opacity-100 group-hover:opacity-100`} onClick={() => onDeleteMessage(m)} aria-label="Remove this message from the log">
                  Remove
                </button>
              </div>
            </li>
          )
        }
        const c = item.call
        const state = followUpState(c, today)
        const follow = state !== 'none' ? FOLLOW_UP_TEXT[state] : null
        return (
          <li key={item.key} className="group rounded-xl border border-white/10 bg-white/[0.015] px-4 py-3" data-testid="conversation-call">
            <div className="flex flex-wrap items-start justify-between gap-2">
              <p className="flex min-w-0 items-center gap-2 text-sm">
                <span className="text-aether" aria-hidden>
                  {callIcon(c.type)}
                </span>
                {clientName(c.client_ref, c.client_name)}
                <span className="text-white/60">{CALL_KIND_LABELS[c.type ?? ''] ?? c.type ?? 'Note'}</span>
                {c.contact_method && <span className="text-xs text-white/60">· {c.contact_method}</span>}
              </p>
              <span className="text-xs text-white/60">{dayText(c.date.slice(0, 10))}</span>
            </div>
            <p className="mt-1 whitespace-pre-line text-sm text-white/80">{c.summary}</p>
            <div className="mt-1.5 flex flex-wrap items-center justify-between gap-2">
              <p className="flex flex-wrap items-center gap-x-3 text-[11px] text-white/60">
                {c.staff_member && <span>{c.staff_member}</span>}
                {follow && c.followup_date && (
                  <span className={`flex items-center gap-1 ${follow.tone}`}>
                    <CalendarClock size={11} aria-hidden />
                    {follow.text(dayText(c.followup_date.slice(0, 10)))}
                  </span>
                )}
              </p>
              <span className="flex gap-1">
                {(state === 'overdue' || state === 'today' || state === 'soon' || state === 'later') && (
                  <button type="button" className={smallButton} onClick={() => onFollowUpDone(c)} data-testid="call-followup-done">
                    Follow-up done
                  </button>
                )}
                <button type="button" className={smallButton} onClick={() => onEditCall(c)} data-testid="call-edit">
                  Change
                </button>
                <button type="button" className={`${smallButton} opacity-0 focus:opacity-100 group-hover:opacity-100`} onClick={() => onDeleteCall(c)} aria-label="Delete this note">
                  Delete
                </button>
              </span>
            </div>
          </li>
        )
      })}
    </ol>
  )
}
