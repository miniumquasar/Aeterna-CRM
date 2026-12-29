/**
 * The files domain's renderer test kit: a fake bridge answering channels
 * from a table (with the person signed in for auth.status, in the role the
 * test names), and a render with the query client, the theme and the app's
 * own question dialog. Made-up folders and records only.
 */
import type { ReactElement } from 'react'
import { render, type RenderResult } from '@testing-library/react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import type { ClientFile, ClientFiles, FileLocation, FileScanSummary, FileTag } from '@shared/contracts/files'
import type { Role } from '@shared/domain/roles'
import type { AeternaBridge } from '@shared/ipc/bridge'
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
}

export const ok = (data: unknown): unknown => ({ ok: true, data })
export const refuse = (code: string, message: string, field?: string): unknown => ({ ok: false, error: { code, message, ...(field ? { field } : {}) } })

const PEOPLE: Record<Role, { id: number; username: string; name: string; role: Role }> = {
  partner: { id: 1, username: 'pat.partner', name: 'Pat Partner', role: 'partner' },
  manager: { id: 2, username: 'morgan.manager', name: 'Morgan Manager', role: 'manager' },
  staff: { id: 3, username: 'sam.staff', name: 'Sam Staff', role: 'staff' }
}

/** Answers each channel from `table`; auth.status says someone in that role is signed in; anything else is 'unavailable'. */
export function installBridge(table: Record<string, Answer>, role: Role = 'partner'): FakeBridge {
  const calls: FakeBridge['calls'] = []
  const answers: Record<string, Answer> = {
    'auth.status': () => ok({ setupNeeded: false, setupComplete: true, signedIn: true, actor: PEOPLE[role], firmName: 'Alder & Birch LLP' }),
    ...table
  }
  const bridge: FakeBridge = {
    calls,
    invoke: (async (channel: string, req: unknown) => {
      calls.push({ channel, req })
      const answer = answers[channel]
      return answer ? answer(req) : refuse('unavailable', `${channel} isn’t answered in this test.`)
    }) as AeternaBridge['invoke'],
    on: (() => () => undefined) as AeternaBridge['on'],
    info: { platform: 'win32', versions: { app: '5.1.0', electron: '42' } }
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

/** A made-up place for the practice's client folders, on a made-up share. */
export const PLACE = '\\\\NAS01\\practice\\Client folders'
export const CHOSEN_AT = '2026-12-01T09:30:00.000Z'

/** What `fileLocation.get` tells a manager or a partner in that state; staff are told the state alone (`asStaff`). */
export function location(state: FileLocation['state'], over: Partial<FileLocation> = {}): FileLocation {
  const withPath = state === 'unreachable' || state === 'mismatch' || state === 'ready'
  const chosen = state !== 'off' && state !== 'unset'
  return { state, ...(chosen ? { chosenAt: CHOSEN_AT, lastScan: null } : {}), ...(withPath ? { path: PLACE } : {}), ...(state === 'mismatch' ? { mismatch: 'no_marker' as const } : {}), ...over }
}

export const asStaff = (state: FileLocation['state']): FileLocation => ({ state })

export function scan(over: Partial<FileScanSummary> = {}): FileScanSummary {
  return {
    cause: 'hourly',
    startedAt: '2026-12-25T09:00:00.000Z',
    finishedAt: '2026-12-25T09:00:40.000Z',
    complete: true,
    folders: 412,
    files: 18_250,
    added: 7,
    changed: 3,
    moved: 2,
    missing: 1,
    back: 4,
    leftOver: 0,
    problem: null,
    ...over
  }
}

/** Starts hearing the events a screen listens for, and gives the way to send one. Call it on the bridge before the screen is drawn. */
export function hearEvents(bridge: FakeBridge): (event: string, payload: unknown) => void {
  const listeners = new Map<string, Set<(payload: unknown) => void>>()
  bridge.on = ((event: string, listener: (payload: unknown) => void) => {
    const heard = listeners.get(event) ?? new Set()
    listeners.set(event, heard.add(listener))
    return () => void heard.delete(listener)
  }) as AeternaBridge['on']
  return (event, payload) => listeners.get(event)?.forEach((listener) => listener(payload))
}

/** A made-up client's folder in the made-up place. */
export const CLIENT_FOLDER = `${PLACE}\\ALD001 Alder Ltd`
export const SUB_FOLDERS = ['General', 'Accounts', 'Tax', 'Payroll', 'Correspondence']

/** A file of a made-up client's, as `files.list` gives one: present, in Accounts, found by a scan, with no tags. */
export function file(over: Partial<ClientFile> = {}): ClientFile {
  return {
    id: 1,
    fileName: 'Accounts 2026.pdf',
    extension: 'pdf',
    subFolder: 'Accounts',
    folder: 'Accounts',
    sizeBytes: 204_800,
    modifiedAt: '2026-12-10T10:15:00.000Z',
    state: 'present',
    missingSince: null,
    source: 'folder',
    note: null,
    tags: [],
    addedBy: null,
    addedAt: '2026-12-11T09:00:00.000Z',
    opensDirectly: true,
    documentId: null,
    sameContent: null,
    ...over
  }
}

/** What `files.list` answers for a made-up client whose folder is made, in a place that is ready on this PC. */
export function clientFiles(over: Partial<ClientFiles> = {}): ClientFiles {
  return {
    location: 'ready',
    folder: { name: 'ALD001 Alder Ltd', state: 'made', path: CLIENT_FOLDER },
    subFolders: SUB_FOLDERS,
    files: [],
    sameContent: [],
    can: { forget: false },
    ...over
  }
}

const tag = (id: number, name: string, over: Partial<FileTag> = {}): FileTag => ({ id, name, colour: 'neutral', kind: 'custom', parentId: null, heading: false, files: 0, children: [], ...over })

/** The practice's tags as `fileTags.list` gives them: the three ready-made headings with a tag or two under each, then the practice's own. */
export const TAGS: FileTag[] = [
  tag(1, 'Category', { kind: 'category', heading: true, children: [tag(11, 'Accounts', { kind: 'category', parentId: 1, colour: 'info' }), tag(12, 'Tax', { kind: 'category', parentId: 1, colour: 'accent' })] }),
  tag(2, 'Tax year', { kind: 'tax_year', heading: true, children: [tag(21, '2025-26', { kind: 'tax_year', parentId: 2 })] }),
  tag(3, 'Source', { kind: 'source', heading: true, children: [tag(31, 'Email', { kind: 'source', parentId: 3 })] }),
  tag(40, 'Year end pack', { colour: 'success', children: [tag(41, 'Signed', { parentId: 40, colour: 'warning' })] })
]
