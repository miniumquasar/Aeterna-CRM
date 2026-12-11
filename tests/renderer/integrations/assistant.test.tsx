// @vitest-environment jsdom
/**
 * The Assistant screen, the assistant's briefing and Settings → Assistant
 * with a fake main process (P3.6, as P3.4): each one's loading, problem,
 * not-ready, empty and data states, and the channels its controls call.
 * Made-up data only, and never a call to Ollama.
 */
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { cleanup, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import type { AiStatus, AssistantBriefing as Briefing, AssistantConversation, AssistantConversationDetail, AssistantMessage, AssistantSettings } from '@shared/contracts/integrations'
import { ASSISTANT_SUGGESTIONS } from '@shared/contracts/integrations'
import AssistantScreen from '@renderer/screens/assistant/AssistantScreen'
import { AssistantBriefing } from '@renderer/screens/assistant/AssistantBriefing'
import AssistantSection from '@renderer/screens/settings/AssistantSection'
import { useRouter } from '@renderer/stores/router'
import { callsTo, client, installBridge, ok, refuse, renderWithApp, type Answer } from '../clients/kit'

/** An answer that never comes, so the screen stays loading. */
const never = (): Promise<never> => new Promise<never>(() => undefined)

const PAT = { id: 1, name: 'Pat Partner' }
const SAM = { id: 3, name: 'Sam Staff' }
const ALDER = { id: 1, code: 'CL0001', name: 'Alder Bakeries Ltd' }

function status(over: Partial<AiStatus> = {}): AiStatus {
  return {
    state: 'ready',
    model: 'llama3.1:8b',
    models: ['llama3.1:8b'],
    version: '0.5.1',
    installedAt: null,
    platform: 'win32',
    steps: [],
    checkedAt: '2026-11-20T09:00:00.000Z',
    pulling: null,
    canDownload: true,
    ...over
  }
}

const NO_MODEL = status({
  state: 'no_model',
  models: ['mistral:7b'],
  steps: ['Download the model “llama3.1:8b” (about 4.9 GB).', 'Then choose Check again.']
})

function conversation(over: Partial<AssistantConversation> & { id: number; title: string }): AssistantConversation {
  return { client: null, owner: PAT, mine: true, messages: 2, startedAt: '2026-11-19T10:00:00.000Z', updatedAt: '2026-11-19T10:05:00.000Z', ...over }
}

function message(over: Partial<AssistantMessage> & { id: number; role: AssistantMessage['role']; content: string }): AssistantMessage {
  return { toolCalls: null, model: over.role === 'assistant' ? 'llama3.1:8b' : null, createdAt: '2026-11-19T10:00:00.000Z', ...over }
}

const OVERDUE = conversation({ id: 7, title: 'Overdue deadlines', client: ALDER })
const SAMS = conversation({ id: 8, title: 'Fees owed', owner: SAM, mine: false, messages: 1 })

function detail(c: AssistantConversation, items: AssistantMessage[]): AssistantConversationDetail {
  return { ...c, items }
}

const OVERDUE_DETAIL = detail(OVERDUE, [
  message({ id: 70, role: 'user', content: 'Which deadlines are overdue for Alder?' }),
  message({
    id: 71,
    role: 'assistant',
    content: 'One: the VAT return for the quarter to 30 September.',
    toolCalls: [{ tool: 'deadlines', args: { clientId: 1 }, result: [{ title: 'VAT return' }], summary: 'Looked up open deadlines' }]
  })
])

function screenTable(over: Record<string, Answer> = {}): Record<string, Answer> {
  return {
    'assistant.status': () => ok(status()),
    'assistant.conversations': () => ok([OVERDUE, SAMS]),
    'assistant.conversation': (req) => ((req as { id: number }).id === 7 ? ok(OVERDUE_DETAIL) : ok(detail(SAMS, [message({ id: 80, role: 'user', content: 'Who owes us money?' })]))),
    ...over
  }
}

beforeEach(() => {
  useRouter.getState().reset()
})

afterEach(() => {
  cleanup()
  delete window.aeterna
})

describe('AssistantScreen', () => {
  it('says it is checking while the status is on its way', async () => {
    installBridge(screenTable({ 'assistant.status': never }))
    renderWithApp(<AssistantScreen params={{}} />)
    expect(await screen.findByText('Checking the assistant…')).toBeTruthy()
    expect(screen.getByText('Checking that it can run on this PC…')).toBeTruthy()
  })

  it('shows the problem when the status can’t be read, and Try again asks again', async () => {
    const bridge = installBridge(screenTable({ 'assistant.status': () => refuse('internal', 'Ollama answered with nonsense.') }))
    renderWithApp(<AssistantScreen params={{}} />)
    expect(await screen.findByText('The assistant couldn’t be checked')).toBeTruthy()
    const before = callsTo(bridge, 'assistant.status').length
    await userEvent.click(screen.getByRole('button', { name: 'Try again' }))
    await waitFor(() => expect(callsTo(bridge, 'assistant.status').length).toBeGreaterThan(before))
  })

  it('shows what is missing when the model isn’t downloaded, with the download and Check again', async () => {
    const bridge = installBridge(screenTable({ 'assistant.status': () => ok(NO_MODEL), 'assistant.pullModel': () => ok({ started: true, model: 'llama3.1:8b' }) }))
    renderWithApp(<AssistantScreen params={{}} />)
    const setup = await screen.findByTestId('ai-setup')
    expect(screen.getByText('Not ready on this PC yet: see what to do below.')).toBeTruthy()
    expect(within(setup).getByText('Download the model “llama3.1:8b” (about 4.9 GB).')).toBeTruthy()
    expect(within(setup).getByText('Models already on this computer: mistral:7b.')).toBeTruthy()
    expect(screen.getByText('Once the assistant is ready on this PC, your questions go here.')).toBeTruthy()
    expect((screen.getByRole('button', { name: 'Send' }) as HTMLButtonElement).disabled).toBe(true)

    await userEvent.click(within(setup).getByTestId('ai-download'))
    await waitFor(() => expect(callsTo(bridge, 'assistant.pullModel')).toEqual([{}]))

    const before = callsTo(bridge, 'assistant.status').length
    await userEvent.click(within(setup).getByTestId('ai-check'))
    await waitFor(() => expect(callsTo(bridge, 'assistant.status').length).toBeGreaterThan(before))

    await userEvent.click(within(setup).getByRole('button', { name: 'Choose another model in Settings' }))
    expect(useRouter.getState().location).toMatchObject({ id: 'settings', params: { section: 'assistant' } })
  })

  it('offers no download to someone who may not download a model', async () => {
    installBridge(screenTable({ 'assistant.status': () => ok({ ...NO_MODEL, canDownload: false }) }))
    renderWithApp(<AssistantScreen params={{}} />)
    const setup = await screen.findByTestId('ai-setup')
    expect(within(setup).queryByTestId('ai-download')).toBeNull()
    expect(within(setup).getByTestId('ai-check')).toBeTruthy()
  })

  it('shows the empty list and the suggestions when there is nothing yet', async () => {
    installBridge(screenTable({ 'assistant.conversations': () => ok([]) }))
    renderWithApp(<AssistantScreen params={{}} />)
    expect(await screen.findByText('Nothing yet. Each conversation is kept here so it can be read again.')).toBeTruthy()
    expect(screen.getByText('Runs on this PC with Ollama (llama3.1:8b), with your access. Nothing you ask leaves it.')).toBeTruthy()
    expect(screen.getByText('What would you like to know?')).toBeTruthy()
    for (const s of ASSISTANT_SUGGESTIONS) expect(screen.getByRole('button', { name: s })).toBeTruthy()
    expect(screen.getByLabelText('About a client (optional)')).toBeTruthy()
    expect((screen.getByRole('button', { name: 'New conversation' }) as HTMLButtonElement).disabled).toBe(true)
  })

  it('shows the problem when past conversations can’t be read, and Try again asks again', async () => {
    let fail = true
    const bridge = installBridge(screenTable({ 'assistant.conversations': () => (fail ? refuse('internal', 'The database is busy.') : ok([OVERDUE])) }))
    renderWithApp(<AssistantScreen params={{}} />)
    expect(await screen.findByText('Past conversations couldn’t be read')).toBeTruthy()
    fail = false
    await userEvent.click(screen.getByRole('button', { name: 'Try again' }))
    expect(await screen.findByText('Overdue deadlines')).toBeTruthy()
    expect(callsTo(bridge, 'assistant.conversations').length).toBe(2)
  })

  it('lists past conversations, with whose they are and the client', async () => {
    installBridge(screenTable())
    renderWithApp(<AssistantScreen params={{}} />)
    const list = await screen.findByRole('list', { name: 'Past conversations' })
    expect(within(list).getByText('Overdue deadlines')).toBeTruthy()
    expect(within(list).getByText(/2 messages · Alder Bakeries Ltd/)).toBeTruthy()
    expect(within(list).getByText(/1 message · Sam Staff/)).toBeTruthy()
    expect(screen.getByText('2 kept')).toBeTruthy()
  })

  it('sends a suggestion as a new conversation and shows the answer', async () => {
    const bridge = installBridge(
      screenTable({
        'assistant.conversations': () => ok([]),
        'assistant.chat': (req) =>
          ok({
            conversationId: 9,
            user: message({ id: 90, role: 'user', content: (req as { message: string }).message }),
            reply: message({ id: 91, role: 'assistant', content: 'Two clients: Alder Bakeries Ltd and Birch Joinery Ltd.' })
          }),
        // The new conversation is read back from the main process once it has an id.
        'assistant.conversation': () =>
          ok(detail(conversation({ id: 9, title: ASSISTANT_SUGGESTIONS[0] }), [message({ id: 90, role: 'user', content: ASSISTANT_SUGGESTIONS[0] }), message({ id: 91, role: 'assistant', content: 'Two clients: Alder Bakeries Ltd and Birch Joinery Ltd.' })]))
      })
    )
    renderWithApp(<AssistantScreen params={{}} />)
    await userEvent.click(await screen.findByRole('button', { name: ASSISTANT_SUGGESTIONS[0] }))
    await waitFor(() => expect(callsTo(bridge, 'assistant.chat')).toEqual([{ conversationId: null, message: ASSISTANT_SUGGESTIONS[0], clientId: null }]))
    expect(await screen.findByText('Two clients: Alder Bakeries Ltd and Birch Joinery Ltd.')).toBeTruthy()
    expect(screen.getAllByTestId('ai-message-user')).toHaveLength(1)
    expect(callsTo(bridge, 'assistant.conversation')).toContainEqual({ id: 9 })
  })

  it('sends a typed question with Enter, about the client named in the address', async () => {
    const bridge = installBridge(
      screenTable({
        'assistant.conversations': () => ok([]),
        'clients.get': () => ok(client()),
        'assistant.chat': () => ok({ conversationId: 9, user: message({ id: 90, role: 'user', content: 'What is due?' }), reply: message({ id: 91, role: 'assistant', content: 'The accounts, by 31 December.' }) }),
        'assistant.conversation': () =>
          ok(detail(conversation({ id: 9, title: 'What is due?', client: ALDER }), [message({ id: 90, role: 'user', content: 'What is due?' }), message({ id: 91, role: 'assistant', content: 'The accounts, by 31 December.' })]))
      })
    )
    renderWithApp(<AssistantScreen params={{ clientId: 1 }} />)
    await waitFor(() => expect(callsTo(bridge, 'clients.get')).toEqual([{ id: 1 }]))
    expect(await screen.findByText('About')).toBeTruthy()
    expect(screen.getByText('Alder Bakeries Ltd')).toBeTruthy()
    const input = screen.getByLabelText('Your question for the assistant')
    await userEvent.type(input, 'What is due?{Enter}')
    await waitFor(() => expect(callsTo(bridge, 'assistant.chat')).toEqual([{ conversationId: null, message: 'What is due?', clientId: 1 }]))
    expect(await screen.findByText('The accounts, by 31 December.')).toBeTruthy()
  })

  it('says why when the assistant can’t answer, and checks the status again', async () => {
    const bridge = installBridge(screenTable({ 'assistant.conversations': () => ok([]), 'assistant.chat': () => refuse('unavailable', 'Ollama stopped while answering.') }))
    renderWithApp(<AssistantScreen params={{}} />)
    const input = await screen.findByLabelText('Your question for the assistant')
    await userEvent.type(input, 'Anything overdue?')
    const before = callsTo(bridge, 'assistant.status').length
    await userEvent.click(screen.getByRole('button', { name: 'Send' }))
    expect((await screen.findByRole('alert')).textContent).toBe('Ollama stopped while answering.')
    await waitFor(() => expect(callsTo(bridge, 'assistant.status').length).toBeGreaterThan(before))
  })

  it('opens a past conversation, with its look-ups, and New conversation starts again', async () => {
    const bridge = installBridge(screenTable())
    renderWithApp(<AssistantScreen params={{}} />)
    await userEvent.click(await screen.findByRole('button', { name: /^Overdue deadlines/ }))
    await waitFor(() => expect(callsTo(bridge, 'assistant.conversation')).toEqual([{ id: 7 }]))
    expect(await screen.findByText('One: the VAT return for the quarter to 30 September.')).toBeTruthy()
    expect(useRouter.getState().location).toMatchObject({ id: 'assistant', params: { conversation: 7 } })
    const chat = screen.getByTestId('assistant-chat')
    expect(within(chat).getByText('Overdue deadlines')).toBeTruthy()

    const lookups = within(chat).getByRole('button', { name: 'Looked up open deadlines' })
    expect(lookups.getAttribute('aria-expanded')).toBe('false')
    await userEvent.click(lookups)
    expect(lookups.getAttribute('aria-expanded')).toBe('true')
    expect(within(chat).getByText(/"title": "VAT return"/)).toBeTruthy()

    await userEvent.click(screen.getByRole('button', { name: 'New conversation' }))
    expect(await within(screen.getByTestId('assistant-chat')).findByText('Ask the assistant')).toBeTruthy()
    expect(useRouter.getState().location).toMatchObject({ id: 'assistant', params: {} })
  })

  it('opens another person’s conversation to read, not to carry on', async () => {
    installBridge(screenTable())
    renderWithApp(<AssistantScreen params={{ conversation: 8 }} />)
    expect(await screen.findByText('Who owes us money?')).toBeTruthy()
    expect(screen.getByText(/by Sam Staff$/)).toBeTruthy()
    expect(screen.getByText('Another person’s conversation: you can read it, not carry it on. Start your own with New conversation.')).toBeTruthy()
    expect(screen.queryByLabelText('Your question for the assistant')).toBeNull()
  })

  it('shows the problem when a conversation can’t be read', async () => {
    installBridge(screenTable({ 'assistant.conversation': () => refuse('not_found', 'That conversation has gone.') }))
    renderWithApp(<AssistantScreen params={{ conversation: 7 }} />)
    expect(await screen.findByText('The conversation couldn’t be read')).toBeTruthy()
  })

  it('deletes a conversation once the person says so, and leaves it when they don’t', async () => {
    const bridge = installBridge(screenTable({ 'assistant.deleteConversation': () => ok({ deleted: true }) }))
    renderWithApp(<AssistantScreen params={{}} />)
    const remove = await screen.findByRole('button', { name: 'Delete the conversation “Overdue deadlines”' })

    await userEvent.click(remove)
    let dialog = await screen.findByRole('alertdialog')
    expect(within(dialog).getByText('“Overdue deadlines” and its answers go. Any task the assistant added stays.')).toBeTruthy()
    await userEvent.click(within(dialog).getByRole('button', { name: 'Cancel' }))
    await waitFor(() => expect(screen.queryByRole('alertdialog')).toBeNull())
    expect(callsTo(bridge, 'assistant.deleteConversation')).toEqual([])

    await userEvent.click(remove)
    dialog = await screen.findByRole('alertdialog')
    await userEvent.click(within(dialog).getByRole('button', { name: 'Delete' }))
    await waitFor(() => expect(callsTo(bridge, 'assistant.deleteConversation')).toEqual([{ id: 7 }]))
  })
})

describe('AssistantBriefing', () => {
  const BRIEFING: Briefing = { text: 'Three returns fall due in December; fees owed are down.', model: 'llama3.1:8b', context: 'Months: Dec 2026: 3 deadlines', writtenAt: '2026-11-20T09:30:00.000Z' }

  it('shows nothing until the assistant is ready on this computer', async () => {
    const bridge = installBridge({ 'assistant.status': () => ok(NO_MODEL) })
    const { container } = renderWithApp(<AssistantBriefing subject={{ kind: 'forecast' }} />)
    await waitFor(() => expect(callsTo(bridge, 'assistant.status').length).toBe(1))
    expect(screen.queryByTestId('assistant-briefing')).toBeNull()
    expect(container.textContent).toBe('')
  })

  it('writes a briefing on request, with the model and what it was given', async () => {
    const bridge = installBridge({ 'assistant.status': () => ok(status()), 'assistant.briefing': () => ok(BRIEFING) })
    renderWithApp(<AssistantBriefing subject={{ kind: 'client', clientId: 1 }} />)
    const card = await screen.findByTestId('assistant-briefing')
    expect(within(card).getByText('A short briefing on this client, written on this computer from the figures shown here.')).toBeTruthy()
    expect(within(card).getByText('It is given only the facts on this screen, never a tax reference, NI number or code.')).toBeTruthy()

    await userEvent.click(within(card).getByTestId('briefing-write'))
    await waitFor(() => expect(callsTo(bridge, 'assistant.briefing')).toEqual([{ kind: 'client', clientId: 1 }]))
    expect((await within(card).findByTestId('briefing-text')).textContent).toBe(BRIEFING.text)
    expect(within(card).getByText(/^Written by llama3\.1:8b on this computer at /)).toBeTruthy()
    expect(within(card).getByTestId('briefing-write').textContent).toContain('Write it again')

    expect(within(card).queryByText(BRIEFING.context)).toBeNull()
    await userEvent.click(within(card).getByRole('button', { name: 'What the assistant was given' }))
    expect(within(card).getByText(BRIEFING.context)).toBeTruthy()
  })

  it('names the months ahead on Forecast, and says why when the briefing can’t be written', async () => {
    const bridge = installBridge({ 'assistant.status': () => ok(status()), 'assistant.briefing': () => refuse('unavailable', 'Ollama isn’t running.') })
    renderWithApp(<AssistantBriefing subject={{ kind: 'forecast' }} />)
    const card = await screen.findByTestId('assistant-briefing')
    expect(within(card).getByText('A short briefing on the months ahead, written on this computer from the figures shown here.')).toBeTruthy()
    const before = callsTo(bridge, 'assistant.status').length
    await userEvent.click(within(card).getByTestId('briefing-write'))
    expect((await within(card).findByRole('alert')).textContent).toBe('Ollama isn’t running.')
    expect(callsTo(bridge, 'assistant.briefing')).toEqual([{ kind: 'forecast' }])
    await waitFor(() => expect(callsTo(bridge, 'assistant.status').length).toBeGreaterThan(before))
  })
})

describe('AssistantSection', () => {
  function settings(over: Partial<AssistantSettings> = {}): AssistantSettings {
    return { model: 'llama3.1:8b', defaultModel: 'llama3.1:8b', models: ['llama3.1:8b', 'mistral:7b'], running: true, canChange: true, ...over }
  }

  it('says it is checking while the status and settings are on their way', async () => {
    installBridge({ 'assistant.status': never, 'assistant.settings': never })
    renderWithApp(<AssistantSection />)
    expect(await screen.findByText('Checking the assistant…')).toBeTruthy()
  })

  it('shows the problem when the status can’t be read', async () => {
    const bridge = installBridge({ 'assistant.status': () => refuse('internal', 'No answer.'), 'assistant.settings': () => ok(settings()) })
    renderWithApp(<AssistantSection />)
    expect(await screen.findByText('The assistant couldn’t be checked')).toBeTruthy()
    const before = callsTo(bridge, 'assistant.status').length
    await userEvent.click(screen.getByRole('button', { name: 'Try again' }))
    await waitFor(() => expect(callsTo(bridge, 'assistant.status').length).toBeGreaterThan(before))
  })

  it('shows the problem when the settings can’t be read, and Try again asks again', async () => {
    let fail = true
    const bridge = installBridge({ 'assistant.status': () => ok(status()), 'assistant.settings': () => (fail ? refuse('internal', 'The database is busy.') : ok(settings())) })
    renderWithApp(<AssistantSection />)
    expect(await screen.findByText('The assistant’s settings couldn’t be read')).toBeTruthy()
    fail = false
    await userEvent.click(screen.getByRole('button', { name: 'Try again' }))
    expect(await screen.findByRole('button', { name: 'Use this model' })).toBeTruthy()
    expect(callsTo(bridge, 'assistant.settings').length).toBe(2)
  })

  it('shows Ready with the version, and saves another model from the list', async () => {
    const bridge = installBridge({ 'assistant.status': () => ok(status()), 'assistant.settings': () => ok(settings()), 'assistant.saveSettings': (req) => ok(settings({ model: (req as { model: string }).model })) })
    renderWithApp(<AssistantSection />)
    expect(await screen.findByText('Ready')).toBeTruthy()
    expect(screen.getByText('Ready. The model “llama3.1:8b” runs on this computer, and nothing you ask leaves it. Ollama 0.5.1.')).toBeTruthy()
    expect(screen.getByText(/\(the default\)/)).toBeTruthy()

    const use = screen.getByRole('button', { name: 'Use this model' }) as HTMLButtonElement
    expect(use.disabled).toBe(true)
    await userEvent.selectOptions(screen.getByLabelText('Model'), 'mistral:7b')
    expect(use.disabled).toBe(false)
    await userEvent.click(use)
    await waitFor(() => expect(callsTo(bridge, 'assistant.saveSettings')).toEqual([{ model: 'mistral:7b' }]))
  })

  it('takes another model by name, and holds back a name Ollama wouldn’t know', async () => {
    const bridge = installBridge({ 'assistant.status': () => ok(status()), 'assistant.settings': () => ok(settings()), 'assistant.saveSettings': (req) => ok(settings({ model: (req as { model: string }).model })) })
    renderWithApp(<AssistantSection />)
    await userEvent.selectOptions(await screen.findByLabelText('Model'), '__custom__')
    const name = screen.getByLabelText('Model name')
    await userEvent.type(name, 'not a model!')
    expect(await screen.findByText('Names look like “llama3.1:8b” or “mistral:7b”.')).toBeTruthy()
    const use = screen.getByRole('button', { name: 'Use this model' }) as HTMLButtonElement
    expect(use.disabled).toBe(true)

    await userEvent.clear(name)
    await userEvent.type(name, 'qwen2.5:7b')
    expect(use.disabled).toBe(false)
    await userEvent.click(use)
    await waitFor(() => expect(callsTo(bridge, 'assistant.saveSettings')).toEqual([{ model: 'qwen2.5:7b' }]))
  })

  it('tells someone who may not change the model which one is used', async () => {
    installBridge({ 'assistant.status': () => ok(status()), 'assistant.settings': () => ok(settings({ canChange: false, model: 'mistral:7b' })) })
    renderWithApp(<AssistantSection />)
    expect(await screen.findByText(/A partner or manager chooses the model\./)).toBeTruthy()
    expect(screen.queryByRole('button', { name: 'Use this model' })).toBeNull()
    expect(screen.queryByLabelText('Model')).toBeNull()
  })

  it('shows the set-up steps when Ollama isn’t running, and the way to the assistant', async () => {
    const bridge = installBridge({
      'assistant.status': () => ok(status({ state: 'not_running', models: [], version: null, steps: ['Start Ollama from the Start menu.'] })),
      'assistant.settings': () => ok(settings({ running: false, models: [] }))
    })
    renderWithApp(<AssistantSection />)
    expect(await screen.findByText('Ollama not running')).toBeTruthy()
    const setup = screen.getByTestId('ai-setup')
    expect(within(setup).getByText('Start Ollama from the Start menu.')).toBeTruthy()
    expect(within(setup).queryByTestId('ai-download')).toBeNull()
    expect(screen.getByText('Ollama isn’t running, so the models on this PC can’t be listed.')).toBeTruthy()

    const before = callsTo(bridge, 'assistant.status').length
    await userEvent.click(within(setup).getByTestId('ai-check'))
    await waitFor(() => expect(callsTo(bridge, 'assistant.status').length).toBeGreaterThan(before))

    await userEvent.click(screen.getByRole('button', { name: 'Open the assistant' }))
    expect(useRouter.getState().location.id).toBe('assistant')
  })
})

describe('AssistantSection: a larger model on a Mac with plenty of memory (P9.76j)', () => {
  function settings(over: Partial<AssistantSettings> = {}): AssistantSettings {
    return { model: 'llama3.1:8b', defaultModel: 'llama3.1:8b', models: ['llama3.1:8b', 'mistral:7b'], running: true, canChange: true, ...over }
  }

  it('suggests a larger model by name under the model field, as advice, and chooses or downloads nothing', async () => {
    const bridge = installBridge({ 'assistant.status': () => ok(status()), 'assistant.settings': () => ok(settings({ macMemoryGb: 36 })) })
    renderWithApp(<AssistantSection />)
    const advice = await screen.findByTestId('assistant-larger-model')
    expect(advice.textContent).toBe(
      'This Mac has 36 GB of memory, enough for a larger model such as qwen2.5:32b (about 20 GB), which gives fuller answers but answers more slowly. Every PC in the practice uses the model chosen here, so choose it only if each one has the memory. Nothing is downloaded until someone asks.'
    )
    // It comes after the model field and before Use this model.
    const field = screen.getByLabelText('Model')
    const use = screen.getByRole('button', { name: 'Use this model' }) as HTMLButtonElement
    expect(field.compareDocumentPosition(advice) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
    expect(advice.compareDocumentPosition(use) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
    // Advice only: the practice's model stays as it is, and nothing is saved or downloaded.
    expect((field as HTMLSelectElement).value).toBe('llama3.1:8b')
    expect(use.disabled).toBe(true)
    expect(within(advice).queryAllByRole('button')).toHaveLength(0)
    expect(callsTo(bridge, 'assistant.saveSettings')).toEqual([])
    expect(callsTo(bridge, 'assistant.pullModel')).toEqual([])
  })

  it('says nothing at 32 GB or less, when the larger model is already in use, or to someone who may not choose', async () => {
    installBridge({ 'assistant.status': () => ok(status()), 'assistant.settings': () => ok(settings({ macMemoryGb: 32 })) })
    const { unmount } = renderWithApp(<AssistantSection />)
    await screen.findByRole('button', { name: 'Use this model' })
    expect(screen.queryByTestId('assistant-larger-model')).toBeNull()
    unmount()

    installBridge({ 'assistant.status': () => ok(status()), 'assistant.settings': () => ok(settings({ macMemoryGb: 64, model: 'qwen2.5:32b', models: ['qwen2.5:32b'] })) })
    const second = renderWithApp(<AssistantSection />)
    await screen.findByRole('button', { name: 'Use this model' })
    expect(screen.queryByTestId('assistant-larger-model')).toBeNull()
    second.unmount()

    installBridge({ 'assistant.status': () => ok(status()), 'assistant.settings': () => ok(settings({ macMemoryGb: 64, canChange: false })) })
    renderWithApp(<AssistantSection />)
    await screen.findByText(/A partner or manager chooses the model\./)
    expect(screen.queryByTestId('assistant-larger-model')).toBeNull()
  })

  it('Windows proof: without macMemoryGb nothing is drawn', async () => {
    installBridge({ 'assistant.status': () => ok(status()), 'assistant.settings': () => ok(settings()) })
    renderWithApp(<AssistantSection />)
    await screen.findByRole('button', { name: 'Use this model' })
    expect(screen.queryByTestId('assistant-larger-model')).toBeNull()
    expect(screen.queryByText(/GB of memory/)).toBeNull()
    expect(screen.queryByText(/qwen2\.5:32b/)).toBeNull()
  })
})
