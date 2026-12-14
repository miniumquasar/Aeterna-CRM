/**
 * Client scoping for the work and billing channels (GAP-SC-09, P1.45):
 * every client-scoped tasks.*, wip.*, invoices.*, receipts.*, billing.*
 * and work.* channel, called as a member of staff the client isn't
 * assigned to, as the one it is, as a manager and as a partner
 * (proveClientScoping(), tests/helpers/access.ts). What a call needs is
 * arranged on the client through the channels, signed in as a partner; an
 * invoice is saved and printed through a stand-in for the save dialog and
 * the printer. Staff also see tasks given to them (docs/05_Schema.md §7.2),
 * and a member of staff can only be given a task on a client they look
 * after, so the outsider is given none of the client's.
 * Made-up data only.
 */
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, afterEach, describe, it } from 'vitest'
import type { Channel, Req, Res } from '@shared/ipc/contract'
import { setBackupPlatform } from '@main/backup/platform'
import { clearSessionBindings } from '@main/ipc/context'
import { clearHandlers } from '@main/ipc/registry'
import { clearJobs } from '@main/jobs'
import { checkClientScoping, proveClientScoping, type ScopeKit } from '../../helpers/access'
import { actorFor } from '../../helpers/db'

/** Where saved invoices go: one folder for the files, removed at the end. */
const savedDir = mkdtempSync(join(tmpdir(), 'aeterna-access-'))
let saved = 0

afterEach(() => {
  clearHandlers()
  clearJobs()
  clearSessionBindings()
  setBackupPlatform(null)
})

afterAll(() => {
  rmSync(savedDir, { recursive: true, force: true })
})

/** Arranges a record through a channel, signed in as a partner. */
async function seed<C extends Channel>(k: ScopeKit, channel: C, req: Req<C>): Promise<Res<C>> {
  k.signInAs('partner')
  return k.ipc.ok(channel, req)
}

/** A task on the client, due next week and with nobody yet (a partner's default). */
const task = async (k: ScopeKit): Promise<number> => (await seed(k, 'tasks.save', { values: { title: 'Made-up: chase the bank statements', clientId: k.clientId, dueDate: '2026-11-06' } })).id

/** An hour and a half of the client's year-end work, billable and not yet on an invoice. */
const entry = async (k: ScopeKit): Promise<number> =>
  (await seed(k, 'wip.save', { values: { clientId: k.clientId, entryDate: '2026-10-30', kind: 'time', description: 'Made-up: year-end accounts', minutes: 90, ratePence: 12000 } })).id

/** A draft invoice for the client's annual accounts. */
const draft = async (k: ScopeKit): Promise<number> =>
  (await seed(k, 'invoices.save', { values: { clientId: k.clientId, lines: [{ description: 'Made-up: annual accounts', netPence: 120000, vatRate: 'standard' }] } })).invoice.id

/** The draft issued: open and owed, due 30 days on. */
const issued = async (k: ScopeKit): Promise<number> => (await seed(k, 'invoices.issue', { id: await draft(k) })).invoice.id

/** Money received from the client, on account. */
const receipt = async (k: ScopeKit, invoiceId: number | null = null): Promise<number> =>
  (await seed(k, 'receipts.save', { values: { clientId: k.clientId, invoiceId, receivedOn: '2026-10-30', amountPence: 50000, method: 'bank_transfer', reference: 'MADE-UP-BACS-1' } })).id

/** The client's annual accounts for the year ended 31 Mar 2026, open: a deadline a task can be about. */
async function accounts(k: ScopeKit): Promise<number> {
  await seed(k, 'clients.update', { id: k.clientId, values: { yearEnd: { month: 3, day: 31 }, incorporationDate: '2014-06-02' } })
  await seed(k, 'clients.saveService', { clientId: k.clientId, values: { service: 'accounts', frequency: 'annual' } })
  const row = k.db.prepare("SELECT id FROM deadlines WHERE client_id = ? AND kind = 'accounts' AND status = 'open' ORDER BY due_date LIMIT 1").get(k.clientId) as { id: number } | undefined
  if (!row) throw new Error('The accounts service gave the client no open accounts deadline.')
  return row.id
}

/** A save dialog that answers with a fresh file in savedDir, and a printer that prints. */
function platform(): void {
  const path = join(savedDir, `invoice-${++saved}.pdf`)
  setBackupPlatform({
    chooseFolder: async () => null,
    chooseBackupFile: async () => null,
    chooseSavePath: async () => path,
    openPath: async () => '',
    renderPdf: async (html) => Buffer.from(html, 'utf8'),
    printHtml: async () => true,
    notify: () => undefined,
    relaunch: () => undefined
  })
}

proveClientScoping({
  // ── Tasks ──
  'tasks.list': {
    arrange: async (k) => {
      await task(k)
      return {}
    },
    shows: (list, k) => list.rows.some((r) => r.client?.id === k.clientId)
  },
  'tasks.get': { arrange: async (k) => ({ id: await task(k) }), shows: 'refused' },
  // The outsider's own client has no tasks.
  'tasks.summary': {
    arrange: async (k) => {
      await task(k)
    },
    shows: (summary) => summary.open > 0
  },
  'tasks.forClient': {
    arrange: async (k) => {
      await task(k)
      return { clientId: k.clientId }
    },
    shows: 'refused'
  },
  'tasks.save': { arrange: (k) => ({ values: { title: 'Made-up: send the engagement letter', clientId: k.clientId } }), shows: 'refused' },
  'tasks.setStatus': { arrange: async (k) => ({ id: await task(k), status: 'in_progress' }), shows: 'refused' },
  'tasks.complete': { arrange: async (k) => ({ ids: [await task(k)] }), shows: 'refused' },
  // Sam Staff looks after the client, so anyone who may see the task can give it to him.
  'tasks.assign': { arrange: async (k) => ({ ids: [await task(k)], userId: actorFor('staff').id }), shows: 'refused' },
  'tasks.delete': { arrange: async (k) => ({ id: await task(k) }), shows: 'refused' },

  // ── Work in progress ──
  'wip.list': {
    arrange: async (k) => {
      await entry(k)
      return {}
    },
    shows: (list, k) => list.rows.some((r) => r.client.id === k.clientId) && list.byClient.some((t) => t.client.id === k.clientId)
  },
  'wip.get': { arrange: async (k) => ({ id: await entry(k) }), shows: 'refused' },
  // The outsider's own client has no work in progress.
  'wip.summary': {
    arrange: async (k) => {
      await entry(k)
    },
    shows: (summary) => summary.unbilledEntries > 0
  },
  'wip.save': {
    arrange: (k) => ({ values: { clientId: k.clientId, entryDate: '2026-10-31', kind: 'fee', description: 'Made-up: payroll bureau fee', valuePence: 4500 } }),
    shows: 'refused'
  },
  'wip.setBillable': { arrange: async (k) => ({ ids: [await entry(k)], billable: false }), shows: 'refused' },
  // A record the practice must keep: partners only.
  'wip.delete': { arrange: async (k) => ({ id: await entry(k) }), shows: 'refused', minRole: 'partner' },
  'wip.bill': { arrange: async (k) => ({ clientId: k.clientId, entryIds: [await entry(k)] }), shows: 'refused' },

  // ── Invoices ──
  'invoices.list': {
    arrange: async (k) => {
      await draft(k)
      return { filter: 'all' }
    },
    shows: (list, k) => list.rows.some((r) => r.client.id === k.clientId)
  },
  'invoices.get': { arrange: async (k) => ({ id: await draft(k) }), shows: 'refused' },
  'invoices.save': { arrange: (k) => ({ values: { clientId: k.clientId, lines: [{ description: 'Made-up: VAT returns', netPence: 30000, vatRate: 'standard' }] } }), shows: 'refused' },
  'invoices.issue': { arrange: async (k) => ({ id: await draft(k) }), shows: 'refused' },
  'invoices.markPaid': { arrange: async (k) => ({ id: await issued(k) }), shows: 'refused' },
  'invoices.reopen': {
    arrange: async (k) => {
      const id = await issued(k)
      await seed(k, 'invoices.markPaid', { id })
      return { id }
    },
    shows: 'refused'
  },
  'invoices.cancel': { arrange: async (k) => ({ id: await issued(k), reason: 'Made-up reason: raised in error' }), shows: 'refused' },
  // A draft goes for anyone who may see the client.
  'invoices.delete': { arrange: async (k) => ({ id: await draft(k) }), shows: 'refused' },
  'invoices.savePdf': {
    arrange: async (k) => {
      platform()
      return { id: await issued(k) }
    },
    shows: 'refused'
  },
  'invoices.print': {
    arrange: async (k) => {
      platform()
      return { id: await issued(k) }
    },
    shows: 'refused'
  },

  // ── Receipts ──
  'receipts.list': {
    arrange: async (k) => {
      await receipt(k)
      return {}
    },
    shows: (list, k) => list.rows.some((r) => r.client.id === k.clientId)
  },
  'receipts.get': { arrange: async (k) => ({ id: await receipt(k) }), shows: 'refused' },
  'receipts.save': { arrange: (k) => ({ values: { clientId: k.clientId, receivedOn: '2026-10-31', amountPence: 25000, method: 'card' } }), shows: 'refused' },
  // A record the practice must keep: partners only.
  'receipts.delete': { arrange: async (k) => ({ id: await receipt(k) }), shows: 'refused', minRole: 'partner' },

  // ── Billing and the client file's Work tab ──
  // The outsider's own client has no invoices.
  'billing.summary': {
    arrange: async (k) => {
      await issued(k)
    },
    shows: (summary) => summary.openInvoices > 0
  },
  'billing.owedByClient': {
    arrange: async (k) => {
      await issued(k)
    },
    shows: (balances, k) => balances.some((b) => b.client.id === k.clientId)
  },
  'work.forClient': {
    arrange: async (k) => {
      await task(k)
      await entry(k)
      await issued(k)
      return { clientId: k.clientId }
    },
    shows: 'refused'
  }
})

describe('client scoping, by a second route', () => {
  it('tasks.list keeps a member of staff to the clients assigned to them when asked for one client, or for done tasks', async () => {
    await checkClientScoping('tasks.list', {
      arrange: async (k) => {
        await task(k)
        return { clientId: k.clientId }
      },
      shows: (list, k) => list.rows.some((r) => r.client?.id === k.clientId)
    })
    await checkClientScoping('tasks.list', {
      arrange: async (k) => {
        await seed(k, 'tasks.setStatus', { id: await task(k), status: 'done' })
        return { view: 'done' }
      },
      shows: (list, k) => list.rows.some((r) => r.client?.id === k.clientId)
    })
  })

  it('tasks.save keeps a member of staff to the clients assigned to them when changing a task, or adding one about a deadline', async () => {
    await checkClientScoping('tasks.save', {
      arrange: async (k) => ({ id: await task(k), values: { title: 'Made-up: chase the bank statements again' } }),
      shows: 'refused'
    })
    // The deadline brings its client with it.
    await checkClientScoping('tasks.save', {
      arrange: async (k) => ({ values: { title: 'Made-up: draft the accounts', deadlineId: await accounts(k) } }),
      shows: 'refused'
    })
  })

  it('wip.list keeps a member of staff to the clients assigned to them when asked for one client', () =>
    checkClientScoping('wip.list', {
      arrange: async (k) => {
        await entry(k)
        return { clientId: k.clientId, show: 'all' }
      },
      shows: (list, k) => list.rows.some((r) => r.client.id === k.clientId)
    }))

  it('wip.save keeps a member of staff to the clients assigned to them when changing an entry', () =>
    checkClientScoping('wip.save', {
      arrange: async (k) => ({ id: await entry(k), values: { description: 'Made-up: year-end accounts and tax' } }),
      shows: 'refused'
    }))

  it('invoices.list keeps a member of staff to the clients assigned to them when asked for one client', () =>
    checkClientScoping('invoices.list', {
      arrange: async (k) => {
        await issued(k)
        return { clientId: k.clientId }
      },
      shows: (list, k) => list.rows.some((r) => r.client.id === k.clientId)
    }))

  it('invoices.save keeps a member of staff to the clients assigned to them when changing a draft', () =>
    checkClientScoping('invoices.save', {
      arrange: async (k) => ({ id: await draft(k), values: { reference: 'MADE-UP-PO-1' } }),
      shows: 'refused'
    }))

  // An issued invoice is a record the practice must keep: partners only.
  it('invoices.delete keeps an issued invoice to partners', () => checkClientScoping('invoices.delete', { arrange: async (k) => ({ id: await issued(k) }), shows: 'refused', minRole: 'partner' }))

  it('receipts.list keeps a member of staff to the clients assigned to them when asked for one client, or one invoice', async () => {
    await checkClientScoping('receipts.list', {
      arrange: async (k) => {
        await receipt(k)
        return { clientId: k.clientId }
      },
      shows: (list, k) => list.rows.some((r) => r.client.id === k.clientId)
    })
    await checkClientScoping('receipts.list', {
      arrange: async (k) => {
        const invoiceId = await issued(k)
        await receipt(k, invoiceId)
        return { invoiceId }
      },
      shows: (list, k) => list.rows.some((r) => r.client.id === k.clientId)
    })
  })

  it('receipts.save keeps a member of staff to the clients assigned to them when changing a receipt', () =>
    checkClientScoping('receipts.save', {
      arrange: async (k) => ({ id: await receipt(k), values: { reference: 'MADE-UP-BACS-2' } }),
      shows: 'refused'
    }))
})
