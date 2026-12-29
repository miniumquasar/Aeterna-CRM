// @vitest-environment jsdom
/**
 * P11.61c: files dropped on the client file's Files tab, against a stand-in
 * API whose bridge takes dropped files (`addDropped`, which in the app reads
 * their paths): where a drop goes, by the row or the group under the
 * pointer, the choice above the table, or sealed; the drop area and its
 * words; what a drop came to; and what is no file, or not for the tab at
 * all. No path is ever on the page. Made-up clients and files only.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, cleanup, createEvent, fireEvent, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import type { AeternaBridge } from '@shared/ipc/bridge'
import { addDropped } from '@renderer/lib/api'
import ClientFilesTab from '@renderer/screens/files/ClientFilesTab'
import { toast } from '@renderer/stores/toast'
import { licenceStatus } from '../licence/fixtures'
import { callsTo, clientFiles, file, installBridge, ok, refuse, renderWithApp, TAGS, type Answer, type FakeBridge } from './kit'

const CLIENT = 7
const FILES = [
  file({ id: 1, fileName: 'Accounts 2026.pdf', subFolder: 'Accounts', folder: 'Accounts' }),
  file({ id: 2, fileName: 'Loose note.txt', extension: 'txt', subFolder: null, folder: '' }),
  file({ id: 3, fileName: 'Old deeds.pdf', subFolder: 'Deeds', folder: 'Deeds' }),
  file({ id: 4, fileName: 'Passport.jpg', extension: 'jpg', state: 'sealed', subFolder: null, folder: '', documentId: 90 }),
  file({ id: 5, fileName: 'Return.pdf', subFolder: 'Tax', folder: 'Tax' })
]
const added = (...names: string[]): unknown => ({ added: names.map((fileName, n) => ({ id: 60 + n, fileName, subFolder: 'Accounts', sizeBytes: 9, already: null })), skipped: [], cancelled: false })
const letter = new File(['made up'], 'Letter.pdf', { type: 'application/pdf' })

type Dropped = { req: unknown; files: File[] }
let drops: Dropped[] = []

/** The tab drawn on the made-up client's files, over a bridge that answers a drop so. */
async function drawn(answer: () => unknown = () => ok(added('Letter.pdf')), over: Record<string, Answer> = {}): Promise<FakeBridge> {
  const bridge = installBridge({ 'fileTags.list': () => ok(TAGS), 'files.list': () => ok(clientFiles({ files: FILES })), ...over })
  bridge.addDropped = (async (req: unknown, files: readonly File[]) => {
    drops.push({ req, files: [...files] })
    return answer()
  }) as AeternaBridge['addDropped']
  renderWithApp(<ClientFilesTab clientId={CLIENT} />)
  await screen.findByRole('table', { name: 'Files' })
  return bridge
}

/** What a drag carries, as the browser gives it: files from outside, or text. */
const carrying = (files: File[], types = files.length ? ['Files'] : ['text/plain']): { files: File[]; types: string[]; dropEffect: string } => ({ files, types, dropEffect: 'none' })
const row = (name: string): HTMLElement => screen.getByRole('row', { name: `Open ${name}` })
const tab = (): HTMLElement => document.querySelector<HTMLElement>('[data-files-tab]')!
const area = (): string | null => screen.queryByTestId('files-drop-area')?.textContent ?? null
/** Drags over an element, and gives what the area says. */
const over = (at: Element, data = carrying([letter])): string | null => {
  fireEvent.dragOver(at, { dataTransfer: data })
  return area()
}
/** Drags out of an element, to another or off the page. The test's browser leaves out where to, so it is put on the event. */
const leave = (from: Element, to: Element | null): void => {
  const event = createEvent.dragLeave(from)
  Object.defineProperty(event, 'relatedTarget', { value: to })
  fireEvent(from, event)
}
const newFilesGo = (label: string): Promise<void> => userEvent.selectOptions(screen.getByRole('combobox', { name: 'Where new files go' }), label)

beforeEach(() => {
  drops = []
})
afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
  delete window.aeterna
})

describe('files dropped on the Files tab', () => {
  it('go where new files go, and are said, listed and read again as chosen ones are', async () => {
    const success = vi.spyOn(toast, 'success')
    const bridge = await drawn()
    expect(area()).toBeNull()
    expect(over(tab())).toBe('Drop to add to General')
    fireEvent.drop(tab(), { dataTransfer: carrying([letter]) })
    expect(area()).toBeNull()
    await waitFor(() => expect(drops).toEqual([{ req: { clientId: CLIENT, subFolder: 'General' }, files: [letter] }]))
    await waitFor(() => expect(success).toHaveBeenCalledWith('1 file added', { description: 'Letter.pdf' }))
    await waitFor(() => expect(callsTo(bridge, 'files.list').length).toBeGreaterThan(1))
    // Nothing on the page ever named a path, or asked the channel itself.
    expect(callsTo(bridge, 'files.addDropped')).toEqual([])
  })

  it('go to the sub-folder of the row under the pointer, when new files can go there', async () => {
    await drawn()
    await newFilesGo('Payroll')
    expect(over(within(row('Accounts 2026.pdf')).getByText('Accounts 2026.pdf'))).toBe('Drop to add to Accounts')
    expect(over(row('Return.pdf'))).toBe('Drop to add to Tax')
    // At the top of the folder, in a sub-folder the list doesn't offer, and sealed: where new files go.
    for (const name of ['Loose note.txt', 'Old deeds.pdf', 'Passport.jpg']) expect(over(row(name)), name).toBe('Drop to add to Payroll')
    expect(over(screen.getByRole('button', { name: 'Add files' }))).toBe('Drop to add to Payroll')
    fireEvent.drop(row('Return.pdf'), { dataTransfer: carrying([letter]) })
    await waitFor(() => expect(drops.map((d) => d.req)).toEqual([{ clientId: CLIENT, subFolder: 'Tax' }]))
  })

  it('go to the sub-folder a group names, when the files are grouped by folder', async () => {
    await drawn()
    await userEvent.click(screen.getByRole('radio', { name: 'By folder' }))
    expect(over(within(screen.getByRole('region', { name: 'Tax' })).getByRole('heading'))).toBe('Drop to add to Tax')
    expect(over(within(screen.getByRole('region', { name: 'Deeds' })).getByRole('heading'))).toBe('Drop to add to General')
    await userEvent.click(screen.getByRole('radio', { name: 'By type' }))
    expect(over(screen.getAllByRole('heading', { level: 4 })[0])).toBe('Drop to add to General')
  })

  it('are added sealed wherever they are dropped, when that is what is chosen', async () => {
    await drawn()
    await newFilesGo('Identity document (sealed)')
    expect(over(row('Return.pdf'))).toBe('Drop to add sealed, as an identity document')
    fireEvent.drop(row('Return.pdf'), { dataTransfer: carrying([letter]) })
    await waitFor(() => expect(drops.map((d) => d.req)).toEqual([{ clientId: CLIENT, sealAs: 'identity' }]))
  })

  it('show the area only while they are over the tab, and are taken as a copy', async () => {
    await drawn()
    const data = carrying([letter])
    // Taken by the tab: a drag nobody takes can't be dropped.
    expect(fireEvent.dragOver(row('Return.pdf'), { dataTransfer: data })).toBe(false)
    expect(area()).toBe('Drop to add to Tax')
    expect(data.dropEffect).toBe('copy')
    // From one thing in the tab to another is not out of it.
    leave(row('Return.pdf'), row('Accounts 2026.pdf'))
    expect(area()).toBe('Drop to add to Tax')
    leave(tab(), document.body)
    expect(area()).toBeNull()
    over(tab())
    leave(tab(), null)
    expect(area()).toBeNull()
  })

  it('say each that wasn’t added, with why, and which were filed already', async () => {
    const warning = vi.spyOn(toast, 'warning')
    const already = { here: [{ id: 5, fileName: 'Return.pdf', subFolder: 'Tax' }], hereMore: 0, elsewhere: [], elsewhereMore: 0, hidden: 0 }
    await drawn(() => ok({ added: [{ id: 60, fileName: 'Return (2).pdf', subFolder: 'Tax', sizeBytes: 9, already }], skipped: [{ name: 'A folder', reason: 'Only files can be added.' }], cancelled: false }))
    fireEvent.drop(row('Return.pdf'), { dataTransfer: carrying([letter]) })
    await waitFor(() => expect(warning).toHaveBeenCalledWith('A folder wasn’t added', { description: 'Only files can be added.' }))
    expect((await screen.findByTestId('files-already-filed')).textContent).toContain('Return (2).pdf: Already filed here as Return.pdf (Tax)')
  })

  it('are refused in the main process’s words', async () => {
    const error = vi.spyOn(toast, 'error')
    await drawn(() => refuse('conflict', 'The client’s folder isn’t there. Make the folder again first.'))
    fireEvent.drop(tab(), { dataTransfer: carrying([letter]) })
    await waitFor(() => expect(error).toHaveBeenCalledWith('The files couldn’t be added', { description: 'The client’s folder isn’t there. Make the folder again first.' }))
  })

  it('are each told of when one drop follows another before the first is done', async () => {
    const success = vi.spyOn(toast, 'success')
    const waiting: Array<(answer: unknown) => void> = []
    await drawn(() => new Promise((done) => waiting.push(done)))
    fireEvent.drop(row('Return.pdf'), { dataTransfer: carrying([letter]) })
    fireEvent.drop(row('Accounts 2026.pdf'), { dataTransfer: carrying([letter]) })
    await waitFor(() => expect(waiting).toHaveLength(2))
    expect(screen.getByRole('button', { name: 'Add files' }).getAttribute('aria-busy')).toBe('true')
    await act(async () => waiting.forEach((done, n) => done(ok(added(`Letter ${n}.pdf`)))))
    await waitFor(() => expect(success.mock.calls.map(([, more]) => more?.description).sort()).toEqual(['Letter 0.pdf', 'Letter 1.pdf']))
  })

  it('show Add files busy while they are added, as chosen ones do', async () => {
    let done: (answer: unknown) => void = () => undefined
    await drawn(undefined, { 'files.add': () => new Promise((resolve) => (done = resolve)) })
    const button = (): HTMLElement => screen.getByRole('button', { name: 'Add files' })
    await userEvent.click(button())
    await waitFor(() => expect(button().getAttribute('aria-busy')).toBe('true'))
    await act(async () => done(ok(added('Letter.pdf'))))
    await waitFor(() => expect(button().getAttribute('aria-busy')).not.toBe('true'))
  })

  it('say so when what was dropped is no file', async () => {
    const warning = vi.spyOn(toast, 'warning')
    await drawn()
    fireEvent.drop(tab(), { dataTransfer: carrying([]) })
    await act(() => new Promise((done) => setTimeout(done, 50)))
    expect(warning).toHaveBeenCalledWith('Nothing was added', { description: 'Only files can be added. Drop them from File Explorer or Finder.' })
    expect(drops).toEqual([])
  })

  it('leave text dragged into the search box to the box, and take files dropped on it', async () => {
    const warning = vi.spyOn(toast, 'warning')
    await drawn()
    const box = screen.getByRole('searchbox', { name: 'Search this client’s files' })
    expect(over(box, carrying([]))).toBeNull()
    const dropText = createEvent.drop(box, { dataTransfer: carrying([]) })
    fireEvent(box, dropText)
    expect(dropText.defaultPrevented).toBe(false)
    expect(warning).not.toHaveBeenCalled()
    expect(over(box)).toBe('Drop to add to General')
    const dropFile = createEvent.drop(box, { dataTransfer: carrying([letter]) })
    fireEvent(box, dropFile)
    expect(dropFile.defaultPrevented).toBe(true)
    await waitFor(() => expect(drops).toHaveLength(1))
  })

  it('are nothing to the tab when they are dropped on a dialog of its own', async () => {
    await drawn()
    await userEvent.click(screen.getByRole('button', { name: 'Change Return.pdf' }))
    const dialog = await screen.findByRole('dialog', { name: 'File' })
    expect(over(dialog)).toBeNull()
    fireEvent.drop(dialog, { dataTransfer: carrying([letter]) })
    await act(() => new Promise((done) => setTimeout(done, 50)))
    expect(drops).toEqual([])
  })

  it('can’t be dropped while AETERNA CRM is read-only, and the area says so', async () => {
    await drawn(undefined, { 'licence.status': () => ok(licenceStatus({ state: 'expired', readOnly: true, validUntil: '2026-10-01', graceEndsOn: '2026-10-04', daysRemaining: 0, periodDays: 0 })) })
    const data = carrying([letter])
    await waitFor(() => expect(over(row('Return.pdf'), data)).toBe('Nothing can be changed while AETERNA CRM is read-only'))
    expect(data.dropEffect).toBe('none')
  })
})

describe('addDropped, the one way a screen hands files to the bridge', () => {
  it('says AETERNA CRM can’t be reached where the bridge has no such member, or fails', async () => {
    const unreachable = { channel: 'files.addDropped', code: 'unavailable', message: expect.stringContaining('couldn’t reach its main process') as string }
    await expect(addDropped({ req: { clientId: CLIENT }, files: [letter] })).rejects.toMatchObject(unreachable)
    const bridge = installBridge({})
    await expect(addDropped({ req: { clientId: CLIENT }, files: [letter] })).rejects.toMatchObject(unreachable)
    bridge.addDropped = () => Promise.reject(new Error('gone'))
    await expect(addDropped({ req: { clientId: CLIENT }, files: [letter] })).rejects.toMatchObject(unreachable)
  })
})
