// @vitest-environment jsdom
/** Sending a letter, and saying what became of it (block 11H, 08 §10): the email as it is prepared, each way it can go, and what each answer asks for. */
import { cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { LetterEmail, LetterRow, MoveLetterInput, SendLetterResult } from '@shared/contracts/letters'
import { todayInLondon } from '@shared/domain/dates'
import { MoveLetterDialog } from '@renderer/screens/letters/MoveLetterDialog'
import { SendLetterDialog } from '@renderer/screens/letters/SendLetterDialog'
import { toast } from '@renderer/stores/toast'
import { ALDER, HAZEL, Reopened, callsTo, clientFiles, file, letter, lettersBridge, ok, refuse, renderWithApp, row, type Answer, type FakeBridge } from './kit'

const told: string[] = []
beforeEach(() => {
  told.length = 0
  for (const tone of ['success', 'info'] as const) vi.spyOn(toast, tone).mockImplementation((words, options) => told.push([words, options?.description].filter(Boolean).join(': ')))
})
afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
  delete window.aeterna
})

let closed = 0
const READY = letter({ state: 'ready', file: { id: 41, name: 'Proposal for Alder Ltd.pdf' } })
const EMAIL: LetterEmail = { to: 'post@alder.example', subject: 'Proposal for Alder Ltd', body: 'Dear Alder', how: 'attached' }

function sending(email: Partial<LetterEmail>, sent: Partial<SendLetterResult>, table: Record<string, Answer> = {}): FakeBridge {
  closed = 0
  const bridge = lettersBridge({ 'letters.get': () => ok(READY), 'letters.email': () => ok({ ...EMAIL, ...email }), 'letters.send': () => ok({ outcome: 'sent', error: null, onClipboard: false, letter: READY, ...sent }), ...table }, 'staff')
  renderWithApp(<SendLetterDialog id={21} onClose={() => closed++} />)
  return bridge
}

describe('sending a letter', () => {
  it('shows the email it goes with, and sends it as it was changed', async () => {
    const bridge = sending({}, {})
    const dialog = await screen.findByRole('dialog', { name: 'Send the proposal for Alder Ltd' })
    expect((await within(dialog).findByTestId<HTMLInputElement>('letter-email-to')).value).toBe('post@alder.example')
    expect(dialog.textContent).toContain('Proposal for Alder Ltd.pdf goes with it.')
    await userEvent.type(within(dialog).getByLabelText(/^Cc/), 'two@alder.example')
    await userEvent.type(within(dialog).getByTestId('letter-email-body'), ' and all')
    await userEvent.click(within(dialog).getByRole('button', { name: 'Send it' }))
    await waitFor(() => expect(closed).toBe(1))
    expect(callsTo(bridge, 'letters.send')).toEqual([{ id: 21, to: 'post@alder.example', cc: 'two@alder.example', subject: 'Proposal for Alder Ltd', body: 'Dear Alder and all' }])
    expect(told).toEqual(['Proposal sent to post@alder.example'])
  })

  it('says what is still to be filled in, and sends it as it is only by that name', async () => {
    const bridge = sending({ subject: 'Proposal for [the company]', body: 'It is open until {valid_until}.' }, {})
    expect((await screen.findByTestId('letter-email-blanks')).textContent).toBe('Still to fill in: [the company], {valid_until}')
    expect(screen.queryByRole('button', { name: 'Send it' })).toBeNull()
    await userEvent.click(screen.getByRole('button', { name: 'Send as it is' }))
    await waitFor(() => expect(callsTo(bridge, 'letters.send')).toHaveLength(1))
    cleanup()
    sending({}, {})
    await screen.findByRole('button', { name: 'Send it' })
    expect(screen.queryByTestId('letter-email-blanks')).toBeNull()
  })

  it('opens the mail app where that is how the practice sends, and says what is left to do', async () => {
    sending({ how: 'dragged' }, { outcome: 'opened' })
    expect(await screen.findByText(/for you to drag into the email/)).toBeTruthy()
    await userEvent.click(screen.getByRole('button', { name: 'Open the email' }))
    await waitFor(() => expect(closed).toBe(1))
    expect(told).toEqual(['The email is open in your mail app: Drag the PDF into it from the window that opened. Once you have sent it, mark the letter as sent here.'])
    cleanup()
    sending({ how: 'dragged' }, { outcome: 'opened', onClipboard: true })
    await userEvent.click(await screen.findByRole('button', { name: 'Open the email' }))
    await waitFor(() => expect(told).toHaveLength(2))
    expect(told[1]).toContain('it is on the clipboard: paste it in. Drag the PDF')
  })

  it('stays open and says why when it wasn’t sent, or was refused', async () => {
    sending({}, { outcome: 'failed', error: 'The mail server refused the address.' })
    await userEvent.click(await screen.findByRole('button', { name: 'Send it' }))
    expect(await screen.findByText('The mail server refused the address.')).toBeTruthy()
    expect([closed, told]).toEqual([0, []])
    cleanup()
    sending({ to: '' }, {}, { 'letters.send': () => refuse('invalid', 'Enter whom it goes to.', 'to') })
    await userEvent.click(await screen.findByRole('button', { name: 'Send it' }))
    expect(await screen.findByText('Enter whom it goes to.')).toBeTruthy()
    await userEvent.type(screen.getByTestId('letter-email-to'), 'a@b.example')
    expect(screen.queryByText('Enter whom it goes to.')).toBeNull()
  })

  it('says what to do instead while no file can go with an email', async () => {
    const bridge = sending({ how: 'none' }, {})
    expect(await screen.findByText(/then choose Mark as sent/)).toBeTruthy()
    expect(screen.queryByRole('button', { name: 'Send it' })).toBeNull()
    await userEvent.click(screen.getAllByRole('button', { name: 'Close' }).at(-1)!)
    expect(closed).toBe(1)
    expect(callsTo(bridge, 'letters.send')).toEqual([])
  })

  it('takes the last answer away while it is sent again', async () => {
    let tried = 0
    sending({}, {}, { 'letters.send': () => ((tried += 1) === 1 ? ok({ outcome: 'failed', error: 'The mail server refused the address.', onClipboard: false, letter: READY }) : new Promise(() => {})) })
    await userEvent.click(await screen.findByRole('button', { name: 'Send it' }))
    await screen.findByText('The mail server refused the address.')
    await userEvent.click(screen.getByRole('button', { name: 'Send it' }))
    await waitFor(() => expect(tried).toBe(2))
    expect(screen.queryByText('The mail server refused the address.')).toBeNull()
  })

  it('says when the email couldn’t be prepared, and keeps what is typed when the letter can’t be read again', async () => {
    sending({}, {}, { 'letters.email': () => refuse('not_found', 'It has been removed.') })
    expect(await screen.findByText('The email couldn’t be prepared')).toBeTruthy()
    cleanup()
    let read = 0
    lettersBridge({ 'letters.get': () => ((read += 1) === 1 ? ok(READY) : refuse('internal', 'No.')), 'letters.email': () => ok(EMAIL) }, 'staff')
    const { client } = renderWithApp(<SendLetterDialog id={21} onClose={() => closed++} />)
    await userEvent.type(await screen.findByTestId('letter-email-body'), '!')
    await client.refetchQueries({ queryKey: ['letters.get'] })
    await waitFor(() => expect(client.getQueryState(['letters.get', { id: 21 }])?.status).toBe('error'))
    expect(screen.getByTestId<HTMLTextAreaElement>('letter-email-body').value).toBe('Dear Alder!')
  })

  it('prepares the email afresh each time, and shows nothing of the last one meanwhile', async () => {
    const waiting: Array<(answer: unknown) => void> = []
    let read = 0
    lettersBridge({ 'letters.get': () => ok(READY), 'letters.email': () => ((read += 1) === 1 ? ok(EMAIL) : new Promise((done) => waiting.push(done))) }, 'staff')
    const { client } = renderWithApp(<Reopened dialog={(close) => <SendLetterDialog id={21} onClose={close} />} />)
    client.setDefaultOptions({ queries: { retry: false, staleTime: 15_000 } })
    await screen.findByTestId('letter-email-body')
    await userEvent.click(screen.getByRole('button', { name: 'Cancel' }))
    await userEvent.click(await screen.findByRole('button', { name: 'Open again' }))
    await waitFor(() => expect(waiting).toHaveLength(1))
    expect(screen.queryByTestId('letter-email-body')).toBeNull()
    waiting[0](ok({ ...EMAIL, body: 'Dear Alder, as we said' }))
    expect((await screen.findByTestId<HTMLTextAreaElement>('letter-email-body')).value).toBe('Dear Alder, as we said')
  })
})

const FILES = clientFiles({
  files: [
    file({ id: 41, fileName: 'The proposal itself.pdf' }),
    file({ id: 42, fileName: 'Signed.pdf', addedAt: '2026-12-28T10:00:00.000Z' }),
    file({ id: 43, fileName: 'Later.pdf', addedAt: '2026-12-29T10:00:00.000Z' }),
    file({ id: 44, fileName: 'Gone.pdf', state: 'missing' })
  ]
})
function moving(over: Partial<LetterRow>, to: MoveLetterInput['to'], table: Record<string, Answer> = {}, party: typeof ALDER | typeof HAZEL = ALDER): FakeBridge {
  closed = 0
  const shown = row({ state: 'sent', fileId: 41, ...over })
  const bridge = lettersBridge({ 'files.list': () => ok(FILES), 'enquiryFiles.list': () => ok({ files: FILES.files }), 'letters.move': () => ok(letter({ kind: shown.kind, state: to })), ...table }, 'staff')
  renderWithApp(<MoveLetterDialog party={party} letter={shown} to={to} onClose={() => closed++} />)
  return bridge
}
const today = (): string => todayInLondon(new Date())

describe('saying what became of a letter', () => {
  it('accepts a client’s proposal, with the answer among their files, and puts its services on the record unless told not to', async () => {
    const bridge = moving({}, 'accepted')
    const dialog = await screen.findByRole('dialog', { name: 'Mark the proposal for Alder Ltd as accepted' })
    const pick = within(dialog).getByTestId('letter-answer-file')
    await waitFor(() => expect(within(pick).getAllByRole('option').map((o) => o.textContent)).toEqual(['Choose a file', 'Later.pdf, added 29 Dec 2026', 'Signed.pdf, added 28 Dec 2026']))
    await userEvent.selectOptions(pick, '43')
    await userEvent.click(within(dialog).getByRole('button', { name: 'Mark as accepted' }))
    await waitFor(() => expect(closed).toBe(1))
    expect(callsTo(bridge, 'letters.move')).toEqual([{ id: 21, to: 'accepted', on: today(), fileId: 43, note: null, putServices: true }])
    expect(told).toEqual(['Proposal: accepted'])
    cleanup()
    const other = moving({}, 'accepted')
    await userEvent.click(await screen.findByRole('switch', { name: /^Put these services/ }))
    await userEvent.type(screen.getByTestId('letter-answer-note'), '  By phone  ')
    await userEvent.click(screen.getByRole('button', { name: 'Mark as accepted' }))
    await waitFor(() => expect(closed).toBe(1))
    expect(callsTo(other, 'letters.move')).toEqual([{ id: 21, to: 'accepted', on: today(), fileId: null, note: 'By phone', putServices: false }])
  })

  it('says for an enquiry when its services go on a record, and reads the enquiry’s own files', async () => {
    const bridge = moving({ party: HAZEL }, 'accepted', {}, HAZEL)
    expect(await screen.findByText('When you make them a client, these services and fees go on their record.')).toBeTruthy()
    expect(screen.queryByRole('switch')).toBeNull()
    await userEvent.click(screen.getByRole('button', { name: 'Mark as accepted' }))
    await waitFor(() => expect(closed).toBe(1))
    expect(callsTo(bridge, 'letters.move')).toEqual([{ id: 21, to: 'accepted', on: today(), fileId: null, note: null }])
    expect(callsTo(bridge, 'enquiryFiles.list')).toEqual([{ enquiryId: 7 }])
    expect(callsTo(bridge, 'files.list')).toEqual([])
  })

  it('asks for the signed copy of an engagement letter, or where it is kept, and shows the refusal at it', async () => {
    moving({ kind: 'engagement' }, 'accepted', { 'letters.move': () => refuse('invalid', 'Choose the signed copy, or say where it is kept.', 'fileId') })
    const dialog = await screen.findByRole('dialog', { name: 'Mark the engagement letter for Alder Ltd as signed' })
    expect(within(dialog).getByLabelText(/Or where it is kept/)).toBeTruthy()
    expect(dialog.textContent).toContain('The day goes on the client’s record as the engagement letter date')
    await userEvent.click(within(dialog).getByRole('button', { name: 'Mark as signed' }))
    expect(await within(dialog).findByText('Choose the signed copy, or say where it is kept.')).toBeTruthy()
    expect(closed).toBe(0)
    await userEvent.type(within(dialog).getByTestId('letter-answer-note'), 'In the safe')
    expect(within(dialog).queryByText('Choose the signed copy, or say where it is kept.')).toBeNull()
  })

  it('offers their files for a “no” as well, and takes a refusal away once what it is about is changed', async () => {
    let about = 'fileId'
    const bridge = moving({}, 'declined', { 'letters.move': () => refuse('invalid', `Something is wrong with ${about}.`, about) })
    const pick = await screen.findByTestId('letter-answer-file')
    await waitFor(() => expect(within(pick).getAllByRole('option')).toHaveLength(3))
    const save = (): Promise<void> => userEvent.click(screen.getByRole('button', { name: 'Mark as declined' }))
    await save()
    await screen.findByText('Something is wrong with fileId.')
    await userEvent.selectOptions(pick, '42')
    expect(screen.queryByText('Something is wrong with fileId.')).toBeNull()
    about = 'on'
    await save()
    await screen.findByText('Something is wrong with on.')
    fireEvent.change(screen.getByLabelText(/^On/), { target: { value: '2026-12-24' } })
    expect(screen.queryByText('Something is wrong with on.')).toBeNull()
    expect(callsTo(bridge, 'letters.move')).toEqual([null, 42].map((fileId) => ({ id: 21, to: 'declined', on: today(), fileId, note: null })))
  })

  it('marks one as sent on a day, with neither a file nor a note, and withdraws one with a note', async () => {
    const bridge = moving({ kind: 'clearance', state: 'ready' }, 'sent')
    expect(await screen.findByText('That step of their onboarding is settled with it.')).toBeTruthy()
    expect(screen.queryByTestId('letter-answer-file')).toBeNull()
    expect(screen.queryByTestId('letter-answer-note')).toBeNull()
    expect(callsTo(bridge, 'files.list')).toEqual([])
    fireEvent.change(screen.getByLabelText(/^On/), { target: { value: '2026-12-24' } })
    await userEvent.click(screen.getByRole('button', { name: 'Mark as sent' }))
    await waitFor(() => expect(callsTo(bridge, 'letters.move')).toEqual([{ id: 21, to: 'sent', on: '2026-12-24', fileId: null, note: null }]))
    cleanup()
    const other = moving({}, 'withdrawn')
    await userEvent.type(await screen.findByTestId('letter-answer-note'), 'Wrong fee')
    await userEvent.click(within(screen.getByRole('dialog', { name: 'Withdraw the proposal for Alder Ltd' })).getByRole('button', { name: 'Withdraw it' }))
    await waitFor(() => expect(callsTo(other, 'letters.move')).toEqual([{ id: 21, to: 'withdrawn', on: today(), fileId: null, note: 'Wrong fee' }]))
  })
})
