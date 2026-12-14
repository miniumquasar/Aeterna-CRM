/**
 * Security → Audit log (partners and managers): state and actions for
 * AuditLogTabView.tsx, which draws what this returns (03_UI_Spec §7.1, OD-2
 * strict). Owned by the aml domain.
 *
 * useAuditLogTab() holds:
 *  - the choices that narrow the log: the days from and to, who, the action,
 *    the kind of record, one client, and the words (debounced, 300 ms), with
 *    Clear;
 *  - `audit.list`: the first hundred entries the choices match, newest first
 *    (the last page kept while the next comes), with the choices' options and
 *    how often each appears;
 *  - Show the next 100: `audit.list` again with `beforeId`, called directly,
 *    its entries kept only for the choices they were asked for (a change of
 *    choice starts again from the first page), with its refusal in words;
 *  - `audit.check`: the chain check (kept for ten minutes), with Check again;
 *  - `audit.exportCsv`: Save as CSV for every entry the choices match, with
 *    its toast (nothing to invalidate: the list is read again when next
 *    opened, as before);
 *  - which entries are open to their detail, each entry's values laid out to
 *    read, and a client's name opening their file.
 *
 *   const s = useAuditLogTab()
 *   <AuditLogTabView {...s} />
 */
import { useState } from 'react'
import { keepPreviousData } from '@tanstack/react-query'
import type { AuditChainReport, AuditEntry, AuditQuery } from '@shared/contracts/aml'
import type { CivilDate } from '@shared/domain/dates'
import type { SelectOption } from '@renderer/components/ui'
import { toast } from '@renderer/stores/toast'
import { call, errorMessage, useApiMutation, useApiQuery, type ApiCallError } from '@renderer/lib/api'
import { formatCount, plural } from '@renderer/lib/format'
import { useDebounced } from '@renderer/lib/hooks'
import { navigate } from '@renderer/stores/router'

/** Entries read at a time: the first page, and each Show the next. */
export const AUDIT_PAGE = 100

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

/** The client chosen, as ClientPicker shows it; null for every client. */
export type AuditClient = { id: number; name: string; code: string } | null

/** The chain check: every entry hash-chained to the one before. */
export interface AuditChainState {
  report: AuditChainReport | undefined
  /** Until the first check has come. */
  loading: boolean
  error: ApiCallError | null
  /** A check is running (the first, or Check again). */
  checking: boolean
  check: () => void
}

/** One field changed in an entry, its values short and on one line. */
export interface AuditChangeLine {
  field: string
  label: string
  before: string
  after: string
}

/** One entry as the list draws it. */
export interface AuditLine {
  entry: AuditEntry
  /** The summary, or the action in words when there is none. */
  label: string
  /** The first five fields changed in words, and how many more; null when none changed. */
  changedWords: string | null
  /** The record's id beside its kind; null for the firm's own record or none. */
  recordId: string | null
  /** The values before and after, laid out to read; '' for none. */
  before: string
  after: string
  changes: AuditChangeLine[]
  /** There is a detail to open (values, or a record). */
  hasDetail: boolean
  open: boolean
  toggle: () => void
  /** Opens the client's file; null when the entry is for no client. */
  openClient: (() => void) | null
}

export type AuditListState =
  | { status: 'error'; error: ApiCallError | null; retry: () => void; retrying: boolean }
  | { status: 'loading' }
  | { status: 'empty' }
  | {
      status: 'ready'
      lines: AuditLine[]
      /** Everything the choices match, before paging. */
      total: number
      /** The next page for new choices is being read (the last one stays shown). */
      fetching: boolean
      /** There are older entries to show. */
      hasMore: boolean
      loadMore: () => void
      loadingMore: boolean
      /** Show the next's refusal, in words. */
      moreError: string | null
    }

export interface AuditLogTabState {
  chain: AuditChainState
  search: string
  setSearch: (search: string) => void
  from: CivilDate | null
  setFrom: (day: CivilDate | null) => void
  to: CivilDate | null
  setTo: (day: CivilDate | null) => void
  /** A person's id, 'system' for the app itself, or '' for anyone. */
  who: string
  setWho: (who: string) => void
  whoOptions: SelectOption<string>[]
  action: string
  setAction: (action: string) => void
  actionOptions: SelectOption<string>[]
  entity: string
  setEntity: (entity: string) => void
  entityOptions: SelectOption<string>[]
  client: AuditClient
  setClient: (client: AuditClient) => void
  /** Anything is chosen to narrow the log. */
  filtered: boolean
  clear: () => void
  /** Save as CSV: there are entries to save. */
  canSave: boolean
  save: () => void
  saving: boolean
  list: AuditListState
}

interface MorePages {
  /** The choices these pages were asked for. */
  key: string
  entries: AuditEntry[]
  nextBeforeId: number | null
  loading: boolean
  error: string | null
}

const noMore = (key: string): MorePages => ({ key, entries: [], nextBeforeId: null, loading: false, error: null })

export function useAuditLogTab(): AuditLogTabState {
  const [from, setFrom] = useState<CivilDate | null>(null)
  const [to, setTo] = useState<CivilDate | null>(null)
  const [who, setWho] = useState('')
  const [action, setAction] = useState('')
  const [entity, setEntity] = useState('')
  const [client, setClient] = useState<AuditClient>(null)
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
  const first = useApiQuery('audit.list', { ...filters, limit: AUDIT_PAGE }, { placeholderData: keepPreviousData })
  const [more, setMore] = useState<MorePages>(() => noMore(key))
  const extra = more.key === key ? more : noMore(key)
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
      const page = await call('audit.list', { ...filters, limit: AUDIT_PAGE, beforeId: nextBeforeId })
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

  const line = (e: AuditEntry): AuditLine => {
    const before = prettyValue(e.before)
    const after = prettyValue(e.after)
    const forClient = e.client
    return {
      entry: e,
      label: e.summary ?? e.actionLabel,
      changedWords: e.changed.length > 0 ? `${e.changed.slice(0, 5).map((c) => c.label).join(', ')}${e.changed.length > 5 ? `, and ${e.changed.length - 5} more` : ''}` : null,
      recordId: e.entityId && e.entity !== 'firm' ? e.entityId : null,
      before,
      after,
      changes: e.changed.map((c) => ({ field: c.field, label: c.label, before: shortValue(c.before), after: shortValue(c.after) })),
      hasDetail: !!(before || after || e.entityId),
      open: opened.has(e.id),
      toggle: () => toggle(e.id),
      openClient: forClient ? () => navigate('clientFile', { clientId: forClient.id }) : null
    }
  }

  const list: AuditListState =
    first.isError && !data
      ? { status: 'error', error: first.error, retry: () => void first.refetch(), retrying: first.isFetching }
      : !data
        ? { status: 'loading' }
        : entries.length === 0
          ? { status: 'empty' }
          : {
              status: 'ready',
              lines: entries.map(line),
              total: data.total,
              fetching: first.isFetching,
              hasMore: nextBeforeId !== null,
              loadMore: () => void loadMore(),
              loadingMore: extra.loading,
              moreError: extra.error
            }

  return {
    chain: { report: chain.data, loading: chain.isPending, error: chain.error, checking: chain.isFetching, check: () => void chain.refetch() },
    search,
    setSearch,
    from,
    setFrom,
    to,
    setTo,
    who,
    setWho,
    whoOptions: [{ value: 'system', label: `The app itself${data ? ` (${formatCount(data.systemEntries)})` : ''}` }, ...(data?.people ?? []).map((p) => ({ value: String(p.id), label: `${p.name} (${formatCount(p.count)})` }))],
    action,
    setAction,
    actionOptions: (data?.actions ?? []).map((a) => ({ value: a.action, label: `${a.label} (${formatCount(a.count)})` })),
    entity,
    setEntity,
    entityOptions: (data?.entities ?? []).map((x) => ({ value: x.entity, label: `${x.label} (${formatCount(x.count)})` })),
    client,
    setClient,
    filtered,
    clear,
    canSave: !!data && data.total > 0,
    save,
    saving: exportCsv.isPending,
    list
  }
}
