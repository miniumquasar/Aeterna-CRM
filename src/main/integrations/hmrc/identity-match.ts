/**
 * What HMRC returned for a client's VAT number beside the practice's own
 * database (07 §27.1 *Identity: one VRN, one client*, §28; OD-49, OD-78 (c)
 * and the owner's addition of 10 Nov 2026; P8.62k).
 *
 * HMRC's VAT customer information has no business name. A person therefore
 * confirms a VAT client on what there is: the name Check a UK VAT number
 * returned, when someone has run it (the basis `name`), otherwise HMRC's
 * effective registration date and the client's accepted authorisation (the
 * basis `facts`). The record is kept whatever the comparison shows.
 *
 *   matchHmrcIdentity(input)
 *       Pure: nothing is read, removed, ended or written. Returns
 *         basis            `name` or `facts`
 *         facts            each fact compared, with the record's and HMRC's
 *                          value in words, as `match`, `differs` or `unknown`
 *         possibleMatches  the other live clients that hold the same VAT
 *                          number, or a name of this client's, or the name
 *                          HMRC gave, and what each shares
 *         warning          what the person should know before deciding;
 *                          null when a name was given and everything agrees
 *         recommended      one action and its sentence:
 *           chooseFiler             the number is on other live clients and
 *                                   none is named to file
 *           correctVatNumber        HMRC's name differs from this client's,
 *                                   or HMRC's date differs and fits another
 *                                   client
 *           updateRegistrationDate  the name agrees and only the date differs
 *           checkWithHmrc           no name yet, and the date doesn't agree
 *           confirm                 everything known agrees
 *
 *   identityMatchKey(match)
 *       A key of the whole result (a SHA-256 of it, nothing readable): sent
 *       with what a person is shown and sent back when they save, so main
 *       can tell that the match it works out again, against the data as it
 *       then stands, is the one the person saw (P8.62n).
 *
 * A difference never blocks the confirmation: the person decides. The VAT
 * number is never in what this takes or returns; the caller says which other
 * clients hold it.
 */
import { createHash } from 'node:crypto'
import { formatCivilDate, type CivilDate } from '@shared/domain/dates'
import { nameKey } from '../../records/clients'

export type IdentityAgreement = 'match' | 'differs' | 'unknown'
export type IdentityBasis = 'name' | 'facts'
export type IdentityFactId = 'name' | 'registrationDate' | 'postcode' | 'authorisation'
export type IdentityShare = 'vatNumber' | 'name' | 'hmrcName' | 'registrationDate'
export type IdentityAction = 'confirm' | 'checkWithHmrc' | 'correctVatNumber' | 'chooseFiler' | 'updateRegistrationDate'

/** The warning when HMRC gives no name for the number. */
export const NO_NAME_WARNING = 'HMRC gives no business name for a VAT number. Decide on what is shown: the VAT number, HMRC’s registration date and the client’s authorisation.'

export interface IdentityMatchInput {
  /** This client's record, as knownIdentity reads it. */
  record: {
    /** The name and the trading name. */
    names: readonly string[]
    vatRegisteredOn: CivilDate | null
    postcode: string | null
    /** The Companies House name and registered office postcode as last checked. */
    companiesHouseName: string | null
    companiesHousePostcode: string | null
  }
  /** What HMRC returned for the VAT number. */
  hmrc: {
    /** The effective registration date of the VAT customer information. */
    registeredOn: CivilDate | null
    /** The Check a UK VAT number name and postcode, when a person has run it. */
    checkName: string | null
    checkPostcode: string | null
    /** The state of the client's authorisation for the number; null when it was never checked. */
    authorisation: string | null
  }
  /** Every other live client; those sharing nothing are left out of the result. */
  others: ReadonlyArray<{
    id: number
    /** 'Alder Group Holdings Ltd (ALD002)'. */
    displayName: string
    names: readonly string[]
    vatRegisteredOn: CivilDate | null
    /** Whether it holds the same VAT number, by the number's keyed fingerprint. */
    sameVatNumber: boolean
  }>
  /** Whether a client is named to file for a shared number. */
  filerNamed: boolean
}

export interface IdentityFact {
  id: IdentityFactId
  /** What it is: 'Registration date'. */
  label: string
  /** The record's value in words; null when the record has none. */
  record: string | null
  /** HMRC's value in words; null when HMRC gave none. */
  hmrc: string | null
  agreement: IdentityAgreement
}

export interface IdentityPossibleMatch {
  clientId: number
  displayName: string
  shares: IdentityShare[]
}

export interface IdentityMatch {
  basis: IdentityBasis
  facts: IdentityFact[]
  possibleMatches: IdentityPossibleMatch[]
  warning: string | null
  recommended: { action: IdentityAction; sentence: string }
}

const postcodeKey = (v: string | null): string | null => (v ?? '').replace(/\s+/g, '').toUpperCase() || null
const keyOf = (name: string | null): string | null => nameKey(name) || null
const keysOf = (names: readonly (string | null)[]): string[] => names.map(keyOf).filter((k): k is string => k !== null)

/** HMRC's value against what the practice knows: unknown when either side has nothing. */
function agree(hmrc: string | null, known: readonly string[]): IdentityAgreement {
  if (hmrc === null || known.length === 0) return 'unknown'
  return known.includes(hmrc) ? 'match' : 'differs'
}

const words = (values: readonly (string | null)[]): string | null => {
  const seen = [...new Set(values.map((v) => v?.trim() ?? '').filter(Boolean))]
  return seen.length ? seen.join('; ') : null
}
const date = (d: CivilDate | null): string | null => (d === null ? null : formatCivilDate(d, 'short', d))
const list = (names: readonly string[]): string => (names.length <= 1 ? (names[0] ?? '') : `${names.slice(0, -1).join(', ')} and ${names[names.length - 1]}`)

const AUTHORISATION_WORDS: Record<string, string> = {
  ok: 'Authorised',
  not_authorised: 'Not authorised',
  not_found: 'No VAT record for the number',
  unknown: 'Not checked yet'
}

/** What HMRC returned beside the practice's own database, the possible matches and one recommended action. Pure. */
export function matchHmrcIdentity(i: IdentityMatchInput): IdentityMatch {
  const { record, hmrc } = i
  const checkName = hmrc.checkName?.trim() || null
  const basis: IdentityBasis = checkName === null ? 'facts' : 'name'
  const hmrcNameKey = keyOf(checkName)
  const ownKeys = keysOf(record.names)

  const name = agree(hmrcNameKey, keysOf([...record.names, record.companiesHouseName]))
  const registered = agree(hmrc.registeredOn, record.vatRegisteredOn === null ? [] : [record.vatRegisteredOn])
  const postcode = agree(postcodeKey(hmrc.checkPostcode), [postcodeKey(record.postcode), postcodeKey(record.companiesHousePostcode)].filter((k): k is string => k !== null))
  const authorisation: IdentityAgreement = hmrc.authorisation === 'ok' ? 'match' : hmrc.authorisation === null || hmrc.authorisation === 'unknown' ? 'unknown' : 'differs'

  const facts: IdentityFact[] = [
    { id: 'name', label: 'Business name', record: words([...record.names, record.companiesHouseName]), hmrc: checkName, agreement: name },
    { id: 'registrationDate', label: 'Registration date', record: date(record.vatRegisteredOn), hmrc: date(hmrc.registeredOn), agreement: registered },
    { id: 'postcode', label: 'Postcode', record: words([record.postcode, record.companiesHousePostcode]), hmrc: hmrc.checkPostcode?.trim() || null, agreement: postcode },
    {
      id: 'authorisation',
      label: 'Authorisation',
      record: null,
      hmrc: hmrc.authorisation === null ? null : (AUTHORISATION_WORDS[hmrc.authorisation] ?? 'Not confirmed'),
      agreement: authorisation
    }
  ]

  const possibleMatches: IdentityPossibleMatch[] = []
  for (const o of i.others) {
    const keys = keysOf(o.names)
    const shares: IdentityShare[] = []
    if (o.sameVatNumber) shares.push('vatNumber')
    if (keys.some((k) => ownKeys.includes(k))) shares.push('name')
    if (hmrcNameKey !== null && keys.includes(hmrcNameKey)) shares.push('hmrcName')
    if (shares.length === 0) continue
    // A date is no reason to list a client on its own: it is shown for the clients already listed.
    if (hmrc.registeredOn !== null && o.vatRegisteredOn === hmrc.registeredOn) shares.push('registrationDate')
    possibleMatches.push({ clientId: o.id, displayName: o.displayName, shares })
  }
  const sharing = (s: IdentityShare): string[] => possibleMatches.filter((m) => m.shares.includes(s)).map((m) => m.displayName)
  const onNumber = sharing('vatNumber')
  const fitsName = sharing('hmrcName')
  const fitsDate = sharing('registrationDate')
  const sameName = sharing('name')

  const notes: string[] = []
  if (basis === 'facts') notes.push(NO_NAME_WARNING)
  if (name === 'differs') notes.push(`HMRC’s name for the VAT number, “${checkName}”, differs from the client’s record.`)
  if (registered === 'differs') notes.push(`HMRC’s registration date, ${date(hmrc.registeredOn)}, differs from the record’s ${date(record.vatRegisteredOn)}.`)
  else if (registered === 'unknown' && basis === 'facts')
    notes.push(hmrc.registeredOn === null ? 'HMRC returned no registration date to compare.' : 'The record has no VAT registration date to compare with HMRC’s.')
  if (postcode === 'differs') notes.push('HMRC’s postcode for the VAT number differs from the record’s and the registered office’s.')
  if (authorisation !== 'match') notes.push('HMRC hasn’t confirmed the client’s authorisation for this VAT number.')
  if (onNumber.length) notes.push(`The same VAT number is on ${list(onNumber)}.`)
  if (fitsName.length) notes.push(`HMRC’s name fits ${list(fitsName)}.`)
  if (sameName.length) notes.push(`${list(sameName)} ${sameName.length === 1 ? 'has' : 'have'} the same name as this client.`)
  if (registered === 'differs' && fitsDate.length) notes.push(`HMRC’s registration date fits ${list(fitsDate)}.`)

  let recommended: IdentityMatch['recommended']
  if (onNumber.length && !i.filerNamed) {
    recommended = { action: 'chooseFiler', sentence: 'Choose the client that files for this VAT number: it is on more than one client.' }
  } else if (name === 'differs') {
    recommended = {
      action: 'correctVatNumber',
      sentence: fitsName.length
        ? `Correct the VAT number: HMRC’s name for it fits ${list(fitsName)}, not this client.`
        : 'Correct the VAT number, or the client’s name: HMRC’s name for it differs from this client’s.'
    }
  } else if (registered === 'differs' && fitsDate.length) {
    recommended = { action: 'correctVatNumber', sentence: `Correct the VAT number: HMRC’s registration date fits ${list(fitsDate)}, not this client.` }
  } else if (basis === 'name' && registered === 'differs') {
    recommended = { action: 'updateRegistrationDate', sentence: `Update the registration date to HMRC’s, ${date(hmrc.registeredOn)}: everything else agrees.` }
  } else if (basis === 'facts' && registered !== 'match') {
    recommended = { action: 'checkWithHmrc', sentence: 'Check the VAT number with HMRC (Check a UK VAT number) to see the name HMRC holds before confirming.' }
  } else {
    recommended = { action: 'confirm', sentence: 'Confirm that this is the client: everything known agrees.' }
  }

  return { basis, facts, possibleMatches, warning: notes.length ? notes.join(' ') : null, recommended }
}

/** A key of the result a person was shown: the same match gives the same key, and any difference in it another. Nothing can be read back from it. */
export function identityMatchKey(m: IdentityMatch): string {
  const shown = [
    m.basis,
    m.facts.map((f) => [f.id, f.record, f.hmrc, f.agreement]),
    m.possibleMatches.map((x) => [x.clientId, x.displayName, x.shares]),
    m.warning,
    m.recommended.action,
    m.recommended.sentence
  ]
  return createHash('sha256').update(JSON.stringify(shown)).digest('hex')
}
