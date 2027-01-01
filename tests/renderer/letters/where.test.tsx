// @vitest-environment jsdom
/** Where letters are shown besides the client file (block 11H, 08 §10): a tab of Communications and a card on an enquiry, each only while the app writes letters. */
import { cleanup, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import type { Enquiry } from '@shared/contracts/intake'
import type { FilesAndMessagesSwitches } from '@shared/files-and-messages'
import CommunicationsScreen from '@renderer/screens/comms/CommunicationsScreen'
import EnquiryScreen from '@renderer/screens/enquiries/EnquiryScreen'
import { useRouter } from '@renderer/stores/router'
import { LOST, WON, enquiry } from '../enquiries/kit'
import { callsTo, lettersBridge, ok, renderWithApp, row, type FakeBridge } from './kit'

beforeEach(() => useRouter.getState().reset())
afterEach(() => {
  cleanup()
  delete window.aeterna
})

describe('Communications', () => {
  const at = (switches: Partial<FilesAndMessagesSwitches>): FakeBridge => {
    const bridge = lettersBridge({ 'letters.list': () => ok([row()]), 'comms.conversations': () => ok({ rows: [], attention: 0, total: 0 }) }, 'staff', switches)
    renderWithApp(<CommunicationsScreen params={{ tab: 'letters' }} />)
    return bridge
  }
  const tabs = async (): Promise<string[]> => (await screen.findAllByRole('tab')).map((t) => `${t.textContent}${t.getAttribute('aria-selected') === 'true' ? '*' : ''}`)

  it('has a Letters tab for everybody while the app writes them', async () => {
    const bridge = at({})
    expect(await tabs()).toEqual(['Conversations', 'Letters*', 'Templates'])
    expect(await screen.findByLabelText('Open the proposal for Alder Ltd')).toBeTruthy()
    await userEvent.click(screen.getByRole('tab', { name: 'Conversations' }))
    await userEvent.click(screen.getByRole('tab', { name: 'Letters' }))
    expect(useRouter.getState().location.params).toEqual({ tab: 'letters' })
    expect(callsTo(bridge, 'letters.list')).toEqual([{ state: 'all' }])
  })

  it('has none, and shows the conversations instead, while they are off or client folders are', async () => {
    for (const switches of [{ letters: false }, { clientFolders: false }]) {
      const bridge = at(switches)
      expect(await tabs()).toEqual(['Conversations*', 'Templates'])
      expect(callsTo(bridge, 'letters.list')).toEqual([])
      cleanup()
    }
  })
})

describe('an enquiry', () => {
  const at = (over: Partial<Enquiry>, switches: Partial<FilesAndMessagesSwitches> = {}): FakeBridge => {
    const bridge = lettersBridge({ 'enquiries.get': () => ok(enquiry(over)), 'enquiries.timeline': () => ok([]), 'enquiryFiles.list': () => ok({ files: [] }), 'letters.list': () => ok([row({ state: 'sent', fileId: 41 })]) }, 'staff', switches)
    renderWithApp(<EnquiryScreen params={{ enquiryId: 5 }} />)
    return bridge
  }

  it('shows its proposals, and writes one while it is open', async () => {
    const bridge = at({})
    const list = await screen.findByRole('list', { name: 'Proposals' })
    expect(within(list).getAllByRole('listitem')).toHaveLength(1)
    expect(screen.getByTestId('letter-new-proposal')).toBeTruthy()
    expect(callsTo(bridge, 'letters.list')).toEqual([{ enquiryId: 5 }])
  })

  it('keeps them to be read once it is lost; once it is won they are the client’s', async () => {
    at(LOST)
    expect(await screen.findByRole('list', { name: 'Proposals' })).toBeTruthy()
    expect(screen.queryByTestId('letter-new-proposal')).toBeNull()
    cleanup()
    const won = at(WON)
    await screen.findByTestId('enquiry-open-client')
    expect(callsTo(won, 'letters.list')).toEqual([])
    cleanup()
    const off = at({}, { letters: false })
    await waitFor(() => expect(callsTo(off, 'enquiryFiles.list').length).toBeGreaterThan(0))
    expect(callsTo(off, 'letters.list')).toEqual([])
  })
})
