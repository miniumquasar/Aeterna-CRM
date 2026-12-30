/**
 * The backup domain's renderer test kit: a fake bridge answering channels
 * from a table (with the person signed in for auth.status), and a render
 * with the query client, the theme and the app's confirm dialog. Made-up
 * data only.
 */
import type { ReactElement } from 'react'
import { render, type RenderResult } from '@testing-library/react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import type { BackupOverview, BackupRecord, RecoverySheetStatus } from '@shared/contracts/backup'
import type { Role } from '@shared/domain/roles'
import type { AeternaBridge } from '@shared/ipc/bridge'
import type { EventName } from '@shared/ipc/events'
import { ConfirmHost } from '@renderer/components/layout/ConfirmHost'
import { ThemeProvider } from '@renderer/theme'

window.matchMedia ??= ((query: string) => ({
  matches: false,
  media: query,
  onchange: null,
  addEventListener: () => undefined,
  removeEventListener: () => undefined,
  addListener: () => undefined,
  removeListener: () => undefined,
  dispatchEvent: () => false
})) as unknown as typeof window.matchMedia

export type Answer = (req: unknown) => unknown

export interface FakeBridge extends AeternaBridge {
  calls: Array<{ channel: string; req: unknown }>
  fire(event: EventName, payload: unknown): void
}

export const ok = (data: unknown): unknown => ({ ok: true, data })
export const refuse = (code: string, message: string, field?: string): unknown => ({ ok: false, error: { code, message, ...(field ? { field } : {}) } })

export function installBridge(table: Record<string, Answer>, role: Role = 'partner'): FakeBridge {
  const listeners = new Map<string, Set<(p: unknown) => void>>()
  const calls: FakeBridge['calls'] = []
  const answers: Record<string, Answer> = {
    'auth.status': () => ok({ setupNeeded: false, setupComplete: true, signedIn: true, actor: { id: 1, username: 'pat', name: 'Pat Partner', role }, firmName: 'Test Practice LLP' }),
    'auth.session': () => ok({ signedInAt: new Date().toISOString(), lastActiveAt: new Date().toISOString(), idleMinutes: 30, reauthUntil: new Date(Date.now() + 300_000).toISOString() }),
    ...table
  }
  const bridge: FakeBridge = {
    calls,
    invoke: (async (channel: string, req: unknown) => {
      calls.push({ channel, req })
      const answer = answers[channel]
      return answer ? answer(req) : refuse('unavailable', `${channel} isn’t answered in this test.`)
    }) as AeternaBridge['invoke'],
    on: ((event: string, listener: (p: unknown) => void) => {
      const set = listeners.get(event) ?? new Set()
      set.add(listener)
      listeners.set(event, set)
      return () => set.delete(listener)
    }) as AeternaBridge['on'],
    info: { platform: 'win32', versions: { app: '1.0.0', electron: '41' } },
    fire(event, payload) {
      for (const l of listeners.get(event) ?? []) l(payload)
    }
  }
  window.aeterna = bridge
  return bridge
}

export function renderWithApp(ui: ReactElement): RenderResult & { client: QueryClient } {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } })
  const result = render(
    <QueryClientProvider client={client}>
      <ThemeProvider>
        {ui}
        <ConfirmHost />
      </ThemeProvider>
    </QueryClientProvider>
  )
  return { ...result, client }
}

export const callsTo = (bridge: FakeBridge, channel: string): unknown[] => bridge.calls.filter((c) => c.channel === channel).map((c) => c.req)

export const FINGERPRINT = '4415-DECD'

export function overview(over: Partial<BackupOverview> = {}): BackupOverview {
  return {
    available: true,
    unavailableReason: null,
    settings: { automatic: true, time: '12:30', folder: null },
    folder: { path: 'C:\\Users\\Pat\\AppData\\Roaming\\AETERNA CRM\\backups', isDefault: true, chosen: null, problem: null, sameDriveAsData: true },
    lastBackup: { at: new Date(Date.now() - 3_600_000).toISOString(), kind: 'automatic', fileName: 'AETERNA CRM backup - Test Practice LLP - 2026-10-20 12.30.aeterna' },
    nextDue: new Date(Date.now() + 20 * 3_600_000).toISOString(),
    lastError: null,
    lastTest: null,
    running: null,
    count: 2,
    totalBytes: 4_500_000,
    keep: 14,
    keyFingerprint: FINGERPRINT,
    pendingRestore: null,
    canRestore: true,
    ...over
  }
}

export function backup(id: number, over: Partial<BackupRecord> = {}): BackupRecord {
  return {
    id,
    fileName: `AETERNA CRM backup - Test Practice LLP - 2026-10-${10 + id} 12.30.aeterna`,
    folder: 'C:\\Users\\Pat\\AppData\\Roaming\\AETERNA CRM\\backups',
    kind: 'automatic',
    createdAt: `2026-10-${10 + id}T11:30:00.000Z`,
    madeBy: null,
    note: null,
    bytes: 2_250_000,
    clients: 412,
    documents: 1_208,
    documentsBytes: 800_000_000,
    documentsMissing: 0,
    clientFolders: { state: 'none', files: 0, missing: 0 },
    appVersion: '1.0.0',
    keyFingerprint: FINGERPRINT,
    otherKey: false,
    present: true,
    test: null,
    ...over
  }
}

export function sheet(over: Partial<RecoverySheetStatus> = {}): RecoverySheetStatus {
  return { needed: true, fingerprint: FINGERPRINT, last: null, canPrint: true, keyChanged: false, ...over }
}
