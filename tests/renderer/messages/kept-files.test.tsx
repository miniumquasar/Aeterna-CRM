// @vitest-environment jsdom
/** The files kept encrypted with an enquiry, on its own screen (block 11C; src/renderer/src/screens/messages/KeptFiles.tsx). Everyone is made up. */
import { act, cleanup, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { FILES_AND_MESSAGES } from '@shared/files-and-messages'
import type { KeptFile } from '@shared/contracts/messages'
import EnquiryScreen from '@renderer/screens/enquiries/EnquiryScreen'
import { toast } from '@renderer/stores/toast'
import { enquiry } from '../enquiries/kit'
import { callsTo, hearEvents, installBridge, ok, refuse, renderWithApp, type Answer, type FakeBridge } from './kit'

afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
  delete window.aeterna
})

const PASSPORT: KeptFile = { id: 2, fileName: 'Passport.jpg', sizeBytes: 4096, category: 'identity', sentAt: '2026-12-29T18:30:00.000Z', opens: true }
const ARCHIVE: KeptFile = { id: 4, fileName: 'Books.zip', sizeBytes: 10, category: 'general', sentAt: '2026-12-29T18:30:00.000Z', opens: false }

function open(kept: Answer, clientFolders = false): FakeBridge {
  const bridge = installBridge({ 'enquiries.get': () => ok(enquiry()), 'enquiries.timeline': () => ok([]), 'enquiryFiles.list': () => ok({ location: 'ready', folderName: 'Harbour Test Ltd', files: [] }), 'messages.kept': kept }, 'staff')
  bridge.info = { ...bridge.info, switches: { ...FILES_AND_MESSAGES, clientFolders, enquiries: true } }
  renderWithApp(<EnquiryScreen params={{ enquiryId: 5 }} />)
  return bridge
}

describe('the files kept with an enquiry', () => {
  it('are on its screen, also where there are no client folders, and a copy of one opens', async () => {
    const said = vi.spyOn(toast, 'error')
    const bridge = open(() => ok([PASSPORT, ARCHIVE]))
    const list = await screen.findByRole('list', { name: 'Files kept encrypted' })
    const [first, second] = within(list).getAllByRole('listitem').map((li) => li.textContent)
    expect(first).toContain('Passport.jpgIdentity (AML), 4 KB, sent 29 Dec 2026')
    expect(second).toContain('Not opened from here')
    expect(screen.queryByText('No files yet')).toBeNull()
    await userEvent.click(within(list).getByRole('button', { name: 'Open a copy of Passport.jpg' }))
    await waitFor(() => expect(callsTo(bridge, 'messages.openFile')).toEqual([{ id: 2 }]))
    // This stand-in doesn't open it, and that is said.
    await waitFor(() => expect(said).toHaveBeenCalledWith('Passport.jpg couldn’t be opened', expect.anything()))
  })

  it('are not mentioned when there are none, and come when a message is attached', async () => {
    let files: KeptFile[] = []
    const bridge = open(() => ok(files), true)
    const say = hearEvents(bridge)
    cleanup()
    renderWithApp(<EnquiryScreen params={{ enquiryId: 5 }} />)
    expect(await screen.findByText('No files yet')).toBeTruthy()
    expect(screen.queryByText('Kept encrypted')).toBeNull()
    files = [PASSPORT]
    act(() => say('messages.changed', { at: '2026-12-30T10:00:00.000Z' }))
    expect(await screen.findByText('Kept encrypted')).toBeTruthy()
  })

  it('say why they can’t be read', async () => {
    open(() => refuse('internal', 'The records couldn’t be read.'))
    expect(await screen.findByText('The files kept encrypted couldn’t be loaded')).toBeTruthy()
  })
})
