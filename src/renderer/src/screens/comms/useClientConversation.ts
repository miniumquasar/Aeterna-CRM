/**
 * One client's conversation: state and actions for ClientConversationView.tsx,
 * which draws what this returns (03_UI_Spec §7.1, OD-2 strict). Owned by the
 * comms domain.
 *
 * The channel, read once: `comms.timeline` for the client (who they are and
 * how to reach them, the items newest first, the open follow-ups soonest
 * first, and today), with a problem and Try again while it can't be read.
 * The conversation saves nothing itself: the compose and log dialogs and the
 * timeline save, invalidating through COMMS_QUERIES, so nothing invalidates
 * here.
 *
 * Also here: what Show is set to and the items it leaves; whether the open
 * follow-ups card shows (not while Show is on Follow-ups) and whether one is
 * overdue; the client's email and phone line; the dialog open over the
 * conversation (an email or WhatsApp message, or a call, meeting or note, new
 * or opened from the timeline), where the one a link asked for through
 * commsState.ts (the client file's quick actions) shows until closed and is
 * cleared then; and the way to the other place, through navigate(): the
 * Communications screen offers the client file, and the client file offers
 * the Communications screen.
 *
 *   const t = useClientConversation(clientId, place)
 *   if (t.state === 'ready') <ClientConversationView {...t} />
 */
import { useState } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import type { ClientTimeline, CommChannel, Communication } from '@shared/contracts/comms'
import type { CivilDate } from '@shared/domain/dates'
import { readsMailboxes } from '@shared/files-and-messages'
import { useApiEvent, useApiQuery, type ApiCallError } from '@renderer/lib/api'
import { currentSwitches } from '@renderer/lib/switches'
import { navigate } from '@renderer/stores/router'
import type { ComposeMode } from './ComposeDialog'
import { useCommsState } from './commsState'

/** What Show is set to: everything, or only the messages, the calls and meetings, the notes or the items with a follow-up. */
export type ConversationShow = 'all' | 'messages' | 'calls' | 'notes' | 'followUps'

/** Where the conversation is shown: the Communications screen, or the client file's Communications tab. */
export type ConversationPlace = 'screen' | 'clientFile'

/** The dialog drawn over the conversation: write an email or WhatsApp message, or log a call, meeting or note (`item` null for a new one). */
export type ConversationDialog = { kind: 'compose'; mode: ComposeMode; templateKey?: string | null; answers?: Communication } | { kind: 'log'; channel: CommChannel; item: Communication | null }

/** What ClientConversationView draws, and what it calls back, once the conversation has come. */
export interface ClientConversationReady {
  state: 'ready'
  /** The client whose conversation this is, for the dialogs. */
  clientId: number
  /** Where it is shown: the screen offers the client file; the client file offers the screen. */
  place: ConversationPlace
  /** Who the client is, how to reach them and their contacts. */
  client: ClientTimeline['client']
  /** The client's email and phone, joined; '' when the record has neither. */
  reach: string
  today: CivilDate
  /** What Show is set to. */
  show: ConversationShow
  setShow: (show: ConversationShow) => void
  /** The items Show leaves, newest first. */
  items: Communication[]
  /** How many items the whole conversation holds. */
  total: number
  /** The open follow-ups, soonest first. */
  followUps: Communication[]
  /** The open follow-ups card shows: there is one, and Show is not on Follow-ups. */
  showFollowUps: boolean
  /** One of the open follow-ups is overdue. */
  followUpOverdue: boolean
  /** The dialog open over the conversation, or null when none is. */
  dialog: ConversationDialog | null
  /** Close the dialog, clearing the one a link asked for. */
  closeDialog: () => void
  /** Email or WhatsApp: write a new message. */
  compose: (mode: ComposeMode) => void
  /** Log a call, Log a meeting or Add a note. */
  log: (channel: CommChannel) => void
  /** Answer an email the client sent; null while the app keeps no emails to answer. */
  reply: ((item: Communication) => void) | null
  /** Whether they take group reminders is asked here: the app sends them, and this is somebody the practice acts for. */
  asksAboutGroups: boolean
  /** Open an item from the timeline to change it. */
  edit: (item: Communication) => void
  /** Client file (from the screen) or Open in Communications (from the client file). */
  openElsewhere: () => void
}

export type ClientConversationState = { state: 'loading' } | { state: 'error'; error: ApiCallError; retry: () => void; retrying: boolean } | ClientConversationReady

/** Whether Show, as set, leaves the item. */
function shown(item: Communication, show: ConversationShow): boolean {
  switch (show) {
    case 'messages':
      return item.channel === 'email' || item.channel === 'whatsapp'
    case 'calls':
      return item.channel === 'call' || item.channel === 'meeting'
    case 'notes':
      return item.channel === 'note'
    case 'followUps':
      return item.followUpState !== 'none'
    default:
      return true
  }
}

export function useClientConversation(clientId: number, place: ConversationPlace): ClientConversationState {
  const q = useApiQuery('comms.timeline', { clientId })
  const queryClient = useQueryClient()
  // An email from this client can come at any moment, and is put here by the main process.
  useApiEvent('messages.changed', () => void queryClient.invalidateQueries({ queryKey: ['comms.timeline'] }))
  const [show, setShow] = useState<ConversationShow>('all')
  const [opened, setOpened] = useState<ConversationDialog | null>(null)
  // A link asked for a dialog for this client (the client file's quick actions): it shows until closed.
  const request = useCommsState((s) => s.dialog)
  const requested: ConversationDialog | null = request && request.clientId === clientId ? (request.kind === 'compose' ? { kind: 'compose', mode: request.mode } : { kind: 'log', channel: request.channel, item: null }) : null

  if (q.isError) return { state: 'error', error: q.error, retry: () => void q.refetch(), retrying: q.isFetching }
  if (!q.data) return { state: 'loading' }
  const d = q.data
  const c = d.client

  return {
    state: 'ready',
    clientId,
    place,
    client: c,
    reach: [c.email, c.phone].filter(Boolean).join(' · '),
    today: d.today,
    show,
    setShow,
    items: d.items.filter((i) => shown(i, show)),
    total: d.items.length,
    followUps: d.followUps,
    showFollowUps: d.followUps.length > 0 && show !== 'followUps',
    followUpOverdue: d.followUps.some((f) => f.followUpState === 'overdue'),
    dialog: opened ?? requested,
    closeDialog: () => {
      setOpened(null)
      if (requested) useCommsState.getState().set({ dialog: null })
    },
    compose: (mode) => setOpened({ kind: 'compose', mode }),
    log: (channel) => setOpened({ kind: 'log', channel, item: null }),
    reply: readsMailboxes(currentSwitches()) ? (item) => setOpened({ kind: 'compose', mode: 'email', answers: item }) : null,
    asksAboutGroups: currentSwitches().groupReminders && !c.noLonger,
    edit: (item) => setOpened({ kind: 'log', channel: item.channel, item }),
    openElsewhere: () => {
      if (place === 'screen') navigate('clientFile', { clientId, tab: 'communications' })
      else navigate('communications', { clientId })
    }
  }
}
