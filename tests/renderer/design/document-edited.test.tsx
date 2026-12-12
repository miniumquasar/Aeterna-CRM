// @vitest-environment jsdom
/**
 * P9.73q (M-097): the dot in the window's close button on a Mac.
 * useDocumentEdited(dirty) asks `system.documentEdited` for the dot when a
 * screen's unsaved state turns true, and takes it away when it turns false
 * or the screen goes; the VAT return dialog passes its unsaved state. Off a
 * Mac (win32, linux, or before the platform is set) the hook never calls the
 * channel, so the Windows app is exactly as it was.
 * Made-up data only.
 */
import { afterEach, describe, expect, it, vi } from 'vitest'
import { cleanup, renderHook, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import type { CivilDate } from '@shared/domain/dates'
import type { HmrcVatReturnForm } from '@shared/contracts/hmrc'
import { useDocumentEdited } from '@renderer/lib/useDocumentEdited'
import { VatReturnDialog } from '@renderer/screens/hmrc/vat/VatReturnDialog'
import { callsTo, installBridge, ok, PARTNER, renderWithApp, type FakeBridge } from '../clients/kit'

type Platform = 'darwin' | 'win32' | 'linux' | undefined
const OFF_A_MAC: Platform[] = ['win32', 'linux', undefined]

function setPlatform(platform: Platform): void {
  if (platform) document.documentElement.dataset.platform = platform
  else delete document.documentElement.dataset.platform
}

const edits = (bridge: FakeBridge): unknown[] => callsTo(bridge, 'system.documentEdited')

afterEach(() => {
  cleanup()
  setPlatform(undefined)
})

describe('useDocumentEdited (P9.73q)', () => {
  it('on a Mac asks for the dot when there are unsaved changes, and takes it away when they go', async () => {
    setPlatform('darwin')
    const bridge = installBridge({ 'system.documentEdited': (req) => ok(req) })
    const hook = renderHook(({ dirty }) => useDocumentEdited(dirty), { initialProps: { dirty: false } })
    expect(edits(bridge)).toEqual([])
    hook.rerender({ dirty: true })
    await waitFor(() => expect(edits(bridge)).toEqual([{ edited: true }]))
    // The same state again asks nothing.
    hook.rerender({ dirty: true })
    hook.rerender({ dirty: false })
    await waitFor(() => expect(edits(bridge)).toEqual([{ edited: true }, { edited: false }]))
  })

  it('on a Mac takes the dot away when the screen goes', async () => {
    setPlatform('darwin')
    const bridge = installBridge({ 'system.documentEdited': (req) => ok(req) })
    const hook = renderHook(() => useDocumentEdited(true))
    await waitFor(() => expect(edits(bridge)).toEqual([{ edited: true }]))
    hook.unmount()
    await waitFor(() => expect(edits(bridge)).toEqual([{ edited: true }, { edited: false }]))
  })

  it.each(OFF_A_MAC)('with data-platform %s never calls the channel', async (platform) => {
    setPlatform(platform)
    const bridge = installBridge({})
    const hook = renderHook(({ dirty }) => useDocumentEdited(dirty), { initialProps: { dirty: true } })
    hook.rerender({ dirty: false })
    hook.rerender({ dirty: true })
    hook.unmount()
    await Promise.resolve()
    expect(bridge.calls).toEqual([])
  })
})

// ── The VAT return dialog ────────────────────────────────────────────────────

const PERIOD = { obligationId: 21, periodStart: '2026-07-01' as CivilDate, periodEnd: '2026-09-30' as CivilDate, dueDate: '2026-11-07' as CivilDate, blocked: false, blockedMessage: null, graceEnds: null }

function form(): HmrcVatReturnForm {
  return {
    environment: 'sandbox',
    clientId: 1,
    clientName: 'Alder Bakeries Ltd',
    vatNumber: { usable: true, problem: null },
    periods: [PERIOD],
    connections: [{ id: 7, arn: 'XARN1234567', status: 'connected' }],
    declaration: { text: 'I confirm that my client approved the information.', version: 'agent-2026-1' },
    canFile: true,
    canOverride: false
  }
}

function vatBridge(): FakeBridge {
  return installBridge({
    'auth.status': () => ok({ setupNeeded: false, setupComplete: true, signedIn: true, actor: PARTNER, firmName: 'Alder & Birch LLP' }),
    'auth.session': () => ok({ reauthUntil: '2099-01-01T00:00:00.000Z' }),
    'licence.status': () => ok({ readOnly: false, state: 'trial', holder: null }),
    'hmrcVat.returnForm': () => ok(form()),
    'documents.list': () => ok({ documents: [] }),
    'hmrcPay.journeys': () => ok({ environment: 'sandbox', clientId: 1, journeys: [], payNowLabel: 'Pay', pollScheduleMs: [] }),
    'system.documentEdited': (req) => ok(req)
  })
}

const step = (): string | null => screen.getByTestId('hmrc-vat-return').getAttribute('data-step')

/** Opens the dialog on PERIOD, types box 1, then closes it (unmounts). */
async function typeABox(): Promise<void> {
  const user = userEvent.setup()
  const app = renderWithApp(<VatReturnDialog clientId={1} obligationId={PERIOD.obligationId} onClose={vi.fn()} />)
  await waitFor(() => expect(step()).toBe('choose'))
  await user.click(screen.getByRole('button', { name: 'Next' }))
  await waitFor(() => expect(step()).toBe('enter'))
  await user.type(screen.getByTestId('hmrc-vat-box1'), '1000')
  app.unmount()
}

describe('the VAT return passes its unsaved state (P9.73q)', () => {
  it('on a Mac, a typed box shows the dot, and closing the dialog takes it away', async () => {
    setPlatform('darwin')
    const bridge = vatBridge()
    await typeABox()
    await waitFor(() => expect(edits(bridge)).toEqual([{ edited: true }, { edited: false }]))
  })

  it.each(OFF_A_MAC)('with data-platform %s, typing a box calls nothing new', async (platform) => {
    setPlatform(platform)
    const bridge = vatBridge()
    await typeABox()
    await Promise.resolve()
    expect(edits(bridge)).toEqual([])
  })
})
