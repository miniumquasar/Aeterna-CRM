/**
 * Where a client stands with the practice, and which clients the practice
 * no longer acts for.
 *
 * A client whose status is Former client, Ceased or Dissolved, or whose
 * company Companies House lists as dissolved, is a "no longer" client.
 * Their records are kept in full and can always be found and opened, but
 * everyday work leaves them out: deadlines, risk, the forecast, the
 * Companies House check, onboarding gaps and the client list's everyday
 * view. Money they still owe stays in Billing until it is paid.
 *
 * One definition for both processes: the screens use the functions, the
 * main process the SQL (liveClientsSql), so deadlines, risk, the forecast,
 * notifications and every count agree on who counts as current.
 * Owned by the clients domain.
 *
 *   isNoLongerClient({ status, companyStatus })     the rule, in TypeScript
 *   liveClientsSql('c')                              the same rule as a SQL condition
 *   noLongerLabel(…)                                 'Former client' / 'Ceased' / 'Dissolved' / null
 *   clientDisplayName({ name, code })                'Alder Ltd (CL0042)'
 */

export const CLIENT_STATUSES = ['prospect', 'onboarding', 'active', 'review_required', 'dormant', 'former_client', 'ceased', 'dissolved'] as const
export type ClientStatus = (typeof CLIENT_STATUSES)[number]

export const CLIENT_STATUS_LABELS: Record<ClientStatus, string> = {
  prospect: 'Prospect',
  onboarding: 'Onboarding',
  active: 'Active',
  review_required: 'Review required',
  dormant: 'Dormant',
  former_client: 'Former client',
  ceased: 'Ceased',
  dissolved: 'Dissolved'
}

/** One line on each, for the status choices. */
export const CLIENT_STATUS_DESCRIPTIONS: Record<ClientStatus, string> = {
  prospect: 'Talking to us; not yet engaged',
  onboarding: 'Engaged; still being set up',
  active: 'A client we act for now',
  review_required: 'Acting for them, with something to look at',
  dormant: 'A client with nothing to file for now',
  former_client: 'We no longer act for them; records kept',
  ceased: 'Stopped trading; records kept',
  dissolved: 'The company is dissolved; records kept'
}

/** The pill's tone for each status. Colour is never the only signal: the word is always shown. */
export const CLIENT_STATUS_TONES: Record<ClientStatus, 'success' | 'info' | 'accent' | 'warning' | 'neutral'> = {
  prospect: 'info',
  onboarding: 'accent',
  active: 'success',
  review_required: 'warning',
  dormant: 'neutral',
  former_client: 'neutral',
  ceased: 'neutral',
  dissolved: 'neutral'
}

/** The statuses that mean the practice no longer acts for the client. */
export const NO_LONGER_STATUSES: readonly ClientStatus[] = ['former_client', 'ceased', 'dissolved']

export function isClientStatus(value: unknown): value is ClientStatus {
  return typeof value === 'string' && (CLIENT_STATUSES as readonly string[]).includes(value)
}

/** Reads a status as people write it in a spreadsheet ('Former client', 'former', 'Live', 'Inactive'), or null. */
export function parseClientStatus(text: string | null | undefined): ClientStatus | null {
  const t = (text ?? '').trim().toLowerCase().replace(/[^a-z]+/g, ' ').trim()
  if (!t) return null
  for (const s of CLIENT_STATUSES) if (t === s.replace(/_/g, ' ') || t === CLIENT_STATUS_LABELS[s].toLowerCase()) return s
  const synonyms: Record<string, ClientStatus> = {
    live: 'active',
    current: 'active',
    client: 'active',
    lead: 'prospect',
    enquiry: 'prospect',
    new: 'onboarding',
    'in progress': 'onboarding',
    review: 'review_required',
    inactive: 'dormant',
    former: 'former_client',
    left: 'former_client',
    lost: 'former_client',
    disengaged: 'former_client',
    'no longer a client': 'former_client',
    closed: 'ceased',
    'stopped trading': 'ceased',
    'struck off': 'dissolved'
  }
  return synonyms[t] ?? null
}

export function isNoLongerStatus(status: string | null | undefined): boolean {
  return (NO_LONGER_STATUSES as readonly string[]).includes((status ?? '').trim().toLowerCase())
}

export interface ClientStanding {
  status?: string | null
  /** As Companies House reports it: 'active', 'dissolved', 'liquidation', … */
  companyStatus?: string | null
}

const companyDissolved = (c: ClientStanding): boolean => (c.companyStatus ?? '').trim().toLowerCase() === 'dissolved'

/** Whether the practice no longer acts for the client. */
export function isNoLongerClient(c: ClientStanding): boolean {
  return isNoLongerStatus(c.status) || companyDissolved(c)
}

/** Whether the practice acts for the client now (the opposite of isNoLongerClient). */
export const isCurrentClient = (c: ClientStanding): boolean => !isNoLongerClient(c)

/** Why a client is a no-longer client, in the words shown beside their name ('Former client'); null for a current client. */
export function noLongerLabel(c: ClientStanding): string | null {
  const status = (c.status ?? '').trim().toLowerCase()
  if (isNoLongerStatus(status)) return CLIENT_STATUS_LABELS[status as ClientStatus]
  return companyDissolved(c) ? 'Dissolved' : null
}

/** Which clients a list shows: current ones (the everyday view), no-longer ones, or everyone. */
export const CLIENT_VIEWS = ['current', 'no_longer', 'all'] as const
export type ClientView = (typeof CLIENT_VIEWS)[number]

export const CLIENT_VIEW_LABELS: Record<ClientView, string> = {
  current: 'Current',
  no_longer: 'No longer clients',
  all: 'Everyone'
}

export const inClientView = (c: ClientStanding, view: ClientView): boolean => view === 'all' || (view === 'current') === !isNoLongerClient(c)

const NO_LONGER_LIST = NO_LONGER_STATUSES.map((s) => `'${s}'`).join(', ')

function safeAlias(alias: string): string {
  if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(alias)) throw new Error(`Unsafe table alias: ${alias}`)
  return alias
}

/**
 * A SQL condition true for a client the practice acts for now; `alias` is
 * the clients table's alias in the query. Everyday work reads only these:
 *
 *   SELECT … FROM deadlines d JOIN clients c ON c.id = d.client_id WHERE ${currentClientSql('c')}
 */
export function currentClientSql(alias = 'c'): string {
  const a = safeAlias(alias)
  return `(${a}.status NOT IN (${NO_LONGER_LIST}) AND lower(trim(coalesce(${a}.company_status, ''))) <> 'dissolved')`
}

/**
 * The one SQL fragment for "the clients the practice acts for now", for
 * every domain's everyday queries (deadlines, risk, forecast, notifications,
 * the Companies House check, onboarding gaps). The same as currentClientSql.
 */
export const liveClientsSql = currentClientSql

/** The opposite of currentClientSql: a client the practice no longer acts for. */
export function noLongerClientSql(alias = 'c'): string {
  return `(NOT ${currentClientSql(alias)})`
}

/** The condition for a list view. */
export function clientViewSql(view: ClientView, alias = 'c'): string {
  if (view === 'all') return '1 = 1'
  return view === 'current' ? currentClientSql(alias) : noLongerClientSql(alias)
}

// ── Companies House's own word for the company ──────────────────────────────

const COMPANY_STATUS_LABELS: Record<string, string> = {
  active: 'Active',
  dissolved: 'Dissolved',
  liquidation: 'In liquidation',
  receivership: 'In receivership',
  administration: 'In administration',
  'voluntary-arrangement': 'Voluntary arrangement',
  'converted-closed': 'Converted or closed',
  'insolvency-proceedings': 'Insolvency proceedings',
  registered: 'Registered',
  removed: 'Removed',
  closed: 'Closed',
  open: 'Open'
}

/** 'liquidation' → 'In liquidation'; anything unknown as Companies House wrote it. */
export function companyStatusLabel(status: string | null | undefined): string | null {
  const s = (status ?? '').trim().toLowerCase()
  if (!s) return null
  return COMPANY_STATUS_LABELS[s] ?? s.charAt(0).toUpperCase() + s.slice(1).replace(/[-_]/g, ' ')
}

/** True when Companies House's status is worth a warning on the client file (anything but active). */
export function companyStatusNeedsLook(status: string | null | undefined): boolean {
  const s = (status ?? '').trim().toLowerCase()
  return s !== '' && s !== 'active' && s !== 'registered' && s !== 'open'
}

// ── How a client is named in other records ──────────────────────────────────

export interface NamedClient {
  name: string
  code: string
  status?: string | null
  companyStatus?: string | null
}

/**
 * A client as other screens, messages and exports name them: 'Alder Ltd
 * (CL0042)'. With `standing`, a no-longer client says so: 'Alder Ltd
 * (CL0042, former client)'.
 */
export function clientDisplayName(c: NamedClient, options: { standing?: boolean } = {}): string {
  const name = c.name.trim() || 'Unnamed client'
  const code = c.code.trim()
  const label = options.standing ? noLongerLabel(c) : null
  const inside = [code, label ? label.toLowerCase() : null].filter(Boolean).join(', ')
  return inside ? `${name} (${inside})` : name
}
