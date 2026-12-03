/**
 * The clients domain's renderer test kit: a fake bridge answering channels
 * from a table, a render with the query client, theme and the app's own
 * question dialog, and made-up records.
 */
import type { ReactElement } from 'react'
import { render, type RenderResult } from '@testing-library/react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import type { Client, ClientListItem, ClientListPage } from '@shared/contracts/clients'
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

export const PARTNER = { id: 1, username: 'pat.partner', name: 'Pat Partner', role: 'partner' as const }

/** Answers each channel from `table`; auth.status says a partner is signed in; anything else is 'unavailable'. */
export function installBridge(table: Record<string, Answer>): FakeBridge {
  const calls: FakeBridge['calls'] = []
  const all: Record<string, Answer> = {
    'auth.status': () => ok({ setupNeeded: false, setupComplete: true, signedIn: true, actor: PARTNER, firmName: 'Alder & Birch LLP' }),
    'clients.filterOptions': () =>
      ok({ people: [{ ...PARTNER }, { id: 3, name: 'Sam Staff', role: 'staff' }], partners: [{ id: 1, name: 'Pat Partner' }], services: [], canAssign: true, canImport: true }),
    ...table
  }
  const bridge: FakeBridge = {
    calls,
    invoke: (async (channel: string, req: unknown) => {
      calls.push({ channel, req })
      const answer = all[channel]
      return answer ? answer(req) : refuse('unavailable', `${channel} isn’t answered in this test.`)
    }) as AeternaBridge['invoke'],
    on: (() => () => undefined) as AeternaBridge['on'],
    info: { platform: 'win32', versions: { app: '1.0.0', electron: '41' } }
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

export function listItem(over: Partial<ClientListItem>): ClientListItem {
  return {
    id: 1,
    code: 'CL0001',
    name: 'Alder Bakeries Ltd',
    tradingName: null,
    type: 'company',
    status: 'active',
    companyStatus: null,
    companyNumber: null,
    assignedTo: { id: 3, name: 'Sam Staff' },
    partner: null,
    yearEnd: { month: 3, day: 31 },
    email: null,
    phone: null,
    noLonger: null,
    matchedOn: null,
    updatedAt: '2026-10-20T10:00:00.000Z',
    ...over
  }
}

export function page(rows: ClientListItem[], over: Partial<ClientListPage> = {}): ClientListPage {
  return { rows, total: rows.length, page: 1, pageSize: 50, pages: 1, counts: { current: rows.length, no_longer: 0, all: rows.length }, sort: { by: 'name', direction: 'asc' }, ...over }
}

export function client(over: Partial<Client> = {}): Client {
  return {
    id: 1,
    code: 'CL0001',
    name: 'Alder Bakeries Ltd',
    tradingName: 'The Bread Shed',
    type: 'company',
    status: 'active',
    companyStatus: null,
    companyNumber: '01234567',
    incorporationDate: '2014-06-02',
    yearEnd: { month: 3, day: 31 },
    dateOfBirth: null,
    charityNumber: null,
    utr: '1234567802',
    ctUtr: null,
    vatNumber: 'GB999999973',
    vatStagger: '1',
    vatScheme: null,
    vatRegisteredOn: null,
    mtdVat: false,
    payeRef: null,
    accountsOfficeRef: null,
    nino: { set: true },
    chAuthCode: { set: false },
    email: 'office@alder.example',
    phone: null,
    website: null,
    address: { line1: null, line2: null, town: null, county: null, postcode: null, country: null },
    assignedTo: { id: 3, name: 'Sam Staff' },
    partner: { id: 1, name: 'Pat Partner' },
    engagementLetterOn: null,
    relationshipEndedOn: null,
    ceasedOn: null,
    tradingCeasedOn: null,
    notes: null,
    legacyRef: null,
    createdAt: '2026-01-01T09:00:00.000Z',
    updatedAt: '2026-10-20T10:00:00.000Z',
    updatedBy: 'Pat Partner',
    noLonger: null,
    referenceNotes: {},
    can: { edit: true, assign: true, changeCode: true, delete: true },
    ...over
  }
}
