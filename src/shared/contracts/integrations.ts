/**
 * Companies House and the local assistant. Owned by the integrations domain
 * (docs/DOMAINS.md).
 *
 * Companies House: the firm's own API key (Settings → Companies House), a
 * search, one company's profile, officers, people with significant control
 * and filing history, what the daily check and the optional stream have
 * noticed about each client company, and bringing a client record up to
 * date from the register.
 *
 * The assistant: whether Ollama is installed, running and has the model (and
 * what to do on this computer if not), downloading the model from inside the
 * app, conversations with look-ups into the practice's records, and the
 * briefings on Forecast and the client file.
 *
 * HMRC: the integration's channels, declared in `./hmrc.ts` and spread in
 * here (07 §26.1).
 */
import type { ChannelTable, ChannelSpec } from '../ipc/spec'
import type { CivilDate } from '../domain/dates'
import type { PersonRef } from './clients'
import { hmrcChannels, type HmrcContract } from './hmrc'

// ── Companies House: vocabulary ─────────────────────────────────────────────

/** The streams Companies House offers (its Streaming API). */
export const CH_STREAM_ENDPOINTS = [
  '/companies',
  '/filings',
  '/officers',
  '/persons-with-significant-control',
  '/charges',
  '/insolvency-cases',
  '/disqualified-officers',
  '/company-exemptions',
  '/persons-with-significant-control-statements'
] as const
export type ChStreamEndpoint = (typeof CH_STREAM_ENDPOINTS)[number]

export const CH_STREAM_LABELS: Record<ChStreamEndpoint, string> = {
  '/companies': 'Company information',
  '/filings': 'Filing history',
  '/officers': 'Officers',
  '/persons-with-significant-control': 'People with significant control',
  '/charges': 'Charges',
  '/insolvency-cases': 'Insolvency cases',
  '/disqualified-officers': 'Disqualified officers',
  '/company-exemptions': 'Company exemptions',
  '/persons-with-significant-control-statements': 'PSC statements'
}

/** The streams followed unless the practice chooses otherwise: everything an accountant hears about. */
export const DEFAULT_STREAMS: readonly ChStreamEndpoint[] = ['/companies', '/filings', '/officers', '/persons-with-significant-control', '/charges', '/insolvency-cases']

export const isStreamEndpoint = (v: unknown): v is ChStreamEndpoint => typeof v === 'string' && (CH_STREAM_ENDPOINTS as readonly string[]).includes(v)

/** What kind of change was noticed. */
export const CH_CHANGE_CATEGORIES = ['status', 'strike_off', 'accounts_overdue', 'confirmation_overdue', 'accounts', 'confirmation', 'officers', 'psc', 'charges', 'insolvency', 'address', 'name', 'filing', 'other'] as const
export type ChChangeCategory = (typeof CH_CHANGE_CATEGORIES)[number]

export const CH_CHANGE_CATEGORY_LABELS: Record<ChChangeCategory, string> = {
  status: 'Status',
  strike_off: 'Strike-off',
  accounts_overdue: 'Accounts overdue',
  confirmation_overdue: 'Confirmation statement overdue',
  accounts: 'Accounts',
  confirmation: 'Confirmation statement',
  officers: 'Officers',
  psc: 'People with significant control',
  charges: 'Charges',
  insolvency: 'Insolvency',
  address: 'Registered office',
  name: 'Name',
  filing: 'Filing',
  other: 'Other'
}

export const isChChangeCategory = (v: unknown): v is ChChangeCategory => typeof v === 'string' && (CH_CHANGE_CATEGORIES as readonly string[]).includes(v)

/** A company number as Companies House writes it: 8 characters, upper case ("1234567" → "01234567", "sc 12345" → "SC012345"); null when it can't be one. */
export function companyNumber(value: unknown): string | null {
  if (typeof value !== 'string' && typeof value !== 'number') return null
  const raw = String(value).toUpperCase().replace(/[\s.-]/g, '')
  if (!raw) return null
  if (/^\d{1,8}$/.test(raw)) return raw.padStart(8, '0')
  const prefixed = /^([A-Z]{2})(\d{1,6})$/.exec(raw)
  if (prefixed) return prefixed[1] + prefixed[2].padStart(6, '0')
  return /^[A-Z0-9]{8}$/.test(raw) ? raw : null
}

/** Statuses that need no attention; every other status is a red flag. */
const ORDINARY_STATUS = new Set(['active', 'registered', 'open'])
export const isRedStatus = (status: string | null | undefined): boolean => !!status && !ORDINARY_STATUS.has(status.toLowerCase())

export const STRIKE_OFF_DETAIL = 'active-proposal-to-strike-off'

const COMPANY_TYPE_LABELS: Record<string, string> = {
  ltd: 'Private limited company',
  plc: 'Public limited company',
  llp: 'Limited liability partnership',
  'private-limited-guarant-nsc': 'Private company limited by guarantee, no share capital',
  'private-limited-guarant-nsc-limited-exemption': 'Private company limited by guarantee, exempt from using "Limited"',
  'private-limited-shares-section-30-exemption': 'Private limited company, exempt from using "Limited"',
  'private-unlimited': 'Private unlimited company',
  'private-unlimited-nsc': 'Private unlimited company, no share capital',
  'limited-partnership': 'Limited partnership',
  'charitable-incorporated-organisation': 'Charitable incorporated organisation',
  'scottish-charitable-incorporated-organisation': 'Scottish charitable incorporated organisation',
  'industrial-and-provident-society': 'Industrial and provident society',
  'registered-society-non-jurisdictional': 'Registered society',
  'community-interest-company': 'Community interest company',
  'oversea-company': 'Overseas company',
  'uk-establishment': 'UK establishment of an overseas company',
  'royal-charter': 'Royal charter company',
  'old-public-company': 'Old public company',
  'european-public-limited-liability-company-se': 'European public limited-liability company',
  'registered-overseas-entity': 'Registered overseas entity',
  'unregistered-company': 'Unregistered company'
}

/** 'accounts-with-accounts-type-micro-entity' → 'Accounts with accounts type micro entity'. */
export function humanise(key: string | null | undefined): string {
  const s = (key ?? '').trim()
  if (!s) return ''
  const words = s.replace(/[-_]+/g, ' ').trim()
  return words.charAt(0).toUpperCase() + words.slice(1)
}

/** 'ltd' → 'Private limited company'; anything unknown in plain words. */
export const companyTypeLabel = (type: string | null | undefined): string | null => (type ? (COMPANY_TYPE_LABELS[type.toLowerCase()] ?? humanise(type)) : null)

const OFFICER_ROLE_LABELS: Record<string, string> = {
  director: 'Director',
  secretary: 'Secretary',
  'llp-member': 'LLP member',
  'llp-designated-member': 'Designated LLP member',
  'corporate-director': 'Corporate director',
  'corporate-secretary': 'Corporate secretary',
  'corporate-llp-member': 'Corporate LLP member',
  'corporate-llp-designated-member': 'Corporate designated LLP member',
  'nominee-director': 'Nominee director',
  'nominee-secretary': 'Nominee secretary',
  'corporate-nominee-director': 'Corporate nominee director',
  'corporate-nominee-secretary': 'Corporate nominee secretary',
  'judicial-factor': 'Judicial factor',
  'manager-of-an-eeig': 'Manager of an EEIG',
  'member-of-a-management-organ': 'Member of a management organ',
  'member-of-a-supervisory-organ': 'Member of a supervisory organ',
  'member-of-an-administrative-organ': 'Member of an administrative organ',
  'person-authorised-to-represent': 'Person authorised to represent',
  'person-authorised-to-represent-and-accept': 'Person authorised to represent and accept',
  receiver: 'Receiver',
  'receiver-and-manager': 'Receiver and manager',
  'cic-manager': 'CIC manager',
  'general-partner-in-a-limited-partnership': 'General partner',
  'limited-partner-in-a-limited-partnership': 'Limited partner'
}

export const officerRoleLabel = (role: string | null | undefined): string => (role ? (OFFICER_ROLE_LABELS[role.toLowerCase()] ?? humanise(role)) : 'Officer')

const PSC_KIND_LABELS: Record<string, string> = {
  'individual-person-with-significant-control': 'Individual',
  'corporate-entity-person-with-significant-control': 'Corporate entity',
  'legal-person-person-with-significant-control': 'Legal person',
  'super-secure-person-with-significant-control': 'Protected details',
  'individual-beneficial-owner': 'Individual beneficial owner',
  'corporate-entity-beneficial-owner': 'Corporate beneficial owner',
  'legal-person-beneficial-owner': 'Legal person beneficial owner'
}

export const pscKindLabel = (kind: string | null | undefined): string => (kind ? (PSC_KIND_LABELS[kind.toLowerCase()] ?? humanise(kind)) : 'Person with significant control')

/**
 * 'ownership-of-shares-75-to-100-percent' → 'Owns 75% to 100% of the shares';
 * 'right-to-appoint-and-remove-directors-as-trust' → 'Can appoint or remove directors (as a trust)'.
 */
export function natureOfControlLabel(key: string): string {
  const k = key.toLowerCase()
  const via = k.endsWith('-as-trust') ? ' (as a trust)' : k.endsWith('-as-firm') ? ' (as a firm)' : ''
  const base = k.replace(/-as-(trust|firm)$/, '')
  const range = /-(\d+)-to-(\d+)-percent$/.exec(base)
  const pct = range ? `${range[1]}% to ${range[2]}%` : null
  if (base.startsWith('ownership-of-shares-more-than-25-percent')) return `Owns more than 25% of the shares${via}`
  if (base.startsWith('ownership-of-shares') && pct) return `Owns ${pct} of the shares${via}`
  if (base.startsWith('voting-rights-more-than-25-percent')) return `Holds more than 25% of the voting rights${via}`
  if (base.startsWith('voting-rights') && pct) return `Holds ${pct} of the voting rights${via}`
  if (base.startsWith('right-to-appoint-and-remove-directors')) return `Can appoint or remove directors${via}`
  if (base.startsWith('right-to-appoint-and-remove-members')) return `Can appoint or remove members${via}`
  if (base.startsWith('right-to-appoint-and-remove-person')) return `Can appoint or remove the person in charge${via}`
  if (base.startsWith('significant-influence-or-control')) return `Significant influence or control${via}`
  if (base.startsWith('part-right-to-share-surplus-assets')) return `Part right to share in surplus assets${via}`
  if (base.startsWith('right-to-share-surplus-assets')) return `Right to share in surplus assets${pct ? ` (${pct})` : ''}${via}`
  return humanise(base) + via
}

// ── Companies House: what the register says ─────────────────────────────────

export interface CompanySearchResult {
  companyNumber: string
  title: string
  status: string | null
  statusLabel: string | null
  type: string | null
  typeLabel: string | null
  incorporatedOn: CivilDate | null
  address: string | null
  /** A client already holds this company number. */
  client: { id: number; code: string; name: string } | null
}

export interface CompanyAccounts {
  nextDue: CivilDate | null
  overdue: boolean
  nextMadeUpTo: CivilDate | null
  lastMadeUpTo: CivilDate | null
  lastType: string | null
  /** The accounting reference date: the year end Companies House holds. */
  referenceDate: { day: number; month: number } | null
}

export interface CompanyConfirmationStatement {
  nextDue: CivilDate | null
  overdue: boolean
  nextMadeUpTo: CivilDate | null
  lastMadeUpTo: CivilDate | null
}

export interface CompanyAddressParts {
  line1: string | null
  line2: string | null
  town: string | null
  county: string | null
  postcode: string | null
  country: string | null
}

export interface CompanyProfile {
  companyNumber: string
  name: string
  status: string | null
  statusLabel: string | null
  /** 'active-proposal-to-strike-off', when the company is being struck off. */
  statusDetail: string | null
  type: string | null
  typeLabel: string | null
  jurisdiction: string | null
  incorporatedOn: CivilDate | null
  ceasedOn: CivilDate | null
  registeredOffice: string | null
  registeredOfficeParts: CompanyAddressParts
  sicCodes: string[]
  accounts: CompanyAccounts
  confirmationStatement: CompanyConfirmationStatement
  hasCharges: boolean
  hasInsolvencyHistory: boolean
  /** The things that need a look: a strike-off proposal, a status other than active, filings overdue at Companies House. */
  redFlags: string[]
}

export interface CompanyOfficer {
  name: string
  role: string
  roleLabel: string
  appointedOn: CivilDate | null
  resignedOn: CivilDate | null
  nationality: string | null
  occupation: string | null
  countryOfResidence: string | null
  /** The month and year only, as Companies House publishes them. */
  dateOfBirth: { month: number; year: number } | null
  address: string | null
  active: boolean
}

export interface CompanyPsc {
  name: string
  kind: string
  kindLabel: string
  naturesOfControl: string[]
  notifiedOn: CivilDate | null
  ceasedOn: CivilDate | null
  nationality: string | null
  countryOfResidence: string | null
  dateOfBirth: { month: number; year: number } | null
  address: string | null
  active: boolean
}

export interface CompanyFiling {
  transactionId: string
  date: CivilDate | null
  type: string | null
  category: string | null
  description: string
  pages: number | null
}

export interface CompanySection<T> {
  items: T[]
  total: number
  /** Why this part couldn't be read, when the profile could. */
  error: string | null
}

export interface CompanyDetail {
  profile: CompanyProfile
  officers: CompanySection<CompanyOfficer>
  pscs: CompanySection<CompanyPsc>
  filings: CompanySection<CompanyFiling>
  fetchedAt: string
  /** A client already holds this company number. */
  client: { id: number; code: string; name: string } | null
}

// ── Companies House: what the app has noticed ───────────────────────────────

/** A change at Companies House for one of the practice's clients, found by the daily check or the stream. */
export interface ChChange {
  id: number
  companyNumber: string
  client: { id: number; code: string; name: string } | null
  source: 'check' | 'stream'
  category: ChChangeCategory
  categoryLabel: string
  /** Strike-off, insolvency, a status other than active, or something overdue at Companies House. */
  redFlag: boolean
  summary: string
  publishedAt: string | null
  foundAt: string
}

export interface ChChangesQuery {
  /** How far back: 1 to 400 days. Default 14. */
  days?: number
  clientId?: number | null
  redFlagsOnly?: boolean
  category?: ChChangeCategory | null
  /** Default 300, at most 1,000. */
  limit?: number
}

/** A client company as last seen by the daily check or the stream. */
export interface ChCompanyState {
  companyNumber: string
  companyName: string | null
  status: string | null
  statusLabel: string | null
  statusDetail: string | null
  accountsNextDue: CivilDate | null
  accountsOverdue: boolean | null
  lastAccountsMadeUpTo: CivilDate | null
  csNextDue: CivilDate | null
  csOverdue: boolean | null
  csLastMadeUpTo: CivilDate | null
  registeredOffice: string | null
  hasInsolvencyHistory: boolean | null
  hasCharges: boolean | null
  checkedAt: string
  /** The last check's problem ('Not found at Companies House'), or null. */
  problem: string | null
  redFlags: string[]
}

export interface ClientCompaniesHouse {
  clientId: number
  companyNumber: string | null
  /** Why the client record's company number can't be looked up, when it isn't one Companies House would recognise. */
  companyNumberProblem: string | null
  state: ChCompanyState | null
  changes: ChChange[]
  /** The firm's API key is saved, so the register can be read. */
  apiKey: boolean
  /** The person can change Settings → Companies House (managers and partners). */
  canChangeSettings: boolean
}

/** A watched company with a red flag as last seen, for the Companies House watch screen (07 §16.2). */
export interface ChFlaggedCompany {
  client: { id: number; code: string; name: string }
  /** The client's status in the app ('active', 'dormant', …) and its label. */
  clientStatus: string
  clientStatusLabel: string
  /** The company status the client record holds now, and its label. */
  clientCompanyStatus: string | null
  clientCompanyStatusLabel: string | null
  companyNumber: string
  companyName: string | null
  /** The flags in words ('Proposal to strike off', 'Accounts overdue at Companies House', …). */
  redFlags: string[]
  /** When the first red-flag change still standing was found; null when none was recorded. */
  since: string | null
  checkedAt: string
}

export interface ChFlaggedQuery {
  /** Default 300, at most 1,000. */
  limit?: number
}

/** A client company the check couldn't find at Companies House. */
export interface ChNotFoundCompany {
  client: { id: number; code: string; name: string }
  /** The company number as the client record holds it. */
  numberAsHeld: string
  /** The same number as it was looked up. */
  companyNumber: string
  problem: string
  checkedAt: string
}

// ── Companies House: settings and the watch ─────────────────────────────────

export interface ChSettings {
  apiKey: { set: boolean; hint: string | null }
  dailyCheck: boolean
  streaming: { enabled: boolean; key: { set: boolean; hint: string | null }; streams: ChStreamEndpoint[] }
  /** Managers and partners change these. */
  canChange: boolean
}

export interface ChSettingsInput {
  /** A new key; null clears it; left out keeps it. */
  apiKey?: string | null
  dailyCheck?: boolean
  streamingEnabled?: boolean
  /** A new streaming key; null clears it; left out keeps it. */
  streamKey?: string | null
  streams?: ChStreamEndpoint[]
}

export interface ChKeyTestInput {
  /** The key to try; left out, the saved one. */
  apiKey?: string | null
}

export interface ChKeyTest {
  ok: boolean
  message: string
}

export type ChStreamState = 'idle' | 'connecting' | 'connected' | 'reconnecting' | 'stopped' | 'error'

export interface ChStreamStatus {
  endpoint: ChStreamEndpoint
  label: string
  status: ChStreamState
  events: number
  error: string | null
}

export interface ChLastRun {
  finishedAt: string
  /** Companies looked at in this run: the companies due at its start (`companiesDue`), less any it didn't reach. */
  checked: number
  changes: number
  problems: number
  /** Clients whose company status the run brought in line with the register. */
  clientsUpdated: number
  /** Companies the run couldn't find at Companies House. */
  notFound: number
  stoppedBecause: string | null
}

/** How the app keeps up with Companies House, for Settings, the client file and Activity. */
export interface ChWatchStatus {
  tone: 'ok' | 'attention' | 'off'
  text: string
  apiKey: boolean
  dailyCheck: boolean
  running: { done: number; total: number } | null
  lastRun: ChLastRun | null
  /** Live client companies being watched. */
  companies: number
  /** Companies not found at Companies House at their last check. */
  notFound: number
  /** Watched companies with a red flag as last seen. */
  redFlags: number
  stream: { on: boolean; key: boolean; connected: number; streams: ChStreamStatus[]; problem: string | null }
}

export interface ChCheckStart {
  started: boolean
  total: number
  reason: string | null
}

// ── Companies House: updating a client from the register ────────────────────

export const CH_UPDATE_FIELDS = ['name', 'companyNumber', 'companyStatus', 'incorporationDate', 'yearEnd', 'address'] as const
export type ChUpdateFieldId = (typeof CH_UPDATE_FIELDS)[number]

export const CH_UPDATE_FIELD_LABELS: Record<ChUpdateFieldId, string> = {
  name: 'Name',
  companyNumber: 'Company number',
  companyStatus: 'Company status',
  incorporationDate: 'Incorporated',
  yearEnd: 'Year end',
  address: 'Address'
}

export const isUpdateField = (v: unknown): v is ChUpdateFieldId => typeof v === 'string' && (CH_UPDATE_FIELDS as readonly string[]).includes(v)

export interface ChUpdateField {
  field: ChUpdateFieldId
  label: string
  /** What the client record holds now, in words. */
  from: string | null
  /** What Companies House says, in words. */
  to: string | null
  /** The two differ, so applying this field changes the record. */
  changes: boolean
}

export interface ChUpdatePreview {
  clientId: number
  companyNumber: string
  companyName: string
  fields: ChUpdateField[]
  /** The company is dissolved at Companies House: applying the status marks the client no longer a client. */
  dissolved: boolean
  fetchedAt: string
}

export interface ChApplyInput {
  clientId: number
  fields: ChUpdateFieldId[]
}

/**
 * A live client whose record differs from its company as the check last saw
 * it (OD-27 (a): the check brings in only the company status; the rest goes
 * through Update from Companies House). Worked out from the stored profile,
 * with no call to Companies House; the name is left out, as the practice's
 * own spelling usually stands.
 */
export interface ChDifferingClient {
  client: { id: number; code: string; name: string }
  companyNumber: string
  companyName: string
  /** Only the fields that differ, each with what the record holds and what the register said. */
  fields: ChUpdateField[]
  checkedAt: string
}

export interface ChApplyResult {
  applied: ChUpdateFieldId[]
  /** The client's deadlines were worked out again. */
  deadlines: { added: number; removed: number; updated: number }
}

// ── The assistant ───────────────────────────────────────────────────────────

export type AiState = 'ready' | 'no_model' | 'not_running' | 'not_installed'

export const DEFAULT_MODEL = 'llama3.1:8b'

/** A model name as Ollama writes them: "llama3.1:8b", "qwen2.5:7b-instruct", "library/mistral". */
export const MODEL_NAME = /^[a-z0-9][a-z0-9._\-/]{0,79}(:[a-z0-9][a-z0-9._-]{0,39})?$/i

export interface AiPullProgress {
  model: string
  status: string
  completed: number | null
  total: number | null
  done: boolean
  error: string | null
}

export interface AiStatus {
  state: AiState
  /** The model chosen in Settings. */
  model: string
  /** The models downloaded to this computer. */
  models: string[]
  /** Ollama's version, when it is running. */
  version: string | null
  /** Where Ollama was found on this computer, when it isn't running. */
  installedAt: string | null
  platform: string
  /** What to do next, in order. Empty when ready. */
  steps: string[]
  checkedAt: string
  /** A model downloading now, started from the app. */
  pulling: AiPullProgress | null
  /** The person may download a model from the app (partners and managers). */
  canDownload: boolean
}

export interface AssistantSettings {
  model: string
  defaultModel: string
  /** The models on this computer (empty when Ollama isn't running). */
  models: string[]
  running: boolean
  canChange: boolean
}

export interface AssistantSettingsInput {
  model: string
}

export interface AssistantPullInput {
  /** Left out: the model chosen in Settings. */
  model?: string | null
}

export interface AssistantToolCall {
  tool: string
  args: Record<string, unknown>
  /** What the tool gave back, cut short when long. */
  result: unknown
  /** 'Looked up open deadlines'. */
  summary: string
}

export interface AssistantMessage {
  id: number
  role: 'user' | 'assistant'
  content: string
  toolCalls: AssistantToolCall[] | null
  model: string | null
  createdAt: string
}

export interface AssistantConversation {
  id: number
  title: string
  client: { id: number; code: string; name: string } | null
  owner: PersonRef
  /** The signed-in person's own. */
  mine: boolean
  messages: number
  startedAt: string
  updatedAt: string
}

export interface AssistantConversationDetail extends AssistantConversation {
  items: AssistantMessage[]
}

export interface AssistantChatInput {
  /** Left out: a new conversation starts. */
  conversationId?: number | null
  message: string
  /** The client the person is looking at, so "this client" means something. */
  clientId?: number | null
}

export interface AssistantChatResult {
  conversationId: number
  user: AssistantMessage
  reply: AssistantMessage
}

export type BriefingSubject = { kind: 'forecast' } | { kind: 'client'; clientId: number }

export interface AssistantBriefing {
  text: string
  model: string
  /** Exactly what the assistant was given, to check its answer against. */
  context: string
  writtenAt: string
}

export const ASSISTANT_SUGGESTIONS: readonly string[] = [
  'Which clients have overdue deadlines?',
  'What is due in the next two weeks?',
  'Which clients owe the practice money?',
  'How many clients of each type do we have?',
  'Which AML reviews are due?',
  'What has Companies House noticed recently?'
]

// ── Channels ────────────────────────────────────────────────────────────────

/** The HMRC integration's channels live in `./hmrc.ts` and are spread in here (07 §26.1). */
export interface IntegrationsContract extends HmrcContract {
  'companiesHouse.settings': ChannelSpec<void, ChSettings>
  'companiesHouse.saveSettings': ChannelSpec<ChSettingsInput, ChSettings>
  'companiesHouse.testKey': ChannelSpec<ChKeyTestInput, ChKeyTest>
  'companiesHouse.status': ChannelSpec<void, ChWatchStatus>
  'companiesHouse.checkNow': ChannelSpec<void, ChCheckStart>
  'companiesHouse.search': ChannelSpec<{ query: string }, CompanySearchResult[]>
  'companiesHouse.company': ChannelSpec<{ companyNumber: string }, CompanyDetail>
  'companiesHouse.changes': ChannelSpec<ChChangesQuery, ChChange[]>
  'companiesHouse.flagged': ChannelSpec<ChFlaggedQuery, ChFlaggedCompany[]>
  'companiesHouse.notFoundList': ChannelSpec<void, ChNotFoundCompany[]>
  'companiesHouse.differing': ChannelSpec<void, ChDifferingClient[]>
  'companiesHouse.forClient': ChannelSpec<{ clientId: number }, ClientCompaniesHouse>
  'companiesHouse.preview': ChannelSpec<{ clientId: number }, ChUpdatePreview>
  'companiesHouse.applyToClient': ChannelSpec<ChApplyInput, ChApplyResult>

  'assistant.status': ChannelSpec<void, AiStatus>
  'assistant.settings': ChannelSpec<void, AssistantSettings>
  'assistant.saveSettings': ChannelSpec<AssistantSettingsInput, AssistantSettings>
  'assistant.pullModel': ChannelSpec<AssistantPullInput, { started: boolean; model: string }>
  'assistant.cancelPull': ChannelSpec<void, { cancelled: string | null }>
  'assistant.chat': ChannelSpec<AssistantChatInput, AssistantChatResult>
  'assistant.conversations': ChannelSpec<void, AssistantConversation[]>
  'assistant.conversation': ChannelSpec<{ id: number }, AssistantConversationDetail>
  'assistant.deleteConversation': ChannelSpec<{ id: number }, { deleted: boolean }>
  'assistant.briefing': ChannelSpec<BriefingSubject, AssistantBriefing>
}

export const integrationsChannels = {
  ...hmrcChannels,

  'companiesHouse.settings': { kind: 'read' },
  'companiesHouse.saveSettings': { kind: 'write' },
  'companiesHouse.testKey': { kind: 'read' },
  'companiesHouse.status': { kind: 'read' },
  'companiesHouse.checkNow': { kind: 'write' },
  'companiesHouse.search': { kind: 'read' },
  'companiesHouse.company': { kind: 'read' },
  'companiesHouse.changes': { kind: 'read' },
  'companiesHouse.flagged': { kind: 'read' },
  'companiesHouse.notFoundList': { kind: 'read' },
  'companiesHouse.differing': { kind: 'read' },
  'companiesHouse.forClient': { kind: 'read' },
  'companiesHouse.preview': { kind: 'read' },
  'companiesHouse.applyToClient': { kind: 'write' },

  'assistant.status': { kind: 'read' },
  'assistant.settings': { kind: 'read' },
  'assistant.saveSettings': { kind: 'write' },
  'assistant.pullModel': { kind: 'write' },
  'assistant.cancelPull': { kind: 'write' },
  // A conversation is the person's own notes with the assistant; any change a tool makes is audited by that tool.
  'assistant.chat': { kind: 'write', audited: false },
  'assistant.conversations': { kind: 'read' },
  'assistant.conversation': { kind: 'read' },
  'assistant.deleteConversation': { kind: 'write', audited: false },
  'assistant.briefing': { kind: 'read' }
} as const satisfies ChannelTable<IntegrationsContract>
