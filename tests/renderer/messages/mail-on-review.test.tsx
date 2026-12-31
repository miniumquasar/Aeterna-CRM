// @vitest-environment jsdom
/** What reading mailboxes adds to the review list (block 11D): when the mail was checked and Check now, why a message waits and what it answers, and an email the practice sent. Everyone is made up. */
import { cleanup, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { FILES_AND_MESSAGES } from '@shared/files-and-messages'
import { MESSAGE_WAITS } from '@shared/domain/messages'
import type { MailStatus } from '@shared/contracts/mailboxes'
import type { HeldMessageDetail } from '@shared/contracts/messages'
import { AttachDialog } from '@renderer/screens/messages/AttachDialog'
import { HeldMessage } from '@renderer/screens/messages/HeldMessage'
import { WAITS_WORDS } from '@renderer/screens/messages/messagesKit'
import ReviewTab from '@renderer/screens/messages/ReviewTab'
import { useReviewList } from '@renderer/screens/messages/useReviewTab'
import { toast } from '@renderer/stores/toast'
import { callsTo, HARBOUR, installBridge, message, ok, page, renderWithApp, row, type FakeBridge } from './kit'

const told: string[] = []
beforeEach(() => {
  told.length = 0
  useReviewList.getState().reset()
  for (const tone of ['success', 'warning', 'error'] as const) vi.spyOn(toast, tone).mockImplementation((words, options) => told.push([words, options?.description].filter(Boolean).join(': ')))
})
afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
  delete window.aeterna
})

const STATUS: MailStatus = { mailboxes: 1, checking: false, lastCheckedAt: '2026-12-30T09:00:00.000Z', stopped: null, problems: [] }
function review(status: Partial<MailStatus>, rows = [row()], mailboxes = true): FakeBridge {
  const bridge = installBridge({
    'messages.held': () => ok(page(rows)), 'mailboxes.status': () => ok({ ...STATUS, ...status }), 'mailboxes.check': () => ok({ read: 1, filed: 0, waiting: 1, leftOut: 0, problems: [] })
  })
  bridge.info = { ...bridge.info, switches: { ...FILES_AND_MESSAGES, enquiries: true, mailboxes } }
  renderWithApp(<ReviewTab />)
  return bridge
}

describe('the mail’s line on the review list', () => {
  it('says when it was checked, and checks it now', async () => {
    const bridge = review({})
    expect((await screen.findByTestId('review-mail')).textContent).toMatch(/^Mail checked /)
    await userEvent.click(screen.getByRole('button', { name: 'Check now' }))
    await waitFor(() => expect(told).toEqual(['The mailboxes were checked: 1 email waits on the review list.']))
    expect(callsTo(bridge, 'mailboxes.check')).toHaveLength(1)
  })

  it('says what stands in the way, and which mailbox couldn’t be read', async () => {
    review({ stopped: 'A made-up reason.' })
    expect(await screen.findByText('A made-up reason.')).toBeTruthy()
    expect(screen.getByRole<HTMLButtonElement>('button', { name: 'Check now' }).disabled).toBe(true)
    cleanup()
    review({ lastCheckedAt: null, problems: [{ mailbox: 'Office', problem: 'x' }] })
    expect(await screen.findByText('Office couldn’t be read to the end. Settings → Mailboxes says why.')).toBeTruthy()
    expect(screen.getByText('Mail not checked yet')).toBeTruthy()
  })

  it('is there while nothing waits too, and not where no mailbox is read or the switch is off', async () => {
    review({}, [])
    expect(await screen.findByTestId('review-mail')).toBeTruthy()
    expect(screen.getByText(/What comes from a client’s own address goes on their record by itself\./)).toBeTruthy()
    cleanup()
    review({ mailboxes: 0 }, [])
    expect(await screen.findByText(/Nothing reaches the practice’s records by itself\./)).toBeTruthy()
    expect(screen.queryByTestId('review-mail')).toBeNull()
    cleanup()
    const bridge = review({}, [row()], false)
    await screen.findByTestId('review-list')
    expect([screen.queryByTestId('review-mail'), callsTo(bridge, 'mailboxes.status')]).toEqual([null, []])
  })
})

describe('a message that came from a mailbox', () => {
  const shown = (over: Partial<HeldMessageDetail>, candidates: unknown[] = []): void => {
    installBridge({ 'messages.get': () => ok(message(over)), 'messages.candidates': () => ok(candidates) })
    renderWithApp(<HeldMessage id={7} dealtWith={vi.fn()} />)
  }

  it('says why it waits, and what it answers', async () => {
    shown({ waitsFor: 'unknown', answers: { subject: 'Your return', sentAt: '2026-12-03T10:00:00.000Z', clientName: 'Harbour Test Ltd' } }, [{ ...HARBOUR, by: [], answered: true }])
    expect((await screen.findByTestId('message-waits')).textContent).toBe('Nobody the practice knows has this address. It answers “Your return”, sent on 3 Dec 2026 to Harbour Test Ltd.')
    expect((await screen.findByRole('list', { name: 'Who it may be from' })).textContent).toBe('May be from Harbour Test Ltd (CL0101): it answers an email of theirs.')
    expect(new Set(MESSAGE_WAITS.map((why) => WAITS_WORDS[why])).size).toBe(MESSAGE_WAITS.length)
  })

  it('is only attached or dismissed when the practice sent it', async () => {
    shown({ sent: true, waitsFor: 'several' }, [HARBOUR])
    const actions = await screen.findByRole('group', { name: 'What to do with it' })
    expect(within(actions).getAllByRole('button').map((b) => b.textContent)).toEqual(['Attach…', 'Dismiss…'])
    expect(screen.getByText(/^Sent to/)).toBeTruthy()
    expect((await screen.findByRole('list', { name: 'Who it may be from' })).textContent).toMatch(/^May be with Harbour/)
    cleanup()
    review({}, [row({ sent: true })])
    expect((await screen.findByTestId('review-row')).textContent).toMatch(/^To Ann Lee/)
  })

  it('is attached without remembering whom it was sent to, and says when the email itself isn’t in the folder', async () => {
    const bridge = installBridge({ 'messages.fileToClient': () => ok({ clientId: 41, emailNotKept: 'The folder is missing.' }) })
    const done = vi.fn()
    renderWithApp(<AttachDialog message={message({ sent: true, files: [] })} candidates={[{ ...HARBOUR, by: ['name'] }]} chosen={null} done={done} onClose={vi.fn()} />)
    expect(screen.queryByRole('checkbox')).toBeNull()
    await userEvent.click(screen.getByRole('button', { name: 'Attach' }))
    await waitFor(() => expect(done).toHaveBeenCalled())
    expect(callsTo(bridge, 'messages.fileToClient')).toEqual([{ id: 7, clientId: 41, files: [] }])
    expect(told).toEqual(['The email itself isn’t in the client’s folder: The folder is missing. What it says is in the conversation.', 'Attached to Harbour Test Ltd'])
  })
})
