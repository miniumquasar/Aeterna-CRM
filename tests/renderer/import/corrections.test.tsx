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
 * the Email addresses tab opens it from a held row. The History tab (07
 * §4.2, §6) finds the periods kept as history by client, one table a
 * client, opens one in the deadline dialog (Mark filed, Not needed, Treat as
 * live work), follows a change in its group and its count, and opens the
 * sweep dialog from Sweep…, even with none, following a sweep in its count.
 * The sweep dialog (07 §6.4, OD-52) counts each kind
 * with something past due live as its days and choice change, offers only
 * Treat as history and Leave open for VAT returns, asks with the totals,
 * sweeps each kind chosen with the counts in its toast, and stays open
 * saying where a refused sweep stopped. The Logins tab (07 §4.2, §8)
 * chooses a workbook and hands its token to the passwords panel with no
 * import preview and no Import, keeps the panel's vault banners and unlock,
 * shows the flow's banner for a file that isn't the workbook, and lists the
 * logins held with no client, masked, with Show after the password and
 * Attach to a client…. Made-up data only.
 */
import { useState } from 'react'
import { afterEach, describe, expect, it } from 'vitest'
import { cleanup, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import {
  CLIENT_DEADLINE_GROUPS,
  CLIENT_DEADLINE_GROUP_LABELS,
  type ClientDeadlines,
  type DeadlineClient,
  type DeadlineRow,
  type SweepDeadlinesInput,
  type SweepDeadlinesResult
} from '@shared/contracts/compliance'
import type { HeldAttributeInput, HeldAttribution, HeldDiscardInput, HeldReveal, HeldRevealInput, HeldRow, HeldSummary, ImportFileToken, ImportPasswordsPreview } from '@shared/contracts/import'
import type { VaultStatus } from '@shared/contracts/references'
import { AttachHeldDialog } from '@renderer/screens/import/AttachHeldDialog'
import HeldEmailsTab from '@renderer/screens/import/HeldEmailsTab'
import HistoryTab from '@renderer/screens/import/HistoryTab'
import LoginsTab from '@renderer/screens/import/LoginsTab'
import { SweepDialog } from '@renderer/screens/import/SweepDialog'
import { Toaster } from '@renderer/components/layout/Toaster'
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

const TODAY = '2026-11-30'
const ALDER: DeadlineClient = { id: 1, code: 'CL0001', name: 'Alder Bakeries Ltd', type: 'company', noLonger: null }
const BIRCH_CLIENT: DeadlineClient = { id: 9, code: 'CL0009', name: 'Birch Accountants LLP', type: 'llp', noLonger: 'Former client' }
const CEDAR: DeadlineClient = { id: 4, code: 'CL0004', name: 'Cedar Joinery Ltd', type: 'company', noLonger: null }

/** A client as the search finds it. */
const found = (c: DeadlineClient): unknown => ({ id: c.id, code: c.code, name: c.name, type: c.type, status: c.noLonger ? 'former_client' : 'active', noLonger: c.noLonger, matchedOn: null, sameName: false })

/** An open period the workbook listed with no outcome, kept as history (07 §6). */
function historicRow(over: Partial<DeadlineRow>): DeadlineRow {
  return {
    id: 20,
    client: ALDER,
    kind: 'accounts',
    kindLabel: 'Annual accounts',
    period: 'Year ending 31 Mar 2019',
    periodEnd: '2019-03-31',
    periodStart: null,
    taxYear: null,
    dueDate: '2019-12-31',
    daysLeft: -2526,
    periodInProgress: false,
    status: 'open',
    historic: true,
    urgency: null,
    basis: 'As the master workbook gave it',
    origin: 'imported',
    assignee: null,
    doneOn: null,
    reference: null,
    notNeededReason: null,
    doneBy: null,
    doneAt: null,
    note: null,
    submission: null,
    submissionKind: null,
    can: { change: true, assign: true },
    ...over
  }
}

const alderAccounts = historicRow({})
const alderVat = historicRow({ id: 21, kind: 'vat_return', kindLabel: 'VAT return', period: 'Period ending 30 Jun 2019', periodEnd: '2019-06-30', dueDate: '2019-08-07', daysLeft: -2672, submissionKind: 'vat_return' })
const birchCs = historicRow({ id: 30, client: BIRCH_CLIENT, kind: 'confirmation_statement', kindLabel: 'Confirmation statement', period: 'Review period ending 14 Feb 2020', periodEnd: '2020-02-14', dueDate: '2020-02-28', daysLeft: -2467 })

function heldSummary(historic: HeldSummary['historic']): HeldSummary {
  const none = { held: 0, attributed: 0, discarded: 0, expired: 0 }
  return { counts: { email: { ...none }, login: { ...none } }, nextExpiry: null, loginsWaiting: null, historic }
}

function forClient(client: DeadlineClient, historic: DeadlineRow[]): ClientDeadlines {
  return {
    client,
    open: [],
    openGroups: CLIENT_DEADLINE_GROUPS.map((key) => ({ key, label: CLIENT_DEADLINE_GROUP_LABELS[key], count: 0, rows: [] })),
    done: [],
    historic,
    cannotWorkOut: [],
    noLonger: client.noLonger !== null,
    stoppedOn: null,
    tradingStoppedOn: null,
    hiddenOpen: 0,
    hasDeadlineServices: true,
    today: TODAY
  }
}

function renderHistory(): void {
  renderWithApp(
    <>
      <HistoryTab />
      <Toaster />
    </>
  )
}

const historySearch = (): HTMLElement => screen.getByRole('searchbox', { name: 'Find a client’s historic periods' })

describe('the history tab', () => {
  it('finds the historic periods by client, one table a client, and opens one in the deadline dialog', async () => {
    const rows = [alderAccounts, alderVat, birchCs]
    const bridge = installBridge({
      'import.heldSummary': () => ok(heldSummary({ periods: 3, clients: 2 })),
      'clients.search': () => ok([found(ALDER), found(BIRCH_CLIENT), found(CEDAR)]),
      'deadlines.forClient': (req) => {
        const id = (req as { clientId: number }).clientId
        return ok(id === ALDER.id ? forClient(ALDER, [alderAccounts, alderVat]) : id === BIRCH_CLIENT.id ? forClient(BIRCH_CLIENT, [birchCs]) : forClient(CEDAR, []))
      },
      'deadlines.get': (req) => ok(rows.find((r) => r.id === (req as { id: number }).id)),
      'people.directory': () => ok([])
    })
    const user = userEvent.setup()
    renderHistory()

    expect((await screen.findByTestId('history-explained')).textContent).toBe(
      '3 historic periods on 2 clients. These were listed in the workbook with no outcome. They are on each client’s file as history and not on the worklist.'
    )
    // Nothing is read for the groups, and nothing opens, until a client is searched for.
    expect(screen.getByText('Find a client')).toBeTruthy()
    expect(screen.getByRole('button', { name: 'Sweep…' })).toBeTruthy()
    expect(screen.queryByRole('dialog')).toBeNull()
    expect(callsTo(bridge, 'clients.search')).toEqual([])
    expect(callsTo(bridge, 'deadlines.forClient')).toEqual([])

    await user.type(historySearch(), 'Ltd')
    const alder = await screen.findByRole('table', { name: 'Historic periods for Alder Bakeries Ltd' })
    expect(callsTo(bridge, 'clients.search').at(-1)).toEqual({ query: 'Ltd', limit: 12 })
    expect(callsTo(bridge, 'deadlines.forClient')).toEqual(expect.arrayContaining([{ clientId: 1 }, { clientId: 9 }, { clientId: 4 }]))
    expect(within(alder).getAllByRole('row')).toHaveLength(3)
    expect(within(alder).getAllByText('No filing date recorded')).toHaveLength(2)
    const birch = screen.getByTestId('history-client-9')
    expect(within(birch).getByText('CL0009 · 1 historic period · Former client')).toBeTruthy()
    expect(within(within(birch).getByRole('table', { name: 'Historic periods for Birch Accountants LLP' })).getAllByRole('row')).toHaveLength(2)
    // A client found with none makes no group, only the line under them.
    expect(screen.queryByTestId('history-client-4')).toBeNull()
    expect(await screen.findByText('1 other client found has none.')).toBeTruthy()

    // A row opens the deadline dialog with the historic period's three actions and a way to the client's file.
    await user.click(within(alder).getByRole('row', { name: /Open Annual accounts for Alder Bakeries Ltd/ }))
    const dialog = await screen.findByRole('dialog', { name: 'Annual accounts' })
    for (const name of ['Treat as live work', 'Not needed…', 'Mark filed…', 'Open the client file']) expect(within(dialog).getByRole('button', { name })).toBeTruthy()
    const summaries = callsTo(bridge, 'import.heldSummary').length
    await user.keyboard('{Escape}')
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
    // Closing reads the summary again, so the count follows whatever the dialog changed.
    await waitFor(() => expect(callsTo(bridge, 'import.heldSummary').length).toBeGreaterThan(summaries))
  })

  it('takes a period treated as live work out of its group, and the count follows', async () => {
    let alderHistoric = [alderAccounts, alderVat]
    const bridge = installBridge({
      'import.heldSummary': () => ok(heldSummary({ periods: alderHistoric.length, clients: alderHistoric.length ? 1 : 0 })),
      'clients.search': () => ok([found(ALDER)]),
      'deadlines.forClient': () => ok(forClient(ALDER, alderHistoric)),
      'deadlines.get': (req) => ok(alderHistoric.find((r) => r.id === (req as { id: number }).id) ?? { ...alderAccounts, historic: false, urgency: 'overdue' }),
      'people.directory': () => ok([]),
      'deadlines.setHistoric': (req) => {
        const r = req as { id: number; historic: boolean }
        alderHistoric = alderHistoric.filter((d) => d.id !== r.id)
        return ok({ ...alderAccounts, historic: r.historic, urgency: 'overdue' })
      }
    })
    const user = userEvent.setup()
    renderHistory()
    await user.type(await screen.findByRole('searchbox', { name: 'Find a client’s historic periods' }), 'Alder')
    const alder = await screen.findByRole('table', { name: 'Historic periods for Alder Bakeries Ltd' })
    await user.click(within(alder).getByRole('row', { name: /Open Annual accounts for Alder Bakeries Ltd/ }))
    const dialog = await screen.findByRole('dialog', { name: 'Annual accounts' })
    await user.click(within(dialog).getByRole('button', { name: 'Treat as live work' }))
    const question = await screen.findByRole('alertdialog', { name: 'Treat it as live work?' })
    await user.click(within(question).getByRole('button', { name: 'Treat as live work' }))
    await waitFor(() => expect(callsTo(bridge, 'deadlines.setHistoric')).toEqual([{ id: 20, historic: false }]))
    expect(await screen.findByText('Annual accounts back on the worklist')).toBeTruthy()

    // The group is read again behind the dialog: only the VAT return is left.
    await waitFor(() => expect(within(screen.getByRole('table', { name: 'Historic periods for Alder Bakeries Ltd' })).getAllByRole('row')).toHaveLength(2))
    await user.keyboard('{Escape}')
    await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Annual accounts' })).toBeNull())
    await waitFor(() => expect(screen.getByTestId('history-explained').textContent).toMatch(/^1 historic period on 1 client\. /))
  })

  it('says when the search finds no client, or none with a historic period', async () => {
    let answer: unknown[] = []
    installBridge({
      'import.heldSummary': () => ok(heldSummary({ periods: 3, clients: 2 })),
      'clients.search': () => ok(answer),
      'deadlines.forClient': () => ok(forClient(CEDAR, []))
    })
    const user = userEvent.setup()
    renderHistory()
    await user.type(await screen.findByRole('searchbox', { name: 'Find a client’s historic periods' }), 'Nobody')
    expect(await screen.findByText('No client matches the search')).toBeTruthy()

    answer = [found(CEDAR)]
    await user.clear(historySearch())
    await user.type(historySearch(), 'Cedar')
    expect(await screen.findByText('None of the clients found has a historic period')).toBeTruthy()
    expect(screen.queryByRole('table')).toBeNull()
  })

  it('says so when there are none, and still offers Sweep…', async () => {
    const bridge = installBridge({ 'import.heldSummary': () => ok(heldSummary({ periods: 0, clients: 0 })), 'deadlines.sweep': () => ok({ matched: 0, changed: 0 }) })
    const user = userEvent.setup()
    renderHistory()
    expect(await screen.findByText('No historic periods')).toBeTruthy()
    expect(screen.getByRole('button', { name: 'Sweep…' })).toBeTruthy()
    expect(screen.queryByRole('searchbox')).toBeNull()
    expect(screen.queryByRole('table')).toBeNull()
    expect(screen.queryByRole('dialog')).toBeNull()
    expect(callsTo(bridge, 'clients.search')).toEqual([])
    expect(callsTo(bridge, 'deadlines.sweep')).toEqual([])

    // Sweep… opens the sweep dialog even with no historic periods.
    await user.click(screen.getByRole('button', { name: 'Sweep…' }))
    const dialog = await screen.findByRole('dialog', { name: 'Sweep the old open periods' })
    expect(await within(dialog).findByText('Nothing to sweep')).toBeTruthy()
  })

  it('opens the sweep dialog from Sweep…, closes it again, and follows a sweep in its count', async () => {
    let periods = 3
    const bridge = installBridge({
      'import.heldSummary': () => ok(heldSummary({ periods, clients: 2 })),
      'deadlines.sweep': (req) => {
        const r = req as SweepDeadlinesInput
        if (!r.preview && r.action === 'historic') periods += sweepCounts(r).changed
        return ok(sweepCounts(r))
      }
    })
    const user = userEvent.setup()
    renderHistory()
    expect((await screen.findByTestId('history-explained')).textContent).toMatch(/^3 historic periods on 2 clients\. /)
    // Nothing is counted, and nothing opens, until Sweep… is pressed.
    expect(screen.queryByRole('dialog')).toBeNull()
    expect(callsTo(bridge, 'deadlines.sweep')).toEqual([])

    await user.click(screen.getByRole('button', { name: 'Sweep…' }))
    let dialog = await screen.findByRole('dialog', { name: 'Sweep the old open periods' })
    expect(await within(dialog).findByRole('group', { name: 'Annual accounts' })).toBeTruthy()
    await user.click(within(dialog).getByRole('button', { name: 'Cancel' }))
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())

    await user.click(screen.getByRole('button', { name: 'Sweep…' }))
    dialog = await screen.findByRole('dialog', { name: 'Sweep the old open periods' })
    const statements = await within(dialog).findByRole('group', { name: 'Confirmation statement' })
    await user.click(within(statements).getByRole('radio', { name: /^Treat as history/ }))
    await waitFor(() => expect(within(dialog).getByTestId('sweep-total').textContent).toBe('140 periods to change'))
    await user.click(within(dialog).getByTestId('sweep-apply'))
    await user.click(within(await screen.findByRole('alertdialog', { name: 'Treat 140 confirmation statements as history?' })).getByRole('button', { name: 'Sweep' }))
    expect(await screen.findByText('Swept 140 old open periods')).toBeTruthy()
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
    // The sweep reads the summary again, so the tab's count follows.
    await waitFor(() => expect(screen.getByTestId('history-explained').textContent).toMatch(/^143 historic periods on 2 clients\. /))
  })
})

/** A preview's counts, as main would take them: by kind, days and action (made-up piles). */
function sweepCounts(r: SweepDeadlinesInput): SweepDeadlinesResult {
  const n = (matched: number, changed = matched): SweepDeadlinesResult => ({ matched, changed })
  const filing = r.action === 'file_on_due_date'
  if (r.kind === 'accounts') {
    if (r.olderThanDays === 0) return filing ? n(120, 118) : n(110)
    if (r.olderThanDays === 730) return filing ? n(60) : n(55)
    return filing ? n(100, 97) : n(90)
  }
  if (r.kind === 'confirmation_statement') return r.olderThanDays === 0 ? (filing ? n(150) : n(148)) : filing ? n(145) : n(140)
  // OD-52: a sweep never marks a VAT return filed.
  if (r.kind === 'vat_return') return filing ? n(30, 0) : r.olderThanDays === 0 ? n(30) : r.olderThanDays === 730 ? n(12) : n(25)
  return n(0)
}

function SweepHost(): JSX.Element {
  const [open, setOpen] = useState(true)
  return open ? <SweepDialog onClose={() => setOpen(false)} /> : <p>The sweep dialog is closed</p>
}

function renderSweep(): void {
  renderWithApp(
    <>
      <SweepHost />
      <Toaster />
    </>
  )
}

const kindGroup = (dialog: HTMLElement, name: string): Promise<HTMLElement> => within(dialog).findByRole('group', { name })
const choice = (group: HTMLElement, name: RegExp): HTMLElement => within(group).getByRole('radio', { name })

describe('the sweep dialog', () => {
  it('counts each kind live, offers VAT returns only history, and sweeps each kind chosen after asking with the totals', async () => {
    const swept: unknown[] = []
    const bridge = installBridge({
      'deadlines.sweep': (req) => {
        const r = req as SweepDeadlinesInput
        if (r.preview) return ok(sweepCounts(r))
        swept.push(r)
        return ok(sweepCounts(r))
      }
    })
    const user = userEvent.setup()
    renderSweep()

    const dialog = await screen.findByRole('dialog', { name: 'Sweep the old open periods' })
    const accounts = await kindGroup(dialog, 'Annual accounts')
    const statements = await kindGroup(dialog, 'Confirmation statement')
    const vat = await kindGroup(dialog, 'VAT return')
    // Every kind is counted at any age first, marking filed where the kind offers it; only those with something past due get a row.
    const previews = callsTo(bridge, 'deadlines.sweep')
    expect(previews).toEqual(
      expect.arrayContaining([
        { kind: 'accounts', olderThanDays: 0, action: 'file_on_due_date', preview: true },
        { kind: 'ct600', olderThanDays: 0, action: 'file_on_due_date', preview: true },
        { kind: 'vat_return', olderThanDays: 0, action: 'historic', preview: true },
        { kind: 'mtd_update', olderThanDays: 0, action: 'historic', preview: true }
      ])
    )
    expect(within(dialog).queryByTestId('sweep-ct600')).toBeNull()
    expect(within(dialog).getByText('11 other kinds of deadline have nothing past due.')).toBeTruthy()
    expect(within(accounts).getByText('120 periods past due with no outcome')).toBeTruthy()

    // Older than 365 days and Leave open to start with: nothing changes until it is chosen.
    expect((within(accounts).getByRole('textbox', { name: 'Older than' }) as HTMLInputElement).value).toBe('365')
    expect(choice(accounts, /^Leave open/).getAttribute('aria-checked')).toBe('true')
    expect(await within(accounts).findByText('100 older than 365 days, left open')).toBeTruthy()
    expect(within(dialog).getByTestId('sweep-total').textContent).toBe('Nothing chosen to change yet')

    // OD-52: VAT returns offer only Treat as history and Leave open.
    expect(within(vat).getAllByRole('radio')).toHaveLength(2)
    expect(within(vat).queryByRole('radio', { name: /^Mark filed/ })).toBeNull()
    expect(within(vat).getByText(/HMRC fills in the real filing dates once it is connected/)).toBeTruthy()
    expect(within(accounts).getAllByRole('radio')).toHaveLength(3)

    // Each choice and each change of days is counted again.
    await user.click(choice(accounts, /^Mark filed on the due date/))
    expect(await within(accounts).findByText('97 older than 365 days to mark filed on the due date; 3 stay open: their due date isn’t after the period’s end')).toBeTruthy()
    await user.click(choice(statements, /^Treat as history/))
    expect(await within(statements).findByText('140 older than 365 days to treat as history')).toBeTruthy()
    const vatDays = within(vat).getByRole('textbox', { name: 'Older than' })
    await user.clear(vatDays)
    expect(await within(vat).findByText('Enter a whole number of days, from 0 to 18,262.')).toBeTruthy()
    await user.type(vatDays, '730')
    expect(await within(vat).findByText('12 older than 730 days, left open')).toBeTruthy()
    expect(callsTo(bridge, 'deadlines.sweep')).toEqual(expect.arrayContaining([{ kind: 'vat_return', olderThanDays: 730, action: 'historic', preview: true }]))
    await waitFor(() => expect(within(dialog).getByTestId('sweep-total').textContent).toBe('237 periods to change'))
    expect(swept).toEqual([])

    // Apply asks with the totals, then sweeps each kind chosen, one call a kind; the toast carries the counts.
    await user.click(within(dialog).getByTestId('sweep-apply'))
    const question = await screen.findByRole('alertdialog', { name: 'Mark 97 accounts periods filed on their due date and treat 140 confirmation statements as history?' })
    expect(swept).toEqual([])
    await user.click(within(question).getByRole('button', { name: 'Sweep' }))
    await waitFor(() =>
      expect(swept).toEqual([
        { kind: 'accounts', olderThanDays: 365, action: 'file_on_due_date' },
        { kind: 'confirmation_statement', olderThanDays: 365, action: 'historic' }
      ])
    )
    expect(await screen.findByText('Swept 237 old open periods')).toBeTruthy()
    expect(screen.getByText('97 accounts periods marked filed on their due date and 140 confirmation statements treated as history. 3 periods left open.')).toBeTruthy()
    expect(await screen.findByText('The sweep dialog is closed')).toBeTruthy()
  })

  it('asks for a choice first, sweeps nothing when the question is cancelled, and stays open saying where a refused sweep stopped', async () => {
    const swept: unknown[] = []
    const bridge = installBridge({
      'deadlines.sweep': (req) => {
        const r = req as SweepDeadlinesInput
        if (r.preview) return ok(sweepCounts(r))
        swept.push(r)
        return r.kind === 'confirmation_statement' ? refuse('read_only', 'Nothing can be changed while AETERNA CRM is read-only.') : ok(sweepCounts(r))
      }
    })
    const user = userEvent.setup()
    renderSweep()
    const dialog = await screen.findByRole('dialog', { name: 'Sweep the old open periods' })
    const accounts = await kindGroup(dialog, 'Annual accounts')
    const statements = await kindGroup(dialog, 'Confirmation statement')
    await within(accounts).findByText('100 older than 365 days, left open')

    await user.click(within(dialog).getByTestId('sweep-apply'))
    expect(await within(dialog).findByText('Choose Mark filed on the due date or Treat as history for at least one kind.')).toBeTruthy()
    expect(screen.queryByRole('alertdialog')).toBeNull()

    await user.click(choice(accounts, /^Treat as history/))
    await user.click(choice(statements, /^Treat as history/))
    await waitFor(() => expect(within(dialog).getByTestId('sweep-total').textContent).toBe('230 periods to change'))

    // Cancelled: nothing is swept.
    await user.click(within(dialog).getByTestId('sweep-apply'))
    const question = await screen.findByRole('alertdialog', { name: 'Treat 90 accounts periods as history and treat 140 confirmation statements as history?' })
    await user.click(within(question).getByRole('button', { name: 'Cancel' }))
    await waitFor(() => expect(screen.queryByRole('alertdialog')).toBeNull())
    expect(swept).toEqual([])

    // Refused part way: the kinds before it are swept and said so, and the dialog stays open saying where it stopped.
    await user.click(within(dialog).getByTestId('sweep-apply'))
    await user.click(within(await screen.findByRole('alertdialog')).getByRole('button', { name: 'Sweep' }))
    expect(await screen.findByText('Swept 90 old open periods')).toBeTruthy()
    expect(await screen.findByText('The sweep stopped at Confirmation statement')).toBeTruthy()
    expect(
      await within(dialog).findByText(
        'The sweep stopped at Confirmation statement: Nothing can be changed while AETERNA CRM is read-only. The kinds before it were swept; the counts show what is left.'
      )
    ).toBeTruthy()
    expect(swept).toEqual([
      { kind: 'accounts', olderThanDays: 365, action: 'historic' },
      { kind: 'confirmation_statement', olderThanDays: 365, action: 'historic' }
    ])
    expect(screen.getByRole('dialog', { name: 'Sweep the old open periods' })).toBeTruthy()
    expect(callsTo(bridge, 'deadlines.sweep').length).toBeGreaterThan(swept.length)
  })

  it('says there is nothing to sweep when no kind has anything past due', async () => {
    const bridge = installBridge({ 'deadlines.sweep': () => ok({ matched: 0, changed: 0 }) })
    renderSweep()
    const dialog = await screen.findByRole('dialog', { name: 'Sweep the old open periods' })
    expect(await within(dialog).findByText('Nothing to sweep')).toBeTruthy()
    expect(within(dialog).queryByRole('group')).toBeNull()
    expect(within(dialog).getByTestId('sweep-apply').hasAttribute('disabled')).toBe(true)
    expect(callsTo(bridge, 'deadlines.sweep')).toHaveLength(14)
  })
})

const USER_ID = 'ab12cd34ef'

/** A workbook the master adapter recognises, chosen through the main-process dialog. */
const workbookFile = (token = 'tok-logins'): ImportFileToken => ({ token, fileName: 'master.xlsx', size: 240_000, adapter: { id: 'master-workbook-v2', label: 'Master client workbook (v2)' }, sheets: [] })

function vaultStatus(over: Partial<VaultStatus> = {}): VaultStatus {
  return {
    setUp: true,
    unlocked: false,
    locksAt: null,
    keyVersion: 1,
    governmentSignIn: { allowed: true, changedBy: null, changedAt: null },
    sheet: { availableUntil: null, last: null, outOfDate: false },
    pausedUntil: null,
    counts: { logins: 0, clientsWithPermission: 0, toFollowUp: 0 },
    can: { manage: true, setUp: false, administer: true },
    ...over
  }
}

/** The Credentials sheet read for one token: one login to load for Alder, one row naming no client here. */
function credentials(token: string, vault: VaultStatus = vaultStatus()): ImportPasswordsPreview {
  return {
    token,
    preview: {
      rows: [
        { index: 0, credId: 'CR-0101', client: { id: 1, code: 'CL0001', name: 'Alder Bakeries Ltd' }, clientRef: 'C0001', platform: 'Xero', loginId: 'alder.books', kind: 'other', flags: [], outcome: 'load' },
        { index: 1, credId: 'CR-0102', client: null, clientRef: 'C0404', platform: 'HMRC online services', loginId: null, kind: 'government_sign_in', flags: [], outcome: 'unknown_client' }
      ],
      rowsRead: 2,
      passwordRows: 1,
      switchOn: true,
      counts: { load: 1, stored: 0, needs_permission: 0, switch_off: 0, unknown_client: 1, duplicate: 0 },
      flagged: { no_user_id: 0, no_password: 0 },
      clientsNeedingPermission: [],
      fingerprint: 'c'.repeat(64)
    },
    vault,
    unmatchedClientIds: ['C0404']
  }
}

const heldLogin = (over: Partial<HeldRow> = {}): HeldRow => heldRow({ id: 7, kind: 'login', sourceRef: 'Credentials row 41 (CR-0102)', clientRef: 'C0404', matchWords: null, masked: 'ab•••', ...over })

async function renderLogins(): Promise<void> {
  const { ReauthHost } = await import('@renderer/components/session/ReauthDialog')
  renderWithApp(
    <>
      <LoginsTab />
      <ReauthHost />
      <Toaster />
    </>
  )
}

describe('the Logins tab', () => {
  it('chooses the workbook and gives its token to the passwords panel, with no preview of the import and no Import', async () => {
    let chosen = 0
    const bridge = installBridge({
      'import.heldList': () => ok([]),
      'import.chooseFile': () => ok(workbookFile(`tok-logins-${++chosen}`)),
      'import.previewPasswords': (req) => ok(credentials((req as { token: string }).token))
    })
    const user = userEvent.setup()
    await renderLogins()

    // Nothing opens at load: the file dialog waits for the button, and the panel for a file.
    expect(await screen.findByText('No logins are held')).toBeTruthy()
    expect(callsTo(bridge, 'import.heldList')).toEqual([{ kind: 'login' }])
    expect(callsTo(bridge, 'import.chooseFile')).toEqual([])
    expect(screen.queryByTestId('passwords-preview')).toBeNull()

    await user.click(screen.getByTestId('logins-choose'))
    expect(await screen.findByTestId('passwords-preview')).toBeTruthy()
    expect(screen.getByText('master.xlsx')).toBeTruthy()
    expect(screen.getByTestId('logins-choose').textContent).toContain('Choose another file…')
    // Only the Credentials sheet: the import itself is never read, and there is nothing to import.
    expect(callsTo(bridge, 'import.preview')).toEqual([])
    expect(screen.queryByTestId('import-commit')).toBeNull()
    expect(screen.queryByRole('button', { name: 'Import' })).toBeNull()

    // The panel as it is under the report: the outcomes, and the vault to unlock before Load.
    await user.click(screen.getByTestId('passwords-preview'))
    expect(await screen.findByTestId('passwords-panel')).toBeTruthy()
    expect(callsTo(bridge, 'import.previewPasswords')).toEqual([{ token: 'tok-logins-1' }])
    expect(screen.getByText('Unlock the vault to load the passwords')).toBeTruthy()
    expect(screen.getByTestId('vault-unlock')).toBeTruthy()
    expect((screen.getByTestId('passwords-load') as HTMLButtonElement).disabled).toBe(true)
    expect(screen.queryByText(USER_ID)).toBeNull()

    // Another file starts the panel afresh, on its own token.
    await user.click(screen.getByTestId('logins-choose'))
    await waitFor(() => expect(screen.queryByTestId('passwords-panel')).toBeNull())
    await user.click(await screen.findByTestId('passwords-preview'))
    await screen.findByTestId('passwords-panel')
    expect(callsTo(bridge, 'import.previewPasswords')).toEqual([{ token: 'tok-logins-1' }, { token: 'tok-logins-2' }])
    expect(callsTo(bridge, 'import.preview')).toEqual([])
  })

  it('keeps the panel’s vault banners: a vault not set up says where to set it up', async () => {
    installBridge({
      'import.heldList': () => ok([]),
      'import.chooseFile': () => ok(workbookFile()),
      'import.previewPasswords': (req) => ok(credentials((req as { token: string }).token, vaultStatus({ setUp: false, keyVersion: 0, can: { manage: true, setUp: true, administer: true } })))
    })
    const user = userEvent.setup()
    await renderLogins()
    await user.click(await screen.findByTestId('logins-choose'))
    await user.click(await screen.findByTestId('passwords-preview'))
    expect(await screen.findByText('The vault hasn’t been set up yet')).toBeTruthy()
    expect(screen.getByRole('button', { name: 'Open Settings → Vault' })).toBeTruthy()
    expect(screen.queryByTestId('vault-unlock')).toBeNull()
  })

  it('shows the flow’s banner for a file that isn’t the workbook, with no passwords panel', async () => {
    let answer: ImportFileToken | null = null
    const bridge = installBridge({
      'import.heldList': () => ok([]),
      'import.chooseFile': () => ok(answer)
    })
    const user = userEvent.setup()
    await renderLogins()

    // A cancelled dialog changes nothing.
    await user.click(await screen.findByTestId('logins-choose'))
    await waitFor(() => expect(callsTo(bridge, 'import.chooseFile')).toHaveLength(1))
    expect(screen.getByText('Choose the workbook')).toBeTruthy()

    answer = { token: 'tok-other', fileName: 'other.xlsx', size: 1024, adapter: null, sheets: ['Sheet1', 'Sheet2'] }
    await user.click(screen.getByTestId('logins-choose'))
    expect(await screen.findByText('This file isn’t laid out like the master workbook, so it can’t be imported')).toBeTruthy()
    expect(screen.getByRole('region', { name: 'Workbook not recognised' })).toBeTruthy()
    expect(screen.getByText(/This file has: Sheet1, Sheet2/)).toBeTruthy()
    expect(screen.queryByTestId('passwords-preview')).toBeNull()
    expect(callsTo(bridge, 'import.previewPasswords')).toEqual([])
    expect(callsTo(bridge, 'import.preview')).toEqual([])
  })

  it('lists the logins held with no client masked, shows one only after the password, and attaches one to a client', async () => {
    let confirmed = 0
    let rows: HeldRow[] = [
      heldLogin(),
      heldLogin({ id: 8, sourceRef: 'Credentials row 42 (CR-0103)', clientRef: 'C0405', status: 'attributed', masked: null, resolvedAt: '2026-11-20T10:00:00.000Z', resolvedBy: { id: 1, name: 'Pat Partner' } })
    ]
    const bridge = installBridge({
      'import.heldList': () => ok(rows),
      'import.revealHeld': (req) =>
        confirmed === 0
          ? refuse('forbidden', 'For your security, enter your password again to show a held user ID.', 'reauth')
          : ok({ id: (req as HeldRevealInput).id, sourceRef: 'Credentials row 41 (CR-0102)', value: { kind: 'login', platform: 'HMRC online services', loginId: USER_ID, lastVerified: '2026-03-31', notes: 'The agent’s own sign-in' } }),
      'auth.reauth': () => {
        confirmed++
        return ok({ until: new Date(Date.now() + 300_000).toISOString() })
      },
      'clients.search': () => ok([BIRCH]),
      'import.attributeHeld': (req) => {
        const r = req as HeldAttributeInput
        rows = rows.map((row) => (row.id === r.id ? { ...row, status: 'attributed', masked: null } : row))
        return ok(attributed(r, { sourceRef: 'Credentials row 41 (CR-0102)', contactId: null }))
      }
    })
    const user = userEvent.setup()
    await renderLogins()

    const cell = await screen.findByTestId('held-login-7')
    expect(callsTo(bridge, 'import.heldList')).toEqual([{ kind: 'login' }])
    const held = within(screen.getByTestId('logins-held'))
    for (const name of ['Row', 'Client ref', 'User ID', 'Expires', 'Status']) expect(held.getByRole('columnheader', { name: new RegExp(`^${name}`) })).toBeTruthy()
    expect(held.getByText('C0404')).toBeTruthy()
    // Masked until Show: the user ID is nowhere on the page.
    expect(within(cell).getByText('ab•••')).toBeTruthy()
    expect(screen.queryByText(USER_ID)).toBeNull()
    expect(within(screen.getByTestId('held-login-8')).getByText('No longer held')).toBeTruthy()
    expect(within(screen.getByTestId('held-login-8')).queryByRole('button')).toBeNull()

    // Refused for want of the password: asked, entered, tried once more; the row expands and the look is said to be recorded.
    await user.click(screen.getByRole('button', { name: 'Show the user ID from Credentials row 41 (CR-0102)' }))
    expect(await screen.findByText('To show a held user ID, confirm it’s you.')).toBeTruthy()
    expect(screen.queryByText(USER_ID)).toBeNull()
    await user.type(screen.getByTestId('reauth-password'), 'a made-up password{Enter}')
    expect(await within(cell).findByText(USER_ID)).toBeTruthy()
    expect(within(cell).getByText('HMRC online services')).toBeTruthy()
    expect(within(cell).getByText('The agent’s own sign-in')).toBeTruthy()
    expect(await screen.findByText('This look is recorded in the audit log')).toBeTruthy()
    expect(callsTo(bridge, 'import.revealHeld')).toEqual([{ id: 7 }, { id: 7 }])
    expect(callsTo(bridge, 'auth.reauth')).toHaveLength(1)

    // Hide folds it back to the masked form.
    await user.click(screen.getByRole('button', { name: 'Hide the user ID from Credentials row 41 (CR-0102)' }))
    expect(within(cell).getByText('ab•••')).toBeTruthy()
    expect(screen.queryByText(USER_ID)).toBeNull()

    // Attach to a client… opens the dialog for the row, and the row reads attached afterwards.
    await user.click(screen.getByRole('button', { name: 'Attach to a client: the login from Credentials row 41 (CR-0102)' }))
    const dialog = await screen.findByRole('dialog', { name: 'Attach the login to a client' })
    expect(within(dialog).getByText('Credentials row 41 (CR-0102)')).toBeTruthy()
    expect(within(dialog).queryByTestId('attach-held-name')).toBeNull()
    await chooseBirch(user, dialog)
    await user.click(within(dialog).getByTestId('attach-held'))
    await waitFor(() => expect(callsTo(bridge, 'import.attributeHeld')).toEqual([{ id: 7, clientId: 9 }]))
    expect(await screen.findByText('Attached to Birch Accountants LLP')).toBeTruthy()
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
    await waitFor(() => expect(within(screen.getByTestId('held-login-7')).getByText('No longer held')).toBeTruthy())
    expect(screen.queryByRole('button', { name: /^Attach to a client/ })).toBeNull()
  })
})
