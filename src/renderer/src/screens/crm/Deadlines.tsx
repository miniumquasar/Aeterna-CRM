import { useCallback, useEffect, useMemo, useState } from 'react'
import { CalendarClock, FileDown, TriangleAlert } from 'lucide-react'
import type { ObligationType, OpenDeadline } from '@shared/types'
import { OBLIGATION_LABELS, obligationPhrase } from '@shared/types'
import { useAuthStore } from '@renderer/stores/crm/auth'
import { useLicence } from '@renderer/hooks/useLicence'
import { openClient } from '@renderer/lib/open-client'
import { csvText, downloadText, firmForFileName } from '@renderer/lib/csv'
import { dayText, todayIso } from '@renderer/lib/dates'
import { call, inputClass, Notice, Section, smallButton } from './references/ui'
import { useDeadlinesTarget, type DeadlineWindow } from './data/target'
import { csvRows, dueText, filterDeadlines, groupByPerson, peopleIn, STATUS_LABELS, summary, whatText, WINDOWS, type Whose } from './deadlines/worklist'
import { MarkFiledDialog } from './deadlines/MarkFiledDialog'
import { confirmAction } from '@renderer/components/ui/Confirm'

const FIRST_ROWS = 50
const TONE = { late: 'text-rose-300', soon: 'text-amber-200/90', quiet: 'text-white/60' } as const

/** One of the three figures above the list; pressing it shows those deadlines. */
function Figure({ value, label, count, tone, span, onSpan }: { value: DeadlineWindow; label: string; count: number; tone: 'late' | 'soon' | 'quiet'; span: DeadlineWindow; onSpan: (w: DeadlineWindow) => void }): JSX.Element {
  return (
    <button
      type="button"
      aria-pressed={span === value}
      onClick={() => onSpan(value)}
      className={`flex min-w-[10rem] flex-col items-start rounded-xl border px-4 py-3 text-left transition-colors ${
        span === value ? 'border-aether/50 bg-aether/[0.08]' : 'border-white/10 bg-white/[0.02] hover:border-white/20'
      }`}
      data-testid={`deadlines-figure-${value}`}
    >
      <span className="text-xs text-white/50">{label}</span>
      <span className={`text-2xl font-light tabular-nums ${count ? TONE[tone] : 'text-white/60'}`}>{count}</span>
    </button>
  )
}

const whoseValue = (w: Whose): string => (w.kind === 'person' ? `p:${w.name}` : w.kind)
const parseWhose = (v: string): Whose => (v.startsWith('p:') ? { kind: 'person', name: v.slice(2) } : v === 'nobody' ? { kind: 'nobody' } : { kind: 'everyone' })

/**
 * Compliance → Deadlines: every open deadline, by person — the register's
 * periods and the due dates on client records, from the same list Home counts
 * (records/deadlines.ts). Staff see their own clients'. A client's name opens
 * its client file. Each deadline can be marked filed (on a date, with the
 * reference) or not needed, which takes it off the list.
 */
export function Deadlines(): JSX.Element {
  const me = useAuthStore((s) => s.user)
  const staff = me?.role === 'staff'
  const { status: licence } = useLicence()
  const target = useDeadlinesTarget()
  const [rows, setRows] = useState<OpenDeadline[] | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [span, setSpan] = useState<DeadlineWindow>(() => target.window ?? '30')
  const [whose, setWhose] = useState<Whose>({ kind: 'everyone' })
  const [kind, setKind] = useState<ObligationType | 'all'>('all')
  const [opened, setOpened] = useState<Set<string>>(new Set())
  const [filing, setFiling] = useState<OpenDeadline | null>(null)
  const [note, setNote] = useState<string | null>(null)

  // Arriving from Home's figures: show what was clicked.
  useEffect(() => {
    if (!target.window) return
    setSpan(target.window)
    target.show(null)
  }, [target])

  const load = useCallback(async () => {
    const r = await call(window.api.deadlines.list({ withinDays: 365 }), setError)
    if (r) setRows(r)
  }, [])
  useEffect(() => {
    void load()
  }, [load])

  /** Closes a deadline as filed or not needed; returns what went wrong, or null. */
  const close = async (d: OpenDeadline, outcome: 'filed' | 'not_applicable', filedDate?: string, reference?: string | null): Promise<string | null> => {
    const r = await window.api.deadlines.complete({ key: d.key, outcome, filedDate: filedDate ?? null, reference: reference ?? null })
    if (!r.ok) return r.error
    setNote(`${OBLIGATION_LABELS[d.obligation]} for ${d.client_name} ${outcome === 'filed' ? 'marked filed' : 'marked as not needed'}.`)
    setFiling(null)
    await load()
    return null
  }

  const notNeeded = async (d: OpenDeadline): Promise<void> => {
    if (!(await confirmAction({ title: `Mark the ${obligationPhrase(d.obligation)} for ${d.client_name} as not needed?`, body: `It was due ${dayText(d.due_date)}. It leaves the list; it can be opened again from the client file.`, confirm: 'Mark as not needed' }))) return
    const failed = await close(d, 'not_applicable')
    if (failed) setNote(failed)
  }

  const forWhose = useMemo(() => (rows ? filterDeadlines(rows, { window: '365', whose, obligation: kind }) : []), [rows, whose, kind])
  const shown = useMemo(() => (rows ? filterDeadlines(rows, { window: span, whose, obligation: kind }) : []), [rows, span, whose, kind])
  const groups = useMemo(() => groupByPerson(shown, me?.name ?? null), [shown, me?.name])
  const people = useMemo(() => (rows ? peopleIn(rows) : []), [rows])
  const kinds = useMemo(() => (rows ? [...new Set(rows.map((d) => d.obligation))].sort((a, b) => OBLIGATION_LABELS[a].localeCompare(OBLIGATION_LABELS[b])) : []), [rows])
  const figures = summary(forWhose)

  const saveCsv = (): void => {
    const { header, rows: lines } = csvRows(shown)
    downloadText(`deadlines_${firmForFileName(licence?.licensedTo)}_${todayIso()}.csv`, csvText(header, lines))
  }

  if (error) return <Notice tone="error">{error}</Notice>
  if (!rows) return <p className="text-sm text-white/50" aria-busy="true">Loading deadlines…</p>

  return (
    <div className="max-w-6xl space-y-6" data-testid="deadlines-screen">
      {staff && <p className="text-sm text-white/50">The deadlines of the clients assigned to you.</p>}

      <div className="flex flex-wrap gap-3">
        <Figure value="overdue" label="Overdue" count={figures.overdue} tone="late" span={span} onSpan={setSpan} />
        <Figure value="7" label="Due in the next 7 days" count={figures.week} tone="soon" span={span} onSpan={setSpan} />
        <Figure value="30" label="Due in the next 30 days" count={figures.month} tone="quiet" span={span} onSpan={setSpan} />
      </div>

      <div className="flex flex-wrap items-end gap-3">
        <label className="flex w-80 flex-col gap-1">
          <span className="text-xs text-white/55">Show</span>
          <select className={inputClass} value={span} onChange={(e) => setSpan(e.target.value as DeadlineWindow)} data-testid="deadlines-window">
            {WINDOWS.map((w) => (
              <option key={w.value} value={w.value}>
                {w.label}
              </option>
            ))}
          </select>
        </label>
        <label className="flex w-56 flex-col gap-1">
          <span className="text-xs text-white/55">Whose</span>
          <select className={inputClass} value={whoseValue(whose)} onChange={(e) => setWhose(parseWhose(e.target.value))} data-testid="deadlines-whose">
            <option value="everyone">{staff ? 'All of them' : 'Everyone’s'}</option>
            {me && <option value={`p:${me.name}`}>Mine ({me.name})</option>}
            <option value="nobody">Nobody’s yet</option>
            {people
              .filter((p) => !me || p.toLowerCase() !== me.name.toLowerCase())
              .map((p) => (
                <option key={p} value={`p:${p}`}>
                  {p}
                </option>
              ))}
          </select>
        </label>
        <label className="flex w-64 flex-col gap-1">
          <span className="text-xs text-white/55">Kind</span>
          <select className={inputClass} value={kind} onChange={(e) => setKind(e.target.value as ObligationType | 'all')} data-testid="deadlines-kind">
            <option value="all">Every kind</option>
            {kinds.map((k) => (
              <option key={k} value={k}>
                {OBLIGATION_LABELS[k]}
              </option>
            ))}
          </select>
        </label>
        <button type="button" onClick={saveCsv} disabled={shown.length === 0} className={`${smallButton} mb-[3px] flex items-center gap-1.5 py-2`}>
          <FileDown size={13} aria-hidden /> Save as CSV…
        </button>
      </div>

      {note && (
        <p role="status" className="text-sm text-emerald-200/90">
          {note}
        </p>
      )}

      {rows.length === 0 ? (
        <Section title="No open deadlines" description="Deadlines come from the master workbook (Settings → Import) and from the due dates on each client’s record.">
          <CalendarClock size={18} className="text-white/45" aria-hidden />
        </Section>
      ) : shown.length === 0 ? (
        <Notice>
          Nothing matches these choices.{' '}
          <button
            type="button"
            className="text-aether/90 underline-offset-2 hover:underline"
            onClick={() => {
              setSpan('365')
              setWhose({ kind: 'everyone' })
              setKind('all')
            }}
          >
            Show every open deadline
          </button>
        </Notice>
      ) : (
        groups.map((g) => {
          const key = g.person ?? ''
          const all = opened.has(key)
          const list = all ? g.rows : g.rows.slice(0, FIRST_ROWS)
          const id = `deadlines-${key.replace(/[^a-z0-9]+/gi, '-') || 'nobody'}`
          return (
            <section key={key} aria-labelledby={id} className="rounded-2xl border border-white/10 bg-white/[0.015] p-5" data-testid="deadline-group">
              <div className="mb-3 flex flex-wrap items-baseline justify-between gap-2">
                <h3 id={id} className="text-base text-white/90">
                  {g.person ?? 'Nobody yet'}
                  {me && g.person && g.person.toLowerCase() === me.name.toLowerCase() && <span className="ml-2 text-xs text-aether">You</span>}
                </h3>
                <p className="text-xs text-white/60">
                  {g.overdue > 0 && (
                    <span className="mr-2 text-rose-300">
                      <TriangleAlert size={11} className="mr-1 inline" aria-hidden />
                      {g.overdue} overdue
                    </span>
                  )}
                  {g.rows.length} deadline{g.rows.length === 1 ? '' : 's'}
                </p>
              </div>
              <div className="overflow-x-auto">
                <table className="w-full text-left text-sm">
                  <thead>
                    <tr className="border-b border-white/10 text-xs text-white/60">
                      <th scope="col" className="py-1.5 pr-4 font-normal">Due</th>
                      <th scope="col" className="py-1.5 pr-4 font-normal">Client</th>
                      <th scope="col" className="py-1.5 pr-4 font-normal">Deadline</th>
                      <th scope="col" className="py-1.5 pr-4 font-normal">Status</th>
                      <th scope="col" className="py-1.5 font-normal">
                        <span className="sr-only">Close</span>
                      </th>
                    </tr>
                  </thead>
                  <tbody>
                    {list.map((d) => {
                      const due = dueText(d.days)
                      return (
                        <tr key={d.key} className="border-b border-white/5" data-testid="deadline-row">
                          <td className="whitespace-nowrap py-2 pr-4">
                            <span className="text-white/80">{dayText(d.due_date)}</span>
                            <span className={`ml-2 text-xs ${TONE[due.tone]}`}>{due.text}</span>
                          </td>
                          <td className="py-2 pr-4">
                            <button type="button" onClick={() => openClient({ id: d.client_id, ref: d.client_ref })} className="text-left text-white/85 underline-offset-2 hover:text-aether hover:underline">
                              {d.client_name}
                            </button>
                            {d.client_ref && <span className="ml-2 font-mono text-[11px] text-white/60">{d.client_ref}</span>}
                          </td>
                          <td className="py-2 pr-4 text-white/70">{whatText(d, dayText)}</td>
                          <td className="py-2 pr-4 text-xs text-white/55">{d.status ? STATUS_LABELS[d.status] : <span className="text-white/60">Date from the client record</span>}</td>
                          <td className="whitespace-nowrap py-2 text-right">
                            <button type="button" className={smallButton} onClick={() => setFiling(d)} aria-label={`Mark the ${obligationPhrase(d.obligation)} for ${d.client_name} filed`} data-testid="deadline-file">
                              Mark filed
                            </button>
                            <button type="button" className={`${smallButton} ml-1`} onClick={() => void notNeeded(d)} aria-label={`Mark the ${obligationPhrase(d.obligation)} for ${d.client_name} not needed`}>
                              Not needed
                            </button>
                          </td>
                        </tr>
                      )
                    })}
                  </tbody>
                </table>
              </div>
              {g.rows.length > FIRST_ROWS && (
                <button type="button" className={`${smallButton} mt-3`} onClick={() => setOpened((s) => new Set(s).add(key))} hidden={all}>
                  Show all {g.rows.length}
                </button>
              )}
            </section>
          )
        })
      )}

      {filing && (
        <MarkFiledDialog
          title={`Mark filed: ${OBLIGATION_LABELS[filing.obligation]}`}
          description={`${filing.client_name} · ${whatText(filing, dayText)} · due ${dayText(filing.due_date)}`}
          onClose={() => setFiling(null)}
          save={(date, reference) => close(filing, 'filed', date, reference)}
        />
      )}
    </div>
  )
}
