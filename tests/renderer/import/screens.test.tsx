// @vitest-environment jsdom
/**
 * The import domain's screens with a fake main process: the Import screen
 * (choose, the report, Import, the done notice with the sentence that
 * nothing is lost and the way to Import corrections, the report's held
 * lines with theirs, Leave out… with the preview again, the report's *Left
 * out on purpose* and the commit with the same omission, the workbook's
 * passwords before Import once an import is in place, earlier imports with
 * Undo and its refusal), the setup step (with the two gates for the
 * workbook's logins, and permission in one step; the sentence without the
 * way), Settings → Import (Import again and Open Import corrections) and the
 * Data explorer (registers by domain, a page with sealed values held back,
 * search, sort, opening a client). Made-up data only.
 */
import { afterEach, describe, expect, it, vi } from 'vitest'
import { cleanup, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { HELD_RETENTION_DAYS, type HeldSummary, type ImportBatch, type ImportCommitResult, type ImportFileToken, type ImportPasswordsPreview, type ImportPreview, type ImportReport, type ImportStatus, type RegisterCatalogue, type RegisterPage } from '@shared/contracts/import'
import type { WorkbookLoginPreviewRow } from '@shared/contracts/references'
import ImportScreen from '@renderer/screens/import/ImportScreen'
import ImportStep from '@renderer/screens/setup/ImportStep'
import ImportSection from '@renderer/screens/settings/ImportSection'
import DataExplorer, { pageAsTsv } from '@renderer/screens/data/DataExplorer'
import { useRouter } from '@renderer/stores/router'
import { Toaster } from '@renderer/components/layout/Toaster'
import { callsTo, installBridge, ok, refuse, renderWithApp } from '../clients/kit'
import { licenceStatus } from '../licence/fixtures'

afterEach(() => {
  cleanup()
  useRouter.getState().reset()
})

function report(over: Partial<ImportReport> = {}): ImportReport {
  return {
    adapter: { id: 'master-workbook-v2', label: 'Master client workbook (v2)', version: '2.1.0' },
    sourceSystem: 'master-workbook',
    file: { name: 'master.xlsx', sha256: 'f'.repeat(64), size: 240_000 },
    generatedAt: '2026-10-20T10:00:00.000Z',
    today: '2026-10-20',
    rulesVersion: '2026.10',
    fingerprint: 'a'.repeat(64),
    totals: { insert: 412, update: 0, unchanged: 0, link: 3, conflicts: 2, issues: 9 },
    tables: [
      { table: 'clients', label: 'Clients', stats: { insert: 120, update: 0, unchanged: 0, link: 3, conflicts: 2 } },
      { table: 'deadlines', label: 'Deadlines', stats: { insert: 292, update: 0, unchanged: 0, link: 0, conflicts: 0 } }
    ],
    clientMatching: { linked: 0, legacyRef: 0, companyNumber: 2, utr: 0, name: 1, new: 120 },
    issues: { bySeverity: { error: 2, warning: 4, info: 3 }, byKind: [{ kind: 'invalid_identifier', label: 'A reference that doesn’t pass its check', severity: 'error', count: 2, examples: ['C0005: The Corporation Tax UTR doesn’t pass its check'] }] },
    dueDates: [{ kind: 'accounts', label: 'Annual accounts', rule: 1, sourceMatchesRule: 3, sourceDiffersFromRule: 1, sourceOnly: 0, none: 0 }],
    conflicts: [{ table: 'clients', tableLabel: 'Clients', key: 'C0001', column: 'name', columnLabel: 'Name', crm: 'Acme Limited', source: 'Acme Ltd' }],
    excluded: [{ what: 'Passwords', count: 4, reason: 'Never part of the import.' }],
    insights: [{ title: 'Director identity verification', count: 3, detail: '3 of 10 active companies have no director personal code on file.' }],
    warnings: ['1 name in the workbook’s ASSIGNED_TO column isn’t a person who can sign in here (Nobody Here).'],
    people: { matched: ['Pat Partner'], unknown: ['Nobody Here'] },
    leftOut: { clientKeys: [], sheets: [], cascade: [] },
    ...over
  }
}

function batch(over: Partial<ImportBatch> = {}): ImportBatch {
  return {
    id: 1,
    fileName: 'master.xlsx',
    fileSha256: 'f'.repeat(64),
    fileSize: 240_000,
    adapterLabel: 'Master client workbook (v2)',
    status: 'committed',
    committedAt: '2026-10-20T10:00:00.000Z',
    committedBy: { id: 1, name: 'Pat Partner' },
    undoneAt: null,
    undoneBy: null,
    totals: { insert: 412, update: 0, unchanged: 0, link: 3, conflicts: 2 },
    clientMatching: null,
    omitted: { clientKeys: [], sheets: [], cascade: [] },
    canUndo: true,
    ...over
  }
}

function status(over: Partial<ImportStatus> = {}): ImportStatus {
  return { imported: false, latest: null, batches: [], clients: { total: 0, imported: 0 }, can: { preview: true, commit: true }, ...over }
}

const preview = (): ImportPreview => ({ token: 'tok', fingerprint: 'a'.repeat(64), report: report(), markdown: '# Import preview', canLeaveOut: { sheets: ['VAT', 'Email_Directory'], clients: [{ key: 'C0005', name: 'Elm Trading Ltd', needsFixing: 2 }] } })

/** A recognised workbook behind the given token. */
const workbook = (token = 'tok'): ImportFileToken => ({ token, fileName: 'master.xlsx', size: 240_000, adapter: { id: 'master-workbook-v2', label: 'Master client workbook (v2)' }, sheets: [] })

const committed = (batchId = 1): ImportCommitResult => ({ batchId, totals: { insert: 412, update: 0, unchanged: 0, link: 3, conflicts: 2 }, clientMatching: report().clientMatching, deadlines: { clients: 120, added: 40 }, omitted: { clientKeys: [], sheets: [], cascade: [] } })

/** An import in place, as import.status says it. */
const inPlace = (): ImportStatus => status({ imported: true, latest: batch(), batches: [batch()], clients: { total: 120, imported: 120 } })

/** The Credentials sheet read for one token: no logins, the vault open. */
function passwords(token: string): ImportPasswordsPreview {
  return {
    token,
    preview: { rows: [], rowsRead: 0, passwordRows: 0, switchOn: true, counts: { load: 0, stored: 0, needs_permission: 0, switch_off: 0, unknown_client: 0, duplicate: 0 }, flagged: { no_user_id: 0, no_password: 0 }, clientsNeedingPermission: [], fingerprint: 'b'.repeat(64) },
    vault: { setUp: true, unlocked: true, locksAt: null, keyVersion: 1, governmentSignIn: { allowed: true, changedBy: null, changedAt: null }, sheet: { availableUntil: null, last: null, outOfDate: false }, pausedUntil: null, counts: { logins: 0, clientsWithPermission: 0, toFollowUp: 0 }, can: { manage: true, setUp: false, administer: true } },
    unmatchedClientIds: []
  }
}

/** The same sheet with two clients' government sign-ins waiting only for their permission. */
function passwordsWaiting(token: string): ImportPasswordsPreview {
  const base = passwords(token)
  const waiting = [
    { id: 11, code: 'CL0011', name: 'Alder Bakeries Ltd', logins: 1 },
    { id: 12, code: 'CL0012', name: 'Birch Joinery Ltd', logins: 1 }
  ]
  const rows: WorkbookLoginPreviewRow[] = waiting.map((c, i) => ({ index: i + 1, credId: `CR00${i + 1}`, client: { id: c.id, code: c.code, name: c.name }, clientRef: c.code, platform: 'HMRC Government Gateway', loginId: `gateway-${i + 1}`, kind: 'government_sign_in', flags: [], outcome: 'needs_permission' }))
  return { ...base, preview: { ...base.preview, rows, rowsRead: 2, passwordRows: 2, counts: { ...base.preview.counts, needs_permission: 2 }, clientsNeedingPermission: waiting } }
}

/** What import.heldSummary says: nothing held but the soonest deletion day given. */
function heldSummary(nextExpiry: HeldSummary['nextExpiry']): HeldSummary {
  const none = { held: 0, attributed: 0, discarded: 0, expired: 0 }
  return { counts: { email: { ...none, held: nextExpiry ? 3 : 0 }, login: { ...none } }, nextExpiry, loginsWaiting: null, historic: { periods: 0, clients: 0 } }
}

/** The report's two held lines and one left out, as the master workbook gives them. */
const heldAndLeftOut = (): ImportReport['excluded'] => [
  { what: 'Passwords', count: 4, reason: 'Loaded into the vault afterwards.', later: 'Import corrections → Logins' },
  { what: 'Login IDs', count: 4, reason: 'Loaded with the passwords.', later: 'Import corrections → Logins' },
  { what: 'Historic periods', count: 2, reason: 'Kept out so they don’t show as overdue.' }
]

/** The setup wizard's import step, signed in as a partner. */
const wizardStep = (): JSX.Element => (
  <ImportStep status={{ setupNeeded: false, setupComplete: false, signedIn: true, actor: { id: 1, username: 'pat', name: 'Pat', role: 'partner' }, firmName: 'Test LLP' }} draft={{ firmName: 'Test LLP' }} updateDraft={() => undefined} next={() => undefined} back={() => undefined} isFirst={false} />
)

/** Whether `later` comes after `first` in the page. */
const follows = (first: Element, later: Element): boolean => (first.compareDocumentPosition(later) & Node.DOCUMENT_POSITION_FOLLOWING) !== 0

describe('the Import screen', () => {
  it('chooses the workbook, shows the report, imports exactly the preview and shows the done notice', async () => {
    let imported = false
    const bridge = installBridge({
      'import.status': () => ok(status(imported ? { imported: true, latest: batch(), batches: [batch()], clients: { total: 120, imported: 120 } } : {})),
      'import.chooseFile': () => ok({ token: 'tok', fileName: 'master.xlsx', size: 240_000, adapter: { id: 'master-workbook-v2', label: 'Master client workbook (v2)' }, sheets: [] }),
      'import.preview': () => ok(preview()),
      'import.commit': (req) => {
        imported = true
        return (req as { fingerprint: string }).fingerprint === 'a'.repeat(64) ? ok({ batchId: 1, totals: { insert: 412, update: 0, unchanged: 0, link: 3, conflicts: 2 }, clientMatching: report().clientMatching, deadlines: { clients: 120, added: 40 } }) : refuse('conflict', 'Preview again.')
      },
      'import.previewPasswords': () => refuse('unavailable', 'not in this test')
    })
    const user = userEvent.setup()
    renderWithApp(
      <>
        <ImportScreen />
        <Toaster />
      </>
    )
    await screen.findByText('Nothing imported yet')
    await user.click(screen.getByTestId('import-choose'))
    await screen.findByTestId('import-report')
    // No import in place yet: the passwords come only after the commit.
    expect(screen.queryByText('The workbook’s passwords')).toBeNull()
    expect(screen.queryByTestId('passwords-preview')).toBeNull()
    expect(screen.getByText('412')).toBeTruthy()
    expect(screen.getByText(/3 matched to clients already here/)).toBeTruthy()
    expect(screen.getByText(/Nobody Here/)).toBeTruthy()
    await user.click(screen.getByRole('button', { name: /Data issues/ }))
    expect(screen.getByText('A reference that doesn’t pass its check')).toBeTruthy()
    await user.click(screen.getByTestId('import-commit'))
    await screen.findByTestId('import-done')
    expect(screen.getByTestId('import-done').textContent).toContain('412 new records')
    expect(callsTo(bridge, 'import.commit')).toEqual([{ token: 'tok', fingerprint: 'a'.repeat(64) }])
    await screen.findByText('Preview the passwords')
    expect(follows(screen.getByTestId('import-done'), screen.getByTestId('passwords-preview'))).toBe(true)
    await waitFor(() => expect(screen.getByTestId('import-batch-1')).toBeTruthy())
  })

  it('with an import in place, shows the workbook’s passwords under the report before Import, and still after the done notice', async () => {
    let chosen = 0
    const bridge = installBridge({
      'import.status': () => ok(inPlace()),
      'import.chooseFile': () => ok(workbook(`tok${++chosen}`)),
      'import.preview': () => ok(preview()),
      'import.commit': () => ok(committed(2)),
      'import.previewPasswords': (req) => ok(passwords((req as { token: string }).token))
    })
    const user = userEvent.setup()
    renderWithApp(
      <>
        <ImportScreen />
        <Toaster />
      </>
    )
    await user.click(await screen.findByTestId('import-choose'))
    const shown = await screen.findByTestId('import-report')
    expect(screen.getByText('The workbook’s passwords')).toBeTruthy()
    expect(follows(shown, screen.getByTestId('passwords-preview'))).toBe(true)
    expect(screen.queryByTestId('import-done')).toBeNull()
    expect(screen.getByTestId('import-commit')).toBeTruthy()
    // The report's 120 new clients and 3 matched for the first time have no link yet, so the line says their logins may not match before Import.
    expect(screen.getByTestId('passwords-unlinked').textContent).toContain('123 clients in this workbook aren’t linked here yet')

    // The panel reads this file's Credentials sheet, with no Import pressed.
    await user.click(screen.getByTestId('passwords-preview'))
    await screen.findByTestId('passwords-panel')
    expect(callsTo(bridge, 'import.previewPasswords')).toEqual([{ token: 'tok1' }])
    expect(callsTo(bridge, 'import.commit')).toEqual([])

    // After Import the done notice shows and the passwords stay below it, started afresh for the clients the import wrote.
    await user.click(screen.getByTestId('import-commit'))
    const done = await screen.findByTestId('import-done')
    expect(follows(done, screen.getByTestId('passwords-preview'))).toBe(true)
    expect(screen.queryByTestId('passwords-panel')).toBeNull()
    expect(screen.queryByTestId('passwords-unlinked')).toBeNull()

    // Another file starts the panel afresh, with that file's token.
    await user.click(screen.getByTestId('passwords-preview'))
    await screen.findByTestId('passwords-panel')
    await user.click(screen.getByTestId('import-choose'))
    await screen.findByTestId('import-report')
    expect(screen.queryByTestId('import-done')).toBeNull()
    expect(screen.queryByTestId('passwords-panel')).toBeNull()
    await user.click(screen.getByTestId('passwords-preview'))
    await screen.findByTestId('passwords-panel')
    expect(callsTo(bridge, 'import.previewPasswords')).toEqual([{ token: 'tok1' }, { token: 'tok1' }, { token: 'tok2' }])
  })

  it('counts the clients not linked yet only when there are any', async () => {
    const matching = (over: Partial<ImportReport['clientMatching']>): ImportReport['clientMatching'] => ({ linked: 120, legacyRef: 0, companyNumber: 0, utr: 0, name: 0, new: 0, ...over })
    let answer = matching({ linked: 119, legacyRef: 1 })
    installBridge({
      'import.status': () => ok(inPlace()),
      'import.chooseFile': () => ok(workbook()),
      'import.preview': () => ok({ ...preview(), report: report({ clientMatching: answer }) })
    })
    const user = userEvent.setup()
    renderWithApp(<ImportScreen />)
    await user.click(await screen.findByTestId('import-choose'))
    await screen.findByTestId('passwords-preview')
    expect(screen.getByTestId('passwords-unlinked').textContent).toContain('1 client in this workbook isn’t linked here yet')
    // Every client already linked: nothing to say.
    answer = matching({})
    await user.click(screen.getByTestId('import-choose'))
    await waitFor(() => {
      expect(screen.getByTestId('passwords-preview')).toBeTruthy()
      expect(screen.queryByTestId('passwords-unlinked')).toBeNull()
    })
  })

  it('leaves out the sheet and client ticked under the report, previews again, shows what that leaves out and imports with the same omission', async () => {
    const omit = { clientKeys: ['C0005'], sheets: ['Email_Directory'] }
    const cascade = [
      { table: 'clients', label: 'Clients', count: 1 },
      { table: 'deadlines', label: 'Deadlines', count: 6 },
      { table: 'client_contacts', label: 'Contacts', count: 2 }
    ]
    // The preview without the two: its own fingerprint, the omission and what it also leaves out in its report.
    const leaving = (): ImportPreview => ({ ...preview(), fingerprint: 'c'.repeat(64), report: report({ fingerprint: 'c'.repeat(64), leftOut: { ...omit, cascade } }) })
    const bridge = installBridge({
      'import.status': () => ok(status()),
      'import.chooseFile': () => ok(workbook()),
      'import.preview': (req) => ok((req as { omit?: unknown }).omit ? leaving() : preview()),
      'import.commit': (req) => ((req as { fingerprint: string }).fingerprint === 'c'.repeat(64) ? ok(committed()) : refuse('conflict', 'Preview again.')),
      'import.heldSummary': () => ok(heldSummary(null)),
      'import.previewPasswords': () => refuse('unavailable', 'not in this test')
    })
    const user = userEvent.setup()
    renderWithApp(<ImportScreen />)
    await user.click(await screen.findByTestId('import-choose'))
    await screen.findByTestId('import-report')
    // Nothing is left out until it is chosen.
    expect(screen.queryByTestId('import-report-left-out-on-purpose')).toBeNull()
    expect(screen.queryByRole('region', { name: 'What to leave out of the import' })).toBeNull()

    await user.click(screen.getByTestId('import-leave-out-toggle'))
    const panel = screen.getByRole('region', { name: 'What to leave out of the import' })
    expect(within(panel).getByLabelText('VAT')).toBeTruthy()
    expect(within(panel).getByText('C0005 · 2 issues need fixing')).toBeTruthy()
    // Nothing ticked yet, so nothing would change.
    expect((screen.getByTestId('import-leave-out-preview') as HTMLButtonElement).disabled).toBe(true)
    await user.click(within(panel).getByLabelText('Email_Directory'))
    await user.type(within(panel).getByRole('searchbox', { name: 'Search the clients to leave out' }), 'no such client')
    expect(within(panel).getByText('No client matches the search')).toBeTruthy()
    await user.clear(within(panel).getByRole('searchbox', { name: 'Search the clients to leave out' }))
    await user.type(within(panel).getByRole('searchbox', { name: 'Search the clients to leave out' }), 'elm')
    await user.click(within(panel).getByLabelText('Elm Trading Ltd'))
    expect(within(panel).getByText('1 client and 1 sheet ticked.')).toBeTruthy()
    await user.click(screen.getByTestId('import-leave-out-preview'))

    const leftOut = await screen.findByTestId('import-report-left-out-on-purpose')
    expect(leftOut.textContent).toContain('1 client and 1 sheet left out; this also leaves out 8 rows that belong to that client:')
    expect(within(leftOut).getByText('Deadlines')).toBeTruthy()
    expect(within(leftOut).getByText('Contacts')).toBeTruthy()
    expect(within(leftOut).queryByText('Clients')).toBeNull()
    expect(leftOut.textContent).toContain('C0005')
    expect(leftOut.textContent).toContain('Email_Directory')
    expect(leftOut.textContent).toContain('Run the import again without them to bring them in: only what is missing is added.')
    // The panel closes once the report is read again, and says what this report leaves out.
    expect(screen.queryByRole('region', { name: 'What to leave out of the import' })).toBeNull()
    expect(screen.getByTestId('import-leave-out').textContent).toContain('This report leaves out 1 client and 1 sheet.')
    expect(callsTo(bridge, 'import.preview')).toEqual([{ token: 'tok' }, { token: 'tok', omit }])

    // Opened again, the panel is ticked as the report leaves them out.
    await user.click(screen.getByTestId('import-leave-out-toggle'))
    const again = screen.getByRole('region', { name: 'What to leave out of the import' })
    expect((within(again).getByLabelText('Email_Directory') as HTMLInputElement).checked).toBe(true)
    expect((within(again).getByLabelText('Elm Trading Ltd') as HTMLInputElement).checked).toBe(true)
    expect((within(again).getByLabelText('VAT') as HTMLInputElement).checked).toBe(false)
    await user.click(screen.getByTestId('import-leave-out-toggle'))

    await user.click(screen.getByTestId('import-commit'))
    await screen.findByTestId('import-done')
    expect(callsTo(bridge, 'import.commit')).toEqual([{ token: 'tok', fingerprint: 'c'.repeat(64), omit }])
  })

  it('shows what is held for later apart from what is left out, with where it comes in and the way to Import corrections on the held lines only', async () => {
    const later = 'Import → The workbook’s passwords'
    installBridge({
      'import.status': () => ok(status()),
      'import.chooseFile': () => ok(workbook()),
      'import.preview': () =>
        ok({
          ...preview(),
          report: report({
            excluded: [
              { what: 'Passwords', count: 4, reason: 'Loaded into the vault afterwards.', later },
              { what: 'Historic periods', count: 2, reason: 'Kept out so they don’t show as overdue.' }
            ]
          })
        })
    })
    const user = userEvent.setup()
    renderWithApp(<ImportScreen />)
    await user.click(await screen.findByTestId('import-choose'))
    const fold = await screen.findByTestId('import-report-excluded')
    await user.click(within(fold).getByRole('button', { name: /Not imported, and why/ }))
    const held = within(fold).getByTestId('import-report-held')
    const leftOut = within(fold).getByTestId('import-report-left-out')
    expect(within(held).getByText('Held for later')).toBeTruthy()
    expect(within(held).getByText('Passwords')).toBeTruthy()
    expect(held.textContent).toContain(`Loaded later: ${later}`)
    expect(within(leftOut).getByText('Left out')).toBeTruthy()
    expect(within(leftOut).getByText('Historic periods')).toBeTruthy()
    expect(leftOut.textContent).not.toContain('Loaded later')
    expect(within(held).queryByText('Historic periods')).toBeNull()
    // The held line has the host's way to Import corrections, under where it comes in; the left-out line has none.
    const open = within(held).getByRole('button', { name: /Open Import corrections/ })
    expect(open.textContent).toBe('Open Import corrections')
    expect(follows(within(held).getByText(`Loaded later: ${later}`), open)).toBe(true)
    expect(within(leftOut).queryAllByRole('button')).toHaveLength(0)
    // Besides it, the fold's only button is its own toggle: no other action inside it.
    expect(within(fold).getAllByRole('button')).toHaveLength(2)
    expect(within(fold).queryAllByRole('link')).toHaveLength(0)
    await user.click(open)
    expect(useRouter.getState().location.id).toBe('importCorrections')
  })

  it('gives each held line its own way to Import corrections, named for the line', async () => {
    installBridge({
      'import.status': () => ok(status()),
      'import.chooseFile': () => ok(workbook()),
      'import.preview': () => ok({ ...preview(), report: report({ excluded: heldAndLeftOut() }) })
    })
    const user = userEvent.setup()
    renderWithApp(<ImportScreen />)
    await user.click(await screen.findByTestId('import-choose'))
    const fold = await screen.findByTestId('import-report-excluded')
    await user.click(within(fold).getByRole('button', { name: /Not imported, and why/ }))
    const held = within(fold).getByTestId('import-report-held')
    expect(within(held).getAllByTestId('import-report-held-corrections')).toHaveLength(2)
    expect(within(held).getByRole('button', { name: 'Open Import corrections for Passwords' })).toBeTruthy()
    expect(within(held).getByRole('button', { name: 'Open Import corrections for Login IDs' })).toBeTruthy()
    expect(within(within(fold).getByTestId('import-report-left-out')).queryAllByRole('button')).toHaveLength(0)
    await user.click(within(held).getByRole('button', { name: 'Open Import corrections for Login IDs' }))
    expect(useRouter.getState().location.id).toBe('importCorrections')
  })

  it('after Import, says nothing is lost with the day held email addresses are deleted, and opens Import corrections', async () => {
    const bridge = installBridge({
      'import.status': () => ok(status()),
      'import.chooseFile': () => ok(workbook()),
      'import.preview': () => ok(preview()),
      'import.commit': () => ok(committed()),
      'import.heldSummary': () => ok(heldSummary('2027-01-18'))
    })
    const user = userEvent.setup()
    renderWithApp(<ImportScreen />)
    await user.click(await screen.findByTestId('import-choose'))
    await screen.findByTestId('import-report')
    // The held summary is read once the commit is done, not before.
    expect(callsTo(bridge, 'import.heldSummary')).toEqual([])
    await user.click(screen.getByTestId('import-commit'))
    const done = await screen.findByTestId('import-done')
    const assurance = await within(done).findByTestId('import-done-assurance')
    expect(assurance.textContent).toMatch(/^Nothing is lost\./)
    expect(assurance.textContent).toContain('Email addresses are held here until 18 January 2027, to attach to a client or discard.')
    expect(callsTo(bridge, 'import.heldSummary').length).toBeGreaterThan(0)
    await user.click(within(done).getByTestId('import-done-corrections'))
    expect(useRouter.getState().location.id).toBe('importCorrections')
  })

  it('names the retention period in the done panel when the held summary can’t be read', async () => {
    installBridge({
      'import.status': () => ok(status()),
      'import.chooseFile': () => ok(workbook()),
      'import.preview': () => ok(preview()),
      'import.commit': () => ok(committed()),
      'import.heldSummary': () => refuse('unavailable', 'The held rows couldn’t be read.')
    })
    const user = userEvent.setup()
    renderWithApp(<ImportScreen />)
    await user.click(await screen.findByTestId('import-choose'))
    await screen.findByTestId('import-report')
    await user.click(screen.getByTestId('import-commit'))
    const assurance = await screen.findByTestId('import-done-assurance')
    expect(assurance.textContent).toContain(`Email addresses are held here for ${HELD_RETENTION_DAYS} days after the import`)
    expect(screen.getByTestId('import-done-corrections')).toBeTruthy()
  })

  it('with an import in place, waits for the report before showing the passwords', async () => {
    let fail = true
    let release: () => void = () => undefined
    installBridge({
      'import.status': () => ok(inPlace()),
      'import.chooseFile': () => ok(workbook()),
      'import.preview': () =>
        fail
          ? refuse('conflict', 'The workbook changed while it was read.')
          : new Promise((resolve) => {
              release = () => resolve(ok(preview()))
            })
    })
    const user = userEvent.setup()
    renderWithApp(<ImportScreen />)
    await user.click(await screen.findByTestId('import-choose'))
    // A read that fails gives no report, and so no passwords.
    await screen.findByText('The workbook changed while it was read.')
    expect(screen.queryByText('The workbook’s passwords')).toBeNull()
    expect(screen.queryByTestId('passwords-preview')).toBeNull()
    // While the report is being read there are none either; they come with it.
    fail = false
    await user.click(screen.getByRole('button', { name: 'Try again' }))
    await screen.findByText(/Reading and checking the workbook/)
    expect(screen.queryByTestId('passwords-preview')).toBeNull()
    release()
    await screen.findByTestId('import-report')
    expect(screen.getByTestId('passwords-preview')).toBeTruthy()
  })

  it('hides the passwords while Import runs, then shows them again, started afresh', async () => {
    let release: () => void = () => undefined
    installBridge({
      'import.status': () => ok(inPlace()),
      'import.chooseFile': () => ok(workbook()),
      'import.preview': () => ok(preview()),
      'import.commit': () =>
        new Promise((resolve) => {
          release = () => resolve(ok(committed(2)))
        })
    })
    const user = userEvent.setup()
    renderWithApp(<ImportScreen />)
    await user.click(await screen.findByTestId('import-choose'))
    await screen.findByTestId('passwords-preview')
    await user.click(screen.getByTestId('import-commit'))
    await waitFor(() => expect(screen.queryByTestId('passwords-preview')).toBeNull())
    expect(screen.queryByTestId('import-done')).toBeNull()
    release()
    await screen.findByTestId('import-done')
    expect(screen.getByTestId('passwords-preview')).toBeTruthy()
  })

  it('says why Load is held back when the passwords show while AETERNA CRM is read-only', async () => {
    const bridge = installBridge({
      'licence.status': () => ok(licenceStatus({ state: 'trial_expired', readOnly: true, daysRemaining: 0 })),
      'import.status': () => ok(inPlace()),
      'import.chooseFile': () => ok(workbook()),
      'import.preview': () => ok(preview())
    })
    const user = userEvent.setup()
    renderWithApp(<ImportScreen />)
    await waitFor(() => expect(callsTo(bridge, 'licence.status').length).toBeGreaterThan(0))
    await user.click(await screen.findByTestId('import-choose'))
    await screen.findByTestId('import-report')
    expect(await screen.findByText(/You can’t load the passwords or record permission while the free trial has ended/)).toBeTruthy()
    expect(screen.getByTestId('passwords-preview')).toBeTruthy()
  })

  it('never shows the passwords for a file that isn’t the workbook, even with an import in place', async () => {
    installBridge({
      'import.status': () => ok(inPlace()),
      'import.chooseFile': () => ok({ token: 'tok', fileName: 'other.xlsx', size: 1024, adapter: null, sheets: ['Sheet1'] })
    })
    const user = userEvent.setup()
    renderWithApp(<ImportScreen />)
    await user.click(await screen.findByTestId('import-choose'))
    await screen.findByText(/isn’t laid out like the master workbook/)
    expect(screen.queryByText('The workbook’s passwords')).toBeNull()
    expect(screen.queryByTestId('passwords-preview')).toBeNull()
  })

  it('says when the file isn’t the workbook, naming its sheets, with nothing to import', async () => {
    installBridge({
      'import.status': () => ok(status()),
      'import.chooseFile': () => ok({ token: 'tok', fileName: 'other.xlsx', size: 1024, adapter: null, sheets: ['Sheet1', 'Sheet2'] })
    })
    const user = userEvent.setup()
    renderWithApp(<ImportScreen />)
    await screen.findByTestId('import-choose')
    await user.click(screen.getByTestId('import-choose'))
    await screen.findByText(/isn’t laid out like the master workbook/)
    expect(screen.getByText(/This file has: Sheet1, Sheet2/)).toBeTruthy()
    expect(screen.queryByTestId('import-commit')).toBeNull()
  })

  it('tells anyone but a partner that only a partner imports, with nothing to choose (OD-4 (b))', async () => {
    const bridge = installBridge({ 'import.status': () => ok(status({ can: { preview: false, commit: false } })) })
    renderWithApp(<ImportScreen />)
    await screen.findByText('A partner imports the master workbook')
    expect(screen.getByText('Only a partner can read the workbook, check its report and import it. Ask one if the practice’s records need bringing in.')).toBeTruthy()
    expect(screen.queryByText(/managers/i)).toBeNull()
    expect(screen.queryByTestId('import-choose')).toBeNull()
    expect(callsTo(bridge, 'import.chooseFile')).toEqual([])
  })

  it('undoes the latest import after confirming, and shows the refusal when work was added since', async () => {
    let refused = true
    const bridge = installBridge({
      'import.status': () => ok(status({ imported: true, latest: batch(), batches: [batch(), batch({ id: 0, status: 'undone', undoneAt: '2026-10-19T10:00:00.000Z', undoneBy: { id: 1, name: 'Pat Partner' }, canUndo: false })], clients: { total: 120, imported: 120 } })),
      'import.undo': () => (refused ? refuse('conflict', 'This import can’t be undone: work was added or changed after it, and undoing would lose that work too. Nothing was changed.\n• Client Alder Ltd (CL0001) was changed after the import (name)') : ok({ batchId: 1, reverted: 415 }))
    })
    const user = userEvent.setup()
    renderWithApp(
      <>
        <ImportScreen />
        <Toaster />
      </>
    )
    const row = await screen.findByTestId('import-batch-1')
    expect(within(row).getByText('In place')).toBeTruthy()
    expect(within(screen.getByTestId('import-batch-0')).queryByTestId('import-undo')).toBeNull()
    await user.click(within(row).getByTestId('import-undo'))
    const dialog = await screen.findByRole('alertdialog')
    await user.click(within(dialog).getByRole('button', { name: 'Undo the import' }))
    await screen.findByText(/was changed after the import \(name\)/)
    refused = false
    await user.click(within(screen.getByTestId('import-batch-1')).getByTestId('import-undo'))
    await user.click(within(await screen.findByRole('alertdialog')).getByRole('button', { name: 'Undo the import' }))
    await screen.findByText('The import was undone')
    expect(callsTo(bridge, 'import.undo')).toEqual([{ batchId: 1 }, { batchId: 1 }])
  })
})

describe('the Import screen → a low battery on a Mac (P9.72m)', () => {
  const realPlatform = document.documentElement.dataset.platform
  const nav = navigator as Navigator & { getBattery?: unknown }
  afterEach(() => {
    delete nav.getBattery
    if (realPlatform === undefined) delete document.documentElement.dataset.platform
    else document.documentElement.dataset.platform = realPlatform
  })
  const NOTE = 'Your Mac’s battery is low. Connect the charger before a long import.'
  const lowBattery = (platform: string) => {
    document.documentElement.dataset.platform = platform
    const getBattery = vi.fn(() => Promise.resolve({ level: 0.1, charging: false, addEventListener: () => undefined, removeEventListener: () => undefined }))
    nav.getBattery = getBattery
    return getBattery
  }
  const answers = {
    'import.status': () => ok(status()),
    'import.chooseFile': () => ok(workbook()),
    'import.preview': () => ok(preview()),
    'import.commit': () => ok(committed()),
    'import.heldSummary': () => ok(heldSummary(null)),
    'import.previewPasswords': () => refuse('unavailable', 'not in this test')
  }

  it('on a Mac says so before the read starts, blocks nothing, and goes once the import is done', async () => {
    lowBattery('darwin')
    const bridge = installBridge(answers)
    const user = userEvent.setup()
    renderWithApp(<ImportScreen />)
    await screen.findByText('Nothing imported yet')
    expect(await screen.findByText(NOTE)).toBeTruthy()
    await user.click(screen.getByTestId('import-choose'))
    await screen.findByTestId('import-report')
    expect(callsTo(bridge, 'import.preview')).toHaveLength(1)
    expect(screen.getByText(NOTE)).toBeTruthy()
    await user.click(screen.getByTestId('import-commit'))
    await screen.findByTestId('import-done')
    expect(screen.queryByText(NOTE)).toBeNull()
  })

  it('shows the note in the setup wizard’s step too, on a Mac', async () => {
    lowBattery('darwin')
    installBridge({ 'import.status': () => ok(status()) })
    renderWithApp(wizardStep())
    await screen.findByTestId('import-choose')
    expect(await screen.findByText(NOTE)).toBeTruthy()
  })

  it('never shows the note off a Mac, nor asks for the battery', async () => {
    const getBattery = lowBattery('win32')
    installBridge(answers)
    const user = userEvent.setup()
    renderWithApp(<ImportScreen />)
    await screen.findByText('Nothing imported yet')
    await user.click(screen.getByTestId('import-choose'))
    await screen.findByTestId('import-report')
    expect(screen.queryByText(NOTE)).toBeNull()
    expect(getBattery).not.toHaveBeenCalled()
  })
})

describe('the setup step and Settings → Import', () => {
  it('the step offers Skip until an import is in place, then Continue', async () => {
    installBridge({ 'import.status': () => ok(status({ imported: true, latest: batch(), batches: [batch()], clients: { total: 120, imported: 120 } })) })
    renderWithApp(<ImportStep status={{ setupNeeded: false, setupComplete: false, signedIn: true, actor: { id: 1, username: 'pat', name: 'Pat', role: 'partner' }, firmName: 'Test LLP' }} draft={{ firmName: 'Test LLP' }} updateDraft={() => undefined} next={() => undefined} back={() => undefined} isFirst={false} />)
    await screen.findByText('The workbook is in')
    expect(screen.getByRole('button', { name: 'Continue' })).toBeTruthy()
    cleanup()
    installBridge({ 'import.status': () => ok(status()) })
    renderWithApp(<ImportStep status={{ setupNeeded: false, setupComplete: false, signedIn: true, actor: { id: 1, username: 'pat', name: 'Pat', role: 'partner' }, firmName: 'Test LLP' }} draft={{ firmName: 'Test LLP' }} updateDraft={() => undefined} next={() => undefined} back={() => undefined} isFirst={false} />)
    await screen.findByTestId('import-choose')
    expect(screen.getByRole('button', { name: 'Skip for now' })).toBeTruthy()
  })

  it('the step shows the workbook’s passwords only after its own Import, even with an import in place', async () => {
    installBridge({
      'import.status': () => ok(inPlace()),
      'import.chooseFile': () => ok(workbook()),
      'import.preview': () => ok(preview()),
      'import.commit': () => ok(committed(2))
    })
    const user = userEvent.setup()
    renderWithApp(<ImportStep status={{ setupNeeded: false, setupComplete: false, signedIn: true, actor: { id: 1, username: 'pat', name: 'Pat', role: 'partner' }, firmName: 'Test LLP' }} draft={{ firmName: 'Test LLP' }} updateDraft={() => undefined} next={() => undefined} back={() => undefined} isFirst={false} />)
    await screen.findByText('The workbook is in')
    await user.click(screen.getByTestId('import-choose'))
    await screen.findByTestId('import-report')
    expect(screen.queryByText('The workbook’s passwords')).toBeNull()
    expect(screen.queryByTestId('passwords-preview')).toBeNull()
    await user.click(screen.getByTestId('import-commit'))
    await screen.findByTestId('import-done')
    expect(screen.getByText('The workbook’s passwords')).toBeTruthy()
    expect(screen.getByTestId('passwords-preview')).toBeTruthy()
  })

  it('the step and the passwords panel’s first line name both gates for loading logins, and permission is still recorded in one step (P6.23)', async () => {
    let recorded = false
    const bridge = installBridge({
      'import.status': () => ok(inPlace()),
      'import.chooseFile': () => ok(workbook()),
      'import.preview': () => ok(preview()),
      'import.commit': () => ok(committed(2)),
      'import.previewPasswords': (req) => ok((recorded ? passwords : passwordsWaiting)((req as { token: string }).token)),
      'vault.recordConsents': () => {
        recorded = true
        return ok({ recorded: 2, alreadyOnRecord: 0 })
      }
    })
    const user = userEvent.setup()
    renderWithApp(<ImportStep status={{ setupNeeded: false, setupComplete: false, signedIn: true, actor: { id: 1, username: 'pat', name: 'Pat', role: 'partner' }, firmName: 'Test LLP' }} draft={{ firmName: 'Test LLP' }} updateDraft={() => undefined} next={() => undefined} back={() => undefined} isFirst={false} />)
    await screen.findByText('The workbook is in')
    // The step's point: the logins are loaded in the same step, behind the practice's switch and each client's permission.
    expect(screen.getByText('Passwords are loaded into the vault in the same step, once the practice’s switch is on and each client’s permission is recorded; they never go into the records.')).toBeTruthy()
    expect(screen.queryByText(/Passwords never come in with the records/)).toBeNull()

    await user.click(screen.getByTestId('import-choose'))
    await screen.findByTestId('import-report')
    await user.click(screen.getByTestId('import-commit'))
    await screen.findByTestId('import-done')
    // The passwords panel's first line names both gates, above Preview.
    const gates = screen.getByText('Logins are loaded into the vault, after this practice’s switch is on and each client’s permission is on record. Both can be done here.')
    expect(gates.parentElement?.firstElementChild).toBe(gates)
    expect(follows(gates, screen.getByTestId('passwords-preview'))).toBe(true)

    // Record permission for n clients stays the one-step path: one press, one call, every client waiting.
    await user.click(screen.getByTestId('passwords-preview'))
    await screen.findByTestId('passwords-permission')
    expect(screen.getByTestId('passwords-record-permission').textContent).toContain('Record permission for 2 clients')
    await user.click(screen.getByTestId('passwords-record-permission'))
    await waitFor(() => expect(screen.queryByTestId('passwords-permission')).toBeNull())
    const calls = callsTo(bridge, 'vault.recordConsents')
    expect(calls).toHaveLength(1)
    expect(calls[0]).toMatchObject({ clientIds: [11, 12], method: 'signed_agreement' })
  })

  it('the step’s report and done panel say nothing is lost, with no way to Import corrections, which the wizard draws in place of', async () => {
    installBridge({
      'import.status': () => ok(status()),
      'import.chooseFile': () => ok(workbook()),
      'import.preview': () => ok({ ...preview(), report: report({ excluded: heldAndLeftOut() }) }),
      'import.commit': () => ok(committed()),
      'import.heldSummary': () => ok(heldSummary('2027-01-18'))
    })
    const user = userEvent.setup()
    renderWithApp(wizardStep())
    await user.click(await screen.findByTestId('import-choose'))
    const fold = await screen.findByTestId('import-report-excluded')
    await user.click(within(fold).getByRole('button', { name: /Not imported, and why/ }))
    expect(within(fold).getByTestId('import-report-held').textContent).toContain('Loaded later: Import corrections → Logins')
    expect(within(fold).getAllByRole('button')).toHaveLength(1)
    expect(within(fold).queryByTestId('import-report-held-corrections')).toBeNull()
    await user.click(screen.getByTestId('import-commit'))
    const done = await screen.findByTestId('import-done')
    expect((await within(done).findByTestId('import-done-assurance')).textContent).toContain('Email addresses are held here until 18 January 2027')
    expect(within(done).queryByTestId('import-done-corrections')).toBeNull()
    expect(within(done).queryByRole('button', { name: /Open Import corrections/ })).toBeNull()
  })

  it('the settings section sums up the latest import and leads to Import again and Import corrections', async () => {
    installBridge({ 'import.status': () => ok(status({ imported: true, latest: batch(), batches: [batch()], clients: { total: 130, imported: 120 } })) })
    const user = userEvent.setup()
    renderWithApp(<ImportSection />)
    await screen.findByText(/120 of the 130 clients on file came from it/)
    const again = screen.getByTestId('import-section-open')
    expect(again.textContent).toBe('Import again')
    expect(screen.queryByText(/load the passwords/)).toBeNull()
    await user.click(again)
    expect(useRouter.getState().location.id).toBe('import')
    const corrections = screen.getByTestId('import-section-corrections')
    expect(corrections.textContent).toBe('Open Import corrections')
    await user.click(corrections)
    expect(useRouter.getState().location.id).toBe('importCorrections')
  })

  it('the settings section offers only Open Import before any import is made', async () => {
    installBridge({ 'import.status': () => ok(status()) })
    renderWithApp(<ImportSection />)
    expect((await screen.findByTestId('import-section-open')).textContent).toBe('Open Import')
    expect(screen.queryByTestId('import-section-corrections')).toBeNull()
    expect(screen.queryByRole('button', { name: /Open Import corrections/ })).toBeNull()
  })
})

describe('the Data explorer', () => {
  const catalogue: RegisterCatalogue = {
    described: 47,
    domains: [
      { key: 'clients', label: 'Clients', description: 'Who the practice acts for.', tables: [{ table: 'clients', label: 'Clients', grain: 'client', description: 'The client record.', rows: 2, clientLinked: true }] },
      { key: 'work_billing', label: 'Work and billing', description: 'Money.', tables: [{ table: 'invoices', label: 'Invoices', grain: 'invoice', description: 'Invoices raised.', rows: 1, clientLinked: true }] }
    ]
  }
  const clientsPage = (over: Partial<RegisterPage> = {}): RegisterPage => ({
    table: 'clients',
    label: 'Clients',
    grain: 'client',
    description: 'The client record.',
    columns: [
      { name: 'id', label: 'Id', treatment: 'shown', sortable: true },
      { name: 'name', label: 'Name', treatment: 'shown', sortable: true },
      { name: 'nino_enc', label: 'NI number', treatment: 'sealed', sortable: false },
      { name: 'fee_pence', label: 'Fee', treatment: 'money', sortable: true },
      { name: 'created_at', label: 'Created', treatment: 'instant', sortable: true }
    ],
    rows: [
      [1, 'Alder Ltd', 'held', 125_000, '2026-10-20T10:00:00.000Z'],
      [2, 'Birch Ltd', null, null, '2026-10-21T10:00:00.000Z']
    ],
    total: 2,
    offset: 0,
    limit: 100,
    clientColumn: 'id',
    client: null,
    ...over
  })

  it('lists registers by domain, shows a page with sealed values held back, searches, sorts and opens a client', async () => {
    const bridge = installBridge({
      'data.catalogue': () => ok(catalogue),
      'data.rows': (req) => {
        const q = req as { table: string; search: string | null; sort: { column: string; direction: string } | null }
        if (q.table === 'invoices') return ok(clientsPage({ table: 'invoices', label: 'Invoices', grain: 'invoice', rows: [], total: 0, clientColumn: 'client_id' }))
        if (q.search === 'birch') return ok(clientsPage({ rows: [[2, 'Birch Ltd', null, null, '2026-10-21T10:00:00.000Z']], total: 1 }))
        if (q.sort?.direction === 'desc') return ok(clientsPage({ rows: [...clientsPage().rows].reverse() }))
        return ok(clientsPage())
      }
    })
    const user = userEvent.setup()
    renderWithApp(<DataExplorer params={{}} />)
    const table = await screen.findByRole('table', { name: 'Clients' })
    expect(within(table).getByText('Alder Ltd')).toBeTruthy()
    expect(within(table).getByText('Held, sealed')).toBeTruthy()
    expect(within(table).queryByText('held')).toBeNull()
    expect(within(table).getAllByText(/1,250/).length).toBeGreaterThan(0)
    expect(screen.getByText('Rows 1–2 of 2')).toBeTruthy()
    await user.type(screen.getByRole('searchbox', { name: 'Search clients' }), 'birch')
    await waitFor(() => expect(screen.getByText('Rows 1–1 of 1')).toBeTruthy())
    expect(callsTo(bridge, 'data.rows').some((r) => (r as { search: string | null }).search === 'birch')).toBe(true)
    await user.clear(screen.getByRole('searchbox', { name: 'Search clients' }))
    await waitFor(() => expect(screen.getByText('Rows 1–2 of 2')).toBeTruthy())
    await user.click(within(await screen.findByRole('table', { name: 'Clients' })).getByRole('button', { name: /Name/ }))
    await user.click(within(screen.getByRole('table', { name: 'Clients' })).getByRole('button', { name: /Name/ }))
    await waitFor(() => expect(callsTo(bridge, 'data.rows').some((r) => (r as { sort: { direction: string } | null }).sort?.direction === 'desc')).toBe(true))
    await user.click(await within(screen.getByRole('table', { name: 'Clients' })).findByRole('button', { name: '1' }))
    expect(useRouter.getState().location).toEqual({ id: 'clientFile', params: { clientId: 1 } })
    await user.click(screen.getByRole('button', { name: /Invoices/ }))
    await screen.findByText('No rows yet')
  })

  it('opens on the table and client it is given, and copies a page as tab-separated text', () => {
    installBridge({ 'data.catalogue': () => ok(catalogue), 'data.rows': () => ok(clientsPage({ client: { id: 1, code: 'CL0001', name: 'Alder Ltd' }, rows: [clientsPage().rows[0]], total: 1 })) })
    renderWithApp(<DataExplorer params={{ table: 'clients', clientId: 1 }} />)
    expect(pageAsTsv(clientsPage())).toBe('Id\tName\tNI number\tFee\tCreated\n1\tAlder Ltd\theld\t1250.00\t2026-10-20T10:00:00.000Z\n2\tBirch Ltd\t\t\t2026-10-21T10:00:00.000Z')
  })
})
