/**
 * What a practice writes its proposals and letters from (block 11H, 08 §10;
 * docs/04_TRD.md §9.25): the fee table, its own wording for each kind, whether
 * its fees are before VAT, and how long a proposal stays open. Owned by the
 * intake domain.
 *
 * Partners change them, and everybody who writes a letter reads them. A change
 * holds for the letters written from then on: one that is there already keeps
 * the text and the fees it has.
 */
import { randomUUID } from 'node:crypto'
import type { LetterSettings } from '@shared/contracts/letters'
import { SERVICE_FREQUENCIES, isServiceKey } from '@shared/domain/clients'
import { LETTER_KINDS, LETTER_KIND_LABELS, LETTER_LIMITS, PROPOSAL_DAYS, STARTING_WORDING, wordingProblem, type FeeItem, type LetterKind, type LetterLine, type LetterWording } from '@shared/domain/letters'
import type { Actor } from '@shared/domain/roles'
import { recordChange } from '../../access/audit'
import { requireRole } from '../../access/policy'
import { readFirm } from '../../auth/firm'
import type { Db } from '../../db/connection'
import { getSetting, setSetting } from '../../db/settings'
import { invalid } from '../../ipc/errors'
import { oneOf, optionalInteger, optionalText, record, requiredInteger, requiredText } from '../../ipc/input'

const GROUP = 'letters'

/** One service with its fee, as a screen gave it, checked: a line of a letter, or of the fee table. `field` is where a refusal points. */
export function lineOf(given: unknown, field: string): LetterLine {
  const l = record(given)
  if (!isServiceKey(l.service)) throw invalid('Choose each service from the list.', field)
  const label = requiredText(l.label, field, 'What a service is called', { max: LETTER_LIMITS.lineLabel })
  return {
    service: l.service,
    label,
    about: optionalText(l.about, field, `What “${label}” includes`, { max: LETTER_LIMITS.lineAbout }) ?? '',
    frequency: oneOf(l.frequency, SERVICE_FREQUENCIES, field, `How often “${label}” is charged`),
    feePence: optionalInteger(l.feePence, field, `The fee for “${label}”`, { min: 0, max: 100_000_000 })
  }
}

const itemOf = (given: unknown): FeeItem => {
  const i = record(given)
  const key = typeof i.key === 'string' && /^[a-z0-9-]{1,60}$/.test(i.key) ? i.key : randomUUID()
  return { key, ...lineOf(i, 'fees'), on: i.on === true }
}

function feesOf(given: unknown): FeeItem[] {
  if (!Array.isArray(given)) throw invalid('Send the whole fee table.', 'fees')
  if (given.length > LETTER_LIMITS.fees) throw invalid(`The fee table has at most ${LETTER_LIMITS.fees} services.`, 'fees')
  const fees = given.map(itemOf)
  if (new Set(fees.map((f) => f.key)).size !== fees.length) throw invalid('The same service is in the fee table twice. Open it again.', 'fees')
  return fees
}

function wordingOf(kind: LetterKind, given: unknown): LetterWording {
  const w = record(given)
  const about = LETTER_KIND_LABELS[kind].toLowerCase()
  const wording = {
    title: requiredText(w.title, 'title', `The title of the ${about}`, { max: LETTER_LIMITS.title }),
    body: requiredText(w.body, 'body', `The text of the ${about}`, { max: LETTER_LIMITS.body }),
    email: requiredText(w.email, 'email', 'The email it goes with', { max: LETTER_LIMITS.emailText })
  }
  if (/[\r\n]/.test(wording.title)) throw invalid('The title is one line.', 'title')
  const problem = wordingProblem(kind, wording)
  if (problem) throw invalid(problem.message, problem.field)
  return wording
}

/** What is stored under a name, read as it would be if it were sent now; null where there is none or this version can't read it. */
function stored<T>(db: Db, name: string, read: (value: unknown) => T): T | null {
  const value = getSetting(db, GROUP, name)
  if (value === undefined || value === null) return null
  try {
    return read(value)
  } catch {
    return null
  }
}

/** The practice's settings, or what it starts with: an empty fee table, headings with nothing under them, and fees before VAT where the firm has a VAT number. */
export function letterSettings(db: Db): LetterSettings {
  const days = getSetting(db, GROUP, 'openDays')
  const vat = getSetting(db, GROUP, 'plusVat')
  const { min, max } = LETTER_LIMITS.days
  return {
    fees: stored(db, 'fees', feesOf) ?? [],
    wording: Object.fromEntries(LETTER_KINDS.map((kind) => [kind, stored(db, `wording.${kind}`, (w) => wordingOf(kind, w)) ?? { ...STARTING_WORDING[kind] }])) as Record<LetterKind, LetterWording>,
    plusVat: typeof vat === 'boolean' ? vat : !!readFirm(db)?.vatNumber,
    openDays: typeof days === 'number' && Number.isInteger(days) && days >= min && days <= max ? days : PROPOSAL_DAYS
  }
}

/** Saves what is given and leaves the rest. Partners. */
export function saveLetterSettings(db: Db, actor: Actor, req: unknown, now: Date): LetterSettings {
  requireRole(actor, 'partner', 'change the fee table and the wording of letters')
  const body = record(req)
  const has = (key: string): boolean => body[key] !== undefined
  return db.transaction((): LetterSettings => {
    const before = letterSettings(db)
    const after: LetterSettings = {
      fees: has('fees') ? feesOf(body.fees) : before.fees,
      wording: { ...before.wording },
      plusVat: has('plusVat') ? body.plusVat === true : before.plusVat,
      openDays: has('openDays') ? requiredInteger(body.openDays, 'openDays', 'The days a proposal stays open', LETTER_LIMITS.days) : before.openDays
    }
    const wording = has('wording') ? record(body.wording) : {}
    for (const kind of LETTER_KINDS) if (wording[kind] !== undefined) after.wording[kind] = wordingOf(kind, wording[kind])
    const changed: string[] = []
    const put = (name: string, words: string, was: unknown, is: unknown): void => {
      if (JSON.stringify(was) === JSON.stringify(is)) return
      setSetting(db, GROUP, name, is, actor.id)
      changed.push(words)
    }
    put('fees', 'the fee table', before.fees, after.fees)
    for (const kind of LETTER_KINDS) put(`wording.${kind}`, `the wording of the ${LETTER_KIND_LABELS[kind].toLowerCase()}`, before.wording[kind], after.wording[kind])
    put('plusVat', 'whether fees are before VAT', before.plusVat, after.plusVat)
    put('openDays', 'how long a proposal stays open', before.openDays, after.openDays)
    if (changed.length === 0) return before
    const words = (s: LetterSettings): Record<string, unknown> => ({
      fees: s.fees.map((f) => `${f.label}: ${f.feePence ?? 'none'} ${f.frequency}${f.on ? '' : ' (off)'}`), plus_vat: s.plusVat, open_days: s.openDays, titles: Object.values(s.wording).map((w) => w.title)
    })
    recordChange(db, actor, { action: 'letters.saveSettings', entity: 'settings', entityId: GROUP, summary: `Changed ${changed.join(', ')}`, before: words(before), after: words(after) }, now)
    return after
  })()
}
