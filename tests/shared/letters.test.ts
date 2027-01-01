/** The words and small rules of proposals and letters (src/shared/domain/letters.ts; block 11H, 08 §10). */
import { describe, expect, it } from 'vitest'
import {
  BLANK, FEES_MARK, LETTER_KINDS, LETTER_STATES, SIGNATURE_MARK, STARTING_WORDING, blanksIn, feeTotals, feeWords, isLetterOpen, isProposalPast, letterBlocks, letterFields, letterStateLabel, missingIn, nextLetterStates,
  wordingProblem, type LetterKind
} from '@shared/domain/letters'

const body = (kind: LetterKind, text: string): string | null => wordingProblem(kind, { title: 'Hello', body: text })?.message ?? null

describe('how far a letter has got', () => {
  it('says accepted in each kind’s own word', () => {
    expect(LETTER_KINDS.map((k) => letterStateLabel(k, 'accepted'))).toEqual(['Accepted', 'Signed', 'Answered'])
    expect(LETTER_STATES.map((s) => letterStateLabel('proposal', s))).toEqual(['Draft', 'Ready to send', 'Sent', 'Accepted', 'Declined', 'Withdrawn'])
  })

  it('goes on by steps, and only a proposal is declined', () => {
    expect(nextLetterStates('proposal', 'sent')).toEqual(['accepted', 'declined', 'withdrawn'])
    for (const kind of ['engagement', 'clearance'] as const) expect(nextLetterStates(kind, 'sent')).toEqual(['accepted', 'withdrawn'])
    expect(nextLetterStates('proposal', 'ready')).toEqual(['sent', 'withdrawn'])
    for (const state of ['draft', 'accepted', 'declined', 'withdrawn'] as const) expect(nextLetterStates('proposal', state)).toEqual([])
    expect(LETTER_STATES.filter(isLetterOpen)).toEqual(['draft', 'ready', 'sent'])
  })

  it('is past its day only as a proposal that was sent and not answered', () => {
    const past = (over: object): boolean => isProposalPast({ kind: 'proposal', state: 'sent', validUntil: '2026-12-30', ...over }, '2026-12-31')
    expect(past({})).toBe(true)
    expect([past({ validUntil: '2026-12-31' }), past({ validUntil: null }), past({ state: 'accepted' }), past({ kind: 'engagement' })]).toEqual([false, false, false, false])
  })
})

describe('fees', () => {
  it('are said with how often they are charged, and added up for each on its own', () => {
    expect(feeWords({ feePence: 12_000, frequency: 'monthly' })).toBe('£120.00 a month')
    expect(feeWords({ feePence: null, frequency: 'annual' })).toBe('To be agreed')
    expect(feeTotals([
      { feePence: 60_000, frequency: 'annual' }, { feePence: 12_000, frequency: 'monthly' }, { feePence: 3_000, frequency: 'monthly' }, { feePence: null, frequency: 'quarterly' }
    ])).toEqual([{ frequency: 'monthly', feePence: 15_000 }, { frequency: 'annual', feePence: 60_000 }])
  })
})

describe('the wording a practice starts with', () => {
  it.each(LETTER_KINDS)('is headings, fields and blanks for a %s, and nothing to rely on', (kind) => {
    const { body: text, email } = STARTING_WORDING[kind]
    expect(wordingProblem(kind, STARTING_WORDING[kind])).toBeNull()
    expect(missingIn(email)).not.toContain(BLANK)
    expect(missingIn(text)).toContain(BLANK)
    // Every line is a heading, a field, a blank, or the day a proposal is open until.
    const other = text.split('\n').filter((l) => l !== '' && !l.startsWith('# ') && l !== BLANK && !/^\{[a-z_]+\}$/.test(l))
    expect(other).toEqual(kind === 'proposal' ? ['Open until {valid_until}.'] : [])
  })

  it('has fields that each kind knows, once each', () => {
    for (const kind of LETTER_KINDS) {
      const keys = letterFields(kind).map((f) => f.key)
      expect(new Set(keys).size).toBe(keys.length)
      expect(keys).toEqual(expect.arrayContaining(['client_name', 'firm_name', 'today']))
      expect(keys.filter((k) => ['amount_owed', 'deadline', 'hmrc_authorisation_link', 'onboarding_items'].includes(k))).toEqual([])
      expect(keys.includes('previous_accountant')).toBe(kind === 'clearance')
      expect(keys.includes('services_and_fees')).toBe(kind !== 'clearance')
    }
  })

  it('is refused with a field it can’t hold, a mark in a line of words or twice, and without its fees', () => {
    expect(body('proposal', FEES_MARK)).toBeNull()
    expect(body('proposal', `${FEES_MARK}\n{amount_owed}`)).toBe('{amount_owed} isn’t a field a letter of this kind can hold.')
    expect(body('clearance', '{valid_until}')).toMatch(/^\{valid_until\} isn’t a field/)
    expect(body('engagement', `Our fees: ${FEES_MARK}`)).toBe('Put {services_and_fees} on a line of its own.')
    expect(body('engagement', `${FEES_MARK}\n${SIGNATURE_MARK}\n${SIGNATURE_MARK}`)).toBe('Put {signature} in once.')
    expect(body('engagement', 'Nothing about fees')).toBe('Put {services_and_fees} on a line of its own where the services and fees go.')
    expect(body('clearance', 'Nothing about fees')).toBeNull()
    expect(wordingProblem('proposal', { title: SIGNATURE_MARK, body: FEES_MARK })).toEqual({ field: 'title', message: '{signature} can only be in the letter’s own text.' })
    expect(wordingProblem('proposal', { title: 'Hello', body: FEES_MARK, email: `Here:\n${FEES_MARK}` })).toEqual({ field: 'email', message: '{services_and_fees} can only be in the letter’s own text.' })
    expect(wordingProblem('proposal', { title: 'For {amount_owed}', body: FEES_MARK })?.field).toBe('title')
  })

  it('is missing what is still a field or a blank, but not what is drawn', () => {
    expect(missingIn(`{client_address}\n${FEES_MARK}\n${BLANK}\n${SIGNATURE_MARK}\n${BLANK}`)).toEqual(['{client_address}', BLANK])
    expect([blanksIn(`{client_address}\n${FEES_MARK}\n${BLANK}\n[Bank details]\n${BLANK}`), blanksIn(`{client_address}\n${SIGNATURE_MARK}`)]).toEqual([3, 0])
  })
})

describe('reading a letter’s text', () => {
  it('finds headings, paragraphs with their lines, points with their numbers, and the two marks', () => {
    expect(letterBlocks(`Ann Lee\r\n12 Market Row, Leeds\n\n\n# Fees \n${FEES_MARK}\nWe charge monthly.\n1. First\n1.2 Second\n(a) Third\n•\tFourth\n- Fifth\nAfter\n  ${SIGNATURE_MARK}  `)).toEqual([
      { kind: 'paragraph', lines: ['Ann Lee', '12 Market Row, Leeds'] },
      { kind: 'heading', text: 'Fees' },
      { kind: 'fees' },
      { kind: 'paragraph', lines: ['We charge monthly.'] },
      { kind: 'point', mark: '1.', text: 'First' },
      { kind: 'point', mark: '1.2', text: 'Second' },
      { kind: 'point', mark: '(a)', text: 'Third' },
      { kind: 'point', mark: '•', text: 'Fourth' },
      { kind: 'point', mark: '•', text: 'Fifth' },
      { kind: 'paragraph', lines: ['After'] },
      { kind: 'signature' }
    ])
    expect(letterBlocks('')).toEqual([])
    expect(letterBlocks('#Not a heading\n-nor a point')).toEqual([{ kind: 'paragraph', lines: ['#Not a heading', '-nor a point'] }])
  })
})
