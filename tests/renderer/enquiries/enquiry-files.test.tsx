// @vitest-environment jsdom
/**
 * The files in an enquiry's folder (src/renderer/src/screens/enquiries/
 * EnquiryFiles.tsx) against a stand-in API: what is listed, each way to add
 * one, what a row opens, and what is said when the folders aren't ready on
 * this PC or the enquiry is lost. Everyone is made up.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, cleanup, createEvent, fireEvent, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import type { EnquiryFiles as Listed } from '@shared/contracts/files'
import type { Enquiry } from '@shared/contracts/intake'
import type { Role } from '@shared/domain/roles'
import { EnquiryFiles } from '@renderer/screens/enquiries/EnquiryFiles'
import { useRouter } from '@renderer/stores/router'
import { toast } from '@renderer/stores/toast'
import { file } from '../files/kit'
import { licenceStatus } from '../licence/fixtures'
import { callsTo, enquiry, hearEvents, installBridge, LOST, ok, refuse, renderWithApp, type Answer } from './kit'

beforeEach(() => useRouter.getState().reset())
afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
  delete window.aeterna
})

const { note: _note, tags: _tags, documentId: _document, sameContent: _same, ...P60 } = file({ id: 11, fileName: 'P60 2026.pdf', subFolder: 'Incoming', folder: 'Incoming' })
const listed = (over: Partial<Listed> = {}): Listed => ({ location: 'ready', folderName: 'Harbour Test Ltd', files: [P60], ...over })
const DONE = { added: [], skipped: [], cancelled: false }

async function open(answer: Listed = listed(), over: Record<string, Answer> = {}, which: Enquiry = enquiry(), role: Role = 'staff') {
  const bridge = installBridge(
    {
      'enquiryFiles.list': () => ok(answer), 'enquiryFiles.add': () => ok(DONE), 'enquiryFiles.paste': () => ok(DONE),
      'enquiryFiles.open': () => ok({ shownInFolder: false }), 'enquiryFiles.show': () => ok(undefined), 'enquiryFiles.openFolder': () => ok(undefined), ...over
    },
    role
  )
  const send = hearEvents(bridge)
  renderWithApp(<EnquiryFiles enquiry={which} />)
  await waitFor(() => expect(screen.queryByText('Loading the files…')).toBeNull())
  return { bridge, send, user: userEvent.setup() }
}
/** Long enough for a call that shouldn't be made to have been. */
const settled = (): Promise<void> => act(async () => void (await new Promise((resolve) => setTimeout(resolve, 20))))
/** Drags something over the card, or drops it there. */
function drag(what: 'dragOver' | 'drop', files: File[]): void {
  const target = screen.getByText('Files', { selector: 'h2, h3' })
  const event = createEvent[what](target)
  Object.defineProperty(event, 'dataTransfer', { value: { files, types: files.length ? ['Files'] : ['text/plain'], dropEffect: 'none' } })
  fireEvent(target, event)
}

describe('the files of an enquiry', () => {
  it('are listed with where they lie, open from their row, and are shown in their folder', async () => {
    const { bridge, user } = await open()
    const row = screen.getByRole('row', { name: 'Open P60 2026.pdf' })
    expect(within(row).getByText('Incoming')).toBeTruthy()
    await user.click(row)
    await user.click(screen.getByRole('button', { name: 'Show P60 2026.pdf in its folder' }))
    await user.click(screen.getByTestId('enquiry-open-folder'))
    expect([callsTo(bridge, 'enquiryFiles.open'), callsTo(bridge, 'enquiryFiles.show'), callsTo(bridge, 'enquiryFiles.openFolder')]).toEqual([[{ id: 11 }], [{ id: 11 }], [{ enquiryId: 5 }]])
  })

  it('are added to Incoming by the dialog, by pasting or by dropping, or to General when that is chosen', async () => {
    const { bridge, user } = await open()
    bridge.addDroppedToEnquiry = vi.fn(async () => ok(DONE) as never)
    const dropped = new File(['made up'], 'Letter.pdf')
    drag('dragOver', [dropped])
    expect(screen.getByTestId('enquiry-drop-area').textContent).toBe('Drop to add to Incoming')
    drag('drop', [dropped])
    expect(screen.queryByTestId('enquiry-drop-area')).toBeNull()
    await waitFor(() => expect(bridge.addDroppedToEnquiry).toHaveBeenCalledWith({ enquiryId: 5, subFolder: 'Incoming' }, [dropped]))
    await user.selectOptions(screen.getByRole('combobox', { name: 'Where new files go' }), 'General')
    await user.click(screen.getByTestId('enquiry-add-files'))
    await user.click(screen.getByTestId('enquiry-paste'))
    await waitFor(() => expect([callsTo(bridge, 'enquiryFiles.add'), callsTo(bridge, 'enquiryFiles.paste')]).toEqual([[{ enquiryId: 5, subFolder: 'General' }], [{ enquiryId: 5, subFolder: 'General' }]]))
    // Read again after each change.
    await waitFor(() => expect(callsTo(bridge, 'enquiryFiles.list').length).toBeGreaterThan(3))
  })

  it('take nothing that isn’t a file', async () => {
    const said = vi.spyOn(toast, 'warning')
    const { bridge } = await open()
    bridge.addDroppedToEnquiry = vi.fn()
    drag('drop', [])
    await settled()
    expect(bridge.addDroppedToEnquiry).not.toHaveBeenCalled()
    expect(said).toHaveBeenCalledWith('Nothing was added', { description: expect.stringContaining('Only files') })
  })

  it('names each file that wasn’t added, and why', async () => {
    const said = vi.spyOn(toast, 'warning')
    const { user } = await open(listed(), { 'enquiryFiles.add': () => ok({ added: [], skipped: [{ name: 'run.exe', reason: 'It is a program.' }], cancelled: false }) })
    await user.click(screen.getByTestId('enquiry-add-files'))
    await waitFor(() => expect(said).toHaveBeenCalledWith('run.exe wasn’t added', { description: 'It is a program.' }))
  })

  it('takes nothing dropped while AETERNA CRM is read-only', async () => {
    const ended = licenceStatus({ state: 'expired', readOnly: true, validUntil: '2026-10-01', graceEndsOn: '2026-10-04', daysRemaining: 0, periodDays: 0, licensedTo: 'Alder & Birch LLP' })
    const { bridge } = await open(listed(), { 'licence.status': () => ok(ended) })
    bridge.addDroppedToEnquiry = vi.fn()
    const dropped = new File(['made up'], 'Letter.pdf')
    await waitFor(() => {
      drag('dragOver', [dropped])
      expect(screen.getByTestId('enquiry-drop-area').textContent).toMatch(/while AETERNA CRM is read-only/)
    })
    drag('drop', [dropped])
    await settled()
    expect(bridge.addDroppedToEnquiry).not.toHaveBeenCalled()
  })

  it('can be opened and not added to once the enquiry is lost', async () => {
    const { bridge } = await open(listed(), {}, enquiry(LOST))
    bridge.addDroppedToEnquiry = vi.fn()
    for (const id of ['enquiry-add-files', 'enquiry-paste']) expect(screen.queryByTestId(id), id).toBeNull()
    const dropped = new File(['made up'], 'Letter.pdf')
    drag('dragOver', [dropped])
    expect(screen.getByTestId('enquiry-drop-area').textContent).toMatch(/open it again to add files/)
    drag('drop', [dropped])
    await settled()
    expect(bridge.addDroppedToEnquiry).not.toHaveBeenCalled()
    expect((screen.getByTestId('enquiry-open-folder') as HTMLButtonElement).disabled).toBe(false)
  })

  it('are listed whatever stands between this PC and the folders, which is said with its one step', async () => {
    const { user } = await open(listed({ location: 'unconnected' }), {}, enquiry(), 'manager')
    expect(screen.getByRole('row', { name: 'Open P60 2026.pdf' })).toBeTruthy()
    expect((screen.getByTestId('enquiry-open-folder') as HTMLButtonElement).disabled).toBe(true)
    await user.click(screen.getByTestId('files-open-settings'))
    expect(useRouter.getState().location).toMatchObject({ id: 'settings', params: { section: 'clientFolders' } })
    for (const [location, words] of [['unset', /have no place yet/], ['unreachable', /can’t be reached just now/], ['mismatch', /isn’t the practice’s client folders/]] as const) {
      cleanup()
      await open(listed({ location }))
      expect(screen.getByText(words), location).toBeTruthy()
    }
    // Only a partner chooses where they are, so nobody else is sent to Settings for that.
    for (const [role, there] of [['manager', false], ['partner', true]] as const) {
      cleanup()
      await open(listed({ location: 'unset' }), {}, enquiry(), role)
      await settled()
      expect(screen.queryByTestId('files-open-settings') !== null, role).toBe(there)
    }
  })

  it('are read again when files change, and say when there are none, or that they couldn’t be read', async () => {
    const { bridge, send } = await open(listed({ files: [] }))
    expect(screen.getByText('No files yet')).toBeTruthy()
    act(() => send('files.changed', { clientIds: [], enquiries: true, at: '2026-12-30T10:00:00.000Z' }))
    await waitFor(() => expect(callsTo(bridge, 'enquiryFiles.list')).toHaveLength(2))
    cleanup()
    await open(listed(), { 'enquiryFiles.list': () => refuse('internal', 'The database couldn’t be read.') })
    expect(screen.getByText('The files couldn’t be loaded')).toBeTruthy()
  })
})
