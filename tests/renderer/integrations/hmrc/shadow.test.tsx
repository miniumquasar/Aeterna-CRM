// @vitest-environment jsdom
/**
 * Settings → HMRC → Sync's shadow mode, the feed and held changes with a fake
 * main process (07 §29.4, §30.1, §30.7): the partner's view (the feed setting
 * enabled only after the sign-off, the pilot, the ledger's sign-off, *Mark
 * explained*, Accept and Reject) and the manager's (the same figures, nothing
 * to decide). The view is drawn from its hook, as the HMRC section would draw
 * it. Made-up data only, and never a call to HMRC.
 */
import { afterEach, describe, expect, it } from 'vitest'
import { cleanup, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import type { HmrcHeldChanges, HmrcRejectedChangeInfo, HmrcShadowDiff, HmrcShadowDiffEntry, HmrcSyncStatus } from '@shared/contracts/hmrc'
import { Toaster } from '@renderer/components/layout/Toaster'
import { toast } from '@renderer/stores/toast'
import { ShadowView } from '@renderer/screens/hmrc/settings/ShadowView'
import { feedOptions, heldByClient, shadowByClient, useHmrcShadow } from '@renderer/screens/hmrc/settings/useHmrcShadow'
import { callsTo, installBridge, ok, refuse, renderWithApp, type Answer } from '../../clients/kit'

function Shadow(): JSX.Element {
  return <ShadowView {...useHmrcShadow()} />
}

const BIRCH = { id: 12, code: 'CL0012', name: 'Birch Joinery Ltd' }
const CEDAR = { id: 14, code: 'CL0014', name: 'Cedar Bakery Ltd' }
const PAT = { id: 1, name: 'Pat Partner' }

function status(over: Partial<HmrcSyncStatus> = {}, feed: Partial<HmrcSyncStatus['feed']> = {}): HmrcSyncStatus {
  return {
    environment: 'sandbox',
    asAt: '2026-11-02T10:00:00.000Z',
    statusLine: null,
    lastCompletedAt: null,
    runStale: false,
    fed: 2,
    amber: [],
    needsReconnect: false,
    stale: false,
    feed: { mode: 'off', pilot: [], resetAt: null, frozenIf: { off: 0, pilot: 0, all: 3 }, ...feed },
    ledger: [
      { client: BIRCH, looks: 12, since: '2026-10-10T07:00:00.000Z', days: 23, differences: 1, unexplained: 0, ready: true, why: null },
      { client: CEDAR, looks: 4, since: '2026-10-28T07:00:00.000Z', days: 5, differences: 2, unexplained: 1, ready: false, why: 'Needs 9 more days, 6 more looks and 1 difference explained.' }
    ],
    needs: { days: 14, looks: 10 },
    signOffs: [],
    canSyncAll: true,
    canDecide: true,
    ...over
  }
}

function diffEntry(over: Partial<HmrcShadowDiffEntry> = {}): HmrcShadowDiffEntry {
  return { kind: 'vat_return', periodEnd: '2026-09-30', change: 'added', dueBefore: null, dueAfter: '2026-11-07', statusBefore: null, statusAfter: 'open', explained: null, ...over }
}

function shadow(canExplain = true): HmrcShadowDiff {
  return {
    environment: 'sandbox',
    canExplain,
    results: [
      {
        resultId: 501,
        runId: 41,
        client: CEDAR,
        startedAt: '2026-11-02T07:00:00.000Z',
        diff: [
          diffEntry({ change: 'moved', periodEnd: '2026-06-30', dueBefore: '2026-08-07', dueAfter: '2026-08-10', statusBefore: 'open' }),
          diffEntry({ change: 'closed', periodEnd: '2026-03-31', dueAfter: '2026-05-07', statusBefore: 'open', statusAfter: 'filed', explained: { by: PAT, at: '2026-11-01T09:00:00.000Z', note: 'Filed on paper' } })
        ]
      },
      { resultId: 500, runId: 41, client: BIRCH, startedAt: '2026-11-02T07:00:00.000Z', diff: [diffEntry({ explained: { by: PAT, at: '2026-10-30T09:00:00.000Z', note: null } })] }
    ]
  }
}

function held(canDecide = true): HmrcHeldChanges {
  return {
    environment: 'sandbox',
    canDecide,
    clients: [{ client: BIRCH, answers: 2, runIds: [42], diff: [diffEntry({ change: 'closed', periodEnd: '2025-12-31', statusBefore: 'open', statusAfter: 'filed' })], steps: [{ deadlineId: 88, detail: 'Close the VAT return for the period ending 31 Dec 2025 as received' }] }]
  }
}

function rejection(over: Partial<HmrcRejectedChangeInfo> = {}): HmrcRejectedChangeInfo {
  return { client: CEDAR, at: '2026-11-03T10:15:00.000Z', by: 'Pat Partner', note: 'HMRC has the wrong stagger', answers: 2, steps: [{ deadlineId: 91, detail: 'Move the VAT return for the period ending 31 Mar 2026 to 7 Jun 2026' }], ...over }
}

function bridge(table: Record<string, Answer>): ReturnType<typeof installBridge> {
  return installBridge({ 'licence.status': () => ok({ readOnly: false, state: 'trial', holder: null }), 'auth.session': () => ok({ reauthUntil: null }), ...table })
}

function partner(over: Record<string, Answer> = {}): ReturnType<typeof bridge> {
  return bridge({ 'hmrcSync.status': () => ok(status()), 'hmrcSync.shadowDiff': () => ok(shadow()), 'hmrcSync.held': () => ok(held()), ...over })
}

function manager(): ReturnType<typeof bridge> {
  return bridge({ 'hmrcSync.status': () => ok(status({ canDecide: false })), 'hmrcSync.shadowDiff': () => ok(shadow(false)), 'hmrcSync.held': () => ok(held(false)) })
}

async function confirm(name: string): Promise<void> {
  const dialog = await screen.findByRole('alertdialog')
  await userEvent.setup().click(within(dialog).getByRole('button', { name }))
}

afterEach(() => {
  const last = toast.info('')
  for (let id = 1; id <= last; id++) toast.dismiss(id)
  cleanup()
  delete window.aeterna
})

describe('the shadow helpers', () => {
  it('groups the results by client, counting what isn’t explained', () => {
    const grouped = shadowByClient(shadow().results)
    expect(grouped.map((c) => [c.client.id, c.differences, c.unexplained])).toEqual([
      [14, 2, 1],
      [12, 1, 0]
    ])
  })

  it('opens pilot only for a signed-off pilot, all only after an every-client sign-off, and nothing for a manager', () => {
    expect(feedOptions(status()).map((o) => o.enabled)).toEqual([true, false, false])
    const signed = { environment: 'sandbox' as const, scope: 'pilot' as const, clients: [BIRCH], runIds: [30, 31], by: PAT, at: '2026-11-01T10:00:00.000Z' }
    expect(feedOptions(status({ signOffs: [signed] }, { pilot: [BIRCH] })).map((o) => o.enabled)).toEqual([true, true, false])
    const pilotWhy = feedOptions(status({ signOffs: [signed] }, { pilot: [BIRCH, CEDAR] }))[1]
    expect(pilotWhy.enabled).toBe(false)
    expect(pilotWhy.why).toBe('Shadow mode isn’t signed off for Cedar Bakery Ltd.')
    expect(feedOptions(status({ signOffs: [{ ...signed, scope: 'all' }] })).map((o) => o.enabled)).toEqual([true, false, true])
    expect(feedOptions(status({ canDecide: false })).every((o) => !o.enabled)).toBe(true)
  })
})

describe('the HMRC shadow view', () => {
  it('says it is reading, then says when it couldn’t be read and tries again', async () => {
    let fail = true
    const fake = partner({ 'hmrcSync.held': () => (fail ? refuse('unavailable', 'The database is busy.') : ok(held())) })
    const user = userEvent.setup()
    renderWithApp(<Shadow />)
    expect(screen.getByText('Reading HMRC’s shadow mode…')).toBeTruthy()
    const alert = within(await screen.findByRole('alert'))
    expect(alert.getByText('HMRC’s shadow mode couldn’t be read')).toBeTruthy()
    fail = false
    await user.click(alert.getByRole('button', { name: 'Try again' }))
    expect(await screen.findByTestId('hmrc-shadow')).toBeTruthy()
    expect(callsTo(fake, 'hmrcSync.held').length).toBe(2)
  })

  it('shows a partner the feed setting closed until the sign-off, and the ledger', async () => {
    partner()
    renderWithApp(<Shadow />)
    const feed = within(await screen.findByTestId('hmrc-feed'))
    expect((feed.getByRole('radio', { name: 'Off (shadow mode)' }) as HTMLButtonElement).getAttribute('aria-checked')).toBe('true')
    expect((feed.getByRole('radio', { name: 'Pilot clients' }) as HTMLButtonElement).disabled).toBe(true)
    expect((feed.getByRole('radio', { name: 'Every client' }) as HTMLButtonElement).disabled).toBe(true)
    expect(feed.getByText(/Every client: Sign off shadow mode for every client first\./)).toBeTruthy()
    expect(feed.getByText('No client is on the pilot yet.')).toBeTruthy()

    const birch = within(screen.getByTestId('hmrc-ledger-12'))
    expect(birch.getByText('Ready to sign off')).toBeTruthy()
    expect(birch.getByRole('checkbox', { name: 'Choose Birch Joinery Ltd' })).toBeTruthy()
    const cedar = within(screen.getByTestId('hmrc-ledger-14'))
    expect(cedar.getByText('Not ready')).toBeTruthy()
    expect(cedar.getByText('Needs 9 more days, 6 more looks and 1 difference explained.')).toBeTruthy()
    expect(cedar.queryByRole('checkbox')).toBeNull()
    expect(screen.getByText(/at least 14 days and 10 looks in shadow mode/)).toBeTruthy()
  })

  it('signs off the chosen clients and adds them to the pilot', async () => {
    const fake = partner({
      'hmrcSync.signOff': () => ok({ environment: 'sandbox', scope: 'pilot', clients: [BIRCH], runIds: [30], by: PAT, at: '2026-11-02T10:01:00.000Z' }),
      'hmrcSync.setPilot': () => ok({ added: 1, removed: 0, frozen: 0, status: status() })
    })
    const user = userEvent.setup()
    renderWithApp(
      <>
        <Shadow />
        <Toaster />
      </>
    )
    const signOff = await screen.findByTestId('hmrc-sign-off-pilot')
    expect((signOff as HTMLButtonElement).disabled).toBe(true)
    await user.click(screen.getByRole('checkbox', { name: 'Choose Birch Joinery Ltd' }))
    await user.click(signOff)
    await confirm('Sign off')
    await waitFor(() => expect(callsTo(fake, 'hmrcSync.setPilot')).toEqual([{ add: [12] }]))
    expect(callsTo(fake, 'hmrcSync.signOff')).toEqual([{ scope: 'pilot', clientIds: [12] }])
    expect(await screen.findByText('Signed off and added to the pilot')).toBeTruthy()
  })

  it('moves the setting to pilot once the pilot is signed off, saying what would be frozen', async () => {
    const signed = { environment: 'sandbox' as const, scope: 'pilot' as const, clients: [BIRCH], runIds: [30], by: PAT, at: '2026-11-01T10:00:00.000Z' }
    const s = status({ signOffs: [signed] }, { pilot: [BIRCH], frozenIf: { off: 0, pilot: 2, all: 5 } })
    const fake = partner({ 'hmrcSync.status': () => ok(s), 'hmrcSync.setFeed': () => ok({ mode: 'pilot', frozen: 2, status: s }), 'hmrcSync.setPilot': () => ok({ added: 0, removed: 1, frozen: 0, status: s }) })
    const user = userEvent.setup()
    renderWithApp(<Shadow />)
    expect(within(await screen.findByTestId('hmrc-pilot-12')).getByText('Birch Joinery Ltd')).toBeTruthy()
    expect(screen.getByText(/The pilot: Birch Joinery Ltd, by Pat Partner/)).toBeTruthy()
    await user.click(screen.getByRole('radio', { name: 'Pilot clients' }))
    const dialog = within(await screen.findByRole('alertdialog'))
    expect(dialog.getByText(/2 rows HMRC made would be frozen\./)).toBeTruthy()
    await confirm('Change the setting')
    await waitFor(() => expect(callsTo(fake, 'hmrcSync.setFeed')).toEqual([{ mode: 'pilot' }]))

    await user.click(screen.getByRole('button', { name: 'Take Birch Joinery Ltd off the pilot' }))
    await waitFor(() => expect(callsTo(fake, 'hmrcSync.setPilot')).toEqual([{ remove: [12] }]))
  })

  it('shows what HMRC would change client by client, and lets a partner mark a difference explained', async () => {
    const fake = partner({ 'hmrcSync.markExplained': () => ok({ explained: 1, result: shadow().results[0] }) })
    const user = userEvent.setup()
    renderWithApp(<Shadow />)
    const cedar = within(await screen.findByTestId('hmrc-shadow-client-14'))
    expect(cedar.getByText('1 of 2 differences not explained')).toBeTruthy()
    const moved = within(cedar.getByTestId('hmrc-difference-501-0'))
    expect(moved.getByText('Would move the due date')).toBeTruthy()
    expect(moved.getByText('VAT return for the period ending 30 Jun 2026; due 7 Aug 2026 → 10 Aug 2026')).toBeTruthy()
    const closed = within(cedar.getByTestId('hmrc-difference-501-1'))
    expect(closed.getByText(/Explained by Pat Partner, 1 Nov 2026, 09:00: Filed on paper/)).toBeTruthy()
    expect(within(screen.getByTestId('hmrc-shadow-client-12')).getByText('Every difference explained')).toBeTruthy()

    await user.click(moved.getByRole('button', { name: 'Mark explained' }))
    await waitFor(() => expect(callsTo(fake, 'hmrcSync.markExplained')).toEqual([{ resultId: 501, entries: [0] }]))
    await user.click(cedar.getByRole('button', { name: 'Mark all explained' }))
    await waitFor(() => expect(callsTo(fake, 'hmrcSync.markExplained')).toHaveLength(2))
    expect(callsTo(fake, 'hmrcSync.markExplained')[1]).toEqual({ resultId: 501, entries: null })

    await user.click(screen.getByRole('checkbox', { name: 'Only those not explained' }))
    await waitFor(() => expect(callsTo(fake, 'hmrcSync.shadowDiff')).toContainEqual({ unexplainedOnly: true }))
  })

  it('lets a partner accept and reject held changes', async () => {
    const fake = partner({
      'hmrcSync.acceptHeld': () => ok({ answers: 2, steps: 1, held: { ...held(), clients: [] } }),
      'hmrcSync.rejectHeld': () => ok({ answers: 2, steps: 1, held: { ...held(), clients: [] } })
    })
    const user = userEvent.setup()
    renderWithApp(<Shadow />)
    const birch = within(await screen.findByTestId('hmrc-held-12'))
    expect(birch.getByText('2 answers from HMRC waiting')).toBeTruthy()
    expect(birch.getByText('Close the VAT return for the period ending 31 Dec 2025 as received')).toBeTruthy()
    await user.click(birch.getByRole('button', { name: 'Accept' }))
    await confirm('Accept')
    await waitFor(() => expect(callsTo(fake, 'hmrcSync.acceptHeld')).toEqual([{ clientId: 12 }]))
    await waitFor(() => expect((birch.getByRole('button', { name: 'Reject' }) as HTMLButtonElement).disabled).toBe(false))
    await user.click(birch.getByRole('button', { name: 'Reject' }))
    await confirm('Reject')
    await waitFor(() => expect(callsTo(fake, 'hmrcSync.rejectHeld')).toEqual([{ clientId: 12 }]))
  })

  it('lists a rejection in force under its client, with no buttons on it', async () => {
    const both = { ...held(), rejected: [rejection(), rejection({ client: BIRCH, at: '2026-10-28T09:00:00.000Z', note: null, answers: 0 })] }
    expect(heldByClient(both).map((c) => [c.client.id, c.held !== null, c.rejected.length])).toEqual([
      [12, true, 1],
      [14, false, 1]
    ])
    const fake = partner({ 'hmrcSync.held': () => ok(both) })
    renderWithApp(<Shadow />)
    // A client with only a rejection: the line, the note, what it covers, and nothing to decide.
    const cedar = within(await screen.findByTestId('hmrc-held-14'))
    expect(cedar.getByText('Rejected on 3 Nov 2026 by Pat Partner')).toBeTruthy()
    expect(cedar.getByText('Note: HMRC has the wrong stagger')).toBeTruthy()
    expect(cedar.getByText('2 answers from HMRC and 1 deadline change. Not asked again until HMRC’s answer or the record changes.')).toBeTruthy()
    expect(cedar.getByText('Move the VAT return for the period ending 31 Mar 2026 to 7 Jun 2026')).toBeTruthy()
    expect(cedar.queryByText(/from HMRC waiting/)).toBeNull()
    expect(cedar.queryAllByRole('button')).toEqual([])
    // A client with something held as well: its buttons stay on the held change, none on the rejection.
    const birch = within(screen.getByTestId('hmrc-held-12'))
    expect(birch.getAllByRole('button').map((b) => b.textContent?.trim())).toEqual(['Accept', 'Reject'])
    const birchRejected = within(birch.getByTestId('hmrc-rejected'))
    expect(birchRejected.getByText('Rejected on 28 Oct 2026 by Pat Partner')).toBeTruthy()
    expect(birchRejected.getByText('1 deadline change. Not asked again until HMRC’s answer or the record changes.')).toBeTruthy()
    expect(birchRejected.queryByText(/^Note:/)).toBeNull()
    expect(birchRejected.queryAllByRole('button')).toEqual([])
    expect(screen.queryByText('Nothing is held')).toBeNull()
    expect(callsTo(fake, 'hmrcSync.rejectHeld')).toEqual([])
  })

  it('shows a manager the rejections in force, and only them when nothing is held', async () => {
    bridge({
      'hmrcSync.status': () => ok(status({ canDecide: false })),
      'hmrcSync.shadowDiff': () => ok(shadow(false)),
      'hmrcSync.held': () => ok({ environment: 'sandbox', canDecide: false, clients: [], rejected: [rejection()] })
    })
    renderWithApp(<Shadow />)
    const cedar = within(await screen.findByTestId('hmrc-held-14'))
    expect(cedar.getByText('Rejected on 3 Nov 2026 by Pat Partner')).toBeTruthy()
    expect(within(screen.getByTestId('hmrc-held')).queryAllByRole('button')).toEqual([])
    expect(screen.queryByText('Nothing is held')).toBeNull()
  })

  it('says why a partner’s decision was refused', async () => {
    partner({ 'hmrcSync.acceptHeld': () => refuse('conflict', 'HMRC’s answers changed since the look; sync again first.') })
    const user = userEvent.setup()
    renderWithApp(
      <>
        <Shadow />
        <Toaster />
      </>
    )
    await user.click(within(await screen.findByTestId('hmrc-held-12')).getByRole('button', { name: 'Accept' }))
    await confirm('Accept')
    expect(await screen.findByText('The held changes couldn’t be accepted')).toBeTruthy()
    expect(screen.getByText('HMRC’s answers changed since the look; sync again first.')).toBeTruthy()
  })

  it('shows a manager the same figures read-only, with nothing to decide', async () => {
    const fake = manager()
    renderWithApp(<Shadow />)
    const view = within(await screen.findByTestId('hmrc-shadow'))
    expect(view.getByText(/A partner makes these decisions; you can see them\./)).toBeTruthy()
    for (const name of ['Off (shadow mode)', 'Pilot clients', 'Every client']) expect((view.getByRole('radio', { name }) as HTMLButtonElement).disabled).toBe(true)
    expect(view.queryByTestId('hmrc-sign-off-pilot')).toBeNull()
    expect(view.queryByTestId('hmrc-sign-off-all')).toBeNull()
    expect(view.queryByRole('checkbox', { name: /Choose/ })).toBeNull()
    expect(view.queryByRole('button', { name: /Mark/ })).toBeNull()
    expect(within(view.getByTestId('hmrc-difference-501-0')).getByText('Not explained')).toBeTruthy()
    const heldCard = within(view.getByTestId('hmrc-held'))
    expect(heldCard.getByText(/A partner accepts or rejects them\./)).toBeTruthy()
    expect(heldCard.getByText('Close the VAT return for the period ending 31 Dec 2025 as received')).toBeTruthy()
    expect(heldCard.queryByRole('button', { name: 'Accept' })).toBeNull()
    expect(heldCard.queryByRole('button', { name: 'Reject' })).toBeNull()
    expect(fake.calls.some((c) => c.channel.startsWith('hmrcSync.') && !['hmrcSync.status', 'hmrcSync.shadowDiff', 'hmrcSync.held'].includes(c.channel))).toBe(false)
  })

  it('says when nothing is held and no shadow look has run', async () => {
    bridge({
      'hmrcSync.status': () => ok(status({ ledger: [] })),
      'hmrcSync.shadowDiff': () => ok({ environment: 'sandbox', canExplain: true, results: [] }),
      'hmrcSync.held': () => ok({ environment: 'sandbox', canDecide: true, clients: [] })
    })
    renderWithApp(<Shadow />)
    expect(await screen.findByText('Nothing is held')).toBeTruthy()
    expect(screen.getByText('No shadow look yet')).toBeTruthy()
    expect(screen.getByText(/No shadow look has run yet/)).toBeTruthy()
  })
})
