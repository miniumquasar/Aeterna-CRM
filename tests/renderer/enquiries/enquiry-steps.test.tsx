// @vitest-environment jsdom
/**
 * What can be done on an enquiry's own screen (src/renderer/src/screens/
 * enquiries/EnquiryScreen.tsx) against a stand-in API: the step that comes
 * next and its Undo, the dialogs it opens, opening a lost one again, erasing
 * one, and what it shows at each end. Everyone is made up.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { FILES_AND_MESSAGES } from '@shared/files-and-messages'
import { act, cleanup, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import type { Enquiry } from '@shared/contracts/intake'
import type { Role } from '@shared/domain/roles'
import { ReauthHost } from '@renderer/components/session/ReauthDialog'
import EnquiryScreen from '@renderer/screens/enquiries/EnquiryScreen'
import { useRouter } from '@renderer/stores/router'
import { toast } from '@renderer/stores/toast'
import { callsTo, enquiry, hearEvents, installBridge, LOST, NOBODY, ok, refuse, renderWithApp, WON, type Answer } from './kit'

beforeEach(() => useRouter.getState().reset())
afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
  delete window.aeterna
})

async function open(which: Enquiry = enquiry(), over: Record<string, Answer> = {}, role: Role = 'staff', clientFolders = true) {
  const bridge = installBridge(
    {
      'enquiries.get': () => ok(which),
      'enquiries.timeline': () => ok([]),
      'enquiryFiles.list': () => ok({ location: 'ready', folderName: 'Harbour Test Ltd', files: [] }),
      'enquiries.duplicates': () => ok(NOBODY),
      'enquiries.setStatus': (req) => ok({ ...which, status: (req as { status: string }).status, lost: null }),
      'clients.nextCode': () => ok({ code: 'CL0101' }),
      ...over
    },
    role
  )
  bridge.info = { ...bridge.info, switches: { ...FILES_AND_MESSAGES, clientFolders, enquiries: true } }
  const send = hearEvents(bridge)
  renderWithApp(
    <>
      <EnquiryScreen params={{ enquiryId: 5 }} />
      <ReauthHost />
    </>
  )
  await screen.findByRole('heading', { level: 1, name: 'Harbour Test Ltd' })
  return { bridge, send, user: userEvent.setup() }
}
const offered = (): string[] => ['enquiry-lost', 'enquiry-change', 'enquiry-convert', 'enquiry-next', 'enquiry-erase', 'enquiry-reopen'].filter((id) => screen.queryByTestId(id) !== null)
const moves = (bridge: Awaited<ReturnType<typeof open>>['bridge']): unknown => callsTo(bridge, 'enquiries.setStatus')

describe('what an enquiry’s screen offers', () => {
  it('is the step that comes next, and converting it once there is no other', async () => {
    for (const [status, button] of [['new', 'Mark as contacted'], ['contacted', 'Proposal sent'], ['proposal_sent', null]] as const) {
      await open(enquiry({ status }))
      expect(offered()).toEqual(['enquiry-lost', 'enquiry-change', 'enquiry-convert', ...(button ? ['enquiry-next'] : [])])
      if (button) expect(screen.getByTestId('enquiry-next').textContent).toBe(button)
      cleanup()
    }
  })

  it('takes the step, and takes it back from the notice', async () => {
    const said = vi.spyOn(toast, 'success')
    const { bridge, user } = await open()
    await user.click(screen.getByTestId('enquiry-next'))
    await waitFor(() => expect(moves(bridge)).toEqual([{ id: 5, status: 'contacted' }]))
    await waitFor(() => expect(said).toHaveBeenCalledWith('Moved to Contacted', { action: { label: 'Undo', onClick: expect.any(Function) } }))
    said.mock.lastCall?.[1]?.action?.onClick()
    await waitFor(() => expect(moves(bridge)).toEqual([{ id: 5, status: 'contacted' }, { id: 5, status: 'new' }]))
  })

  it('opens the dialog that is asked for, and closes it', async () => {
    const { user } = await open()
    for (const [id, title] of [['enquiry-change', 'Change the enquiry'], ['enquiry-lost', 'Mark Harbour Test Ltd as lost'], ['enquiry-convert', 'Convert Harbour Test Ltd to a client']]) {
      await user.click(screen.getByTestId(id))
      const dialog = await screen.findByRole('dialog', { name: title })
      await user.click(within(dialog).getByRole('button', { name: 'Cancel' }))
      await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
    }
  })

  it('is only the way to the client once it is one: nothing to change, and no files of its own', async () => {
    const { bridge } = await open(enquiry(WON), {}, 'partner')
    expect(offered()).toEqual([])
    expect(screen.getByTestId('enquiry-open-client')).toBeTruthy()
    expect(screen.queryByTestId('enquiry-open-folder')).toBeNull()
    expect(callsTo(bridge, 'enquiryFiles.list')).toEqual([])
  })

  it('leaves the files out while client folders are off', async () => {
    const { bridge } = await open(enquiry(), {}, 'staff', false)
    expect(screen.queryByTestId('enquiry-open-folder')).toBeNull()
    expect(callsTo(bridge, 'enquiryFiles.list')).toEqual([])
  })
})

describe('a lost enquiry', () => {
  it('can be opened again by whoever may see it, and erased by a partner', async () => {
    const { bridge, user } = await open(enquiry(LOST))
    expect(offered()).toEqual(['enquiry-reopen'])
    await user.click(screen.getByTestId('enquiry-reopen'))
    await waitFor(() => expect(moves(bridge)).toEqual([{ id: 5, status: 'contacted' }]))
    cleanup()
    await open(enquiry(LOST), {}, 'manager')
    expect(offered()).toEqual(['enquiry-reopen'])
    cleanup()
    await open(enquiry(LOST), {}, 'partner')
    expect(offered()).toEqual(['enquiry-erase', 'enquiry-reopen'])
  })

  it('stays, and nothing is said to have gone wrong, when the password isn’t given', async () => {
    const said = vi.spyOn(toast, 'error')
    const { bridge, user } = await open(enquiry(LOST), { 'enquiries.erase': () => refuse('forbidden', 'Enter your password again.', 'reauth') }, 'partner')
    await user.click(screen.getByTestId('enquiry-erase'))
    await user.click(await screen.findByRole('button', { name: 'Erase' }))
    await screen.findByLabelText('Your password')
    await user.click(screen.getByRole('button', { name: 'Cancel' }))
    await waitFor(() => expect((screen.getByTestId('enquiry-erase') as HTMLButtonElement).disabled).toBe(false))
    expect(callsTo(bridge, 'enquiries.erase').length).toBeLessThan(2)
    expect(said).not.toHaveBeenCalled()
    expect(useRouter.getState().location.id).toBe('home')
  })

  it('closes its dialog when somebody else erases it meanwhile', async () => {
    let there = true
    const { send, user } = await open(enquiry(), { 'enquiries.get': () => (there ? ok(enquiry()) : refuse('not_found', 'That enquiry no longer exists.')) })
    await user.click(screen.getByTestId('enquiry-lost'))
    await screen.findByRole('dialog')
    there = false
    act(() => send('enquiries.changed', { enquiryId: 5, at: '2026-12-30T10:00:00.000Z' }))
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
  })

  it('is erased only after asking, and the list is shown then', async () => {
    const said = vi.spyOn(toast, 'error')
    let answer: unknown = refuse('conflict', 'A file in the enquiry’s folder is open in another program, so the enquiry is still here. Close it, then try again.')
    const { bridge, user } = await open(enquiry(LOST), { 'enquiries.erase': () => answer }, 'partner')
    await user.click(screen.getByTestId('enquiry-erase'))
    await user.click(await screen.findByRole('button', { name: 'Cancel' }))
    expect(callsTo(bridge, 'enquiries.erase')).toEqual([])
    const erase = async (): Promise<void> => {
      await user.click(screen.getByTestId('enquiry-erase'))
      await user.click(await screen.findByRole('button', { name: 'Erase' }))
    }
    await erase()
    await waitFor(() => expect(said).toHaveBeenCalledWith('The enquiry wasn’t erased', { description: expect.stringContaining('open in another program') }))
    expect(useRouter.getState().location.id).toBe('home')
    answer = ok(undefined)
    await erase()
    await waitFor(() => expect(useRouter.getState().location).toMatchObject({ id: 'clients', params: { tab: 'enquiries' } }))
    expect(callsTo(bridge, 'enquiries.erase')).toEqual([{ id: 5 }, { id: 5 }])
  })
})
