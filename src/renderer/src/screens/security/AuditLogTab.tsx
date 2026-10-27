/**
 * Security → Audit log (partners and managers): every change made in the
 * app, newest first, a hundred at a time — who did what, to which record and
 * client, and the fields that changed in words — narrowed by days, person,
 * action, kind of record, client and words; each entry opens to its values
 * before and after; the chain check that names an entry changed outside the
 * app; and Save as CSV for an inspection. Owned by the aml domain.
 */
import { useState } from 'react'
import { keepPreviousData } from '@tanstack/react-query'
import { ChevronDown, ChevronRight, FileDown, RefreshCw, ScrollText, SearchX, ShieldAlert, ShieldCheck, X } from 'lucide-react'
import type { AuditChainReport, AuditEntry, AuditQuery } from '@shared/contracts/aml'
import { DateInput, EmptyState, GlassBadge, GlassButton, GlassCard, GlassPanel, Loading, LoadProblem, Reference, SearchInput, Select, toast } from '@renderer/components/ui'
import { call, errorMessage, useApiMutation, useApiQuery } from '@renderer/lib/api'
import { cx } from '@renderer/lib/cx'
import { formatCount, formatDateTime, plural } from '@renderer/lib/format'
import { useDebounced } from '@renderer/lib/hooks'
import { navigate } from '@renderer/stores/router'
import { ClientPicker } from '@renderer/screens/clients/kit/fields'

const PAGE = 100

/** A recorded value as it is easiest to read: JSON laid out, anything else as it is. */
export function prettyValue(value: unknown): string {
  if (value === null || value === undefined || value === '') return ''
  if (typeof value === 'string') return value
  return JSON.stringify(value, null, 2)
}

/** A value in a list of changes: short, on one line. */
export function shortValue(value: unknown): string {
  if (value === null || value === undefined || value === '') return '—'
  const text = typeof value === 'string' ? value : JSON.stringify(value)
  return text.length > 80 ? `${text.slice(0, 79)}…` : text
}

function ChainCard({ report, loading, error, onCheck, checking }: { report: AuditChainReport | undefined; loading: boolean; error: unknown; onCheck: () => void; checking: boolean }): JSX.Element {
  const ok = report?.ok
  return (
    <GlassCard
      tone={report ? (ok ? 'success' : 'danger') : 'default'}
      padding="sm"
      title={
        <span className="flex items-center gap-2">
          {report ? (ok ? <ShieldCheck size={16} className="text-success" aria-hidden /> : <ShieldAlert size={16} className="text-danger" aria-hidden />) : <ScrollText size={16} aria-hidden />}
          <span>{report ? (ok ? 'The log is intact' : 'The log was changed outside the app') : 'Checking the log'}</span>
        </span>
      }
      subtitle={
        report
          ? `${plural(report.entries, 'entry', 'entries')} checked in ${report.ms < 1000 ? `${report.ms} ms` : `${(report.ms / 1000).toFixed(1)} s`}, ${formatDateTime(report.checkedAt)}.`
          : 'Every entry is hash-chained to the one before, so a change made around the app shows here.'
      }
      actions={
        <GlassButton size="sm" variant="secondary" icon={RefreshCw} loading={checking} onClick={onCheck} data-print="hide">
          Check again
        </GlassButton>
      }
      data-testid="audit-chain"
    >
      {loading && !report ? (
        <Loading label="Checking the audit log…" size="sm" inline />
      ) : error && !report ? (
        <LoadProblem size="sm" title="The log couldn’t be checked" error={error} onRetry={onCheck} retrying={checking} />
      ) : report ? (
        <div className="flex flex-col gap-2 text-sm">
          {report.problem && (
            <p role="alert" className="font-medium text-danger">
              {report.problem.message}
            </p>
          )}
          {report.head && (
            <p className="text-fg-muted">
              Newest entry {formatCount(report.head.id)}, {formatDateTime(report.head.at)}. Fingerprint <Reference label="Audit log fingerprint">{report.head.fingerprint}</Reference> — write it down somewhere away from this PC now and then: if the log were ever rewritten, the fingerprint you kept would no longer appear here.
            </p>
          )}
        </div>
      ) : null}
    </GlassCard>
  )
}

function EntryRow({ e, open, onToggle }: { e: AuditEntry; open: boolean; onToggle: () => void }): JSX.Element {
  const before = prettyValue(e.before)
  const after = prettyValue(e.after)
  const hasDetail = !!(before || after || e.entityId)
  const label = e.summary ?? e.actionLabel
  return (
    <li className="py-2.5">
      <div className="flex flex-wrap items-start gap-x-4 gap-y-1 text-sm">
        <button
          type="button"
          className={cx('mt-0.5 flex h-6 w-6 shrink-0 items-center justify-center rounded-md text-fg-muted hover:text-fg focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus', !hasDetail && 'invisible')}
          onClick={onToggle}
          aria-expanded={open}
          aria-label={open ? `Hide the detail of entry ${e.id}` : `Show the detail of entry ${e.id}`}
          disabled={!hasDetail}
        >
          {open ? <ChevronDown size={14} aria-hidden /> : <ChevronRight size={14} aria-hidden />}
        </button>
        <span className="tabular w-36 shrink-0 text-fg-muted">{formatDateTime(e.at)}</span>
        <span className="w-36 shrink-0 truncate text-fg" title={e.who}>
          {e.who}
        </span>
        <span className="min-w-[14rem] flex-1">
          <span className="block text-fg">{label}</span>
          <span className="mt-0.5 flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-fg-muted">
            <GlassBadge tone="neutral" size="sm">
              {e.actionLabel}
            </GlassBadge>
            {e.changed.length > 0 && (
              <span>
                Changed: {e.changed.slice(0, 5).map((c) => c.label).join(', ')}
                {e.changed.length > 5 ? `, and ${e.changed.length - 5} more` : ''}
              </span>
            )}
          </span>
        </span>
        <span className="w-56 shrink-0 truncate text-fg-muted">
          {e.client ? (
            <button type="button" className="truncate text-left text-fg hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus" onClick={() => navigate('clientFile', { clientId: e.client!.id })} title={`${e.client.name} (${e.client.code})`}>
              {e.client.name}
            </button>
          ) : (
            <span>
              {e.entityLabel}
              {e.entityId && e.entity !== 'firm' ? ` ${e.entityId}` : ''}
            </span>
          )}
        </span>
      </div>
      {open && hasDetail && (
        <div className="mt-2 space-y-3 pl-10 text-xs">
          <p className="text-fg-muted">
            Entry {formatCount(e.id)}: {e.entityLabel.toLowerCase()}
            {e.entityId && e.entity !== 'firm' ? ` ${e.entityId}` : ''}
            {e.client ? `, client ${e.client.code}` : ''}.{e.truncated ? ' The values were shortened to fit on screen; the CSV holds them in full.' : ''}
          </p>
          {e.changed.length > 0 && (
            <table className="w-full max-w-3xl text-xs">
              <caption className="sr-only">Fields changed in entry {e.id}</caption>
              <thead>
                <tr className="text-left text-fg-muted">
                  <th scope="col" className="py-1 pr-3 font-medium">
                    Field
                  </th>
                  <th scope="col" className="py-1 pr-3 font-medium">
                    Before
                  </th>
                  <th scope="col" className="py-1 font-medium">
                    After
                  </th>
                </tr>
              </thead>
              <tbody>
                {e.changed.map((c) => (
                  <tr key={c.field} className="border-t border-line/60">
                    <td className="py-1 pr-3 text-fg">{c.label}</td>
                    <td className="py-1 pr-3 font-mono text-fg-muted">{shortValue(c.before)}</td>
                    <td className="py-1 font-mono text-fg">{shortValue(c.after)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
          {(before || after) && (
            <div className="grid gap-3 lg:grid-cols-2">
              {(
                [
                  ['Before', before],
                  ['After', after]
                ] as const
              ).map(([heading, value]) => (
                <div key={heading}>
                  <p className="mb-1 text-fg-muted">{heading}</p>
                  <pre className="max-h-72 overflow-auto whitespace-pre-wrap break-all rounded-lg bg-surface-sunken p-2.5 font-mono text-[11px] text-fg">{value || '—'}</pre>
                </div>
              ))}
            </div>
          )}
        </div>
      )}
    </li>
  )
}

export default function AuditLogTab(): JSX.Element {
  const [from, setFrom] = useState<string | null>(null)
  const [to, setTo] = useState<string | null>(null)
  const [who, setWho] = useState('')
  const [action, setAction] = useState('')
  const [entity, setEntity] = useState('')
  const [client, setClient] = useState<{ id: number; name: string; code: string } | null>(null)
  const [search, setSearch] = useState('')
  const [opened, setOpened] = useState<Set<number>>(new Set())
  const query = useDebounced(search.trim(), 300)
  const filters: AuditQuery = {
    from,
    to,
    actor: who === '' ? null : who === 'system' ? 'system' : Number(who),
    action: action || null,
    entity: entity || null,
    clientId: client?.id ?? null,
    search: query
  }
  const key = JSON.stringify(filters)
  const first = useApiQuery('audit.list', { ...filters, limit: PAGE }, { placeholderData: keepPreviousData })
  const [more, setMore] = useState<{ key: string; entries: AuditEntry[]; nextBeforeId: number | null; loading: boolean; error: string | null }>({ key, entries: [], nextBeforeId: null, loading: false, error: null })
  const extra = more.key === key ? more : { key, entries: [], nextBeforeId: null, loading: false, error: null }
  const chain = useApiQuery('audit.check', undefined, { staleTime: 10 * 60_000 })
  const exportCsv = useApiMutation('audit.exportCsv')
  const data = first.data
  const entries = data ? [...data.entries, ...extra.entries] : []
  const nextBeforeId = extra.entries.length ? extra.nextBeforeId : (data?.nextBeforeId ?? null)
  const filtered = from !== null || to !== null || who !== '' || action !== '' || entity !== '' || client !== null || query !== ''

  const clear = (): void => {
    setFrom(null)
    setTo(null)
    setWho('')
    setAction('')
    setEntity('')
    setClient(null)
    setSearch('')
  }

  const loadMore = async (): Promise<void> => {
    if (nextBeforeId === null) return
    setMore((m) => ({ ...m, key, loading: true, error: null, entries: m.key === key ? m.entries : [], nextBeforeId: m.key === key ? m.nextBeforeId : null }))
    try {
      const page = await call('audit.list', { ...filters, limit: PAGE, beforeId: nextBeforeId })
      setMore((m) => (m.key === key ? { key, entries: [...m.entries, ...page.entries], nextBeforeId: page.nextBeforeId, loading: false, error: null } : m))
    } catch (err) {
      setMore((m) => (m.key === key ? { ...m, loading: false, error: errorMessage(err) } : m))
    }
  }

  const toggle = (id: number): void =>
    setOpened((s) => {
      const next = new Set(s)
      if (next.has(id)) next.delete(id)
      else next.add(id)
      return next
    })

  const save = (): void =>
    exportCsv.mutate(filters, {
      onSuccess: (r) => {
        if (r.saved) toast.success(`Saved ${plural(r.entries, 'entry', 'entries')} as CSV`, { description: r.path ?? undefined, durationMs: 9000 })
      },
      onError: (e) => toast.error('The audit log couldn’t be saved', { description: errorMessage(e) })
    })

  return (
    <div className="flex flex-col gap-4" data-testid="audit-log">
      <ChainCard report={chain.data} loading={chain.isPending} error={chain.error} onCheck={() => void chain.refetch()} checking={chain.isFetching} />

      <div className="flex flex-wrap items-start justify-between gap-3">
        <p className="max-w-prose text-[13px] leading-5 text-fg-muted">
          Every change made in the app, and every time a sealed value was shown, newest first. Entries can only be added: nothing here can be changed or removed from inside the app, and the chain above shows any change made around it.
        </p>
        <GlassButton variant="secondary" icon={FileDown} loading={exportCsv.isPending} disabled={!data || data.total === 0} onClick={save} data-testid="audit-save-csv" data-print="hide">
          {filtered ? 'Save these as CSV…' : 'Save as CSV…'}
        </GlassButton>
      </div>

      <div className="flex flex-wrap items-end gap-3" data-print="hide">
        <div className="min-w-[16rem] flex-1">
          <SearchInput value={search} onChange={setSearch} label="Search the audit log" placeholder="Words, a name or a record number" />
        </div>
        <span className="flex items-center gap-2 text-[13px] text-fg-muted">
          <span>From</span>
          <DateInput aria-label="From day" value={from} onChange={setFrom} max={to ?? undefined} className="w-40" />
          <span>to</span>
          <DateInput aria-label="To day" value={to} onChange={setTo} min={from ?? undefined} className="w-40" />
        </span>
      </div>
      <div className="flex flex-wrap items-end gap-2" data-print="hide">
        <Select
          size="sm"
          aria-label="Who"
          value={who}
          placeholder="Anyone"
          options={[{ value: 'system', label: `The app itself${data ? ` (${formatCount(data.systemEntries)})` : ''}` }, ...(data?.people ?? []).map((p) => ({ value: String(p.id), label: `${p.name} (${formatCount(p.count)})` }))]}
          onChange={setWho}
          className="w-52"
        />
        <Select size="sm" aria-label="Action" value={action} placeholder="Every action" options={(data?.actions ?? []).map((a) => ({ value: a.action, label: `${a.label} (${formatCount(a.count)})` }))} onChange={setAction} className="w-64" />
        <Select size="sm" aria-label="Kind of record" value={entity} placeholder="Every kind of record" options={(data?.entities ?? []).map((x) => ({ value: x.entity, label: `${x.label} (${formatCount(x.count)})` }))} onChange={setEntity} className="w-56" />
        {filtered && (
          <GlassButton size="sm" variant="ghost" icon={X} onClick={clear}>
            Clear
          </GlassButton>
        )}
      </div>
      <div className="max-w-md" data-print="hide">
        <ClientPicker label="Only one client’s entries" value={client} onChange={setClient} />
      </div>

      {first.isError && !data ? (
        <LoadProblem title="The audit log couldn’t be read" error={first.error} onRetry={() => void first.refetch()} retrying={first.isFetching} />
      ) : !data ? (
        <Loading label="Reading the audit log…" />
      ) : entries.length === 0 ? (
        <EmptyState size="sm" icon={filtered ? SearchX : ScrollText} title={filtered ? 'No entries match' : 'Nothing recorded yet'} body={filtered ? 'No entry matches the days, person, action, record, client and words chosen.' : 'Every change made in the app will be listed here.'} action={filtered ? <GlassButton onClick={clear}>Clear the choices</GlassButton> : undefined} />
      ) : (
        <GlassPanel padding="none" className={cx('px-5 transition-opacity', first.isFetching && 'opacity-70')} aria-busy={first.isFetching}>
          <div className="hidden gap-4 border-b border-line/60 py-2 pl-10 text-xs text-fg-muted md:flex" aria-hidden>
            <span className="w-36">When</span>
            <span className="w-36">Who</span>
            <span className="flex-1">What</span>
            <span className="w-56">Client or record</span>
          </div>
          <ul className="divide-y divide-line/60" aria-label="Audit entries" data-testid="audit-entries">
            {entries.map((e) => (
              <EntryRow key={e.id} e={e} open={opened.has(e.id)} onToggle={() => toggle(e.id)} />
            ))}
          </ul>
          <div className="flex flex-wrap items-center justify-between gap-3 border-t border-line/60 py-3 text-[13px] text-fg-muted">
            <span>
              Showing {formatCount(entries.length)} of {plural(data.total, 'entry', 'entries')}.
            </span>
            {extra.error && (
              <span role="alert" className="text-danger">
                {extra.error}
              </span>
            )}
            {nextBeforeId !== null && (
              <GlassButton size="sm" variant="secondary" loading={extra.loading} onClick={() => void loadMore()} data-testid="audit-more">
                Show the next {PAGE}
              </GlassButton>
            )}
          </div>
        </GlassPanel>
      )}
    </div>
  )
}
