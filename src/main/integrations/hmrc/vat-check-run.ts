/**
 * Checking a client's VAT number with HMRC at onboarding (07 §25.1 Check a
 * UK VAT number, §27.1 identity; OD-31; C9.18, P8.48). The call goes through
 * the Check a UK VAT number 2.0 client (apis/vat-check.ts); this module
 * decides what HMRC's answer means for the client and keeps the record:
 *
 *   run       checkClientVatNumber() is *Check with HMRC* on a client being
 *             onboarded. It checks the person may work on the client (staff:
 *             their own clients), reads the VAT number from the client
 *             record, asks HMRC for the name and postcode it holds and,
 *             when asked for proof, gives the practice's own VAT number as
 *             requester so HMRC returns a `consultationNumber`.
 *   compare   compareVatCheck() sets HMRC's name and postcode beside the
 *             client record's (its name and trading name; its postcode) and
 *             the Companies House register's as last checked (the company
 *             name; the registered office's postcode). A name matching none
 *             of the names known, or a postcode matching none of the
 *             postcodes known, is a mismatch. A trading address may differ
 *             from the registered office, so one postcode that agrees is
 *             enough.
 *   record    A mismatch raises a data issue on the client; so does a number
 *             HMRC has no registration for, which says exactly that and
 *             states no cause, because HMRC gives none (never registered,
 *             deregistered or mistyped). A check that matches resolves the
 *             issue. Every check is audited, with HMRC's consultation number
 *             when there is one.
 *   keep      The name HMRC returns is kept for the identity confirmation
 *             (OD-78 (c), P8.62j), because HMRC's VAT customer information
 *             has none: in `vat_customer_info.business_name` for the client
 *             and environment, which the sync's upsert leaves as it is. The
 *             check's audit entry carries the environment and the keyed
 *             fingerprint of the number checked, so the name is known to be
 *             that number's: checkedVatName() gives it, with the time HMRC
 *             returned it, only while the client still holds the number. A
 *             check that finds no registration clears the name; a name kept
 *             for a number the client no longer holds is cleared at the
 *             next look (forgetVatNameOfAnotherNumber(), from the store).
 *
 * Nothing HMRC returns is written to the client record: a person decides
 * what to correct. The confirmation that the business HMRC returns is this
 * client, which starts the VAT feed (§27.1), is a step of its own.
 *
 * **Only on a person's action.** HMRC restricts the API to traders' due
 * diligence on VAT-registered businesses, so periodic re-checks wait for
 * SDST's answer (A4 g): a check with trigger `periodic` is refused here,
 * before anything is sent, while PERIODIC_VAT_CHECKS_ALLOWED is false.
 */
import { companyNumber } from '@shared/contracts/integrations'
import type { Actor } from '@shared/domain/roles'
import { recordChange } from '../../access/audit'
import { raiseIssue, resolveIssue } from '../../access/issues'
import { assertClientAccess } from '../../access/policy'
import type { Db } from '../../db/connection'
import type { ClientsRow } from '../../db/schema.generated'
import { invalid } from '../../ipc/errors'
import { nameKey } from '../../records/clients'
import { fingerprintField } from '../../security/field-crypto'
import { checkableVrn, lookupVatNumber, NOT_REGISTERED_SENTENCE, type VatCheckClient, type VatNumberCheck } from './apis/vat-check'
import type { HmrcEnvironment } from './config'
import { FINGERPRINT_CONTEXT } from './relationships'
import { currentEnvironment } from './settings'

/** Periodic re-checks wait for SDST to confirm the API may be used so (A4 g). */
export const PERIODIC_VAT_CHECKS_ALLOWED = false

/** What a periodic check says while SDST has not allowed one. Nothing was sent. */
export const PERIODIC_REFUSED_MESSAGE = 'HMRC’s VAT number check is made when a person asks for it; periodic checks wait for HMRC to allow them.'

/** Who started the check: a person pressing *Check with HMRC*, or a schedule. */
export type VatCheckTrigger = 'person' | 'periodic'

export interface VatCheckRunDeps {
  db: Db
  hmrc: VatCheckClient
  /** The environment `hmrc` calls, which the name is kept under; the current one when not given. */
  environment?: HmrcEnvironment
  now?: () => Date
}

export interface VatCheckRunInput {
  clientId: number
  /** Ask HMRC for a `consultationNumber`, with the practice's own VAT number as requester. */
  withProof?: boolean
  /** `person` (the default) or `periodic`; a periodic check is refused while SDST has not allowed it. */
  trigger?: VatCheckTrigger
  /** Gov-Test-Scenario; the sandbox only. */
  testScenario?: string
  signal?: AbortSignal
}

/** How one source compares with what HMRC holds: `unknown` when the source holds nothing to compare. */
export type Agreement = 'match' | 'differs' | 'unknown'

export interface VatCheckComparison {
  /** HMRC's name against the record's name or trading name. */
  recordName: Agreement
  /** HMRC's name against the company name on the Companies House register. */
  companiesHouseName: Agreement
  /** HMRC's postcode against the record's postcode. */
  recordPostcode: Agreement
  /** HMRC's postcode against the registered office's postcode. */
  companiesHousePostcode: Agreement
  /** True when the name matches none of the names known. */
  nameMismatch: boolean
  /** True when the postcode matches none of the postcodes known. */
  postcodeMismatch: boolean
}

export type VatCheckRunResult =
  | {
      outcome: 'match' | 'mismatch'
      /** HMRC's answer: the name, address and, with proof, the consultation number. */
      check: VatNumberCheck & { registered: true }
      comparison: VatCheckComparison
      /** The data issue raised for a mismatch; null on a match. */
      issueId: number | null
      message: string
    }
  | {
      outcome: 'not_registered'
      /** {@link NOT_REGISTERED_SENTENCE}: no cause stated. */
      message: string
      issueId: number
    }

/** The data issue a check raises on the client: one per client, whatever the finding. */
export const vatCheckIssueKey = (clientId: number): string => `hmrc:vat-check:client:${clientId}`

/** A UK postcode, upper case with no spaces, or null. */
export function postcodeKey(v: string | null | undefined): string | null {
  const k = (v ?? '').replace(/\s+/g, '').toUpperCase()
  return k ? k : null
}

const POSTCODE_IN_TEXT = /\b(?:[A-Z]{1,2}\d[A-Z\d]?\s*\d[A-Z]{2}|BFPO\s*\d{1,4})\b/gi

/** The registered office's postcode as Companies House last gave it: the profile's `postal_code`, else the last postcode in the address. */
export function registeredOfficePostcode(profileJson: string | null, registeredOffice: string | null): string | null {
  if (profileJson) {
    try {
      const raw = JSON.parse(profileJson) as { registered_office_address?: { postal_code?: unknown } }
      const pc = raw?.registered_office_address?.postal_code
      if (typeof pc === 'string' && pc.trim()) return postcodeKey(pc)
    } catch {
      // A profile that doesn't read leaves the address line.
    }
  }
  const found = (registeredOffice ?? '').match(POSTCODE_IN_TEXT)
  return found ? postcodeKey(found[found.length - 1]) : null
}

/** What the client record and the Companies House register hold, for comparing. */
export interface KnownIdentity {
  names: string[]
  postcode: string | null
  companiesHouseName: string | null
  companiesHousePostcode: string | null
}

const agree = (hmrc: string | null, known: readonly (string | null)[]): Agreement => {
  const ks = known.filter((k): k is string => !!k)
  if (!ks.length) return 'unknown'
  if (!hmrc) return 'differs'
  return ks.includes(hmrc) ? 'match' : 'differs'
}

/** HMRC's name and postcode beside the record's and the register's. Pure. */
export function compareVatCheck(check: Pick<VatNumberCheck & { registered: true }, 'name' | 'postcode'>, known: KnownIdentity): VatCheckComparison {
  const name = nameKey(check.name) || null
  const postcode = postcodeKey(check.postcode)
  const recordName = agree(name, known.names.map((n) => nameKey(n) || null))
  const companiesHouseName = agree(name, [known.companiesHouseName ? nameKey(known.companiesHouseName) || null : null])
  const recordPostcode = agree(postcode, [postcodeKey(known.postcode)])
  const companiesHousePostcode = agree(postcode, [postcodeKey(known.companiesHousePostcode)])
  const mismatch = (a: Agreement, b: Agreement): boolean => a !== 'match' && b !== 'match' && (a === 'differs' || b === 'differs')
  return {
    recordName,
    companiesHouseName,
    recordPostcode,
    companiesHousePostcode,
    nameMismatch: mismatch(recordName, companiesHouseName),
    postcodeMismatch: mismatch(recordPostcode, companiesHousePostcode)
  }
}

/** A client's names, VAT number, postcode and company number as knownIdentity reads them. */
type ClientRow = Pick<ClientsRow, 'name' | 'trading_name' | 'vat_number' | 'postcode' | 'company_number'>

/** The record's and the register's names and postcodes for the client. */
export function knownIdentity(db: Db, clientId: number): KnownIdentity & { vatNumber: string | null } {
  const c = db.prepare('SELECT name, trading_name, vat_number, postcode, company_number FROM clients WHERE id = ?').get(clientId) as ClientRow | undefined
  if (!c) return { names: [], postcode: null, companiesHouseName: null, companiesHousePostcode: null, vatNumber: null }
  const number = companyNumber(c.company_number)
  const ch = number
    ? (db.prepare('SELECT company_name, registered_office, profile_json FROM ch_company_state WHERE company_number = ?').get(number) as
        | { company_name: string | null; registered_office: string | null; profile_json: string | null }
        | undefined)
    : undefined
  return {
    names: [c.name, c.trading_name].filter((n): n is string => !!n?.trim()),
    postcode: c.postcode,
    companiesHouseName: ch?.company_name ?? null,
    companiesHousePostcode: ch ? registeredOfficePostcode(ch.profile_json, ch.registered_office) : null,
    vatNumber: c.vat_number
  }
}

/** The audit action of a check; its `after` carries the environment and the fingerprint of the number checked. */
const CHECK_ACTION = 'hmrcVatCheck.run'

/**
 * The keyed fingerprint of a VAT number as a check takes it (9 or 12 digits),
 * or null when it is not one. For a 9-digit number it is the fingerprint the
 * relationships keep; the number itself is never stored with the check.
 */
export function checkedNumberFingerprint(vatNumber: string | null | undefined): string | null {
  const vrn = checkableVrn(vatNumber)
  return vrn === null ? null : fingerprintField(vrn, FINGERPRINT_CONTEXT['MTD-VAT'])
}

/** The name Check a UK VAT number returned for the number the client holds, and when HMRC returned it. */
export interface CheckedVatName {
  name: string
  /** When the check that returned it was made (an instant, ISO 8601 UTC). */
  seenAt: string
}

/** The last check of the client's VAT number in the environment, as its audit entry records it; null when nobody has checked. */
function lastCheck(db: Db, environment: HmrcEnvironment, clientId: number): { registered: boolean; numberFp: string | null; at: string } | null {
  const last = db
    .prepare(`SELECT after_json, created_at FROM audit_log WHERE client_id = ? AND action = ? AND json_extract(after_json, '$.environment') = ? ORDER BY id DESC LIMIT 1`)
    .get(clientId, CHECK_ACTION, environment) as { after_json: string | null; created_at: string } | undefined
  if (!last?.after_json) return null
  const after = JSON.parse(last.after_json) as { outcome?: unknown; numberFp?: unknown }
  return { registered: after.outcome !== 'not_registered', numberFp: typeof after.numberFp === 'string' ? after.numberFp : null, at: last.created_at }
}

/** True when the client holds the VAT number the check was made for. */
function holdsCheckedNumber(db: Db, clientId: number, check: { numberFp: string | null }): boolean {
  const held = db.prepare('SELECT vat_number FROM clients WHERE id = ?').get(clientId) as { vat_number: string | null } | undefined
  return check.numberFp !== null && checkedNumberFingerprint(held?.vat_number) === check.numberFp
}

/**
 * The name a person's check last returned for the client's VAT number in the
 * environment (OD-78 (c)), or null: when nobody has checked, when the last
 * check found no registration, or when the client's VAT number is no longer
 * the one checked. Reads only.
 */
export function checkedVatName(db: Db, environment: HmrcEnvironment, clientId: number): CheckedVatName | null {
  const kept = db.prepare('SELECT business_name FROM vat_customer_info WHERE client_id = ? AND environment = ?').get(clientId, environment) as { business_name: string | null } | undefined
  if (!kept?.business_name) return null
  const check = lastCheck(db, environment, clientId)
  return check !== null && check.registered && holdsCheckedNumber(db, clientId, check) ? { name: kept.business_name, seenAt: check.at } : null
}

/**
 * Clears a name a check kept for a VAT number the client no longer holds, so
 * the identity confirmation never shows another number's business. The
 * sync's store calls it at every look it accepts for the client. A row no
 * check wrote is left alone. True when a name was cleared.
 */
export function forgetVatNameOfAnotherNumber(db: Db, environment: HmrcEnvironment, clientId: number): boolean {
  const kept = db.prepare('SELECT business_name FROM vat_customer_info WHERE client_id = ? AND environment = ?').get(clientId, environment) as { business_name: string | null } | undefined
  if (!kept?.business_name) return false
  const check = lastCheck(db, environment, clientId)
  if (check === null || (check.registered && holdsCheckedNumber(db, clientId, check))) return false
  return db.prepare('UPDATE vat_customer_info SET business_name = NULL WHERE client_id = ? AND environment = ?').run(clientId, environment).changes > 0
}

/** Keeps the name a check returned (or clears it, given null) for the client and environment; no other column changes. */
function keepCheckedName(db: Db, environment: HmrcEnvironment, clientId: number, name: string | null, at: string): void {
  if (name === null) {
    db.prepare('UPDATE vat_customer_info SET business_name = NULL WHERE client_id = ? AND environment = ?').run(clientId, environment)
    return
  }
  db.prepare(
    `INSERT INTO vat_customer_info (environment, client_id, business_name, first_seen_at, last_seen_at) VALUES (?, ?, ?, ?, ?)
     ON CONFLICT (client_id, environment) DO UPDATE SET business_name = excluded.business_name, last_seen_at = max(vat_customer_info.last_seen_at, excluded.last_seen_at)`
  ).run(environment, clientId, name, at, at)
}

function mismatchDetail(check: { name: string; postcode: string | null }, cmp: VatCheckComparison): { title: string; detail: string } {
  const parts: string[] = []
  if (cmp.nameMismatch) parts.push(`HMRC holds the name “${check.name}”, which matches neither the client record nor Companies House.`)
  if (cmp.postcodeMismatch) parts.push(`HMRC holds the postcode ${check.postcode ?? '(none)'}, which matches neither the client record nor the registered office.`)
  const what = cmp.nameMismatch && cmp.postcodeMismatch ? 'name and postcode' : cmp.nameMismatch ? 'name' : 'postcode'
  return {
    title: `The ${what} HMRC holds for the VAT number differ${what === 'name and postcode' ? '' : 's'} from the record`,
    detail: `${parts.join(' ')} Check the VAT number and the client’s details; checking again once they agree resolves this.`
  }
}

/**
 * Checks the client's VAT number with HMRC on a person's action, compares
 * HMRC's name and postcode with the record and Companies House, and raises a
 * data issue on a mismatch or a number HMRC has no registration for (or
 * resolves it on a match). HMRC's name is kept for the identity confirmation,
 * and cleared when HMRC has no registration. The VatCheckError and
 * HmrcCallError of the client pass through unchanged, with nothing recorded.
 */
export async function checkClientVatNumber(d: VatCheckRunDeps, actor: Actor, i: VatCheckRunInput): Promise<VatCheckRunResult> {
  const trigger = i.trigger ?? 'person'
  if (trigger !== 'person' && !PERIODIC_VAT_CHECKS_ALLOWED) throw invalid(PERIODIC_REFUSED_MESSAGE, 'trigger')
  assertClientAccess(d.db, actor, i.clientId)
  const known = knownIdentity(d.db, i.clientId)
  if (!known.vatNumber?.trim()) throw invalid('Add the client’s VAT number before checking it with HMRC.', 'vat_number')
  let requesterVrn: string | undefined
  if (i.withProof) {
    const firm = d.db.prepare('SELECT vat_number FROM firm WHERE id = 1').get() as { vat_number: string | null } | undefined
    if (!firm?.vat_number?.trim()) throw invalid('Add the practice’s own VAT number in Settings to get HMRC’s proof of the check.', 'requesterVrn')
    requesterVrn = firm.vat_number
  }
  const check = await lookupVatNumber(d.hmrc, known.vatNumber, {
    requesterVrn,
    kind: 'interactive',
    userId: actor.id,
    clientId: i.clientId,
    testScenario: i.testScenario,
    signal: i.signal
  })
  const now = d.now?.() ?? new Date()
  const key = vatCheckIssueKey(i.clientId)
  return d.db.transaction((): VatCheckRunResult => {
    const environment = d.environment ?? currentEnvironment(d.db)
    const numberFp = checkedNumberFingerprint(known.vatNumber)
    if (!check.registered) {
      keepCheckedName(d.db, environment, i.clientId, null, now.toISOString())
      const issue = raiseIssue(
        d.db,
        {
          dedupeKey: key,
          source: 'onboarding',
          kind: 'vat_number_not_registered',
          severity: 'warning',
          title: 'HMRC has no registration for the client’s VAT number',
          detail: `${NOT_REGISTERED_SENTENCE} Check the number with the client; checking again once it is right resolves this.`,
          clientId: i.clientId,
          entity: 'client',
          entityId: i.clientId,
          field: 'vat_number'
        },
        now
      )
      recordChange(
        d.db,
        actor,
        { action: CHECK_ACTION, entity: 'client', entityId: i.clientId, clientId: i.clientId, summary: 'Checked the VAT number with HMRC: no registration', after: { outcome: 'not_registered', environment, numberFp } },
        now
      )
      return { outcome: 'not_registered', message: NOT_REGISTERED_SENTENCE, issueId: issue.id }
    }
    keepCheckedName(d.db, environment, i.clientId, check.name.trim() || null, now.toISOString())
    const comparison = compareVatCheck(check, known)
    const mismatch = comparison.nameMismatch || comparison.postcodeMismatch
    let issueId: number | null = null
    if (mismatch) {
      const { title, detail } = mismatchDetail(check, comparison)
      issueId = raiseIssue(
        d.db,
        { dedupeKey: key, source: 'onboarding', kind: 'vat_number_mismatch', severity: 'warning', title, detail, clientId: i.clientId, entity: 'client', entityId: i.clientId, field: 'vat_number' },
        now
      ).id
    } else {
      resolveIssue(d.db, key, actor.id, now)
    }
    recordChange(
      d.db,
      actor,
      {
        action: CHECK_ACTION,
        entity: 'client',
        entityId: i.clientId,
        clientId: i.clientId,
        summary: mismatch ? 'Checked the VAT number with HMRC: the details differ' : 'Checked the VAT number with HMRC: the details match',
        after: { outcome: mismatch ? 'mismatch' : 'match', environment, numberFp, name: check.name, postcode: check.postcode, consultationNumber: check.consultationNumber, processingDate: check.processingDate, comparison }
      },
      now
    )
    return {
      outcome: mismatch ? 'mismatch' : 'match',
      check,
      comparison,
      issueId,
      message: mismatch ? 'HMRC’s details for this VAT number differ from the record; it is listed under Issues.' : 'HMRC’s name and postcode for this VAT number match the record.'
    }
  })()
}
