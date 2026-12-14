/**
 * Clients, the client file and its registers. Owned by the clients domain.
 *
 * Staff see and change only the clients assigned to them; managers and
 * partners see everyone. A client's code (CL0042) is given when the client
 * is added, can be changed by a manager or partner, and is never removed.
 * References are checked as they are typed and again when saved; one that
 * fails its check is kept as entered with a note, and flagged as a data
 * issue that resolves itself once it is corrected (src/shared/domain/references.ts).
 *
 * The vocabularies both processes share (types, contact roles, services,
 * register choices) and the small rules that go with them live in
 * src/shared/domain/clients.ts, and importers take them from there; this file
 * passes on their types and holds the request and response shapes and the
 * channels.
 */
import type { CivilDate } from '../domain/dates'
import type { ClientStatus, ClientView } from '../domain/client-status'
import type {
  ClientType,
  ContactRole,
  DeclarationStatus,
  FilingRoute,
  IdvStatus,
  ImportField,
  IncomeSourceKind,
  LinkKind,
  MemberKind,
  OtherNameKind,
  PayrollFrequency,
  PayrollStatus,
  RtiStatus,
  SaStatus,
  ServiceFrequency,
  VatScheme,
  VatStagger,
  YearEnd
} from '../domain/clients'
import type { ReferenceVerdict } from '../domain/references'
import type { Role } from '../domain/roles'
import type { ChannelSpec, ChannelTable } from '../ipc/spec'

export type { ClientStatus, ClientView } from '../domain/client-status'
export type * from '../domain/clients'

// ── Shared shapes ───────────────────────────────────────────────────────────

/** A person in the practice, as a record names them. */
export interface PersonRef {
  id: number
  name: string
}

/** A note kept beside a reference that doesn't pass its check (shown under the field and in the header). */
export interface ReferenceNote {
  verdict: Exclude<ReferenceVerdict, 'valid'>
  note: string
}

/** A sensitive value (NI number, authentication code) is never sent with a record: only whether one is held. */
export interface SensitiveState {
  set: boolean
}

export interface Address {
  line1: string | null
  line2: string | null
  town: string | null
  county: string | null
  postcode: string | null
  country: string | null
}

// ── The client list ─────────────────────────────────────────────────────────

export const CLIENT_SORT_KEYS = ['relevance', 'name', 'code', 'type', 'status', 'assignee', 'yearEnd', 'updated'] as const
export type ClientSortKey = (typeof CLIENT_SORT_KEYS)[number]

export interface ClientSort {
  by: ClientSortKey
  direction: 'asc' | 'desc'
}

/** 'me' and 'unassigned', or a person's id. */
export type AssigneeFilter = 'me' | 'unassigned' | number

export interface ClientListQuery {
  /** Current clients (the default), no-longer clients, or everyone. */
  view?: ClientView
  /** Names, trading and other names, codes, company numbers, references and people at the client. */
  search?: string
  type?: ClientType | null
  status?: ClientStatus | null
  assignee?: AssigneeFilter | null
  /** A service key: clients with that service running. */
  service?: string | null
  /** Defaults to relevance while searching, otherwise name. */
  sort?: ClientSort | null
  /** From 1. */
  page?: number
  /** Default 50, at most 200. */
  pageSize?: number
}

export const DEFAULT_PAGE_SIZE = 50
export const MAX_PAGE_SIZE = 200

export interface ClientListItem {
  id: number
  code: string
  name: string
  tradingName: string | null
  type: ClientType
  status: ClientStatus
  companyStatus: string | null
  companyNumber: string | null
  assignedTo: PersonRef | null
  partner: PersonRef | null
  yearEnd: YearEnd | null
  email: string | null
  phone: string | null
  /** 'Former client', 'Ceased', 'Dissolved', or null for a current client. */
  noLonger: string | null
  /** What a search matched, when it wasn't the name or the code ('Trading as Alpha Bakeries'). */
  matchedOn: string | null
  updatedAt: string
}

export interface ClientListPage {
  rows: ClientListItem[]
  /** Clients matching the search and filters in this view. */
  total: number
  page: number
  pageSize: number
  pages: number
  /** How many match the search and filters in each view (for the switch, and "3 matches among no-longer clients"). */
  counts: Record<ClientView, number>
  /** The sort that was used. */
  sort: ClientSort
}

export type ClientIdsQuery = Omit<ClientListQuery, 'sort' | 'page' | 'pageSize'>

export interface ClientIds {
  ids: number[]
}

/** Every client a bulk action can work on at once. */
export const MAX_BULK = 5000

export interface ClientFilterOptions {
  /** Active people, for "Looked after by". */
  people: Array<PersonRef & { role: Role }>
  /** Partners, for the responsible partner. */
  partners: PersonRef[]
  /** Services the practice's clients have, with how many clients each. */
  services: Array<{ key: string; label: string; clients: number }>
  /** The signed-in person can assign clients (manager or partner). */
  canAssign: boolean
  /** The signed-in person can paste a list of clients in (manager or partner). */
  canImport: boolean
}

// ── Go to… and client pickers ───────────────────────────────────────────────

export interface ClientSearchQuery {
  query: string
  /** Default 8, at most 50. */
  limit?: number
  /** Leave this client out (a picker on its own file). */
  excludeId?: number
  /** Only current clients (default: everyone, current first). */
  currentOnly?: boolean
}

export interface ClientSearchResult {
  id: number
  code: string
  name: string
  type: ClientType
  status: ClientStatus
  noLonger: string | null
  matchedOn: string | null
  /** The client's own name (or one of its other names) is the query, ignoring case, punctuation and 'Ltd' / 'Limited'. */
  sameName: boolean
}

// ── One client ──────────────────────────────────────────────────────────────

/** The client record's references, checked as they are everywhere in the app. */
export const CLIENT_REFERENCE_FIELDS = ['companyNumber', 'utr', 'ctUtr', 'vatNumber', 'payeRef', 'accountsOfficeRef', 'charityNumber', 'nino', 'chAuthCode'] as const
export type ClientReferenceField = (typeof CLIENT_REFERENCE_FIELDS)[number]

export const CLIENT_REFERENCE_LABELS: Record<ClientReferenceField, string> = {
  companyNumber: 'Company number',
  utr: 'UTR',
  ctUtr: 'Corporation Tax UTR',
  vatNumber: 'VAT number',
  payeRef: 'Employer PAYE reference',
  accountsOfficeRef: 'Accounts Office reference',
  charityNumber: 'Charity number',
  nino: 'National Insurance number',
  chAuthCode: 'Companies House authentication code'
}

/** Held sealed, shown only when asked for (and that is recorded). */
export const SENSITIVE_FIELDS = ['nino', 'chAuthCode'] as const
export type SensitiveField = (typeof SENSITIVE_FIELDS)[number]

export interface Client {
  id: number
  code: string
  name: string
  tradingName: string | null
  type: ClientType
  status: ClientStatus
  /** As Companies House last reported it. */
  companyStatus: string | null
  companyNumber: string | null
  incorporationDate: CivilDate | null
  yearEnd: YearEnd | null
  dateOfBirth: CivilDate | null
  charityNumber: string | null
  utr: string | null
  ctUtr: string | null
  vatNumber: string | null
  vatStagger: VatStagger | null
  vatScheme: VatScheme | null
  /** The date from which the client is registered for VAT, as HMRC gives it (OD-35). */
  vatRegisteredOn: CivilDate | null
  mtdVat: boolean
  payeRef: string | null
  accountsOfficeRef: string | null
  nino: SensitiveState
  chAuthCode: SensitiveState
  email: string | null
  phone: string | null
  website: string | null
  address: Address
  assignedTo: PersonRef | null
  partner: PersonRef | null
  engagementLetterOn: CivilDate | null
  relationshipEndedOn: CivilDate | null
  /** The day the business ceased to exist (07 §36.5). Read-only: set through Stop deadlines…. */
  ceasedOn: CivilDate | null
  /** The day trading stopped, the company still on the register (07 §36.5). Read-only, as above. */
  tradingCeasedOn: CivilDate | null
  notes: string | null
  /** The client's id in the workbook or system it came from. */
  legacyRef: string | null
  createdAt: string
  updatedAt: string
  updatedBy: string | null
  noLonger: string | null
  /** References kept with a note (they fail, or look unusual). */
  referenceNotes: Partial<Record<ClientReferenceField, ReferenceNote>>
  can: {
    edit: boolean
    /** Assign, choose the partner (manager or partner). */
    assign: boolean
    changeCode: boolean
    delete: boolean
  }
}

/**
 * What the edit dialog sends. Fields left out keep their value; null or ''
 * clears one. A sensitive value is replaced by sending it, cleared by null.
 */
export interface ClientInput {
  name?: string
  code?: string
  tradingName?: string | null
  type?: ClientType
  status?: ClientStatus
  companyNumber?: string | null
  incorporationDate?: CivilDate | null
  yearEnd?: YearEnd | null
  dateOfBirth?: CivilDate | null
  charityNumber?: string | null
  utr?: string | null
  ctUtr?: string | null
  vatNumber?: string | null
  vatStagger?: VatStagger | null
  vatScheme?: VatScheme | null
  vatRegisteredOn?: CivilDate | null
  mtdVat?: boolean
  payeRef?: string | null
  accountsOfficeRef?: string | null
  nino?: string | null
  chAuthCode?: string | null
  email?: string | null
  phone?: string | null
  website?: string | null
  address?: Partial<Address>
  assignedToId?: number | null
  partnerId?: number | null
  engagementLetterOn?: CivilDate | null
  relationshipEndedOn?: CivilDate | null
  notes?: string | null
  /** Refused (STOP_DATES_REFUSAL): the stop dates are set only through Stop deadlines…. */
  ceasedOn?: never
  tradingCeasedOn?: never
}

export interface ClientSaveResult {
  client: Client
  /** Sentences about references kept with a note, for the message after saving. */
  notes: string[]
}

export interface QuickAddInput {
  name: string
  type: ClientType
  /** Left out: the next code (CL0043) is given. */
  code?: string | null
  status?: ClientStatus
  email?: string | null
  phone?: string | null
  /** Managers and partners choose; a member of staff's new client is theirs. */
  assignedToId?: number | null
}

export interface QuickAddResult {
  id: number
  code: string
  name: string
}

export interface AssignInput {
  ids: number[]
  /** null: nobody. */
  userId: number | null
}

export interface SetStatusInput {
  ids: number[]
  status: ClientStatus
}

/**
 * The two stop dates (07 §36.5, clients migration 0415): the day the business
 * ceased to exist (`ceased_on`) and the day trading stopped while the company
 * is still on the register (`trading_ceased_on`). Neither is part of
 * `clients.update`, which refuses them with STOP_DATES_REFUSAL; they are
 * written only by *Stop deadlines…* and its undo, through the clients
 * domain's internal setStopDates().
 */
export const STOP_DATE_FIELDS = ['ceasedOn', 'tradingCeasedOn'] as const
export type StopDateField = (typeof STOP_DATE_FIELDS)[number]

/** What `clients.update` says when it is sent either stop date. */
export const STOP_DATES_REFUSAL = 'Use Stop deadlines… on the client file to set or clear this date.'

/** How far ahead a stop date may be: a DS01 already filed (07 §36.5). */
export const STOP_DATE_MAX_DAYS_AHEAD = 366

export interface StopDates {
  ceasedOn: CivilDate | null
  tradingCeasedOn: CivilDate | null
}

/** What setStopDates() is given. A date left out keeps its value; null clears it. */
export interface StopDatesInput {
  clientId: number
  ceasedOn?: CivilDate | null
  tradingCeasedOn?: CivilDate | null
}

export interface StopDatesResult {
  before: StopDates
  after: StopDates
  /** The stop dates that changed (empty when nothing did). */
  changed: StopDateField[]
}

export interface BulkResult {
  changed: number
  /** Already like that. */
  unchanged: number
}

export interface DeleteBlocker {
  /** '3 invoices', '1 AML check'. */
  label: string
  count: number
}

export interface DeleteCheck {
  canDelete: boolean
  /** Records the practice must keep, which stop the client being deleted. */
  blockers: DeleteBlocker[]
  /** Why not, in a sentence, when canDelete is false. */
  reason: string | null
  /** Offer "Mark as former client" instead (the client isn't one already). */
  suggestFormer: boolean
}

export interface RevealInput {
  /** The client record, or a partner, member or trustee on its register. */
  kind: 'client' | 'member'
  id: number
  field: SensitiveField
}

export interface RevealResult {
  /** The value as stored, or null when none is held. */
  value: string | null
  /** As it reads ('AB 12 34 56 C'). */
  display: string | null
}

// ── Pasting a list from a spreadsheet ───────────────────────────────────────

/** A short list only: a workbook goes through Import. */
export const MAX_IMPORT_ROWS = 500

export type ImportRow = { name: string } & Partial<Record<Exclude<ImportField, 'name'>, string | null>>

export interface ImportInput {
  rows: ImportRow[]
  /** The type for rows that give none and whose name doesn't say (default: limited company). */
  defaultType?: ClientType
  /** Who looks after every client added (default: nobody). */
  assignedToId?: number | null
}

export interface ImportPreviewRow {
  index: number
  name: string
  type: ClientType
  /** How the type was found: from its column, from the name ('Ltd', 'LLP'), or the default. */
  typeFrom: 'column' | 'name' | 'default'
  status: ClientStatus
  /** Will be added. */
  ready: boolean
  /** Why it won't be added ('A client with this company number already exists: Alder Ltd (CL0042).'). */
  skipReason: string | null
  /** Things kept with a note ('The UTR doesn’t pass its check, so it will be flagged.'). */
  notes: string[]
}

export interface ImportPreview {
  rows: ImportPreviewRow[]
  ready: number
  skipped: number
}

export interface ImportResult {
  added: Array<{ index: number; id: number; code: string; name: string }>
  skipped: Array<{ index: number; name: string; reason: string }>
}

// ── Contacts ────────────────────────────────────────────────────────────────

export interface ClientContact {
  id: number
  clientId: number
  name: string
  role: ContactRole
  /** Their job title at the client ('Finance director'). */
  position: string | null
  email: string | null
  phone: string | null
  mobile: string | null
  isPrimary: boolean
  chPersonalCode: string | null
  idvStatus: IdvStatus
  dateOfBirth: CivilDate | null
  address: Address
  notes: string | null
  referenceNotes: { chPersonalCode?: ReferenceNote }
  updatedAt: string
}

export interface ContactInput {
  name: string
  role: ContactRole
  position?: string | null
  email?: string | null
  phone?: string | null
  mobile?: string | null
  isPrimary?: boolean
  chPersonalCode?: string | null
  idvStatus?: IdvStatus
  dateOfBirth?: CivilDate | null
  address?: Partial<Address>
  notes?: string | null
}

/** A new contact (no id, every required field), or changes to one (its id, only what changes). */
export type SaveContactInput = SaveOnClient<ContactInput>

// ── Services ────────────────────────────────────────────────────────────────

export interface ClientService {
  id: number
  clientId: number
  service: string
  label: string
  frequency: ServiceFrequency
  feePence: number | null
  /** The fee over a year (a one-off counts once). */
  annualPence: number | null
  startsOn: CivilDate | null
  endsOn: CivilDate | null
  active: boolean
  notes: string | null
}

export interface ServiceInput {
  service: string
  frequency: ServiceFrequency
  feePence?: number | null
  startsOn?: CivilDate | null
  endsOn?: CivilDate | null
  active?: boolean
  notes?: string | null
}

export type SaveServiceInput = SaveOnClient<ServiceInput>

// ── Registers ───────────────────────────────────────────────────────────────

export interface PayrollYear {
  id: number
  schemeId: number
  /** '2025-26'. */
  taxYear: string
  employees: number | null
  cisSubcontractors: number | null
  rtiStatus: RtiStatus | null
  /** Where the year's payroll is kept. */
  payrollFile: string | null
  notes: string | null
}

export interface PayrollScheme {
  id: number
  clientId: number
  payeReference: string
  accountsOfficeRef: string | null
  frequency: PayrollFrequency | null
  status: PayrollStatus
  payrollContact: PersonRef | null
  /** The employer is also a CIS contractor under this reference. */
  cisContractor: boolean
  notes: string | null
  /** Newest tax year first. */
  years: PayrollYear[]
  referenceNotes: { payeReference?: ReferenceNote; accountsOfficeRef?: ReferenceNote }
}

export interface PayrollSchemeInput {
  payeReference: string
  accountsOfficeRef?: string | null
  frequency?: PayrollFrequency | null
  status?: PayrollStatus
  /** One of the same client's contacts. */
  payrollContactId?: number | null
  cisContractor?: boolean
  notes?: string | null
}

export interface PayrollYearInput {
  taxYear: string
  employees?: number | null
  cisSubcontractors?: number | null
  rtiStatus?: RtiStatus | null
  payrollFile?: string | null
  notes?: string | null
}

export interface PensionScheme {
  id: number
  clientId: number
  provider: string | null
  /** The Pensions Regulator's letter code: 10 digits, one per employer. */
  letterCode: string | null
  /** The duties start (staging) date: the re-declaration deadlines come from it. */
  dutiesStartDate: CivilDate | null
  declarationDate: CivilDate | null
  declarationStatus: DeclarationStatus | null
  lastPaymentDate: CivilDate | null
  notes: string | null
  referenceNotes: { letterCode?: ReferenceNote }
}

export interface PensionInput {
  provider?: string | null
  letterCode?: string | null
  dutiesStartDate?: CivilDate | null
  declarationDate?: CivilDate | null
  declarationStatus?: DeclarationStatus | null
  lastPaymentDate?: CivilDate | null
  notes?: string | null
}

export interface SaRegistration {
  id: number
  clientId: number
  utr: string | null
  status: SaStatus
  registeredOn: CivilDate | null
  /** For a sole trader or a partner: the trade, in a few words. */
  businessDescription: string | null
  filingRoutes: FilingRoute[]
  /** '2019-20'. */
  firstYearOnFile: string | null
  lastYearOnFile: string | null
  notes: string | null
  referenceNotes: { utr?: ReferenceNote }
  /** The client record holds a different UTR (one of the two is wrong). */
  utrDiffersFromRecord: boolean
}

export interface SaRegistrationInput {
  utr?: string | null
  status?: SaStatus
  registeredOn?: CivilDate | null
  businessDescription?: string | null
  filingRoutes?: FilingRoute[]
  firstYearOnFile?: string | null
  lastYearOnFile?: string | null
  notes?: string | null
}

export interface IncomeSource {
  id: number
  clientId: number
  kind: IncomeSourceKind
  /** The property, the trade, the employer. */
  detail: string
  /** They still have this income. */
  active: boolean
  notes: string | null
}

export interface IncomeSourceInput {
  kind: IncomeSourceKind
  detail?: string | null
  active?: boolean
  notes?: string | null
}

export interface ClientLink {
  id: number
  kind: LinkKind
  /** outgoing: this client is <kind> the other ('Director of Alpha Ltd'); incoming: the other is <kind> this client. */
  direction: 'outgoing' | 'incoming'
  other: {
    id: number
    code: string
    /** Null when the other client isn't one the person may see. */
    name: string | null
    noLonger: string | null
  }
  basis: string | null
  /** The link in words, from this client's side. */
  sentence: string
}

export interface LinkInput {
  otherClientId: number
  kind: LinkKind
  direction?: 'outgoing' | 'incoming'
  /** How we know: 'Companies House appointment', 'the share register'. */
  basis?: string | null
}

export interface OtherName {
  id: number
  clientId: number
  name: string
  kind: OtherNameKind
}

export interface OtherNameInput {
  name: string
  kind: OtherNameKind
}

export interface ClientMember {
  id: number
  clientId: number
  kind: MemberKind
  name: string
  utr: string | null
  nino: SensitiveState
  dateOfBirth: CivilDate | null
  /** Their share as a percentage, up to two decimal places. */
  sharePercent: number | null
  /** Capital account, in pence (can be below zero). */
  capitalPence: number | null
  appointedOn: CivilDate | null
  resignedOn: CivilDate | null
  email: string | null
  phone: string | null
  notes: string | null
  referenceNotes: { utr?: ReferenceNote; nino?: ReferenceNote }
}

export interface MemberInput {
  kind: MemberKind
  name: string
  utr?: string | null
  /** Sent to set or replace it; null clears it; left out keeps it. */
  nino?: string | null
  dateOfBirth?: CivilDate | null
  sharePercent?: number | null
  capitalPence?: number | null
  appointedOn?: CivilDate | null
  resignedOn?: CivilDate | null
  email?: string | null
  phone?: string | null
  notes?: string | null
}

export interface ClientRegisters {
  payroll: PayrollScheme[]
  pensions: PensionScheme[]
  sa: SaRegistration | null
  incomeSources: IncomeSource[]
  links: ClientLink[]
  otherNames: OtherName[]
  members: ClientMember[]
}

export interface ClientIdInput {
  clientId: number
}

export interface IdInput {
  id: number
}

/**
 * Saving a row on a client's file: a new one (no id) with every required
 * field, or changes to one (its id) with only the fields that change.
 */
export type SaveOnClient<V> = { clientId: number; id?: undefined; values: V } | { clientId: number; id: number; values: Partial<V> }

export type SavePayrollYearInput = { schemeId: number; id?: undefined; values: PayrollYearInput } | { schemeId?: number; id: number; values: Partial<PayrollYearInput> }

// ── The channels ────────────────────────────────────────────────────────────

export interface ClientsContract {
  /** A page of the client list, with the counts for each view. */
  'clients.list': ChannelSpec<ClientListQuery, ClientListPage>
  /** Every client matching a list query (for "tick all"), up to MAX_BULK. */
  'clients.matchingIds': ChannelSpec<ClientIdsQuery, ClientIds>
  'clients.filterOptions': ChannelSpec<void, ClientFilterOptions>
  /** Go to… and the client pickers. */
  'clients.search': ChannelSpec<ClientSearchQuery, ClientSearchResult[]>
  /** The code the next client added will get. */
  'clients.nextCode': ChannelSpec<void, { code: string }>
  'clients.get': ChannelSpec<IdInput, Client>
  'clients.quickAdd': ChannelSpec<QuickAddInput, QuickAddResult>
  'clients.update': ChannelSpec<{ id: number; values: ClientInput }, ClientSaveResult>
  'clients.assign': ChannelSpec<AssignInput, BulkResult>
  'clients.setStatus': ChannelSpec<SetStatusInput, BulkResult>
  'clients.deleteCheck': ChannelSpec<IdInput, DeleteCheck>
  'clients.delete': ChannelSpec<IdInput, void>
  /** Shows a sealed value; every look is recorded in the audit log. */
  'clients.reveal': ChannelSpec<RevealInput, RevealResult>
  'clients.importPreview': ChannelSpec<ImportInput, ImportPreview>
  'clients.importRows': ChannelSpec<ImportInput, ImportResult>

  'clients.contacts': ChannelSpec<ClientIdInput, ClientContact[]>
  'clients.saveContact': ChannelSpec<SaveContactInput, ClientContact>
  'clients.removeContact': ChannelSpec<IdInput, void>

  'clients.services': ChannelSpec<ClientIdInput, ClientService[]>
  'clients.saveService': ChannelSpec<SaveServiceInput, ClientService>
  'clients.removeService': ChannelSpec<IdInput, void>

  'clients.registers': ChannelSpec<ClientIdInput, ClientRegisters>
  'clients.savePayrollScheme': ChannelSpec<SaveOnClient<PayrollSchemeInput>, PayrollScheme>
  'clients.removePayrollScheme': ChannelSpec<IdInput, void>
  'clients.savePayrollYear': ChannelSpec<SavePayrollYearInput, PayrollYear>
  'clients.removePayrollYear': ChannelSpec<IdInput, void>
  'clients.savePension': ChannelSpec<SaveOnClient<PensionInput>, PensionScheme>
  'clients.removePension': ChannelSpec<IdInput, void>
  'clients.saveSaRegistration': ChannelSpec<{ clientId: number; values: SaRegistrationInput }, SaRegistration>
  'clients.removeSaRegistration': ChannelSpec<ClientIdInput, void>
  'clients.saveIncomeSource': ChannelSpec<SaveOnClient<IncomeSourceInput>, IncomeSource>
  'clients.removeIncomeSource': ChannelSpec<IdInput, void>
  'clients.saveLink': ChannelSpec<SaveOnClient<LinkInput>, ClientLink>
  /** From either client's file. */
  'clients.removeLink': ChannelSpec<{ clientId: number; id: number }, void>
  'clients.saveOtherName': ChannelSpec<SaveOnClient<OtherNameInput>, OtherName>
  'clients.removeOtherName': ChannelSpec<IdInput, void>
  'clients.saveMember': ChannelSpec<SaveOnClient<MemberInput>, ClientMember>
  'clients.removeMember': ChannelSpec<IdInput, void>
}

export const clientsChannels = {
  'clients.list': { kind: 'read' },
  'clients.matchingIds': { kind: 'read' },
  'clients.filterOptions': { kind: 'read' },
  'clients.search': { kind: 'read' },
  'clients.nextCode': { kind: 'read' },
  'clients.get': { kind: 'read' },
  'clients.quickAdd': { kind: 'write' },
  'clients.update': { kind: 'write' },
  'clients.assign': { kind: 'write' },
  'clients.setStatus': { kind: 'write' },
  'clients.deleteCheck': { kind: 'read' },
  'clients.delete': { kind: 'write' },
  'clients.reveal': { kind: 'write', allowWhenReadOnly: true },
  'clients.importPreview': { kind: 'read' },
  'clients.importRows': { kind: 'write' },

  'clients.contacts': { kind: 'read' },
  'clients.saveContact': { kind: 'write' },
  'clients.removeContact': { kind: 'write' },

  'clients.services': { kind: 'read' },
  'clients.saveService': { kind: 'write' },
  'clients.removeService': { kind: 'write' },

  'clients.registers': { kind: 'read' },
  'clients.savePayrollScheme': { kind: 'write' },
  'clients.removePayrollScheme': { kind: 'write' },
  'clients.savePayrollYear': { kind: 'write' },
  'clients.removePayrollYear': { kind: 'write' },
  'clients.savePension': { kind: 'write' },
  'clients.removePension': { kind: 'write' },
  'clients.saveSaRegistration': { kind: 'write' },
  'clients.removeSaRegistration': { kind: 'write' },
  'clients.saveIncomeSource': { kind: 'write' },
  'clients.removeIncomeSource': { kind: 'write' },
  'clients.saveLink': { kind: 'write' },
  'clients.removeLink': { kind: 'write' },
  'clients.saveOtherName': { kind: 'write' },
  'clients.removeOtherName': { kind: 'write' },
  'clients.saveMember': { kind: 'write' },
  'clients.removeMember': { kind: 'write' }
} as const satisfies ChannelTable<ClientsContract>
