// @vitest-environment jsdom
/**
 * The VAT return dialog with a fake main process (07 §30.3; C9.15, C9.15a):
 * every state of the dialog, from choosing the period to HMRC's answer
 * (the receipt with Pay now, a refusal's code as a sentence, the unknown
 * outcome) and the amending explanation, Prepare VAT return… on the
 * client's HMRC tab opening it, and Check with HMRC on the client's VAT
 * number (a match, a mismatch and a number HMRC has no registration for),
 * on its own and on the client's HMRC tab.
 * Made-up data only, and never a call to HMRC.
 */
import { afterEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import type { CivilDate } from '@shared/domain/dates'
import type { VatReturnBoxes } from '@shared/domain/hmrc/vat-return'
import type { HmrcClientAuthorisation, HmrcClientVat, HmrcVatNumberCheckResult, HmrcVatReturnDraftInfo, HmrcVatReturnForm, HmrcVatReturnInfo, HmrcVatSaveDraftInput, HmrcVatSubmitResult } from '@shared/contracts/hmrc'
import { useReauthStore } from '@renderer/components/session/reauth'
import { Toaster } from '@renderer/components/layout/Toaster'
import ClientHmrcTab from '@renderer/screens/hmrc/ClientHmrcTab'
import { VatNumberCheckView } from '@renderer/screens/hmrc/vat/VatNumberCheckView'
import { VatReturnDialog } from '@renderer/screens/hmrc/vat/VatReturnDialog'
import { useClientVat } from '@renderer/screens/hmrc/vat/useClientVat'
import { VAT_UNKNOWN_TEXT } from '@renderer/screens/hmrc/vat/useVatReturn'
import { useRouter } from '@renderer/stores/router'
import { callsTo, client, installBridge, ok, PARTNER, refuse, renderWithApp, type Answer } from '../../clients/kit'

const STAFF = { id: 3, username: 'sam.staff', name: 'Sam Staff', role: 'staff' as const }
const DECLARATION = 'I confirm that my client has received a copy of the information contained in this return and approved the information as being correct and complete to the best of their knowledge and belief.'
const PERIOD = { obligationId: 21, periodStart: '2026-07-01' as CivilDate, periodEnd: '2026-09-30' as CivilDate, dueDate: '2026-11-07' as CivilDate, blocked: false, blockedMessage: null, graceEnds: null }
const BLOCKED = {
  obligationId: 20,
  periodStart: '2026-04-01' as CivilDate,
  periodEnd: '2026-06-30' as CivilDate,
  dueDate: '2026-08-07' as CivilDate,
  blocked: true,
  blockedMessage: 'A return for this period may already be with HMRC; we’re checking.',
  graceEnds: '2026-11-20' as CivilDate
}
/** Box 1 £1,000, box 2 £0, box 4 £250: £750 to pay. */
const BOXES: VatReturnBoxes = { box1: 100_000, box2: 0, box3: 100_000, box4: 25_000, box5: 75_000, box6: 500_000, box7: 125_000, box8: 0, box9: 0 }

function form(over: Partial<HmrcVatReturnForm> = {}): HmrcVatReturnForm {
  return {
    environment: 'sandbox',
    clientId: 1,
    clientName: 'Alder Bakeries Ltd',
    vatNumber: { usable: true, problem: null },
    periods: [BLOCKED, PERIOD],
    connections: [{ id: 7, arn: 'XARN1234567', status: 'connected' }],
    declaration: { text: DECLARATION, version: 'agent-2026-1' },
    canFile: true,
    canOverride: false,
    ...over
  }
}

/** A draft a member of staff prepared: boxes 1, 2 and 4 entered, the approval by email. */
function draft(over: Partial<HmrcVatReturnDraftInfo> = {}): HmrcVatReturnDraftInfo {
  return {
    clientId: 1,
    obligationId: PERIOD.obligationId,
    boxes: { box1: 100_000, box2: 0, box3: 100_000, box4: 25_000, box5: 75_000, box6: null, box7: null, box8: null, box9: null },
    approval: { approvedOn: '2026-10-15' as CivilDate, method: 'Email', documentId: null },
    preparedBy: { id: 3, name: 'Sam Staff' },
    preparedAt: '2026-11-08T09:00:00.000Z',
    updatedBy: { id: 3, name: 'Sam Staff' },
    updatedAt: '2026-11-08T09:05:00.000Z',
    ...over
  }
}

/** Main's answer to a save: the draft as sent, prepared by Sam Staff. */
const saved: Answer = (req) => {
  const input = req as HmrcVatSaveDraftInput
  return ok(draft({ boxes: { ...draft().boxes, ...input.boxes }, approval: { ...draft().approval, ...input.approval }, updatedAt: '2026-11-09T10:00:00.000Z' }))
}

function vatReturn(over: Partial<HmrcVatReturnInfo> = {}): HmrcVatReturnInfo {
  return {
    id: 5,
    obligationId: 21,
    periodStart: PERIOD.periodStart,
    periodEnd: PERIOD.periodEnd,
    boxes: BOXES,
    state: 'accepted',
    processedAt: '2026-11-09T10:30:00.000Z',
    formBundleNumber: '123456789012',
    paymentIndicator: 'BANK',
    chargeRefNumber: 'XD002750002155',
    refusalCode: null,
    declarationVersion: 'agent-2026-1',
    confirmedBy: { id: 1, name: 'Pat Partner' },
    confirmedAt: '2026-11-09T10:29:00.000Z',
    clientApprovedOn: '2026-10-15' as CivilDate,
    clientApprovalMethod: 'Email',
    clientApprovalDocumentId: null,
    ...over
  }
}

function accepted(over: Partial<HmrcVatReturnInfo> = {}): HmrcVatSubmitResult {
  return { state: 'accepted', vatReturn: vatReturn(over), message: 'HMRC accepted the return.', deadlineNote: 'The VAT return deadline is marked filed.', receiptDocumentId: 88, heldBoxes: null }
}

function refused(code: string, message = 'HMRC refused the return.', heldBoxes: VatReturnBoxes | null = null): HmrcVatSubmitResult {
  return { state: 'refused', vatReturn: vatReturn({ state: 'refused', refusalCode: code, processedAt: null, formBundleNumber: null, paymentIndicator: null, chargeRefNumber: null }), message, deadlineNote: null, receiptDocumentId: null, heldBoxes }
}

const unknown: HmrcVatSubmitResult = {
  state: 'unknown',
  vatReturn: vatReturn({ state: 'unknown', processedAt: null, formBundleNumber: null, paymentIndicator: null, chargeRefNumber: null }),
  message: VAT_UNKNOWN_TEXT,
  deadlineNote: null,
  receiptDocumentId: null,
  heldBoxes: null
}

type Actor = typeof PARTNER | typeof STAFF

function bridge(table: Record<string, Answer> = {}, actor: Actor = PARTNER): ReturnType<typeof installBridge> {
  return installBridge({
    'auth.status': () => ok({ setupNeeded: false, setupComplete: true, signedIn: true, actor, firmName: 'Alder & Birch LLP' }),
    'auth.session': () => ok({ reauthUntil: '2099-01-01T00:00:00.000Z' }),
    'licence.status': () => ok({ readOnly: false, state: 'trial', holder: null }),
    'hmrcVat.returnForm': () => ok(form()),
    'hmrcVat.saveDraft': saved,
    'documents.list': () => ok({ documents: [] }),
    'hmrcPay.journeys': () => ok({ environment: 'sandbox', clientId: 1, journeys: [], payNowLabel: 'Open HMRC’s payment page (you will be paying)', pollScheduleMs: [] }),
    ...table
  })
}

function renderDialog(onClose = vi.fn(), obligationId: number | null = null): ReturnType<typeof renderWithApp> {
  return renderWithApp(
    <>
      <VatReturnDialog clientId={1} obligationId={obligationId} onClose={onClose} />
      <Toaster />
    </>
  )
}

const dialog = (): HTMLElement => screen.getByTestId('hmrc-vat-return')
const step = (): string | null => dialog().getAttribute('data-step')
const atStep = async (name: string): Promise<void> => {
  await waitFor(() => expect(step()).toBe(name))
}
const box = (name: string): HTMLInputElement => screen.getByTestId(`hmrc-vat-${name}`) as HTMLInputElement

async function enterBoxes(user: ReturnType<typeof userEvent.setup>): Promise<void> {
  for (const [name, value] of [
    ['box1', '1000'],
    ['box2', '0'],
    ['box4', '250'],
    ['box6', '5000'],
    ['box7', '1250'],
    ['box8', '0'],
    ['box9', '0']
  ] as const) {
    await user.clear(box(name))
    await user.type(box(name), value)
  }
}

/** From the start to the declaration step, for period PERIOD. */
async function toDeclaration(user: ReturnType<typeof userEvent.setup>): Promise<void> {
  await atStep('choose')
  await user.click(within(screen.getByTestId(`hmrc-vat-return-period-${PERIOD.periodEnd}`)).getByRole('radio'))
  await user.click(screen.getByRole('button', { name: 'Next' }))
  await atStep('enter')
  await enterBoxes(user)
  await user.click(screen.getByRole('button', { name: 'Next' }))
  await atStep('review')
  await user.click(screen.getByRole('button', { name: 'Next' }))
  await atStep('approval')
  fireEvent.change(screen.getByTestId('hmrc-vat-approved-on'), { target: { value: '2026-10-15' } })
  await user.selectOptions(screen.getByTestId('hmrc-vat-approval-method'), 'Email')
  // Staff, who only prepare, see Finish here.
  await user.click(screen.getByRole('button', { name: /^(Next|Finish)$/ }))
  await atStep('declaration')
}

async function submitWith(user: ReturnType<typeof userEvent.setup>, result: HmrcVatSubmitResult, table: Record<string, Answer> = {}): Promise<ReturnType<typeof installBridge>> {
  const fake = bridge({ 'hmrcVat.submit': () => ok(result), ...table })
  renderDialog()
  await toDeclaration(user)
  await user.click(screen.getByRole('checkbox'))
  await user.click(screen.getByTestId('hmrc-vat-submit'))
  return fake
}

afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
  useReauthStore.setState({ pending: null })
  delete window.aeterna
})

describe('the VAT return dialog', () => {
  it('lists the periods by their dates and won’t let a period whose return may be with HMRC be chosen', async () => {
    bridge()
    renderDialog()
    await atStep('choose')
    expect(screen.getByText('VAT return for Alder Bakeries Ltd')).toBeTruthy()
    const blocked = screen.getByTestId(`hmrc-vat-return-period-${BLOCKED.periodEnd}`)
    expect((within(blocked).getByRole('radio') as HTMLInputElement).disabled).toBe(true)
    expect(within(blocked).getByText(/A return for this period may already be with HMRC; we’re checking\./)).toBeTruthy()
    expect((screen.getByRole('button', { name: 'Next' }) as HTMLButtonElement).disabled).toBe(true)
    // A period is named by its dates; no period key is shown.
    expect(dialog().textContent).not.toMatch(/#00|18A1/)
    expect(screen.getByText('HMRC sandbox: nothing filed here reaches HMRC’s live service')).toBeTruthy()
  })

  it('says why no return can be prepared when the record has no usable VAT number', async () => {
    bridge({ 'hmrcVat.returnForm': () => ok(form({ vatNumber: { usable: false, problem: 'The client’s record holds no VAT number.' } })) })
    renderDialog()
    await atStep('unavailable')
    expect(screen.getByTestId('hmrc-vat-return-unavailable').textContent).toBe('The client’s record holds no VAT number.')
  })

  it('works out boxes 3 and 5 as the boxes are typed and checks them before the review', async () => {
    const user = userEvent.setup()
    bridge()
    renderDialog(vi.fn(), PERIOD.obligationId)
    await atStep('choose')
    await user.click(screen.getByRole('button', { name: 'Next' }))
    await atStep('enter')
    await user.type(box('box1'), '1000')
    await user.type(box('box2'), '20')
    expect(box('box3').textContent).toContain('1,020.00')
    await user.type(box('box4'), '250')
    expect(box('box5').textContent).toContain('770.00')
    expect(screen.getByTestId('hmrc-vat-direction').textContent).toContain('The client pays HMRC')
    // Box 6 is whole pounds: pence are refused, and the return stays on this step.
    await user.type(box('box6'), '5000.50')
    await user.click(screen.getByRole('button', { name: 'Next' }))
    expect(step()).toBe('enter')
    await user.clear(box('box6'))
    await user.type(box('box6'), '5000')
    for (const name of ['box7', 'box8', 'box9']) await user.type(box(name), '0')
    await user.click(screen.getByRole('button', { name: 'Next' }))
    await atStep('review')
    const review = screen.getByTestId('hmrc-vat-review')
    expect(within(review).getAllByText(/^Box \d$/)).toHaveLength(9)
    expect(screen.getByTestId('hmrc-vat-return-period').textContent).toContain('due')
  })

  it('needs the client’s approval before the declaration', async () => {
    const user = userEvent.setup()
    bridge()
    renderDialog(vi.fn(), PERIOD.obligationId)
    await atStep('choose')
    await user.click(screen.getByRole('button', { name: 'Next' }))
    await atStep('enter')
    await enterBoxes(user)
    await user.click(screen.getByRole('button', { name: 'Next' }))
    await atStep('review')
    await user.click(screen.getByRole('button', { name: 'Next' }))
    await atStep('approval')
    await user.click(screen.getByRole('button', { name: 'Next' }))
    expect(step()).toBe('approval')
    expect(screen.getByText('Enter the date the client approved these figures.')).toBeTruthy()
    expect(screen.getByText('Choose how the client approved the figures.')).toBeTruthy()
    fireEvent.change(screen.getByTestId('hmrc-vat-approved-on'), { target: { value: '2026-10-15' } })
    await user.selectOptions(screen.getByTestId('hmrc-vat-approval-method'), 'Email')
    await user.click(screen.getByRole('button', { name: 'Next' }))
    await atStep('declaration')
  })

  it('shows the declaration verbatim and enables Submit only once it is ticked', async () => {
    const user = userEvent.setup()
    const fake = bridge()
    renderDialog()
    await toDeclaration(user)
    expect(screen.getByTestId('hmrc-vat-declaration').textContent).toBe(DECLARATION)
    const submit = screen.getByTestId('hmrc-vat-submit') as HTMLButtonElement
    expect(submit.disabled).toBe(true)
    await user.click(screen.getByRole('checkbox'))
    expect(submit.disabled).toBe(false)
    await user.click(screen.getByRole('checkbox'))
    expect(submit.disabled).toBe(true)
    expect(callsTo(fake, 'hmrcVat.submit')).toEqual([])
  })

  it('lets staff prepare the return but not file it', async () => {
    const user = userEvent.setup()
    bridge({ 'hmrcVat.returnForm': () => ok(form({ canFile: false })) }, STAFF)
    renderDialog()
    await toDeclaration(user)
    expect(screen.getByTestId('hmrc-vat-prepare-only')).toBeTruthy()
    expect(screen.queryByTestId('hmrc-vat-submit')).toBeNull()
  })

  it('asks for the password, then sends, and can’t be closed while the return is on its way', async () => {
    const user = userEvent.setup()
    let answer: (v: unknown) => void = () => undefined
    const fake = bridge({
      'auth.session': () => ok({ reauthUntil: null }),
      'hmrcVat.submit': () => new Promise((resolve) => (answer = resolve))
    })
    renderDialog()
    await toDeclaration(user)
    await user.click(screen.getByRole('checkbox'))
    await user.click(screen.getByTestId('hmrc-vat-submit'))
    await atStep('confirm')
    expect(screen.getByText('Waiting for your password. The return is sent once it is confirmed.')).toBeTruthy()
    expect(screen.queryByRole('button', { name: 'Close' })).toBeNull()
    await waitFor(() => expect(useReauthStore.getState().pending).not.toBeNull())
    useReauthStore.getState().pending?.resolve(true)
    await atStep('submitting')
    expect(screen.getByText('Sending the return to HMRC…')).toBeTruthy()
    expect(screen.queryByRole('button', { name: 'Close' })).toBeNull()
    expect(callsTo(fake, 'hmrcVat.submit')).toEqual([
      {
        clientId: 1,
        obligationId: PERIOD.obligationId,
        connectionId: 7,
        boxes: BOXES,
        approval: { approvedOn: '2026-10-15', method: 'Email', documentId: null },
        declaration: { confirmed: true, version: 'agent-2026-1' }
      }
    ])
    answer(ok(accepted()))
    await atStep('receipt')
  })

  it('sends nothing when the password isn’t confirmed', async () => {
    const user = userEvent.setup()
    const fake = bridge({ 'auth.session': () => ok({ reauthUntil: null }), 'hmrcVat.submit': () => ok(accepted()) })
    renderDialog()
    await toDeclaration(user)
    await user.click(screen.getByRole('checkbox'))
    await user.click(screen.getByTestId('hmrc-vat-submit'))
    await waitFor(() => expect(useReauthStore.getState().pending).not.toBeNull())
    useReauthStore.getState().pending?.resolve(false)
    await atStep('declaration')
    expect(screen.getByTestId('hmrc-vat-return-error').textContent).toBe('The password wasn’t confirmed, so nothing was sent.')
    expect(callsTo(fake, 'hmrcVat.submit')).toEqual([])
  })

  it('shows HMRC’s receipt with how to pay, the charge reference and Pay now for box 5', async () => {
    const user = userEvent.setup()
    const fake = await submitWith(user, accepted(), { 'hmrcPay.start': () => ok({ journey: { id: 9, regime: 'Vat', amountPence: 75_000, status: 'InProgress', startedBy: null, startedAt: '2026-11-09T10:31:00.000Z', statusCheckedAt: null }, opened: true, message: 'HMRC’s page is open in your browser.' }) })
    await atStep('receipt')
    const receipt = screen.getByTestId('hmrc-vat-receipt')
    expect(within(receipt).getByText('Processed by HMRC')).toBeTruthy()
    expect(within(receipt).getByText('123456789012')).toBeTruthy()
    expect(within(receipt).getByText('XD002750002155')).toBeTruthy()
    // An amount reads once for a screen reader and once drawn, so the text holds it twice.
    expect(screen.getByTestId('hmrc-vat-how-to-pay').textContent).toMatch(/^Bank payment: the client pays HMRC £750\.00(£750\.00)? by the due date\.$/)
    expect(screen.getByText('The VAT return deadline is marked filed.')).toBeTruthy()
    expect(screen.getByText('The receipt is kept with the client’s documents.')).toBeTruthy()
    await user.click(await screen.findByTestId('hmrc-vat-receipt-pay-now'))
    await waitFor(() => expect(callsTo(fake, 'hmrcPay.start')).toEqual([{ clientId: 1, regime: 'Vat', amountPence: 75_000 }]))
    expect(await screen.findByText('HMRC’s payment page is open')).toBeTruthy()
    expect(screen.getByRole('button', { name: 'Done' })).toBeTruthy()
  })

  it('offers no Pay now when HMRC collects by Direct Debit', async () => {
    const user = userEvent.setup()
    await submitWith(user, accepted({ paymentIndicator: 'DD' }))
    await atStep('receipt')
    expect(screen.getByTestId('hmrc-vat-how-to-pay').textContent).toMatch(/^Direct Debit: HMRC collects £750\.00(£750\.00)? from the client’s account\. Nothing else to do\.$/)
    expect(screen.queryByTestId('hmrc-vat-receipt-pay-now')).toBeNull()
  })

  it.each([
    ['VAT_TOTAL_VALUE', 'Box 3 is not the total of boxes 1 and 2.', 'Correct the return and submit it again.', true],
    ['NOT_FINALISED', 'The return was not confirmed with the declaration.', 'Tick the declaration and submit again.', true],
    ['DUPLICATE_SUBMISSION', 'HMRC already holds a return for this VAT period.', 'Check the client’s filed returns; a return already accepted cannot be sent again.', false],
    ['RULE_INSOLVENT_TRADER', 'HMRC records this client as an insolvent trader.', 'The insolvency practitioner may now file; check with them.', false]
  ])('explains HMRC’s %s refusal as a sentence with what to do', async (code, sentence, next, canCorrect) => {
    const user = userEvent.setup()
    await submitWith(user, refused(code))
    await atStep('refused')
    const outcome = screen.getByTestId('hmrc-vat-outcome-refused')
    expect(outcome.getAttribute('data-code')).toBe(code)
    expect(screen.getByTestId('hmrc-vat-refusal-sentence').textContent).toBe(sentence)
    expect(screen.getByTestId('hmrc-vat-refusal-next').textContent).toBe(`What to do: ${next}`)
    expect(within(outcome).getByText(`HMRC’s code: ${code}`)).toBeTruthy()
    expect(!!screen.queryByRole('button', { name: 'Change the figures' })).toBe(canCorrect)
    if (canCorrect) {
      await user.click(screen.getByRole('button', { name: 'Change the figures' }))
      await atStep('enter')
    }
  })

  it('shows the figures HMRC holds for a duplicate when it gave them', async () => {
    const user = userEvent.setup()
    await submitWith(user, refused('DUPLICATE_SUBMISSION', 'HMRC already has the return for this period, and it was filed from here.', { ...BOXES, box1: 90_000 }))
    await atStep('refused')
    expect(screen.getByText('HMRC already has the return for this period, and it was filed from here.')).toBeTruthy()
    expect(within(screen.getByTestId('hmrc-vat-held-boxes')).getByText('£900.00')).toBeTruthy()
  })

  it('says it didn’t hear back from HMRC, sends nothing again, and can ask HMRC', async () => {
    const user = userEvent.setup()
    const fake = await submitWith(user, unknown, {
      'hmrcVat.checkReturn': () => ok({ hmrcStatus: 'open', settled: [], blocked: true, blockedMessage: BLOCKED.blockedMessage, graceEnds: BLOCKED.graceEnds, vat: {} })
    })
    await atStep('unknown')
    expect(screen.getByText('We didn’t hear back from HMRC. We’re checking whether the return arrived.')).toBeTruthy()
    await user.click(screen.getByRole('button', { name: 'Check with HMRC now' }))
    await waitFor(() => expect(callsTo(fake, 'hmrcVat.checkReturn')).toEqual([{ obligationId: PERIOD.obligationId, connectionId: 7 }]))
    expect(await screen.findByText('Still checking with HMRC')).toBeTruthy()
    expect(callsTo(fake, 'hmrcVat.submit')).toHaveLength(1)
  })

  it('starts a period from the draft kept for it, so a manager sees what a member of staff prepared', async () => {
    const user = userEvent.setup()
    const fake = bridge({ 'hmrcVat.returnForm': () => ok(form({ periods: [BLOCKED, { ...PERIOD, draft: draft() }] })) })
    renderDialog(vi.fn(), PERIOD.obligationId)
    await atStep('choose')
    await user.click(screen.getByRole('button', { name: 'Next' }))
    await atStep('enter')
    expect(box('box1').value).toContain('1,000')
    expect(box('box4').value).toContain('250')
    expect(box('box5').textContent).toContain('750.00')
    expect(box('box6').value).toBe('')
    expect(screen.getByTestId('hmrc-vat-draft-note').textContent).toMatch(/^Draft prepared by Sam Staff, saved .*2026.*\. It hasn’t been sent to HMRC\.$/)
    for (const [name, value] of [['box6', '5000'], ['box7', '1250'], ['box8', '0'], ['box9', '0']] as const) await user.type(box(name), value)
    await user.click(screen.getByRole('button', { name: 'Next' }))
    await atStep('review')
    await user.click(screen.getByRole('button', { name: 'Next' }))
    await atStep('approval')
    // The approval the draft holds is there too.
    expect((screen.getByTestId('hmrc-vat-approved-on') as HTMLInputElement).value).toBe('2026-10-15')
    expect((screen.getByTestId('hmrc-vat-approval-method') as HTMLSelectElement).value).toBe('Email')
    // Opening a draft and reading it saves nothing; finishing the boxes was saved before Review.
    expect(callsTo(fake, 'hmrcVat.saveDraft')).toEqual([{ clientId: 1, obligationId: PERIOD.obligationId, boxes: BOXES, approval: { approvedOn: '2026-10-15', method: 'Email', documentId: null } }])
  })

  it('saves the draft a moment after a box is left, half-entered as it is', async () => {
    const user = userEvent.setup()
    const fake = bridge()
    renderDialog(vi.fn(), PERIOD.obligationId)
    await atStep('choose')
    await user.click(screen.getByRole('button', { name: 'Next' }))
    await atStep('enter')
    expect(screen.queryByTestId('hmrc-vat-draft-note')).toBeNull()
    await user.type(box('box1'), '1000')
    expect(callsTo(fake, 'hmrcVat.saveDraft')).toEqual([])
    await user.tab()
    await waitFor(() => expect(callsTo(fake, 'hmrcVat.saveDraft')).toHaveLength(1), { timeout: 4000 })
    expect(callsTo(fake, 'hmrcVat.saveDraft')[0]).toEqual({
      clientId: 1,
      obligationId: PERIOD.obligationId,
      boxes: { box1: 100_000, box2: null, box3: null, box4: null, box5: null, box6: null, box7: null, box8: null, box9: null },
      approval: { approvedOn: null, method: null, documentId: null }
    })
    expect((await screen.findByTestId('hmrc-vat-draft-note')).textContent).toContain('Draft prepared by Sam Staff, saved')
    // Nothing more is saved until something changes.
    await user.tab()
    await new Promise((resolve) => setTimeout(resolve, 1300))
    expect(callsTo(fake, 'hmrcVat.saveDraft')).toHaveLength(1)
  })

  it('keeps what was typed and says why when the draft can’t be saved', async () => {
    const user = userEvent.setup()
    const fake = bridge({ 'hmrcVat.saveDraft': () => refuse('read_only', 'The practice’s licence has ended, so nothing can be changed.') })
    renderDialog(vi.fn(), PERIOD.obligationId)
    await atStep('choose')
    await user.click(screen.getByRole('button', { name: 'Next' }))
    await atStep('enter')
    await enterBoxes(user)
    await user.click(screen.getByRole('button', { name: 'Next' }))
    await atStep('review')
    await waitFor(() => expect(screen.getByTestId('hmrc-vat-draft-error').textContent).toBe('The draft wasn’t saved: The practice’s licence has ended, so nothing can be changed. What you entered is still here.'))
    expect(callsTo(fake, 'hmrcVat.saveDraft')).toHaveLength(1)
    expect(within(screen.getByTestId('hmrc-vat-review')).getAllByText('£1,000.00')).toHaveLength(2)
    await user.click(screen.getByRole('button', { name: 'Back' }))
    await atStep('enter')
    expect(box('box1').value).toContain('1,000')
    expect(box('box7').value).toContain('1,250')
    expect(screen.queryByTestId('hmrc-vat-draft-note')).toBeNull()
  })

  it('explains how to correct a return already sent (VAT Notice 700/45)', async () => {
    const user = userEvent.setup()
    bridge()
    renderDialog()
    await atStep('choose')
    await user.click(screen.getByRole('button', { name: 'Correcting a return already sent' }))
    await atStep('amend')
    expect(screen.getByTestId('hmrc-vat-amending').textContent).toContain('VAT Notice 700/45')
    await user.click(screen.getByRole('button', { name: 'Back' }))
    await atStep('choose')
  })
})

describe('Prepare VAT return… on the client’s HMRC tab', () => {
  const authorisation: HmrcClientAuthorisation = { environment: 'sandbox', clientId: 1, connections: [{ id: 7, arn: 'XARN1234567', status: 'connected' }], requests: [], relationships: [], connected: true, canDeauthorise: true }
  const clientVat: HmrcClientVat = {
    environment: 'sandbox',
    clientId: 1,
    vatNumber: { usable: true, problem: null },
    connected: true,
    feed: { stopped: false, why: null, since: null },
    obligations: [
      { id: 21, periodStart: PERIOD.periodStart, periodEnd: PERIOD.periodEnd, dueDate: PERIOD.dueDate, status: 'open', receivedOn: null, late: false, ended: true, goneSince: null, lastSeenAt: '2026-11-09T09:00:00.000Z' },
      { id: 19, periodStart: '2026-01-01' as CivilDate, periodEnd: '2026-03-31' as CivilDate, dueDate: '2026-05-07' as CivilDate, status: 'fulfilled', receivedOn: '2026-05-01' as CivilDate, late: false, ended: true, goneSince: null, lastSeenAt: '2026-11-09T09:00:00.000Z' }
    ],
    liabilities: [],
    payments: [],
    penalties: null,
    customerInfo: null,
    returns: [],
    canFile: true,
    canOverride: false
  }

  it('opens the dialog on the period it was pressed for, and closes back to the tab', async () => {
    const user = userEvent.setup()
    bridge({ 'clients.get': () => ok(client()), 'hmrcAgent.authorisation': () => ok(authorisation), 'hmrcVat.client': () => ok(clientVat), 'deadlines.forClient': () => ok({ today: '2026-11-09', open: [], recent: [] }) })
    renderWithApp(
      <>
        <ClientHmrcTab clientId={1} />
        <Toaster />
      </>
    )
    const row = await screen.findByTestId(`client-vat-period-${PERIOD.periodEnd}`)
    expect(screen.queryByTestId('client-vat-prepare-2026-03-31')).toBeNull()
    expect(screen.getByTestId('client-vat-penalties')).toBeTruthy()
    await user.click(within(row).getByRole('button', { name: 'Prepare VAT return…' }))
    await atStep('choose')
    expect((within(screen.getByTestId(`hmrc-vat-return-period-${PERIOD.periodEnd}`)).getByRole('radio') as HTMLInputElement).checked).toBe(true)
    await user.click(screen.getByRole('button', { name: 'Cancel' }))
    await waitFor(() => expect(screen.queryByTestId('hmrc-vat-return')).toBeNull())
    expect(screen.getByTestId('client-vat-prepare-return')).toBeTruthy()
  })
})

describe('the VAT section’s HMRC, stale and No VAT number states (P8.59h; 07 §30.2)', () => {
  const authorisation: HmrcClientAuthorisation = { environment: 'sandbox', clientId: 1, connections: [{ id: 7, arn: 'XARN1234567', status: 'connected' }], requests: [], relationships: [], connected: true, canDeauthorise: true }
  const base: HmrcClientVat = {
    environment: 'sandbox',
    clientId: 1,
    vatNumber: { usable: true, problem: null },
    connected: true,
    feed: { stopped: false, why: null, since: null },
    obligations: [{ id: 21, periodStart: PERIOD.periodStart, periodEnd: PERIOD.periodEnd, dueDate: PERIOD.dueDate, status: 'open', receivedOn: null, late: false, ended: true, goneSince: null, lastSeenAt: '2026-11-09T09:00:00.000Z' }],
    liabilities: [],
    payments: [],
    penalties: null,
    customerInfo: null,
    returns: [],
    canFile: true,
    canOverride: false
  }
  const show = async (vat: HmrcClientVat): Promise<HTMLElement> => {
    bridge({ 'clients.get': () => ok(client()), 'hmrcAgent.authorisation': () => ok(authorisation), 'hmrcVat.client': () => ok(vat), 'deadlines.forClient': () => ok({ today: '2026-11-09', open: [], recent: [] }) })
    renderWithApp(<ClientHmrcTab clientId={1} />)
    return screen.findByTestId('client-vat-obligations')
  }
  afterEach(() => useRouter.getState().reset())

  it('shows no stale banner while HMRC feeds the client', async () => {
    const card = await show(base)
    expect(within(card).queryByTestId('client-vat-stale')).toBeNull()
    expect(within(card).queryByRole('button', { name: 'Open the client’s record' })).toBeNull()
  })

  it('says HMRC, stale, why and since when, for a stopped feed', async () => {
    const card = await show({ ...base, feed: { stopped: true, why: 'HMRC’s feed of the deadlines is switched off in Settings → HMRC.', since: '2026-11-02' as CivilDate } })
    const banner = within(card).getByTestId('client-vat-stale')
    expect(banner.textContent).toContain('HMRC, stale since')
    expect(banner.textContent).toContain('switched off in Settings → HMRC')
    expect(banner.textContent).toMatch(/2 Nov/)
  })

  it('offers Open the client’s record for a missing VAT number, which opens the client file', async () => {
    const user = userEvent.setup()
    const card = await show({ ...base, vatNumber: { usable: false, problem: 'The client record has no VAT number.' } })
    expect(within(card).getByTestId('client-vat-no-number').textContent).toContain('no VAT number')
    await user.click(within(card).getByRole('button', { name: 'Open the client’s record' }))
    expect(useRouter.getState().location).toMatchObject({ id: 'clientFile', params: { clientId: 1 } })
  })
})

describe('Check with HMRC on the client’s VAT number', () => {
  const clientVat: HmrcClientVat = {
    environment: 'sandbox',
    clientId: 1,
    vatNumber: { usable: true, problem: null },
    connected: true,
    feed: { stopped: false, why: null, since: null },
    obligations: [],
    liabilities: [],
    payments: [],
    penalties: null,
    customerInfo: null,
    returns: [],
    canFile: true,
    canOverride: false
  }
  const deadlines = { today: '2026-11-09', open: [], recent: [] }
  const address = { lines: ['1 High Street', 'Leeds'], postcode: 'LS1 1AA', countryCode: 'GB' }
  const matched: HmrcVatNumberCheckResult = {
    outcome: 'match',
    name: 'ALDER BAKERIES LTD',
    address,
    processingDate: '2026-11-09T10:30:00.000Z',
    consultationNumber: 'Gxj-Ehs-uLm',
    comparison: { recordName: 'match', companiesHouseName: 'match', recordPostcode: 'match', companiesHousePostcode: 'unknown', nameMismatch: false, postcodeMismatch: false },
    issueId: null,
    message: 'HMRC’s name and postcode for this VAT number match the record.'
  }
  const mismatched: HmrcVatNumberCheckResult = {
    outcome: 'mismatch',
    name: 'BIRCH BREWING LTD',
    address: { ...address, postcode: 'M1 1AA' },
    processingDate: null,
    consultationNumber: null,
    comparison: { recordName: 'differs', companiesHouseName: 'differs', recordPostcode: 'differs', companiesHousePostcode: 'differs', nameMismatch: true, postcodeMismatch: true },
    issueId: 41,
    message: 'HMRC’s details for this VAT number differ from the record; it is listed under Issues.'
  }
  const notRegistered: HmrcVatNumberCheckResult = { outcome: 'not_registered', message: 'HMRC has no registration for that number.', issueId: 42 }

  function Section(): JSX.Element {
    return <VatNumberCheckView {...useClientVat(1)} />
  }

  function renderCheck(answer: HmrcVatNumberCheckResult, actor: Actor = PARTNER, vat: HmrcClientVat = clientVat): ReturnType<typeof bridge> {
    const b = bridge({ 'hmrcVat.client': () => ok(vat), 'deadlines.forClient': () => ok(deadlines), 'hmrcVat.checkNumber': () => ok(answer) }, actor)
    renderWithApp(<Section />)
    return b
  }

  const result = (): HTMLElement => screen.getByTestId('client-vat-check-result')

  it('shows HMRC’s name and postcode beside the record’s and Companies House’s when they match, with HMRC’s proof', async () => {
    const user = userEvent.setup()
    const b = renderCheck(matched)
    await user.click(await screen.findByRole('checkbox', { name: /With proof/ }))
    await user.click(screen.getByRole('button', { name: 'Check with HMRC' }))
    await waitFor(() => expect(result().getAttribute('data-outcome')).toBe('match'))
    expect(callsTo(b, 'hmrcVat.checkNumber')).toEqual([{ clientId: 1, withProof: true }])
    const name = screen.getByTestId('client-vat-check-name')
    expect(name.textContent).toContain('ALDER BAKERIES LTD')
    expect(name.textContent).toContain('Client record: Matches')
    expect(name.textContent).toContain('Companies House: Matches')
    const postcode = screen.getByTestId('client-vat-check-postcode')
    expect(postcode.textContent).toContain('LS1 1AA')
    expect(postcode.textContent).toContain('Companies House: Nothing to compare')
    expect(result().textContent).toContain('Matches the record')
    expect(screen.getByTestId('client-vat-check-proof').textContent).toContain('Gxj-Ehs-uLm')
  })

  it('says the details differ and that the mismatch is listed under Issues', async () => {
    const user = userEvent.setup()
    const b = renderCheck(mismatched, STAFF)
    await user.click(await screen.findByRole('button', { name: 'Check with HMRC' }))
    await waitFor(() => expect(result().getAttribute('data-outcome')).toBe('mismatch'))
    expect(callsTo(b, 'hmrcVat.checkNumber')).toEqual([{ clientId: 1, withProof: false }])
    expect(result().textContent).toContain('Differs from the record')
    expect(screen.getByTestId('client-vat-check-name').textContent).toContain('BIRCH BREWING LTD')
    expect(screen.getByTestId('client-vat-check-name').textContent).toContain('Client record: Differs')
    expect(screen.getByTestId('client-vat-check-postcode').textContent).toContain('Companies House: Differs')
    expect(result().textContent).toContain('listed under Issues')
    expect(screen.queryByTestId('client-vat-check-proof')).toBeNull()
  })

  it('gives the not-registered sentence, stating no cause, when HMRC has no registration for the number', async () => {
    const user = userEvent.setup()
    renderCheck(notRegistered)
    await user.click(await screen.findByRole('button', { name: 'Check with HMRC' }))
    await waitFor(() => expect(result().getAttribute('data-outcome')).toBe('not_registered'))
    expect(result().textContent).toContain('HMRC has no registration for that number.')
    expect(result().textContent).toContain('Not registered')
    expect(screen.queryByTestId('client-vat-check-name')).toBeNull()
  })

  it('says why the check couldn’t be made, and offers none without a usable VAT number', async () => {
    const user = userEvent.setup()
    bridge({ 'hmrcVat.client': () => ok(clientVat), 'deadlines.forClient': () => ok(deadlines) })
    renderWithApp(<Section />)
    await user.click(await screen.findByRole('button', { name: 'Check with HMRC' }))
    await waitFor(() => expect(screen.getByTestId('client-vat-check-error').textContent).toContain('isn’t answered in this test'))
    cleanup()
    renderCheck(matched, PARTNER, { ...clientVat, vatNumber: { usable: false, problem: 'The record has no VAT number.' } })
    expect((await screen.findByTestId('client-vat-number-check')).textContent).toContain('The record has no VAT number.')
    expect(screen.queryByRole('button', { name: 'Check with HMRC' })).toBeNull()
  })

  it('is on the client’s HMRC tab, in the VAT section, and shows HMRC’s answer there', async () => {
    const user = userEvent.setup()
    const authorisation: HmrcClientAuthorisation = { environment: 'sandbox', clientId: 1, connections: [{ id: 7, arn: 'XARN1234567', status: 'connected' }], requests: [], relationships: [], connected: true, canDeauthorise: true }
    const b = bridge({ 'clients.get': () => ok(client()), 'hmrcAgent.authorisation': () => ok(authorisation), 'hmrcVat.client': () => ok(clientVat), 'deadlines.forClient': () => ok(deadlines), 'hmrcVat.checkNumber': () => ok(mismatched) }, STAFF)
    renderWithApp(
      <>
        <ClientHmrcTab clientId={1} />
        <Toaster />
      </>
    )
    const section = await screen.findByTestId('client-vat')
    const card = await within(section).findByTestId('client-vat-number-check')
    await user.click(within(card).getByRole('button', { name: 'Check with HMRC' }))
    await waitFor(() => expect(within(card).getByTestId('client-vat-check-result').getAttribute('data-outcome')).toBe('mismatch'))
    expect(callsTo(b, 'hmrcVat.checkNumber')).toEqual([{ clientId: 1, withProof: false }])
    expect(within(card).getByTestId('client-vat-check-name').textContent).toContain('BIRCH BREWING LTD')
  })
})
