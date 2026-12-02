/**
 * What HMRC's record suggests for a client's file, and the identity
 * confirmation (07 §27.3, §27.1 *Identity: one VRN, one client*; OD-40,
 * OD-49; C10.12, P8.62). Nothing here is written automatically: each change
 * is previewed, applied by a person, and audited.
 *
 *   hmrcSuggestions(facts, today)
 *       Pure: what HMRC's periods, its VAT customer information and the
 *       Income Tax status per year suggest for the record, each with what the
 *       record holds now, what HMRC suggests, and the action a person takes:
 *         vatStagger       two or more standard quarters of one stagger
 *                          suggest stagger 1, 2 or 3, calendar months
 *                          monthly, one year-long period annual (the VAT
 *                          year end worked out on the fly from HMRC's last
 *                          annual period, never stored); irregular periods
 *                          suggest nothing. A blank stagger is offered to
 *                          fill; a different one is the plan problem
 *                          `vat_stagger_conflict`, **Set VAT periods to
 *                          stagger n**
 *         vatRegisteredOn  HMRC's effective registration date: offered to
 *                          fill a blank date; a different date is a warning
 *         vatScheme        the Flat Rate Scheme: `flat_rate` offered only
 *                          when the scheme is blank or standard, otherwise
 *                          flagged; both carry the first-year 1% discount
 *                          reminder
 *         mtdVat           obligations returned at all suggest `mtd_vat = 1`
 *         vatService       obligations with the VAT service off: the plan
 *                          problem `vat_service_off`, **Add the VAT service**
 *                          (not once HMRC's final return's period is over)
 *         endVatService    a `9999` final return (ceasing to trade) with the
 *                          VAT service running past its end: **End the VAT
 *                          service on {end}** (07 §27.4); otherwise, when
 *                          HMRC has no VAT record for the number (the
 *                          `MTD-VAT` relationship `not_found`, P8.65m), the
 *                          same at the latest period end of the stored
 *                          obligations, gone or not (none stored: nothing
 *                          offered, no date guessed; P8.65o)
 *         mtdIncomeTax     the Income Tax status per tax year: MTD Mandated
 *                          or Voluntary suggests the service on from 6 April
 *                          of that year; Annual, MTD Exempt, Digitally
 *                          Exempt, Dormant or No Status suggests it off
 *
 *   previewHmrcUpdates(db, actor, i)       the suggestions for one client,
 *                                          read from the active rows; writes
 *                                          nothing
 *   applyHmrcSuggestion(db, actor, i, now) applies one previewed suggestion
 *                                          through the clients domain (so the
 *                                          record's own checks, audit and
 *                                          change listeners run), only when
 *                                          the preview still offers the same
 *                                          value and the identity is
 *                                          confirmed, and records
 *                                          `hmrc.applySuggestion`
 *   previewHmrcIdentity(db, actor, i)      what HMRC returned for the
 *                                          client's VAT number beside the
 *                                          practice's own database (OD-78
 *                                          (c), identity-match.ts): the name
 *                                          Check a UK VAT number gave when a
 *                                          person has run it, HMRC's
 *                                          registration date, the facts
 *                                          compared, the possible matches, a
 *                                          warning and one recommended
 *                                          action; whether this person may
 *                                          confirm it (a manager or partner,
 *                                          once the authorisation is `ok`
 *                                          for the number held and HMRC has
 *                                          answered, with or without a
 *                                          name: a difference never blocks
 *                                          it); and the live clients sharing
 *                                          the number with the one named to
 *                                          file (`shared`); writes nothing
 *                                          With the service `MTD-IT`
 *                                          (OD-74 (b), P8.83b) it is the
 *                                          person HMRC returns for the
 *                                          client's NINO: HMRC's business
 *                                          list (`itsa_businesses`: type,
 *                                          trading name, start) beside the
 *                                          record's name and income sources,
 *                                          the other live clients holding the
 *                                          same NINO as the possible matches,
 *                                          a warning, one recommended action
 *                                          and why the Income Tax feed waits
 *                                          (`itsa.feedWaits`). The NINO is
 *                                          never in it, and no business id.
 *   confirmPreviewedIdentity(db, actor, i) confirms it (confirmHmrcIdentity,
 *                                          audited) only when HMRC still
 *                                          returns the name (or none) and
 *                                          the registration date the person
 *                                          saw; neither is written to the
 *                                          record. For `MTD-IT` the key of
 *                                          what was shown (`matchKey`: the
 *                                          business list, the income sources
 *                                          and the match) must be sent back
 *                                          and still be the same
 *   previewIdentityChange(db, actor, i)    the same match for the VAT
 *                                          number, name, trading name and
 *                                          registration date a person is
 *                                          about to save, in place of the
 *                                          stored ones (the owner's addition
 *                                          to OD-78; P8.62n): every other
 *                                          live client the new number or
 *                                          name matches, whether HMRC's
 *                                          stored record still fits, the
 *                                          warning and the recommended
 *                                          action; a changed VAT number says
 *                                          the confirmation will be asked
 *                                          again and the feed stops until
 *                                          then (§27.1, frozen); writes
 *                                          nothing
 *
 * Every identity preview carries `matchKey`, a key of the match shown.
 * confirmPreviewedIdentity and applyHmrcSuggestion work the match out again
 * inside their transaction, against the data as it then stands, and refuse
 * when the key the person's screen sends back is no longer the match's.
 *
 * The Income Tax status is read from `itsa_status` once migration 1224
 * (P8.71) lands; until then the caller passes the statuses in, and none
 * suggests nothing.
 */
import { createHash } from 'node:crypto'
import type { ServiceFrequency, VatScheme, VatStagger } from '@shared/contracts/clients'
import { INCOME_SOURCE_LABELS, VAT_SCHEME_LABELS, VAT_STAGGER_LABELS, serviceLabel } from '@shared/domain/clients'
import { clientDisplayName, liveClientsSql } from '@shared/domain/client-status'
import { addDays, addYears, compareDates, formatCivilDate, todayInLondon, type CivilDate } from '@shared/domain/dates'
import { inferVatCadence, taxYearOf, taxYearStart, type HmrcObligation } from '@shared/domain/deadlines'
import { roleAtLeast, type Actor } from '@shared/domain/roles'
import { recordChange } from '../../access/audit'
import { assertClientAccess } from '../../access/policy'
import type { Db } from '../../db/connection'
import type { ClientsRow, HmrcRelationshipsRow, ItsaBusinessesRow } from '../../db/schema.generated'
import { conflict, forbidden, invalid, notFound } from '../../ipc/errors'
import { updateClient } from '../../records/clients/clients'
import { saveService } from '../../records/clients/services'
import type { HmrcEnvironment } from './config'
import { identityMatchKey, matchHmrcIdentity, type IdentityMatch } from './identity-match'
import { confirmHmrcIdentity, itsaFeedWaits, ninoFingerprint, sharedVatNumber, vatFingerprint, type SharedVatNumber } from './sync/facts'
import { checkedVatName, knownIdentity } from './vat-check-run'

// ── Types ───────────────────────────────────────────────────────────────────

export const HMRC_SUGGESTION_IDS = ['vatStagger', 'vatRegisteredOn', 'vatScheme', 'mtdVat', 'vatService', 'endVatService', 'mtdIncomeTax'] as const
export type HmrcSuggestionId = (typeof HMRC_SUGGESTION_IDS)[number]

export const isHmrcSuggestionId = (v: unknown): v is HmrcSuggestionId => typeof v === 'string' && (HMRC_SUGGESTION_IDS as readonly string[]).includes(v)

/** The Income Tax status HMRC gives for a tax year (07 §27.3). */
export const ITSA_STATUSES = ['mtd_mandated', 'mtd_voluntary', 'annual', 'mtd_exempt', 'digitally_exempt', 'dormant', 'no_status'] as const
export type ItsaStatus = (typeof ITSA_STATUSES)[number]

export const ITSA_STATUS_LABELS: Record<ItsaStatus, string> = {
  mtd_mandated: 'MTD Mandated',
  mtd_voluntary: 'MTD Voluntary',
  annual: 'Annual',
  mtd_exempt: 'MTD Exempt',
  digitally_exempt: 'Digitally Exempt',
  dormant: 'Dormant',
  no_status: 'No Status'
}

const MTD_STATUSES: ReadonlySet<ItsaStatus> = new Set(['mtd_mandated', 'mtd_voluntary'])

export interface ItsaYearStatus {
  /** '2026-27'. */
  taxYear: string
  status: ItsaStatus
}

/**
 * fill      the record is blank; HMRC's value is offered
 * change    the record differs, and the change is offered
 * warning   the record differs from HMRC; HMRC's value is offered, and the difference is the point
 * flag      something to check; nothing can be applied from here
 */
export type HmrcSuggestionKind = 'fill' | 'change' | 'warning' | 'flag'

/** The plan problems a suggestion stands for (07 §27.3). */
export type HmrcPlanProblem = 'vat_stagger_conflict' | 'vat_service_off'

export interface HmrcSuggestion {
  id: HmrcSuggestionId
  /** What it is about: 'VAT periods'. */
  label: string
  kind: HmrcSuggestionKind
  problem: HmrcPlanProblem | null
  /** What the record holds now, in words; null when blank. */
  from: string | null
  /** What HMRC's record suggests, in words. */
  to: string | null
  /** A sentence a person can act on. */
  message: string
  /** The button that applies it ('Set VAT periods to stagger 1'); null when nothing can be applied. */
  action: string | null
  /** The value applying it writes, sent back with the apply so a changed suggestion is never applied unseen. */
  value: string | number | null
  /** The Flat Rate Scheme's first-year 1% discount; null elsewhere. */
  reminder: string | null
}

/** Everything the suggestions are worked out from: plain values, no database. */
export interface SuggestionFacts {
  record: { vatStagger: VatStagger | null; vatScheme: VatScheme | null; vatRegisteredOn: CivilDate | null; mtdVat: boolean }
  /** Whether the VAT service runs today. */
  vatService: boolean
  /** The running VAT service's end date, if it has one; absent or null when it has none. */
  vatServiceEndsOn?: CivilDate | null
  /** The running Making Tax Digital for Income Tax service, if any. */
  mtdIncomeTax: { id: number; startsOn: CivilDate | null } | null
  /** HMRC's VAT obligations not gone, `0000` marked `outside`. */
  obligations: readonly HmrcObligation[]
  /** Whether HMRC has no VAT record for the client's number (its `MTD-VAT` relationship is `not_found`, P8.65m). */
  vatNotFound?: boolean
  /** The latest period end of the client's stored VAT obligations, gone or not; absent or null when none is stored. */
  lastVatPeriodEnd?: CivilDate | null
  /** HMRC's VAT customer information; null when none has been returned. */
  info: { registeredOn: CivilDate | null; frsCategory: string | null; frsStartDate: CivilDate | null } | null
  itsa: readonly ItsaYearStatus[]
}

export interface HmrcUpdatePreview {
  clientId: number
  environment: HmrcEnvironment
  /** Whether a person has confirmed the business HMRC returns is this client; nothing applies until then. */
  identityConfirmed: boolean
  suggestions: HmrcSuggestion[]
}

/** The services a person confirms an identity for: the business of a VAT number, the person of a NINO. */
export type IdentityService = 'MTD-VAT' | 'MTD-IT'

/** One business HMRC lists for the person, as shown beside the record: never its HMRC id. */
export interface ItsaIdentityBusiness {
  /** `self_employment`, `uk_property`, `foreign_property` or `property_unspecified`, as `itsa_businesses` keeps it. */
  type: string
  /** 'Self-employment'. */
  typeLabel: string
  tradingName: string | null
  startedOn: CivilDate | null
  ceasedOn: CivilDate | null
}

/** What an Income Tax identity is confirmed on (OD-74 (b)). */
export interface ItsaIdentity {
  /** HMRC's business list for the NINO, running businesses first. */
  businesses: ItsaIdentityBusiness[]
  /** The record's active income sources. */
  incomeSources: Array<{ kind: string; label: string; detail: string | null }>
  /** Why the Income Tax feed waits (itsaFeedWaits()); null once confirmed, or when there is no relationship for the NINO. */
  feedWaits: string | null
}

export interface HmrcIdentityPreview {
  clientId: number
  environment: HmrcEnvironment
  /** The service the identity is for. */
  service: IdentityService
  /** For `MTD-IT`: HMRC's businesses and the record's income sources; null for VAT. */
  itsa: ItsaIdentity | null
  /** The client's name on the record ('Alder Bakeries Ltd (ALD001)'). */
  clientName: string
  /** The name Check a UK VAT number returned for the VAT number, when a person has run it: shown, never written to the record. HMRC's VAT customer information has none. */
  hmrcBusinessName: string | null
  /** When the CRM last saw HMRC return it. */
  seenAt: string | null
  /** HMRC's effective registration date for the VAT number; null when HMRC gave none. */
  hmrcRegisteredOn: CivilDate | null
  /** What HMRC returned beside the practice's own database: the facts compared, the possible matches, the warning and the recommended action (matchHmrcIdentity()). */
  match: IdentityMatch
  /** A key of `match` as shown (identityMatchKey()), sent back with a confirmation or an applied suggestion. */
  matchKey: string
  /** Whether the two names read the same once case, punctuation and 'Limited'/'Ltd' are set aside: a hint, not a check. */
  namesMatch: boolean
  confirmed: boolean
  confirmedAt: string | null
  /** Whether this person may confirm it now. */
  canConfirm: boolean
  /** Why it can't be confirmed now; null when it can, or is confirmed already. */
  reason: string | null
  /** The live clients sharing the client's VAT number and the one named to file (sharedVatNumber()); null when no other live client holds it. Never the VRN. */
  shared: SharedVatNumber | null
}

// ── The suggestions (pure) ──────────────────────────────────────────────────

const d = (date: CivilDate): string => formatCivilDate(date, 'short', date)

const STAGGER_WORDS: Record<VatStagger, string> = { '1': 'stagger 1', '2': 'stagger 2', '3': 'stagger 3', monthly: 'monthly', annual: 'annual' }

const DAY_MONTH = new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'long', timeZone: 'UTC' })
const dayMonth = (date: CivilDate): string => DAY_MONTH.format(new Date(`${date}T00:00:00Z`))

/** The first-year 1% discount (VAT Notice 733), with the dates it runs when the registration date is known. */
function frsReminder(registeredOn: CivilDate | null): string {
  const base = 'In its first year of VAT registration a business on the Flat Rate Scheme takes 1% off its flat rate percentage'
  return registeredOn ? `${base}: with HMRC’s registration date of ${d(registeredOn)}, until ${d(addDays(addYears(registeredOn, 1), -1))}.` : `${base}.`
}

const usable = (o: HmrcObligation): boolean => o.marker !== 'outside'

function staggerSuggestion(f: SuggestionFacts): HmrcSuggestion | null {
  const cadence = inferVatCadence(f.obligations)
  if (cadence === null || cadence === 'irregular') return null
  const current = f.record.vatStagger
  if (current === cadence) return null
  const action = `Set VAT periods to ${STAGGER_WORDS[cadence]}`
  let to = VAT_STAGGER_LABELS[cadence]
  if (cadence === 'annual') {
    // The VAT year end comes from HMRC's last annual period each time; no column holds it.
    const last = [...f.obligations].filter(usable).sort((a, b) => compareDates(a.end, b.end)).pop()
    if (last) to = `${to}, year ending ${dayMonth(last.end)}`
  }
  if (current === null) {
    return { id: 'vatStagger', label: 'VAT periods', kind: 'fill', problem: null, from: null, to, message: 'The record has no VAT periods; HMRC’s periods show them.', action, value: cadence, reminder: null }
  }
  return {
    id: 'vatStagger',
    label: 'VAT periods',
    kind: 'change',
    problem: 'vat_stagger_conflict',
    from: VAT_STAGGER_LABELS[current],
    to,
    message: `The record has ${STAGGER_WORDS[current]}, but HMRC’s periods show ${STAGGER_WORDS[cadence]}.`,
    action,
    value: cadence,
    reminder: null
  }
}

function registeredSuggestion(f: SuggestionFacts): HmrcSuggestion | null {
  const hmrc = f.info?.registeredOn ?? null
  const current = f.record.vatRegisteredOn
  if (hmrc === null || current === hmrc) return null
  if (current === null) {
    return { id: 'vatRegisteredOn', label: 'VAT registration date', kind: 'fill', problem: null, from: null, to: d(hmrc), message: `HMRC has the VAT registration as effective from ${d(hmrc)}.`, action: `Set the VAT registration date to ${d(hmrc)}`, value: hmrc, reminder: null }
  }
  return {
    id: 'vatRegisteredOn',
    label: 'VAT registration date',
    kind: 'warning',
    problem: null,
    from: d(current),
    to: d(hmrc),
    message: `The record has the VAT registration date as ${d(current)}, but HMRC has ${d(hmrc)}: check which is right.`,
    action: `Use HMRC’s date, ${d(hmrc)}`,
    value: hmrc,
    reminder: null
  }
}

function schemeSuggestion(f: SuggestionFacts): HmrcSuggestion | null {
  if (!f.info?.frsCategory) return null
  const current = f.record.vatScheme
  if (current === 'flat_rate') return null
  const reminder = frsReminder(f.info.registeredOn)
  const since = f.info.frsStartDate ? ` from ${d(f.info.frsStartDate)}` : ''
  if (current === null || current === 'standard') {
    return {
      id: 'vatScheme',
      label: 'VAT scheme',
      kind: current === null ? 'fill' : 'change',
      problem: null,
      from: current === null ? null : VAT_SCHEME_LABELS[current],
      to: VAT_SCHEME_LABELS.flat_rate,
      message: `HMRC has this client on the Flat Rate Scheme${since}.`,
      action: 'Set the VAT scheme to Flat Rate Scheme',
      value: 'flat_rate',
      reminder
    }
  }
  return {
    id: 'vatScheme',
    label: 'VAT scheme',
    kind: 'flag',
    problem: null,
    from: VAT_SCHEME_LABELS[current],
    to: VAT_SCHEME_LABELS.flat_rate,
    message: `HMRC has this client on the Flat Rate Scheme${since}, but the record has ${VAT_SCHEME_LABELS[current]}: check which scheme the client uses.`,
    action: null,
    value: null,
    reminder
  }
}

/** The end of HMRC's `9999` final return (ceasing to trade), or null when there is none. */
function finalReturnEnd(obligations: readonly HmrcObligation[]): CivilDate | null {
  const ends = obligations.filter((o) => o.marker === 'final').map((o) => o.end)
  return ends.sort(compareDates).pop() ?? null
}

/**
 * A final return with the VAT service still running past its end: offer to end it there (07 §27.4).
 * Without one, a number HMRC has no VAT record for is offered the same at HMRC's last period end (P8.65o).
 */
function endVatServiceSuggestion(f: SuggestionFacts): HmrcSuggestion | null {
  if (!f.vatService) return null
  const final = finalReturnEnd(f.obligations)
  const end = final ?? (f.vatNotFound ? (f.lastVatPeriodEnd ?? null) : null)
  if (end === null) return null
  const endsOn = f.vatServiceEndsOn ?? null
  if (endsOn !== null && compareDates(endsOn, end) <= 0) return null
  return {
    id: 'endVatService',
    label: 'VAT service',
    kind: 'change',
    problem: null,
    from: endsOn === null ? 'On' : `On until ${d(endsOn)}`,
    to: `Off after ${d(end)}`,
    message: final !== null ? `HMRC shows a final VAT return for the period ending ${d(end)}.` : `HMRC has no VAT record for this VAT number. Its last VAT period ended on ${d(end)}.`,
    action: `End the VAT service on ${d(end)}`,
    value: end,
    reminder: null
  }
}

/** The VAT service's frequency HMRC's periods suggest. */
function vatFrequency(obligations: readonly HmrcObligation[]): 'monthly' | 'quarterly' | 'annual' {
  const cadence = inferVatCadence(obligations)
  return cadence === 'monthly' ? 'monthly' : cadence === 'annual' ? 'annual' : 'quarterly'
}

function mtdIncomeTaxSuggestion(f: SuggestionFacts, today: CivilDate): HmrcSuggestion | null {
  const thisYear = taxYearOf(today)
  // This tax year and any later one HMRC has set, in order.
  const years = [...f.itsa].filter((y) => (ITSA_STATUSES as readonly string[]).includes(y.status) && taxYearStart(y.taxYear) !== null && y.taxYear >= thisYear).sort((a, b) => a.taxYear.localeCompare(b.taxYear))
  if (!years.length) return null
  const label = serviceLabel('mtd_income_tax')
  const running = f.mtdIncomeTax
  if (!running) {
    const first = years.find((y) => MTD_STATUSES.has(y.status))
    if (!first) return null
    const from = taxYearStart(first.taxYear)!
    return {
      id: 'mtdIncomeTax',
      label,
      kind: 'change',
      problem: null,
      from: 'Off',
      to: `On from ${d(from)}`,
      message: `HMRC has the client as ${ITSA_STATUS_LABELS[first.status]} for ${first.taxYear}: quarterly updates are expected from ${d(from)}.`,
      action: `Add the ${label} service from ${d(from)}`,
      value: from,
      reminder: null
    }
  }
  const off = years.find((y) => !MTD_STATUSES.has(y.status))
  if (!off || years.some((y) => MTD_STATUSES.has(y.status) && y.taxYear > off.taxYear)) return null
  // The service ends the day before the first year without quarterly updates, or stops at once when it started later.
  const ends = addDays(taxYearStart(off.taxYear)!, -1)
  const endsOn = running.startsOn && compareDates(running.startsOn, ends) > 0 ? null : ends
  return {
    id: 'mtdIncomeTax',
    label,
    kind: 'change',
    problem: null,
    from: 'On',
    to: endsOn ? `Off after ${d(endsOn)}` : 'Off',
    message: `HMRC has the client as ${ITSA_STATUS_LABELS[off.status]} for ${off.taxYear}: no quarterly updates are due that year.`,
    action: endsOn ? `End the ${label} service on ${d(endsOn)}` : `Switch the ${label} service off`,
    value: endsOn,
    reminder: null
  }
}

/** What HMRC's record suggests for the client's file, in a fixed order (see the header). */
export function hmrcSuggestions(f: SuggestionFacts, today: CivilDate): HmrcSuggestion[] {
  const out: HmrcSuggestion[] = []
  const push = (s: HmrcSuggestion | null): void => {
    if (s) out.push(s)
  }
  push(staggerSuggestion(f))
  push(registeredSuggestion(f))
  push(schemeSuggestion(f))
  const returns = f.obligations.some(usable)
  if (returns && !f.record.mtdVat) {
    push({
      id: 'mtdVat',
      label: 'Making Tax Digital for VAT',
      kind: 'change',
      problem: null,
      from: 'No',
      to: 'Yes',
      message: 'HMRC has VAT returns for this client under Making Tax Digital.',
      action: 'Mark the client as filing VAT under Making Tax Digital',
      value: 1,
      reminder: null
    })
  }
  // Once the final return's period is over the business has left VAT: adding the service back is no suggestion.
  const finalEnd = finalReturnEnd(f.obligations)
  const ceased = finalEnd !== null && compareDates(today, finalEnd) > 0
  if (returns && !f.vatService && !ceased) {
    push({
      id: 'vatService',
      label: serviceLabel('vat'),
      kind: 'warning',
      problem: 'vat_service_off',
      from: 'Off',
      to: 'On',
      message: 'HMRC has VAT returns for this client but the VAT service is off.',
      action: 'Add the VAT service',
      value: vatFrequency(f.obligations),
      reminder: null
    })
  }
  push(endVatServiceSuggestion(f))
  push(mtdIncomeTaxSuggestion(f, today))
  return out
}

// ── Reading a client's facts ────────────────────────────────────────────────

/** A client as clientRow reads it, its VAT stagger and scheme narrowed to their values. */
type ClientRow = Pick<ClientsRow, 'id' | 'code' | 'name' | 'vat_number' | 'vat_registered_on' | 'mtd_vat'> & {
  vat_stagger: ClientsRow['vat_stagger'] & (VatStagger | null)
  vat_scheme: ClientsRow['vat_scheme'] & (VatScheme | null)
}

function clientRow(db: Db, clientId: number): ClientRow {
  const row = db.prepare('SELECT id, code, name, vat_number, vat_stagger, vat_scheme, vat_registered_on, mtd_vat FROM clients WHERE id = ?').get(clientId) as ClientRow | undefined
  if (!row) throw notFound('That client no longer exists.')
  return row
}

const RUNNING = `active = 1 AND (ends_on IS NULL OR ends_on >= ?)`

/** The client's running VAT service (the first, by id), or null. */
function runningVat(db: Db, clientId: number, today: CivilDate): { id: number; ends_on: string | null } | null {
  const row = db.prepare(`SELECT id, ends_on FROM client_services WHERE client_id = ? AND service = 'vat' AND ${RUNNING} ORDER BY id LIMIT 1`).get(clientId, today) as
    | { id: number; ends_on: string | null }
    | undefined
  return row ?? null
}

function readFacts(db: Db, environment: HmrcEnvironment, client: ClientRow, today: CivilDate, itsa: readonly ItsaYearStatus[]): SuggestionFacts {
  const obligations = (
    db
      .prepare('SELECT period_start, period_end, due_date, status, received_on, period_key FROM vat_obligations WHERE environment = ? AND client_id = ? AND gone_since IS NULL ORDER BY period_end, period_start')
      .all(environment, client.id) as Array<{ period_start: string; period_end: string; due_date: string; status: 'open' | 'fulfilled'; received_on: string | null; period_key: string }>
  ).map(
    (r): HmrcObligation => ({
      start: r.period_start,
      end: r.period_end,
      due: r.due_date,
      status: r.status,
      received: r.status === 'fulfilled' ? r.received_on : null,
      marker: r.period_key === '9999' ? 'final' : r.period_key === '0000' ? 'outside' : null
    })
  )
  const info = db.prepare('SELECT effective_registration_date, frs_category, frs_start_date FROM vat_customer_info WHERE environment = ? AND client_id = ?').get(environment, client.id) as
    | { effective_registration_date: string | null; frs_category: string | null; frs_start_date: string | null }
    | undefined
  // The latest period HMRC ever gave, gone or not, and whether HMRC now has no VAT record for the number (P8.65o).
  const last = db.prepare('SELECT max(period_end) AS end FROM vat_obligations WHERE environment = ? AND client_id = ?').get(environment, client.id) as { end: string | null }
  const fp = vatFingerprint(client.vat_number)
  const notFound =
    fp !== null &&
    db.prepare(`SELECT 1 FROM hmrc_relationships WHERE environment = ? AND client_id = ? AND service = 'MTD-VAT' AND identifier_fp = ? AND state = 'not_found' LIMIT 1`).get(environment, client.id, fp) !== undefined
  const vat = runningVat(db, client.id, today)
  const mtd = db.prepare(`SELECT id, starts_on FROM client_services WHERE client_id = ? AND service = 'mtd_income_tax' AND ${RUNNING} ORDER BY id LIMIT 1`).get(client.id, today) as
    | { id: number; starts_on: string | null }
    | undefined
  return {
    record: { vatStagger: client.vat_stagger, vatScheme: client.vat_scheme, vatRegisteredOn: client.vat_registered_on, mtdVat: client.mtd_vat === 1 },
    vatService: vat !== null,
    vatServiceEndsOn: vat?.ends_on ?? null,
    mtdIncomeTax: mtd ? { id: mtd.id, startsOn: mtd.starts_on } : null,
    obligations,
    vatNotFound: notFound,
    lastVatPeriodEnd: last.end,
    info: info ? { registeredOn: info.effective_registration_date, frsCategory: info.frs_category, frsStartDate: info.frs_start_date } : null,
    itsa
  }
}

/** A relationship's identity confirmation as identityRow reads it. */
type IdentityRow = Pick<HmrcRelationshipsRow, 'identity_confirmed_at' | 'state'>

/** The client's VAT relationship for the number it has now (a confirmed one first, then an `ok` one), or null when there is none (or no usable number). */
function identityRow(db: Db, environment: HmrcEnvironment, client: Pick<ClientRow, 'id' | 'vat_number'>): IdentityRow | null {
  const fp = vatFingerprint(client.vat_number)
  if (fp === null) return null
  const rows = db
    .prepare(
      `SELECT identity_confirmed_at, state FROM hmrc_relationships WHERE environment = ? AND client_id = ? AND service = 'MTD-VAT' AND identifier_fp = ?
       ORDER BY identity_confirmed_at IS NULL, state <> 'ok', id`
    )
    .all(environment, client.id, fp) as IdentityRow[]
  return rows[0] ?? null
}

// ── Previews and applying ───────────────────────────────────────────────────

export interface PreviewInput {
  environment: HmrcEnvironment
  clientId: number
  now: Date
  /** The Income Tax status per tax year, until `itsa_status` (P8.71) is read here. */
  itsa?: readonly ItsaYearStatus[]
}

/** What HMRC's record suggests for the client's file (see the header). Writes nothing. */
export function previewHmrcUpdates(db: Db, actor: Actor, i: PreviewInput): HmrcUpdatePreview {
  assertClientAccess(db, actor, i.clientId)
  const client = clientRow(db, i.clientId)
  const today = todayInLondon(i.now)
  return {
    clientId: client.id,
    environment: i.environment,
    identityConfirmed: identityRow(db, i.environment, client)?.identity_confirmed_at != null,
    suggestions: hmrcSuggestions(readFacts(db, i.environment, client, today, i.itsa ?? []), today)
  }
}

export interface ApplySuggestionInput extends PreviewInput {
  id: HmrcSuggestionId
  /** The suggestion's `value` as the person saw it. */
  value: string | number | null
  /** The identity preview's `matchKey` as the person saw it; the change is refused when the match is no longer that one. */
  identityKey?: string
}

/**
 * Applies one previewed suggestion as the person's own change, through the
 * clients domain, and records that it came from HMRC. Refused when the
 * identity isn't confirmed, when the suggestion is gone, can't be applied
 * (a flag), or now offers a different value than the person saw.
 */
export function applyHmrcSuggestion(db: Db, actor: Actor, i: ApplySuggestionInput): HmrcUpdatePreview {
  if (!isHmrcSuggestionId(i.id)) throw invalid('Choose a suggestion from the list.', 'id')
  return db.transaction((): HmrcUpdatePreview => {
    const preview = previewHmrcUpdates(db, actor, i)
    if (!preview.identityConfirmed) throw conflict('Confirm that the business HMRC returns is this client first.')
    // The identity against the practice's data as it stands now, not as it stood when the suggestion was shown.
    const identityKey = previewHmrcIdentity(db, actor, i).matchKey
    if (i.identityKey !== undefined && i.identityKey !== identityKey) throw conflict(IDENTITY_CHANGED)
    const s = preview.suggestions.find((x) => x.id === i.id)
    if (!s || s.action === null || s.value !== i.value) throw conflict('HMRC’s record or the client’s file has changed since this was shown: look at the suggestions again.')
    const clientId = i.clientId
    switch (s.id) {
      case 'vatStagger':
        updateClient(db, actor, { id: clientId, values: { vatStagger: s.value } }, i.now)
        break
      case 'vatRegisteredOn':
        updateClient(db, actor, { id: clientId, values: { vatRegisteredOn: s.value } }, i.now)
        break
      case 'vatScheme':
        updateClient(db, actor, { id: clientId, values: { vatScheme: s.value } }, i.now)
        break
      case 'mtdVat':
        updateClient(db, actor, { id: clientId, values: { mtdVat: true } }, i.now)
        break
      case 'vatService':
        saveService(db, actor, { clientId, values: { service: 'vat', frequency: s.value as ServiceFrequency } }, i.now)
        break
      case 'endVatService': {
        const vat = runningVat(db, clientId, todayInLondon(i.now))
        if (!vat) throw conflict('HMRC’s record or the client’s file has changed since this was shown: look at the suggestions again.')
        saveService(db, actor, { clientId, id: vat.id, values: { endsOn: s.value as CivilDate } }, i.now)
        break
      }
      case 'mtdIncomeTax': {
        const running = readFacts(db, i.environment, clientRow(db, clientId), todayInLondon(i.now), i.itsa ?? []).mtdIncomeTax
        const on = s.value as CivilDate | null
        if (!running) saveService(db, actor, { clientId, values: { service: 'mtd_income_tax', frequency: 'quarterly', startsOn: on } }, i.now)
        else if (on === null) saveService(db, actor, { clientId, id: running.id, values: { active: false } }, i.now)
        else saveService(db, actor, { clientId, id: running.id, values: { endsOn: on } }, i.now)
        break
      }
    }
    recordChange(
      db,
      actor,
      {
        action: 'hmrc.applySuggestion',
        entity: 'client',
        entityId: clientId,
        clientId,
        summary: `Applied HMRC’s suggestion: ${s.action}`,
        before: { [s.id]: s.from },
        after: { environment: i.environment, [s.id]: s.to }
      },
      i.now
    )
    return previewHmrcUpdates(db, actor, i)
  })()
}

/** A name with case, punctuation and 'Limited'/'Ltd' set aside, for the hint only. */
const nameKey = (name: string): string =>
  name
    .toLowerCase()
    .replace(/\blimited\b/g, 'ltd')
    .replace(/\bpublic limited company\b/g, 'plc')
    .replace(/&/g, 'and')
    .replace(/[^a-z0-9]/g, '')

/** The refusal when the match worked out again at saving is not the one the person was shown. */
export const IDENTITY_CHANGED = 'The client’s details or HMRC’s record have changed since this was shown: look again before saving.'

export interface IdentityInput {
  environment: HmrcEnvironment
  clientId: number
  /** The service the identity is for; VAT unless the caller says. */
  service?: IdentityService
}

/** The postcode the last Check a UK VAT number returned, as its audit entry keeps it; only read when that check's name is the one kept. */
function checkedPostcode(db: Db, environment: HmrcEnvironment, clientId: number): string | null {
  if (checkedVatName(db, environment, clientId) === null) return null
  const last = db
    .prepare(`SELECT json_extract(after_json, '$.postcode') AS postcode FROM audit_log WHERE client_id = ? AND action = 'hmrcVatCheck.run' AND json_extract(after_json, '$.environment') = ? ORDER BY id DESC LIMIT 1`)
    .get(clientId, environment) as { postcode: unknown } | undefined
  return typeof last?.postcode === 'string' && last.postcode.trim() ? last.postcode : null
}

/** Every other live client as matchHmrcIdentity takes it; the VAT number stays here, as whether it is the same one. */
function otherLiveClients(db: Db, client: Pick<ClientRow, 'id' | 'vat_number'>): Parameters<typeof matchHmrcIdentity>[0]['others'] {
  const fp = vatFingerprint(client.vat_number)
  const rows = db
    .prepare(`SELECT c.id, c.code, c.name, c.trading_name, c.vat_number, c.vat_registered_on FROM clients c WHERE c.id <> ? AND ${liveClientsSql('c')} ORDER BY c.id`)
    .all(client.id) as Array<Pick<ClientsRow, 'id' | 'code' | 'name' | 'trading_name' | 'vat_number' | 'vat_registered_on'>>
  return rows.map((r) => ({
    id: r.id,
    displayName: clientDisplayName(r),
    names: [r.name, r.trading_name].filter((n): n is string => !!n?.trim()),
    vatRegisteredOn: r.vat_registered_on,
    sameVatNumber: fp !== null && vatFingerprint(r.vat_number) === fp
  }))
}

/** The match for a client with the names, registration date and VAT number given (the stored ones, or the ones about to be saved). */
function matchFor(
  db: Db,
  environment: HmrcEnvironment,
  client: Pick<ClientRow, 'id' | 'vat_number'>,
  v: { names: readonly string[]; vatRegisteredOn: CivilDate | null; hmrc: { registeredOn: CivilDate | null; checkName: string | null; authorisation: string | null }; filerNamed: boolean }
): IdentityMatch {
  const known = knownIdentity(db, client.id)
  return matchHmrcIdentity({
    record: { names: v.names, vatRegisteredOn: v.vatRegisteredOn, postcode: known.postcode, companiesHouseName: known.companiesHouseName, companiesHousePostcode: known.companiesHousePostcode },
    hmrc: { ...v.hmrc, checkPostcode: v.hmrc.checkName === null ? null : checkedPostcode(db, environment, client.id) },
    others: otherLiveClients(db, client),
    filerNamed: v.filerNamed
  })
}

/**
 * What HMRC returned for the client's VAT number beside the practice's own
 * database (07 §27.1; OD-78 (c)). The confirmation is offered to a manager or
 * partner once the authorisation is `ok` for the number held and HMRC has
 * answered, with or without a name; a difference changes the warning and the
 * recommended action, never whether it can be confirmed. Writes nothing.
 */
export function previewHmrcIdentity(db: Db, actor: Actor, i: IdentityInput): HmrcIdentityPreview {
  assertClientAccess(db, actor, i.clientId)
  const client = clientRow(db, i.clientId)
  if (i.service === 'MTD-IT') return previewItsaIdentity(db, actor, i, client)
  const info = db.prepare('SELECT business_name, effective_registration_date, last_seen_at FROM vat_customer_info WHERE environment = ? AND client_id = ?').get(i.environment, client.id) as
    | { business_name: string | null; effective_registration_date: string | null; last_seen_at: string }
    | undefined
  const name = info?.business_name ?? null
  const registeredOn = info?.effective_registration_date ?? null
  const row = identityRow(db, i.environment, client)
  const confirmedAt = row?.identity_confirmed_at ?? null
  let reason: string | null = null
  if (confirmedAt === null) {
    if (vatFingerprint(client.vat_number) === null) reason = 'The client has no VAT number HMRC’s VAT (MTD) service takes.'
    else if (row === null) reason = 'Check the client’s authorisation with HMRC for this VAT number first.'
    else if (row.state !== 'ok') reason = 'HMRC hasn’t confirmed the client’s authorisation for this VAT number: check the authorisation first.'
    else if (info === undefined) reason = 'HMRC hasn’t returned the business’s details yet: refresh from HMRC first.'
    else if (!roleAtLeast(actor.role, 'manager')) reason = 'Only a manager or partner can confirm the business HMRC returns.'
  }
  const shared = sharedVatNumber(db, client.id)
  const match = matchFor(db, i.environment, client, {
    names: knownIdentity(db, client.id).names,
    vatRegisteredOn: client.vat_registered_on,
    hmrc: { registeredOn, checkName: name, authorisation: row?.state ?? null },
    filerNamed: shared !== null && shared.filer !== null
  })
  return {
    clientId: client.id,
    environment: i.environment,
    service: 'MTD-VAT',
    itsa: null,
    clientName: clientDisplayName(client),
    hmrcBusinessName: name,
    seenAt: name === null ? null : (info?.last_seen_at ?? null),
    hmrcRegisteredOn: registeredOn,
    match,
    matchKey: identityMatchKey(match),
    namesMatch: name !== null && nameKey(name) === nameKey(client.name),
    confirmed: confirmedAt !== null,
    confirmedAt,
    canConfirm: confirmedAt === null && reason === null,
    reason,
    shared
  }
}

const BUSINESS_TYPE_LABELS: Readonly<Record<string, string>> = {
  self_employment: 'Self-employment',
  uk_property: 'UK property',
  foreign_property: 'Foreign property',
  property_unspecified: 'Property'
}

/** The record's income source kinds that stand for a business type of HMRC's. */
const SOURCES_OF: Readonly<Record<string, readonly string[]>> = {
  self_employment: ['self_employment', 'cis_subcontractor'],
  uk_property: ['property'],
  foreign_property: ['property', 'foreign'],
  property_unspecified: ['property', 'foreign']
}

const namesList = (names: readonly string[]): string => (names.length <= 1 ? (names[0] ?? '') : `${names.slice(0, -1).join(', ')} and ${names[names.length - 1]}`)

/**
 * The person HMRC returns for the client's NINO beside the record (OD-74
 * (b); 07 §27.1, §28): HMRC's business list, the record's name and income
 * sources, and the other live clients holding the same NINO (counted by its
 * keyed fingerprint; listed in `match.possibleMatches` with no `shares`,
 * which has no word for a NINO). Offered to a manager or partner once HMRC
 * has answered for the NINO held and listed a business; a difference changes
 * the warning and the recommended action, never whether it can be confirmed.
 * Writes nothing; the NINO and HMRC's business ids never leave.
 */
function previewItsaIdentity(db: Db, actor: Actor, i: IdentityInput, client: ClientRow): HmrcIdentityPreview {
  const sealed = db.prepare('SELECT nino_enc FROM clients WHERE id = ?').get(client.id) as { nino_enc: string | null }
  const fp = ninoFingerprint(sealed.nino_enc)
  const row =
    fp === null
      ? undefined
      : (db
          .prepare(
            `SELECT identity_confirmed_at, identity_confirmed_fp, state FROM hmrc_relationships WHERE environment = ? AND client_id = ? AND service = 'MTD-IT' AND identifier_fp = ?
             ORDER BY (identity_confirmed_fp IS NULL OR identity_confirmed_fp <> identifier_fp), state <> 'ok', id`
          )
          .get(i.environment, client.id, fp) as Pick<HmrcRelationshipsRow, 'identity_confirmed_at' | 'identity_confirmed_fp' | 'state'> | undefined)
  const confirmedAt = row !== undefined && row.identity_confirmed_fp === fp ? row.identity_confirmed_at : null
  const businesses = (
    db
      .prepare(
        `SELECT type_of_business, trading_name, commencement_date, cessation_date FROM itsa_businesses WHERE environment = ? AND client_id = ?
         ORDER BY cessation_date IS NOT NULL, commencement_date, type_of_business, trading_name, business_id`
      )
      .all(i.environment, client.id) as Array<Pick<ItsaBusinessesRow, 'type_of_business' | 'trading_name' | 'commencement_date' | 'cessation_date'>>
  ).map(
    (b): ItsaIdentityBusiness => ({
      type: b.type_of_business,
      typeLabel: BUSINESS_TYPE_LABELS[b.type_of_business] ?? 'Business',
      tradingName: b.trading_name?.trim() || null,
      startedOn: b.commencement_date,
      ceasedOn: b.cessation_date
    })
  )
  const incomeSources = (db.prepare('SELECT kind, detail FROM client_income_sources WHERE client_id = ? AND active = 1 ORDER BY kind, detail, id').all(client.id) as Array<{ kind: string; detail: string }>).map(
    (r) => ({ kind: r.kind, label: (INCOME_SOURCE_LABELS as Record<string, string>)[r.kind] ?? r.kind, detail: r.detail.trim() || null })
  )
  // HMRC has answered for the NINO once the sync has read its obligations (`ok`, or `no_obligations` while every business reports annually).
  const answered = row !== undefined && (row.state === 'ok' || row.state === 'no_obligations')
  let reason: string | null = null
  if (confirmedAt === null) {
    if (fp === null) reason = 'The client has no National Insurance number HMRC’s Income Tax (MTD) service takes.'
    else if (row === undefined) reason = 'Check the client’s authorisation with HMRC for this National Insurance number first.'
    else if (!answered) reason = 'HMRC hasn’t confirmed the client’s authorisation for this National Insurance number: check the authorisation first.'
    else if (businesses.length === 0) reason = 'HMRC hasn’t returned the person’s businesses yet: refresh from HMRC first.'
    else if (!roleAtLeast(actor.role, 'manager')) reason = 'Only a manager or partner can confirm the person HMRC returns.'
  }

  // Another live client with the same NINO: one person is one client, so one of the two numbers is likely mistyped.
  const sharers =
    fp === null
      ? []
      : (
          db.prepare(`SELECT c.id, c.code, c.name, c.nino_enc FROM clients c WHERE c.id <> ? AND c.nino_enc IS NOT NULL AND ${liveClientsSql('c')} ORDER BY c.id`).all(client.id) as Array<
            Pick<ClientsRow, 'id' | 'code' | 'name' | 'nino_enc'>
          >
        )
          .filter((c) => ninoFingerprint(c.nino_enc) === fp)
          .map((c) => ({ clientId: c.id, displayName: clientDisplayName(c), shares: [] }))
  const running = businesses.filter((b) => b.ceasedOn === null)
  const kinds = new Set(incomeSources.map((s) => s.kind))
  const unmatched = [...new Set(running.filter((b) => !(SOURCES_OF[b.type] ?? []).some((k) => kinds.has(k))).map((b) => b.typeLabel))]
  const authorisation = answered ? 'match' : row === undefined || row.state === 'unknown' ? 'unknown' : 'differs'
  const notes: string[] = []
  if (authorisation !== 'match') notes.push('HMRC hasn’t confirmed the client’s authorisation for this National Insurance number.')
  if (sharers.length) notes.push(`The same National Insurance number is on ${namesList(sharers.map((x) => x.displayName))}.`)
  if (answered && businesses.length === 0) notes.push('HMRC has listed no business for this National Insurance number.')
  else if (businesses.length > 0 && incomeSources.length === 0) notes.push('The record has no income sources to compare with HMRC’s businesses.')
  else if (unmatched.length) notes.push(`HMRC lists ${namesList(unmatched)}, which ${unmatched.length === 1 ? 'is' : 'are'} not among the record’s income sources.`)
  const recommended: IdentityMatch['recommended'] = sharers.length
    ? { action: 'checkWithHmrc', sentence: `Check the National Insurance number: it is on ${namesList(sharers.map((x) => x.displayName))} too, and one person is one client.` }
    : unmatched.length && incomeSources.length > 0
      ? { action: 'checkWithHmrc', sentence: 'Check the National Insurance number and the client’s income sources: HMRC’s businesses differ from the record’s.' }
      : { action: 'confirm', sentence: 'Confirm that this is the client if HMRC’s businesses are theirs.' }
  const match: IdentityMatch = {
    basis: 'facts',
    facts: [
      {
        id: 'authorisation',
        label: 'Authorisation',
        record: null,
        hmrc: row === undefined ? null : answered ? 'Authorised' : row.state === 'not_authorised' ? 'Not authorised' : row.state === 'unknown' ? 'Not checked yet' : 'Not confirmed',
        agreement: authorisation
      }
    ],
    possibleMatches: sharers,
    warning: notes.length ? notes.join(' ') : null,
    recommended
  }
  return {
    clientId: client.id,
    environment: i.environment,
    service: 'MTD-IT',
    itsa: { businesses, incomeSources, feedWaits: itsaFeedWaits(db, i.environment, client.id) },
    clientName: clientDisplayName(client),
    hmrcBusinessName: null,
    seenAt: null,
    hmrcRegisteredOn: null,
    match,
    // What the person is shown: HMRC's list, the record's sources and the match. A change in any of it is another key.
    matchKey: createHash('sha256')
      .update(JSON.stringify(['MTD-IT', identityMatchKey(match), businesses.map((b) => [b.type, b.tradingName, b.startedOn, b.ceasedOn]), incomeSources.map((s) => [s.kind, s.detail])]))
      .digest('hex'),
    namesMatch: false,
    confirmed: confirmedAt !== null,
    confirmedAt,
    canConfirm: confirmedAt === null && reason === null,
    reason,
    shared: null
  }
}

/** The refusal when HMRC's business list is no longer the one the person was shown. */
export const ITSA_LIST_CHANGED = 'HMRC’s business list or the client’s details have changed since this was shown: look again before confirming.'

export interface ConfirmPreviewedInput extends IdentityInput {
  /** The business name the person was shown; null when HMRC gave none. */
  businessName: string | null
  /** HMRC's registration date as the person was shown it (null when HMRC gave none). Compared whenever it is given. */
  registeredOn?: CivilDate | null
  /** The preview's `matchKey` as the person saw it; refused when the match is no longer that one. */
  matchKey?: string
  now: Date
}

/**
 * Confirms the previewed identity (confirmHmrcIdentity: managers and
 * partners, audited) only when HMRC still returns the name (or none) and the
 * registration date the person was shown, and, when the key of the match
 * shown is sent back, the match against the practice's data is still that
 * one. Neither is written to the client's
 * record, and nothing else about the record changes.
 */
export function confirmPreviewedIdentity(db: Db, actor: Actor, i: ConfirmPreviewedInput): HmrcIdentityPreview {
  if (i.service === 'MTD-IT') {
    return db.transaction((): HmrcIdentityPreview => {
      const preview = previewHmrcIdentity(db, actor, i)
      if (preview.confirmed) return preview
      if (!preview.canConfirm) throw (roleAtLeast(actor.role, 'manager') ? conflict : forbidden)(preview.reason ?? 'This can’t be confirmed now.')
      if (typeof i.matchKey !== 'string' || i.matchKey === '') throw invalid('The business list you were shown wasn’t given.', 'matchKey')
      // Worked out again just now, inside this transaction: a sync or another person's edit since it was shown changes the key.
      if (preview.matchKey !== i.matchKey) throw conflict(ITSA_LIST_CHANGED)
      confirmHmrcIdentity(db, actor, { environment: i.environment, clientId: i.clientId, service: 'MTD-IT', now: i.now })
      return previewHmrcIdentity(db, actor, i)
    })()
  }
  if (i.businessName !== null && (typeof i.businessName !== 'string' || i.businessName.trim() === '')) throw invalid('The business name you were shown wasn’t given.', 'businessName')
  if (i.registeredOn !== undefined && i.registeredOn !== null && typeof i.registeredOn !== 'string') throw invalid('The registration date you were shown wasn’t given.', 'registeredOn')
  return db.transaction((): HmrcIdentityPreview => {
    const preview = previewHmrcIdentity(db, actor, i)
    if (preview.confirmed) return preview
    if (!preview.canConfirm) throw (roleAtLeast(actor.role, 'manager') ? conflict : forbidden)(preview.reason ?? 'This can’t be confirmed now.')
    if (preview.hmrcBusinessName !== i.businessName) throw conflict('HMRC now returns a different business name for this VAT number: look at it again before confirming.')
    if (i.registeredOn !== undefined && preview.hmrcRegisteredOn !== i.registeredOn)
      throw conflict('HMRC now returns a different registration date for this VAT number: look at it again before confirming.')
    // The match was worked out again just now, inside this transaction: another person's edit since it was shown changes its key.
    if (i.matchKey !== undefined && preview.matchKey !== i.matchKey) throw conflict(IDENTITY_CHANGED)
    confirmHmrcIdentity(db, actor, { environment: i.environment, clientId: i.clientId, now: i.now })
    return previewHmrcIdentity(db, actor, i)
  })()
}

export interface IdentityChangeInput extends IdentityInput {
  /** The values a person is about to save, in place of the stored ones. */
  vatNumber: string | null
  name: string
  tradingName: string | null
  vatRegisteredOn: CivilDate | null
}

export interface HmrcIdentityChangePreview {
  clientId: number
  environment: HmrcEnvironment
  /** Whether the VAT number about to be saved is another number than the stored one (by its keyed fingerprint, so spacing and 'GB' are no change). */
  vatNumberChanged: boolean
  /**
   * Whether HMRC's stored record for the client (its registration date, and
   * the Check a UK VAT number name) still fits the edited values: `none`
   * when HMRC has returned nothing, `otherNumber` when the VAT number is
   * changing, so what is stored is another number's.
   */
  hmrcRecord: 'fits' | 'differs' | 'none' | 'otherNumber'
  /** The match for the edited values: the facts, every other live client the new number or name matches, the warning and the recommended action. */
  match: IdentityMatch
  matchKey: string
  /** What a changed VAT number does: the confirmation is asked again and the feed stops until then. Null when the number is the same. */
  notice: string | null
  /** The notice and the match's warning as one text; null when there is nothing to say. */
  warning: string | null
}

const text = (v: unknown): string | null => (typeof v === 'string' && v.trim() !== '' ? v.trim() : null)

/**
 * The identity match for the values a person is about to save, checked
 * against the practice's data as it stands now (the owner's addition to
 * OD-78, 10 Nov 2026; 07 §27.1, §28 *A client's VRN or NINO is corrected*).
 * Writes nothing; the VAT number is never in what it returns.
 */
export function previewIdentityChange(db: Db, actor: Actor, i: IdentityChangeInput): HmrcIdentityChangePreview {
  assertClientAccess(db, actor, i.clientId)
  const stored = clientRow(db, i.clientId)
  const edited = { id: stored.id, vat_number: text(i.vatNumber) }
  const storedFp = vatFingerprint(stored.vat_number)
  const fp = vatFingerprint(edited.vat_number)
  const vatNumberChanged = fp !== storedFp
  // HMRC's stored answers are the stored number's: none of them is compared with another number.
  const info = vatNumberChanged
    ? undefined
    : (db.prepare('SELECT business_name, effective_registration_date FROM vat_customer_info WHERE environment = ? AND client_id = ?').get(i.environment, stored.id) as
        | { business_name: string | null; effective_registration_date: string | null }
        | undefined)
  const others = otherLiveClients(db, edited).filter((o) => o.sameVatNumber)
  // A filer is named for the number when the clients already holding it have one (a single holder has none to name yet).
  const filerNamed = vatNumberChanged ? others.some((o) => sharedVatNumber(db, o.id)?.filer != null) : sharedVatNumber(db, stored.id)?.filer != null
  const match = matchFor(db, i.environment, edited, {
    names: [text(i.name), text(i.tradingName)].filter((n): n is string => n !== null),
    vatRegisteredOn: text(i.vatRegisteredOn),
    hmrc: { registeredOn: info?.effective_registration_date ?? null, checkName: info?.business_name ?? null, authorisation: identityRow(db, i.environment, edited)?.state ?? null },
    filerNamed
  })
  const differs = match.facts.some((f) => (f.id === 'name' || f.id === 'registrationDate') && f.agreement === 'differs')
  const notice = !vatNumberChanged
    ? null
    : storedFp === null
      ? 'This VAT number is new to the client: you will be asked to confirm the business HMRC returns for it before HMRC’s VAT feed starts.'
      : 'The VAT number is changing: HMRC’s VAT feed for this client stops and nothing HMRC confirmed is deleted. You will be asked to confirm the business again before the feed starts for the new number.'
  return {
    clientId: stored.id,
    environment: i.environment,
    vatNumberChanged,
    hmrcRecord: vatNumberChanged ? 'otherNumber' : info === undefined ? 'none' : differs ? 'differs' : 'fits',
    match,
    matchKey: identityMatchKey(match),
    notice,
    warning: [notice, match.warning].filter(Boolean).join(' ') || null
  }
}
