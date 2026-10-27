/**
 * One client's conversation: who they are and how to reach them, the ways
 * to write to them or log something, the follow-ups still open, and the
 * timeline, filtered by kind. The Communications screen and the client
 * file's Communications tab both show it. Owned by the comms domain.
 */
import { useState } from 'react'
import { CalendarClock, FolderOpen, Mail, MessageCircle, MessagesSquare, Phone, StickyNote, Users } from 'lucide-react'
import type { CommChannel, Communication } from '@shared/contracts/comms'
import { EmptyState, GlassBadge, GlassButton, GlassCard, GlassPanel, Loading, Reference, Segmented } from '@renderer/components/ui'
import { WriteButton } from '@renderer/components/licence/WriteButton'
import { useApiQuery } from '@renderer/lib/api'
import { plural } from '@renderer/lib/format'
import { navigate } from '@renderer/stores/router'
import { ClientProblem, QuietEmpty } from '@renderer/screens/clients/kit/ui'
import { ComposeDialog, type ComposeMode } from './ComposeDialog'
import { LogDialog } from './LogDialog'
import { Timeline } from './Timeline'
import { useCommsState } from './commsState'

type Show = 'all' | 'messages' | 'calls' | 'notes' | 'followUps'
const SHOWS: ReadonlyArray<{ value: Show; label: string }> = [
  { value: 'all', label: 'Everything' },
  { value: 'messages', label: 'Messages' },
  { value: 'calls', label: 'Calls and meetings' },
  { value: 'notes', label: 'Notes' },
  { value: 'followUps', label: 'Follow-ups' }
]

type Open = { kind: 'compose'; mode: ComposeMode; templateKey?: string | null } | { kind: 'log'; channel: CommChannel; item: Communication | null }

export interface ClientConversationProps {
  clientId: number
  /** Where it is shown: the screen offers the client file; the client file offers the screen. */
  place: 'screen' | 'clientFile'
}

export function ClientConversation({ clientId, place }: ClientConversationProps): JSX.Element {
  const q = useApiQuery('comms.timeline', { clientId })
  const [show, setShow] = useState<Show>('all')
  const [opened, setOpen] = useState<Open | null>(null)
  // A link asked for a dialog for this client (the client file's quick actions): it shows until closed.
  const request = useCommsState((s) => s.dialog)
  const requested: Open | null = request && request.clientId === clientId ? (request.kind === 'compose' ? { kind: 'compose', mode: request.mode } : { kind: 'log', channel: request.channel, item: null }) : null
  const open = opened ?? requested

  if (q.isError) return <ClientProblem error={q.error} onRetry={() => void q.refetch()} retrying={q.isFetching} what="The conversation" />
  if (!q.data) return <Loading label="Loading the conversation…" />
  const d = q.data
  const c = d.client
  const items = d.items.filter((i) => {
    switch (show) {
      case 'messages':
        return i.channel === 'email' || i.channel === 'whatsapp'
      case 'calls':
        return i.channel === 'call' || i.channel === 'meeting'
      case 'notes':
        return i.channel === 'note'
      case 'followUps':
        return i.followUpState !== 'none'
      default:
        return true
    }
  })
  const close = (): void => {
    setOpen(null)
    if (requested) useCommsState.getState().set({ dialog: null })
  }
  const dialog =
    open?.kind === 'compose' ? <ComposeDialog clientId={clientId} mode={open.mode} templateKey={open.templateKey} onClose={close} /> : open?.kind === 'log' ? <LogDialog clientId={clientId} item={open.item} channel={open.channel} onClose={close} /> : null
  const reach = [c.email, c.phone].filter(Boolean).join(' · ')

  return (
    <div className="flex flex-col gap-[var(--gap-section)]" data-testid="client-conversation">
      <GlassPanel padding="sm" className="flex flex-col gap-3">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="min-w-0">
            <h2 className="flex flex-wrap items-center gap-2 text-base font-semibold leading-6 text-fg">
              <span className="truncate">{c.name}</span>
              <Reference className="text-sm text-fg-muted">{c.code}</Reference>
              {c.noLonger && (
                <GlassBadge tone="neutral" size="sm">
                  {c.noLonger}
                </GlassBadge>
              )}
            </h2>
            <p className="mt-0.5 text-[13px] text-fg-muted">
              {reach || 'No email or phone on the client record'}
              {c.contacts.length > 0 && ` · ${plural(c.contacts.length, 'contact')}`}
            </p>
          </div>
          {place === 'screen' ? (
            <GlassButton size="sm" variant="ghost" icon={FolderOpen} onClick={() => navigate('clientFile', { clientId, tab: 'communications' })}>
              Client file
            </GlassButton>
          ) : (
            <GlassButton size="sm" variant="ghost" icon={MessagesSquare} onClick={() => navigate('communications', { clientId })}>
              Open in Communications
            </GlassButton>
          )}
        </div>
        <div className="flex flex-wrap gap-2" data-print="hide">
          <WriteButton variant="primary" icon={Mail} onClick={() => setOpen({ kind: 'compose', mode: 'email' })} data-testid="conversation-email">
            Email
          </WriteButton>
          <WriteButton icon={MessageCircle} onClick={() => setOpen({ kind: 'compose', mode: 'whatsapp' })} data-testid="conversation-whatsapp">
            WhatsApp
          </WriteButton>
          <WriteButton icon={Phone} onClick={() => setOpen({ kind: 'log', channel: 'call', item: null })} data-testid="conversation-call">
            Log a call
          </WriteButton>
          <WriteButton icon={Users} onClick={() => setOpen({ kind: 'log', channel: 'meeting', item: null })}>
            Log a meeting
          </WriteButton>
          <WriteButton icon={StickyNote} onClick={() => setOpen({ kind: 'log', channel: 'note', item: null })}>
            Add a note
          </WriteButton>
        </div>
      </GlassPanel>

      {d.followUps.length > 0 && show !== 'followUps' && (
        <GlassCard title="To follow up" subtitle={plural(d.followUps.length, 'open follow-up')} padding="sm" tone={d.followUps.some((f) => f.followUpState === 'overdue') ? 'warning' : 'default'}>
          <Timeline items={d.followUps} today={d.today} compact label="Open follow-ups" onEdit={(item) => setOpen({ kind: 'log', channel: item.channel, item })} />
        </GlassCard>
      )}

      <div className="flex flex-wrap items-center justify-between gap-3">
        <Segmented size="sm" label="Show" value={show} onChange={setShow} options={SHOWS} />
        <span className="text-xs text-fg-muted">{d.items.length === 0 ? 'Nothing yet' : `${plural(d.items.length, 'item')} in the conversation`}</span>
      </div>

      {items.length === 0 ? (
        d.items.length === 0 ? (
          <EmptyState icon={MessagesSquare} title="Nothing yet with this client" body="Write an email or WhatsApp message, or log a call, meeting or note, and it starts the conversation here. Follow-ups you set show above until they are done." />
        ) : (
          <GlassPanel padding="sm">
            <QuietEmpty icon={show === 'followUps' ? CalendarClock : MessagesSquare} title="Nothing of this kind yet" body="Choose Everything to see the whole conversation." />
          </GlassPanel>
        )
      ) : (
        <Timeline items={items} today={d.today} onEdit={(item) => setOpen({ kind: 'log', channel: item.channel, item })} />
      )}
      {dialog}
    </div>
  )
}
