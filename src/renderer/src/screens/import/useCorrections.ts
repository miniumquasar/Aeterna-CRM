/**
 * Import corrections (07 §4): state and actions for CorrectionsScreen.tsx,
 * which draws what this returns (03_UI_Spec §7.1, OD-2 strict). Owned by
 * the import domain. Partners only (OD-19 (a)): the route asks for a
 * partner, and main refuses everyone else.
 *
 * The channels:
 *  - `import.heldSummary`: the email addresses held, the soonest day a held
 *    value is deleted, the logins the last passwords preview waits on and
 *    the open periods kept as history, with their clients (07 §7.3), for
 *    the tiles, the assurance sentence and the tab badges;
 *  - `issues.summary`: the open data issues and those that need fixing, for
 *    the *Data issues* tile.
 *
 * Nothing here opens a dialog or asks for a password: the screen settles as
 * soon as the two reads come back. The tab is the route's (`params.tab`:
 * `emails`, the default, `history`, `logins`, `issues` or `leftOut`), and
 * choosing another writes it to the address in place.
 *
 * Two tabs' hooks live here too, each drawn by its own tab:
 *  - `useIssuesTab` (IssuesTab.tsx, 07 §4.2, §9): the open data issues the
 *    import raised, by kind, from `issues.summary` (the tile's own read, so
 *    no second call), each with **Open the register** on
 *    `issues { source: 'import', kind }`;
 *  - `useLeftOut` (LeftOutTab.tsx, 07 §4.2, §5): what each import left out
 *    on purpose, as its batch recorded it (`import.status`: the clients,
 *    the sheets and what leaving the clients out also left out), newest
 *    first, with **Import again**, which opens Import.
 *
 *   const c = useCorrections(params)
 *   if (c.state === 'ready') c.setTab('history')
 */
import type { CivilDate } from '@shared/domain/dates'
import type { IssueKindCount } from '@shared/contracts/aml'
import { HELD_RETENTION_DAYS, type HeldHistoric, type HeldLoginsWaiting, type ImportLeftOut } from '@shared/contracts/import'
import { useApiQuery } from '@renderer/lib/api'
import { formatDate } from '@renderer/lib/format'
import type { RouteParams } from '@renderer/navigation/routes'
import { navigate } from '@renderer/stores/router'

/** The screen's tabs, in the order shown (07 §4.1). */
export const CORRECTIONS_TABS = ['emails', 'history', 'logins', 'issues', 'leftOut'] as const
export type CorrectionsTab = (typeof CORRECTIONS_TABS)[number]

/** The tab a route's `tab` parameter names, or the email addresses for a missing or unknown one. */
export function correctionsTab(value: unknown): CorrectionsTab {
  return typeof value === 'string' && (CORRECTIONS_TABS as readonly string[]).includes(value) ? (value as CorrectionsTab) : 'emails'
}

/**
 * The sentence under the tiles (07 §4.2), also shown in the import's done
 * panel: the date is the soonest a held email address is deleted, or the
 * retention period when nothing is held.
 */
export function correctionsAssurance(nextExpiry: CivilDate | null): string {
  const until = nextExpiry ? `until ${formatDate(nextExpiry, 'long')}` : `for ${HELD_RETENTION_DAYS} days after the import`
  return (
    'Nothing is lost. Passwords and login IDs are loaded into the vault from here, from the workbook, whenever you choose. ' +
    `Email addresses are held here ${until}, to attach to a client or discard. ` +
    'Historic periods are on each client’s file as history, hidden from the worklist. ' +
    'Anything you left out of an import comes in when you run the import again without it: only what is missing is added.'
  )
}

/** The four tiles' figures (07 §4.2). */
export interface CorrectionsTiles {
  emails: {
    /** Email addresses still held. */
    held: number
    /** The soonest day a held value is deleted, or null when nothing is held. */
    nextExpiry: CivilDate | null
  }
  /** Open periods kept as history across the practice, and on how many clients. */
  historic: HeldHistoric
  logins: {
    /** From the last passwords preview of a chosen workbook; null when none was made. */
    waiting: HeldLoginsWaiting | null
    /** Every login that preview waits on; null with no preview. */
    total: number | null
    /** Logins the import held back because their client is unknown. */
    heldNoClient: number
  }
  issues: {
    /** Open or in progress. */
    open: number
    needFixing: number
  }
}

export interface CorrectionsReady {
  state: 'ready'
  tab: CorrectionsTab
  /** Shows a tab, written to the address in place. */
  setTab: (tab: string) => void
  tiles: CorrectionsTiles
  /** The assurance sentence, with its date. */
  assurance: string
  /** No email address held, no historic period and no login waiting. */
  nothingWaiting: boolean
  refreshing: boolean
}

export type CorrectionsState = { state: 'loading' } | { state: 'error'; error: unknown; retry: () => void; retrying: boolean } | CorrectionsReady

export function useCorrections(params: RouteParams | undefined): CorrectionsState {
  const tab = correctionsTab(params?.tab)
  const held = useApiQuery('import.heldSummary', undefined)
  const issues = useApiQuery('issues.summary', undefined)
  const retry = (): void => {
    void held.refetch()
    void issues.refetch()
  }

  if (held.isPending || issues.isPending) return { state: 'loading' }
  if (held.isError || issues.isError) {
    const failed = held.isError ? held : issues
    return { state: 'error', error: failed.error, retry, retrying: held.isFetching || issues.isFetching }
  }
  const h = held.data
  const s = issues.data
  const waiting = h.loginsWaiting
  const total = waiting ? waiting.needsPermission + waiting.noClient + waiting.switchOff : null
  const tiles: CorrectionsTiles = {
    emails: { held: h.counts.email.held, nextExpiry: h.nextExpiry },
    historic: h.historic,
    logins: { waiting, total, heldNoClient: h.counts.login.held },
    issues: { open: s.open + s.inProgress, needFixing: s.needFixing }
  }
  return {
    state: 'ready',
    tab,
    setTab: (id) => navigate('importCorrections', { tab: correctionsTab(id) }, { replace: true }),
    tiles,
    assurance: correctionsAssurance(h.nextExpiry),
    nothingWaiting: tiles.emails.held === 0 && tiles.historic.periods === 0 && (total ?? 0) === 0 && tiles.logins.heldNoClient === 0,
    refreshing: held.isFetching || issues.isFetching
  }
}

/** A read of a tab's own: still coming, or couldn't be read, with Try again. */
type TabRead<T> = { state: 'loading' } | { state: 'error'; error: unknown; retry: () => void; retrying: boolean } | T

// ── The Data issues tab (07 §4.2, §9) ───────────────────────────────────────

/** Where a data issue the import raised comes from, as the register filters it. */
export const IMPORT_ISSUE_SOURCE = 'import'

export interface IssuesTabReady {
  state: 'ready'
  /** The open and in-progress issues the import raised, by kind in words, most first. */
  kinds: readonly IssueKindCount[]
  /** How many those are, all kinds together. */
  fromImport: number
  /** Open and in-progress issues that came from anything else (reference checks, Companies House, …). */
  elsewhere: number
  /** Opens the register on the import's issues: of one kind, or of every kind with none given. */
  openRegister: (kind?: string) => void
  /** Opens the register on every open issue, wherever it came from. */
  openAll: () => void
}

export type IssuesTabState = TabRead<IssuesTabReady>

export function useIssuesTab(): IssuesTabState {
  const summary = useApiQuery('issues.summary', undefined)
  if (summary.isPending) return { state: 'loading' }
  if (summary.isError) return { state: 'error', error: summary.error, retry: () => void summary.refetch(), retrying: summary.isFetching }
  const byKind = summary.data.byKind.filter((k) => k.count > 0)
  const kinds = byKind.filter((k) => k.source === IMPORT_ISSUE_SOURCE).map(({ kind, label, count }) => ({ kind, label, count }))
  const fromImport = kinds.reduce((sum, k) => sum + k.count, 0)
  return {
    state: 'ready',
    kinds,
    fromImport,
    elsewhere: byKind.reduce((sum, k) => sum + k.count, 0) - fromImport,
    openRegister: (kind) => navigate('issues', kind ? { source: IMPORT_ISSUE_SOURCE, kind } : { source: IMPORT_ISSUE_SOURCE }),
    openAll: () => navigate('issues')
  }
}

// ── The Left out tab (07 §4.2, §5) ──────────────────────────────────────────

/** One import that left clients or sheets out on purpose, as its batch recorded it. */
export interface LeftOutBatch {
  id: number
  fileName: string
  /** When it was imported, an instant. */
  committedAt: string
  /** Who imported it, when the person is still known. */
  committedBy: string | null
  /** Undone since: nothing that import brought in is in place. */
  undone: boolean
  /** The workbook's CLIENT_IDs left out, sorted. */
  clientKeys: readonly string[]
  /** The optional sheets left out, which were not read. */
  sheets: readonly string[]
  /** What leaving the clients out also left out, per register: none of the clients' own rows, and none at 0. */
  also: ImportLeftOut['cascade']
  /** How many rows those are, all registers together. */
  alsoRows: number
}

export interface LeftOutReady {
  state: 'ready'
  /** Imports made, in place or undone: with none, nothing can have been left out yet. */
  imports: number
  /** The imports that left anything out, newest first. */
  batches: readonly LeftOutBatch[]
  /** Import again: opens Import, where the workbook is chosen, previewed and imported without what was left out. */
  importAgain: () => void
}

export type LeftOutState = TabRead<LeftOutReady>

export function useLeftOut(): LeftOutState {
  const status = useApiQuery('import.status', undefined)
  if (status.isPending) return { state: 'loading' }
  if (status.isError) return { state: 'error', error: status.error, retry: () => void status.refetch(), retrying: status.isFetching }
  const batches: LeftOutBatch[] = []
  for (const b of status.data.batches) {
    const { clientKeys, sheets, cascade } = b.omitted
    if (clientKeys.length === 0 && sheets.length === 0) continue
    const also = cascade.filter((c) => c.table !== 'clients' && c.count > 0)
    batches.push({
      id: b.id,
      fileName: b.fileName,
      committedAt: b.committedAt,
      committedBy: b.committedBy?.name ?? null,
      undone: b.status === 'undone',
      clientKeys,
      sheets,
      also,
      alsoRows: also.reduce((sum, c) => sum + c.count, 0)
    })
  }
  return { state: 'ready', imports: status.data.batches.length, batches, importAgain: () => navigate('import') }
}
