// @vitest-environment jsdom
/**
 * P9.74s (M-106): copied tables paste as tables into Mail, Pages and Numbers. On a Mac copyTable writes a
 * ClipboardItem with text/plain (today's tab-separated text, byte for byte) and text/html (a <table> built with
 * textContent, so nothing in a cell is read as markup). Off a Mac it calls today's text copy with the same string
 * and never builds a ClipboardItem. The Data explorer's Copy this page goes through it, and (P9.74t) the onboarding
 * gaps' Copy as table. Every value is made up.
 */
import { createElement } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, screen, waitFor } from '@testing-library/react'
import type { GapsWorklist } from '@shared/contracts/compliance'
import type { RegisterCatalogue, RegisterPage } from '@shared/contracts/import'
import { copyTable, tableHtml } from '@renderer/lib/copy-table'
import DataExplorer from '@renderer/screens/data/DataExplorer'
import OnboardingGapsScreen from '@renderer/screens/compliance/OnboardingGapsScreen'
import { pageAsCells, pageAsTsv } from '@renderer/screens/data/useDataExplorer'
import { Toaster } from '@renderer/components/layout/Toaster'
import { installBridge, ok, renderWithApp } from '../clients/kit'

const root = document.documentElement

/** What the stubbed clipboard was given, and how many ClipboardItems were built. */
interface Clip {
  writeText: ReturnType<typeof vi.fn>
  write: ReturnType<typeof vi.fn>
  built: Record<string, Blob>[]
}

/** A clipboard with writeText and write, and a ClipboardItem that records what it was built with. */
function stubClipboard(writeFails = false): Clip {
  const clip: Clip = {
    writeText: vi.fn(() => Promise.resolve()),
    write: vi.fn(() => (writeFails ? Promise.reject(new Error('refused')) : Promise.resolve())),
    built: []
  }
  Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText: clip.writeText, write: clip.write } })
  class FakeClipboardItem {
    constructor(readonly items: Record<string, Blob>) {
      clip.built.push(items)
    }
  }
  vi.stubGlobal('ClipboardItem', FakeClipboardItem)
  return clip
}

const blobText = (blob: Blob): Promise<string> =>
  new Promise((resolve) => {
    const reader = new FileReader()
    reader.onload = () => resolve(reader.result as string)
    reader.readAsText(blob)
  })

const ROWS = [
  ['Client', 'Code', 'Missing'],
  ['Alder & Birch <Ltd>', 'CL0001', '<img src=x onerror="alert(1)">'],
  ['Cedar Ltd', 'CL0002', '']
]
const TSV = ROWS.map((r) => r.join('\t')).join('\n')

beforeEach(() => {
  delete root.dataset.platform
})

afterEach(() => {
  cleanup()
  delete root.dataset.platform
  vi.unstubAllGlobals()
})

describe('copyTable off a Mac (Windows unchanged)', () => {
  it.each([['win32'], ['linux'], [undefined]] as const)('calls today’s text copy with the same string and builds no ClipboardItem (%s)', async (platform) => {
    if (platform) root.dataset.platform = platform
    const clip = stubClipboard()
    renderWithApp(createElement(Toaster))
    await expect(copyTable(TSV, ROWS, 'These rows')).resolves.toBe(true)
    expect(clip.writeText).toHaveBeenCalledTimes(1)
    expect(clip.writeText).toHaveBeenCalledWith(TSV)
    expect(clip.write).not.toHaveBeenCalled()
    expect(clip.built).toHaveLength(0)
    expect(await screen.findByText('These rows copied')).toBeTruthy()
  })
})

describe('copyTable on a Mac', () => {
  beforeEach(() => {
    root.dataset.platform = 'darwin'
  })

  it('writes one item with today’s text, byte for byte, and an HTML table beside it', async () => {
    const clip = stubClipboard()
    renderWithApp(createElement(Toaster))
    await expect(copyTable(TSV, ROWS, 'These rows')).resolves.toBe(true)
    expect(clip.writeText).not.toHaveBeenCalled()
    expect(clip.write).toHaveBeenCalledTimes(1)
    expect(clip.built).toHaveLength(1)
    const item = clip.built[0]
    expect(Object.keys(item).sort()).toEqual(['text/html', 'text/plain'])
    expect(item['text/plain'].type).toBe('text/plain')
    expect(item['text/html'].type).toBe('text/html')
    expect(await blobText(item['text/plain'])).toBe(TSV)
    expect(await blobText(item['text/html'])).toBe(tableHtml(ROWS))
    expect(await screen.findByText('These rows copied')).toBeTruthy()
  })

  it('builds the table from text: headings as th, cells as td, and markup in a cell stays text', () => {
    const html = tableHtml(ROWS)
    expect(html.startsWith('<table><thead><tr><th>Client</th><th>Code</th><th>Missing</th></tr></thead><tbody>')).toBe(true)
    expect(html).toContain('<td>Alder &amp; Birch &lt;Ltd&gt;</td>')
    expect(html).toContain('<td>&lt;img src=x onerror="alert(1)"&gt;</td>')
    expect(html).not.toContain('<img')
    const parsed = new DOMParser().parseFromString(html, 'text/html')
    expect(parsed.querySelectorAll('img, script')).toHaveLength(0)
    expect([...parsed.querySelectorAll('tr')].map((tr) => [...tr.children].map((c) => c.textContent))).toEqual(ROWS)
  })

  it('copies the text alone, as today, when the Mac’s write is refused', async () => {
    const clip = stubClipboard(true)
    renderWithApp(createElement(Toaster))
    await expect(copyTable(TSV, ROWS, 'These rows')).resolves.toBe(true)
    expect(clip.write).toHaveBeenCalledTimes(1)
    expect(clip.writeText).toHaveBeenCalledWith(TSV)
    expect(await screen.findByText('These rows copied')).toBeTruthy()
  })
})

const catalogue: RegisterCatalogue = {
  described: 1,
  domains: [{ key: 'clients', label: 'Clients', description: 'Who the practice acts for.', tables: [{ table: 'clients', label: 'Clients', grain: 'client', description: 'The client record.', rows: 2, clientLinked: true }] }]
}
const page: RegisterPage = {
  table: 'clients',
  label: 'Clients',
  grain: 'client',
  description: 'The client record.',
  columns: [
    { name: 'id', label: 'Id', treatment: 'shown', sortable: true },
    { name: 'name', label: 'Name', treatment: 'shown', sortable: true },
    { name: 'fee_pence', label: 'Fee', treatment: 'money', sortable: true }
  ],
  rows: [
    [1, 'Alder\tLtd', 125_000],
    [2, 'Birch Ltd', null]
  ],
  total: 2,
  offset: 0,
  limit: 100,
  clientColumn: 'id',
  client: null
}
/** What Copy this page copied at the base (3fe6939): pageAsTsv's text, unchanged. */
const PAGE_TSV = 'Id\tName\tFee\n1\tAlder Ltd\t1250.00\n2\tBirch Ltd\t'

describe('the Data explorer’s Copy this page (P9.74s)', () => {
  it('keeps the tab-separated text it copied before, cell for cell', () => {
    expect(pageAsTsv(page)).toBe(PAGE_TSV)
    expect(pageAsCells(page).map((r) => r.join('\t')).join('\n')).toBe(PAGE_TSV)
  })

  it.each([['win32'], ['linux']] as const)('copies today’s text alone off a Mac (%s)', async (platform) => {
    root.dataset.platform = platform
    const clip = stubClipboard()
    installBridge({ 'data.catalogue': () => ok(catalogue), 'data.rows': () => ok(page) })
    renderWithApp(createElement(DataExplorer, { params: { table: 'clients' } }))
    fireEvent.click(await screen.findByRole('button', { name: /Copy this page/ }))
    await waitFor(() => expect(clip.writeText).toHaveBeenCalledWith(PAGE_TSV))
    expect(clip.write).not.toHaveBeenCalled()
    expect(clip.built).toHaveLength(0)
  })

  it('copies the same text and the page as a table on a Mac', async () => {
    root.dataset.platform = 'darwin'
    const clip = stubClipboard()
    installBridge({ 'data.catalogue': () => ok(catalogue), 'data.rows': () => ok(page) })
    renderWithApp(createElement(DataExplorer, { params: { table: 'clients' } }))
    fireEvent.click(await screen.findByRole('button', { name: /Copy this page/ }))
    await waitFor(() => expect(clip.write).toHaveBeenCalledTimes(1))
    expect(clip.writeText).not.toHaveBeenCalled()
    expect(await blobText(clip.built[0]['text/plain'])).toBe(PAGE_TSV)
    expect(await blobText(clip.built[0]['text/html'])).toBe(tableHtml(pageAsCells(page)))
  })
})

const EMAIL = { key: 'email', label: 'Email address', reason: 'Needed for correspondence, engagement letters and invoices.' } as const
const AUTH = { key: 'auth_code', label: 'Companies House authentication code', reason: 'Needed to file at Companies House.' } as const
const worklist: GapsWorklist = {
  rows: [
    { client: { id: 1, code: 'CL0001', name: 'Alder\tBakeries <Ltd>', type: 'company', noLonger: null, status: 'active' }, assignee: { id: 3, name: 'Sam Staff' }, gaps: [EMAIL, AUTH], applies: 12 },
    { client: { id: 2, code: 'CL0002', name: 'Birch & Sons', type: 'partnership', noLonger: null, status: 'active' }, assignee: null, gaps: [EMAIL], applies: 8 }
  ],
  requirements: [
    { ...EMAIL, clients: 2 },
    { ...AUTH, clients: 1 }
  ],
  totals: { gaps: 3, clientsWithGaps: 2, clientsChecked: 5 },
  checkedAt: null,
  people: [{ id: 3, name: 'Sam Staff' }]
} as unknown as GapsWorklist

/** What Copy as table copied at the base (3fe6939) for this list, byte for byte. */
const GAPS_TSV =
  'Client\tCode\tType\tLooked after by\tMissing\n' +
  'Alder Bakeries <Ltd>\tCL0001\tLimited company\tSam Staff\tEmail address; Companies House authentication code\n' +
  'Birch & Sons\tCL0002\tPartnership\tNobody\tEmail address'

describe('the onboarding gaps’ Copy as table (P9.74t)', () => {
  it.each([['win32'], ['linux'], [undefined]] as const)('copies today’s text alone off a Mac, byte for byte (%s)', async (platform) => {
    if (platform) root.dataset.platform = platform
    const clip = stubClipboard()
    installBridge({ 'onboarding.gaps': () => ok(worklist) })
    renderWithApp(createElement(OnboardingGapsScreen))
    expect(await screen.findByText('3 gaps across 2 clients')).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: /Copy as table/ }))
    await waitFor(() => expect(clip.writeText).toHaveBeenCalledTimes(1))
    expect(clip.writeText).toHaveBeenCalledWith(GAPS_TSV)
    expect(clip.write).not.toHaveBeenCalled()
    expect(clip.built).toHaveLength(0)
  })

  it('copies the same text and the rows as a table on a Mac', async () => {
    root.dataset.platform = 'darwin'
    const clip = stubClipboard()
    installBridge({ 'onboarding.gaps': () => ok(worklist) })
    renderWithApp(createElement(OnboardingGapsScreen))
    expect(await screen.findByText('3 gaps across 2 clients')).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: /Copy as table/ }))
    await waitFor(() => expect(clip.write).toHaveBeenCalledTimes(1))
    expect(clip.writeText).not.toHaveBeenCalled()
    expect(await blobText(clip.built[0]['text/plain'])).toBe(GAPS_TSV)
    const html = await blobText(clip.built[0]['text/html'])
    expect(html).toBe(tableHtml(GAPS_TSV.split('\n').map((line) => line.split('\t'))))
    expect(html).toContain('<td>Alder Bakeries &lt;Ltd&gt;</td>')
    expect(html).toContain('<th>Looked after by</th>')
  })
})
