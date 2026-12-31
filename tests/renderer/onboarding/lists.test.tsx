// @vitest-environment jsdom
/** The clients being onboarded, and whom to ask again (block 11G, 08 §9; 02_AppFlow §11.4 and §11.5). Everyone is made up. */
import { cleanup, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import ChasersTab from '@renderer/screens/onboarding/ChasersTab'
import OnboardingTab from '@renderer/screens/onboarding/OnboardingTab'
import { useRouter } from '@renderer/stores/router'
import { toast } from '@renderer/stores/toast'
import { ALDER, callsTo, CHASERS, hearEvents, ok, onboardingBridge, refuse, renderWithApp, ROWS, type Answer, type FakeBridge } from './kit'

const told: string[] = []
beforeEach(() => {
  told.length = 0
  for (const tone of ['success', 'info', 'error'] as const) vi.spyOn(toast, tone).mockImplementation((words, options) => told.push([words, options?.description].filter(Boolean).join(': ')))
})
afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
  delete window.aeterna
})
const names = (): string[] => screen.getAllByRole('row').slice(1).map((r) => within(r).getAllByRole('cell')[0].textContent ?? '')

describe('the clients being onboarded', () => {
  it('lists them, the one that started first at the top, with what is open now', async () => {
    onboardingBridge({ 'clientOnboarding.list': () => ok(ROWS) })
    renderWithApp(<OnboardingTab />)
    await screen.findByText('Alder Ltd')
    expect(names()).toEqual(['Birch Ltd', 'Alder Ltd'])
    const alder = screen.getByText('Alder Ltd').closest('tr')!
    for (const words of ['2 of 6', 'Stalled', '1 to look at', 'Photo ID and proof of address, Record details', 'Sam Staff', '20 Dec 2026']) expect(alder.textContent).toContain(words)
    const birch = screen.getByText('Birch Ltd').closest('tr')!
    for (const words of ['6 of 6', 'Ready', 'Unassigned']) expect(birch.textContent).toContain(words)
  })

  it('narrows to those that are stalled, to look at or ready, and opens a client at their checklist', async () => {
    onboardingBridge({ 'clientOnboarding.list': () => ok(ROWS) })
    renderWithApp(<OnboardingTab />)
    await userEvent.click(await screen.findByRole('radio', { name: 'Ready · 1' }))
    expect(names()).toEqual(['Birch Ltd'])
    for (const view of ['Stalled · 1', 'To look at · 1']) {
      await userEvent.click(screen.getByRole('radio', { name: view }))
      expect(names(), view).toEqual(['Alder Ltd'])
    }
    await userEvent.click(screen.getByText('Alder Ltd'))
    expect(useRouter.getState().location).toMatchObject({ id: 'clientFile', params: { clientId: 1, tab: 'onboarding' } })
  })

  it('says so when there is nobody, and when a view has nobody', async () => {
    onboardingBridge({ 'clientOnboarding.list': () => ok([]) })
    renderWithApp(<OnboardingTab />)
    expect(await screen.findByText('Nobody is being onboarded')).toBeTruthy()
    cleanup()
    onboardingBridge({ 'clientOnboarding.list': () => ok([ROWS[1]]) })
    renderWithApp(<OnboardingTab />)
    await userEvent.click(await screen.findByRole('radio', { name: 'Stalled · 0' }))
    expect(await screen.findByText('None of them')).toBeTruthy()
    cleanup()
    onboardingBridge({ 'clientOnboarding.list': () => refuse('internal', 'It broke.') })
    renderWithApp(<OnboardingTab />)
    expect(await screen.findByText('The clients being onboarded couldn’t be loaded')).toBeTruthy()
  })

  it('counts everybody whatever is shown, is read again when a checklist changes, and stays when that fails', async () => {
    let answer: () => unknown = () => ok(ROWS)
    const bridge = onboardingBridge({ 'clientOnboarding.list': () => answer() })
    const tell = hearEvents(bridge)
    renderWithApp(<OnboardingTab />)
    await userEvent.click(await screen.findByRole('radio', { name: 'Ready · 1' }))
    answer = () => ok([ROWS[0]])
    tell('clientOnboarding.changed', { clientId: 2, at: '2026-12-30T09:00:00.000Z' })
    expect(await screen.findByText('None of them')).toBeTruthy()
    expect(screen.queryByText('Nobody is being onboarded')).toBeNull()
    answer = () => refuse('internal', 'It broke.')
    tell('clientOnboarding.changed', { clientId: 2, at: '2026-12-30T09:01:00.000Z' })
    await waitFor(() => expect(callsTo(bridge, 'clientOnboarding.list')).toHaveLength(3))
    await new Promise((done) => setTimeout(done, 30))
    expect(screen.queryByText('The clients being onboarded couldn’t be loaded')).toBeNull()
  })
})

describe('whom to ask again', () => {
  const CLIENT = { id: 1, code: 'CL0001', name: 'Alder Ltd', type: 'ltd', status: 'onboarding', email: 'office@alder.example', phone: '020 7946 0100', assignedTo: ALDER.assignedTo, contacts: [] }
  const REMINDER = { key: 'onboarding_reminder', name: 'Onboarding reminder', channel: 'both', subject: 'What we still need', body: '{onboarding_items}' }
  const filled = 'We still need:\n- Photo ID and proof of address\n- Records and prior-year papers'
  function chasers(table: Record<string, Answer> = {}): FakeBridge {
    const bridge = onboardingBridge({
      'clientOnboarding.chasers': () => ok(CHASERS), 'clientOnboarding.asked': () => ok(null),
      'comms.timeline': () => ok({ client: CLIENT, items: [], followUps: [], today: '2026-12-30' }), 'templates.list': () => ok([REMINDER]),
      'email.status': () => ok({ method: 'smtp', sendsDirectly: true, from: 'Alder & Birch LLP <office@practice.example> via SMTP', ready: true, problem: null, canChange: true }),
      'templates.merge': (req) => ok((req as { templateKey?: string }).templateKey ? { subject: 'What we still need', body: filled, unfilled: [], values: {} } : { subject: '', body: '', unfilled: [], values: {} }),
      'email.send': () => ok({ outcome: 'sent', via: 'smtp', communication: { id: 22, recipients: 'office@alder.example' }, error: null, onClipboard: false }),
      ...table
    })
    renderWithApp(<ChasersTab />)
    return bridge
  }

  it('says for each client what they owe and when they were last asked', async () => {
    chasers()
    const card = await screen.findByTestId('chasers')
    expect(within(card).getAllByRole('listitem').slice(1).map((li) => li.textContent)).toEqual(['Photo ID and proof of addressAsked 2 times, last on 26 Dec 2026', 'Records and prior-year papersNot asked for yet; open since 22 Dec 2026'])
    expect(card.textContent).toContain('Looked after by Sam Staff')
    await userEvent.click(within(card).getByRole('button', { name: 'Their checklist' }))
    expect(useRouter.getState().location).toMatchObject({ id: 'clientFile', params: { clientId: 1, tab: 'onboarding' } })
  })

  it('writes the reminder with what they owe in it, and notes that they were asked once it has gone', async () => {
    const bridge = chasers()
    await userEvent.click(await screen.findByTestId('chaser-email'))
    const dialog = await screen.findByRole('dialog', { name: /New email/ })
    await waitFor(() => expect(within(dialog).getByDisplayValue('What we still need')).toBeTruthy())
    expect(within(dialog).getByDisplayValue((_, el) => (el as HTMLTextAreaElement).value === filled)).toBeTruthy()
    const values = { onboarding_items: '- Photo ID and proof of address\n- Records and prior-year papers' }
    expect(callsTo(bridge, 'templates.merge')).toContainEqual({ clientId: 1, templateKey: 'onboarding_reminder', values })
    expect(callsTo(bridge, 'clientOnboarding.asked')).toEqual([])
    await userEvent.click(within(dialog).getByRole('button', { name: /^Send/ }))
    await waitFor(() => expect(callsTo(bridge, 'clientOnboarding.asked')).toEqual([{ clientId: 1, stepIds: [11, 16] }]))
    expect(callsTo(bridge, 'email.send')).toHaveLength(1)
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
  })

  it('notes nothing when the reminder didn’t go, or was put away', async () => {
    const bridge = chasers({ 'email.send': () => ok({ outcome: 'failed', via: 'smtp', communication: { id: 22, recipients: 'office@alder.example' }, error: 'The server said no.', onClipboard: false }) })
    await userEvent.click(await screen.findByTestId('chaser-email'))
    const dialog = await screen.findByRole('dialog', { name: /New email/ })
    await waitFor(() => expect(within(dialog).getByDisplayValue('What we still need')).toBeTruthy())
    await userEvent.click(within(dialog).getByRole('button', { name: /^Send/ }))
    await waitFor(() => expect(callsTo(bridge, 'email.send')).toHaveLength(1))
    await waitFor(() => expect(told.length).toBeGreaterThan(0))
    expect(callsTo(bridge, 'clientOnboarding.asked')).toEqual([])
  })

  it('is written for WhatsApp too, and put away with nothing noted', async () => {
    const bridge = chasers()
    await userEvent.click(await screen.findByRole('button', { name: 'WhatsApp' }))
    const dialog = await screen.findByRole('dialog', { name: /WhatsApp/ })
    await userEvent.click(within(dialog).getByRole('button', { name: 'Cancel' }))
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
    expect(callsTo(bridge, 'clientOnboarding.asked')).toEqual([])
  })

  it('is read again when a checklist changes, and stays when that fails', async () => {
    let answer: () => unknown = () => ok(CHASERS)
    const bridge = onboardingBridge({ 'clientOnboarding.chasers': () => answer() })
    const tell = hearEvents(bridge)
    renderWithApp(<ChasersTab />)
    await screen.findByTestId('chasers')
    answer = () => refuse('internal', 'It broke.')
    tell('clientOnboarding.changed', { clientId: 1, at: '2026-12-30T09:00:00.000Z' })
    await waitFor(() => expect(callsTo(bridge, 'clientOnboarding.chasers')).toHaveLength(2))
    await new Promise((done) => setTimeout(done, 30))
    expect([screen.queryByText('Whom to ask again couldn’t be loaded'), screen.queryByTestId('chasers') !== null]).toEqual([null, true])
  })

  it('takes a person’s word that they asked some other way', async () => {
    const bridge = chasers()
    await userEvent.click(await screen.findByTestId('chaser-asked'))
    await waitFor(() => expect(callsTo(bridge, 'clientOnboarding.asked')).toEqual([{ clientId: 1, stepIds: [11, 16] }]))
  })

  it('says why when that wasn’t noted, and says so when there is nobody', async () => {
    chasers({ 'clientOnboarding.asked': () => refuse('conflict', 'The checklist has ended.') })
    await userEvent.click(await screen.findByTestId('chaser-asked'))
    await waitFor(() => expect(told).toEqual(['That they were asked wasn’t noted: The checklist has ended.']))
    cleanup()
    chasers({ 'clientOnboarding.chasers': () => ok([]) })
    expect(await screen.findByText('Nobody to ask again today')).toBeTruthy()
  })
})
