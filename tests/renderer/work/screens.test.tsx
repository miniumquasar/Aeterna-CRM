// @vitest-environment jsdom
/**
 * The work screens with a fake main process: Tasks (groups with counts,
 * the quick add, Done with Undo, the empty state), Work in progress (the
 * totals and Bill), Billing (the tiles, a problem in their place with Try
 * again, the invoice chips, an issued
 * invoice's details and Record a receipt), the client file's Work tab and
 * Go to…. Made-up data only.
 */
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { cleanup, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import type { ClientWork, InvoiceDetail, InvoiceList, InvoiceRow, ReceivablesSummary, TaskList, TaskRow, TaskSummary, WipEntry, WipList } from '@shared/contracts/work'
import BillingScreen from '@renderer/screens/work/BillingScreen'
import ClientWorkTab from '@renderer/screens/work/ClientWorkTab'
import TasksScreen from '@renderer/screens/work/TasksScreen'
import WipScreen from '@renderer/screens/work/WipScreen'
import { useBillingState } from '@renderer/screens/work/billingState'
import { workSearchProvider } from '@renderer/screens/work/searchProvider'
import { useTasksState } from '@renderer/screens/work/tasksState'
import { useWipState } from '@renderer/screens/work/wipState'
import { useRouter } from '@renderer/stores/router'
import { Toaster } from '@renderer/components/layout/Toaster'
import { callsTo, installBridge, ok, refuse, renderWithApp } from '../clients/kit'

const TODAY = '2026-10-27'
const CLIENT = { id: 1, code: 'CL0001', name: 'Alder Bakeries Ltd', noLonger: null }
const ME = { id: 1, name: 'Pat Partner' }
const SAM = { id: 3, name: 'Sam Staff' }

function task(over: Partial<TaskRow>): TaskRow {
  return {
    id: 10,
    title: 'Chase the bank statements',
    notes: null,
    client: CLIENT,
    deadline: null,
    assignee: SAM,
    dueDate: '2026-10-20',
    daysLeft: -7,
    group: 'overdue',
    priority: 'normal',
    status: 'open',
    doneAt: null,
    doneBy: null,
    createdBy: ME,
    createdAt: '2026-10-01T09:00:00.000Z',
    updatedAt: '2026-10-01T09:00:00.000Z',
    can: { change: true, delete: true },
    ...over
  }
}
const late = task({})
const soon = task({ id: 11, title: 'Send the fee letter', dueDate: '2026-10-30', daysLeft: 3, group: 'week', priority: 'high', assignee: ME, client: null })
const taskList = (rows: TaskRow[]): TaskList => ({
  rows,
  total: rows.length,
  facets: { groups: { overdue: 1, today: 0, week: 1, later: 0, none: 0 }, mine: 1, unassigned: 0, people: [{ ...ME, count: 1 }, { ...SAM, count: 1 }] },
  today: TODAY,
  canAssign: true
})
const taskSummary: TaskSummary = { open: 2, overdue: 1, dueToday: 0, dueThisWeek: 1, mine: { open: 1, overdue: 0, dueToday: 0, dueThisWeek: 1 }, today: TODAY }

function invoice(over: Partial<InvoiceRow>): InvoiceRow {
  return {
    id: 5,
    number: 'INV-0005',
    kind: 'invoice',
    status: 'open',
    standing: 'overdue',
    client: CLIENT,
    invoiceDate: '2026-09-01',
    dueDate: '2026-10-01',
    daysOverdue: 26,
    netPence: 100000,
    vatPence: 20000,
    grossPence: 120000,
    owedPence: 70000,
    reference: 'PO 77',
    creditsInvoice: null,
    paidOn: null,
    issuedAt: '2026-09-01T10:00:00.000Z',
    updatedAt: '2026-09-01T10:00:00.000Z',
    can: { editLines: false, editDetails: true, issue: false, markPaid: true, reopen: false, cancel: true, delete: true, creditNote: true },
    ...over
  }
}
const detail: InvoiceDetail = {
  ...invoice({}),
  lines: [{ id: 1, position: 1, description: 'Annual accounts', service: 'accounts', netPence: 100000, vatRate: 'standard', vatPence: 20000, grossPence: 120000 }],
  notes: 'Pay by BACS',
  cancelledReason: null,
  cancelledAt: null,
  issuedBy: ME,
  createdBy: ME,
  createdAt: '2026-09-01T09:00:00.000Z',
  clientAddressLines: ['1 Mill Lane', 'Leeds'],
  receipts: [{ id: 9, client: CLIENT, invoice: { id: 5, number: 'INV-0005' }, receivedOn: '2026-10-10', amountPence: 50000, method: 'bank_transfer', reference: 'BACS', notes: null, recordedBy: ME, createdAt: '', updatedAt: '', can: { edit: true, delete: true } }],
  creditNotes: [],
  creditedPence: 0,
  wipEntries: 2,
  firm: { name: 'Alder & Birch LLP', addressLines: [], email: null, phone: null, website: null, vatNumber: null, companyNumber: null },
  licenceHolder: null
}
const summary: ReceivablesSummary = {
  invoicedPence: 120000,
  creditedPence: 0,
  receivedPence: 50000,
  owedPence: 70000,
  overduePence: 70000,
  creditPence: 0,
  aged: { current: 0, days1to30: 70000, days31to60: 0, days61to90: 0, over90: 0 },
  openInvoices: 1,
  overdueInvoices: 1,
  clientsOwing: 1,
  draftInvoices: 1,
  unbilledWipPence: 18000,
  today: TODAY
}
const invoiceList = (rows: InvoiceRow[]): InvoiceList => ({ rows, total: rows.length, counts: { open: 1, overdue: 1, draft: 1, paid: 0, cancelled: 0, all: 2 }, today: TODAY, canDelete: true })

function wip(over: Partial<WipEntry>): WipEntry {
  return {
    id: 20,
    client: CLIENT,
    entryDate: '2026-10-20',
    kind: 'time',
    description: 'Bookkeeping',
    service: 'bookkeeping',
    serviceLabel: 'Bookkeeping',
    minutes: 90,
    ratePence: 12000,
    valuePence: 18000,
    billable: true,
    person: SAM,
    invoice: null,
    createdAt: '',
    updatedAt: '',
    can: { change: true, delete: true },
    ...over
  }
}
const wipList: WipList = {
  rows: [wip({})],
  total: 1,
  totals: { unbilledPence: 18000, unbilledMinutes: 90, unbilledEntries: 1, notBillablePence: 0, billedPence: 0 },
  byClient: [{ client: CLIENT, unbilledPence: 18000, unbilledMinutes: 90, entries: 1, oldest: '2026-10-20' }],
  people: [SAM],
  today: TODAY,
  canDelete: true
}

const clientWork: ClientWork = {
  client: CLIENT,
  tasks: { open: [late], done: 2 },
  wip: { unbilled: [wip({})], unbilledPence: 18000, unbilledMinutes: 90, billedPence: 0, notBillablePence: 0 },
  invoices: [invoice({})],
  receipts: detail.receipts,
  balance: { clientId: 1, invoicedPence: 120000, creditedPence: 0, receivedPence: 50000, owedPence: 70000, overduePence: 70000, creditPence: 0, aged: summary.aged, openInvoices: 1, overdueInvoices: 1 },
  today: TODAY
}

beforeEach(() => {
  useRouter.getState().reset()
  useTasksState.getState().reset()
  useWipState.getState().reset()
  useBillingState.getState().reset()
})

afterEach(() => {
  cleanup()
  delete window.aeterna
})

describe('the Tasks screen', () => {
  it('lists open tasks by group with their counts, and the subtitle from the summary', async () => {
    installBridge({ 'tasks.list': () => ok(taskList([late, soon])), 'tasks.summary': () => ok(taskSummary), 'people.directory': () => ok([ME, SAM]) })
    renderWithApp(<TasksScreen params={{}} />)
    expect(await screen.findByText('2 open tasks · 1 overdue')).toBeTruthy()
    expect(screen.getByRole('heading', { name: /^Overdue/ })).toBeTruthy()
    expect(screen.getByRole('heading', { name: /^Next 7 days/ })).toBeTruthy()
    const overdue = within(screen.getByRole('table', { name: 'Overdue' }))
    expect(overdue.getByText('Chase the bank statements')).toBeTruthy()
    expect(overdue.getByText('7 days overdue')).toBeTruthy()
    expect(screen.getByRole('button', { name: 'Mine 1' })).toBeTruthy()
    expect(within(screen.getByRole('table', { name: 'Next 7 days' })).getByText('High')).toBeTruthy()
  })

  it('adds a task from the quick box with Enter, for the person signed in', async () => {
    const bridge = installBridge({
      'tasks.list': () => ok(taskList([late])),
      'tasks.summary': () => ok(taskSummary),
      'people.directory': () => ok([ME, SAM]),
      'tasks.save': () => ok(task({ id: 12, title: 'Ring the client', assignee: ME }))
    })
    const user = userEvent.setup()
    renderWithApp(
      <>
        <TasksScreen params={{}} />
        <Toaster />
      </>
    )
    await screen.findByText('Chase the bank statements')
    await user.type(screen.getByTestId('task-quick'), 'Ring the client{Enter}')
    await waitFor(() => expect(callsTo(bridge, 'tasks.save')).toEqual([{ values: { title: 'Ring the client', clientId: null, assigneeId: 1 } }]))
    expect(await screen.findByText('Task added')).toBeTruthy()
  })

  it('adds a task once when Enter is pressed again before the first add has finished', async () => {
    let finish: (v: unknown) => void = () => undefined
    const bridge = installBridge({
      'tasks.list': () => ok(taskList([late])),
      'tasks.summary': () => ok(taskSummary),
      'people.directory': () => ok([ME, SAM]),
      'tasks.save': () => new Promise((r) => (finish = r))
    })
    const user = userEvent.setup()
    renderWithApp(
      <>
        <TasksScreen params={{}} />
        <Toaster />
      </>
    )
    await screen.findByText('Chase the bank statements')
    await user.type(screen.getByTestId('task-quick'), 'Ring the client{Enter}{Enter}')
    await user.keyboard('{Enter}')
    finish(ok(task({ id: 12, title: 'Ring the client', assignee: ME })))
    expect(await screen.findByText('Task added')).toBeTruthy()
    expect(callsTo(bridge, 'tasks.save')).toHaveLength(1)
  })

  it('marks a task done from its row and offers Undo', async () => {
    const bridge = installBridge({
      'tasks.list': () => ok(taskList([late])),
      'tasks.summary': () => ok(taskSummary),
      'people.directory': () => ok([ME, SAM]),
      'tasks.setStatus': (req) => ok(task({ status: (req as { status: 'done' | 'open' }).status }))
    })
    const user = userEvent.setup()
    renderWithApp(
      <>
        <TasksScreen params={{}} />
        <Toaster />
      </>
    )
    await user.click(await screen.findByRole('button', { name: 'Mark “Chase the bank statements” done' }))
    await waitFor(() => expect(callsTo(bridge, 'tasks.setStatus')).toEqual([{ id: 10, status: 'done' }]))
    await user.click(await screen.findByRole('button', { name: 'Undo' }))
    await waitFor(() => expect(callsTo(bridge, 'tasks.setStatus')).toEqual([{ id: 10, status: 'done' }, { id: 10, status: 'open' }]))
  })

  it('opens a new task for a client from a link, and says when there is nothing to do', async () => {
    installBridge({
      'tasks.list': () => ok(taskList([])),
      'tasks.summary': () => ok({ ...taskSummary, open: 0, overdue: 0, dueThisWeek: 0 }),
      'people.directory': () => ok([ME, SAM]),
      'clients.get': () => ok({ id: 1, name: 'Alder Bakeries Ltd', code: 'CL0001' }),
      'deadlines.forClient': () => ok({ open: [], done: [] })
    })
    renderWithApp(<TasksScreen params={{ clientId: 1, new: 'task' }} />)
    await screen.findByRole('dialog', { name: 'New task' })
    expect(await screen.findByText('Alder Bakeries Ltd')).toBeTruthy()
    expect(useRouter.getState().location).toEqual({ id: 'tasks', params: {} })
    expect(await screen.findByRole('heading', { name: 'Nothing to do' })).toBeTruthy()
  })

  it('says it is opening a task from a link, shows a problem with Try again if it can’t be read, then opens it', async () => {
    let answer: (v: unknown) => void = () => undefined
    let asked = 0
    const bridge = installBridge({
      'tasks.list': () => ok(taskList([late])),
      'tasks.summary': () => ok(taskSummary),
      'people.directory': () => ok([ME, SAM]),
      'tasks.get': () => (asked++ === 0 ? new Promise((r) => (answer = r)) : ok(late))
    })
    const user = userEvent.setup()
    renderWithApp(<TasksScreen params={{ task: 10 }} />)
    const opening = await screen.findByRole('dialog', { name: 'Task' })
    expect(within(opening).getByText('Opening the task…')).toBeTruthy()
    answer(refuse('unavailable', 'The database is busy.'))
    const problem = await within(await screen.findByRole('dialog', { name: 'Task' })).findByRole('alert')
    expect(within(problem).getByText('The task couldn’t be opened')).toBeTruthy()
    expect(within(problem).getByText('The database is busy.')).toBeTruthy()
    await user.click(within(problem).getByRole('button', { name: 'Try again' }))
    expect(await screen.findByDisplayValue('Chase the bank statements')).toBeTruthy()
    expect(screen.queryByText('The task couldn’t be opened')).toBeNull()
    expect(callsTo(bridge, 'tasks.get')).toEqual([{ id: 10 }, { id: 10 }])
  })
})

describe('Work in progress', () => {
  it('shows the totals and the clients with unbilled work, and bills a client after asking', async () => {
    const bridge = installBridge({
      'wip.list': () => ok(wipList),
      'people.directory': () => ok([ME, SAM]),
      'wip.bill': () => ok({ invoice: { ...detail, id: 7, number: null, status: 'draft', standing: 'draft' }, note: '1 entry is on the draft. Check the lines, then issue it.' })
    })
    const user = userEvent.setup()
    renderWithApp(
      <>
        <WipScreen params={{}} />
        <Toaster />
      </>
    )
    expect(await screen.findByText('£180.00 unbilled across 1 client')).toBeTruthy()
    expect(screen.getByText(/1h 30m at £120\.00 an hour/)).toBeTruthy()
    await user.click(screen.getByRole('button', { name: 'Bill Alder Bakeries Ltd' }))
    const question = await screen.findByRole('alertdialog', { name: 'Bill 1 entry for Alder Bakeries Ltd?' })
    await user.click(within(question).getByRole('button', { name: 'Make the draft invoice' }))
    await waitFor(() => expect(callsTo(bridge, 'wip.bill')).toEqual([{ clientId: 1, allUnbilled: true }]))
    expect(await screen.findByText('Draft invoice made for Alder Bakeries Ltd')).toBeTruthy()
    // Main picks every unbilled entry itself, so the screen never lists them first (R-05).
    expect(callsTo(bridge, 'wip.list').some((req) => (req as { limit?: number }).limit !== undefined)).toBe(false)
  })

  it('says there is nothing unbilled when main finds nothing left to bill for the client', async () => {
    const bridge = installBridge({
      'wip.list': () => ok(wipList),
      'people.directory': () => ok([ME, SAM]),
      'wip.bill': () => refuse('conflict', 'There is no unbilled work in progress for this client to bill.')
    })
    const user = userEvent.setup()
    renderWithApp(
      <>
        <WipScreen params={{}} />
        <Toaster />
      </>
    )
    await user.click(await screen.findByRole('button', { name: 'Bill Alder Bakeries Ltd' }))
    const question = await screen.findByRole('alertdialog', { name: 'Bill 1 entry for Alder Bakeries Ltd?' })
    expect(within(question).getByText(/A draft invoice for £180\.00 is made/)).toBeTruthy()
    await user.click(within(question).getByRole('button', { name: 'Make the draft invoice' }))
    await waitFor(() => expect(callsTo(bridge, 'wip.bill')).toEqual([{ clientId: 1, allUnbilled: true }]))
    expect(await screen.findByText('Nothing unbilled for Alder Bakeries Ltd')).toBeTruthy()
    expect(screen.queryByText('The draft invoice couldn’t be made')).toBeNull()
  })
})

describe('Billing', () => {
  it('shows the figures, the invoice chips with counts and the standing of each invoice', async () => {
    installBridge({ 'billing.summary': () => ok(summary), 'invoices.list': () => ok(invoiceList([invoice({}), invoice({ id: 6, number: null, status: 'draft', standing: 'draft', owedPence: 0, daysOverdue: null, dueDate: null, invoiceDate: null })])) })
    renderWithApp(<BillingScreen params={{}} />)
    expect(await screen.findByText('£700.00 owed by 1 client · £700.00 overdue on 1 invoice')).toBeTruthy()
    expect(screen.getByRole('radio', { name: 'Overdue · 1' })).toBeTruthy()
    expect(screen.getByRole('radio', { name: 'Drafts · 1' })).toBeTruthy()
    const table = within(screen.getByRole('table', { name: 'Invoices' }))
    expect(table.getByText('INV-0005')).toBeTruthy()
    expect(table.getByText('26 days overdue')).toBeTruthy()
    expect(table.getByRole('button', { name: 'Open the draft for Alder Bakeries Ltd to issue it' })).toBeTruthy()
    expect(screen.getByRole('img', { name: '1 to 30 days: £700.00' })).toBeTruthy()
  })

  it('shows a problem with Try again in place of the totals when they can’t be worked out, and the tabs still work', async () => {
    let answered = 0
    const bridge = installBridge({
      'billing.summary': () => (answered++ === 0 ? refuse('unavailable', 'The database is busy.') : ok(summary)),
      'invoices.list': () => ok(invoiceList([invoice({})]))
    })
    const user = userEvent.setup()
    renderWithApp(<BillingScreen params={{}} />)
    const problem = await screen.findByRole('alert')
    expect(within(problem).getByText('The totals couldn’t be worked out')).toBeTruthy()
    expect(within(problem).getByText('The database is busy.')).toBeTruthy()
    expect(screen.queryByText('Held on account')).toBeNull()
    expect(screen.queryByText('Unbilled work')).toBeNull()
    expect(within(screen.getByRole('table', { name: 'Invoices' })).getByText('INV-0005')).toBeTruthy()
    await user.click(within(problem).getByRole('button', { name: 'Try again' }))
    expect(await screen.findByText('£700.00 owed by 1 client · £700.00 overdue on 1 invoice')).toBeTruthy()
    expect(screen.queryByText('The totals couldn’t be worked out')).toBeNull()
    expect(callsTo(bridge, 'billing.summary')).toHaveLength(2)
  })

  it('opens an invoice from a link, shows its lines and what is owed, and records a receipt against it', async () => {
    const bridge = installBridge({
      'billing.summary': () => ok(summary),
      'invoices.list': () => ok(invoiceList([invoice({})])),
      'invoices.get': () => ok(detail),
      'clients.get': () => ok({ id: 1, name: 'Alder Bakeries Ltd', code: 'CL0001' }),
      'receipts.save': () => ok({ ...detail.receipts[0], id: 10, amountPence: 70000 })
    })
    const user = userEvent.setup()
    renderWithApp(
      <>
        <BillingScreen params={{ tab: 'invoices', invoice: 5 }} />
        <Toaster />
      </>
    )
    const dialog = await screen.findByRole('dialog', { name: 'Invoice INV-0005' })
    expect(within(dialog).getByText('Annual accounts')).toBeTruthy()
    expect(within(dialog).getByText('Still owed')).toBeTruthy()
    expect(within(dialog).getByText('2 work in progress entries billed on it.')).toBeTruthy()
    expect(useRouter.getState().location).toEqual({ id: 'billing', params: { tab: 'invoices' } })
    await user.click(within(dialog).getByTestId('invoice-receipt'))
    const receipt = await screen.findByRole('dialog', { name: 'Record a receipt' })
    expect((within(receipt).getByRole('combobox', { name: 'For' }) as HTMLSelectElement).value).toBe('5')
    expect(within(receipt).getByText('£700.00 still owed on INV-0005')).toBeTruthy()
    await user.click(within(receipt).getByTestId('receipt-save'))
    await waitFor(() => expect(callsTo(bridge, 'receipts.save')).toHaveLength(1))
    expect(callsTo(bridge, 'receipts.save')[0]).toMatchObject({ values: { clientId: 1, invoiceId: 5, amountPence: 70000 } })
    expect(await screen.findByText('£700.00 recorded')).toBeTruthy()
  })

  it('shows the credited total main works out, not a sum of the credit notes it lists', async () => {
    // The only credit note listed is a draft, which a sum in the screen would leave out; main's £200.00 is shown.
    const draftNote = invoice({ id: 6, number: 'CN-0001', kind: 'credit_note', status: 'draft', grossPence: 30000, owedPence: 0, creditsInvoice: { id: 5, number: 'INV-0005' } })
    installBridge({
      'billing.summary': () => ok(summary),
      'invoices.list': () => ok(invoiceList([invoice({})])),
      'invoices.get': () => ok({ ...detail, owedPence: 50000, creditNotes: [draftNote], creditedPence: 20000 }),
      'clients.get': () => ok({ id: 1, name: 'Alder Bakeries Ltd', code: 'CL0001' })
    })
    renderWithApp(<BillingScreen params={{ tab: 'invoices', invoice: 5 }} />)
    const dialog = await screen.findByRole('dialog', { name: 'Invoice INV-0005' })
    expect(within(dialog).getByText('Credited')).toBeTruthy()
    expect(within(dialog).getByText('minus £200.00')).toBeTruthy()
    expect(within(dialog).getByText('minus £500.00')).toBeTruthy()
  })
})

describe('the client file’s Work tab', () => {
  it('shows the balance, open tasks, unbilled work, invoices and receipts', async () => {
    installBridge({ 'work.forClient': () => ok(clientWork) })
    renderWithApp(<ClientWorkTab clientId={1} />)
    expect(await screen.findByText('1 open task · 2 done')).toBeTruthy()
    expect(screen.getByText('£180.00 unbilled')).toBeTruthy()
    expect(within(screen.getByRole('table', { name: 'Invoices' })).getByText('INV-0005')).toBeTruthy()
    expect(within(screen.getByRole('table', { name: 'Receipts' })).getByText(/BACS/)).toBeTruthy()
    expect(screen.getByRole('button', { name: 'Bill unbilled' })).toBeTruthy()
  })
})

describe('Go to…', () => {
  it('finds invoices by number and open tasks by words', async () => {
    installBridge({ 'invoices.list': () => ok(invoiceList([invoice({})])), 'tasks.list': () => ok(taskList([late])) })
    const results = await workSearchProvider.search('inv-0005', { role: 'partner', dev: false, navigate: () => undefined })
    expect(results.map((r) => r.title)).toEqual(['INV-0005 · Alder Bakeries Ltd', 'Chase the bank statements'])
    expect(results[0].subtitle).toBe('£1,200.00 · Overdue · 1 Sep 2026')
    const visited: unknown[] = []
    results[0].perform({ role: 'partner', dev: false, navigate: (id, params) => visited.push([id, params]) })
    results[1].perform({ role: 'partner', dev: false, navigate: (id, params) => visited.push([id, params]) })
    expect(visited).toEqual([
      ['billing', { tab: 'invoices', invoice: 5 }],
      ['tasks', { task: 10 }]
    ])
    expect((await workSearchProvider.search('my', { role: 'partner', dev: false, navigate: () => undefined }))[0].title).toBe('My tasks')
  })
})
