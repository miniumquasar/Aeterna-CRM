/**
 * Client scoping for the import, insights, analytics and integrations
 * channels (GAP-SC-09, P1.47, P1.47d): the client-scoped import.*, data.*,
 * activity.day, calendar.range, risk.*, forecast.get, reports.*,
 * companiesHouse.*, assistant.* and notifications.* channels, home.summary
 * and activity.health, called as a member of staff
 * the client isn't assigned to, as the one it is, as a manager and as a
 * partner (proveClientScoping(), tests/helpers/access.ts). Forecast and
 * Reports are for managers and partners (OD-3 (a)), so both members of staff
 * are refused them. What a call
 * needs is arranged on the client through the channels, signed in as a
 * partner, except a deadline whose dates a test chooses, a change
 * Companies House noticed, a done notice an earlier version of the app
 * could leave on the outsider's bell and an email address the import held
 * back, written to their tables as the rules, the watch, the checks and the
 * import write them (the held address sealed as the import seals it).
 *
 * Attaching a held row to a client (import.attributeHeld, 07 §7.3) is for
 * partners only, on a client they may work on, so both members of staff and
 * the manager are refused it, and whoever is refused leaves the row held,
 * with its value, and the client without a new contact (pinned below).
 *
 * The workbook import is the made-up master workbook (tests/fixtures), on
 * its own day, for partners only (OD-4 (b)), so both members of staff and
 * the manager are refused every import channel; the file dialog, the save
 * dialog and the PDF printer are stand-ins; Companies House is a stand-in
 * answering from hand-written fixtures; the assistant's model is a stand-in
 * Ollama on this PC; and the vault's key is derived cheaply. Nothing here
 * reaches the network.
 *
 * Companies House's search and company page name the client holding a
 * company number only to someone who may see it (P1.47b, pinned below), and
 * a notice about a client leaves the bell of the member of staff it moved
 * from, so the notifications channels and the counts on Home and Activity
 * no longer show it to them (P1.47c, pinned below). P1.47d proves both here,
 * the bell's channels with a second route in which the client has moved from
 * the outsider to Sam Staff, which empties the access matrix's pending list.
 * Made-up data only.
 */
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { createServer, type Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import type { Channel, Req, Res } from '@shared/ipc/contract'
import { setBackupPlatform } from '@main/backup/platform'
import { HELD_PAYLOAD_CONTEXT } from '@main/import/core/project'
import { setImportPlatform } from '@main/import/platform'
import { clearSelections } from '@main/import/selections'
import { ollamaAddress, setOllamaAddress } from '@main/integrations/assistant/ollama'
import { clearSessionBindings } from '@main/ipc/context'
import { configureCompaniesHouseWatch } from '@main/ipc/integrations'
import { clearHandlers } from '@main/ipc/registry'
import { clearJobs } from '@main/jobs'
import { reviewNotices } from '@main/records/aml/checks'
import { authorisationNotices } from '@main/references/authorisations'
import { resetVault, setVaultKdf } from '@main/references/vault'
import { encryptField } from '@main/security/field-crypto'
import { refreshNotifications } from '@main/services/scheduler'
import { CALLERS, OUTSIDER, checkClientScoping, proveClientScoping, scopeKit, type Caller, type ScopeKit } from '../../helpers/access'
import { actorFor } from '../../helpers/db'
import { registerAllForTest } from '../../helpers/ipc'
import { NOW as WORKBOOK_DAY, fixtureFile } from '../import/helpers'
import { alphaRoutes, fakeCompaniesHouse } from '../integrations/helpers'

/** Cheap scrypt for the vault's key while this file runs. */
setVaultKdf({ N: 2 ** 12, r: 8, p: 1 })

/** Where the exports go: one folder, removed at the end. */
const exportsDir = mkdtempSync(join(tmpdir(), 'aeterna-access-'))
let exported = 0

/** The made-up master workbook, written once. */
let workbook = ''

/** A stand-in Companies House, answering for ALPHA TRADING LTD (01234567). */
const companiesHouse = fakeCompaniesHouse(alphaRoutes())

/**
 * A stand-in Ollama: every answer is "Made-up answer." unless `lookUp`
 * names a client, when the first answer asks the assistant's get_client
 * look-up for it.
 */
let ollama: Server | null = null
const originalOllama = ollamaAddress()
let lookUp: number | null = null

beforeAll(async () => {
  workbook = (await fixtureFile()).path
  ollama = createServer((req, res) => {
    let body = ''
    req.on('data', (c) => (body += c))
    req.on('end', () => {
      if (req.url !== '/api/generate') {
        res.statusCode = 404
        res.end('{}')
        return
      }
      const prompt = String((JSON.parse(body) as { prompt?: string }).prompt ?? '')
      const ask = lookUp !== null && !prompt.includes('Tool result for')
      res.end(JSON.stringify({ response: ask ? `{"tool": "get_client", "args": {"client": "${lookUp}"}}` : 'Made-up answer.' }))
    })
  })
  // Like Ollama, whose server sets no idle timeout, the stand-in keeps an idle connection open until the app
  // closes it (P4.2a). With Node's default it closed one after 6 seconds idle, by a timer in this process,
  // while the app keeps it for the next question and drops it after 4 by a timer of its own. The tests
  // between two questions hold the event loop without a break, for over 6 seconds on a busy PC, so neither
  // timer ran: the next question went out on the kept connection, the stand-in's overdue timer closed it
  // before reading the question, and the assistant was refused as not running.
  ollama.keepAliveTimeout = 0
  await new Promise<void>((r) => ollama!.listen(0, '127.0.0.1', () => r()))
  setOllamaAddress('127.0.0.1', (ollama.address() as AddressInfo).port)
})

beforeEach(() => {
  setImportPlatform({ chooseWorkbook: async () => workbook })
  configureCompaniesHouseWatch({ http: { http: companiesHouse.http }, paceMs: 0, backOffMs: 0 })
})

afterEach(() => {
  clearHandlers()
  clearJobs()
  clearSessionBindings()
  clearSelections()
  setImportPlatform(null)
  setBackupPlatform(null)
  configureCompaniesHouseWatch({})
  resetVault()
  lookUp = null
})

afterAll(async () => {
  setVaultKdf(null)
  setOllamaAddress(originalOllama.host, originalOllama.port)
  if (ollama) {
    ollama.closeAllConnections()
    await new Promise<void>((r) => ollama!.close(() => r()))
  }
  rmSync(exportsDir, { recursive: true, force: true })
})

/** Arranges a record through a channel, signed in as a partner unless someone else is named. */
async function seed<C extends Channel>(k: ScopeKit, channel: C, req: Req<C>, who: Caller = 'partner'): Promise<Res<C>> {
  k.signInAs(who)
  return k.ipc.ok(channel, req)
}

const nameOf = (k: ScopeKit): string => (k.db.prepare('SELECT name FROM clients WHERE id = ?').get(k.clientId) as { name: string }).name

/** A save dialog that answers with a fresh file in the exports folder, and a printer that "draws" the page as its own text. */
function saveDialog(extension: string): string {
  const path = join(exportsDir, `export-${++exported}.${extension}`)
  setBackupPlatform({
    chooseFolder: async () => null,
    chooseBackupFile: async () => null,
    chooseSavePath: async () => path,
    openPath: async () => '',
    renderPdf: async (html: string) => Buffer.from(html, 'utf8'),
    printHtml: async () => true,
    notify: () => undefined,
    relaunch: () => undefined
  })
  return path
}

const savedHas = (r: { saved: boolean; path: string | null }, text: string): boolean => r.saved && r.path !== null && readFileSync(r.path, 'utf8').includes(text)

// ── The workbook import: partners only (OD-4 (b)) ──

/** The workbook chosen through the stand-in file dialog. */
const chosen = async (k: ScopeKit): Promise<string> => {
  const file = await seed(k, 'import.chooseFile', undefined)
  if (!file) throw new Error('The file dialog gave no workbook.')
  return file.token
}

/** The workbook chosen and previewed: its token and the plan's fingerprint. */
async function previewed(k: ScopeKit): Promise<{ token: string; fingerprint: string }> {
  const token = await chosen(k)
  return { token, fingerprint: (await seed(k, 'import.preview', { token })).fingerprint }
}

/** The workbook imported, and the vault set up (so left unlocked) for its passwords. */
async function imported(k: ScopeKit): Promise<{ token: string; batchId: number }> {
  const plan = await previewed(k)
  const { batchId } = await seed(k, 'import.commit', plan)
  await seed(k, 'vault.setUp', { passphrase: 'made-up scoping passphrase', confirm: 'made-up scoping passphrase' })
  return { token: plan.token, batchId }
}

const AT_THE_WORKBOOK = WORKBOOK_DAY.toISOString()

// ── The rows the import held back (07 §7) ──

/** A made-up address no client holds. */
const HELD_ADDRESS = 'jane.made-up@example.org'

/** An email address the import held back from Email_Directory row 212 (EM-0457), sealed as the import seals it, with a name on record. */
const heldEmail = (k: ScopeKit): number =>
  Number(
    k.db
      .prepare(
        `INSERT INTO import_held_rows (source_system, external_key, kind, source_sheet, source_row, source_id, payload_enc, status, expires_on)
         VALUES ('test-source', 'email:EM-0457', 'email', 'Email_Directory', 212, 'EM-0457', ?, 'held', '2027-01-18')`
      )
      .run(encryptField(JSON.stringify({ address: HELD_ADDRESS, nameOnRecord: 'Jane Madeup', matchedTo: null, action: null, source: 'Inbox', notes: null }), HELD_PAYLOAD_CONTEXT)).lastInsertRowid
  )

// ── Deadlines, money and Companies House on the client ──

/** The client's annual accounts for the year ended 31 Mar 2026 (open, due 31 Dec 2026), from its year end and the accounts service. */
async function accounts(k: ScopeKit): Promise<number> {
  await seed(k, 'clients.update', { id: k.clientId, values: { yearEnd: { month: 3, day: 31 }, incorporationDate: '2014-06-02' } })
  await seed(k, 'clients.saveService', { clientId: k.clientId, values: { service: 'accounts', frequency: 'annual' } })
  const row = k.db.prepare("SELECT id FROM deadlines WHERE client_id = ? AND kind = 'accounts' AND status = 'open' ORDER BY due_date LIMIT 1").get(k.clientId) as { id: number } | undefined
  if (!row) throw new Error('The accounts service gave the client no open accounts deadline.')
  return row.id
}

/** A deadline added by hand that fell due on 20 Oct 2026, so it is overdue. */
const overdue = (k: ScopeKit): void => {
  k.db.prepare("INSERT INTO deadlines (client_id, kind, period_end, due_date, basis, origin) VALUES (?, 'other', '2026-01-31', '2026-10-20', 'Made up for a test.', 'manual')").run(k.clientId)
}

/** An issued invoice of £1,200 that fell due on 20 Oct 2026, so the client owes it and it is overdue. */
async function owing(k: ScopeKit): Promise<void> {
  const draft = await seed(k, 'invoices.save', { values: { clientId: k.clientId, lines: [{ description: 'Made-up: year-end accounts', netPence: 120_000, vatRate: 'exempt' }] } })
  await seed(k, 'invoices.issue', { id: draft.invoice.id, invoiceDate: '2026-09-20', dueDate: '2026-10-20' })
}

/** The firm's Companies House key saved, and the client given ALPHA TRADING LTD's company number. */
async function onTheRegister(k: ScopeKit): Promise<void> {
  await seed(k, 'companiesHouse.saveSettings', { apiKey: 'a-made-up-rest-key-0123456789' })
  await seed(k, 'clients.update', { id: k.clientId, values: { companyNumber: '01234567' } })
}

/** A change the daily check noticed yesterday for the client's company. */
const noticed = (k: ScopeKit): void => {
  k.db
    .prepare("INSERT INTO ch_changes (company_number, client_id, source, category, red_flag, summary, change_key, found_at) VALUES ('01234567', ?, 'check', 'officers', 0, 'Made-up: a director was appointed', ?, '2026-11-01T09:00:00.000Z')")
    .run(k.clientId, `made-up:${k.clientId}`)
}

// ── The assistant ──

/** A conversation Sam Staff had with the assistant about the client. */
const conversation = async (k: ScopeKit): Promise<number> => (await seed(k, 'assistant.chat', { message: 'Made-up: what is due for this client?', clientId: k.clientId }, 'staff')).conversationId

// ── The bell, Home and Activity ──

/** The checks the app runs on a timer: deadlines and tasks, AML reviews, authorisations. */
const checks = (k: ScopeKit): void => {
  refreshNotifications(k.db, k.now())
  reviewNotices(k.db, k.now())
  authorisationNotices(k.db, k.now())
}

/** The ids of the notices about the client, on anyone’s bell, open or done. */
const noticesAbout = (k: ScopeKit): number[] => (k.db.prepare('SELECT id FROM notifications WHERE client_id = ? ORDER BY id').all(k.clientId) as Array<{ id: number }>).map((r) => r.id)

/**
 * Something about the client for the bell: a deadline due on 10 Nov 2026,
 * Sam Staff’s as the client is, and a task on it due today that no one is
 * given, the managers’ and partners’. With `moved`, the client was the
 * outsider’s when the checks first ran, so his bell told him of the
 * deadline, and has since been given to Sam; the task comes after. With
 * `checked`, the checks run (again) at the end; without it the call is to
 * raise the notices.
 */
async function onTheBell(k: ScopeKit, { moved = false, checked = true }: { moved?: boolean; checked?: boolean } = {}): Promise<void> {
  if (moved) await seed(k, 'clients.assign', { ids: [k.clientId], userId: OUTSIDER.id })
  k.db.prepare("INSERT INTO deadlines (client_id, kind, period_end, due_date, basis, origin) VALUES (?, 'other', '2026-08-31', '2026-11-10', 'Made up for a test.', 'manual')").run(k.clientId)
  if (moved) {
    checks(k)
    if (!(await seed(k, 'notifications.list', { view: 'open' }, 'outsider')).some((n) => n.client?.id === k.clientId)) throw new Error('The outsider’s bell held no notice about the client before it moved, so the route proves nothing.')
    await seed(k, 'clients.assign', { ids: [k.clientId], userId: actorFor('staff').id })
  }
  await seed(k, 'tasks.save', { values: { title: 'Made-up: chase the bank statements', clientId: k.clientId, dueDate: '2026-11-02' } })
  if (checked) checks(k)
}

/**
 * A done notice about the client on the caller’s own bell, for
 * notifications.reopen: one they marked done themselves, or, for the
 * outsider, the one retired when the client moved from him, else one
 * written to the table as an earlier version of the app could leave it.
 */
async function doneNotice(k: ScopeKit, who: Caller, moved: boolean): Promise<number> {
  await onTheBell(k, { moved })
  if (who === 'outsider') {
    const left = (await seed(k, 'notifications.list', { view: 'done' }, who)).find((n) => n.client?.id === k.clientId)
    if (left) return left.id
    if (moved) throw new Error('The notice retired when the client moved isn’t on the outsider’s done list.')
    const at = k.now().toISOString()
    return Number(
      k.db
        .prepare("INSERT INTO notifications (recipient_id, kind, severity, title, client_id, done_at, done_reason, created_at, updated_at) VALUES (?, 'deadlines.due', 'warning', 'Made-up: Other deadline due', ?, ?, 'dismissed', ?, ?)")
        .run(OUTSIDER.id, k.clientId, at, at, at).lastInsertRowid
    )
  }
  const mine = (await seed(k, 'notifications.list', { view: 'open' }, who)).find((n) => n.client?.id === k.clientId)
  if (!mine) throw new Error(`The ${who}’s bell held no notice about the client to mark done.`)
  await seed(k, 'notifications.markDone', { ids: [mine.id] }, who)
  return mine.id
}

const aboutTheClient = (list: ReadonlyArray<{ client: { id: number } | null }>, k: ScopeKit): boolean => list.some((n) => n.client?.id === k.clientId)

proveClientScoping({
  // ── The workbook import ──
  'import.preview': { arrange: async (k) => ({ token: await chosen(k) }), shows: 'refused', minRole: 'partner', at: AT_THE_WORKBOOK },
  'import.commit': { arrange: (k) => previewed(k), shows: 'refused', minRole: 'partner', at: AT_THE_WORKBOOK },
  'import.undo': { arrange: async (k) => ({ batchId: (await imported(k)).batchId }), shows: 'refused', minRole: 'partner', at: AT_THE_WORKBOOK },
  'import.saveReport': {
    arrange: async (k) => {
      const { token } = await previewed(k)
      saveDialog('md')
      return { token }
    },
    shows: 'refused',
    minRole: 'partner',
    at: AT_THE_WORKBOOK
  },
  'import.previewPasswords': { arrange: async (k) => ({ token: (await imported(k)).token }), shows: 'refused', minRole: 'partner', at: AT_THE_WORKBOOK },
  'import.loadPasswords': {
    arrange: async (k) => {
      const { token } = await imported(k)
      return { token, fingerprint: (await seed(k, 'import.previewPasswords', { token })).preview.fingerprint }
    },
    shows: 'refused',
    minRole: 'partner',
    at: AT_THE_WORKBOOK
  },
  // A held email address attached to the client: partners only (07 §7.3).
  'import.attributeHeld': { arrange: (k) => ({ id: heldEmail(k), clientId: k.clientId }), shows: 'refused', minRole: 'partner' },

  // ── The data explorer: staff count and read their own clients' rows ──
  // The outsider's own client has no contacts.
  'data.catalogue': {
    arrange: async (k) => {
      await seed(k, 'clients.saveContact', { clientId: k.clientId, values: { name: 'Ann Alder', role: 'director' } })
    },
    shows: (catalogue) => catalogue.domains.some((d) => d.tables.some((t) => t.table === 'client_contacts' && t.rows > 0))
  },
  'data.rows': {
    arrange: () => ({ table: 'clients' }),
    shows: (page, k) => page.rows.some((r) => r[page.columns.findIndex((c) => c.name === 'id')] === k.clientId)
  },

  // ── Activity and the calendar ──
  'activity.day': {
    arrange: async (k) => {
      await seed(k, 'clients.update', { id: k.clientId, values: { notes: 'Made-up: year end to move' } })
      return {}
    },
    shows: (day, k) => day.items.some((i) => i.client?.id === k.clientId)
  },
  // An unassigned task on the client: Sam sees it, as a task on one of her clients.
  'calendar.range': {
    arrange: async (k) => {
      await accounts(k)
      await seed(k, 'tasks.save', { values: { title: 'Made-up: chase the bank statements', clientId: k.clientId, dueDate: '2026-11-20' } })
      return { from: '2026-11-01', to: '2026-12-31' }
    },
    shows: (range, k) => range.deadlines.some((d) => d.client.id === k.clientId) && range.tasks.some((t) => t.client?.id === k.clientId)
  },

  // ── Risk: staff see their own clients; Forecast and Reports: managers and partners (OD-3 (a)) ──
  'risk.report': { arrange: () => undefined, shows: (report, k) => report.rows.some((r) => r.client.id === k.clientId) },
  'risk.exportCsv': {
    arrange: (k) => {
      overdue(k)
      saveDialog('csv')
    },
    shows: (r, k) => savedHas(r, nameOf(k))
  },
  // The outsider's own client has no deadlines.
  'forecast.get': {
    arrange: async (k) => {
      await accounts(k)
      return {}
    },
    shows: (forecast) => forecast.workload.byMonth.some((n) => n > 0),
    minRole: 'manager'
  },
  'reports.practice': {
    arrange: async (k) => {
      await owing(k)
    },
    shows: (report, k) => report.money.topOwing.some((o) => o.client.id === k.clientId),
    minRole: 'manager'
  },
  'reports.exportPdf': {
    arrange: async (k) => {
      await owing(k)
      saveDialog('pdf')
    },
    shows: (r, k) => savedHas(r, nameOf(k)),
    minRole: 'manager'
  },

  // ── Companies House for a client ──
  'companiesHouse.changes': {
    arrange: (k) => {
      noticed(k)
      return { days: 14 }
    },
    shows: (changes, k) => changes.some((c) => c.client?.id === k.clientId)
  },
  'companiesHouse.forClient': {
    arrange: async (k) => {
      await onTheRegister(k)
      noticed(k)
      return { clientId: k.clientId }
    },
    shows: 'refused'
  },
  'companiesHouse.preview': {
    arrange: async (k) => {
      await onTheRegister(k)
      return { clientId: k.clientId }
    },
    shows: 'refused'
  },
  'companiesHouse.applyToClient': {
    arrange: async (k) => {
      await onTheRegister(k)
      return { clientId: k.clientId, fields: ['incorporationDate'] }
    },
    shows: 'refused'
  },

  // ── The assistant: each conversation is its owner's; managers and partners read every one ──
  'assistant.chat': { arrange: (k) => ({ message: 'Made-up: what is due for this client?', clientId: k.clientId }), shows: 'refused' },
  'assistant.conversations': {
    arrange: async (k) => {
      await conversation(k)
    },
    shows: (list, k) => list.some((c) => c.client?.id === k.clientId)
  },
  'assistant.conversation': { arrange: async (k) => ({ id: await conversation(k) }), shows: 'refused' },
  'assistant.deleteConversation': { arrange: async (k) => ({ id: await conversation(k) }), shows: 'refused' },
  'assistant.briefing': { arrange: (k) => ({ kind: 'client', clientId: k.clientId }), shows: 'refused' },

  // ── Companies House's look-ups: the client holding the number named only to someone who may see it ──
  'companiesHouse.search': {
    arrange: async (k) => {
      await onTheRegister(k)
      return { query: 'alpha' }
    },
    shows: (rows, k) => rows.some((r) => r.client?.id === k.clientId)
  },
  'companiesHouse.company': {
    arrange: async (k) => {
      await onTheRegister(k)
      return { companyNumber: '01234567' }
    },
    shows: (company, k) => company.client?.id === k.clientId
  },

  // ── The bell, and its counts on Home and Activity: each person's own notices, none about a client they may not see ──
  'notifications.list': { arrange: async (k) => (await onTheBell(k), { view: 'open' }), shows: aboutTheClient },
  'notifications.count': { arrange: (k) => onTheBell(k), shows: (counts) => counts.open > 0 },
  'notifications.refresh': { arrange: (k) => onTheBell(k, { checked: false }), shows: (r, k) => aboutTheClient(r.created, k) },
  'notifications.markRead': { arrange: (k) => onTheBell(k), shows: (counts) => counts.open > 0 },
  // The ids of every notice about the client, whoever's bell it is on: a person marks done only their own.
  'notifications.markDone': {
    arrange: async (k) => {
      await onTheBell(k)
      return { ids: noticesAbout(k) }
    },
    shows: (r) => r.done > 0
  },
  'notifications.reopen': { arrange: async (k, who) => ({ id: await doneNotice(k, who, false) }), shows: 'refused' },
  'home.summary': { arrange: (k) => onTheBell(k), shows: (summary) => summary.notifications.open > 0 },
  'activity.health': { arrange: (k) => onTheBell(k), shows: (health) => health.notifications.open > 0 }
})

describe('client scoping, by a second route', () => {
  it('data.rows keeps a member of staff to the clients assigned to them for one client, and through a parent table', async () => {
    await checkClientScoping('data.rows', { arrange: (k) => ({ table: 'client_contacts', clientId: k.clientId }), shows: 'refused' })
    await checkClientScoping('data.rows', {
      arrange: async (k) => {
        const scheme = await seed(k, 'clients.savePayrollScheme', { clientId: k.clientId, values: { payeReference: '475/ZZ12345' } })
        await seed(k, 'clients.savePayrollYear', { schemeId: scheme.id, values: { taxYear: '2026-27', employees: 3 } })
        return { table: 'payroll_scheme_years' }
      },
      shows: (page) => page.total > 0
    })
  })

  it('activity.day keeps a member of staff to the clients assigned to them in a day past', () =>
    checkClientScoping('activity.day', {
      arrange: async (k) => {
        await seed(k, 'clients.update', { id: k.clientId, values: { notes: 'Made-up: year end to move' } })
        return { day: '2026-10-30' }
      },
      shows: (day, k) => day.items.some((i) => i.client?.id === k.clientId),
      at: '2026-10-30T15:00:00Z'
    }))

  // Sam's own deadline, asked for by name: a member of staff is refused the Forecast whoever they ask about, and a manager or a partner sees Sam's work.
  it('forecast.get refuses a member of staff even when asking for someone else’s work', () =>
    checkClientScoping('forecast.get', {
      arrange: async (k) => {
        const id = await accounts(k)
        await seed(k, 'deadlines.assign', { ids: [id], userId: actorFor('staff').id })
        return { whose: `person:${actorFor('staff').id}` }
      },
      shows: (forecast) => forecast.workload.byMonth.some((n) => n > 0),
      minRole: 'manager'
    }))

  it('assistant.chat looks the client up with the person’s own access', () =>
    checkClientScoping('assistant.chat', {
      arrange: (k) => {
        lookUp = k.clientId
        return { message: 'Made-up: tell me about client number one.' }
      },
      shows: (r, k) => JSON.stringify(r.reply.toolCalls ?? []).includes(nameOf(k))
    }))

  // The oldest overdue deadline is named in the forecast the assistant is given; like the Forecast, its briefing is a manager's (P1.51b).
  it('assistant.briefing refuses a member of staff the forecast’s briefing', () =>
    checkClientScoping('assistant.briefing', {
      arrange: (k) => {
        overdue(k)
        return { kind: 'forecast' }
      },
      shows: (briefing, k) => briefing.context.includes(nameOf(k)),
      minRole: 'manager'
    }))

  // The client was the outsider's when the checks ran, and has since been given to Sam Staff (P1.47c).
  it('the bell, Home and Activity keep a member of staff to the clients assigned to them once a client has moved from them', async () => {
    const moved = { moved: true }
    await checkClientScoping('notifications.list', { arrange: async (k) => (await onTheBell(k, moved), { view: 'open' }), shows: aboutTheClient })
    await checkClientScoping('notifications.count', { arrange: (k) => onTheBell(k, moved), shows: (counts) => counts.open > 0 })
    await checkClientScoping('notifications.refresh', { arrange: (k) => onTheBell(k, { ...moved, checked: false }), shows: (r, k) => aboutTheClient(r.created, k) })
    await checkClientScoping('notifications.markRead', { arrange: (k) => onTheBell(k, moved), shows: (counts) => counts.open > 0 })
    await checkClientScoping('notifications.markDone', {
      arrange: async (k) => {
        await onTheBell(k, moved)
        return { ids: noticesAbout(k) }
      },
      shows: (r) => r.done > 0
    })
    await checkClientScoping('notifications.reopen', { arrange: async (k, who) => ({ id: await doneNotice(k, who, true) }), shows: 'refused' })
    await checkClientScoping('home.summary', { arrange: (k) => onTheBell(k, moved), shows: (summary) => summary.notifications.open > 0 })
    await checkClientScoping('activity.health', { arrange: (k) => onTheBell(k, moved), shows: (health) => health.notifications.open > 0 })
  })
})

// Partners only (07 §7.3): whoever is refused leaves the row held, with its value, and the client without a new contact.
describe('import.attributeHeld', () => {
  it('leaves the row held for the outsider, the member of staff and the manager, and attaches it to the client for a partner', async () => {
    const outcomes: Record<string, unknown> = {}
    for (const who of CALLERS) {
      registerAllForTest()
      const k = scopeKit()
      const id = heldEmail(k)
      k.signInAs(who)
      const r = await k.ipc.call('import.attributeHeld', { id, clientId: k.clientId })
      outcomes[who] = {
        result: r.ok ? 'served' : r.error.code,
        row: k.db.prepare('SELECT status, client_id = ? AS onTheClient, payload_enc IS NOT NULL AS sealed FROM import_held_rows WHERE id = ?').get(k.clientId, id),
        contacts: (k.db.prepare('SELECT COUNT(*) AS n FROM client_contacts WHERE client_id = ? AND email = ?').get(k.clientId, HELD_ADDRESS) as { n: number }).n,
        recorded: (k.db.prepare("SELECT COUNT(*) AS n FROM audit_log WHERE action = 'import.attributeHeld'").get() as { n: number }).n
      }
      clearHandlers()
      clearSessionBindings()
    }
    const refused = { result: 'forbidden', row: { status: 'held', onTheClient: null, sealed: 1 }, contacts: 0, recorded: 0 }
    expect(outcomes).toEqual({
      outsider: refused,
      staff: refused,
      manager: refused,
      partner: { result: 'served', row: { status: 'attributed', onTheClient: 1, sealed: 0 }, contacts: 1, recorded: 1 }
    })
  })
})

// A look-up on the register names the client already holding the number only to someone who may see it (P1.47b).
describe('Companies House’s look-ups', () => {
  it('name the client holding a company number only to a manager, a partner or the member of staff it is assigned to', async () => {
    const holders: Record<string, unknown> = {}
    for (const who of ['outsider', 'staff', 'manager'] as const) {
      registerAllForTest()
      const k = scopeKit()
      await onTheRegister(k)
      k.signInAs(who)
      const found = await k.ipc.ok('companiesHouse.search', { query: 'alpha' })
      const company = await k.ipc.ok('companiesHouse.company', { companyNumber: '01234567' })
      const expected = who === 'outsider' ? null : { id: k.clientId, code: expect.any(String), name: 'Alder Scoping Ltd' }
      expect(found.find((r) => r.companyNumber === '01234567')?.client ?? null).toEqual(expected)
      expect(company.client).toEqual(expected)
      holders[who] = company.client?.name ?? null
      clearHandlers()
      clearSessionBindings()
    }
    expect(holders).toEqual({ outsider: null, staff: 'Alder Scoping Ltd', manager: 'Alder Scoping Ltd' })
  })
})

// A notice about a client leaves the bell of the member of staff it moved from (P1.47c).
describe('the bell, once a client has moved', () => {
  const about = async (k: ScopeKit, who: Caller, view: 'open' | 'done' = 'open') =>
    (await seed(k, 'notifications.list', { view }, who)).filter((n) => n.client?.id === k.clientId).map((n) => ({ id: n.id, title: n.title, doneReason: n.doneReason }))
  const counts = async (k: ScopeKit, who: Caller) => ({
    bell: await seed(k, 'notifications.count', undefined, who),
    home: (await seed(k, 'home.summary', undefined, who)).notifications,
    activity: (await seed(k, 'activity.health', undefined, who)).notifications
  })
  const none = { open: 0, unread: 0, urgent: 0 }
  const titles = [
    'AML review due in 18 days: Alder Scoping Ltd',
    'Alder Scoping Ltd: Corporation Tax authorisation request overdue',
    'Other deadline due in 8 days: Alder Scoping Ltd',
    'Task due today: Made-up: chase the bank statements'
  ]

  it('holds no notice about the client for the person it moved from, and the person now looking after it is told of all four', async () => {
    registerAllForTest()
    const k = scopeKit()
    await seed(k, 'clients.assign', { ids: [k.clientId], userId: OUTSIDER.id })
    k.db.prepare("INSERT INTO deadlines (client_id, kind, period_end, due_date, basis, origin) VALUES (?, 'other', '2026-08-31', '2026-11-10', 'Made up for a test.', 'manual')").run(k.clientId)
    await seed(k, 'tasks.save', { values: { title: 'Made-up: chase the bank statements', clientId: k.clientId, dueDate: '2026-11-02', assigneeId: OUTSIDER.id } })
    await seed(k, 'aml.save', {
      values: {
        clientId: k.clientId,
        kind: 'cdd',
        checkedOn: '2025-11-20',
        reviewDueOn: '2026-11-20',
        riskLevel: 'low',
        idType: 'passport',
        idNumber: '533845612',
        idExpiresOn: '2031-05-04',
        verificationMethod: 'in_person',
        pepOutcome: 'clear',
        sanctionsOutcome: 'clear',
        outcome: 'verified'
      }
    })
    await seed(k, 'references.saveAuthorisation', { values: { clientId: k.clientId, service: 'corporation_tax', method: 'asa_request', status: 'requested', requestedOn: '2026-09-01' } })
    checks(k)
    const his = await about(k, 'outsider')
    expect(his.map((n) => n.title).sort()).toEqual(titles)
    expect((await counts(k, 'outsider')).bell.open).toBe(4)
    // One of them done by hand while the client was his.
    await seed(k, 'notifications.markDone', { ids: [his[0].id] }, 'outsider')

    // The client moves to Sam Staff: the four leave his bell, and the next checks tell her.
    await seed(k, 'clients.assign', { ids: [k.clientId], userId: actorFor('staff').id })
    checks(k)
    expect({ list: await about(k, 'outsider'), counts: await counts(k, 'outsider') }).toEqual({ list: [], counts: { bell: none, home: none, activity: none } })
    expect((await about(k, 'outsider', 'done')).map((n) => n.doneReason).sort()).toEqual(['dismissed', 'expired', 'expired', 'expired'])
    expect((await about(k, 'staff')).map((n) => n.title).sort()).toEqual(titles)
    const sams = await counts(k, 'staff')
    expect([sams.bell.open, sams.home.open, sams.activity.open]).toEqual([4, 4, 4])

    // He can't put one back on his bell, whether it was replaced or done by hand.
    k.signInAs('outsider')
    for (const n of await about(k, 'outsider', 'done')) {
      const r = await k.ipc.call('notifications.reopen', { id: n.id })
      expect(r.ok ? 'served' : r.error.code).toBe('not_found')
    }
    expect(await about(k, 'outsider')).toEqual([])
  })

  it('leaves a notice about a task still given to them, which they can reopen', async () => {
    registerAllForTest()
    const k = scopeKit()
    // Sam looks after the client; a task on it is with the outsider, written to the table as an earlier version of the app could leave one.
    const task = await seed(k, 'tasks.save', { values: { title: 'Made-up: chase the bank statements', clientId: k.clientId, dueDate: '2026-11-02' } })
    k.db.prepare('UPDATE tasks SET assignee_id = ? WHERE id = ?').run(OUTSIDER.id, task.id)
    checks(k)
    expect((await about(k, 'outsider')).map((n) => n.title)).toEqual(['Task due today: Made-up: chase the bank statements'])
    // The client moves from Sam to the manager: the task stays the outsider's, and so does its notice.
    await seed(k, 'clients.assign', { ids: [k.clientId], userId: actorFor('manager').id })
    checks(k)
    const his = await about(k, 'outsider')
    expect(his.map((n) => [n.title, n.doneReason])).toEqual([['Task due today: Made-up: chase the bank statements', null]])
    await seed(k, 'notifications.markDone', { ids: [his[0].id] }, 'outsider')
    expect(await seed(k, 'notifications.reopen', { id: his[0].id }, 'outsider')).toMatchObject({ id: his[0].id, doneAt: null })
  })
})
