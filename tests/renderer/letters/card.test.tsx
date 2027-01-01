// @vitest-environment jsdom
/** The proposals and letters of one client or enquiry (block 11H, 08 §10): what each says of itself, what can be done with it at each step, and what doing it asks for. */
import { cleanup, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { LetterRow } from '@shared/contracts/letters'
import ClientLettersTab from '@renderer/screens/letters/ClientLettersTab'
import { Letters } from '@renderer/screens/letters/Letters'
import { toast } from '@renderer/stores/toast'
import { ALDER, HAZEL, callsTo, hearEvents, letter, lettersBridge, ok, refuse, renderWithApp, row, type Answer, type FakeBridge } from './kit'

const told: string[] = []
beforeEach(() => {
  told.length = 0
  for (const tone of ['success', 'error', 'info'] as const) vi.spyOn(toast, tone).mockImplementation((words, options) => told.push([words, options?.description].filter(Boolean).join(': ')))
})
afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
  delete window.aeterna
})

function card(rows: LetterRow[], table: Record<string, Answer> = {}, party: typeof ALDER | typeof HAZEL = ALDER, mayWrite = true): FakeBridge {
  const bridge = lettersBridge({ 'letters.list': () => ok(rows), ...table }, 'staff')
  renderWithApp(<Letters party={party} mayWrite={mayWrite} />)
  return bridge
}
/** The buttons of the one letter there is, as they are read out. */
const buttons = async (): Promise<string[]> => within(within(await screen.findByTestId('letters')).getByRole('listitem')).queryAllByRole('button').map((b) => b.getAttribute('aria-label') ?? b.textContent ?? '')

describe('the proposals and letters of a client', () => {
  it('says there are none, and offers each kind; an enquiry gets proposals alone', async () => {
    const bridge = card([])
    expect(await screen.findByText('None yet')).toBeTruthy()
    expect(screen.getAllByRole('button').map((b) => b.textContent)).toEqual(['Proposal', 'Engagement letter', 'Clearance letter'])
    expect(callsTo(bridge, 'letters.list')).toEqual([{ clientId: 1 }])
    cleanup()
    const other = card([], {}, HAZEL)
    expect(await screen.findByText('None yet')).toBeTruthy()
    expect(screen.getAllByRole('button').map((b) => b.textContent)).toEqual(['Proposal'])
    expect(callsTo(other, 'letters.list')).toEqual([{ enquiryId: 7 }])
  })

  it('offers what comes next at each step, and nothing once it is over but its files', async () => {
    const at = async (over: Partial<LetterRow>): Promise<string[]> => {
      cleanup()
      card([row(over)])
      return buttons()
    }
    expect(await at({})).toEqual(['Make the PDF', 'Change', 'Remove this draft proposal'])
    expect(await at({ state: 'ready', fileId: 41 })).toEqual(['Send…', 'Mark as sent…', 'Withdraw…', 'Open the proposal as a PDF'])
    expect(await at({ state: 'ready', fileId: null })).toEqual(['Mark as sent…', 'Withdraw…'])
    expect(await at({ state: 'sent', fileId: 41, sentOn: '2026-12-29' })).toEqual(['Accepted…', 'Send again…', 'Declined…', 'Withdraw…', 'Open the proposal as a PDF'])
    expect(await at({ kind: 'engagement', state: 'sent', fileId: 41 })).toEqual(['Signed…', 'Send again…', 'Withdraw…', 'Open the engagement letter as a PDF'])
    expect(await at({ kind: 'engagement', state: 'accepted', fileId: 41, answerFileId: 42 })).toEqual(['Signed copy', 'Open the engagement letter as a PDF'])
    expect(await at({ kind: 'clearance', state: 'accepted', fileId: 41, answerFileId: 42 })).toEqual(['Answer', 'Open the clearance letter as a PDF'])
  })

  it('says how far each has got, when, and what it comes to', async () => {
    card([
      row({ state: 'sent', sentOn: '2026-12-01', validUntil: '2026-12-20', past: true }),
      row({ id: 22, kind: 'engagement', state: 'accepted', sentOn: '2026-12-02', closedOn: '2026-12-09', yearlyPence: 0, answerNote: 'In the safe.' }),
      row({ id: 23, kind: 'clearance', state: 'ready', yearlyPence: null, validUntil: null })
    ])
    const items = within(await screen.findByTestId('letters')).getAllByRole('listitem')
    expect(items[0].textContent).toContain('ProposalPast its daySent 1 Dec 2026, open until 20 Dec 2026, £1,440.00 in a year')
    expect(items[1].textContent).toContain('Engagement letterSignedSent 2 Dec 2026, signed 9 Dec 2026In the safe.')
    expect(items[2].textContent).toContain('Clearance letterReady to send')
  })

  it('makes a draft into a PDF, and says where it is; or why it wasn’t', async () => {
    let refused = true
    const bridge = card([row()], { 'letters.make': () => (refused ? refuse('invalid', 'Still missing: [Your own wording].') : ok(letter({ state: 'ready', file: { id: 41, name: 'Proposal.pdf' } }))) })
    await userEvent.click(await screen.findByTestId('letter-make'))
    await waitFor(() => expect(told).toEqual(['The proposal wasn’t made: Still missing: [Your own wording].']))
    refused = false
    await userEvent.click(screen.getByTestId('letter-make'))
    await waitFor(() => expect(told.at(-1)).toBe('Proposal made: Proposal.pdf is in their folder, under Engagement and letters.'))
    expect(callsTo(bridge, 'letters.make')).toEqual([{ id: 21 }, { id: 21 }])
  })

  it('removes a draft once that is confirmed', async () => {
    const bridge = card([row({ kind: 'engagement' })], { 'letters.remove': () => refuse('not_found', 'It has been removed already.') })
    const ask = async (answer: string): Promise<void> => {
      await userEvent.click(await screen.findByRole('button', { name: 'Remove this draft engagement letter' }))
      await userEvent.click(within(await screen.findByRole('alertdialog', { name: 'Remove this draft of an engagement letter?' })).getByRole('button', { name: answer }))
      await waitFor(() => expect(screen.queryByRole('alertdialog')).toBeNull())
    }
    await ask('Cancel')
    expect(callsTo(bridge, 'letters.remove')).toEqual([])
    await ask('Remove it')
    await waitFor(() => expect(told).toEqual(['The draft wasn’t removed: It has been removed already.']))
    expect(callsTo(bridge, 'letters.remove')).toEqual([{ id: 21 }])
  })

  it('opens the PDF and what came back by their file, in the way that is right for whom they are', async () => {
    const done = row({ state: 'accepted', fileId: 41, answerFileId: 42 })
    const bridge = card([done], { 'files.open': () => ok(undefined) })
    await userEvent.click(await screen.findByTestId('letter-open'))
    await userEvent.click(screen.getByTestId('letter-open-answer'))
    await waitFor(() => expect(callsTo(bridge, 'files.open')).toEqual([{ id: 41 }, { id: 42 }]))
    cleanup()
    const other = card([{ ...done, party: HAZEL }], { 'enquiryFiles.open': () => refuse('not_found', 'It isn’t in the folder any more.') }, HAZEL)
    await userEvent.click(await screen.findByTestId('letter-open'))
    await waitFor(() => expect(told).toEqual(['The file couldn’t be opened: It isn’t in the folder any more.']))
    expect(callsTo(other, 'enquiryFiles.open')).toEqual([{ id: 41 }])
    expect(callsTo(other, 'files.open')).toEqual([])
  })

  it('is read again when one of theirs changes, and not when somebody else’s does', async () => {
    const bridge = lettersBridge({ 'letters.list': () => ok([row()]) }, 'staff')
    const emit = hearEvents(bridge)
    renderWithApp(<Letters party={ALDER} mayWrite />)
    await screen.findByTestId('letters')
    emit('letters.changed', { clientId: 2, enquiryId: null, at: '2026-12-30T09:00:00.000Z' })
    emit('letters.changed', { clientId: null, enquiryId: 1, at: '2026-12-30T09:00:00.000Z' })
    await new Promise((r) => setTimeout(r, 30))
    expect(callsTo(bridge, 'letters.list')).toHaveLength(1)
    emit('letters.changed', { clientId: 1, enquiryId: null, at: '2026-12-30T09:00:00.000Z' })
    await waitFor(() => expect(callsTo(bridge, 'letters.list')).toHaveLength(2))
    cleanup()
    const other = lettersBridge({ 'letters.list': () => ok([row({ party: HAZEL })]) }, 'staff')
    const tell = hearEvents(other)
    renderWithApp(<Letters party={HAZEL} mayWrite />)
    await screen.findByTestId('letters')
    tell('letters.changed', { clientId: 7, enquiryId: null, at: '2026-12-30T09:00:00.000Z' })
    await new Promise((r) => setTimeout(r, 30))
    expect(callsTo(other, 'letters.list')).toHaveLength(1)
    tell('letters.changed', { clientId: null, enquiryId: 7, at: '2026-12-30T09:00:00.000Z' })
    await waitFor(() => expect(callsTo(other, 'letters.list')).toHaveLength(2))
  })

  it('stays on the screen when reading it again fails', async () => {
    let read = 0
    const bridge = lettersBridge({ 'letters.list': () => ((read += 1) === 1 ? ok([row()]) : refuse('internal', 'No.')) }, 'staff')
    const emit = hearEvents(bridge)
    const { client } = renderWithApp(<Letters party={ALDER} mayWrite />)
    await screen.findByTestId('letters')
    emit('letters.changed', { clientId: 1, enquiryId: null, at: '2026-12-30T09:00:00.000Z' })
    await waitFor(() => expect(client.getQueryState(['letters.list', { clientId: 1 }])?.status).toBe('error'))
    expect(screen.getByTestId('letters')).toBeTruthy()
    expect(screen.queryByText('The proposals and letters couldn’t be loaded')).toBeNull()
  })

  it('can only be read, or withdrawn, for an enquiry nobody works on any more', async () => {
    card([row({ party: HAZEL, state: 'sent', fileId: 41 })], {}, HAZEL, false)
    expect(await buttons()).toEqual(['Withdraw…', 'Open the proposal as a PDF'])
    expect(screen.queryByTestId('letter-new-proposal')).toBeNull()
  })

  it('says when they can’t be loaded, and reads them again when asked', async () => {
    let broken = true
    lettersBridge({ 'letters.list': () => (broken ? refuse('internal', 'The database didn’t answer.') : ok([row()])) })
    renderWithApp(<Letters party={ALDER} mayWrite />)
    expect(await screen.findByText('The proposals and letters couldn’t be loaded')).toBeTruthy()
    broken = false
    await userEvent.click(screen.getByRole('button', { name: /try again/i }))
    expect(await screen.findByTestId('letters')).toBeTruthy()
  })

  it('is the client file’s Letters tab, with the client’s name on what is written', async () => {
    lettersBridge({ 'clients.get': () => ok({ id: 1, code: 'CL0001', name: 'Alder Ltd' }), 'letters.list': () => ok([]), 'letters.start': () => new Promise(() => {}), 'letters.settings': () => new Promise(() => {}) })
    renderWithApp(<ClientLettersTab clientId={1} />)
    await userEvent.click(await screen.findByTestId('letter-new-engagement'))
    expect(await screen.findByRole('dialog', { name: 'Engagement letter for Alder Ltd' })).toBeTruthy()
  })
})
