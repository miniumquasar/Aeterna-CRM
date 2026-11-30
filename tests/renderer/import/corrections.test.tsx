// @vitest-environment jsdom
/**
 * Import corrections with a fake main process: the Email addresses tab
 * (07 §4.2, §4.4) lists the held rows with each address masked, shows one
 * only after the password is entered again (a refusal, the question, the
 * retry; a cancelled question shows nothing), records the look with its
 * toast, and discards the ticked rows, or every row not shown here, after
 * asking. **Attach to a client…** (07 §4.2, §7.3) gives a held email address
 * or an orphan login to the client chosen, with the contact's name when the
 * workbook gives none, names the client in a toast and refreshes the list;
 * the Email addresses tab opens it from a held row. Made-up data only.
 */
import { useState } from 'react'
import { afterEach, describe, expect, it } from 'vitest'
import { cleanup, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import type { HeldAttributeInput, HeldAttribution, HeldDiscardInput, HeldReveal, HeldRevealInput, HeldRow } from '@shared/contracts/import'
import { AttachHeldDialog } from '@renderer/screens/import/AttachHeldDialog'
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

const BIRCH = { id: 9, code: 'CL0009', name: 'Birch Accountants LLP', type: 'llp', status: 'active', noLonger: null, matchedOn: null, sameName: false }

/** The dialog as a screen opens it: gone once it closes. */
function AttachHost({ row }: { row: HeldRow }): JSX.Element | null {
  const [open, setOpen] = useState(true)
  return open ? <AttachHeldDialog row={row} onClose={() => setOpen(false)} /> : null
}

function attributed(req: HeldAttributeInput, over: Partial<HeldAttribution> = {}): HeldAttribution {
  return { id: req.id, sourceRef: 'Email_Directory row 212 (EM-0457)', clientId: req.clientId, contactId: 31, contactReused: false, ...over }
}

async function chooseBirch(user: ReturnType<typeof userEvent.setup>, dialog: HTMLElement): Promise<void> {
  await user.type(within(dialog).getByRole('combobox', { name: 'Client' }), 'Birch')
  await user.click(await within(dialog).findByRole('option', { name: /Birch Accountants LLP/ }))
}

describe('attaching a held row to a client', () => {
  it('attaches an email address to the client chosen, names the client in a toast and refreshes the list', async () => {
    let rows: HeldRow[] = [heldRow(), heldRow({ id: 2, sourceRef: 'Email_Directory row 213 (EM-0458)', masked: 'a•••@nowhere.example' })]
    const bridge = installBridge({
      'import.heldList': () => ok(rows),
      'clients.search': () => ok([BIRCH]),
      'import.attributeHeld': (req) => {
        const r = req as HeldAttributeInput
        rows = rows.map((row) => (row.id === r.id ? { ...row, status: 'attributed', masked: null } : row))
        return ok(attributed(r))
      }
    })
    const user = userEvent.setup()
    renderWithApp(
      <>
        <HeldEmailsTab />
        <AttachHost row={heldRow()} />
        <Toaster />
      </>
    )
    await screen.findByTestId('held-email-1')
    const dialog = screen.getByRole('dialog', { name: 'Attach the email address to a client' })
    expect(within(dialog).getByText('The address becomes a contact on the client’s file; it is no longer held here.')).toBeTruthy()
    expect(within(dialog).getByText('Email_Directory row 212 (EM-0457)')).toBeTruthy()

    // No client chosen: said under the picker, nothing sent.
    await user.click(within(dialog).getByTestId('attach-held'))
    expect(await within(dialog).findByText('Choose the client this email address belongs to.')).toBeTruthy()
    expect(callsTo(bridge, 'import.attributeHeld')).toEqual([])

    await chooseBirch(user, dialog)
    expect(within(dialog).queryByText('Choose the client this email address belongs to.')).toBeNull()
    await user.type(within(dialog).getByTestId('attach-held-name'), '  Jo Bloggs ')
    await user.click(within(dialog).getByTestId('attach-held'))
    await waitFor(() => expect(callsTo(bridge, 'import.attributeHeld')).toEqual([{ id: 1, clientId: 9, name: 'Jo Bloggs' }]))
    expect(await screen.findByText('Attached to Birch Accountants LLP')).toBeTruthy()
    expect(screen.getByText('The address is a contact on the client’s file now, and no longer held here.')).toBeTruthy()
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())

    // The list is read again: the row is no longer held, the other still is.
    await waitFor(() => expect(within(screen.getByTestId('held-email-1')).getByText('No longer held')).toBeTruthy())
    expect(callsTo(bridge, 'import.heldList').length).toBeGreaterThanOrEqual(2)
    expect(within(screen.getByTestId('held-email-2')).getByText('a•••@nowhere.example')).toBeTruthy()
  })

  it('asks for the contact’s name when the workbook gives none, and says what main refused', async () => {
    const sent: HeldAttributeInput[] = []
    installBridge({
      'clients.search': () => ok([BIRCH]),
      'import.attributeHeld': (req) => {
        const r = req as HeldAttributeInput
        sent.push(r)
        if (!r.name) return refuse('invalid', 'Enter the contact’s name.', 'name')
        if (sent.length === 2) return refuse('conflict', 'This row is already attached to a client.')
        return ok(attributed(r, { contactReused: true }))
      }
    })
    const user = userEvent.setup()
    renderWithApp(
      <>
        <AttachHost row={heldRow()} />
        <Toaster />
      </>
    )
    const dialog = screen.getByRole('dialog', { name: 'Attach the email address to a client' })
    await chooseBirch(user, dialog)
    await user.click(within(dialog).getByTestId('attach-held'))
    expect(await within(dialog).findByText('The workbook gives no name on record for this address, so enter the contact’s name.')).toBeTruthy()
    expect(sent).toEqual([{ id: 1, clientId: 9, name: null }])

    // A refusal for no field shows under the form, and the dialog stays open.
    await user.type(within(dialog).getByTestId('attach-held-name'), 'Jo Bloggs')
    expect(within(dialog).queryByText(/enter the contact’s name/)).toBeNull()
    await user.click(within(dialog).getByTestId('attach-held'))
    expect((await within(dialog).findByRole('alert')).textContent).toContain('This row is already attached to a client.')
    expect(screen.getByRole('dialog', { name: 'Attach the email address to a client' })).toBeTruthy()

    await user.click(within(dialog).getByTestId('attach-held'))
    expect(await screen.findByText('Attached to Birch Accountants LLP')).toBeTruthy()
    expect(screen.getByText('The client already had a contact with this address, so none was added. It is no longer held here.')).toBeTruthy()
    expect(sent).toHaveLength(3)
  })

  it('opens from a held row of the Email addresses tab, and the row reads attached afterwards', async () => {
    let rows: HeldRow[] = [
      heldRow(),
      heldRow({ id: 2, sourceRef: 'Email_Directory row 213 (EM-0458)', status: 'discarded', masked: null, resolvedAt: '2026-11-20T10:00:00.000Z', resolvedBy: { id: 1, name: 'Pat Partner' } })
    ]
    const bridge = installBridge({
      'import.heldList': () => ok(rows),
      'clients.search': () => ok([BIRCH]),
      'import.attributeHeld': (req) => {
        const r = req as HeldAttributeInput
        rows = rows.map((row) => (row.id === r.id ? { ...row, status: 'attributed', masked: null, resolvedAt: '2026-11-30T10:00:00.000Z', resolvedBy: { id: 1, name: 'Pat Partner' } } : row))
        return ok(attributed(r))
      }
    })
    const user = userEvent.setup()
    await renderTab()
    await screen.findByTestId('held-email-1')
    // Nothing opens at load, and a row no longer held offers nothing.
    expect(screen.queryByRole('dialog')).toBeNull()
    expect(within(screen.getByTestId('held-email-2')).queryByRole('button')).toBeNull()
    const attachButton = (): HTMLElement => screen.getByRole('button', { name: 'Attach to a client: the email address from Email_Directory row 212 (EM-0457)' })

    // Cancel closes it with nothing sent.
    await user.click(attachButton())
    let dialog = await screen.findByRole('dialog', { name: 'Attach the email address to a client' })
    expect(within(dialog).getByText('Email_Directory row 212 (EM-0457)')).toBeTruthy()
    await user.click(within(dialog).getByRole('button', { name: 'Cancel' }))
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
    expect(callsTo(bridge, 'import.attributeHeld')).toEqual([])

    await user.click(attachButton())
    dialog = await screen.findByRole('dialog', { name: 'Attach the email address to a client' })
    await chooseBirch(user, dialog)
    await user.click(within(dialog).getByTestId('attach-held'))
    await waitFor(() => expect(callsTo(bridge, 'import.attributeHeld')).toEqual([{ id: 1, clientId: 9, name: null }]))
    expect(await screen.findByText('Attached to Birch Accountants LLP')).toBeTruthy()
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
    await waitFor(() => expect(within(screen.getByTestId('held-email-1')).getByText('No longer held')).toBeTruthy())
    expect(screen.getByText('Attached')).toBeTruthy()
    expect(screen.queryByRole('button', { name: /^Attach to a client/ })).toBeNull()
  })

  it('serves an orphan login the same way, without a contact’s name', async () => {
    const login = heldRow({ id: 7, kind: 'login', sourceRef: 'Credentials row 41 (CR-0102)', clientRef: 'C0404', matchWords: null, masked: 'ab•••' })
    const bridge = installBridge({
      'clients.search': () => ok([BIRCH]),
      'import.attributeHeld': (req) => ok(attributed(req as HeldAttributeInput, { sourceRef: login.sourceRef, contactId: null }))
    })
    const user = userEvent.setup()
    renderWithApp(
      <>
        <AttachHost row={login} />
        <Toaster />
      </>
    )
    const dialog = screen.getByRole('dialog', { name: 'Attach the login to a client' })
    expect(within(dialog).getByText('The login is matched to this client the next time the workbook’s passwords are previewed.')).toBeTruthy()
    expect(within(dialog).queryByTestId('attach-held-name')).toBeNull()
    await user.click(within(dialog).getByTestId('attach-held'))
    expect(await within(dialog).findByText('Choose the client this login belongs to.')).toBeTruthy()

    await chooseBirch(user, dialog)
    await user.click(within(dialog).getByTestId('attach-held'))
    await waitFor(() => expect(callsTo(bridge, 'import.attributeHeld')).toEqual([{ id: 7, clientId: 9 }]))
    expect(await screen.findByText('Attached to Birch Accountants LLP')).toBeTruthy()
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
    expect(screen.getByText('The login is matched to this client the next time the workbook’s passwords are previewed.')).toBeTruthy()
  })
})
