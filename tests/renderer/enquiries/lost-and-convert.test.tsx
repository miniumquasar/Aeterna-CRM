// @vitest-environment jsdom
/**
 * Marking an enquiry as lost and converting one to a client (src/renderer/src/
 * screens/enquiries/LostDialog.tsx, ConvertDialog.tsx) against a stand-in API:
 * what each says will happen, what it sends, and what it says when it is
 * refused. Everyone is made up.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { FILES_AND_MESSAGES } from '@shared/files-and-messages'
import { cleanup, fireEvent, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import type { Enquiry } from '@shared/contracts/intake'
import { ConvertDialog } from '@renderer/screens/enquiries/ConvertDialog'
import { LostDialog } from '@renderer/screens/enquiries/LostDialog'
import { useRouter } from '@renderer/stores/router'
import { toast } from '@renderer/stores/toast'
import { callsTo, enquiry, entry, installBridge, LOST, NOBODY, ok, refuse, renderWithApp, WON, type Answer } from './kit'

beforeEach(() => useRouter.getState().reset())
afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
  vi.useRealTimers()
  delete window.aeterna
})
const at = (): unknown => {
  const { id, params } = useRouter.getState().location
  return { id, params }
}

describe('marking an enquiry as lost', () => {
  function open(answer: Answer = () => ok(enquiry(LOST))) {
    vi.useFakeTimers({ toFake: ['Date'], now: new Date('2026-12-30T23:30:00.000Z') })
    const bridge = installBridge({ 'enquiries.setStatus': answer })
    const onClose = vi.fn()
    renderWithApp(<LostDialog enquiry={enquiry({ lostDays: 60 })} onClose={onClose} />)
    return { bridge, onClose, user: userEvent.setup() }
  }

  it('says the day it is erased, asks why, and sends that with the note', async () => {
    const { bridge, onClose, user } = open()
    expect(screen.getByText(/are erased on 28 Feb 2027, unless it is opened again/)).toBeTruthy()
    const save = await screen.findByRole('button', { name: 'Mark as lost' })
    await user.click(save)
    expect(screen.getByText('Choose why it was lost.')).toBeTruthy()
    expect(callsTo(bridge, 'enquiries.setStatus')).toEqual([])
    await user.selectOptions(screen.getByLabelText('Why'), 'Price')
    fireEvent.change(screen.getByLabelText(/^Note/), { target: { value: ' Too dear for them ' } })
    await user.click(save)
    await waitFor(() => expect(onClose).toHaveBeenCalled())
    expect(callsTo(bridge, 'enquiries.setStatus')).toEqual([{ id: 5, status: 'lost', reason: 'price', note: 'Too dear for them' }])
  })

  it('stays open and says why when it is refused', async () => {
    const { onClose, user } = open(() => refuse('conflict', 'This enquiry is a client now, so its status stays as it is.'))
    await user.selectOptions(screen.getByLabelText('Why'), 'Other')
    await user.click(await screen.findByRole('button', { name: 'Mark as lost' }))
    expect(await screen.findByText(/is a client now/)).toBeTruthy()
    expect(onClose).not.toHaveBeenCalled()
  })
})

describe('converting an enquiry to a client', () => {
  function open(which: Enquiry = enquiry(), over: Record<string, Answer> = {}, clientFolders = true) {
    const bridge = installBridge({
      'clients.nextCode': () => ok({ code: 'CL0101' }),
      'enquiries.timeline': () => ok([entry({ id: 1 }), entry({ id: 2, kind: 'note' }), entry({ id: 3, kind: 'step', movedTo: 'contacted' })]),
      'enquiryFiles.list': () => ok({ location: 'ready', folderName: 'Harbour Test Ltd', files: [{ id: 1 }] }),
      'enquiries.duplicates': () => ok(NOBODY),
      'enquiries.convert': () => ok({ enquiry: enquiry(WON), client: WON.client, notes: [] }),
      ...over
    })
    bridge.info = { ...bridge.info, switches: { ...FILES_AND_MESSAGES, clientFolders, enquiries: true } }
    const onClose = vi.fn()
    renderWithApp(<ConvertDialog enquiry={which} onClose={onClose} />)
    return { bridge, onClose, user: userEvent.setup() }
  }
  const convert = (): Promise<HTMLElement> => screen.findByRole('button', { name: 'Convert and open' })

  it('says what will happen and what goes with it, without the enquiry’s own steps', async () => {
    const { bridge, onClose, user } = open()
    expect(await screen.findByText('Its details go with it, and 2 timeline entries and 1 file.')).toBeTruthy()
    expect(screen.getByText('Their status is Onboarding, and Sam Staff looks after them.')).toBeTruthy()
    expect(screen.getByText(/^Its folder becomes the client’s/)).toBeTruthy()
    expect(screen.getByText('Leave empty for the next code, CL0101')).toBeTruthy()
    await user.click(await convert())
    await waitFor(() => expect(onClose).toHaveBeenCalled())
    expect(callsTo(bridge, 'enquiries.convert')).toEqual([{ id: 5, type: 'company', code: null }])
    expect(at()).toEqual({ id: 'clientFile', params: { clientId: 41 } })
  })

  it('waits until both have been counted, and passes on what was said of its folder', async () => {
    const said = vi.spyOn(toast, 'success')
    let counted = (_answer: unknown): void => undefined
    const { user } = open(enquiry(), {
      'enquiryFiles.list': () => new Promise((resolve) => (counted = resolve)),
      'enquiries.convert': () => ok({ client: WON.client, notes: ['Its folder is empty.', 'Nobody looks after it.'] })
    })
    await screen.findByText('Leave empty for the next code, CL0101')
    await waitFor(() => expect(screen.queryByText(/^Their status is Onboarding/)).toBeTruthy())
    expect(screen.queryByText(/2 timeline entries/)).toBeNull()
    counted(ok({ location: 'ready', folderName: 'Harbour Test Ltd', files: [] }))
    expect(await screen.findByText(/2 timeline entries and 0 files/)).toBeTruthy()
    await user.click(await convert())
    await waitFor(() => expect(said).toHaveBeenCalledWith('Harbour Test Ltd is a client now, CL0101', { description: 'Its folder is empty. Nobody looks after it.' }))
  })

  it('asks for the type when it isn’t known, and takes a code that is typed', async () => {
    const typed = (req: unknown): boolean => (req as { type: string | null }).type !== null
    const { bridge, onClose, user } = open(enquiry({ type: null, owner: null }), {
      'enquiries.convert': (req) => (typed(req) ? ok({ client: WON.client, notes: [] }) : refuse('invalid', 'Choose the type of client.', 'type'))
    })
    expect(screen.getByText(/nobody looks after them until you choose who does/)).toBeTruthy()
    await user.click(await convert())
    expect(await screen.findByText('Choose the type of client.')).toBeTruthy()
    expect(screen.getByLabelText('Type of client').getAttribute('aria-invalid')).toBe('true')
    expect(onClose).not.toHaveBeenCalled()
    await user.selectOptions(screen.getByLabelText('Type of client'), 'Sole trader')
    fireEvent.change(screen.getByLabelText(/^Client code/), { target: { value: 'lee01' } })
    await user.click(await convert())
    await waitFor(() => expect(callsTo(bridge, 'enquiries.convert')).toEqual([{ id: 5, type: null, code: null }, { id: 5, type: 'sole_trader', code: 'LEE01' }]))
    await waitFor(() => expect(onClose).toHaveBeenCalled())
  })

  it('stays where it is and says why when it is refused, whichever part it is about', async () => {
    let refusal: unknown = refuse('conflict', 'The code CL0007 is already used by Quay Test LLP. Choose another.', 'code')
    const { onClose, user } = open(enquiry(), { 'enquiries.convert': () => refusal })
    await user.click(await convert())
    expect(await screen.findByText(/already used by Quay Test LLP/)).toBeTruthy()
    expect(screen.getByLabelText(/^Client code/).getAttribute('aria-invalid')).toBe('true')
    refusal = refuse('conflict', 'A client with this company number already exists: Quay Test LLP (CL0007).', 'companyNumber')
    await user.click(await convert())
    expect(await screen.findByText(/with this company number already exists/)).toBeTruthy()
    refusal = refuse('conflict', 'The enquiry’s folder couldn’t be moved: a file in it is open in another program.')
    await user.click(await convert())
    expect(await screen.findByText(/a file in it is open/)).toBeTruthy()
    expect(onClose).not.toHaveBeenCalled()
    expect(at()).toEqual({ id: 'home', params: {} })
  })

  it('speaks of no folder and asks for no files while client folders are off', async () => {
    const { bridge } = open(enquiry(), {}, false)
    expect(await screen.findByText('Its details go with it, and 2 timeline entries.')).toBeTruthy()
    expect(screen.queryByText(/^Its folder/)).toBeNull()
    expect(callsTo(bridge, 'enquiryFiles.list')).toEqual([])
  })
})
