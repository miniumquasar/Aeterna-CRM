/**
 * Security → Audit log, drawn: the chain check that names an entry changed
 * outside the app, with Check again; the line and Save as CSV; the choices
 * that narrow the log (the words, the days, who, the action, the kind of
 * record and one client) with Clear; and the entries, newest first, a
 * hundred at a time, each opening to the fields that changed and its values
 * before and after, with Show the next 100.
 * Visual only (CLAUDE.md, State Separation; 03_UI_Spec §7.1): everything it
 * shows and does comes from useAuditLogTab(). Owned by the aml domain.
 *
 * The table of the fields changed in an entry is a raw `<table>` (a short
 * list inside one entry, not a sortable grid) that meets GlassTable's
 * checklist (GAP-UI-07): a caption, `scope` on every heading, tabular
 * figures, and rows that follow Settings → Appearance → Density.
 */
import { ChevronDown, ChevronRight, FileDown, RefreshCw, ScrollText, SearchX, ShieldAlert, ShieldCheck, X } from 'lucide-react'
import { DateInput, EmptyState, GlassBadge, GlassButton, GlassCard, GlassPanel, Loading, LoadProblem, Reference, SearchInput, Select } from '@renderer/components/ui'
import { cx } from '@renderer/lib/cx'
import { formatCount, formatDateTime, plural } from '@renderer/lib/format'
import { ClientPicker } from '@renderer/screens/clients/kit/fields'
import { AUDIT_PAGE, type AuditChainState, type AuditLine, type AuditLogTabState } from './useAuditLogTab'

export type AuditLogTabViewProps = AuditLogTabState

/** A cell of the fields-changed table: its padding follows the density (4px Comfortable, tighter in Compact). */
const CELL = 'py-[calc(var(--pad-sm)/3)]'

function ChainCard({ report, loading, error, check, checking }: AuditChainState): JSX.Element {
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
        <GlassButton size="sm" variant="secondary" icon={RefreshCw} loading={checking} onClick={check} data-print="hide">
          Check again
        </GlassButton>
      }
      data-testid="audit-chain"
    >
      {loading && !report ? (
        <Loading label="Checking the audit log…" size="sm" inline />
      ) : error && !report ? (
        <LoadProblem size="sm" title="The log couldn’t be checked" error={error} onRetry={check} retrying={checking} />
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

function EntryRow({ line }: { line: AuditLine }): JSX.Element {
  const { entry: e, before, after, hasDetail, open } = line
  return (
    <li className="py-2.5">
      <div className="flex flex-wrap items-start gap-x-4 gap-y-1 text-sm">
        <button
          type="button"
          className={cx('mt-0.5 flex h-6 w-6 shrink-0 items-center justify-center rounded-md text-fg-muted hover:text-fg', !hasDetail && 'invisible')}
          onClick={line.toggle}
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
          <span className="block text-fg">{line.label}</span>
          <span className="mt-0.5 flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-fg-muted">
            <GlassBadge tone="neutral" size="sm">
              {e.actionLabel}
            </GlassBadge>
            {line.changedWords !== null && <span>Changed: {line.changedWords}</span>}
          </span>
        </span>
        <span className="flex w-56 min-w-0 shrink-0 text-fg-muted">
          {e.client && line.openClient ? (
            <button type="button" className="max-w-full truncate rounded text-left text-fg hover:underline" onClick={line.openClient} title={`${e.client.name} (${e.client.code})`}>
              {e.client.name}
            </button>
          ) : (
            <span className="truncate">
              {e.entityLabel}
              {line.recordId !== null ? ` ${line.recordId}` : ''}
            </span>
          )}
        </span>
      </div>
      {open && hasDetail && (
        <div className="mt-2 space-y-3 pl-10 text-xs">
          <p className="text-fg-muted">
            Entry {formatCount(e.id)}: {e.entityLabel.toLowerCase()}
            {line.recordId !== null ? ` ${line.recordId}` : ''}
            {e.client ? `, client ${e.client.code}` : ''}.{e.truncated ? ' The values were shortened to fit on screen; the CSV holds them in full.' : ''}
          </p>
          {line.changes.length > 0 && (
            <table className="tabular w-full max-w-3xl text-xs">
              <caption className="sr-only">Fields changed in entry {e.id}</caption>
              <thead>
                <tr className="text-left text-fg-muted">
                  <th scope="col" className={cx(CELL, 'pr-3 font-medium')}>
                    Field
                  </th>
                  <th scope="col" className={cx(CELL, 'pr-3 font-medium')}>
                    Before
                  </th>
                  <th scope="col" className={cx(CELL, 'font-medium')}>
                    After
                  </th>
                </tr>
              </thead>
              <tbody>
                {line.changes.map((c) => (
                  <tr key={c.field} className="hairline border-t">
                    <th scope="row" className={cx(CELL, 'pr-3 text-left font-normal text-fg')}>
                      {c.label}
                    </th>
                    <td className={cx(CELL, 'pr-3 font-mono text-fg-muted')}>{c.before}</td>
                    <td className={cx(CELL, 'font-mono text-fg')}>{c.after}</td>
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

export function AuditLogTabView(props: AuditLogTabViewProps): JSX.Element {
  const { list, filtered, clear } = props
  return (
    <div className="flex flex-col gap-4" data-testid="audit-log">
      <ChainCard {...props.chain} />

      <div className="flex flex-wrap items-start justify-between gap-3">
        <p className="max-w-prose text-[13px] leading-5 text-fg-muted">
          Every change made in the app, and every time a sealed value was shown, newest first. Entries can only be added: nothing here can be changed or removed from inside the app, and the chain above shows any change made around it.
        </p>
        <GlassButton variant="secondary" icon={FileDown} loading={props.saving} disabled={!props.canSave} onClick={props.save} data-testid="audit-save-csv" data-print="hide">
          {filtered ? 'Save these as CSV…' : 'Save as CSV…'}
        </GlassButton>
      </div>

      <div className="flex flex-wrap items-end gap-3" data-print="hide">
        <div className="min-w-[16rem] flex-1">
          <SearchInput value={props.search} onChange={props.setSearch} label="Search the audit log" placeholder="Words, a name or a record number" />
        </div>
        <span className="flex items-center gap-2 text-[13px] text-fg-muted">
          <span>From</span>
          <DateInput aria-label="From day" value={props.from} onChange={props.setFrom} max={props.to ?? undefined} className="w-40" />
          <span>to</span>
          <DateInput aria-label="To day" value={props.to} onChange={props.setTo} min={props.from ?? undefined} className="w-40" />
        </span>
      </div>
      <div className="flex flex-wrap items-end gap-2" data-print="hide">
        <Select size="sm" aria-label="Who" value={props.who} placeholder="Anyone" options={props.whoOptions} onChange={props.setWho} className="w-52" />
        <Select size="sm" aria-label="Action" value={props.action} placeholder="Every action" options={props.actionOptions} onChange={props.setAction} className="w-64" />
        <Select size="sm" aria-label="Kind of record" value={props.entity} placeholder="Every kind of record" options={props.entityOptions} onChange={props.setEntity} className="w-56" />
        {filtered && (
          <GlassButton size="sm" variant="ghost" icon={X} onClick={clear}>
            Clear
          </GlassButton>
        )}
      </div>
      <div className="max-w-md" data-print="hide">
        <ClientPicker label="Only one client’s entries" value={props.client} onChange={props.setClient} />
      </div>

      {list.status === 'error' ? (
        <LoadProblem title="The audit log couldn’t be read" error={list.error} onRetry={list.retry} retrying={list.retrying} />
      ) : list.status === 'loading' ? (
        <Loading label="Reading the audit log…" />
      ) : list.status === 'empty' ? (
        <EmptyState size="sm" icon={filtered ? SearchX : ScrollText} title={filtered ? 'No entries match' : 'Nothing recorded yet'} body={filtered ? 'No entry matches the days, person, action, record, client and words chosen.' : 'Every change made in the app will be listed here.'} action={filtered ? <GlassButton onClick={clear}>Clear the choices</GlassButton> : undefined} />
      ) : (
        <GlassPanel padding="none" className={cx('px-5 transition-opacity', list.fetching && 'opacity-70')} aria-busy={list.fetching}>
          <div className="hidden gap-4 hairline border-b py-2 pl-10 text-xs text-fg-muted md:flex" aria-hidden>
            <span className="w-36">When</span>
            <span className="w-36">Who</span>
            <span className="flex-1">What</span>
            <span className="w-56">Client or record</span>
          </div>
          <ul className="hairline divide-y" aria-label="Audit entries" data-testid="audit-entries">
            {list.lines.map((line) => (
              <EntryRow key={line.entry.id} line={line} />
            ))}
          </ul>
          <div className="flex flex-wrap items-center justify-between gap-3 hairline border-t py-3 text-[13px] text-fg-muted">
            <span>
              Showing {formatCount(list.lines.length)} of {plural(list.total, 'entry', 'entries')}.
            </span>
            {list.moreError && (
              <span role="alert" className="text-danger">
                {list.moreError}
              </span>
            )}
            {list.hasMore && (
              <GlassButton size="sm" variant="secondary" loading={list.loadingMore} onClick={list.loadMore} data-testid="audit-more">
                Show the next {AUDIT_PAGE}
              </GlassButton>
            )}
          </div>
        </GlassPanel>
      )}
    </div>
  )
}
