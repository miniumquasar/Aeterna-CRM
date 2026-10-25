import { useCallback, useEffect, useMemo, useState } from 'react'
import { CalendarClock, FolderOpen, MessagesSquare, PenLine, PhoneCall, Search } from 'lucide-react'
import type { Client, ClientContact, CommunicationLog, EmailTemplate, Interaction } from '@shared/types'
import { useAuthStore } from '@renderer/stores/crm/auth'
import { dayText, todayIso } from '@renderer/lib/dates'
import { openClient } from '@renderer/lib/open-client'
import { rankClients } from '@renderer/navigation/search'
import { primaryButton } from '@renderer/components/forms/FormDialog'
import { useClientOptions } from '@renderer/components/forms/people'
import { call, inputClass, Notice, smallButton } from './references/ui'
import { useCommsTarget } from './data/target'
import { CallDialog, callDraftFrom, newCall, type CallDraft } from './communications/CallDialog'
import { Composer } from './communications/Composer'
import { Timeline } from './communications/Timeline'
import { conversation, followUpsByClient, followUpsDue, followUpState } from './communications/conversation'
import { confirmAction } from '@renderer/components/ui/Confirm'

type Show = 'all' | 'messages' | 'calls' | 'followups'
const SHOWS: ReadonlyArray<{ value: Show; label: string }> = [
  { value: 'all', label: 'Everything' },
  { value: 'messages', label: 'Messages' },
  { value: 'calls', label: 'Calls and meetings' },
  { value: 'followups', label: 'Follow-ups' }
]

const PRACTICE_RECENT = 40

/**
 * Clients → Communications: one conversation per client — the emails and
 * WhatsApp messages sent, and the calls, meetings and notes logged — with
 * writing a message, logging a call and following up in the same place. With
 * no client chosen it shows the practice's follow-ups due and what happened
 * most recently.
 */
export function Communications(): JSX.Element {
  const me = useAuthStore((s) => s.user)
  const target = useCommsTarget()
  const { clients, all, loading } = useClientOptions()
  const [query, setQuery] = useState('')
  const [selected, setSelected] = useState<string | null>(() => target.clientRef)
  const [calls, setCalls] = useState<Interaction[] | null>(null)
  const [recent, setRecent] = useState<CommunicationLog[]>([])
  const [messages, setMessages] = useState<CommunicationLog[]>([])
  const [contacts, setContacts] = useState<ClientContact[]>([])
  const [templates, setTemplates] = useState<EmailTemplate[]>([])
  const [show, setShow] = useState<Show>('all')
  const [writing, setWriting] = useState(false)
  const [dirty, setDirty] = useState(false)
  const [callDraft, setCallDraft] = useState<CallDraft | null>(null)
  const [notice, setNotice] = useState<{ text: string; ok: boolean } | null>(null)
  const [error, setError] = useState<string | null>(null)
  const today = todayIso()

  // Arriving from another screen with a client in mind.
  useEffect(() => {
    if (!target.clientRef) return
    setSelected(target.clientRef)
    target.open(null)
  }, [target])

  const loadCalls = useCallback(async () => {
    try {
      setCalls(await window.api.getInteractions())
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err))
    }
  }, [])
  const loadRecent = useCallback(async () => {
    try {
      setRecent(await window.api.getCommunicationLog())
    } catch {
      setRecent([])
    }
  }, [])
  const loadClient = useCallback(async (ref: string) => {
    const [m, c, t] = await Promise.all([
      window.api.getCommunicationLog(ref).catch(() => [] as CommunicationLog[]),
      call(window.api.registers.getContacts(ref), () => undefined),
      window.api.templates.list(ref).catch(() => [] as EmailTemplate[])
    ])
    setMessages(m)
    setContacts(c ?? [])
    setTemplates(t)
  }, [])

  useEffect(() => {
    void loadCalls()
    void loadRecent()
  }, [loadCalls, loadRecent])
  useEffect(() => {
    setMessages([])
    setContacts([])
    setWriting(false)
    setDirty(false)
    if (selected) void loadClient(selected)
  }, [selected, loadClient])

  const say = useCallback((text: string, ok: boolean) => setNotice({ text, ok }), [])
  useEffect(() => {
    if (!notice) return
    const t = window.setTimeout(() => setNotice(null), 6000)
    return () => window.clearTimeout(t)
  }, [notice])

  const client: Client | null = useMemo(() => all.find((c) => c.ref === selected) ?? null, [all, selected])
  const counts = useMemo(() => followUpsByClient(calls ?? [], today), [calls, today])
  const list = useMemo(() => {
    const coded = clients.filter((c) => c.ref)
    return query.trim() ? rankClients(coded, query, 50) : coded
  }, [clients, query])

  const choose = async (ref: string | null): Promise<void> => {
    if (ref === selected) return
    if (dirty && !(await confirmAction({ title: 'Leave the message you are writing?', body: 'It hasn’t been sent, and it isn’t kept.', confirm: 'Leave it', cancel: 'Keep writing', tone: 'danger' }))) return
    setSelected(ref)
    setShow('all')
    setNotice(null)
  }

  const clientCalls = useMemo(() => (calls ?? []).filter((c) => c.client_ref === selected), [calls, selected])
  const items = useMemo(() => {
    if (!selected) return []
    const all = conversation(messages, clientCalls)
    if (show === 'messages') return all.filter((i) => i.kind === 'message')
    if (show === 'calls') return all.filter((i) => i.kind === 'call')
    if (show === 'followups') return all.filter((i) => i.kind === 'call' && followUpState(i.call, today) !== 'none')
    return all
  }, [selected, messages, clientCalls, show, today])
  const practiceItems = useMemo(() => conversation(recent, calls ?? []).slice(0, PRACTICE_RECENT), [recent, calls])
  const due = useMemo(() => followUpsDue(calls ?? [], today), [calls, today])

  const afterChange = async (): Promise<void> => {
    await loadCalls()
    if (selected) await loadClient(selected)
    else await loadRecent()
  }

  const followUpDone = async (c: Interaction): Promise<void> => {
    const res = await window.api.updateInteraction(c.id, { followup_done: 1 })
    if (!res.success) return say(res.error || 'It couldn’t be marked done.', false)
    say('Follow-up marked done.', true)
    await loadCalls()
  }
  const deleteCall = async (c: Interaction): Promise<void> => {
    if (!(await confirmAction({ title: 'Delete this note of a call or meeting?', confirm: 'Delete note', tone: 'danger' }))) return
    const res = await window.api.deleteInteraction(c.id)
    if (!res.success) return say(res.error || 'It couldn’t be deleted.', false)
    say('Deleted.', true)
    await loadCalls()
  }
  const deleteMessage = async (m: CommunicationLog): Promise<void> => {
    if (!(await confirmAction({ title: 'Remove this message from the client’s log?', body: 'The message itself isn’t recalled: it has already gone.', confirm: 'Remove from the log', tone: 'danger' }))) return
    const res = await window.api.deleteCommunicationLog(m.id)
    if (!res.success) return say(res.error || 'It couldn’t be removed.', false)
    await afterChange()
  }

  if (error) return <Notice tone="error">{error}</Notice>

  return (
    <div className="flex min-h-[70vh] gap-6" data-testid="communications-screen">
      {/* Clients */}
      <aside className="flex w-72 shrink-0 flex-col gap-3" aria-label="Clients">
        <label className="relative flex flex-col gap-1">
          <span className="sr-only">Find a client</span>
          <Search size={14} className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-white/45" aria-hidden />
          <input className={`${inputClass} pl-9`} value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Find a client" data-testid="comms-find" />
        </label>
        <nav className="max-h-[70vh] overflow-y-auto rounded-2xl border border-white/10" aria-label="Client conversations">
          <button
            type="button"
            onClick={() => choose(null)}
            aria-current={selected === null ? 'page' : undefined}
            className={`flex w-full items-center justify-between gap-2 border-b border-white/5 px-3 py-2.5 text-left text-sm ${selected === null ? 'bg-aether/[0.1] text-white' : 'text-white/75 hover:bg-white/[0.04]'}`}
            data-testid="comms-practice"
          >
            <span className="flex items-center gap-2">
              <MessagesSquare size={14} aria-hidden /> Whole practice
            </span>
            {due.length > 0 && <span className="rounded-full bg-amber-400/15 px-2 text-[11px] text-amber-100">{due.length}</span>}
          </button>
          {loading ? (
            <p className="px-3 py-3 text-xs text-white/60">Loading clients…</p>
          ) : list.length === 0 ? (
            <p className="px-3 py-3 text-xs text-white/60">No client matches.</p>
          ) : (
            <ul>
              {list.map((c) => {
                const n = counts.get(c.ref as string) ?? 0
                return (
                  <li key={c.id}>
                    <button
                      type="button"
                      onClick={() => choose(c.ref)}
                      aria-current={selected === c.ref ? 'page' : undefined}
                      className={`flex w-full items-center justify-between gap-2 px-3 py-2 text-left text-sm ${selected === c.ref ? 'bg-aether/[0.1] text-white' : 'text-white/70 hover:bg-white/[0.04]'}`}
                      data-testid="comms-client"
                    >
                      <span className="min-w-0 truncate">{c.client_name}</span>
                      {n > 0 && (
                        <span className="shrink-0 rounded-full bg-rose-500/15 px-2 text-[11px] text-rose-200" title={`${n} follow-up${n === 1 ? '' : 's'} due`}>
                          {n}
                        </span>
                      )}
                    </button>
                  </li>
                )
              })}
            </ul>
          )}
        </nav>
      </aside>

      {/* The conversation */}
      <section className="min-w-0 flex-1 space-y-4" aria-label="Conversation">
        {notice && (
          <p role="status" className={`rounded-xl border px-3 py-2 text-sm ${notice.ok ? 'border-emerald-400/25 bg-emerald-500/10 text-emerald-100' : 'border-rose-400/30 bg-rose-500/10 text-rose-100'}`}>
            {notice.text}
          </p>
        )}

        {!selected ? (
          <>
            <div className="flex flex-wrap items-end justify-between gap-3">
              <div>
                <h2 className="text-base font-medium text-white/90">The whole practice</h2>
                <p className="mt-1 text-sm text-white/50">Follow-ups due, and the latest messages and calls. Choose a client to write to them.</p>
              </div>
              <button type="button" className={`${primaryButton} inline-flex items-center gap-1.5`} onClick={() => setCallDraft(newCall(null, me?.name ?? null))} data-testid="comms-log-call">
                <PhoneCall size={13} aria-hidden /> Log a call or meeting
              </button>
            </div>
            <div className="rounded-2xl border border-white/10 p-4" data-testid="comms-followups">
              <h3 className="flex items-center gap-2 text-sm text-white/80">
                <CalendarClock size={14} aria-hidden /> Follow-ups due in the next week
              </h3>
              {calls === null ? (
                <p className="mt-2 text-sm text-white/60">Loading…</p>
              ) : due.length === 0 ? (
                <p className="mt-2 text-sm text-white/60">Nothing to follow up.</p>
              ) : (
                <ul className="mt-2 divide-y divide-white/5">
                  {due.map((c) => {
                    const s = followUpState(c, today)
                    return (
                      <li key={c.id} className="flex flex-wrap items-center justify-between gap-2 py-2 text-sm">
                        <span className="min-w-0">
                          <button type="button" className="mr-2 text-white/90 underline-offset-2 hover:text-aether hover:underline" onClick={() => c.client_ref && choose(c.client_ref)}>
                            {c.client_name}
                          </button>
                          <span className="text-white/55">{c.summary.length > 120 ? `${c.summary.slice(0, 120)}…` : c.summary}</span>
                        </span>
                        <span className="flex items-center gap-2">
                          <span className={`text-xs ${s === 'overdue' ? 'text-rose-300' : s === 'today' ? 'text-amber-200' : 'text-white/50'}`}>
                            {s === 'today' ? 'Today' : `${s === 'overdue' ? 'Was due' : 'By'} ${dayText((c.followup_date as string).slice(0, 10))}`}
                          </span>
                          <button type="button" className={smallButton} onClick={() => void followUpDone(c)}>
                            Done
                          </button>
                        </span>
                      </li>
                    )
                  })}
                </ul>
              )}
            </div>
            <h3 className="text-sm text-white/70">Most recent</h3>
            {practiceItems.length === 0 ? (
              <Notice>Nothing yet. Messages sent and calls logged for any client show here.</Notice>
            ) : (
              <Timeline
                items={practiceItems}
                today={today}
                showClient
                onOpenClient={(ref) => choose(ref)}
                onEditCall={(c) => setCallDraft(callDraftFrom(c))}
                onFollowUpDone={(c) => void followUpDone(c)}
                onDeleteCall={(c) => void deleteCall(c)}
                onDeleteMessage={(m) => void deleteMessage(m)}
              />
            )}
          </>
        ) : !client ? (
          <p className="text-sm text-white/50" aria-busy="true">
            Loading…
          </p>
        ) : (
          <>
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div className="min-w-0">
                <h2 className="text-base font-medium text-white/90" data-testid="comms-client-name">
                  {client.client_name}
                  <span className="ml-2 font-mono text-xs text-white/60">{client.ref}</span>
                </h2>
                <p className="mt-1 text-xs text-white/50">
                  {[client.email, client.phone].filter(Boolean).join(' · ') || 'No email or phone on the client record'}
                  {contacts.length > 0 && ` · ${contacts.length} contact${contacts.length === 1 ? '' : 's'}`}
                </p>
              </div>
              <div className="flex flex-wrap gap-2">
                <button type="button" className={`${smallButton} inline-flex items-center gap-1.5 py-2`} onClick={() => client.ref && openClient({ id: client.id, ref: client.ref })}>
                  <FolderOpen size={13} aria-hidden /> Client file
                </button>
                <button type="button" className={`${smallButton} inline-flex items-center gap-1.5 py-2`} onClick={() => setCallDraft(newCall(client.ref, me?.name ?? null))} data-testid="comms-log-call">
                  <PhoneCall size={13} aria-hidden /> Log a call or meeting
                </button>
                <button
                  type="button"
                  className={`${primaryButton} inline-flex items-center gap-1.5`}
                  onClick={() =>
                    void (async () => {
                      if (writing && dirty && !(await confirmAction({ title: 'Close the message you are writing?', body: 'It hasn’t been sent, and it isn’t kept.', confirm: 'Close it', cancel: 'Keep writing', tone: 'danger' }))) return
                      if (writing) setDirty(false)
                      setWriting(!writing)
                    })()
                  }
                  aria-expanded={writing}
                  data-testid="comms-write"
                >
                  <PenLine size={13} aria-hidden /> {writing ? 'Close the message' : 'Write a message'}
                </button>
              </div>
            </div>

            {writing && (
              <Composer
                key={client.ref}
                client={client}
                contacts={contacts}
                templates={templates}
                onSent={() => void afterChange()}
                onNotice={say}
                onDirtyChange={setDirty}
              />
            )}

            <div className="flex flex-wrap gap-1" role="group" aria-label="Show">
              {SHOWS.map((s) => (
                <button
                  key={s.value}
                  type="button"
                  aria-pressed={show === s.value}
                  onClick={() => setShow(s.value)}
                  className={`rounded-lg border px-3 py-1.5 text-xs ${show === s.value ? 'border-aether/50 bg-aether/[0.1] text-white' : 'border-white/10 text-white/60 hover:border-white/20'}`}
                >
                  {s.label}
                </button>
              ))}
            </div>

            {items.length === 0 ? (
              <Notice>{show === 'all' ? 'Nothing yet with this client. Write a message, or log a call or meeting.' : 'Nothing of this kind yet.'}</Notice>
            ) : (
              <Timeline
                items={items}
                today={today}
                onEditCall={(c) => setCallDraft(callDraftFrom(c))}
                onFollowUpDone={(c) => void followUpDone(c)}
                onDeleteCall={(c) => void deleteCall(c)}
                onDeleteMessage={(m) => void deleteMessage(m)}
              />
            )}
          </>
        )}
      </section>

      {callDraft && (
        <CallDialog
          draft={callDraft}
          clients={clients}
          clientFixed={callDraft.id !== null || !!selected}
          onChange={setCallDraft}
          onClose={() => setCallDraft(null)}
          onSaved={(message) => {
            setCallDraft(null)
            say(message, true)
            void afterChange()
          }}
        />
      )}
    </div>
  )
}
