// @vitest-environment jsdom
/** Group reminders on the screen (block 11E, 08 §7.5): the tab's list and the one that is open, the pace in Settings, a client's switch, and an email that came back. Everyone is made up. */
import { cleanup, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { GroupMessage, GroupMessageClient, GroupMessageDetail } from '@shared/contracts/group-messages'
import { GROUP_ITEM_STATES, LEFT_OUT_FOR, PAUSED_FOR } from '@shared/domain/group-messages'
import { FILES_AND_MESSAGES } from '@shared/files-and-messages'
import type { Role } from '@shared/domain/roles'
import CommunicationsScreen from '@renderer/screens/comms/CommunicationsScreen'
import { ClientConversation } from '@renderer/screens/comms/ClientConversation'
import { GroupPace } from '@renderer/screens/settings/GroupPace'
import GroupTab from '@renderer/screens/messages/GroupTab'
import { PAUSED_WORDS, leftOutWords, timeWords } from '@renderer/screens/messages/groupKit'
import { useGroupList } from '@renderer/screens/messages/useGroupTab'
import { useRouter } from '@renderer/stores/router'
import { toast } from '@renderer/stores/toast'
import { callsTo, hearEvents, installBridge, ok, refuse, renderWithApp, type Answer, type FakeBridge } from './kit'

const client = (id: number, name: string) => ({ id, code: `CL000${id}`, name, noLonger: null })
const none = Object.fromEntries(GROUP_ITEM_STATES.map((state) => [state, 0])) as GroupMessage['counts']
const item = (id: number, name: string, over: Partial<GroupMessageClient>): GroupMessageClient => ({ client: client(id, name), to: `${id}@x.example`, state: 'sent', leftOutFor: null, problem: null, triedAt: '2026-12-29T18:30:00.000Z', ...over })
const CLIENTS = [
  item(1, 'Alder Ltd', {}), item(2, 'Birch Ltd', { state: 'failed', problem: 'No such mailbox.' }), item(3, 'Cedar Ltd', { cameBack: '550 The mailbox is full' }),
  item(4, 'Dogwood Ltd', { state: 'waiting', triedAt: null }), item(5, 'Elm Ltd', { state: 'left_out', leftOutFor: 'takes_none', to: null, triedAt: null })
]
const reminder = (over: Partial<GroupMessageDetail> = {}): GroupMessageDetail => ({
  id: 9, name: 'VAT return reminder', subject: 'Your VAT return', state: 'sending', pausedFor: null, startedAt: '2026-12-29T18:30:00.000Z', startedBy: 'Morgan Manager', finishedAt: null,
  counts: { ...none, sent: 2, failed: 1, waiting: 1, left_out: 1 }, cameBack: 1, body: '{greeting}\n\nPlease send your records.', clients: CLIENTS, ...over
})
const told: string[] = []
beforeEach(() => {
  told.length = 0
  useGroupList.getState().set(null)
  for (const tone of ['success', 'error'] as const) vi.spyOn(toast, tone).mockImplementation((words, options) => told.push([words, options?.description].filter(Boolean).join(': ')))
})
afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
  delete window.aeterna
})

function tab(messages: GroupMessageDetail[], table: Record<string, Answer> = {}, problem: string | null = null, hear = (_: FakeBridge): void => undefined): FakeBridge {
  const bridge = installBridge({
    'groupMessages.list': () => ok({ messages, seconds: 20, problem }),
    'groupMessages.get': (req) => ok(messages.find((m) => m.id === (req as { id: number }).id)),
    ...Object.fromEntries(['pause', 'resume', 'tryAgain', 'stop'].map((act) => [`groupMessages.${act}`, () => ok(messages[0])])),
    ...table
  })
  hear(bridge)
  renderWithApp(<GroupTab />)
  return bridge
}

describe('the group reminders', () => {
  it('begin with what one is, and can’t be started while email can’t be sent from the app', async () => {
    tab([])
    expect(await screen.findByText('No group reminders yet')).toBeTruthy()
    expect(screen.getByTestId<HTMLButtonElement>('group-new').disabled).toBe(false)
    cleanup()
    tab([], {}, 'Emails open in the mail app on this computer.')
    expect((await screen.findByTestId('group-cant-send')).textContent).toContain('Emails open in the mail app on this computer.')
    expect(screen.getByTestId<HTMLButtonElement>('group-new').disabled).toBe(true)
    await userEvent.click(screen.getByRole('button', { name: 'Open Settings → Email' }))
    expect(useRouter.getState().location).toMatchObject({ id: 'settings', params: { section: 'email' } })
  })

  it('open the newest, and another when it is chosen', async () => {
    const bridge = tab([reminder(), reminder({ id: 4, name: 'Year-end records', state: 'done', finishedAt: '2026-12-01T10:00:00.000Z', counts: { ...none, sent: 3 }, cameBack: 0 })])
    const rows = await screen.findAllByTestId('group-row')
    expect(rows.map((r) => r.textContent)).toEqual([expect.stringContaining('2 of 4 sent, 1 came back'), expect.stringContaining('3 of 3 sent')])
    expect(await screen.findByRole('heading', { name: 'VAT return reminder' })).toBeTruthy()
    await userEvent.click(rows[1])
    expect(await screen.findByRole('heading', { name: 'Year-end records' })).toBeTruthy()
    expect(callsTo(bridge, 'groupMessages.get')).toEqual([{ id: 9 }, { id: 4 }])
    expect(screen.queryByTestId('group-stop')).toBeNull()
  })

  it('are read again when one goes on', async () => {
    let tell = (_event: string, _payload: unknown): void => undefined
    const bridge = tab([reminder()], {}, null, (b) => void (tell = hearEvents(b)))
    await screen.findByTestId('group-progress')
    tell('groupMessages.changed', { at: '2026-12-29T18:31:00.000Z' })
    await waitFor(() => expect([callsTo(bridge, 'groupMessages.list').length, callsTo(bridge, 'groupMessages.get').length]).toEqual([2, 2]))
  })

  it('open the newest when the one left open is no longer there', async () => {
    useGroupList.getState().set(77)
    const bridge = tab([reminder()])
    expect(await screen.findByRole('heading', { name: 'VAT return reminder' })).toBeTruthy()
    expect(callsTo(bridge, 'groupMessages.get')).toEqual([{ id: 9 }])
  })

  it('open the one just started, with the dialog gone', async () => {
    const both = [reminder(), reminder({ id: 12, name: 'Payroll cut-off' })]
    const body = 'Please send your hours.'
    tab(both, {
      'clients.filterOptions': () => ok({ services: [], people: [], partners: [], canAssign: true, canImport: true }),
      'clients.list': () => ok({ rows: [], total: 1, page: 1, pageSize: 1, counts: { current: 1, no_longer: 0, all: 1 } }), 'templates.list': () => ok([]),
      'groupMessages.preview': () => ok({ clients: [{ client: client(1, 'Alder Ltd'), to: 'a@x.example', leftOutFor: null }], ready: 1, key: 'k', from: 'Alder & Birch LLP', problem: null }),
      'templates.merge': () => ok({ subject: 'Hours', body, unfilled: [], values: {} }), 'groupMessages.start': () => ok({ id: 12 })
    })
    await userEvent.click(await screen.findByTestId('group-new'))
    await userEvent.type(await screen.findByTestId('group-subject'), 'Hours')
    await userEvent.type(screen.getByTestId('group-body'), body)
    await userEvent.click(screen.getByTestId('group-check'))
    await userEvent.click(await screen.findByRole('button', { name: 'Send to 1 client' }))
    expect(await screen.findByRole('heading', { name: 'Payroll cut-off' })).toBeTruthy()
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
  })
})

describe('one that is open', () => {
  it('says how far it has come, and what went wrong first', async () => {
    tab([reminder()])
    expect((await screen.findByTestId('group-progress')).textContent).toBe('2 of 4 sent, 1 not sent, 1 came back, 1 client left outThe rest take less than a minute')
    const table = within(screen.getByRole('table', { name: 'The clients it is for' }))
    expect(table.getAllByRole('row').slice(1).map((r) => within(r).getAllByRole('cell').at(-1)?.textContent)).toEqual(['Came back550 The mailbox is full', 'Not sentNo such mailbox.', 'Waiting', 'Sent', 'Left outTakes no group reminders'])
    await userEvent.click(screen.getByRole('radio', { name: 'Went wrong · 2' }))
    expect(table.getAllByRole('row').slice(1)).toHaveLength(2)
    await userEvent.click(table.getByText('Birch Ltd'))
    expect(useRouter.getState().location).toMatchObject({ id: 'communications', params: { clientId: 2 } })
  })

  it('counts one that may not have gone among those that went wrong, and shows everyone again once none is left', async () => {
    let clients = [item(1, 'Alder Ltd', { state: 'unsure' }), item(2, 'Birch Ltd', {})]
    let tell = (_event: string, _payload: unknown): void => undefined
    tab([reminder()], { 'groupMessages.get': () => ok(reminder({ clients })) }, null, (b) => void (tell = hearEvents(b)))
    await userEvent.click(await screen.findByRole('radio', { name: 'Went wrong · 1' }))
    const names = (): number => within(screen.getByRole('table', { name: 'The clients it is for' })).getAllByRole('row').length - 1
    expect(names()).toBe(1)
    clients = [item(1, 'Alder Ltd', {}), item(2, 'Birch Ltd', {}), item(3, 'Cedar Ltd', { state: 'left_out', leftOutFor: 'takes_none', to: null })]
    tell('groupMessages.changed', { at: '2026-12-29T18:31:00.000Z' })
    await waitFor(() => expect(names()).toBe(3))
    expect(screen.getByRole<HTMLInputElement>('radio', { name: 'Everyone · 3' }).getAttribute('aria-checked')).toBe('true')
  })

  it('stays on the screen when it can’t be read again', async () => {
    let broken = false
    let tell = (_event: string, _payload: unknown): void => undefined
    const bridge = tab([reminder()], { 'groupMessages.get': () => (broken ? refuse('internal', 'The database is busy.') : ok(reminder())) }, null, (b) => void (tell = hearEvents(b)))
    await screen.findByTestId('group-progress')
    broken = true
    tell('groupMessages.changed', { at: '2026-12-29T18:31:00.000Z' })
    await waitFor(() => expect(callsTo(bridge, 'groupMessages.get')).toHaveLength(2))
    await new Promise((done) => setTimeout(done, 30))
    expect([screen.queryByText('The group reminder couldn’t be loaded'), screen.getByTestId('group-progress') !== null]).toEqual([null, true])
    cleanup()
    tab([reminder()], { 'groupMessages.get': () => refuse('internal', 'The database is busy.') })
    expect(await screen.findByText('The group reminder couldn’t be loaded')).toBeTruthy()
  })

  it('says why when it isn’t paused, tried again or stopped', async () => {
    const no = (): unknown => refuse('conflict', 'It has ended.')
    tab([reminder()], { 'groupMessages.pause': no, 'groupMessages.stop': no })
    await userEvent.click(await screen.findByTestId('group-pause'))
    await waitFor(() => expect(told).toEqual(['It wasn’t paused: It has ended.']))
    await userEvent.click(screen.getByTestId('group-stop'))
    await userEvent.click(within(await screen.findByRole('alertdialog')).getByRole('button', { name: 'Stop it' }))
    await waitFor(() => expect(told.at(-1)).toBe('It wasn’t stopped: It has ended.'))
    cleanup()
    tab([reminder({ state: 'paused', pausedFor: 'failing', counts: { ...none, failed: 1, waiting: 3 } })], { 'groupMessages.tryAgain': no })
    await userEvent.click(await screen.findByTestId('group-stop'))
    expect(await screen.findByText('The 3 clients who haven’t had theirs get none. What has gone can’t be called back.')).toBeTruthy()
    await userEvent.click(screen.getByRole('button', { name: 'Leave it' }))
    await userEvent.click(screen.getByTestId('group-again'))
    await waitFor(() => expect(told.at(-1)).toBe('They weren’t tried again: It has ended.'))
  })

  it('is paused, goes on, and is tried again', async () => {
    const bridge = tab([reminder()])
    await userEvent.click(await screen.findByTestId('group-pause'))
    expect(callsTo(bridge, 'groupMessages.pause')).toEqual([{ id: 9 }])
    expect([screen.queryByTestId('group-resume'), screen.queryByTestId('group-again')]).toEqual([null, null])
    cleanup()
    const paused = tab([reminder({ state: 'paused', pausedFor: 'failing' })], { 'groupMessages.resume': () => refuse('conflict', 'Email isn’t set up yet.') })
    expect((await screen.findByTestId('group-paused')).textContent).toBe(PAUSED_WORDS.failing)
    expect(screen.getByTestId('group-again').title).toBe('To the address each client has now. Those still waiting get theirs after them.')
    await userEvent.click(screen.getByTestId('group-again'))
    expect(callsTo(paused, 'groupMessages.tryAgain')).toEqual([{ id: 9 }])
    await waitFor(() => expect(screen.getByTestId<HTMLButtonElement>('group-resume').disabled).toBe(false))
    await userEvent.click(screen.getByTestId('group-resume'))
    await waitFor(() => expect(told).toEqual(['It doesn’t go on: Email isn’t set up yet.']))
  })

  it('is stopped only after asking', async () => {
    const bridge = tab([reminder()])
    await userEvent.click(await screen.findByTestId('group-stop'))
    const asked = within(await screen.findByRole('alertdialog'))
    expect(asked.getByText('The client who hasn’t had theirs get none. What has gone can’t be called back.')).toBeTruthy()
    await userEvent.click(asked.getByRole('button', { name: 'Leave it' }))
    expect(callsTo(bridge, 'groupMessages.stop')).toEqual([])
    await userEvent.click(screen.getByTestId('group-stop'))
    await userEvent.click(within(await screen.findByRole('alertdialog')).getByRole('button', { name: 'Stop it' }))
    await waitFor(() => expect(callsTo(bridge, 'groupMessages.stop')).toEqual([{ id: 9 }]))
  })

  it('shows the message as it was written', async () => {
    tab([reminder()])
    await userEvent.click(await screen.findByRole('button', { name: 'What it says' }))
    expect(screen.getByLabelText('What it says').textContent).toBe('Your VAT return{greeting}\n\nPlease send your records.')
  })
})

describe('the words', () => {
  it('are there for every reason', () => {
    for (const why of PAUSED_FOR) expect(PAUSED_WORDS[why]).toMatch(/\.$/)
    for (const why of LEFT_OUT_FOR) expect(leftOutWords(why)).toMatch(/^[A-Z]/)
    expect([timeWords(1, 300), timeWords(40, 20), timeWords(500, 20), timeWords(4, 20)]).toEqual(['less than a minute', 'about 13 minutes', 'about 3 hours', 'about 1 minute'])
  })
})

describe('the tab of Communications', () => {
  const at = async (role: Role, groupReminders: boolean): Promise<string[]> => {
    const bridge = installBridge({ 'groupMessages.list': () => ok({ messages: [], seconds: 20, problem: null }), 'comms.conversations': () => ok({ rows: [], attention: 0, total: 0 }) }, role)
    bridge.info = { ...bridge.info, switches: { ...FILES_AND_MESSAGES, groupReminders } }
    renderWithApp(<CommunicationsScreen params={{ tab: 'group' }} />)
    await waitFor(() => expect(callsTo(bridge, 'comms.conversations').length + callsTo(bridge, 'groupMessages.list').length).toBeGreaterThan(0))
    const tabs = (await screen.findAllByRole('tab')).map((t) => `${t.textContent}${t.getAttribute('aria-selected') === 'true' ? '*' : ''}`)
    cleanup()
    return tabs
  }
  it('is for managers and partners, while the switch is on', async () => {
    expect(await at('manager', false)).toEqual(['Conversations*', 'Templates'])
    expect(await at('staff', true)).toEqual(['Conversations*', 'Templates'])
  })
})

describe('the pace', () => {
  it('is changed in Settings, within its limits', async () => {
    const bridge = installBridge({ 'groupMessages.list': () => ok({ messages: [], seconds: 20, problem: null }), 'groupMessages.savePace': (req) => ok(req) })
    renderWithApp(<GroupPace />)
    const box = await screen.findByTestId<HTMLInputElement>('group-seconds')
    expect([box.value, screen.getByTestId<HTMLButtonElement>('group-pace-save').disabled]).toEqual(['20', true])
    await userEvent.clear(box)
    await userEvent.type(box, '2')
    await userEvent.click(screen.getByTestId('group-pace-save'))
    expect(screen.getByText('Enter a number of seconds from 5 to 300.')).toBeTruthy()
    expect(callsTo(bridge, 'groupMessages.savePace')).toEqual([])
    await userEvent.type(box, '5')
    await userEvent.click(screen.getByTestId('group-pace-save'))
    await waitFor(() => expect(told).toEqual(['Saved']))
    expect(callsTo(bridge, 'groupMessages.savePace')).toEqual([{ seconds: 25 }])
    await waitFor(() => expect(box.value).toBe('20'))
  })

  it('takes nothing slower than its limit, says what was refused, and has nothing to save for a space', async () => {
    const bridge = installBridge({ 'groupMessages.list': () => ok({ messages: [], seconds: 20, problem: null }), 'groupMessages.savePace': () => refuse('forbidden', 'Only a partner changes this.') })
    renderWithApp(<GroupPace />)
    const box = await screen.findByTestId<HTMLInputElement>('group-seconds')
    await userEvent.type(box, ' ')
    expect(screen.getByTestId<HTMLButtonElement>('group-pace-save').disabled).toBe(true)
    await userEvent.clear(box)
    await userEvent.type(box, '301')
    await userEvent.click(screen.getByTestId('group-pace-save'))
    expect(screen.getByText('Enter a number of seconds from 5 to 300.')).toBeTruthy()
    await userEvent.clear(box)
    expect(screen.queryByText('Enter a number of seconds from 5 to 300.')).toBeNull()
    await userEvent.type(box, '300')
    await userEvent.click(screen.getByTestId('group-pace-save'))
    expect(await screen.findByText('Only a partner changes this.')).toBeTruthy()
    expect([box.value, callsTo(bridge, 'groupMessages.savePace')]).toEqual(['300', [{ seconds: 300 }]])
  })
})

describe('a client’s conversation', () => {
  const CAME_BACK = {
    id: 21, client: client(1, 'Alder Ltd'), channel: 'email', direction: 'outgoing', subject: 'Your VAT return', body: 'Please send them.', preview: 'Please', status: 'sent', recipients: 'old@alder.example', sentVia: 'smtp', messageId: 'a@x',
    error: null, templateKey: null, happenedAt: '2026-12-29T09:30:00.000Z', durationMinutes: null, withWhom: null, followUpOn: null, followUpDone: null, followUpState: 'none',
    followUpDaysLeft: null, author: null, createdAt: '2026-12-29T10:00:00.000Z', updatedAt: '2026-12-29T10:00:00.000Z',
    can: { change: false, delete: false }, cameBack: { at: '2026-12-29T09:31:00.000Z', address: 'old@alder.example', reason: '550 No such user' }
  }
  const open = (groupReminders: boolean, noLonger: string | null = null, table: Record<string, Answer> = {}): FakeBridge => {
    const bridge = installBridge({
      'comms.timeline': () => ok({ client: { ...client(1, 'Alder Ltd'), noLonger, email: 'old@alder.example', phone: null, contacts: [] }, items: [CAME_BACK, { ...CAME_BACK, id: 22, cameBack: undefined }], followUps: [], today: '2026-12-30' }),
      'groupMessages.takes': () => ok({ takes: true }), 'groupMessages.setTakes': (req) => ok(req), ...table
    })
    bridge.info = { ...bridge.info, switches: { ...FILES_AND_MESSAGES, groupReminders } }
    renderWithApp(<ClientConversation clientId={1} place="screen" />)
    return bridge
  }

  it('says which email came back, and why', async () => {
    open(false)
    const [back, fine] = await screen.findAllByTestId('timeline-item')
    expect(within(back).getByText('Came back')).toBeTruthy()
    expect(within(back).getByText('It didn’t reach old@alder.example. The mail server said: 550 No such user')).toBeTruthy()
    expect(within(fine).queryByText('Came back')).toBeNull()
    expect(screen.queryByRole('switch')).toBeNull()
  })

  it('has the switch for whether they take group reminders, for somebody the practice acts for', async () => {
    const bridge = open(true)
    const takes = await screen.findByRole('switch', { name: 'Takes group reminders' })
    expect(takes.getAttribute('aria-checked')).toBe('true')
    await userEvent.click(takes)
    await waitFor(() => expect(callsTo(bridge, 'groupMessages.setTakes')).toEqual([{ clientId: 1, takes: false }]))
    await waitFor(() => expect(callsTo(bridge, 'groupMessages.takes')).toHaveLength(2))
    cleanup()
    open(true, null, { 'groupMessages.setTakes': () => refuse('read_only', 'The licence has ended.') })
    await userEvent.click(await screen.findByRole('switch', { name: 'Takes group reminders' }))
    await waitFor(() => expect(told).toEqual(['That wasn’t saved: The licence has ended.']))
    cleanup()
    open(true, 'Ceased')
    await screen.findAllByTestId('timeline-item')
    expect(screen.queryByRole('switch')).toBeNull()
  })
})
