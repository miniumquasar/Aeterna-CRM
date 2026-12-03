// @vitest-environment jsdom
/**
 * The first-run wizard's Vault step asks about the practice's switch for
 * storing HMRC and GOV.UK sign-ins (P6.21; 07 §17.2 option (b); OD-28 (b),
 * on by default): the switch and notice of Settings → Vault, the default,
 * a change, and the save when the step continues, after the question
 * Settings → Vault asks. The fake main process keeps the switch as the real
 * one does, with who set it and when. Made-up data only.
 */
import { afterEach, describe, expect, it } from 'vitest'
import { cleanup, screen, waitFor } from '@testing-library/react'
import userEvent, { type UserEvent } from '@testing-library/user-event'
import type { VaultStatus } from '@shared/contracts/references'
import { GOVERNMENT_SIGN_IN_NOTICE } from '@shared/domain/reference-types'
import { Toaster } from '@renderer/components/layout/Toaster'
import VaultStep from '@renderer/screens/setup/VaultStep'
import { PARTNER, callsTo, installBridge, ok, refuse, renderWithApp, type Answer, type FakeBridge } from '../clients/kit'

const SWITCH = 'Store HMRC and GOV.UK sign-in details for this practice'
const ALLOW = 'Allow HMRC and GOV.UK sign-in details to be stored for this practice?'
const STOP = 'Stop storing new HMRC and GOV.UK sign-in details?'

/** A vault just set up on a new installation, its sheet already printed: nobody has set the switch. */
function vault(over: Partial<VaultStatus> = {}): VaultStatus {
  return {
    setUp: true,
    unlocked: true,
    locksAt: '2026-11-23T10:15:00.000Z',
    keyVersion: 1,
    governmentSignIn: { allowed: false, changedBy: null, changedAt: null },
    sheet: { availableUntil: null, last: { at: '2026-11-23T10:01:00.000Z', by: 'Pat Partner', method: 'print', keyVersion: 1 }, outOfDate: false },
    pausedUntil: null,
    counts: { logins: 0, clientsWithPermission: 0, toFollowUp: 0 },
    can: { manage: true, setUp: false, administer: true },
    ...over
  }
}

const SET_BY_PAT = { changedBy: 'Pat Partner', changedAt: '2026-11-23T10:02:00.000Z' }

/** The step on a practice whose vault starts as given; `save` answers the switch's channel in place of the fake's own. */
function openStep(start: VaultStatus, save?: Answer): { bridge: FakeBridge; user: UserEvent; went: () => number } {
  let status = start
  let went = 0
  const bridge = installBridge({
    'vault.status': () => ok(status),
    'vault.setGovernmentSignIn':
      save ??
      ((req) => {
        status = { ...status, governmentSignIn: { allowed: (req as { allowed: boolean }).allowed, ...SET_BY_PAT } }
        return ok(status)
      })
  })
  renderWithApp(
    <>
      <VaultStep
        status={{ setupNeeded: false, setupComplete: false, signedIn: true, actor: PARTNER, firmName: 'Alder & Birch LLP' }}
        draft={{ firmName: 'Alder & Birch LLP' }}
        updateDraft={() => undefined}
        next={() => void (went += 1)}
        back={() => undefined}
        isFirst={false}
      />
      <Toaster />
    </>
  )
  return { bridge, user: userEvent.setup(), went: () => went }
}

const theSwitch = (): Promise<HTMLElement> => screen.findByRole('switch', { name: SWITCH })
const saved = (bridge: FakeBridge): unknown[] => callsTo(bridge, 'vault.setGovernmentSignIn')

afterEach(() => {
  cleanup()
  delete window.aeterna
})

describe('the Vault step’s switch for storing government sign-ins (P6.21)', () => {
  it('asks once the vault is set up, on by default, with the notice Settings → Vault shows', async () => {
    const { bridge } = openStep(vault())
    expect((await theSwitch()).getAttribute('aria-checked')).toBe('true')
    expect(screen.getByText(GOVERNMENT_SIGN_IN_NOTICE)).toBeTruthy()
    expect(screen.getByText('Your answer is saved when you continue, under your name. It can be changed later in Settings → Vault.')).toBeTruthy()
    // Nothing is saved by showing the default.
    expect(saved(bridge)).toEqual([])
  })

  it('doesn’t ask before the vault is set up', async () => {
    const { bridge, user, went } = openStep(vault({ setUp: false, unlocked: false, locksAt: null, keyVersion: 0, sheet: { availableUntil: null, last: null, outOfDate: false }, can: { manage: true, setUp: true, administer: true } }))
    await screen.findByTestId('vault-new-passphrase')
    expect(screen.queryByRole('switch')).toBeNull()
    await user.click(screen.getByRole('button', { name: 'Skip for now' }))
    expect(went()).toBe(1)
    expect(saved(bridge)).toEqual([])
  })

  it('saves the default when the step continues, after the question Settings → Vault asks', async () => {
    const { bridge, user, went } = openStep(vault())
    await user.click(await screen.findByRole('button', { name: 'Continue' }))
    expect(await screen.findByText(ALLOW)).toBeTruthy()
    expect(screen.getByText('Client sign-ins will still need the client’s permission on record, and every reveal is logged with whether the client was present.')).toBeTruthy()
    expect(saved(bridge)).toEqual([])
    expect(went()).toBe(0)
    await user.click(screen.getByRole('button', { name: 'Allow them' }))
    await waitFor(() => expect(went()).toBe(1))
    expect(saved(bridge)).toEqual([{ allowed: true }])
    expect(await screen.findByText('Government sign-ins can now be stored')).toBeTruthy()
  })

  it('saves a change to off as the partner’s answer, with nothing to confirm on a new installation', async () => {
    const { bridge, user, went } = openStep(vault())
    await user.click(await theSwitch())
    expect((await theSwitch()).getAttribute('aria-checked')).toBe('false')
    // Changing the answer saves nothing until the step continues.
    expect(saved(bridge)).toEqual([])
    await user.click(screen.getByRole('button', { name: 'Continue' }))
    await waitFor(() => expect(went()).toBe(1))
    expect(saved(bridge)).toEqual([{ allowed: false }])
    expect(screen.queryByText(ALLOW)).toBeNull()
    expect(screen.queryByText(STOP)).toBeNull()
  })

  it('shows the answer on record, and saves nothing more while it stands', async () => {
    const { bridge, user, went } = openStep(vault({ governmentSignIn: { allowed: false, ...SET_BY_PAT } }))
    expect((await theSwitch()).getAttribute('aria-checked')).toBe('false')
    expect(screen.getByText(/^Switched off by Pat Partner, /)).toBeTruthy()
    await user.click(screen.getByRole('button', { name: 'Continue' }))
    await waitFor(() => expect(went()).toBe(1))
    expect(saved(bridge)).toEqual([])
  })

  it('asks before switching off what a partner switched on, and stays on the step when the answer is no', async () => {
    const { bridge, user, went } = openStep(vault({ governmentSignIn: { allowed: true, ...SET_BY_PAT } }))
    expect((await theSwitch()).getAttribute('aria-checked')).toBe('true')
    await user.click(await theSwitch())
    await user.click(screen.getByRole('button', { name: 'Continue' }))
    expect(await screen.findByText(STOP)).toBeTruthy()
    await user.click(screen.getByRole('button', { name: 'Cancel' }))
    await waitFor(() => expect(screen.queryByText(STOP)).toBeNull())
    expect(went()).toBe(0)
    expect(saved(bridge)).toEqual([])

    await user.click(screen.getByRole('button', { name: 'Continue' }))
    await user.click(await screen.findByRole('button', { name: 'Stop storing them' }))
    await waitFor(() => expect(went()).toBe(1))
    expect(saved(bridge)).toEqual([{ allowed: false }])
    expect(await screen.findByText('New government sign-ins are no longer stored')).toBeTruthy()
  })

  it('stays on the step and says why when the switch can’t be changed, and still lets the partner carry on with it off', async () => {
    const { bridge, user, went } = openStep(vault(), () => refuse('forbidden', 'Only a partner can change whether government sign-ins are stored.'))
    await user.click(await screen.findByRole('button', { name: 'Continue' }))
    await user.click(await screen.findByRole('button', { name: 'Allow them' }))
    expect(await screen.findByText('The switch wasn’t changed')).toBeTruthy()
    expect(screen.getByText('Only a partner can change whether government sign-ins are stored.')).toBeTruthy()
    expect(went()).toBe(0)

    // The switch can be used again once the refused save has settled.
    await waitFor(() => expect((screen.getByRole('switch', { name: SWITCH }) as HTMLButtonElement).disabled).toBe(false))
    await user.click(await theSwitch())
    await user.click(screen.getByRole('button', { name: 'Continue' }))
    await waitFor(() => expect(went()).toBe(1))
    expect(saved(bridge)).toEqual([{ allowed: true }, { allowed: false }])
  })
})
