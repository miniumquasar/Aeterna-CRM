// @vitest-environment jsdom
/**
 * P11.55a: the Files tab's copies and missing files, against a stand-in API:
 * the notice after an add that names each file whose content was filed
 * already, and where; the Copy badge with the others listed; the missing
 * files in a list of their own, last, whatever the grouping; and Forget, for
 * a partner, after its question. And the two functions that put "where
 * else" into words, on their own. Made-up clients, folders and files only.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { cleanup, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import type { AlreadyFiled, SameContent } from '@shared/contracts/files'
import ClientFilesTab from '@renderer/screens/files/ClientFilesTab'
import { alreadyFiledInWords, sameContentInWords } from '@renderer/screens/files/useClientFilesTab'
import { useRouter } from '@renderer/stores/router'
import { toast } from '@renderer/stores/toast'
import { callsTo, clientFiles, file, installBridge, ok, refuse, renderWithApp, TAGS, type Answer } from './kit'

const CLIENT = 7

beforeEach(() => {
  useRouter.getState().reset()
})

afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
  delete window.aeterna
  window.sessionStorage.clear()
})

const table = (over: Record<string, Answer> = {}): Record<string, Answer> => ({ 'fileTags.list': () => ok(TAGS), ...over })

describe('the Files tab: copies and missing files', () => {
  const BIRCH = { id: 9, code: 'BIR002', name: 'Birch & Co' }
  const already = (over: Partial<AlreadyFiled> = {}): AlreadyFiled => ({ here: [], hereMore: 0, elsewhere: [], elsewhereMore: 0, hidden: 0, ...over })
  const same = (over: Partial<SameContent> = {}): SameContent => ({ files: [], elsewhere: [], elsewhereMore: 0, hidden: 0, ...over })
  const notice = (): HTMLElement | null => screen.queryByTestId('files-already-filed')

  it('names, after an add, each file whose content was filed already, and where, and puts the notice away when asked', async () => {
    let adds = 0
    installBridge(
      table({
        'files.list': () => ok(clientFiles({ files: [file({ id: 1 })] })),
        'files.add': () => {
          adds += 1
          return adds === 1
            ? ok({
                added: [
                  { id: 10, fileName: 'Copy of accounts.pdf', subFolder: 'General', sizeBytes: 10, already: already({ here: [{ id: 1, fileName: 'Accounts 2026.pdf', subFolder: 'Accounts' }] }) },
                  { id: 11, fileName: 'Letter.docx', subFolder: 'General', sizeBytes: 10, already: already({ elsewhere: [{ id: 70, fileName: 'Their letter.docx', subFolder: 'General', client: BIRCH }], hidden: 2 }) },
                  { id: 12, fileName: 'Secret.pdf', subFolder: 'General', sizeBytes: 10, already: already({ hidden: 1 }) },
                  { id: 13, fileName: 'New.pdf', subFolder: 'General', sizeBytes: 10, already: null }
                ],
                skipped: [],
                cancelled: false
              })
            : ok({ added: [{ id: 14, fileName: 'Fresh.pdf', subFolder: 'General', sizeBytes: 10, already: null }], skipped: [], cancelled: false })
        }
      })
    )
    renderWithApp(<ClientFilesTab clientId={CLIENT} />)
    const user = userEvent.setup()
    await screen.findByRole('table', { name: 'Files' })
    expect(notice()).toBeNull()
    await waitFor(() => expect(screen.getByTestId('files-add')).toBeTruthy())
    await user.click(screen.getByTestId('files-add'))
    await waitFor(() => expect(notice()).not.toBeNull())
    expect(within(notice()!).getByText('3 of the files you added were already filed')).toBeTruthy()
    // Each by its name, with where: here, under a client the person may see, and under one they may not, which is never named.
    expect(within(notice()!).getAllByRole('listitem').map((row) => row.textContent)).toEqual([
      'Copy of accounts.pdf: Already filed here as Accounts 2026.pdf (Accounts)',
      'Letter.docx: Already filed under Birch & Co as Their letter.docx; under 2 more clients',
      'Secret.pdf: Already filed under another client'
    ])
    // The file that was filed nowhere else isn't in it.
    expect(within(notice()!).queryByText(/New\.pdf/)).toBeNull()
    await user.click(within(notice()!).getByRole('button', { name: 'Hide this notice' }))
    expect(notice()).toBeNull()
    // The next add's notice takes the last one's place; with nothing filed already there is none.
    await user.click(screen.getByTestId('files-add'))
    await waitFor(() => expect(adds).toBe(2))
    expect(notice()).toBeNull()
  })

  it('says one file that was already filed as one', async () => {
    installBridge(
      table({
        'files.list': () => ok(clientFiles({ files: [file({ id: 1 })] })),
        'files.add': () => ok({ added: [{ id: 10, fileName: 'Copy.pdf', subFolder: null, sizeBytes: 10, already: already({ here: [{ id: 1, fileName: 'Accounts 2026.pdf', subFolder: null }], hereMore: 3 }) }], skipped: [], cancelled: false })
      })
    )
    renderWithApp(<ClientFilesTab clientId={CLIENT} />)
    await screen.findByRole('table', { name: 'Files' })
    await waitFor(() => expect(screen.getByTestId('files-add')).toBeTruthy())
    await userEvent.setup().click(screen.getByTestId('files-add'))
    await waitFor(() => expect(notice()).not.toBeNull())
    expect(within(notice()!).getByText('A file you added was already filed')).toBeTruthy()
    expect(within(notice()!).getByRole('listitem').textContent).toBe('Copy.pdf: Already filed here as Accounts 2026.pdf (the top of the folder) and 3 more')
  })

  it('marks a file whose content is filed more than once as a copy, and lists the others under its name', async () => {
    installBridge(
      table({
        'files.list': () =>
          ok(
            clientFiles({
              files: [
                file({ id: 1, fileName: 'Accounts 2026.pdf', sameContent: 0 }),
                file({ id: 2, fileName: 'Accounts copy.pdf', subFolder: 'Tax', folder: 'Tax', sameContent: 0 }),
                file({ id: 3, fileName: 'Passport.jpg', extension: 'jpg', state: 'sealed', subFolder: null, folder: '', documentId: 90, sameContent: 1 }),
                file({ id: 4, fileName: 'Unique.pdf' })
              ],
              sameContent: [same({ files: [1, 2] }), same({ files: [3], elsewhere: [{ id: 70, fileName: 'ID.jpg', subFolder: null, client: BIRCH }], elsewhereMore: 1, hidden: 1 })]
            })
          )
      })
    )
    renderWithApp(<ClientFilesTab clientId={CLIENT} />)
    const first = within(await screen.findByRole('row', { name: 'Open Accounts 2026.pdf' }))
    expect(first.getByText('Copy')).toBeTruthy()
    expect(first.getByText('Same content as Accounts copy.pdf (Tax)')).toBeTruthy()
    expect(first.getByText('Same content as Accounts copy.pdf (Tax)').getAttribute('title')).toBe('Same content as Accounts copy.pdf (Tax)')
    expect(within(screen.getByRole('row', { name: 'Open Accounts copy.pdf' })).getByText('Same content as Accounts 2026.pdf (Accounts)')).toBeTruthy()
    // Under another client the person may see, by name; the rest as a count, with no client named.
    expect(within(screen.getByRole('row', { name: 'Open Passport.jpg' })).getByText('Same content as ID.jpg under Birch & Co; 2 more under other clients')).toBeTruthy()
    const unique = within(screen.getByRole('row', { name: 'Open Unique.pdf' }))
    expect(unique.queryByText('Copy')).toBeNull()
    expect(unique.queryByText(/Same content/)).toBeNull()
  })

  it('lists the missing files last, under their own heading, whatever the grouping, each with when it went missing and how it came to be here', async () => {
    installBridge(
      table({
        'files.list': () =>
          ok(
            clientFiles({
              files: [
                file({ id: 1, fileName: 'Zebra.pdf' }),
                file({ id: 2, fileName: 'Lost by scan.pdf', state: 'missing', missingSince: '2026-12-20T08:00:00.000Z' }),
                file({ id: 3, fileName: 'Lost after adding.docx', extension: 'docx', state: 'missing', missingSince: '2026-12-22T08:00:00.000Z', addedBy: { id: 2, name: 'Morgan Manager' }, addedAt: '2026-12-01T09:00:00.000Z' }),
                file({ id: 4, fileName: 'Alpha.pdf', subFolder: 'Tax', folder: 'Tax' })
              ]
            })
          )
      })
    )
    renderWithApp(<ClientFilesTab clientId={CLIENT} />)
    const user = userEvent.setup()
    const missing = await screen.findByRole('table', { name: 'Files: Missing from the folder' })
    expect(screen.getByRole('heading', { level: 4, name: /Missing from the folder/ }).textContent).toBe('Missing from the folder · 2 files')
    expect(within(missing).getAllByRole('row').slice(1).map((row) => row.getAttribute('aria-label'))).toEqual(['Open Lost after adding.docx', 'Open Lost by scan.pdf'])
    expect(within(missing).getByText('Missing since 22 Dec 2026 · added 1 Dec 2026 by Morgan Manager')).toBeTruthy()
    expect(within(missing).getByText('Missing since 20 Dec 2026 · found in the folder 11 Dec 2026')).toBeTruthy()
    // A missing file can be ticked like any other, for its tags.
    await user.click(within(missing).getByRole('checkbox', { name: 'Tick: Open Lost by scan.pdf' }))
    expect(within(screen.getByRole('region', { name: 'Ticked files' })).getByText('1 file ticked')).toBeTruthy()
    await user.click(within(screen.getByRole('region', { name: 'Ticked files' })).getByRole('button', { name: 'Untick all' }))
    // The table of the files that are there doesn't hold them, and comes first.
    expect(screen.getAllByRole('table').map((t) => t.querySelector('caption')?.textContent)).toEqual(['Files', 'Files: Missing from the folder'])
    expect(within(screen.getByRole('table', { name: 'Files' })).queryByText('Lost by scan.pdf')).toBeNull()
    // Grouped, they stay in their own group, after the others.
    await user.click(screen.getByRole('radio', { name: 'By folder' }))
    expect(screen.getAllByRole('heading', { level: 4 }).map((h) => h.textContent)).toEqual(['Accounts · 1 file', 'Tax · 1 file', 'Missing from the folder · 2 files'])
    // The search cuts them down like the rest, and a search that leaves only a missing file still shows it.
    await user.type(screen.getByRole('searchbox', { name: 'Search this client’s files' }), 'scan')
    expect(screen.getAllByRole('heading', { level: 4 }).map((h) => h.textContent)).toEqual(['Missing from the folder · 1 file'])
    expect(screen.queryByText('No files match')).toBeNull()
    expect(screen.getByText('1 of 4 files')).toBeTruthy()
  })

  it('lets a partner forget a missing file’s record, after a question that says what goes and that no file is deleted', async () => {
    const success = vi.spyOn(toast, 'success')
    const lost = file({ id: 2, fileName: 'Lost.pdf', state: 'missing', missingSince: '2026-12-20T08:00:00.000Z' })
    let forgotten = false
    const bridge = installBridge(
      table({
        'files.list': () => ok(clientFiles({ files: forgotten ? [file({ id: 1 })] : [file({ id: 1 }), lost], can: { forget: true } })),
        'files.forget': () => ((forgotten = true), ok(undefined))
      })
    )
    renderWithApp(<ClientFilesTab clientId={CLIENT} />)
    const user = userEvent.setup()
    await user.click(await screen.findByRole('button', { name: 'Forget Lost.pdf' }))
    const question = await screen.findByRole('alertdialog')
    expect(within(question).getByText('Forget “Lost.pdf”?')).toBeTruthy()
    expect(within(question).getByText('Its record and its tags go. No file is deleted.')).toBeTruthy()
    // Asking opens nothing, and "no" forgets nothing.
    expect(callsTo(bridge, 'files.open')).toEqual([])
    await user.click(within(question).getByRole('button', { name: 'Cancel' }))
    await waitFor(() => expect(screen.queryByRole('alertdialog')).toBeNull())
    expect(callsTo(bridge, 'files.forget')).toEqual([])
    await user.click(screen.getByRole('button', { name: 'Forget Lost.pdf' }))
    await user.click(within(await screen.findByRole('alertdialog')).getByRole('button', { name: 'Forget it' }))
    await waitFor(() => expect(callsTo(bridge, 'files.forget')).toEqual([{ id: 2 }]))
    expect(success).toHaveBeenCalledWith('Record forgotten', { description: 'Lost.pdf' })
    // The list is read again, and the record is gone from it.
    await waitFor(() => expect(screen.queryByText('Lost.pdf')).toBeNull())
    // A file that is there has no Forget: the app deletes no file from a client's folder.
    expect(screen.queryByRole('button', { name: /^Forget/ })).toBeNull()
  })

  it('offers no Forget to someone who may not, and says why a record couldn’t be forgotten', async () => {
    const lost = file({ id: 2, fileName: 'Lost.pdf', state: 'missing', missingSince: '2026-12-20T08:00:00.000Z' })
    installBridge(table({ 'files.list': () => ok(clientFiles({ files: [lost] })) }), 'manager')
    const asManager = renderWithApp(<ClientFilesTab clientId={CLIENT} />)
    await screen.findByRole('table', { name: 'Files: Missing from the folder' })
    expect(screen.queryByRole('button', { name: 'Forget Lost.pdf' })).toBeNull()
    // In its place is the Seal that a missing file can't take.
    expect((screen.getByRole('button', { name: 'Seal Lost.pdf' }) as HTMLButtonElement).disabled).toBe(true)
    asManager.unmount()

    const error = vi.spyOn(toast, 'error')
    installBridge(table({ 'files.list': () => ok(clientFiles({ files: [lost], can: { forget: true } })), 'files.forget': () => refuse('conflict', 'The file has been found again, so its record stays.') }))
    renderWithApp(<ClientFilesTab clientId={CLIENT} />)
    const user = userEvent.setup()
    await user.click(await screen.findByRole('button', { name: 'Forget Lost.pdf' }))
    await user.click(within(await screen.findByRole('alertdialog')).getByRole('button', { name: 'Forget it' }))
    await waitFor(() => expect(error).toHaveBeenCalledWith('Lost.pdf couldn’t be forgotten', { description: 'The file has been found again, so its record stays.' }))
  })

  it('puts where the same content is filed into words, never naming a client the person may not see', () => {
    const FILES = [file({ id: 1, fileName: 'A.pdf' }), file({ id: 2, fileName: 'B.pdf', subFolder: null, folder: '' }), file({ id: 3, fileName: 'C.jpg', state: 'sealed', subFolder: null, folder: '' })]
    expect(sameContentInWords(FILES[0], same({ files: [1, 2, 3] }), FILES)).toBe('Same content as B.pdf (the top of the folder), C.jpg (sealed)')
    // Alone in the list for this client, with nothing elsewhere: no copy at all.
    expect(sameContentInWords(FILES[0], same({ files: [1] }), FILES)).toBeNull()
    // A file the list no longer has is left out.
    expect(sameContentInWords(FILES[0], same({ files: [1, 99] }), FILES)).toBeNull()
    expect(sameContentInWords(FILES[0], same({ files: [1], hidden: 1 }), FILES)).toBe('Same content as a file under another client')
    expect(sameContentInWords(FILES[0], same({ files: [1], hidden: 2, elsewhereMore: 1 }), FILES)).toBe('Same content as 3 files under other clients')
    expect(sameContentInWords(FILES[0], same({ files: [1, 2], hidden: 1 }), FILES)).toBe('Same content as B.pdf (the top of the folder); one more under another client')
    expect(sameContentInWords(FILES[0], same({ files: [1], elsewhere: [{ id: 70, fileName: 'X.pdf', subFolder: 'Tax', client: BIRCH }] }), FILES)).toBe('Same content as X.pdf under Birch & Co')
  })

  it('puts where an added file was already filed into words', () => {
    expect(alreadyFiledInWords(already({ here: [{ id: 1, fileName: 'A.pdf', subFolder: 'Tax' }, { id: 2, fileName: 'B.pdf', subFolder: null }] }))).toBe('Already filed here as A.pdf (Tax), B.pdf (the top of the folder)')
    expect(alreadyFiledInWords(already({ hidden: 3 }))).toBe('Already filed under 3 other clients')
    expect(alreadyFiledInWords(already({ here: [{ id: 1, fileName: 'A.pdf', subFolder: 'Tax' }], hidden: 1 }))).toBe('Already filed here as A.pdf (Tax); under one more client')
    expect(alreadyFiledInWords(already({ elsewhere: [{ id: 70, fileName: 'X.pdf', subFolder: 'Tax', client: BIRCH }], elsewhereMore: 2 }))).toBe('Already filed under Birch & Co as X.pdf; under 2 more clients')
  })
})
