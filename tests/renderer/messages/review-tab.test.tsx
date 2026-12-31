// @vitest-environment jsdom
/**
 * The Review list as a tab of Communications (block 11C;
 * src/renderer/src/screens/comms/CommunicationsScreen.tsx): whom it is for,
 * the number on it, and that nobody else can reach it or asks for a message.
 * Everyone is made up.
 */
import { act, cleanup, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { FILES_AND_MESSAGES } from '@shared/files-and-messages'
import type { Role } from '@shared/domain/roles'
import CommunicationsScreen from '@renderer/screens/comms/CommunicationsScreen'
import { useReviewList } from '@renderer/screens/messages/useReviewTab'
import { useRouter } from '@renderer/stores/router'
import { callsTo, hearEvents, installBridge, ok, page, renderWithApp, row, type FakeBridge } from './kit'

beforeEach(() => {
  useRouter.getState().reset()
  useReviewList.getState().reset()
})
afterEach(() => {
  cleanup()
  delete window.aeterna
})

let waiting = 2
function open(role: Role, enquiries: boolean, params: Record<string, string> = {}): FakeBridge {
  waiting = 2
  const bridge = installBridge({
    'comms.conversations': () => ok({ rows: [], attention: 0 }),
    'messages.held': () => ok(page(Array.from({ length: waiting }, (_, i) => row({ id: i + 1 }))))
  }, role)
  bridge.info = { ...bridge.info, switches: { ...FILES_AND_MESSAGES, enquiries, clientFolders: false } }
  useRouter.getState().navigate('communications', params)
  const Routed = (): JSX.Element => <CommunicationsScreen params={useRouter((s) => s.location.params)} />
  renderWithApp(<Routed />)
  return bridge
}
const tabs = (): Array<string | null> => screen.getAllByRole('tab').map((t) => t.textContent)

describe('the Review list’s tab', () => {
  it('is there for managers and partners while the switch is on, with how many wait', async () => {
    for (const role of ['manager', 'partner'] as const) {
      open(role, true)
      await waitFor(() => expect(tabs()).toEqual(['Conversations', 'Review list2', 'Templates']))
      cleanup()
    }
  })

  it('is not there for staff, nor with the switch off; and nothing of it is asked for', async () => {
    for (const [role, on] of [['staff', true], ['partner', false]] as const) {
      const bridge = open(role, on, { tab: 'review' })
      await waitFor(() => expect(callsTo(bridge, 'comms.conversations').length).toBeGreaterThan(0))
      expect(tabs()).toEqual(['Conversations', 'Templates'])
      expect(screen.getByRole('tab', { name: 'Conversations' }).getAttribute('aria-selected')).toBe('true')
      expect(callsTo(bridge, 'messages.held')).toEqual([])
      cleanup()
    }
  })

  it('opens from the strip and from the route, and its number follows the list', async () => {
    const bridge = open('manager', true)
    const say = hearEvents(bridge)
    cleanup()
    const Routed = (): JSX.Element => <CommunicationsScreen params={useRouter((s) => s.location.params)} />
    renderWithApp(<Routed />)
    await userEvent.click(await screen.findByRole('tab', { name: /Review list/ }))
    expect(useRouter.getState().location.params).toEqual({ tab: 'review' })
    expect(await screen.findByRole('list', { name: 'Messages' })).toBeTruthy()
    // The list and the number on the tab are one read.
    waiting = 0
    const before = callsTo(bridge, 'messages.held').length
    act(() => say('messages.changed', { at: '2026-12-30T10:00:00.000Z' }))
    await waitFor(() => expect(tabs()).toEqual(['Conversations', 'Review list', 'Templates']))
    expect(callsTo(bridge, 'messages.held')).toHaveLength(before + 1)
    expect(screen.getByText('Nothing to review')).toBeTruthy()
  })
})
