// @vitest-environment jsdom
/**
 * The Reports and Security screens with a fake main process (P3.5, R-13):
 * each screen's loading, empty, problem and data states, and the channels its
 * controls call — Security's Overview and Audit log tabs and the sign-in
 * history among them. Made-up data only.
 */
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { cleanup, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import type { PracticeReport, SecurityOverview, SignInHistory as SignInHistoryData } from '@shared/contracts/analytics'
import type { AuditChainReport, AuditEntry, AuditPage } from '@shared/contracts/aml'
import ReportsScreen from '@renderer/screens/reports/ReportsScreen'
import SecurityScreen from '@renderer/screens/security/SecurityScreen'
import OverviewTab from '@renderer/screens/security/OverviewTab'
import AuditLogTab from '@renderer/screens/security/AuditLogTab'
import { SignInHistory } from '@renderer/screens/security/SignInHistory'
import { useRouter } from '@renderer/stores/router'
import { PARTNER, callsTo, installBridge, ok, refuse, renderWithApp, type Answer } from '../clients/kit'

const TODAY = '2026-10-27'

// jsdom has no ResizeObserver; the charts' containers need one.
window.ResizeObserver ??= class {
  observe(): void {}
  unobserve(): void {}
  disconnect(): void {}
} as unknown as typeof window.ResizeObserver

/** An answer that never comes, so the screen stays loading. */
const never = (): Promise<never> => new Promise<never>(() => undefined)

/** auth.status for a person of the given role. */
const signedInAs = (role: 'partner' | 'manager' | 'staff'): Answer => () =>
  ok({ setupNeeded: false, setupComplete: true, signedIn: true, actor: { ...PARTNER, id: role === 'partner' ? 1 : 3, name: role === 'partner' ? 'Pat Partner' : 'Sam Staff', role }, firmName: 'Alder & Birch LLP' })

// ── Reports ─────────────────────────────────────────────────────────────────

function practiceReport(over: Partial<PracticeReport> = {}): PracticeReport {
  return {
    today: TODAY,
    scope: 'practice',
    practice: 'Alder & Birch LLP',
    licensedTo: 'Alder & Birch LLP',
    preparedFor: 'Pat Partner',
    clients: {
      live: 12,
      noLonger: 2,
      byStatus: [
        { key: 'active', label: 'Active', count: 12 },
        { key: 'no_longer', label: 'No longer acting', count: 2 }
      ],
      byType: [
        { key: 'company', label: 'Limited companies', count: 9 },
        { key: 'sole_trader', label: 'Sole traders', count: 3 }
      ]
    },
    deadlines: {
      overdue: 3,
      within30: 5,
      within90: 11,
      byKind: [{ kind: 'vat_return', label: 'VAT return', overdue: 3, within30: 5, within90: 11 }]
    },
    money: {
      invoicedPence: 1_000_000,
      receivedPence: 600_000,
      owedPence: 400_000,
      overduePence: 150_000,
      creditPence: 0,
      unbilledWipPence: 80_000,
      aged: [
        { key: 'current', label: 'Not yet due', pence: 250_000 },
        { key: '1-30', label: '1–30 days', pence: 150_000 }
      ],
      clientsOwing: 2,
      topOwing: [{ client: { id: 1, code: 'CL0001', name: 'Alder Bakeries Ltd', type: 'company' }, owedPence: 300_000, overduePence: 150_000 }]
    },
    work: { openTasks: 7, overdueTasks: 2, unbilledEntries: 4 },
    compliance: { amlNoCheck: 1, amlReviewOverdue: 0, amlHighRisk: 1, openIssues: 5, issuesNeedFixing: 2, onboardingGaps: 3, clientsWithGaps: 2 },
    ...over
  }
}

/** A practice with no clients and nothing recorded. */
function emptyReport(): PracticeReport {
  const r = practiceReport()
  return {
    ...r,
    licensedTo: null,
    clients: { live: 0, noLonger: 0, byStatus: [], byType: [] },
    deadlines: { overdue: 0, within30: 0, within90: 0, byKind: [] },
    money: { ...r.money, invoicedPence: 0, receivedPence: 0, owedPence: 0, overduePence: 0, unbilledWipPence: 0, aged: [], clientsOwing: 0, topOwing: [] },
    work: { openTasks: 0, overdueTasks: 0, unbilledEntries: 0 },
    compliance: { amlNoCheck: 0, amlReviewOverdue: 0, amlHighRisk: 0, openIssues: 0, issuesNeedFixing: 0, onboardingGaps: 0, clientsWithGaps: 0 }
  }
}

beforeEach(() => {
  useRouter.getState().reset()
})
afterEach(() => {
  cleanup()
})

describe('Reports', () => {
  it('shows placeholder tiles while the report loads, with Export PDF not yet offered', async () => {
    installBridge({ 'reports.practice': never })
    renderWithApp(<ReportsScreen />)
    expect(await screen.findByRole('status', { name: 'Loading Clients' })).toBeTruthy()
    expect(screen.getByRole('status', { name: 'Loading Owed to the practice' })).toBeTruthy()
    expect(screen.getByText('The practice report, ready to export')).toBeTruthy()
    expect((screen.getByRole('button', { name: 'Export PDF…' }) as HTMLButtonElement).disabled).toBe(true)
  })

  it('says when the report can’t be worked out, and Try again asks again', async () => {
    let fail = true
    const bridge = installBridge({ 'reports.practice': () => (fail ? refuse('internal', 'Something went wrong.') : ok(practiceReport())) })
    renderWithApp(<ReportsScreen />)
    await screen.findByText('The report couldn’t be worked out')
    fail = false
    await userEvent.click(screen.getByRole('button', { name: 'Try again' }))
    await screen.findByText('Alder Bakeries Ltd')
    expect(callsTo(bridge, 'reports.practice').length).toBeGreaterThanOrEqual(2)
  })

  it('says what is missing when nothing is recorded yet, and names a trial copy', async () => {
    installBridge({ 'reports.practice': () => ok(emptyReport()) })
    renderWithApp(<ReportsScreen />)
    await screen.findByText('Nothing overdue or due in 90 days')
    expect(screen.getByText('No client owes anything')).toBeTruthy()
    expect(screen.getByText('No client owes anything.')).toBeTruthy()
    expect(screen.getAllByText('No clients yet.')).toHaveLength(2)
    expect(screen.getByText(/The whole practice on .* · free trial copy/)).toBeTruthy()
    expect(screen.getByText(/a free trial copy says so/)).toBeTruthy()
    expect(screen.queryByTestId('reports-deadlines-chart')).toBeNull()
    expect(screen.queryByTestId('reports-aged-chart')).toBeNull()
  })

  it('shows the figures, the charts and the tables, each tile and card opening its screen', async () => {
    installBridge({ 'reports.practice': () => ok(practiceReport()) })
    renderWithApp(<ReportsScreen />)
    await screen.findByText('Alder Bakeries Ltd')
    expect(screen.getByText(/The whole practice on .* · licensed to Alder & Birch LLP/)).toBeTruthy()
    expect(screen.getByTestId('reports-deadlines-chart')).toBeTruthy()
    expect(screen.getByTestId('reports-aged-chart')).toBeTruthy()
    expect(screen.getByText('and 2 clients the practice no longer acts for')).toBeTruthy()
    expect(screen.getByText('Limited companies')).toBeTruthy()
    expect(screen.getByText('No longer acting')).toBeTruthy()
    expect(screen.getByText('5 (2 marked error)')).toBeTruthy()
    expect(screen.getByText('3 across 2 clients')).toBeTruthy()

    const deadlines = screen.getByText('Deadlines: overdue and the next 90 days').closest('section')!
    await userEvent.click(within(deadlines).getByRole('button', { name: 'Show the figures' }))
    expect(within(deadlines).getByText('VAT return')).toBeTruthy()

    await userEvent.click(screen.getByRole('button', { name: /Deadlines overdue/ }))
    expect(useRouter.getState().location).toEqual({ id: 'deadlines', params: { due: 'overdue' } })
    await userEvent.click(screen.getByRole('button', { name: /Owed to the practice/ }))
    expect(useRouter.getState().location).toEqual({ id: 'billing', params: { tab: 'owed' } })
    await userEvent.click(screen.getByRole('button', { name: /Tasks overdue/ }))
    expect(useRouter.getState().location.id).toBe('tasks')
    await userEvent.click(screen.getByRole('button', { name: 'Open AML' }))
    expect(useRouter.getState().location.id).toBe('aml')
    await userEvent.click(screen.getByRole('button', { name: 'Open Clients' }))
    expect(useRouter.getState().location.id).toBe('clients')
    await userEvent.click(screen.getByRole('button', { name: /^Alder Bakeries Ltd/ }))
    expect(useRouter.getState().location).toEqual({ id: 'clientFile', params: { clientId: 1, tab: 'work' } })
  })

  it('says when it shows only the person’s own clients', async () => {
    installBridge({ 'reports.practice': () => ok(practiceReport({ scope: 'own' })) })
    renderWithApp(<ReportsScreen />)
    expect(await screen.findByText(/The clients assigned to you on /)).toBeTruthy()
  })

  it('saves the report through reports.exportPdf', async () => {
    const bridge = installBridge({ 'reports.practice': () => ok(practiceReport()), 'reports.exportPdf': () => ok({ saved: true, path: 'C:\\report.pdf' }) })
    renderWithApp(<ReportsScreen />)
    await screen.findByText('Alder Bakeries Ltd')
    await userEvent.click(screen.getByRole('button', { name: 'Export PDF…' }))
    await waitFor(() => expect(callsTo(bridge, 'reports.exportPdf')).toHaveLength(1))
  })
})

// ── Security ────────────────────────────────────────────────────────────────

const HEAD = { id: 42, at: '2026-10-27T09:30:00.000Z', fingerprint: 'A1B2 C3D4 E5F6 A7B8' }
const INTACT: AuditChainReport = { ok: true, entries: 42, checkedAt: '2026-10-27T10:00:00.000Z', head: HEAD, problem: null, ms: 3 }

function overview(over: Partial<SecurityOverview> = {}): SecurityOverview {
  return {
    attention: 'One thing needs a look: the backups.',
    worst: 'attention',
    database: { tone: 'ok', text: 'The database is encrypted and has room to grow.', freeBytes: 10_000_000_000 },
    licence: { tone: 'ok', text: 'Licensed to Alder & Birch LLP until 31 October 2027.', state: 'valid', validUntil: '2027-10-31', licensedTo: 'Alder & Birch LLP' },
    backups: { tone: 'attention', text: 'The last backup was 9 days ago.', lastBackupAt: '2026-10-18T18:00:00.000Z', nextDue: null, count: 4 },
    recovery: { tone: 'ok', text: 'The recovery sheet was saved on 1 October 2026.', needed: false, fingerprint: null, canPrint: true },
    vault: { tone: 'off', text: 'The vault isn’t set up on this copy.', setUp: false, unlocked: false, locksAt: null, logins: 0, noUserId: 0, noPassword: 0 },
    audit: { tone: 'ok', text: 'The audit log is intact: 42 entries.', report: INTACT },
    you: { lastSignIn: '2026-10-26T08:00:00.000Z', failed30Days: 1, idleMinutes: 30 },
    signIns: { last30Days: 20, failed30Days: 2, lastFailedAt: '2026-10-25T08:00:00.000Z' },
    people: { total: 3, partners: 1, managers: 1, staff: 1, accessOff: 0, locked: 1, temporaryPasswords: 1, noPassword: 0, invites: 0, signedInNow: 1 },
    checkedAt: '2026-10-27T10:00:00.000Z',
    ...over
  }
}

const SIGN_INS: SignInHistoryData = {
  events: [
    { id: 'event:2', at: '2026-10-27T08:00:00.000Z', kind: 'wrong_password', failed: true, person: { id: 3, name: 'Sam Staff' }, attempted: null, role: 'staff', text: 'Typed a wrong password' },
    { id: 'event:1', at: '2026-10-26T08:00:00.000Z', kind: 'signed_in', failed: false, person: { id: 1, name: 'Pat Partner' }, attempted: null, role: 'partner', text: 'Signed in' },
    { id: 'event:0', at: '2026-10-25T08:00:00.000Z', kind: 'unknown_user', failed: true, person: null, attempted: 'admin', role: null, text: 'Tried a username nobody has' }
  ],
  people: [
    { id: 1, name: 'Pat Partner' },
    { id: 3, name: 'Sam Staff' }
  ],
  truncated: false
}

const ENTRY: AuditEntry = {
  id: 42,
  at: '2026-10-27T09:30:00.000Z',
  actor: { kind: 'user', id: 1, name: 'Pat Partner' },
  who: 'Pat Partner',
  action: 'clients.update',
  actionLabel: 'Clients · changed',
  entity: 'client',
  entityLabel: 'Client',
  entityId: '1',
  client: { id: 1, code: 'CL0001', name: 'Alder Bakeries Ltd' },
  summary: 'Changed Alder Bakeries Ltd (email)',
  changed: [{ field: 'email', label: 'email', before: 'old@alder.example', after: 'office@alder.example' }],
  before: { email: 'old@alder.example' },
  after: { email: 'office@alder.example' },
  truncated: false
}

function auditPage(over: Partial<AuditPage> = {}): AuditPage {
  return {
    entries: [ENTRY],
    total: 1,
    nextBeforeId: null,
    people: [{ id: 1, name: 'Pat Partner', count: 1 }],
    systemEntries: 0,
    actions: [{ action: 'clients.update', label: 'Clients · changed', count: 1 }],
    entities: [{ entity: 'client', label: 'Client', count: 1 }],
    ...over
  }
}

const EMPTY_AUDIT: AuditPage = { entries: [], total: 0, nextBeforeId: null, people: [], systemEntries: 0, actions: [], entities: [] }

describe('Security', () => {
  it('gives the Overview and Audit log tabs, the only view its route admits', async () => {
    installBridge({ 'security.overview': () => ok(overview()), 'security.signIns': () => ok(SIGN_INS), 'audit.list': () => ok(auditPage()), 'audit.check': () => ok(INTACT) })
    const { unmount } = renderWithApp(<SecurityScreen params={{}} />)
    const tabs = await screen.findByRole('tablist', { name: 'Security' })
    expect(within(tabs).getAllByRole('tab').map((t) => t.textContent)).toEqual(['Overview', 'Audit log'])
    expect(await screen.findByTestId('security-attention')).toBeTruthy()
    await userEvent.click(within(tabs).getByRole('tab', { name: 'Audit log' }))
    expect(useRouter.getState().location).toEqual({ id: 'security', params: { tab: 'audit' } })
    unmount()

    renderWithApp(<SecurityScreen params={{ tab: 'audit' }} />)
    expect(await screen.findByTestId('audit-log')).toBeTruthy()
    // The route admits managers and partners only (OD-3), so there is no staff view to draw (P3.18a).
    expect(screen.queryByText('The database, the licence and your own sign-ins')).toBeNull()
  })
})

describe('Security → Overview', () => {
  it('shows placeholders while it checks', async () => {
    installBridge({ 'security.overview': never, 'security.signIns': never })
    const { container } = renderWithApp(<OverviewTab />)
    await waitFor(() => expect(container.querySelector('[aria-busy="true"]')).toBeTruthy())
    expect(screen.queryByTestId('security-attention')).toBeNull()
  })

  it('says when the overview can’t be read, and Try again asks again', async () => {
    let fail = true
    const bridge = installBridge({ 'security.overview': () => (fail ? refuse('internal', 'Something went wrong.') : ok(overview())), 'security.signIns': () => ok(SIGN_INS) })
    renderWithApp(<OverviewTab />)
    await screen.findByText('The overview couldn’t be read')
    fail = false
    await userEvent.click(screen.getByRole('button', { name: 'Try again' }))
    await screen.findByTestId('security-attention')
    expect(callsTo(bridge, 'security.overview').length).toBeGreaterThanOrEqual(2)
  })

  it('says what needs a look first, shows each tile with its standing, and each button opens its place', async () => {
    const bridge = installBridge({ 'security.overview': () => ok(overview()), 'security.signIns': () => ok(SIGN_INS) })
    renderWithApp(<OverviewTab />)
    expect((await screen.findByTestId('security-attention')).textContent).toBe('One thing needs a look: the backups.')
    expect(within(screen.getByTestId('security-backups')).getByText('Needs a look')).toBeTruthy()
    expect(within(screen.getByTestId('security-database')).getByText('In order')).toBeTruthy()
    expect(within(screen.getByTestId('security-vault')).getByText('Not in use')).toBeTruthy()
    expect(screen.getByTestId('security-fingerprint').textContent).toContain('A1B2 C3D4 E5F6 A7B8')
    expect(within(screen.getByTestId('security-you')).getByText('signs you out after 30 minutes without use', { exact: false })).toBeTruthy()
    const people = screen.getByTestId('security-people')
    expect(within(people).getByText('3 people: 1 partner, 1 manager and 1 member of staff. 1 is signed in now.')).toBeTruthy()
    expect(within(people).getByText('1 account paused after wrong passwords.')).toBeTruthy()

    await userEvent.click(within(screen.getByTestId('security-licence')).getByRole('button', { name: 'Open Licence' }))
    expect(useRouter.getState().location.id).toBe('licence')
    await userEvent.click(within(screen.getByTestId('security-backups')).getByRole('button', { name: 'Backups in Settings' }))
    expect(useRouter.getState().location).toEqual({ id: 'settings', params: { section: 'backups' } })
    await userEvent.click(within(screen.getByTestId('security-vault')).getByRole('button', { name: 'Vault in Settings' }))
    expect(useRouter.getState().location).toEqual({ id: 'settings', params: { section: 'vault' } })
    await userEvent.click(within(screen.getByTestId('security-audit')).getByRole('button', { name: 'Open the audit log' }))
    expect(useRouter.getState().location).toEqual({ id: 'security', params: { tab: 'audit' } })
    await userEvent.click(within(people).getByRole('button', { name: 'People' }))
    expect(useRouter.getState().location).toEqual({ id: 'settings', params: { section: 'people' } })

    const before = callsTo(bridge, 'security.overview').length
    await userEvent.click(screen.getByRole('button', { name: 'Check again' }))
    await waitFor(() => expect(callsTo(bridge, 'security.overview').length).toBeGreaterThan(before))
  })

  it('shows staff the database, the licence and their own account only', async () => {
    installBridge({ 'auth.status': signedInAs('staff'), 'security.overview': () => ok(overview({ backups: null, recovery: null, vault: null, audit: null, people: null })), 'security.signIns': () => ok(SIGN_INS) })
    renderWithApp(<OverviewTab />)
    await screen.findByTestId('security-attention')
    expect(screen.getByTestId('security-database')).toBeTruthy()
    expect(screen.getByTestId('security-licence')).toBeTruthy()
    expect(screen.getByTestId('security-you')).toBeTruthy()
    for (const id of ['security-backups', 'security-recovery', 'security-vault', 'security-audit', 'security-people', 'security-fingerprint']) expect(screen.queryByTestId(id)).toBeNull()
    expect(within(screen.getByTestId('security-database')).queryByRole('button', { name: 'Backups in Settings' })).toBeNull()
  })
})

describe('Security → Overview: the Mac’s disk-encryption tile (P9.76f)', () => {
  /** The tiles in the order drawn: each tile's test id. */
  const tileOrder = (): (string | null)[] => [...screen.getByTestId('security-database').parentElement!.children].map((tile) => tile.getAttribute('data-testid'))

  const FILEVAULT_OFF = {
    tone: 'attention' as const,
    text: 'The Mac’s internal disk is encrypted, but only FileVault locks it with a password. Turn on FileVault in System Settings → Privacy & Security.'
  }

  it('draws the disk tile beside the database tile, with its standing and words, when the overview has one', async () => {
    installBridge({ 'security.overview': () => ok(overview({ attention: 'One thing needs a look: disk encryption.', disk: FILEVAULT_OFF })), 'security.signIns': () => ok(SIGN_INS) })
    renderWithApp(<OverviewTab />)
    expect((await screen.findByTestId('security-attention')).textContent).toBe('One thing needs a look: disk encryption.')
    const disk = screen.getByTestId('security-disk')
    expect(disk.getAttribute('aria-label')).toBe('Disk encryption')
    expect(within(disk).getByText('Disk encryption')).toBeTruthy()
    expect(within(disk).getByText('Needs a look')).toBeTruthy()
    expect(within(disk).getByText(FILEVAULT_OFF.text)).toBeTruthy()
    // Advice only: the tile says where to look and offers no button.
    expect(within(disk).queryAllByRole('button')).toHaveLength(0)
    expect(tileOrder()).toEqual(['security-database', 'security-disk', 'security-licence', 'security-backups', 'security-recovery', 'security-vault', 'security-audit'])
  })

  it('draws FileVault on as in order, and an unread FileVault as couldn’t be read, not as not in use (P9.76p)', async () => {
    installBridge({ 'security.overview': () => ok(overview({ disk: { tone: 'ok', text: 'FileVault is on.' } })), 'security.signIns': () => ok(SIGN_INS) })
    const { unmount } = renderWithApp(<OverviewTab />)
    expect(within(await screen.findByTestId('security-disk')).getByText('In order')).toBeTruthy()
    unmount()

    installBridge({ 'security.overview': () => ok(overview({ disk: { tone: 'off', text: 'FileVault couldn’t be read.' } })), 'security.signIns': () => ok(SIGN_INS) })
    renderWithApp(<OverviewTab />)
    const unread = await screen.findByTestId('security-disk')
    expect(within(unread).getByText('Couldn’t be read')).toBeTruthy()
    expect(within(unread).queryByText('Not in use')).toBeNull()
    // The tone is still 'off': the muted dot, and nothing at the top asks for a look.
    expect(unread.querySelector('.bg-fg-subtle')).not.toBeNull()
    expect(screen.getByTestId('security-attention').textContent).toBe(overview().attention)
    // Every other tile keeps its tone's words: the vault is still 'Not in use'.
    expect(within(screen.getByTestId('security-vault')).getByText('Not in use')).toBeTruthy()
  })

  it('Windows proof: without a disk key the tiles draw exactly as before (snapshot taken before the tile was added)', async () => {
    installBridge({ 'security.overview': () => ok(overview()), 'security.signIns': () => ok(SIGN_INS) })
    renderWithApp(<OverviewTab />)
    await screen.findByTestId('security-attention')
    expect(screen.queryByTestId('security-disk')).toBeNull()
    expect(tileOrder()).toEqual(['security-database', 'security-licence', 'security-backups', 'security-recovery', 'security-vault', 'security-audit'])
    // The icons' drawing is lucide's: each icon is kept by its class, without its paths.
    const tiles = screen.getByTestId('security-database').parentElement!.cloneNode(true) as HTMLElement
    for (const svg of tiles.querySelectorAll('svg')) svg.replaceChildren()
    expect(tiles).toMatchInlineSnapshot(`
      <div
        class="grid gap-3 sm:grid-cols-2 xl:grid-cols-3"
      >
        <section
          aria-label="Database"
          class="glass p-pad-sm rounded-2xl flex min-h-[9rem] flex-col"
          data-testid="security-database"
        >
          <div
            class="flex items-center gap-2 text-[13px] font-medium text-fg-muted"
          >
            <svg
              aria-hidden="true"
              class="lucide lucide-database"
              fill="none"
              height="15"
              stroke="currentColor"
              stroke-linecap="round"
              stroke-linejoin="round"
              stroke-width="2"
              viewBox="0 0 24 24"
              width="15"
              xmlns="http://www.w3.org/2000/svg"
            />
            Database
            <span
              class="ml-auto flex items-center gap-1.5"
            >
              <span
                aria-hidden="true"
                class="h-2 w-2 rounded-full bg-success"
              />
              <span
                class="text-[11px] font-medium text-success"
              >
                In order
              </span>
            </span>
          </div>
          <p
            class="mt-2 flex-1 text-sm leading-5 text-fg"
          >
            The database is encrypted and has room to grow.
          </p>
          <div
            class="mt-3 flex flex-wrap items-center gap-2"
            data-print="hide"
          >
            <button
              class="inline-flex select-none items-center justify-center whitespace-nowrap font-medium tracking-[-0.005em] [&>svg]:shrink-0 disabled:cursor-not-allowed disabled:opacity-50 btn btn-secondary h-8 gap-1.5 rounded-[10px] px-3 text-[13px]"
              type="button"
            >
              Backups in Settings
            </button>
          </div>
        </section>
        <section
          aria-label="Licence"
          class="glass p-pad-sm rounded-2xl flex min-h-[9rem] flex-col"
          data-testid="security-licence"
        >
          <div
            class="flex items-center gap-2 text-[13px] font-medium text-fg-muted"
          >
            <svg
              aria-hidden="true"
              class="lucide lucide-key-round"
              fill="none"
              height="15"
              stroke="currentColor"
              stroke-linecap="round"
              stroke-linejoin="round"
              stroke-width="2"
              viewBox="0 0 24 24"
              width="15"
              xmlns="http://www.w3.org/2000/svg"
            />
            Licence
            <span
              class="ml-auto flex items-center gap-1.5"
            >
              <span
                aria-hidden="true"
                class="h-2 w-2 rounded-full bg-success"
              />
              <span
                class="text-[11px] font-medium text-success"
              >
                In order
              </span>
            </span>
          </div>
          <p
            class="mt-2 flex-1 text-sm leading-5 text-fg"
          >
            Licensed to Alder & Birch LLP until 31 October 2027.
          </p>
          <div
            class="mt-3 flex flex-wrap items-center gap-2"
            data-print="hide"
          >
            <button
              class="inline-flex select-none items-center justify-center whitespace-nowrap font-medium tracking-[-0.005em] [&>svg]:shrink-0 disabled:cursor-not-allowed disabled:opacity-50 btn btn-secondary h-8 gap-1.5 rounded-[10px] px-3 text-[13px]"
              type="button"
            >
              Open Licence
            </button>
          </div>
        </section>
        <section
          aria-label="Backups"
          class="glass p-pad-sm rounded-2xl flex min-h-[9rem] flex-col"
          data-testid="security-backups"
        >
          <div
            class="flex items-center gap-2 text-[13px] font-medium text-fg-muted"
          >
            <svg
              aria-hidden="true"
              class="lucide lucide-hard-drive"
              fill="none"
              height="15"
              stroke="currentColor"
              stroke-linecap="round"
              stroke-linejoin="round"
              stroke-width="2"
              viewBox="0 0 24 24"
              width="15"
              xmlns="http://www.w3.org/2000/svg"
            />
            Backups
            <span
              class="ml-auto flex items-center gap-1.5"
            >
              <span
                aria-hidden="true"
                class="h-2 w-2 rounded-full bg-warning"
              />
              <span
                class="text-[11px] font-medium text-warning"
              >
                Needs a look
              </span>
            </span>
          </div>
          <p
            class="mt-2 flex-1 text-sm leading-5 text-fg"
          >
            The last backup was 9 days ago.
          </p>
          <div
            class="mt-3 flex flex-wrap items-center gap-2"
            data-print="hide"
          >
            <button
              class="inline-flex select-none items-center justify-center whitespace-nowrap font-medium tracking-[-0.005em] [&>svg]:shrink-0 disabled:cursor-not-allowed disabled:opacity-50 btn btn-secondary h-8 gap-1.5 rounded-[10px] px-3 text-[13px]"
              type="button"
            >
              Backups in Settings
            </button>
          </div>
        </section>
        <section
          aria-label="Recovery sheet"
          class="glass p-pad-sm rounded-2xl flex min-h-[9rem] flex-col"
          data-testid="security-recovery"
        >
          <div
            class="flex items-center gap-2 text-[13px] font-medium text-fg-muted"
          >
            <svg
              aria-hidden="true"
              class="lucide lucide-file-key lucide-file-key-2"
              fill="none"
              height="15"
              stroke="currentColor"
              stroke-linecap="round"
              stroke-linejoin="round"
              stroke-width="2"
              viewBox="0 0 24 24"
              width="15"
              xmlns="http://www.w3.org/2000/svg"
            />
            Recovery sheet
            <span
              class="ml-auto flex items-center gap-1.5"
            >
              <span
                aria-hidden="true"
                class="h-2 w-2 rounded-full bg-success"
              />
              <span
                class="text-[11px] font-medium text-success"
              >
                In order
              </span>
            </span>
          </div>
          <p
            class="mt-2 flex-1 text-sm leading-5 text-fg"
          >
            The recovery sheet was saved on 1 October 2026.
          </p>
        </section>
        <section
          aria-label="Vault"
          class="glass p-pad-sm rounded-2xl flex min-h-[9rem] flex-col"
          data-testid="security-vault"
        >
          <div
            class="flex items-center gap-2 text-[13px] font-medium text-fg-muted"
          >
            <svg
              aria-hidden="true"
              class="lucide lucide-lock-keyhole"
              fill="none"
              height="15"
              stroke="currentColor"
              stroke-linecap="round"
              stroke-linejoin="round"
              stroke-width="2"
              viewBox="0 0 24 24"
              width="15"
              xmlns="http://www.w3.org/2000/svg"
            />
            Vault
            <span
              class="ml-auto flex items-center gap-1.5"
            >
              <span
                aria-hidden="true"
                class="h-2 w-2 rounded-full bg-fg-subtle"
              />
              <span
                class="text-[11px] font-medium text-fg-muted"
              >
                Not in use
              </span>
            </span>
          </div>
          <p
            class="mt-2 flex-1 text-sm leading-5 text-fg"
          >
            The vault isn’t set up on this copy.
          </p>
          <div
            class="mt-3 flex flex-wrap items-center gap-2"
            data-print="hide"
          >
            <button
              class="inline-flex select-none items-center justify-center whitespace-nowrap font-medium tracking-[-0.005em] [&>svg]:shrink-0 disabled:cursor-not-allowed disabled:opacity-50 btn btn-secondary h-8 gap-1.5 rounded-[10px] px-3 text-[13px]"
              type="button"
            >
              Vault in Settings
            </button>
          </div>
        </section>
        <section
          aria-label="Audit log"
          class="glass p-pad-sm rounded-2xl flex min-h-[9rem] flex-col"
          data-testid="security-audit"
        >
          <div
            class="flex items-center gap-2 text-[13px] font-medium text-fg-muted"
          >
            <svg
              aria-hidden="true"
              class="lucide lucide-scroll-text"
              fill="none"
              height="15"
              stroke="currentColor"
              stroke-linecap="round"
              stroke-linejoin="round"
              stroke-width="2"
              viewBox="0 0 24 24"
              width="15"
              xmlns="http://www.w3.org/2000/svg"
            />
            Audit log
            <span
              class="ml-auto flex items-center gap-1.5"
            >
              <span
                aria-hidden="true"
                class="h-2 w-2 rounded-full bg-success"
              />
              <span
                class="text-[11px] font-medium text-success"
              >
                In order
              </span>
            </span>
          </div>
          <p
            class="mt-2 flex-1 text-sm leading-5 text-fg"
          >
            The audit log is intact: 42 entries.
          </p>
          <div
            class="mt-3 flex flex-wrap items-center gap-2"
            data-print="hide"
          >
            <button
              class="inline-flex select-none items-center justify-center whitespace-nowrap font-medium tracking-[-0.005em] [&>svg]:shrink-0 disabled:cursor-not-allowed disabled:opacity-50 btn btn-secondary h-8 gap-1.5 rounded-[10px] px-3 text-[13px]"
              type="button"
            >
              Open the audit log
            </button>
          </div>
        </section>
      </div>
    `)
  })
})

describe('Security → sign-in history', () => {
  it('shows a placeholder while it reads', async () => {
    installBridge({ 'security.signIns': never })
    renderWithApp(<SignInHistory manager />)
    expect(await screen.findByText('Loading sign-in history…')).toBeTruthy()
  })

  it('says when the sign-ins can’t be read, and Try again asks again', async () => {
    let fail = true
    const bridge = installBridge({ 'security.signIns': () => (fail ? refuse('internal', 'Something went wrong.') : ok(SIGN_INS)) })
    renderWithApp(<SignInHistory manager />)
    await screen.findByText('The sign-ins couldn’t be read')
    fail = false
    await userEvent.click(screen.getByRole('button', { name: 'Try again' }))
    await screen.findByText('Signed in')
    expect(callsTo(bridge, 'security.signIns').length).toBeGreaterThanOrEqual(2)
  })

  it('says when there is nothing in the period, and when there are no failed attempts', async () => {
    installBridge({ 'security.signIns': () => ok({ events: [], people: [], truncated: false }) })
    renderWithApp(<SignInHistory manager={false} />)
    await screen.findByText('No sign-ins in this time')
    await userEvent.click(screen.getByRole('checkbox', { name: 'Only failed attempts' }))
    await screen.findByText('No failed attempts in this time')
  })

  it('lists everyone’s sign-ins for a manager and asks again for the period, the person and failed attempts only', async () => {
    const bridge = installBridge({ 'security.signIns': () => ok({ ...SIGN_INS, truncated: true }) })
    renderWithApp(<SignInHistory manager />)
    await screen.findByText('Typed a wrong password')
    const table = screen.getByRole('table', { name: 'Sign-in history' })
    expect(within(table).getByText('Sam Staff')).toBeTruthy()
    expect(within(table).getByText('“admin”')).toBeTruthy()
    expect(screen.getByText(/Showing the newest 300/)).toBeTruthy()
    expect(callsTo(bridge, 'security.signIns')[0]).toEqual({ days: 30, failedOnly: false, userId: null, limit: 300 })

    await userEvent.selectOptions(screen.getByRole('combobox', { name: 'How far back' }), '90')
    await waitFor(() => expect(callsTo(bridge, 'security.signIns')).toContainEqual({ days: 90, failedOnly: false, userId: null, limit: 300 }))
    await userEvent.selectOptions(screen.getByRole('combobox', { name: 'Whose sign-ins' }), '3')
    await waitFor(() => expect(callsTo(bridge, 'security.signIns')).toContainEqual({ days: 90, failedOnly: false, userId: 3, limit: 300 }))
    await userEvent.click(screen.getByRole('checkbox', { name: 'Only failed attempts' }))
    await waitFor(() => expect(callsTo(bridge, 'security.signIns')).toContainEqual({ days: 90, failedOnly: true, userId: 3, limit: 300 }))
  })

  it('gives staff their own history, with no Who column or person filter', async () => {
    installBridge({ 'security.signIns': () => ok(SIGN_INS) })
    renderWithApp(<SignInHistory manager={false} />)
    await screen.findByText('Typed a wrong password')
    expect(screen.queryByRole('combobox', { name: 'Whose sign-ins' })).toBeNull()
    expect(screen.queryByText('“admin”')).toBeNull()
    expect(screen.getByText('Your own sign-ins, sign-outs and wrong passwords, newest first.')).toBeTruthy()
  })
})

describe('Security → Audit log', () => {
  it('shows placeholders while it reads and checks the log', async () => {
    installBridge({ 'audit.list': never, 'audit.check': never })
    renderWithApp(<AuditLogTab />)
    expect(await screen.findByText('Reading the audit log…')).toBeTruthy()
    expect(screen.getByText('Checking the audit log…')).toBeTruthy()
    expect((screen.getByTestId('audit-save-csv') as HTMLButtonElement).disabled).toBe(true)
  })

  it('says when the log can’t be read or checked, and Try again asks again', async () => {
    let fail = true
    const bridge = installBridge({
      'audit.list': () => (fail ? refuse('internal', 'Something went wrong.') : ok(auditPage())),
      'audit.check': () => (fail ? refuse('internal', 'Something went wrong.') : ok(INTACT))
    })
    renderWithApp(<AuditLogTab />)
    await screen.findByText('The audit log couldn’t be read')
    expect(screen.getByText('The log couldn’t be checked')).toBeTruthy()
    fail = false
    await userEvent.click(within(screen.getByTestId('audit-log')).getAllByRole('button', { name: 'Try again' }).at(-1)!)
    await screen.findByText('Changed Alder Bakeries Ltd (email)')
    expect(callsTo(bridge, 'audit.list').length).toBeGreaterThanOrEqual(2)
    await userEvent.click(screen.getByRole('button', { name: 'Check again' }))
    await waitFor(() => expect(callsTo(bridge, 'audit.check').length).toBeGreaterThanOrEqual(2))
  })

  it('says when nothing is recorded yet, with Save as CSV not offered', async () => {
    installBridge({ 'audit.list': () => ok(EMPTY_AUDIT), 'audit.check': () => ok({ ...INTACT, entries: 0, head: null }) })
    renderWithApp(<AuditLogTab />)
    await screen.findByText('Nothing recorded yet')
    expect((screen.getByTestId('audit-save-csv') as HTMLButtonElement).disabled).toBe(true)
  })

  it('narrows by action and words, says when nothing matches, and clears the choices', async () => {
    const bridge = installBridge({
      'audit.list': (req) => ok((req as { action?: string | null; search?: string }).search ? EMPTY_AUDIT : auditPage()),
      'audit.check': () => ok(INTACT)
    })
    renderWithApp(<AuditLogTab />)
    await screen.findByText('Changed Alder Bakeries Ltd (email)')
    await userEvent.selectOptions(screen.getByRole('combobox', { name: 'Action' }), 'clients.update')
    await waitFor(() => expect(callsTo(bridge, 'audit.list').some((q) => (q as { action: unknown }).action === 'clients.update')).toBe(true))
    expect(screen.getByRole('button', { name: 'Save these as CSV…' })).toBeTruthy()

    await userEvent.type(screen.getByRole('searchbox', { name: 'Search the audit log' }), 'zzz')
    await screen.findByText('No entries match')
    expect(callsTo(bridge, 'audit.list').some((q) => (q as { search: unknown }).search === 'zzz')).toBe(true)
    await userEvent.click(screen.getByRole('button', { name: 'Clear the choices' }))
    await screen.findByText('Changed Alder Bakeries Ltd (email)')
    expect(screen.getByRole('button', { name: 'Save as CSV…' })).toBeTruthy()
  })

  it('shows the next hundred through audit.list with beforeId, and saves the entries through audit.exportCsv', async () => {
    const older: AuditEntry = { ...ENTRY, id: 41, summary: 'Changed Birch Joinery Ltd (phone)', client: { id: 2, code: 'CL0002', name: 'Birch Joinery Ltd' } }
    const bridge = installBridge({
      'audit.list': (req) => ok((req as { beforeId?: number | null }).beforeId ? auditPage({ entries: [older], total: 2, nextBeforeId: null }) : auditPage({ total: 2, nextBeforeId: 42 })),
      'audit.check': () => ok(INTACT),
      'audit.exportCsv': () => ok({ saved: true, path: 'C:\\audit.csv', entries: 2 })
    })
    renderWithApp(<AuditLogTab />)
    await screen.findByText('Changed Alder Bakeries Ltd (email)')
    expect(screen.getByText('Showing 1 of 2 entries.')).toBeTruthy()
    await userEvent.click(screen.getByTestId('audit-more'))
    await screen.findByText('Changed Birch Joinery Ltd (phone)')
    expect(callsTo(bridge, 'audit.list').some((q) => (q as { beforeId?: unknown }).beforeId === 42)).toBe(true)
    expect(screen.getByText('Showing 2 of 2 entries.')).toBeTruthy()
    expect(screen.queryByTestId('audit-more')).toBeNull()

    await userEvent.click(screen.getByTestId('audit-save-csv'))
    await waitFor(() => expect(callsTo(bridge, 'audit.exportCsv')).toHaveLength(1))

    await userEvent.click(screen.getByRole('button', { name: 'Alder Bakeries Ltd' }))
    expect(useRouter.getState().location).toEqual({ id: 'clientFile', params: { clientId: 1 } })
  })
})
