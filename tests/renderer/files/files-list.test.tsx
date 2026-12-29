// @vitest-environment jsdom
/**
 * P11.59c: the Files list across clients (FilesTab), drawn against a
 * stand-in API: what it lists and asks for, the search sent 300 ms after the
 * last key, each filter, the two days, the order and the pages the main
 * process makes, a row's three ways on, the ticked files with Tags and Seal,
 * the list kept live and found as it was left, and what it says when it is
 * empty, fails, or the client folders are not ready on this PC. Made-up
 * clients, files and tags only.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import type { FileSearchPage, FileSearchQuery, FoundFile } from '@shared/contracts/files'
import type { Role } from '@shared/domain/roles'
import FilesTab from '@renderer/screens/files/FilesTab'
import { SEARCH_AFTER_MS, useFilesList } from '@renderer/screens/files/useFilesTab'
import { useRouter } from '@renderer/stores/router'
import { callsTo, file, hearEvents, installBridge, ok, refuse, renderWithApp, TAGS, type Answer } from './kit'

beforeEach(() => {
  useRouter.getState().reset()
  useFilesList.getState().reset()
})

afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
  delete window.aeterna
  window.sessionStorage.clear()
})

const ALDER = { id: 7, code: 'CL0007', name: 'Alder Ltd' }
const BIRCH = { id: 8, code: 'CL0008', name: 'Birch & Co' }
const found = (over: Partial<FoundFile> = {}): FoundFile => {
  const { sameContent: _none, ...rest } = file(over)
  return { ...rest, client: over.client ?? ALDER }
}
const pageOf = (rows: FoundFile[], over: Partial<FileSearchPage> = {}): FileSearchPage => ({ rows, total: rows.length, page: 1, pageSize: 50, pages: 1, sort: { by: 'name', dir: 'asc' }, ...over })

const ACCOUNTS = found({ id: 1, fileName: 'Accounts 2026.pdf', tags: [11], note: 'Signed by both directors' })
const LETTER = found({ id: 2, fileName: 'Bank letter.docx', extension: 'docx', subFolder: 'Correspondence', folder: 'Correspondence', client: BIRCH, tags: [41, 12, 11] })
const PASSPORT = found({ id: 3, fileName: 'Passport.jpg', extension: 'jpg', state: 'sealed', subFolder: null, folder: '', modifiedAt: null, documentId: 9, client: BIRCH })
const GONE = found({ id: 4, fileName: 'Old ledger.xls', extension: 'xls', state: 'missing', missingSince: '2026-12-20T09:00:00.000Z' })
const FOUR = [ACCOUNTS, LETTER, GONE, PASSPORT]

/** The list on a stand-in API that answers `answer(request)` to each search. */
async function open(answer: (req: FileSearchQuery) => FileSearchPage = () => pageOf(FOUR), over: Record<string, Answer> = {}, role: Role = 'partner') {
  const bridge = installBridge(
    { 'fileTags.list': () => ok(TAGS), 'fileLocation.get': () => ok({ state: 'ready' }), 'files.search': (req) => ok(answer((req ?? {}) as FileSearchQuery)), ...over },
    role
  )
  const send = hearEvents(bridge)
  const view = renderWithApp(<FilesTab />)
  const table = await screen.findByRole('table', { name: 'Files' })
  const searches = (): FileSearchQuery[] => callsTo(bridge, 'files.search') as FileSearchQuery[]
  // The first answer is drawn before a test goes on: its rows, or what the list says when it has none.
  await waitFor(() => expect(within(table).queryAllByRole('row').length > 1 || screen.queryByText(/^No files/) !== null).toBe(true))
  return { bridge, send, view, table, searches, last: () => searches().at(-1), user: userEvent.setup() }
}
const names = (): string[] => screen.getAllByRole('row').flatMap((row) => row.getAttribute('aria-label')?.replace(/^Open /, '') ?? [])
const box = (): HTMLInputElement => screen.getByRole('searchbox', { name: 'Search every client’s files' }) as HTMLInputElement
const choose = (user: ReturnType<typeof userEvent.setup>, label: string, option: string): Promise<void> => user.selectOptions(screen.getByRole('combobox', { name: label }), option)
const tick = (name: string): HTMLInputElement => screen.getByRole('checkbox', { name: `Tick: Open ${name}` }) as HTMLInputElement
const bar = (): HTMLElement | null => screen.queryByRole('region', { name: 'Ticked files' })

describe('the Files list across clients', () => {
  it('lists the files the main process answers, each with its client first, and asks for the first page of everything', async () => {
    const { table, searches } = await open()
    await within(table).findByText('Accounts 2026.pdf')
    expect(within(table).getAllByRole('columnheader').map((h) => h.textContent?.trim())).toEqual(['', 'Client', 'File', 'Folder', 'Size', 'Modified', 'Added', ''])
    expect(names()).toEqual(['Accounts 2026.pdf', 'Bank letter.docx', 'Old ledger.xls', 'Passport.jpg'])
    const letter = within(screen.getByRole('row', { name: 'Open Bank letter.docx' }))
    expect(letter.getByText('Birch & Co')).toBeTruthy()
    expect(letter.getByText('CL0008')).toBeTruthy()
    expect(letter.getByText('Correspondence')).toBeTruthy()
    // Its tags by name, in the list's order, as on the client's own tab.
    expect(letter.getAllByText(/^(Accounts|Tax|Signed)$/).map((badge) => badge.textContent)).toEqual(['Accounts', 'Tax', 'Signed'])
    expect(within(screen.getByRole('row', { name: 'Open Accounts 2026.pdf' })).getByText('Signed by both directors')).toBeTruthy()
    expect(within(screen.getByRole('row', { name: 'Open Passport.jpg' })).getByText('Sealed')).toBeTruthy()
    expect(within(screen.getByRole('row', { name: 'Open Old ledger.xls' })).getByText('Missing')).toBeTruthy()
    expect(screen.getByText('1–4 of 4 files')).toBeTruthy()
    expect(screen.getByText('Page 1 of 1')).toBeTruthy()
    expect(searches()).toEqual([{ page: 1 }])
    // Nothing narrows the list yet, and nothing is ticked.
    expect(screen.queryByRole('button', { name: 'Clear the search and filters' })).toBeNull()
    expect(bar()).toBeNull()
  })

  it('sends the search 300 milliseconds after the last key, once, with what was typed', async () => {
    const { searches } = await open()
    expect(SEARCH_AFTER_MS).toBe(300)
    const called: number[] = []
    const invoke = window.aeterna!.invoke
    window.aeterna!.invoke = ((channel: string, req: unknown) => {
      if (channel === 'files.search') called.push(performance.now())
      return invoke(channel as never, req as never)
    }) as typeof invoke
    fireEvent.change(box(), { target: { value: 'b' } })
    fireEvent.change(box(), { target: { value: 'ba' } })
    const lastKey = performance.now()
    fireEvent.change(box(), { target: { value: '  bank ' } })
    await waitFor(() => expect(called).toHaveLength(1))
    // A timer never fires early: the one search went no sooner than the wait after the last key.
    expect(called[0] - lastKey).toBeGreaterThanOrEqual(SEARCH_AFTER_MS - 5)
    expect(searches()).toEqual([{ page: 1 }, { text: 'bank', page: 1 }])
    expect(screen.getByRole('button', { name: 'Clear the search and filters' })).toBeTruthy()
  })

  it('sends each filter at once: a tag by its path, a type of file, a state and the two days, and starts again from the first page', async () => {
    const { user, last } = await open((req) => pageOf(FOUR, { total: 120, pages: 3, page: req.page ?? 1 }))
    await user.click(screen.getByRole('button', { name: 'Next' }))
    await waitFor(() => expect(last()).toEqual({ page: 2 }))
    const tag = screen.getByRole('combobox', { name: 'Tag' })
    const paths = ['Category', 'Category › Accounts', 'Category › Tax', 'Tax year', 'Tax year › 2025-26', 'Source', 'Source › Email', 'Year end pack', 'Year end pack › Signed']
    expect(within(tag).getAllByRole('option').map((o) => o.textContent)).toEqual(['Any tag', ...paths])
    await choose(user, 'Tag', 'Year end pack › Signed')
    await waitFor(() => expect(last()).toEqual({ tagIds: [41], page: 1 }))
    expect(within(screen.getByRole('combobox', { name: 'Type of file' })).getAllByRole('option').map((o) => o.textContent)).toEqual(['Any type', 'Documents', 'Spreadsheets', 'PDFs', 'Pictures', 'Emails', 'Other'])
    await choose(user, 'Type of file', 'Spreadsheets')
    await waitFor(() => expect(last()).toEqual({ tagIds: [41], kinds: ['spreadsheet'], page: 1 }))
    expect(within(screen.getByRole('combobox', { name: 'State of the file' })).getAllByRole('option').map((o) => o.textContent)).toEqual(['Any state', 'In the folder', 'Missing', 'Sealed'])
    await choose(user, 'State of the file', 'Sealed')
    await waitFor(() => expect(last()).toEqual({ tagIds: [41], kinds: ['spreadsheet'], states: ['sealed'], page: 1 }))
    fireEvent.change(screen.getByLabelText('Modified from'), { target: { value: '2026-12-01' } })
    fireEvent.change(screen.getByLabelText('Modified to'), { target: { value: '2026-12-31' } })
    await waitFor(() => expect(last()).toEqual({ tagIds: [41], kinds: ['spreadsheet'], states: ['sealed'], from: '2026-12-01', to: '2026-12-31', page: 1 }))
    // Each choice put back is left out of what is asked.
    await choose(user, 'Tag', 'Any tag')
    await choose(user, 'Type of file', 'Any type')
    await choose(user, 'State of the file', 'Any state')
    fireEvent.change(screen.getByLabelText('Modified from'), { target: { value: '' } })
    await waitFor(() => expect(last()).toEqual({ to: '2026-12-31', page: 1 }))
  })

  it('says so when the first day is after the last, and searches for nothing until it is put right', async () => {
    const { searches } = await open()
    fireEvent.change(screen.getByLabelText('Modified from'), { target: { value: '2026-12-10' } })
    await waitFor(() => expect(searches()).toHaveLength(2))
    // A day alone narrows the list, so it can be cleared.
    expect(screen.getByRole('button', { name: 'Clear the search and filters' })).toBeTruthy()
    fireEvent.change(screen.getByLabelText('Modified to'), { target: { value: '2026-12-01' } })
    expect(await screen.findByRole('alert')).toHaveProperty('textContent', 'The first day is after the last day.')
    await act(async () => void (await new Promise((done) => setTimeout(done, 20))))
    expect(searches()).toHaveLength(2)
    fireEvent.change(screen.getByLabelText('Modified to'), { target: { value: '2026-12-10' } })
    await waitFor(() => expect(searches().at(-1)).toEqual({ from: '2026-12-10', to: '2026-12-10', page: 1 }))
    expect(screen.queryByRole('alert')).toBeNull()
  })

  it('clears the search and the filters together, and keeps the order', async () => {
    const { user, last } = await open()
    await user.click(within(screen.getByRole('columnheader', { name: /Size/ })).getByRole('button'))
    await choose(user, 'Type of file', 'PDFs')
    fireEvent.change(box(), { target: { value: 'accounts' } })
    await waitFor(() => expect(last()).toEqual({ text: 'accounts', kinds: ['pdf'], sort: { by: 'size', dir: 'asc' }, page: 1 }))
    await user.click(screen.getByRole('button', { name: 'Clear the search and filters' }))
    await waitFor(() => expect(last()).toEqual({ sort: { by: 'size', dir: 'asc' }, page: 1 }))
    expect(box().value).toBe('')
    expect((screen.getByRole('combobox', { name: 'Type of file' }) as HTMLSelectElement).value).toBe('')
    expect(screen.queryByRole('button', { name: 'Clear the search and filters' })).toBeNull()
  })
})

describe('the Files list: the order and the pages', () => {
  it('asks the main process for the order a heading names, and draws the rows as they come', async () => {
    // The answer is in no order a table would make of it: it must be drawn as it comes, both ways.
    const { user, last } = await open((req) => pageOf(req.sort?.dir === 'desc' ? [LETTER, GONE, ACCOUNTS, PASSPORT] : [GONE, PASSPORT, ACCOUNTS, LETTER]))
    await waitFor(() => expect(names()).toEqual(['Old ledger.xls', 'Passport.jpg', 'Accounts 2026.pdf', 'Bank letter.docx']))
    // By name, upwards, until a heading is pressed.
    expect(screen.getByRole('columnheader', { name: /File/ }).getAttribute('aria-sort')).toBe('ascending')
    const press = (heading: RegExp): Promise<void> => user.click(within(screen.getByRole('columnheader', { name: heading })).getByRole('button'))
    await press(/Client/)
    await waitFor(() => expect(last()).toEqual({ sort: { by: 'client', dir: 'asc' }, page: 1 }))
    expect(names()).toEqual(['Old ledger.xls', 'Passport.jpg', 'Accounts 2026.pdf', 'Bank letter.docx'])
    await press(/Client/)
    await waitFor(() => expect(last()).toEqual({ sort: { by: 'client', dir: 'desc' }, page: 1 }))
    await waitFor(() => expect(names()).toEqual(['Bank letter.docx', 'Old ledger.xls', 'Accounts 2026.pdf', 'Passport.jpg']))
    expect(screen.getByRole('columnheader', { name: /Client/ }).getAttribute('aria-sort')).toBe('descending')
    for (const [heading, by] of [[/Folder/, 'folder'], [/Size/, 'size'], [/Modified/, 'modified'], [/Added/, 'added'], [/File/, 'name']] as const) {
      await press(heading)
      await waitFor(() => expect(last()).toEqual({ sort: { by, dir: 'asc' }, page: 1 }))
    }
  })

  it('keeps the page shown, rows and all, while the next one is read', async () => {
    let answer: (page: FileSearchPage) => void = () => undefined
    const second = new Promise<FileSearchPage>((resolve) => (answer = resolve))
    const bridge = installBridge({
      'fileTags.list': () => ok(TAGS),
      'fileLocation.get': () => ok({ state: 'ready' }),
      'files.search': ((req: FileSearchQuery) => (req.page === 2 ? second.then(ok) : ok(pageOf([ACCOUNTS, LETTER], { total: 51, pages: 2 })))) as unknown as Answer
    })
    renderWithApp(<FilesTab />)
    const user = userEvent.setup()
    await user.click(await screen.findByRole('row', { name: 'Open Accounts 2026.pdf' }).then(() => screen.getByRole('button', { name: 'Next' })))
    await waitFor(() => expect(callsTo(bridge, 'files.search')).toHaveLength(2))
    // Asked for, and not answered yet: the first page is still there to read, and still the first page.
    expect(screen.getByRole('row', { name: 'Open Accounts 2026.pdf' })).toBeTruthy()
    expect(screen.getByText('Page 1 of 2')).toBeTruthy()
    await act(async () => answer(pageOf([PASSPORT], { total: 51, pages: 2, page: 2 })))
    expect(await screen.findByRole('row', { name: 'Open Passport.jpg' })).toBeTruthy()
    expect(screen.getByText('51–51 of 51 files')).toBeTruthy()
    expect(screen.queryByRole('row', { name: 'Open Accounts 2026.pdf' })).toBeNull()
  })

  it('goes from page to page, says which rows are shown, and follows the page the main process answers', async () => {
    const fifty = Array.from({ length: 50 }, (_, i) => found({ id: i + 1, fileName: `File ${i + 1}.pdf` }))
    const { user, last } = await open((req) => {
      const page = Math.min(req.page ?? 1, 3)
      return pageOf(page === 3 ? fifty.slice(0, 20).map((f) => ({ ...f, id: f.id + 100 })) : fifty.map((f) => ({ ...f, id: f.id + (page - 1) * 50 })), { total: 1_120, pages: 3, page })
    })
    expect(await screen.findByText('1–50 of 1,120 files')).toBeTruthy()
    expect(screen.getByText('Page 1 of 3')).toBeTruthy()
    const previous = screen.getByRole('button', { name: 'Previous' }) as HTMLButtonElement
    const next = screen.getByRole('button', { name: 'Next' }) as HTMLButtonElement
    expect([previous.disabled, next.disabled]).toEqual([true, false])
    await user.click(next)
    expect(await screen.findByText('51–100 of 1,120 files')).toBeTruthy()
    expect(last()).toEqual({ page: 2 })
    await user.click(next)
    expect(await screen.findByText('101–120 of 1,120 files')).toBeTruthy()
    expect([previous.disabled, next.disabled]).toEqual([false, true])
    await user.click(previous)
    expect(await screen.findByText('Page 2 of 3')).toBeTruthy()
    // Left on a page the list no longer has, it is shown the last one and keeps that.
    act(() => useFilesList.getState().set({ page: 9 }))
    expect(await screen.findByText('Page 3 of 3')).toBeTruthy()
    await waitFor(() => expect(useFilesList.getState().page).toBe(3))
    expect(within(screen.getByRole('navigation', { name: 'Pages of files' })).getByText('101–120 of 1,120 files')).toBeTruthy()
  })
})

describe('the Files list: a row', () => {
  it('opens its file, shows it in its folder, and goes to its client’s own files, each by a record', async () => {
    const { user, bridge } = await open(undefined, { 'files.open': () => ok({ shownInFolder: false }), 'files.show': () => ok(undefined) })
    await user.click(await screen.findByRole('row', { name: 'Open Bank letter.docx' }))
    await waitFor(() => expect(callsTo(bridge, 'files.open')).toEqual([{ id: 2 }]))
    await user.click(screen.getByRole('button', { name: 'Show Bank letter.docx in its folder' }))
    await waitFor(() => expect(callsTo(bridge, 'files.show')).toEqual([{ id: 2 }]))
    // Neither button opens the file as well.
    expect(callsTo(bridge, 'files.open')).toHaveLength(1)
    // A missing file is in no folder to be shown in.
    expect((screen.getByRole('button', { name: 'Show Old ledger.xls in its folder' }) as HTMLButtonElement).disabled).toBe(true)
    await user.click(within(screen.getByRole('row', { name: 'Open Bank letter.docx' })).getByRole('button', { name: 'Go to Birch & Co’s files' }))
    expect(useRouter.getState().location).toEqual({ id: 'clientFile', params: { clientId: 8, tab: 'documents' } })
    expect(callsTo(bridge, 'files.open')).toHaveLength(1)
  })
})

describe('the Files list: ticked files', () => {
  const twoPages = (req: FileSearchQuery): FileSearchPage => pageOf((req.page ?? 1) === 2 ? [GONE, PASSPORT] : [ACCOUNTS, LETTER], { total: 4, pages: 2, page: req.page ?? 1 })

  it('keeps the ticks from page to page and through a search, and unticks them all from the bar', async () => {
    const { user } = await open(twoPages)
    await user.click(tick('Bank letter.docx'))
    expect(within(bar()!).getByText('1 file ticked')).toBeTruthy()
    await user.click(screen.getByRole('button', { name: 'Next' }))
    await screen.findByRole('row', { name: 'Open Passport.jpg' })
    // The other page's tick stands, and this page's rows are not ticked.
    expect(within(bar()!).getByText('1 file ticked')).toBeTruthy()
    expect([tick('Old ledger.xls').checked, tick('Passport.jpg').checked]).toEqual([false, false])
    await user.click(tick('Passport.jpg'))
    expect(within(bar()!).getByText('2 files ticked')).toBeTruthy()
    // Every row of this page with the heading's box: the first page's tick is still there, and unticking the page leaves it.
    await user.click(screen.getByRole('checkbox', { name: 'Tick every row' }))
    expect(within(bar()!).getByText('3 files ticked')).toBeTruthy()
    await user.click(screen.getByRole('checkbox', { name: 'Untick every row' }))
    expect(within(bar()!).getByText('1 file ticked')).toBeTruthy()
    fireEvent.change(box(), { target: { value: 'ledger' } })
    await screen.findByRole('button', { name: 'Clear the search and filters' })
    expect(within(bar()!).getByText('1 file ticked')).toBeTruthy()
    await user.click(screen.getByRole('button', { name: 'Previous' }))
    await screen.findByRole('row', { name: 'Open Bank letter.docx' })
    expect(tick('Bank letter.docx').checked).toBe(true)
    await user.click(within(bar()!).getByRole('button', { name: 'Untick all' }))
    expect(bar()).toBeNull()
    expect(tick('Bank letter.docx').checked).toBe(false)
  })

  it('opens the tag picker on the ticked files, of both pages, and sends them all at Apply', async () => {
    const { user, bridge } = await open(twoPages, { 'files.tag': () => ok({ files: 2, put: 1, takenOff: 0 }) })
    await user.click(tick('Bank letter.docx'))
    await user.click(screen.getByRole('button', { name: 'Next' }))
    await user.click(tick(await screen.findByRole('row', { name: 'Open Passport.jpg' }).then(() => 'Passport.jpg')))
    await user.click(within(bar()!).getByRole('button', { name: 'Tags…' }))
    const dialog = await screen.findByRole('dialog', { name: 'Tags' })
    expect(within(dialog).getByText('2 files')).toBeTruthy()
    // The letter carries Accounts, Tax and Signed; the passport none of them.
    expect((within(dialog).getByRole('checkbox', { name: 'Accounts' }) as HTMLInputElement).indeterminate).toBe(true)
    await user.click(within(dialog).getByRole('checkbox', { name: 'Email' }))
    await user.click(within(dialog).getByRole('button', { name: 'Apply' }))
    await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Tags' })).toBeNull())
    expect(callsTo(bridge, 'files.tag')).toEqual([{ ids: [2, 3], add: [31] }])
    expect(within(bar()!).getByText('2 files ticked')).toBeTruthy()
  })

  it('offers Seal only when a ticked file is in a folder, and seals those that are', async () => {
    const { user, bridge } = await open(undefined, { 'files.seal': (req) => ok({ sealed: (req as { ids: number[] }).ids.map((id) => ({ id, fileName: 'x', documentId: id + 50, category: 'general', warning: null })), notSealed: [] }) })
    await user.click(tick('Passport.jpg'))
    await user.click(tick('Old ledger.xls'))
    // A sealed file and a missing one: there is nothing to seal.
    expect(within(bar()!).queryByRole('button', { name: 'Seal…' })).toBeNull()
    expect(within(bar()!).getByRole('button', { name: 'Tags…' })).toBeTruthy()
    await user.click(tick('Accounts 2026.pdf'))
    await user.click(tick('Bank letter.docx'))
    await user.click(within(bar()!).getByRole('button', { name: 'Seal…' }))
    const dialog = await screen.findByRole('dialog', { name: /Seal/ })
    // Only the two that are in a folder are the dialog's, whichever clients they are of.
    expect(within(dialog).getByText('Accounts 2026.pdf')).toBeTruthy()
    expect(within(dialog).getByText('Bank letter.docx')).toBeTruthy()
    expect(within(dialog).queryByText('Passport.jpg')).toBeNull()
    await user.click(within(dialog).getByRole('button', { name: /^Seal/ }))
    await waitFor(() => expect(callsTo(bridge, 'files.seal')).toEqual([{ ids: [1, 2] }]))
    // Sealing reads no client's documents and asks for no folder.
    expect(callsTo(bridge, 'documents.list')).toEqual([])
  })
})

describe('the Files list kept live, and found as it was left', () => {
  it('reads the list and the tags again when any client’s files change, and gives a ticked file what the page says of it now', async () => {
    let tagged = false
    const { user, send, searches, bridge } = await open(() => pageOf([tagged ? { ...ACCOUNTS, tags: [11, 12] } : ACCOUNTS, LETTER]))
    await user.click(tick('Accounts 2026.pdf'))
    tagged = true
    act(() => send('files.changed', { clientIds: [99], at: '2026-12-29T12:00:00.000Z' }))
    await waitFor(() => expect(searches()).toHaveLength(2))
    expect(callsTo(bridge, 'fileTags.list')).toHaveLength(2)
    await within(screen.getByRole('row', { name: 'Open Accounts 2026.pdf' })).findByText('Tax')
    expect(within(bar()!).getByText('1 file ticked')).toBeTruthy()
    // The picker is opened on the file as it is now: Tax is on it.
    await user.click(within(bar()!).getByRole('button', { name: 'Tags…' }))
    const dialog = await screen.findByRole('dialog', { name: 'Tags' })
    await waitFor(() => expect((within(dialog).getByRole('checkbox', { name: 'Tax' }) as HTMLInputElement).checked).toBe(true))
  })

  it('is as it was left when the person comes back to it', async () => {
    const first = await open((req) => pageOf(FOUR, { total: 120, pages: 3, page: req.page ?? 1 }))
    await first.user.click(tick('Bank letter.docx'))
    await choose(first.user, 'State of the file', 'In the folder')
    fireEvent.change(box(), { target: { value: 'letter' } })
    await waitFor(() => expect(first.last()).toEqual({ text: 'letter', states: ['present'], page: 1 }))
    await first.user.click(screen.getByRole('button', { name: 'Next' }))
    await waitFor(() => expect(first.last()).toEqual({ text: 'letter', states: ['present'], page: 2 }))
    first.view.unmount()
    const again = await open((req) => pageOf(FOUR, { total: 120, pages: 3, page: req.page ?? 1 }))
    await waitFor(() => expect(again.last()).toEqual({ text: 'letter', states: ['present'], page: 2 }))
    expect(box().value).toBe('letter')
    expect((screen.getByRole('combobox', { name: 'State of the file' }) as HTMLSelectElement).value).toBe('present')
    expect(within(bar()!).getByText('1 file ticked')).toBeTruthy()
    // The search that was typed is asked for at once: nobody is typing now.
    expect(again.searches()[0]).toEqual({ text: 'letter', states: ['present'], page: 2 })
  })
})

describe('the Files list: empty, failed, and the client folders not ready', () => {
  it('says there are no files yet, and when none match, what was searched for', async () => {
    const { user } = await open((req) => pageOf(req.text || req.kinds ? [] : []))
    expect(await screen.findByText('No files yet')).toBeTruthy()
    expect(screen.queryByRole('navigation', { name: 'Pages of files' })).toBeNull()
    fireEvent.change(box(), { target: { value: 'cheese' } })
    expect(await screen.findByText('No files match')).toBeTruthy()
    expect(screen.getByText('Nothing matches “cheese”.')).toBeTruthy()
    await choose(user, 'Type of file', 'PDFs')
    expect(await screen.findByText('Nothing matches “cheese” with these filters.')).toBeTruthy()
    fireEvent.change(box(), { target: { value: '' } })
    expect(await screen.findByText('Nothing matches with these filters.')).toBeTruthy()
    // The empty list's own button clears too.
    const clears = screen.getAllByRole('button', { name: 'Clear the search and filters' })
    expect(clears).toHaveLength(2)
    await user.click(clears[1])
    expect(await screen.findByText('No files yet')).toBeTruthy()
  })

  it('says what went wrong in the main process’s words, and looks again on Try again', async () => {
    let failing = true
    const bridge = installBridge({
      'fileTags.list': () => ok(TAGS),
      'fileLocation.get': () => ok({ state: 'ready' }),
      'files.search': () => (failing ? refuse('unavailable', 'The database is busy just now.') : ok(pageOf([ACCOUNTS])))
    })
    renderWithApp(<FilesTab />)
    expect(await screen.findByText('The files couldn’t be loaded')).toBeTruthy()
    expect(screen.getByText('The database is busy just now.')).toBeTruthy()
    // The search and the filters stay, to try another way.
    expect(box()).toBeTruthy()
    failing = false
    await userEvent.setup().click(screen.getByRole('button', { name: 'Try again' }))
    expect(await screen.findByRole('row', { name: 'Open Accounts 2026.pdf' })).toBeTruthy()
    expect(callsTo(bridge, 'files.search')).toHaveLength(2)
  })

  it('says, above the list, what stands between this PC and the client folders, with the step this person can take', async () => {
    const notice = (): HTMLElement | null => screen.queryByTestId('files-notice')
    const ready = await open()
    await within(ready.table).findByText('Accounts 2026.pdf')
    expect(notice()).toBeNull()
    ready.view.unmount()

    const unset = await open(undefined, { 'fileLocation.get': () => ok({ state: 'unset' }) })
    const banner = await screen.findByTestId('files-notice')
    expect(banner.getAttribute('aria-label')).toBe('The client folders')
    expect(within(banner).getByText('Client folders have no place yet')).toBeTruthy()
    // What is only true of one client's tab is not said here.
    expect(within(banner).getByText('Choose where they are kept in Settings → Client folders.')).toBeTruthy()
    await unset.user.click(within(banner).getByRole('button', { name: 'Open Settings' }))
    expect(useRouter.getState().location).toEqual({ id: 'settings', params: { section: 'clientFolders' } })
    // The list is drawn all the same: it comes from the index.
    expect(await screen.findByRole('row', { name: 'Open Accounts 2026.pdf' })).toBeTruthy()
    expect(within(banner).queryByRole('button', { name: 'Make the folder' })).toBeNull()
    unset.view.unmount()

    const staff = await open(undefined, { 'fileLocation.get': () => ok({ state: 'unset' }) }, 'staff')
    expect(within(await screen.findByTestId('files-notice')).getByText('A partner chooses where client folders are kept.')).toBeTruthy()
    expect(screen.queryByRole('button', { name: 'Open Settings' })).toBeNull()
    staff.view.unmount()

    // Choosing the place is a partner's: a manager is told so too.
    const managerUnset = await open(undefined, { 'fileLocation.get': () => ok({ state: 'unset' }) }, 'manager')
    expect(within(await screen.findByTestId('files-notice')).getByText('A partner chooses where client folders are kept.')).toBeTruthy()
    expect(screen.queryByRole('button', { name: 'Open Settings' })).toBeNull()
    managerUnset.view.unmount()

    const manager = await open(undefined, { 'fileLocation.get': () => ok({ state: 'unconnected' }) }, 'manager')
    expect(within(await screen.findByTestId('files-notice')).getByText('This PC isn’t connected to the client folders')).toBeTruthy()
    expect(screen.getByRole('button', { name: 'Open Settings' })).toBeTruthy()
    manager.view.unmount()

    const mismatch = await open(undefined, { 'fileLocation.get': () => ok({ state: 'mismatch' }) }, 'staff')
    expect(within(await screen.findByTestId('files-notice')).getByText('A manager or a partner connects this PC.')).toBeTruthy()
    mismatch.view.unmount()

    let state = 'unreachable'
    const away = await open(undefined, { 'fileLocation.get': () => ok({ state }) })
    expect(within(await screen.findByTestId('files-notice')).getByText('The client folders can’t be reached just now')).toBeTruthy()
    state = 'ready'
    await away.user.click(screen.getByRole('button', { name: 'Try again' }))
    await waitFor(() => expect(notice()).toBeNull())
    expect(callsTo(away.bridge, 'fileLocation.get')).toHaveLength(2)
  })
})
