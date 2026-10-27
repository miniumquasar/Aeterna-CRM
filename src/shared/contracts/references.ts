/**
 * Practice and client references, agent authorisations and the vault.
 * Owned by the references domain (docs/DOMAINS.md).
 *
 *   Practice     the firm's own identifiers (agent codes, AML supervision,
 *                ICO, professional body, insurance, ACSP…) with renewal
 *                countdowns, beside the firm details the auth domain keeps.
 *   References   every client reference beyond the client record (CIS,
 *                EORI, TRS, CGT property account, SDLT, charity, NRL,
 *                ATED…), each checked by its own rule and kept as entered
 *                with a note when it fails; and "whose reference is this?".
 *   Authorisations
 *                one row per client per tax service: method, status, dates
 *                and the posted code's standing.
 *   Vault        stored logins sealed under a passphrase that is never
 *                stored; a client's government sign-in only with the
 *                client's permission on record, and only while the
 *                practice's switch is on; every reveal audited.
 *
 * The vocabulary is in src/shared/domain/reference-types.ts; the request and
 * response shapes and the channels are here.
 */
import type { CivilDate } from '../domain/dates'
import type { AuthorisationMethod, AuthorisationStatus, CodeStatus, ConsentMethod, LoginFlag, LoginKind, ReferenceCategory, Renewal, SecretField } from '../domain/reference-types'
import type { ChannelSpec, ChannelTable } from '../ipc/spec'
import type { FirmField, FirmView } from './auth'
import type { ClientType, PersonRef, ReferenceNote } from './clients'

export type { AuthorisationMethod, AuthorisationStatus, CodeStatus, ConsentMethod, LoginFlag, LoginKind, Renewal, RenewalState, SecretField } from '../domain/reference-types'

// ── Practice identifiers ────────────────────────────────────────────────────

export interface PracticeIdentifier {
  id: number
  kind: string
  kindLabel: string
  category: ReferenceCategory
  categoryLabel: string
  issuerLabel: string
  value: string
  issuer: string | null
  context: string | null
  issuedOn: CivilDate | null
  renewalDue: CivilDate | null
  validTo: CivilDate | null
  /** Kept when the value doesn't pass its check, or looks unusual. */
  note: ReferenceNote | null
  notes: string | null
  renewal: Renewal
  updatedAt: string
  updatedBy: string | null
}

/** A reference the firm record already holds (Settings → Firm details), shown with the identifiers. */
export interface FirmRecordReference {
  kind: string
  kindLabel: string
  field: FirmField
  value: string | null
  display: string | null
  /** The firm record's own warning when the value doesn't pass. */
  warning: string | null
}

export interface PracticeIdentifierInput {
  kind: string
  value: string
  issuer?: string | null
  context?: string | null
  issuedOn?: CivilDate | null
  renewalDue?: CivilDate | null
  validTo?: CivilDate | null
  notes?: string | null
}

export type SavePracticeIdentifierInput = { id?: undefined; values: PracticeIdentifierInput } | { id: number; values: Partial<PracticeIdentifierInput> }

export interface PracticeIdentifierSaveResult {
  identifier: PracticeIdentifier
  /** 'The ICO registration number doesn’t pass its check, so it was saved as entered…', or null. */
  note: string | null
}

export interface PracticeOverview {
  today: CivilDate
  firm: FirmView
  fromFirm: FirmRecordReference[]
  identifiers: PracticeIdentifier[]
  counts: { held: number; dueSoon: number; overdue: number }
  /** Requests and posted codes still waiting on clients, soonest expiry first (the person's own clients for staff). */
  waiting: WaitingAuthorisation[]
  /** The practice's own stored logins (managers and partners; empty for staff). */
  logins: VaultEntry[]
  vault: VaultStatus
  /** Partners and managers change the practice's identifiers. */
  canEdit: boolean
}

// ── Client references ───────────────────────────────────────────────────────

export const IDENTIFIER_STATUSES = ['active', 'closed'] as const
export type IdentifierStatus = (typeof IDENTIFIER_STATUSES)[number]

export const IDENTIFIER_STATUS_LABELS: Record<IdentifierStatus, string> = { active: 'In use', closed: 'Closed' }

export interface ClientIdentifier {
  id: number
  clientId: number
  kind: string
  kindLabel: string
  category: ReferenceCategory
  categoryLabel: string
  issuerLabel: string
  value: string
  issuer: string | null
  context: string | null
  issuedOn: CivilDate | null
  validTo: CivilDate | null
  status: IdentifierStatus
  note: ReferenceNote | null
  notes: string | null
  updatedAt: string
  updatedBy: string | null
}

export interface ClientIdentifierInput {
  clientId: number
  kind: string
  value: string
  issuer?: string | null
  context?: string | null
  issuedOn?: CivilDate | null
  validTo?: CivilDate | null
  status?: IdentifierStatus
  notes?: string | null
}

export type SaveClientIdentifierInput = { id?: undefined; values: ClientIdentifierInput } | { id: number; values: Partial<Omit<ClientIdentifierInput, 'clientId'>> }

export interface ClientIdentifierSaveResult {
  identifier: ClientIdentifier
  note: string | null
}

/** A reference from the client record or its registers, as the References tab lists it. */
export interface CoreReference {
  key: string
  label: string
  value: string | null
  /** How it reads ('12345 67890'); null when nothing is held or the value is sealed. */
  display: string | null
  /** Held sealed (an NI number, an authentication code): only whether one is held comes through. */
  sealed: { kind: 'client' | 'member'; id: number; field: 'nino' | 'chAuthCode'; set: boolean } | null
  source: string
  note: ReferenceNote | null
}

export interface DerivedReference {
  label: string
  value: string
  note: string
}

// ── Agent authorisations ────────────────────────────────────────────────────

export interface AgentAuthorisation {
  id: number
  clientId: number
  service: string
  serviceLabel: string
  serviceShort: string
  method: AuthorisationMethod | null
  methodLabel: string | null
  status: AuthorisationStatus
  statusLabel: string
  requestedOn: CivilDate | null
  codePostedOn: CivilDate | null
  codeReceivedOn: CivilDate | null
  authorisedOn: CivilDate | null
  expiresOn: CivilDate | null
  removedOn: CivilDate | null
  notes: string | null
  /** A posted code is held sealed in the vault. */
  codeHeld: boolean
  codeStatus: CodeStatus
  /** A request or posted code past its expiry date, still waiting. */
  overdue: boolean
  updatedAt: string
  updatedBy: string | null
}

export interface WaitingAuthorisation extends AgentAuthorisation {
  client: { id: number; code: string; name: string }
  assignee: PersonRef | null
}

export interface AgentAuthorisationInput {
  clientId: number
  service: string
  method?: AuthorisationMethod | null
  status: AuthorisationStatus
  requestedOn?: CivilDate | null
  codePostedOn?: CivilDate | null
  codeReceivedOn?: CivilDate | null
  authorisedOn?: CivilDate | null
  expiresOn?: CivilDate | null
  removedOn?: CivilDate | null
  notes?: string | null
}

export type SaveAuthorisationInput = { id?: undefined; values: AgentAuthorisationInput } | { id: number; values: Partial<Omit<AgentAuthorisationInput, 'clientId' | 'service'>> }

export interface AuthorisationSaveResult {
  authorisation: AgentAuthorisation
  note: string | null
}

export interface AuthorisationCodeInput {
  id: number
  /** The code HMRC posted; null clears it. */
  code: string | null
}

// ── Whose reference is this? ────────────────────────────────────────────────

export interface ReferenceMatch {
  /** Unique: 'client:42:utr', 'practice:7'. */
  id: string
  owner: { kind: 'client'; id: number; code: string; name: string; type: ClientType; noLonger: string | null } | { kind: 'practice' }
  kindLabel: string
  value: string
  display: string
  /** 'Client record', 'Payroll scheme', 'Further references', 'Practice details'. */
  where: string
}

export interface ReferenceLookupQuery {
  query: string
  limit?: number
}

/** Fewer characters than this find nothing (a reference is never that short). */
export const LOOKUP_MIN_LENGTH = 4

// ── The vault ───────────────────────────────────────────────────────────────

export interface GovernmentSignInSetting {
  allowed: boolean
  changedBy: string | null
  changedAt: string | null
}

export interface VaultSheetRecord {
  at: string
  by: string
  method: 'print' | 'pdf'
  /** The key version the sheet was for; a change since means the sheet is out of date. */
  keyVersion: number
}

export interface VaultStatus {
  setUp: boolean
  unlocked: boolean
  /** When the vault locks itself unless used, while unlocked. */
  locksAt: string | null
  /** The current key's version (0 before set-up). */
  keyVersion: number
  governmentSignIn: GovernmentSignInSetting
  sheet: {
    /** The passphrase just chosen can still be printed (once), until this time. */
    availableUntil: string | null
    last: VaultSheetRecord | null
    /** The last sheet was for an earlier passphrase. */
    outOfDate: boolean
  }
  /** Too many wrong passphrases: unlocking pauses until this time. */
  pausedUntil: string | null
  counts: { logins: number; clientsWithPermission: number; toFollowUp: number }
  can: {
    /** Unlock, see and change stored logins (managers and partners). */
    manage: boolean
    /** Set the vault up (a partner, before it is set up). */
    setUp: boolean
    /** Change the passphrase, the switch, print the sheet (a partner). */
    administer: boolean
  }
}

export interface VaultSetUpInput {
  passphrase: string
  confirm: string
}

export interface VaultUnlockInput {
  passphrase: string
}

export interface VaultChangePassphraseInput {
  current: string
  passphrase: string
  confirm: string
}

export interface VaultChangeResult {
  status: VaultStatus
  /** How many secrets and codes were sealed again under the new passphrase. */
  resealed: number
}

export interface VaultSheetResult {
  /** False when the person cancelled the print or save dialog. */
  done: boolean
  status: VaultStatus
}

export interface CredentialConsent {
  id: number
  clientId: number
  givenOn: CivilDate
  method: ConsentMethod
  methodLabel: string
  evidence: string | null
  scope: string | null
  notes: string | null
  recordedBy: PersonRef | null
  recordedAt: string
  withdrawnOn: CivilDate | null
  withdrawnBy: PersonRef | null
  active: boolean
}

export interface CredentialConsentInput {
  clientId: number
  givenOn: CivilDate
  method: ConsentMethod
  evidence?: string | null
  scope?: string | null
  notes?: string | null
}

/** Permission in one step for several clients (a partner): each gets its own record; those with one already are left as they are. */
export interface RecordConsentsInput {
  clientIds: number[]
  givenOn: CivilDate
  method: ConsentMethod
  evidence?: string | null
  scope?: string | null
  notes?: string | null
}

export interface RecordConsentsResult {
  recorded: number
  alreadyOnRecord: number
}

export interface VaultSheetInput {
  /**
   * The passphrase, typed and checked before it is put on paper. Left out
   * just after the passphrase was chosen, when the app still holds it for
   * its one print.
   */
  passphrase?: string | null
}

export interface WithdrawConsentInput {
  clientId: number
}

export interface WithdrawConsentResult {
  consent: CredentialConsent
  /** The client's government sign-ins deleted at once. */
  removedLogins: number
}

export interface VaultSecretInfo {
  id: number
  field: SecretField
  fieldLabel: string
  label: string
  revealCount: number
  lastRevealedAt: string | null
  lastRevealedBy: string | null
  /** Sealed under the current passphrase. */
  current: boolean
  updatedAt: string
}

export interface VaultEntry {
  id: number
  owner: 'client' | 'practice'
  clientId: number | null
  kind: LoginKind
  kindLabel: string
  platform: string
  loginId: string | null
  url: string | null
  flags: LoginFlag[]
  notes: string | null
  secrets: VaultSecretInfo[]
  updatedAt: string
  updatedBy: string | null
}

export interface VaultSecretInput {
  field: SecretField
  /** Tells secrets of the same field apart ('Pat’s', 'old'). */
  label?: string
  value: string
}

export interface VaultEntryInput {
  owner: 'client' | 'practice'
  clientId?: number | null
  platform: string
  loginId?: string | null
  url?: string | null
  notes?: string | null
  /** Secrets to add or replace (by field and label); others held are kept. */
  secrets?: VaultSecretInput[]
}

export type SaveVaultEntryInput = { id?: undefined; values: VaultEntryInput } | { id: number; values: Partial<Omit<VaultEntryInput, 'owner' | 'clientId'>> }

export interface VaultRevealInput {
  secretId: number
  /** For a client's government sign-in: the client is present (or has asked for this). */
  clientPresent?: boolean
}

export interface VaultRevealResult {
  value: string
  field: SecretField
  fieldLabel: string
  /** Recorded in the audit log for a client's government sign-in; null otherwise. */
  clientPresent: boolean | null
}

export interface AuthorisationCodeReveal {
  code: string
}

// ── The client's reference sheet ────────────────────────────────────────────

export interface ClientReferenceSheet {
  client: { id: number; code: string; name: string; type: ClientType; noLonger: string | null }
  today: CivilDate
  core: CoreReference[]
  derived: DerivedReference[]
  identifiers: ClientIdentifier[]
  authorisations: AgentAuthorisation[]
  consent: { active: CredentialConsent | null; history: CredentialConsent[] }
  logins: VaultEntry[]
  vault: VaultStatus
  can: {
    /** Add and change references and authorisations (anyone who may work on the client). */
    edit: boolean
    /** Record and withdraw permission, see and change stored logins (managers and partners). */
    manage: boolean
  }
}

// ── Loading the workbook's passwords (the import domain's later job) ────────

/** One login as the master workbook's Credentials sheet holds it (the import domain reads the sheet). */
export interface WorkbookLoginRow {
  /** The workbook's own id for the row (CRED_ID), shown in the preview and kept in the login's notes. */
  credId: string
  /** The client it belongs to (matched by the import), or null for one that couldn't be matched. */
  clientId: number | null
  /** The workbook's own client reference, for the preview. */
  clientRef: string | null
  platform: string
  loginId: string | null
  /** Exactly as in the cell; null when the row holds only a user ID. */
  password: string | null
  url?: string | null
  lastVerified?: string | null
  notes?: string | null
}

/**
 * What loading would do with a row: store it; already stored; waiting for
 * the client's permission; the switch is off; no client matched; the same
 * client, platform and user ID as an earlier row.
 */
export type WorkbookLoginOutcome = 'load' | 'stored' | 'needs_permission' | 'switch_off' | 'unknown_client' | 'duplicate'

export const WORKBOOK_OUTCOME_LABELS: Record<WorkbookLoginOutcome, string> = {
  load: 'Will be loaded',
  stored: 'Already stored',
  needs_permission: 'Waiting for the client’s permission',
  switch_off: 'Storing government sign-ins is switched off',
  unknown_client: 'No client matched',
  duplicate: 'Same as an earlier row'
}

export interface WorkbookLoginPreviewRow {
  index: number
  credId: string
  client: { id: number; code: string; name: string } | null
  clientRef: string | null
  platform: string
  loginId: string | null
  kind: LoginKind
  flags: LoginFlag[]
  outcome: WorkbookLoginOutcome
}

export interface WorkbookLoginPreview {
  rows: WorkbookLoginPreviewRow[]
  rowsRead: number
  passwordRows: number
  switchOn: boolean
  counts: Record<WorkbookLoginOutcome, number>
  flagged: Record<LoginFlag, number>
  /** Clients whose government sign-ins wait only for their permission to be recorded. */
  clientsNeedingPermission: Array<{ id: number; code: string; name: string; logins: number }>
  /** Of the source, the switch and every row's outcome; loading checks it so only what was previewed is stored. */
  fingerprint: string
}

export interface WorkbookLoginLoadResult {
  loaded: number
  withPassword: number
  counts: Record<WorkbookLoginOutcome, number>
}

// ── Channels ────────────────────────────────────────────────────────────────

export interface ReferencesContract {
  // The practice
  'practice.overview': ChannelSpec<void, PracticeOverview>
  'practice.saveIdentifier': ChannelSpec<SavePracticeIdentifierInput, PracticeIdentifierSaveResult>
  'practice.removeIdentifier': ChannelSpec<{ id: number }, void>

  // A client's references and authorisations
  'references.forClient': ChannelSpec<{ clientId: number }, ClientReferenceSheet>
  'references.saveIdentifier': ChannelSpec<SaveClientIdentifierInput, ClientIdentifierSaveResult>
  'references.removeIdentifier': ChannelSpec<{ id: number }, void>
  'references.saveAuthorisation': ChannelSpec<SaveAuthorisationInput, AuthorisationSaveResult>
  'references.removeAuthorisation': ChannelSpec<{ id: number }, void>
  'references.setAuthorisationCode': ChannelSpec<AuthorisationCodeInput, AgentAuthorisation>
  'references.revealAuthorisationCode': ChannelSpec<{ id: number }, AuthorisationCodeReveal>
  'references.lookup': ChannelSpec<ReferenceLookupQuery, ReferenceMatch[]>

  // The vault
  'vault.status': ChannelSpec<void, VaultStatus>
  'vault.setUp': ChannelSpec<VaultSetUpInput, VaultStatus>
  'vault.unlock': ChannelSpec<VaultUnlockInput, VaultStatus>
  'vault.lock': ChannelSpec<void, VaultStatus>
  'vault.setGovernmentSignIn': ChannelSpec<{ allowed: boolean }, VaultStatus>
  'vault.changePassphrase': ChannelSpec<VaultChangePassphraseInput, VaultChangeResult>
  'vault.printSheet': ChannelSpec<VaultSheetInput | void, VaultSheetResult>
  'vault.saveSheetPdf': ChannelSpec<VaultSheetInput | void, VaultSheetResult>
  'vault.recordConsent': ChannelSpec<CredentialConsentInput, CredentialConsent>
  'vault.recordConsents': ChannelSpec<RecordConsentsInput, RecordConsentsResult>
  'vault.withdrawConsent': ChannelSpec<WithdrawConsentInput, WithdrawConsentResult>
  'vault.saveLogin': ChannelSpec<SaveVaultEntryInput, VaultEntry>
  'vault.removeLogin': ChannelSpec<{ id: number }, void>
  'vault.removeSecret': ChannelSpec<{ id: number }, void>
  'vault.reveal': ChannelSpec<VaultRevealInput, VaultRevealResult>
}

export const referencesChannels = {
  'practice.overview': { kind: 'read' },
  'practice.saveIdentifier': { kind: 'write' },
  'practice.removeIdentifier': { kind: 'write' },

  'references.forClient': { kind: 'read' },
  'references.saveIdentifier': { kind: 'write' },
  'references.removeIdentifier': { kind: 'write' },
  'references.saveAuthorisation': { kind: 'write' },
  'references.removeAuthorisation': { kind: 'write' },
  'references.setAuthorisationCode': { kind: 'write' },
  // Showing a code changes nothing stored, but is recorded in the audit log.
  // Viewing stays open while read-only, as clients.reveal and aml.reveal do.
  'references.revealAuthorisationCode': { kind: 'write', allowWhenReadOnly: true },
  'references.lookup': { kind: 'read' },

  'vault.status': { kind: 'read' },
  'vault.setUp': { kind: 'write' },
  // Unlocking and showing a secret only record the look: they stay open while read-only,
  // so nobody is locked out of the sign-ins the practice holds.
  'vault.unlock': { kind: 'write', allowWhenReadOnly: true },
  // Locking changes nothing stored and must always work, read-only included.
  'vault.lock': { kind: 'read' },
  'vault.setGovernmentSignIn': { kind: 'write' },
  // Security housekeeping: works while the licence has run out.
  'vault.changePassphrase': { kind: 'write', allowWhenReadOnly: true },
  'vault.printSheet': { kind: 'write' },
  'vault.saveSheetPdf': { kind: 'write' },
  'vault.recordConsent': { kind: 'write' },
  'vault.recordConsents': { kind: 'write' },
  // A client's withdrawal deletes their sign-ins at once, lapsed licence or not.
  'vault.withdrawConsent': { kind: 'write', allowWhenReadOnly: true },
  'vault.saveLogin': { kind: 'write' },
  'vault.removeLogin': { kind: 'write' },
  'vault.removeSecret': { kind: 'write' },
  'vault.reveal': { kind: 'write', allowWhenReadOnly: true }
} as const satisfies ChannelTable<ReferencesContract>
