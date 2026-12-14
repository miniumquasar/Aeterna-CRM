// @vitest-environment jsdom
/**
 * The client file's HMRC suggestions and identity confirmation, drawn from
 * props (07 §30.2, §27.1, §27.3; C10.12c): each previewed change with its
 * apply action, held back until the identity is confirmed, and the business
 * HMRC returns with This is the client. The presenters are visual only, so
 * they are rendered straight from the answers of `hmrcSync.suggestions` and
 * `hmrcSync.identity`. useHmrcIdentity (C10.12) is driven over a fake
 * bridge: each read's states, confirming then applying, a refused apply and
 * the shared VAT number's choice. Made-up data only, and never a call to HMRC.
 */
import { afterEach, describe, expect, it, vi } from 'vitest'
import { cleanup, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import type { HmrcClientIdentity, HmrcClientSuggestions, HmrcSuggestionInfo } from '@shared/contracts/hmrc'
import { IdentityView } from '@renderer/screens/hmrc/client/IdentityView'
import { SuggestionsView } from '@renderer/screens/hmrc/client/SuggestionsView'
import { useHmrcIdentity } from '@renderer/screens/hmrc/client/useHmrcIdentity'
import { Toaster } from '@renderer/components/layout/Toaster'
import { callsTo, installBridge, ok, refuse, renderWithApp, type Answer } from '../../clients/kit'

const STAGGER: HmrcSuggestionInfo = {
  id: 'vatStagger',
  label: 'VAT periods',
  kind: 'change',
  problem: 'vat_stagger_conflict',
  from: 'Stagger 2 (periods ending May, Aug, Nov, Feb)',
  to: 'Stagger 1 (periods ending Apr, Jul, Oct, Jan)',
  message: 'HMRC’s VAT periods end in April, July, October and January.',
  action: 'Set VAT periods to stagger 1',
  value: 1,
  reminder: null
}

const FLAT_RATE: HmrcSuggestionInfo = {
  id: 'vatScheme',
  label: 'VAT scheme',
  kind: 'fill',
  problem: null,
  from: null,
  to: 'Flat Rate Scheme',
  message: 'HMRC shows the client on the Flat Rate Scheme.',
  action: 'Set the VAT scheme to Flat Rate',
  value: 'flat_rate',
  reminder: 'In the first year of VAT registration the flat rate is 1% lower.'
}

const SERVICE_FLAG: HmrcSuggestionInfo = {
  id: 'mtdIncomeTax',
  label: 'Income Tax (Making Tax Digital)',
  kind: 'flag',
  problem: null,
  from: null,
  to: null,
  message: 'HMRC has no Income Tax status for this client this year.',
  action: null,
  value: null,
  reminder: null
}

function suggestions(over: Partial<HmrcClientSuggestions> = {}): HmrcClientSuggestions {
  return { environment: 'sandbox', clientId: 1, identityConfirmed: true, suggestions: [STAGGER, FLAT_RATE, SERVICE_FLAG], ...over }
}

function identity(over: Partial<HmrcClientIdentity> = {}): HmrcClientIdentity {
  return {
    environment: 'sandbox',
    clientId: 1,
    clientName: 'Alder Bakeries Ltd (ALD001)',
    hmrcBusinessName: 'ALDER BAKERIES LIMITED',
    seenAt: '2026-11-09T10:00:00.000Z',
    namesMatch: true,
    confirmed: false,
    confirmedAt: null,
    canConfirm: true,
    reason: null,
    ...over
  }
}

afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
})

describe('SuggestionsView', () => {
  it('lists each previewed change with its apply action, and applies the one chosen', async () => {
    installBridge({})
    const onApply = vi.fn()
    renderWithApp(<SuggestionsView state="ready" suggestions={suggestions()} applying={null} onApply={onApply} />)
    const stagger = screen.getByTestId('client-hmrc-suggestion-vatStagger')
    expect(within(stagger).getByText('VAT periods')).toBeTruthy()
    expect(within(stagger).getByText('Differs from the record')).toBeTruthy()
    expect(within(stagger).getByText('Stagger 2 (periods ending May, Aug, Nov, Feb)')).toBeTruthy()
    expect(within(stagger).getByText('Stagger 1 (periods ending Apr, Jul, Oct, Jan)')).toBeTruthy()
    const scheme = screen.getByTestId('client-hmrc-suggestion-vatScheme')
    expect(within(scheme).getByText('Blank')).toBeTruthy()
    expect(screen.getByTestId('client-hmrc-suggestion-vatScheme-reminder').textContent).toContain('1% lower')
    // A flag has nothing to apply.
    expect(within(screen.getByTestId('client-hmrc-suggestion-mtdIncomeTax')).queryByRole('button')).toBeNull()
    expect(screen.queryByTestId('client-hmrc-suggestions-locked')).toBeNull()

    await userEvent.click(within(stagger).getByRole('button', { name: 'Set VAT periods to stagger 1' }))
    expect(onApply).toHaveBeenCalledWith(STAGGER)
  })

  it('holds every apply back until the identity is confirmed', async () => {
    installBridge({})
    const onApply = vi.fn()
    renderWithApp(<SuggestionsView state="ready" suggestions={suggestions({ identityConfirmed: false })} applying={null} onApply={onApply} />)
    expect(screen.getByTestId('client-hmrc-suggestions-locked').textContent).toContain('confirms the business HMRC returns')
    const button = screen.getByRole('button', { name: 'Set VAT periods to stagger 1' }) as HTMLButtonElement
    expect(button.disabled).toBe(true)
    await userEvent.click(button)
    expect(onApply).not.toHaveBeenCalled()
  })

  it('says when there is nothing to suggest, and draws loading and a load problem', () => {
    installBridge({})
    const { rerender } = renderWithApp(<SuggestionsView state="ready" suggestions={suggestions({ suggestions: [] })} applying={null} onApply={vi.fn()} />)
    expect(screen.getByText('Nothing to suggest')).toBeTruthy()
    rerender(<SuggestionsView state="loading" />)
    expect(screen.getByText('Reading what HMRC’s record suggests…')).toBeTruthy()
    rerender(<SuggestionsView state="error" error={new Error('boom')} retry={vi.fn()} retrying={false} />)
    expect(screen.getByText('What HMRC’s record suggests couldn’t be read')).toBeTruthy()
  })
})

describe('IdentityView', () => {
  it('shows the business HMRC returns beside the record, and confirms it with the name shown', async () => {
    installBridge({})
    const onConfirm = vi.fn()
    renderWithApp(<IdentityView state="ready" identity={identity({ namesMatch: false })} confirming={false} onConfirm={onConfirm} />)
    expect(screen.getByTestId('client-hmrc-identity-client').textContent).toBe('Alder Bakeries Ltd (ALD001)')
    const hmrc = screen.getByTestId('client-hmrc-identity-hmrc')
    expect(within(hmrc).getByText('ALDER BAKERIES LIMITED')).toBeTruthy()
    expect(within(hmrc).getByText('The names differ')).toBeTruthy()
    await userEvent.click(screen.getByRole('button', { name: 'This is the client' }))
    expect(onConfirm).toHaveBeenCalledWith('ALDER BAKERIES LIMITED')
  })

  it('tells staff why they can’t confirm, and shows a confirmed identity without the action', () => {
    installBridge({})
    const { rerender } = renderWithApp(
      <IdentityView state="ready" identity={identity({ canConfirm: false, reason: 'A manager or partner confirms the client’s identity.' })} confirming={false} onConfirm={vi.fn()} />
    )
    expect(screen.queryByRole('button', { name: 'This is the client' })).toBeNull()
    expect(screen.getByTestId('client-hmrc-identity-reason').textContent).toBe('A manager or partner confirms the client’s identity.')
    rerender(<IdentityView state="ready" identity={identity({ confirmed: true, confirmedAt: '2026-11-09T11:00:00.000Z' })} confirming={false} onConfirm={vi.fn()} />)
    expect(screen.getByTestId('client-hmrc-identity-confirmed').textContent).toContain('Confirmed as this client')
    expect(screen.queryByRole('button', { name: 'This is the client' })).toBeNull()
  })

  it('draws a nameless identity with its facts, warning, possible match and the recommended action’s button', async () => {
    installBridge({})
    const onConfirm = vi.fn()
    const onRecommended = vi.fn()
    const onOpenClient = vi.fn()
    const nameless = identity({
      hmrcBusinessName: null,
      namesMatch: false,
      shared: { clients: [{ id: 1, name: 'Alder Bakeries Ltd (ALD001)' }, { id: 4, name: 'Birch Holdings Ltd (BIR001)' }], filer: null, canChoose: true, reason: null },
      basis: 'facts',
      hmrcRegisteredOn: '2020-04-01',
      facts: [
        { id: 'name', label: 'Name', record: 'Alder Bakeries Ltd', hmrc: null, agreement: 'unknown' },
        { id: 'registrationDate', label: 'Registration date', record: '1 June 2019', hmrc: '1 April 2020', agreement: 'differs' },
        { id: 'authorisation', label: 'Authorisation', record: null, hmrc: 'Authorised', agreement: 'match' }
      ],
      warning: 'HMRC’s VAT record gives no business name.',
      possibleMatches: [{ id: 4, name: 'Birch Holdings Ltd (BIR001)', shares: ['vatNumber'], sharesText: 'The same VAT number' }],
      otherPossibleMatches: 2,
      recommended: { action: 'checkWithHmrc', sentence: 'Check the VAT number with HMRC.' }
    })
    const draw = (id: HmrcClientIdentity): JSX.Element => <IdentityView state="ready" identity={id} confirming={false} onConfirm={onConfirm} acting={false} onRecommended={onRecommended} onOpenClient={onOpenClient} />
    // Drawn afresh each time: the buttons read the licence, which the app's providers give.
    const redraw = (id: HmrcClientIdentity): void => {
      cleanup()
      renderWithApp(draw(id))
    }
    redraw(nameless)
    expect(screen.queryByText('No business name from HMRC yet')).toBeNull()
    expect(within(screen.getByTestId('client-hmrc-identity-fact-name')).getByText('Not given by HMRC')).toBeTruthy()
    expect(within(screen.getByTestId('client-hmrc-identity-fact-registrationDate')).getByText('Differs')).toBeTruthy()
    expect(within(screen.getByTestId('client-hmrc-identity-fact-authorisation')).getByText('Agrees')).toBeTruthy()
    expect(screen.getByRole('note').textContent).toBe('HMRC’s VAT record gives no business name.')
    expect(screen.getByTestId('client-hmrc-identity-matches-more').textContent).toContain('2 other clients')
    await userEvent.click(screen.getByRole('button', { name: 'Open Birch Holdings Ltd (BIR001)' }))
    expect(onOpenClient).toHaveBeenCalledWith(4)
    await userEvent.click(screen.getByRole('button', { name: 'Check with HMRC' }))
    expect(onRecommended).toHaveBeenLastCalledWith('checkWithHmrc')
    await userEvent.click(screen.getByRole('button', { name: 'This is the client' }))
    expect(onConfirm).toHaveBeenCalledWith(null)

    redraw({ ...nameless, recommended: { action: 'correctVatNumber', sentence: 'Correct the VAT number.' } })
    await userEvent.click(screen.getByRole('button', { name: 'Open the client’s details' }))
    expect(onRecommended).toHaveBeenLastCalledWith('correctVatNumber')
    redraw({ ...nameless, recommended: { action: 'chooseFiler', sentence: 'Choose the client that files for this VAT number.' } })
    await userEvent.click(screen.getByRole('button', { name: 'Choose the client that files' }))
    expect(onRecommended).toHaveBeenLastCalledWith('chooseFiler')

    // Once confirmed, a recommendation to confirm is no longer shown.
    redraw({ ...nameless, confirmed: true, confirmedAt: '2026-11-09T11:00:00.000Z', canConfirm: false, recommended: { action: 'confirm', sentence: 'Confirm that this is the client.' } })
    expect(screen.queryByTestId('client-hmrc-identity-recommended')).toBeNull()
    expect(screen.getByTestId('client-hmrc-identity-confirmed')).toBeTruthy()
  })

  it('says when HMRC has returned no business name yet, and draws loading and a load problem', () => {
    installBridge({})
    const { rerender } = renderWithApp(<IdentityView state="ready" identity={identity({ hmrcBusinessName: null, seenAt: null })} confirming={false} onConfirm={vi.fn()} />)
    expect(screen.getByText('No business name from HMRC yet')).toBeTruthy()
    expect(screen.queryByRole('button', { name: 'This is the client' })).toBeNull()
    rerender(<IdentityView state="loading" />)
    expect(screen.getByText('Reading the business HMRC returns…')).toBeTruthy()
    rerender(<IdentityView state="error" error={new Error('boom')} retry={vi.fn()} retrying={false} />)
    expect(screen.getByText('The business HMRC returns couldn’t be read')).toBeTruthy()
  })
})

/** Draws the hook as the client's HMRC tab will (P8.62e), with a button for the shared-VRN choice. */
function Harness({ clientId }: { clientId: number }): JSX.Element {
  const h = useHmrcIdentity(clientId)
  return (
    <>
      <IdentityView {...h.identity} />
      <SuggestionsView {...h.suggestions} />
      <button type="button" onClick={() => h.chooseVatFiler(2)}>
        Choose client 2
      </button>
      <Toaster />
    </>
  )
}

function hookBridge(table: Record<string, Answer>): ReturnType<typeof installBridge> {
  return installBridge({
    'licence.status': () => ok({ readOnly: false, state: 'trial', holder: null }),
    ...table
  })
}

/** An answer that waits until released, to see the loading state. */
function held(answer: unknown): { answer: Answer; release: () => void } {
  let release = (): void => undefined
  const gate = new Promise<void>((r) => {
    release = r
  })
  return { answer: async () => (await gate, answer), release }
}

describe('useHmrcIdentity', () => {
  it('draws each read loading, then ready', async () => {
    const id = held(ok(identity()))
    const sug = held(ok(suggestions()))
    hookBridge({ 'hmrcSync.identity': id.answer, 'hmrcSync.suggestions': sug.answer })
    renderWithApp(<Harness clientId={1} />)
    expect(screen.getByText('Reading the business HMRC returns…')).toBeTruthy()
    expect(screen.getByText('Reading what HMRC’s record suggests…')).toBeTruthy()
    id.release()
    sug.release()
    expect(await screen.findByTestId('client-hmrc-identity-hmrc')).toBeTruthy()
    expect(await screen.findByTestId('client-hmrc-suggestion-vatStagger')).toBeTruthy()
  })

  it('draws a read that fails with Try again, which reads it again', async () => {
    let identityCalls = 0
    let suggestionCalls = 0
    const bridge = hookBridge({
      'hmrcSync.identity': () => (++identityCalls === 1 ? refuse('unavailable', 'The record couldn’t be read.') : ok(identity())),
      'hmrcSync.suggestions': () => (++suggestionCalls === 1 ? refuse('unavailable', 'The record couldn’t be read.') : ok(suggestions()))
    })
    renderWithApp(<Harness clientId={1} />)
    expect(await screen.findByText('The business HMRC returns couldn’t be read')).toBeTruthy()
    expect(await screen.findByText('What HMRC’s record suggests couldn’t be read')).toBeTruthy()
    for (const retry of screen.getAllByRole('button', { name: /Try again/ })) await userEvent.click(retry)
    expect(await screen.findByTestId('client-hmrc-identity-hmrc')).toBeTruthy()
    expect(await screen.findByTestId('client-hmrc-suggestion-vatStagger')).toBeTruthy()
    expect(callsTo(bridge, 'hmrcSync.identity')).toEqual([{ clientId: 1 }, { clientId: 1 }])
    expect(callsTo(bridge, 'hmrcSync.suggestions')).toEqual([{ clientId: 1 }, { clientId: 1 }])
  })

  it('confirms the name shown, reads both again, then applies a suggestion with the value shown', async () => {
    let confirmed = false
    let list = [STAGGER, FLAT_RATE, SERVICE_FLAG]
    const bridge = hookBridge({
      'hmrcSync.identity': () => ok(identity({ confirmed, confirmedAt: confirmed ? '2026-11-09T11:00:00.000Z' : null })),
      'hmrcSync.suggestions': () => ok(suggestions({ identityConfirmed: confirmed, suggestions: list })),
      'hmrcSync.confirmIdentity': () => {
        confirmed = true
        return ok(identity({ confirmed: true, confirmedAt: '2026-11-09T11:00:00.000Z' }))
      },
      'hmrcSync.applySuggestion': () => {
        list = [FLAT_RATE, SERVICE_FLAG]
        return ok(suggestions({ identityConfirmed: true, suggestions: list }))
      },
      'clients.get': () => ok({})
    })
    renderWithApp(<Harness clientId={1} />)
    expect(await screen.findByTestId('client-hmrc-suggestions-locked')).toBeTruthy()
    expect((screen.getByRole('button', { name: 'Set VAT periods to stagger 1' }) as HTMLButtonElement).disabled).toBe(true)

    await userEvent.click(screen.getByRole('button', { name: 'This is the client' }))
    expect(await screen.findByTestId('client-hmrc-identity-confirmed')).toBeTruthy()
    expect(callsTo(bridge, 'hmrcSync.confirmIdentity')).toEqual([{ clientId: 1, businessName: 'ALDER BAKERIES LIMITED' }])
    await waitFor(() => expect(screen.queryByTestId('client-hmrc-suggestions-locked')).toBeNull())
    expect(callsTo(bridge, 'hmrcSync.identity').length).toBe(2)
    expect(callsTo(bridge, 'hmrcSync.suggestions').length).toBe(2)

    const suggestionReads = callsTo(bridge, 'hmrcSync.suggestions').length
    await userEvent.click(screen.getByRole('button', { name: 'Set VAT periods to stagger 1' }))
    await waitFor(() => expect(screen.queryByTestId('client-hmrc-suggestion-vatStagger')).toBeNull())
    expect(callsTo(bridge, 'hmrcSync.applySuggestion')).toEqual([{ clientId: 1, id: 'vatStagger', value: 1 }])
    // The answer is the new list: it is not read again.
    expect(callsTo(bridge, 'hmrcSync.suggestions').length).toBe(suggestionReads)
    expect(screen.getByTestId('client-hmrc-suggestion-vatScheme')).toBeTruthy()
    expect(await screen.findByText('Applied from HMRC')).toBeTruthy()
  })

  it('leaves the list as it was when an apply is refused, and says why', async () => {
    hookBridge({
      'hmrcSync.identity': () => ok(identity({ confirmed: true, confirmedAt: '2026-11-09T11:00:00.000Z' })),
      'hmrcSync.suggestions': () => ok(suggestions()),
      'hmrcSync.applySuggestion': () => refuse('conflict', 'HMRC’s record has changed since this was shown. Look at the suggestion again.')
    })
    renderWithApp(<Harness clientId={1} />)
    await userEvent.click(await screen.findByRole('button', { name: 'Set VAT periods to stagger 1' }))
    expect(await screen.findByText('The suggestion couldn’t be applied')).toBeTruthy()
    expect(screen.getByText('HMRC’s record has changed since this was shown. Look at the suggestion again.')).toBeTruthy()
    expect(screen.getByTestId('client-hmrc-suggestion-vatStagger')).toBeTruthy()
    expect((screen.getByRole('button', { name: 'Set VAT periods to stagger 1' }) as HTMLButtonElement).disabled).toBe(false)
  })

  it('says why a confirmation is refused, and leaves the identity unconfirmed', async () => {
    hookBridge({
      'hmrcSync.identity': () => ok(identity()),
      'hmrcSync.suggestions': () => ok(suggestions({ identityConfirmed: false })),
      'hmrcSync.confirmIdentity': () => refuse('conflict', 'HMRC now returns another business name. Look at it again before confirming.')
    })
    renderWithApp(<Harness clientId={1} />)
    await userEvent.click(await screen.findByRole('button', { name: 'This is the client' }))
    expect(await screen.findByText('HMRC now returns another business name. Look at it again before confirming.')).toBeTruthy()
    expect(screen.queryByTestId('client-hmrc-identity-confirmed')).toBeNull()
  })

  it('sends the shared VAT number’s choice for the client named, and says what main answers', async () => {
    const bridge = hookBridge({
      'hmrcSync.identity': () => ok(identity()),
      'hmrcSync.suggestions': () => ok(suggestions()),
      'hmrcSync.chooseVatFiler': () => ok({ filingClientId: 2, message: 'Birch Joinery Ltd (BIR001) now files for its VAT number.' })
    })
    renderWithApp(<Harness clientId={1} />)
    await screen.findByTestId('client-hmrc-identity-hmrc')
    await userEvent.click(screen.getByRole('button', { name: 'Choose client 2' }))
    expect(await screen.findByText('Birch Joinery Ltd (BIR001) now files for its VAT number.')).toBeTruthy()
    expect(callsTo(bridge, 'hmrcSync.chooseVatFiler')).toEqual([{ clientId: 2 }])
  })
})
