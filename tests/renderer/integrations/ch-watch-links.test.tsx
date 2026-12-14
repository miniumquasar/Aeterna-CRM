// @vitest-environment jsdom
/**
 * The ways from Settings → Companies House to the watch screen (C2.6, 07
 * §16.2, entry points): the Not found tile opens the watch on its Not found
 * tab, the Red flags tile and See the red flags open it on Red flags, its
 * default, and staff, below the route's minimum role, see no way there.
 * Made-up data only, and never a call to Companies House.
 */
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { act, cleanup, fireEvent, screen, waitFor } from '@testing-library/react'
import type { ChSettings, ChWatchStatus } from '@shared/contracts/integrations'
import CompaniesHouseSection from '@renderer/screens/settings/CompaniesHouseSection'
import { useRouter } from '@renderer/stores/router'
import { callsTo, installBridge, ok, renderWithApp, type FakeBridge } from '../clients/kit'

const STATUS: ChWatchStatus = {
  tone: 'attention',
  text: 'Checked 42 client companies; 3 changes found; 2 not found.',
  apiKey: true,
  dailyCheck: true,
  running: null,
  lastRun: { finishedAt: '2026-11-02T06:10:00.000Z', checked: 42, changes: 3, problems: 0, clientsUpdated: 0, notFound: 2, stoppedBecause: null },
  companies: 42,
  notFound: 2,
  redFlags: 1,
  stream: { on: false, key: false, connected: 0, streams: [], problem: null }
}

const SETTINGS: ChSettings = { apiKey: { set: true, hint: '…abcd' }, dailyCheck: true, streaming: { enabled: false, key: { set: false, hint: null }, streams: [] }, canChange: true }

const STAFF = { id: 3, username: 'sam.staff', name: 'Sam Staff', role: 'staff' as const }

function install(actor?: typeof STAFF): FakeBridge {
  return installBridge({
    ...(actor ? { 'auth.status': () => ok({ setupNeeded: false, setupComplete: true, signedIn: true, actor, firmName: 'Alder & Birch LLP' }) } : {}),
    'companiesHouse.settings': () => ok(actor ? { ...SETTINGS, canChange: false } : SETTINGS),
    'companiesHouse.status': () => ok(STATUS),
    'licence.status': () => ok({ readOnly: false })
  })
}

const location = (): { id: string; params: Record<string, unknown> } => useRouter.getState().location

beforeEach(() => act(() => useRouter.getState().reset({ id: 'settings', params: {} })))
afterEach(() => cleanup())

describe('the ways from Settings → Companies House to the watch screen', () => {
  it('the Not found tile opens the watch on its Not found tab', async () => {
    install()
    renderWithApp(<CompaniesHouseSection />)
    fireEvent.click(await screen.findByTestId('ch-tile-not-found'))
    expect(location()).toEqual({ id: 'companiesHouseWatch', params: { tab: 'notFound' } })
  })

  it('the Red flags tile opens the watch on Red flags', async () => {
    install()
    renderWithApp(<CompaniesHouseSection />)
    fireEvent.click(await screen.findByTestId('ch-tile-red-flags'))
    expect(location()).toEqual({ id: 'companiesHouseWatch', params: {} })
  })

  it('See the red flags opens the watch on Red flags', async () => {
    install()
    renderWithApp(<CompaniesHouseSection />)
    fireEvent.click(await screen.findByTestId('ch-see-red-flags'))
    expect(location()).toEqual({ id: 'companiesHouseWatch', params: {} })
  })

  it('staff see the figures but no way to the watch', async () => {
    const bridge = install(STAFF)
    renderWithApp(<CompaniesHouseSection />)
    await screen.findByTestId('ch-status-text')
    // Wait until who is signed in has been read, so no link is missing only because the actor isn't known yet.
    await waitFor(() => expect(callsTo(bridge, 'auth.status').length).toBeGreaterThan(0))
    await act(async () => undefined)
    expect(screen.queryByTestId('ch-tile-not-found')).toBeNull()
    expect(screen.queryByTestId('ch-tile-red-flags')).toBeNull()
    expect(screen.queryByTestId('ch-see-red-flags')).toBeNull()
    expect(screen.getByText('2')).toBeTruthy()
    expect(location().id).toBe('settings')
  })
})
