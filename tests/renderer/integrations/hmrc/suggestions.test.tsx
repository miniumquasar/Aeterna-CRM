// @vitest-environment jsdom
/**
 * The client file's HMRC suggestions and identity confirmation, drawn from
 * props (07 §30.2, §27.1, §27.3; C10.12c): each previewed change with its
 * apply action, held back until the identity is confirmed, and the business
 * HMRC returns with This is the client. The presenters are visual only, so
 * they are rendered straight from the answers of `hmrcSync.suggestions` and
 * `hmrcSync.identity`. Made-up data only, and never a call to HMRC.
 */
import { afterEach, describe, expect, it, vi } from 'vitest'
import { cleanup, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import type { HmrcClientIdentity, HmrcClientSuggestions, HmrcSuggestionInfo } from '@shared/contracts/hmrc'
import { IdentityView } from '@renderer/screens/hmrc/client/IdentityView'
import { SuggestionsView } from '@renderer/screens/hmrc/client/SuggestionsView'
import { installBridge, renderWithApp } from '../../clients/kit'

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
