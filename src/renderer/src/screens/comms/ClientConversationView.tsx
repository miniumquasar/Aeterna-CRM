/**
 * One client's conversation, drawn: who they are (name, code, and why they
 * are no longer a client) and how to reach them, with the way to the client
 * file or to Communications; Email, WhatsApp, Log a call, Log a meeting and
 * Add a note; whether they take group reminders; the open follow-ups; Show with how many items there are; the
 * timeline, or the empty state for a client with nothing yet and the quiet
 * one when Show leaves nothing; and the dialog open over it. Visual only
 * (CLAUDE.md, State Separation; 03_UI_Spec §7.1): everything it shows and
 * does comes from useClientConversation(). Owned by the comms domain.
 */
import { CalendarClock, FolderOpen, Mail, MessageCircle, MessagesSquare, Phone, StickyNote, Users } from 'lucide-react'
import { EmptyState, GlassBadge, GlassButton, GlassCard, GlassPanel, Reference, Segmented } from '@renderer/components/ui'
import { WriteButton } from '@renderer/components/licence/WriteButton'
import { plural } from '@renderer/lib/format'
import { QuietEmpty } from '@renderer/screens/clients/kit/ui'
import { GroupTakes } from '@renderer/screens/messages/GroupTakes'
import { ComposeDialog } from './ComposeDialog'
import { LogDialog } from './LogDialog'
import { Timeline } from './Timeline'
import type { ClientConversationReady, ConversationShow } from './useClientConversation'

const SHOWS: ReadonlyArray<{ value: ConversationShow; label: string }> = [
  { value: 'all', label: 'Everything' },
  { value: 'messages', label: 'Messages' },
  { value: 'calls', label: 'Calls and meetings' },
  { value: 'notes', label: 'Notes' },
  { value: 'followUps', label: 'Follow-ups' }
]

export function ClientConversationView(t: ClientConversationReady): JSX.Element {
  const c = t.client
  const dialog = t.dialog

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
              {t.reach || 'No email or phone on the client record'}
              {c.contacts.length > 0 && ` · ${plural(c.contacts.length, 'contact')}`}
            </p>
          </div>
          {t.place === 'screen' ? (
            <GlassButton size="sm" variant="ghost" icon={FolderOpen} onClick={t.openElsewhere}>
              Client file
            </GlassButton>
          ) : (
            <GlassButton size="sm" variant="ghost" icon={MessagesSquare} onClick={t.openElsewhere}>
              Open in Communications
            </GlassButton>
          )}
        </div>
        <div className="flex flex-wrap gap-2" data-print="hide">
          <WriteButton variant="primary" icon={Mail} onClick={() => t.compose('email')} data-testid="conversation-email">
            Email
          </WriteButton>
          <WriteButton icon={MessageCircle} onClick={() => t.compose('whatsapp')} data-testid="conversation-whatsapp">
            WhatsApp
          </WriteButton>
          <WriteButton icon={Phone} onClick={() => t.log('call')} data-testid="conversation-call">
            Log a call
          </WriteButton>
          <WriteButton icon={Users} onClick={() => t.log('meeting')}>
            Log a meeting
          </WriteButton>
          <WriteButton icon={StickyNote} onClick={() => t.log('note')}>
            Add a note
          </WriteButton>
        </div>
        {t.asksAboutGroups && <GroupTakes clientId={t.clientId} />}
      </GlassPanel>

      {t.showFollowUps && (
        <GlassCard title="To follow up" subtitle={plural(t.followUps.length, 'open follow-up')} padding="sm" tone={t.followUpOverdue ? 'warning' : 'default'}>
          <Timeline items={t.followUps} today={t.today} compact label="Open follow-ups" onEdit={t.edit} />
        </GlassCard>
      )}

      <div className="flex flex-wrap items-center justify-between gap-3">
        <Segmented size="sm" label="Show" value={t.show} onChange={t.setShow} options={SHOWS} />
        <span className="text-xs text-fg-muted">{t.total === 0 ? 'Nothing yet' : `${plural(t.total, 'item')} in the conversation`}</span>
      </div>

      {t.items.length === 0 ? (
        t.total === 0 ? (
          <EmptyState icon={MessagesSquare} title="Nothing yet with this client" body="Write an email or WhatsApp message, or log a call, meeting or note, and it starts the conversation here. Follow-ups you set show above until they are done." />
        ) : (
          <GlassPanel padding="sm">
            <QuietEmpty icon={t.show === 'followUps' ? CalendarClock : MessagesSquare} title="Nothing of this kind yet" body="Choose Everything to see the whole conversation." />
          </GlassPanel>
        )
      ) : (
        <Timeline items={t.items} today={t.today} onEdit={t.edit} onReply={t.reply ?? undefined} />
      )}
      {dialog?.kind === 'compose' ? (
        <ComposeDialog clientId={t.clientId} mode={dialog.mode} templateKey={dialog.templateKey} answers={dialog.answers} onClose={t.closeDialog} />
      ) : dialog?.kind === 'log' ? (
        <LogDialog clientId={t.clientId} item={dialog.item} channel={dialog.channel} onClose={t.closeDialog} />
      ) : null}
    </div>
  )
}
