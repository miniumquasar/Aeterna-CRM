// @vitest-environment jsdom
/**
 * Import corrections with a fake main process: the Email addresses tab
 * (07 §4.2, §4.4) lists the held rows with each address masked, shows one
 * only after the password is entered again (a refusal, the question, the
 * retry; a cancelled question shows nothing), records the look with its
 * toast, and discards the ticked rows, or every row not shown here, after
 * asking. Made-up data only.
 */
import { afterEach, describe, expect, it } from 'vitest'
import { cleanup, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import type { HeldDiscardInput, HeldReveal, HeldRevealInput, HeldRow } from '@shared/contracts/import'
import HeldEmailsTab from '@renderer/screens/import/HeldEmailsTab'
import { Toaster } from '@renderer/components/ui'
import { callsTo, installBridge, ok, refuse, renderWithApp } from '../clients/kit'

afterEach(() => cleanup())

const ADDRESS = 'jo.bloggs@example.org'

function heldRow(over: Partial<HeldRow> = {}): HeldRow {
  return {
    id: 1,
    kind: 'email',
    sourceRef: 'Email_Directory row 212 (EM-0457)',
    clientRef: 'C9999',
    matchWords: 'Unmatched',
    status: 'held',
    expiresOn: '2027-01-18',
    resolvedAt: null,
    resolvedBy: null,
    masked: 'j•••@example.org',
    ...over
  }
}

function revealed(id: number): HeldReveal {
  return {
    id,
    sourceRef: 'Email_Directory row 212 (EM-0457)',
    value: { kind: 'email', address: ADDRESS, nameOnRecord: 'Jo Bloggs', matchedTo: null, action: 'Review', source: 'Outlook', notes: 'Wrote about the 2025 accounts' }
  }
}

const showButton = (sourceRef: string): HTMLElement => screen.getByRole('button', { name: `Show the email address from ${sourceRef}` })

async function renderTab(): Promise<void> {
  const { ReauthHost } = await import('@renderer/components/session/ReauthDialog')
  renderWithApp(
    <>
      <HeldEmailsTab />
      <ReauthHost />
      <Toaster />
    </>
  )
}

describe('the held email addresses', () => {
  it('lists them masked, and shows one only after the password, asking again when refused and staying quiet when cancelled', async () => {
    let confirmed = 0
    const bridge = installBridge({
      'import.heldList': () =>
        ok([
          heldRow(),
          heldRow({ id: 2, sourceRef: 'Email_Directory row 213 (EM-0458)', clientRef: null, matchWords: 'Review', status: 'discarded', masked: null, resolvedAt: '2026-11-20T10:00:00.000Z', resolvedBy: { id: 1, name: 'Pat Partner' } })
        ]),
      'import.revealHeld': (req) =>
        confirmed === 0 ? refuse('forbidden', 'For your security, enter your password again to show a held email address.', 'reauth') : ok(revealed((req as HeldRevealInput).id)),
      'auth.reauth': () => {
        confirmed++
        return ok({ until: new Date(Date.now() + 300_000).toISOString() })
      }
    })
    const user = userEvent.setup()
    await renderTab()

    const cell = await screen.findByTestId('held-email-1')
    expect(callsTo(bridge, 'import.heldList')).toEqual([{ kind: 'email', search: null }])
    for (const name of ['Row', 'Match words', 'Client ref', 'Address', 'Expires', 'Status']) expect(screen.getByRole('columnheader', { name: new RegExp(`^${name}`) })).toBeTruthy()
    // Masked until Show: the address is nowhere on the page.
    expect(within(cell).getByText('j•••@example.org')).toBeTruthy()
    expect(screen.queryByText(ADDRESS)).toBeNull()
    expect(within(screen.getByTestId('held-email-2')).getByText('No longer held')).toBeTruthy()
    expect(within(screen.getByTestId('held-email-2')).queryByRole('button')).toBeNull()

    // Refused for want of the password, then cancelled: still masked, nothing said.
    await user.click(showButton('Email_Directory row 212 (EM-0457)'))
    expect(await screen.findByText('To show a held email address, confirm it’s you.')).toBeTruthy()
    expect(screen.queryByText(ADDRESS)).toBeNull()
    await user.click(screen.getByRole('button', { name: 'Cancel' }))
    await waitFor(() => expect(screen.queryByTestId('reauth-password')).toBeNull())
    expect(within(cell).getByText('j•••@example.org')).toBeTruthy()
    expect(screen.queryByText(ADDRESS)).toBeNull()
    expect(screen.queryByText('The email address couldn’t be shown')).toBeNull()
    expect(screen.queryByText('This look is recorded in the audit log')).toBeNull()
    expect(callsTo(bridge, 'import.revealHeld')).toEqual([{ id: 1 }])

    // Refused again, the password entered, tried once more: the row expands and the look is said to be recorded.
    await user.click(showButton('Email_Directory row 212 (EM-0457)'))
    expect(screen.queryByText(ADDRESS)).toBeNull()
    await user.type(await screen.findByTestId('reauth-password'), 'a made-up password{Enter}')
    expect(await within(cell).findByText(ADDRESS)).toBeTruthy()
    expect(within(cell).getByText('Jo Bloggs')).toBeTruthy()
    expect(within(cell).getByText('Wrote about the 2025 accounts')).toBeTruthy()
    expect(await screen.findByText('This look is recorded in the audit log')).toBeTruthy()
    expect(callsTo(bridge, 'import.revealHeld')).toEqual([{ id: 1 }, { id: 1 }, { id: 1 }])
    expect(callsTo(bridge, 'auth.reauth')).toHaveLength(1)

    // Hide folds it back to the masked form.
    await user.click(screen.getByRole('button', { name: 'Hide the email address from Email_Directory row 212 (EM-0457)' }))
    expect(within(cell).getByText('j•••@example.org')).toBeTruthy()
    expect(screen.queryByText(ADDRESS)).toBeNull()
  })

  it('discards the ticked rows, and every row not shown here, each after asking', async () => {
    let rows: HeldRow[] = [
      heldRow(),
      heldRow({ id: 2, sourceRef: 'Email_Directory row 213 (EM-0458)', masked: 'a•••@nowhere.example' }),
      heldRow({ id: 3, sourceRef: 'Email_Directory row 214 (EM-0459)', masked: 'b•••@nowhere.example' })
    ]
    const bridge = installBridge({
      'import.heldList': () => ok(rows),
      'import.revealHeld': (req) => ok(revealed((req as HeldRevealInput).id)),
      'import.discardHeld': (req) => {
        const ids = new Set((req as HeldDiscardInput).ids)
        rows = rows.map((r) => (ids.has(r.id) ? { ...r, status: 'discarded', masked: null } : r))
        return ok({ discarded: ids.size, skipped: 0 })
      }
    })
    const user = userEvent.setup()
    await renderTab()
    await screen.findByTestId('held-email-1')

    // Nothing ticked: Discard waits.
    expect((screen.getByTestId('held-emails-discard') as HTMLButtonElement).disabled).toBe(true)

    // One ticked: asked first; Cancel discards nothing.
    await user.click(screen.getByRole('checkbox', { name: 'Tick: Email_Directory row 213 (EM-0458)' }))
    await user.click(screen.getByTestId('held-emails-discard'))
    let question = await screen.findByRole('alertdialog', { name: 'Discard this email address?' })
    await user.click(within(question).getByRole('button', { name: 'Cancel' }))
    await waitFor(() => expect(screen.queryByRole('alertdialog')).toBeNull())
    expect(callsTo(bridge, 'import.discardHeld')).toEqual([])

    await user.click(screen.getByTestId('held-emails-discard'))
    question = await screen.findByRole('alertdialog', { name: 'Discard this email address?' })
    await user.click(within(question).getByRole('button', { name: 'Discard it' }))
    await waitFor(() => expect(callsTo(bridge, 'import.discardHeld')).toEqual([{ ids: [2] }]))
    expect(await screen.findByText('The email address was discarded')).toBeTruthy()
    await waitFor(() => expect(within(screen.getByTestId('held-email-2')).getByText('No longer held')).toBeTruthy())

    // Row 1 shown, so reviewed: Discard all unreviewed takes only row 3.
    await user.click(showButton('Email_Directory row 212 (EM-0457)'))
    expect(await within(screen.getByTestId('held-email-1')).findByText(ADDRESS)).toBeTruthy()
    await user.click(screen.getByTestId('held-emails-discard-unreviewed'))
    question = await screen.findByRole('alertdialog', { name: 'Discard the email address you haven’t reviewed?' })
    expect(within(question).getByText(/The one you showed stays held/)).toBeTruthy()
    await user.click(within(question).getByRole('button', { name: 'Discard 1 email address' }))
    await waitFor(() => expect(callsTo(bridge, 'import.discardHeld')).toEqual([{ ids: [2] }, { ids: [3] }]))
    await waitFor(() => expect(within(screen.getByTestId('held-email-3')).getByText('No longer held')).toBeTruthy())
    expect(within(screen.getByTestId('held-email-1')).getByText(ADDRESS)).toBeTruthy()
  })

  it('says so when nothing is held', async () => {
    installBridge({ 'import.heldList': () => ok([]) })
    await renderTab()
    expect(await screen.findByText('No email addresses are held')).toBeTruthy()
    expect(screen.queryByRole('table')).toBeNull()
  })
})
