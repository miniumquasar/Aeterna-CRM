// @vitest-environment jsdom
/**
 * The setup wizard's Trial or licence step (start the trial, a PC whose
 * trial is used up offered only the key, a licensed PC carrying on) and the
 * Licence screen (the big date, whose licence it is, the history, and who
 * may enter keys).
 */
import { afterEach, describe, expect, it, vi } from 'vitest'
import { cleanup, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import type { AuthStatus } from '@shared/contracts/auth'
import type { LicenceKeys } from '@shared/contracts/licence'
import LicenceScreen from '@renderer/screens/licence/LicenceScreen'
import LicenceStep from '@renderer/screens/setup/LicenceStep'
import { callsTo, installBridge, licenceStatus, ok, renderWithApp } from './kit'

afterEach(() => {
  cleanup()
  delete window.aeterna
})

const auth: AuthStatus = { setupNeeded: false, setupComplete: false, signedIn: true, actor: { id: 1, username: 'pat', name: 'Pat Partner', role: 'partner' }, firmName: 'Test Practice LLP' }
const stepProps = (next = vi.fn()) => ({ status: auth, draft: { firmName: 'Test Practice LLP' }, updateDraft: () => undefined, next, back: () => undefined, isFirst: false })

const keys: LicenceKeys = {
  machineCode: 'ABCDE-FGHJK-MNPQ',
  canEnterKeys: true,
  keys: [
    {
      id: '0:2',
      serial: '000002',
      kind: 'term',
      firm: 'Alder & Birch LLP',
      term: '12 months',
      issuedOn: '2027-09-01',
      startsOn: '2027-10-02',
      validUntil: '2028-10-01',
      machineBound: false,
      standing: 'upcoming',
      note: null,
      enteredAt: '2027-09-01T10:00:00.000Z',
      enteredBy: 'Morgan Manager',
      development: false
    },
    {
      id: '0:1',
      serial: '000001',
      kind: 'term',
      firm: 'Alder & Birch LLP',
      term: '12 months',
      issuedOn: '2026-10-02',
      startsOn: '2026-10-02',
      validUntil: '2027-10-01',
      machineBound: false,
      standing: 'current',
      note: null,
      enteredAt: null,
      enteredBy: null,
      development: false
    }
  ]
}

describe('the wizard’s Trial or licence step', () => {
  it('starts the free trial, recording the choice, and moves on', async () => {
    const next = vi.fn()
    const bridge = installBridge({ 'licence.status': () => ok(licenceStatus()), 'licence.chooseTrial': () => ok(licenceStatus({ trialChosenAt: '2026-10-02T10:00:00Z' })) })
    renderWithApp(<LicenceStep {...stepProps(next)} />)
    expect(await screen.findByRole('radio', { name: /Start the 60-day free trial/ })).toBeTruthy()
    expect(screen.getByRole('button', { name: 'Skip for now' })).toBeTruthy()
    await userEvent.setup().click(screen.getByRole('button', { name: 'Start the free trial' }))
    await waitFor(() => expect(next).toHaveBeenCalledOnce())
    expect(callsTo(bridge, 'licence.chooseTrial')).toHaveLength(1)
  })

  it('offers only the key on a PC whose trial has been used, saying what that means', async () => {
    installBridge({ 'licence.status': () => ok(licenceStatus({ state: 'trial_expired', readOnly: true, daysRemaining: 0 })) })
    renderWithApp(<LicenceStep {...stepProps()} />)
    expect(await screen.findByText(/already been used, so AETERNA CRM is read-only/)).toBeTruthy()
    expect((screen.getByRole('radio', { name: /free trial/ }) as HTMLButtonElement).disabled || screen.getByRole('radio', { name: /free trial/ }).getAttribute('aria-disabled') === 'true').toBe(true)
    expect(screen.getByLabelText('Licence key')).toBeTruthy()
    expect(screen.queryByRole('button', { name: 'Start the free trial' })).toBeNull()
  })

  it('just carries on when a key is already entered', async () => {
    const next = vi.fn()
    installBridge({ 'licence.status': () => ok(licenceStatus({ state: 'licensed', licensedTo: 'Alder & Birch LLP', validUntil: '2027-10-01' })) })
    renderWithApp(<LicenceStep {...stepProps(next)} />)
    expect(await screen.findByText('Licensed to Alder & Birch LLP, until 1 Oct 2027')).toBeTruthy()
    await userEvent.setup().click(screen.getByRole('button', { name: 'Continue' }))
    expect(next).toHaveBeenCalledOnce()
  })
})

describe('the Licence screen', () => {
  it('shows the big date, whose licence it is, the keys on this PC and the machine code', async () => {
    installBridge({
      'licence.status': () => ok(licenceStatus({ state: 'licensed', licensedTo: 'Alder & Birch LLP', validUntil: '2028-10-01', daysRemaining: 400, periodDays: 731 })),
      'licence.keys': () => ok(keys)
    })
    renderWithApp(<LicenceScreen params={{}} />)
    expect((await screen.findByTestId('licence-valid-until')).textContent).toBe('1 October 2028')
    expect(screen.getByRole('heading', { level: 1, name: 'Licence' })).toBeTruthy()
    expect(screen.getByTestId('licence-holder').textContent).toBe('Alder & Birch LLP')
    expect(screen.getByRole('progressbar', { name: '400 days left of 731 days' })).toBeTruthy()
    const table = await screen.findByRole('table', { name: 'Licence keys entered on this PC' })
    expect(table.textContent).toContain('Starts later')
    expect(table.textContent).toContain('Morgan Manager')
    expect(table.textContent).toContain('Before this database')
    expect(screen.getByText('ABCDE-FGHJK-MNPQ')).toBeTruthy()
    expect(screen.getByLabelText('Licence key')).toBeTruthy()
    // No reminder, grace or read-only notice applies.
    expect(document.querySelector('[data-notice]')).toBeNull()
  })

  it('tells staff who enters keys, and shows notices only when they apply', async () => {
    installBridge(
      {
        'licence.status': () => ok(licenceStatus({ remind: true, daysRemaining: 6, clockWarning: true })),
        'licence.keys': () => ok({ ...keys, keys: [], canEnterKeys: false })
      },
      'staff'
    )
    renderWithApp(<LicenceScreen params={{}} />)
    expect(await screen.findByText(/A partner or manager enters licence keys/)).toBeTruthy()
    expect(screen.queryByLabelText('Licence key')).toBeNull()
    expect(screen.getByRole('heading', { name: 'The free trial ends in 6 days' })).toBeTruthy()
    expect(screen.getByRole('heading', { name: 'This PC’s clock is behind a date AETERNA CRM has already seen' })).toBeTruthy()
    expect(await screen.findByText('No keys entered on this PC yet')).toBeTruthy()
  })

  it('offers Try again when the licence can’t be read', async () => {
    installBridge({})
    renderWithApp(<LicenceScreen params={{}} />)
    expect(await screen.findByText('The licence couldn’t be read')).toBeTruthy()
    expect(screen.getByRole('button', { name: 'Try again' })).toBeTruthy()
  })
})
