// @vitest-environment jsdom
/**
 * P11.62: pasting on the client file's Files tab, against a stand-in API:
 * the Paste button and Ctrl V, each asking the main process to add what the
 * clipboard holds where new files go; what a paste came to; a clipboard
 * with nothing to file, which is a quiet notice; and the pastes that are
 * not for the tab. The page never reads the clipboard. Made-up clients and
 * files only.
 */
import { afterEach, describe, expect, it, vi } from 'vitest'
import { act, cleanup, createEvent, fireEvent, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import ClientFilesTab from '@renderer/screens/files/ClientFilesTab'
import { toast } from '@renderer/stores/toast'
import { callsTo, clientFiles, file, installBridge, ok, refuse, renderWithApp, TAGS, type Answer, type FakeBridge } from './kit'

const CLIENT = 7
const PASTED = 'Pasted picture 2026-12-25 1432.png'
const pasted = (over: object = {}): unknown => ({ added: [{ id: 60, fileName: PASTED, subFolder: 'General', sizeBytes: 9, already: null }], skipped: [], cancelled: false, ...over })

async function drawn(answer: Answer = () => ok(pasted())): Promise<FakeBridge> {
  const bridge = installBridge({ 'fileTags.list': () => ok(TAGS), 'files.list': () => ok(clientFiles({ files: [file({ id: 1, fileName: 'Accounts 2026.pdf' })] })), 'files.paste': answer })
  renderWithApp(
    <>
      <button type="button" role="tab" aria-selected>
        Files
      </button>
      <button type="button">Another part of the page</button>
      <ClientFilesTab clientId={CLIENT} />
    </>
  )
  await screen.findByRole('table', { name: 'Files' })
  return bridge
}

/** Ctrl V with the focus there, as the browser sends it on: whether the tab took it. */
const keys = (at: Element): boolean => {
  const event = createEvent.paste(at)
  act(() => void fireEvent(at, event))
  return event.defaultPrevented
}
const asked = (bridge: FakeBridge): unknown[] => callsTo(bridge, 'files.paste')
const button = (): HTMLElement => screen.getByRole('button', { name: 'Paste' })

afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
  delete window.aeterna
})

describe('Paste on the Files tab', () => {
  it('adds what the clipboard holds where new files go, says what was added, and reads the list again', async () => {
    const success = vi.spyOn(toast, 'success')
    const bridge = await drawn()
    await userEvent.click(button())
    await waitFor(() => expect(asked(bridge)).toEqual([{ clientId: CLIENT, subFolder: 'General' }]))
    await waitFor(() => expect(success).toHaveBeenCalledWith('1 file added', { description: PASTED }))
    await waitFor(() => expect(callsTo(bridge, 'files.list').length).toBeGreaterThan(1))

    await userEvent.selectOptions(screen.getByRole('combobox', { name: 'Where new files go' }), 'Tax')
    await userEvent.click(button())
    await userEvent.selectOptions(screen.getByRole('combobox', { name: 'Where new files go' }), 'Identity document (sealed)')
    await userEvent.click(button())
    await waitFor(() => expect(asked(bridge).slice(1)).toEqual([{ clientId: CLIENT, subFolder: 'Tax' }, { clientId: CLIENT, sealAs: 'identity' }]))
  })

  it('says one file is pasted at a time, in the button’s hint', async () => {
    await drawn()
    act(() => button().focus())
    await screen.findByText('A picture, or a file you copied: paste files one at a time')
    expect(document.getElementById(button().getAttribute('aria-describedby') ?? '')?.textContent).toBe('A picture, or a file you copied: paste files one at a time')
  })

  it('says a file that was filed already, and one that wasn’t added with why, as an add does', async () => {
    const warning = vi.spyOn(toast, 'warning')
    const already = { here: [{ id: 1, fileName: 'Accounts 2026.pdf', subFolder: 'Accounts' }], hereMore: 0, elsewhere: [], elsewhereMore: 0, hidden: 0 }
    let answer = pasted({ added: [{ id: 60, fileName: 'Accounts 2026 (2).pdf', subFolder: 'General', sizeBytes: 9, already }] })
    await drawn(() => ok(answer))
    await userEvent.click(button())
    expect((await screen.findByTestId('files-already-filed')).textContent).toContain('Already filed here as Accounts 2026.pdf (Accounts)')
    answer = pasted({ added: [], skipped: [{ name: 'A folder', reason: 'Only files can be added.' }] })
    await userEvent.click(button())
    await waitFor(() => expect(warning).toHaveBeenCalledWith('A folder wasn’t added', { description: 'Only files can be added.' }))
  })

  it('says quietly that nothing on the clipboard can be filed, and anything else that refuses it as an error', async () => {
    const info = vi.spyOn(toast, 'info')
    const error = vi.spyOn(toast, 'error')
    let answer = refuse('invalid', 'There is nothing on the clipboard that can be filed.', 'clipboard')
    await drawn(() => answer)
    await userEvent.click(button())
    await waitFor(() => expect(info).toHaveBeenCalledWith('Nothing to paste', { description: 'There is nothing on the clipboard that can be filed.' }))
    expect(error).not.toHaveBeenCalled()
    answer = refuse('conflict', 'Make the folder again first.')
    await userEvent.click(button())
    await waitFor(() => expect(error).toHaveBeenCalledWith('The files couldn’t be added', { description: 'Make the folder again first.' }))
    expect(info).toHaveBeenCalledTimes(1)
  })

  it('is Ctrl V too: with the focus in the tab, on its name in the row of tabs, or nowhere', async () => {
    const bridge = await drawn()
    await userEvent.selectOptions(screen.getByRole('combobox', { name: 'Where new files go' }), 'Tax')
    for (const [n, at] of [screen.getByRole('row', { name: 'Open Accounts 2026.pdf' }), button(), screen.getByRole('tab', { name: 'Files' }), document.body].entries()) {
      expect(keys(at)).toBe(true)
      await waitFor(() => expect(asked(bridge)).toHaveLength(n + 1))
      // The next is taken once this one is done.
      await waitFor(() => expect(button().getAttribute('aria-busy')).not.toBe('true'))
    }
    expect(asked(bridge)).toEqual(Array.from({ length: 4 }, () => ({ clientId: CLIENT, subFolder: 'Tax' })))
  })

  it('leaves alone a paste into a text box, one with a dialog open, and one elsewhere on the page', async () => {
    const bridge = await drawn()
    expect(keys(screen.getByRole('searchbox', { name: 'Search this client’s files' }))).toBe(false)
    expect(keys(screen.getByRole('button', { name: 'Another part of the page' }))).toBe(false)
    await userEvent.click(screen.getByRole('button', { name: 'Change Accounts 2026.pdf' }))
    await screen.findByRole('dialog', { name: 'File' })
    expect(keys(document.body)).toBe(false)
    expect(asked(bridge)).toEqual([])
  })

  it('takes one paste at a time, and none once the tab has gone', async () => {
    let done: (answer: unknown) => void = () => undefined
    const bridge = await drawn(() => new Promise((resolve) => (done = resolve)))
    keys(document.body)
    await waitFor(() => expect(button().getAttribute('aria-busy')).toBe('true'))
    keys(document.body)
    expect(asked(bridge)).toHaveLength(1)
    await act(async () => done(ok(pasted())))
    await waitFor(() => expect(button().getAttribute('aria-busy')).not.toBe('true'))
    cleanup()
    expect(keys(document.body)).toBe(false)
    expect(asked(bridge)).toHaveLength(1)
  })
})
