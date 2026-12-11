/**
 * What the assistant is given and can do (assistant/context.ts, tools.ts,
 * chat.ts) and its channels: a client's file for a briefing with every
 * reference withheld, the months ahead from the shared lists, look-ups with
 * exactly the person's access, adding a task through the work domain's own
 * rules (refused while read-only), the conversation loop with at most three
 * look-ups, and conversations kept for their owner. The model is played by a
 * function here; Ollama's own behaviour is tested in ollama.test.ts.
 *
 * The three channels the screen's list and its download card use (R-13):
 * `assistant.conversation` and `assistant.deleteConversation` for the owner,
 * for a manager or partner and for anyone else, and `assistant.cancelPull`
 * against a stand-in Ollama whose download never finishes by itself.
 *
 * `assistant.settings` on a Mac names the Mac's memory (P9.76i), and on
 * Windows answers exactly as before.
 */
import { createServer, type Server } from 'node:http'
import { totalmem } from 'node:os'
import type { AddressInfo } from 'node:net'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { AiPullProgress, AssistantSettings } from '@shared/contracts/integrations'
import { chat, listConversations, readConversation, deleteConversation } from '@main/integrations/assistant/chat'
import { clientContext, forecastContext } from '@main/integrations/assistant/context'
import { ollamaAddress, setOllamaAddress } from '@main/integrations/assistant/ollama'
import { withholdIdentifiers, WITHHELD } from '@main/integrations/assistant/redact'
import { executeTool, resolveClient, toolSummary } from '@main/integrations/assistant/tools'
import { createMemoryLogger } from '@main/app/logger'
import { holdCount, holdNames } from '@main/db/gate'
import { tapEvents } from '@main/events'
import { DOWNLOAD_HOLD, macMemoryGb, stopAssistantDownloads, withMacMemory } from '@main/ipc/integrations'
import { addDays } from '@shared/domain/dates'
import { manager, NOW, partner, practice, staff, TODAY, type Practice } from './helpers'

async function setUp(): Promise<Practice & { alpha: number; beta: number }> {
  const p = practice()
  const alpha = await p.client('Alpha Trading Ltd', { companyNumber: '01234567', assignedToId: staff.id, utr: '1234567890', vatNumber: 'GB123456789', yearEnd: { month: 3, day: 31 }, engagementLetterOn: '2025-01-10', notes: 'Confirmed UTR 12345 67890 and PAYE 123/AB456 on the call; nothing outstanding.' })
  const beta = await p.client('Beta Ltd', { companyNumber: '07654321' })
  await p.ok('partner', 'clients.saveService', { values: { clientId: alpha, service: 'accounts', frequency: 'annual', feePence: 120000 } } as never).catch(() => undefined)
  await p.ok('staff', 'tasks.save', { values: { title: 'Chase bank statements', clientId: alpha, dueDate: addDays(TODAY, 3), priority: 'high' } } as never).catch(() => undefined)
  return { ...p, alpha, beta }
}

const noRefusal = (): string | null => null
const log = createMemoryLogger()

describe('withholding identifiers', () => {
  it('takes out references however they are spaced, and leaves dates, money and company numbers alone', () => {
    expect(withholdIdentifiers('NI QQ 12 34 56 C and qq123456c', [])).toBe(`NI ${WITHHELD} and ${WITHHELD}`)
    expect(withholdIdentifiers('UTR 1234567890K, 12345 67890', [])).toBe(`UTR ${WITHHELD}, ${WITHHELD}`)
    expect(withholdIdentifiers('code A1 B2 C3 here', ['A1B2C3'])).toBe(`code ${WITHHELD} here`)
    const plain = 'Due 2026-11-09; owed £1,234.56; company OC123456 and 01234567; phone 07700 900104; score 17 of 100.'
    expect(withholdIdentifiers(plain, [])).toBe(plain)
  })
})

describe('a client’s file for the assistant', () => {
  it('has what a briefing needs, and nothing secret', async () => {
    const p = await setUp()
    const text = clientContext(p.db, partner, p.alpha, NOW)
    expect(text).toContain('Client: Alpha Trading Ltd (')
    expect(text).toContain('company, status Active, looked after by Sam Staff.')
    expect(text).toContain('Company 01234567, year end 31 March.')
    expect(text).toContain('Engagement letter: signed 10 Jan 2025.')
    expect(text).toContain('DEADLINES')
    expect(text).toContain('MONEY')
    expect(text).toContain('No invoices recorded.')
    expect(text).toContain('No AML check recorded.')
    expect(text).toContain('NOTES')
    expect(text).toContain(`Confirmed UTR ${WITHHELD} and PAYE ${WITHHELD} on the call; nothing outstanding.`)
    for (const secret of ['1234567890', '12345 67890', '123/AB456', 'GB123456789']) expect([secret, text.includes(secret)]).toEqual([secret, false])
    expect(text).toContain('Today is 27 Oct 2026.')
  })

  it('keeps staff to their own clients', async () => {
    const p = await setUp()
    expect(() => clientContext(p.db, staff, p.beta, NOW)).toThrow(/isn’t assigned to you/)
    expect(() => clientContext(p.db, partner, 999, NOW)).toThrow(/no longer exists/)
  })

  it('describes the months ahead from the shared lists', async () => {
    const p = await setUp()
    const text = forecastContext(p.db, manager, NOW)
    expect(text).toContain('Forecast for the whole practice, made on 27 Oct 2026')
    expect(text).toContain('DEADLINES')
    expect(text).toContain('FEES')
    expect(text).toContain('MONEY')
    expect(text).toContain('AML')
    expect(text).toMatch(/current clients?: 0 reviews? overdue/)
    expect(forecastContext(p.db, staff, NOW)).toContain('Forecast for my clients')
  })
})

describe('the assistant’s look-ups', () => {
  it('find clients by code, id or name, with the person’s own access', async () => {
    const p = await setUp()
    const code = (p.db.prepare('SELECT code FROM clients WHERE id = ?').get(p.alpha) as { code: string }).code
    expect(resolveClient(p.db, staff, code.toLowerCase())).toMatchObject({ id: p.alpha })
    expect(resolveClient(p.db, staff, String(p.alpha))).toMatchObject({ id: p.alpha })
    expect(resolveClient(p.db, partner, 'alpha trading')).toMatchObject({ id: p.alpha })
    // Staff search only their own clients, so another's is simply not found; by id, the refusal says why.
    expect(() => resolveClient(p.db, staff, 'Beta')).toThrow(/No client matches/)
    expect(() => resolveClient(p.db, staff, String(p.beta))).toThrow(/isn’t assigned to you/)
    expect(() => resolveClient(p.db, partner, 'Nobody Like This')).toThrow(/No client matches/)
    expect(() => resolveClient(p.db, partner, '')).toThrow(/Say which client/)
  })

  it('answer from the same lists the screens use, withholding references, and add a task through the work domain', async () => {
    const p = await setUp()
    const found = executeTool(p.db, staff, 'search_clients', { query: 'alpha' }, NOW, noRefusal) as Array<{ name: string }>
    expect(found.map((c) => c.name)).toEqual(['Alpha Trading Ltd'])
    const client = executeTool(p.db, staff, 'get_client', { client: String(p.alpha) }, NOW, noRefusal) as Record<string, unknown>
    expect(client).toMatchObject({ name: 'Alpha Trading Ltd', company_number: '01234567', year_end: '31/3', looked_after_by: 'Sam Staff' })
    expect(JSON.stringify(client)).not.toContain('1234567890')
    expect(JSON.stringify(client)).not.toContain('GB123456789')
    expect(client.notes).toContain(WITHHELD)
    expect(executeTool(p.db, staff, 'get_deadlines', { days: 60 }, NOW, noRefusal)).toEqual(expect.any(Array))
    expect(executeTool(p.db, staff, 'get_tasks', {}, NOW, noRefusal)).toEqual(expect.any(Array))
    expect(executeTool(p.db, partner, 'count_clients_by_type', {}, NOW, noRefusal)).toEqual([{ type: 'Limited company', clients: 2 }])
    expect(executeTool(p.db, partner, 'get_money', {}, NOW, noRefusal)).toMatchObject({ owed: '£0.00', clients_owing: 0 })
    expect(executeTool(p.db, staff, 'get_aml', { client: 'Alpha Trading' }, NOW, noRefusal)).toMatchObject({ checks_on_file: 0 })
    expect(executeTool(p.db, partner, 'get_firm', {}, NOW, noRefusal)).toEqual({ firm: 'Test Practice LLP', today: TODAY })
    expect(executeTool(p.db, partner, 'no_such_tool', {}, NOW, noRefusal)).toEqual({ error: 'There is no tool called “no_such_tool”. Use one from the list.' })

    // A task is added through the work domain's own rules, and audited there.
    const before = p.ipc.auditCount()
    const created = executeTool(p.db, staff, 'create_task', { title: 'Ring about the VAT return', client: String(p.alpha), due_date: '2026-11-03', priority: 'medium' }, NOW, noRefusal) as { created: boolean; id: number }
    expect(created.created).toBe(true)
    expect(p.ipc.auditCount()).toBeGreaterThan(before)
    expect(p.db.prepare('SELECT title, priority, due_date FROM tasks WHERE id = ?').get(created.id)).toEqual({ title: 'Ring about the VAT return', priority: 'normal', due_date: '2026-11-03' })
    expect(executeTool(p.db, staff, 'create_task', { title: 'X' }, NOW, () => 'The app is read-only.')).toEqual({ error: 'The app is read-only.' })
    expect(executeTool(p.db, staff, 'create_task', { title: 'X', due_date: 'tomorrow' }, NOW, noRefusal)).toEqual({ error: 'The due date must be YYYY-MM-DD.' })
    expect(toolSummary('create_task', { title: 'Ring about the VAT return', client: 'CL0001' })).toBe('Added the task “Ring about the VAT return” for CL0001')
  })
})

describe('free text the assistant reads', () => {
  // Staff type references into titles; the assistant must never be given them, from any look-up or briefing.
  async function withReferencesTyped(): Promise<Practice & { alpha: number; beta: number }> {
    const p = await setUp()
    await p.ok('staff', 'tasks.save', { values: { title: 'Chase Jane Smith re SA – UTR 1234 567 890, NI QQ123456C', clientId: p.alpha, dueDate: addDays(TODAY, 2) } } as never)
    p.db
      .prepare("INSERT INTO deadlines (client_id, kind, period_end, title, due_date, basis, origin, assignee_id) VALUES (?, 'other', ?, 'Pay HMRC 1234567890K', ?, 'A made-up deadline for a test.', 'imported', ?)")
      .run(p.alpha, addDays(TODAY, -40), addDays(TODAY, -5), staff.id)
    return p
  }
  const leaks = (text: string): string[] => ['1234 567 890', 'QQ123456C', '1234567890'].filter((s) => text.includes(s))

  it('withholds references typed into task and deadline titles from every look-up', async () => {
    const p = await withReferencesTyped()
    const tasks = JSON.stringify(executeTool(p.db, staff, 'get_tasks', {}, NOW, noRefusal))
    expect(tasks).toContain('Chase Jane Smith re SA')
    expect(tasks).toContain(WITHHELD)
    expect(leaks(tasks)).toEqual([])
    const deadlines = JSON.stringify(executeTool(p.db, staff, 'get_deadlines', { days: 60 }, NOW, noRefusal))
    expect(deadlines).toContain('Pay HMRC')
    expect(leaks(deadlines)).toEqual([])
    const overdue = JSON.stringify(executeTool(p.db, partner, 'get_overdue_clients', {}, NOW, noRefusal))
    expect(overdue).toContain('Pay HMRC')
    expect(leaks(overdue)).toEqual([])
  })

  it('withholds them from the forecast briefing', async () => {
    const p = await withReferencesTyped()
    const text = forecastContext(p.db, manager, NOW)
    expect(text).toContain('Pay HMRC')
    expect(leaks(text)).toEqual([])
  })

  it('withholds them from what the model is sent in a conversation, and from the look-ups kept with the answer', async () => {
    const p = await withReferencesTyped()
    const prompts: string[] = []
    const model = async (_m: string, prompt: string): Promise<string> => {
      prompts.push(prompt)
      return prompts.length === 1 ? '{"tool": "get_tasks", "args": {}}' : 'One task is open.'
    }
    const r = await chat(p.db, staff, { message: 'What tasks are open?' }, 'm', { generate: model, writeRefusal: noRefusal, now: () => NOW, log })
    expect(prompts[1]).toContain('Chase Jane Smith re SA')
    expect(leaks(prompts[1])).toEqual([])
    expect(leaks(JSON.stringify(r.reply.toolCalls))).toEqual([])
  })
})

describe('a conversation', () => {
  it('answers with up to three look-ups, keeps both messages, and shows the look-ups it made', async () => {
    const p = await setUp()
    const prompts: string[] = []
    const model = async (_m: string, prompt: string): Promise<string> => {
      prompts.push(prompt)
      if (prompts.length === 1) return 'Let me check.\n{"tool": "get_overdue_clients", "args": {}}'
      if (prompts.length === 2) return '{"tool": "get_firm"}'
      return 'Nothing is overdue at Test Practice LLP.'
    }
    const r = await chat(p.db, staff, { message: 'Who is overdue?' }, 'llama3.1:8b', { generate: model, writeRefusal: noRefusal, now: () => NOW, log })
    expect(r.reply.content).toBe('Nothing is overdue at Test Practice LLP.')
    expect(r.reply.toolCalls?.map((c) => c.summary)).toEqual(['Looked up clients with overdue deadlines', 'Read the practice’s details'])
    expect(prompts[0]).toContain('You are talking to Sam Staff, a member of staff')
    expect(prompts[1]).toContain('Tool result for get_overdue_clients')
    expect(prompts[2]).toContain('Tool result for get_firm')
    const list = listConversations(p.db, staff)
    expect(list).toMatchObject([{ id: r.conversationId, title: 'Who is overdue?', messages: 2, mine: true }])
    expect(readConversation(p.db, staff, { id: r.conversationId }).items.map((m) => m.role)).toEqual(['user', 'assistant'])

    // The conversation carries on with its history, and a client for context.
    const again = await chat(p.db, staff, { conversationId: r.conversationId, message: 'And this client?', clientId: p.alpha }, 'llama3.1:8b', { generate: async (_m, prompt) => (prompt.includes('The conversation so far') && prompt.includes('Alpha Trading Ltd') ? 'All fine.' : 'lost'), writeRefusal: noRefusal, now: () => NOW, log })
    expect(again.reply.content).toBe('All fine.')
    expect(listConversations(p.db, staff)[0]).toMatchObject({ messages: 4, client: { id: p.alpha } })
  })

  it('leaves the client out of a conversation carried on by someone who has lost it', async () => {
    const p = await setUp()
    const prompts: string[] = []
    const model = async (_m: string, prompt: string): Promise<string> => {
      prompts.push(prompt)
      return 'ok'
    }
    const deps = { generate: model, writeRefusal: noRefusal, now: () => NOW, log }
    const first = await chat(p.db, staff, { message: 'How is this one?', clientId: p.alpha }, 'm', deps)
    // Still theirs: the stored client is in the prompt without being sent again.
    await chat(p.db, staff, { conversationId: first.conversationId, message: 'And now?' }, 'm', deps)
    expect(prompts[1]).toContain('The person is looking at the client Alpha Trading Ltd')
    // Reassigned: their own conversation still works, without the client line.
    p.db.prepare('UPDATE clients SET assigned_to = ? WHERE id = ?').run(manager.id, p.alpha)
    const after = await chat(p.db, staff, { conversationId: first.conversationId, message: 'Anything else?' }, 'm', deps)
    expect(after.reply.content).toBe('ok')
    expect(prompts[2]).toContain('The conversation so far')
    expect(prompts[2]).not.toContain('The person is looking at the client')
    expect(prompts[2]).not.toContain('Alpha Trading Ltd')
    // Someone who sees every client gets the line as before.
    const theirs = await chat(p.db, manager, { message: 'This one', clientId: p.alpha }, 'm', deps)
    await chat(p.db, manager, { conversationId: theirs.conversationId, message: 'Again' }, 'm', deps)
    expect(prompts[4]).toContain('The person is looking at the client Alpha Trading Ltd')
  })

  it('stops after three look-ups, turns a model failure into a plain refusal, and refuses an empty or over-long question', async () => {
    const p = await setUp()
    const looping = async (): Promise<string> => '{"tool": "get_firm"} '
    const r = await chat(p.db, partner, { message: 'Loop' }, 'm', { generate: looping, writeRefusal: noRefusal, now: () => NOW, log })
    expect(r.reply.toolCalls).toHaveLength(3)
    expect(r.reply.content).toMatch(/within three look-ups/)
    await expect(chat(p.db, partner, { message: '   ' }, 'm', { generate: looping, writeRefusal: noRefusal, now: () => NOW, log })).rejects.toThrow('Type a question first.')
    await expect(chat(p.db, partner, { message: 'x'.repeat(8001) }, 'm', { generate: looping, writeRefusal: noRefusal, now: () => NOW, log })).rejects.toThrow(/too long/)
    // A tool that fails leaves a plain error for the model, and nothing is changed.
    const r2 = await chat(p.db, staff, { message: 'Beta?' }, 'm', { generate: async (_m, prompt) => (prompt.includes('Tool result') ? 'Not yours.' : `{"tool": "get_client", "args": {"client": "${p.beta}"}}`), writeRefusal: noRefusal, now: () => NOW, log })
    expect(r2.reply.toolCalls?.[0].result).toEqual({ error: 'That client isn’t assigned to you. Ask a manager or a partner if you need to work on it.' })
  })

  it('keeps each conversation its owner’s; partners and managers read every one, nobody carries on another’s', async () => {
    const p = await setUp()
    const theirs = await chat(p.db, staff, { message: 'Mine' }, 'm', { generate: async () => 'ok', writeRefusal: noRefusal, now: () => NOW, log })
    const ours = await chat(p.db, manager, { message: 'Ours' }, 'm', { generate: async () => 'ok', writeRefusal: noRefusal, now: () => NOW, log })
    expect(listConversations(p.db, staff).map((c) => c.title)).toEqual(['Mine'])
    expect(listConversations(p.db, partner).map((c) => [c.title, c.mine])).toEqual([
      ['Ours', false],
      ['Mine', false]
    ])
    expect(() => readConversation(p.db, staff, { id: ours.conversationId })).toThrow(/isn’t yours/)
    await expect(chat(p.db, partner, { conversationId: theirs.conversationId, message: 'Hijack' }, 'm', { generate: async () => 'ok', writeRefusal: noRefusal, now: () => NOW, log })).rejects.toThrow(/Only its owner/)
    expect(deleteConversation(p.db, partner, { id: theirs.conversationId })).toEqual({ deleted: true })
    expect(listConversations(p.db, staff)).toEqual([])
  })

  it('is reached through its channels, with the briefing refused plainly when Ollama isn’t there', async () => {
    const p = await setUp()
    expect(await p.ok('staff', 'assistant.conversations', undefined)).toEqual([])
    const status = await p.ok('staff', 'assistant.status', undefined)
    expect(['not_installed', 'not_running', 'no_model', 'ready']).toContain(status.state)
    expect(status.canDownload).toBe(false)
    expect((await p.ok('manager', 'assistant.status', undefined)).canDownload).toBe(true)
    expect(await p.refused('staff', 'assistant.pullModel', {})).toMatchObject({ code: 'forbidden' })
    expect(await p.refused('manager', 'assistant.pullModel', { model: 'not a model' })).toMatchObject({ code: 'invalid', field: 'model' })
    expect(await p.refused('staff', 'assistant.briefing', { kind: 'nonsense' } as never)).toMatchObject({ code: 'invalid' })
    expect(await p.refused('staff', 'assistant.briefing', { kind: 'client', clientId: p.beta })).toMatchObject({ code: 'forbidden' })
    // The Forecast is a manager's screen, so staff are refused its briefing before any forecast is read (P1.51b).
    expect(await p.refused('staff', 'assistant.briefing', { kind: 'forecast' })).toMatchObject({ code: 'forbidden', message: 'Only a manager or a partner can see the Forecast.' })
    const settings = await p.ok('manager', 'assistant.saveSettings', { model: 'phi3' })
    expect(settings.model).toBe('phi3')
    expect(await p.refused('staff', 'assistant.saveSettings', { model: 'phi3' })).toMatchObject({ code: 'forbidden' })
    expect(await p.refused('staff', 'assistant.chat', { message: '' })).toMatchObject({ code: 'invalid', field: 'message' })
  })
})

describe('past conversations, through their channels', () => {
  const deps = { generate: async (): Promise<string> => 'Nothing is overdue.', writeRefusal: noRefusal, now: () => NOW, log }
  const stored = (p: Practice, id: number): { conversations: number; messages: number } => ({
    conversations: (p.db.prepare('SELECT count(*) AS n FROM assistant_conversations WHERE id = ?').get(id) as { n: number }).n,
    messages: (p.db.prepare('SELECT count(*) AS n FROM assistant_messages WHERE conversation_id = ?').get(id) as { n: number }).n
  })

  it('reads one for its owner and for a manager or partner, and refuses anyone else', async () => {
    const p = await setUp()
    const sams = (await chat(p.db, staff, { message: 'Who is overdue?', clientId: p.alpha }, 'llama3.1:8b', deps)).conversationId
    const morgans = (await chat(p.db, manager, { message: 'What is owed?' }, 'llama3.1:8b', deps)).conversationId

    const own = await p.ok('staff', 'assistant.conversation', { id: sams })
    expect(own).toMatchObject({ id: sams, title: 'Who is overdue?', owner: { id: staff.id, name: 'Sam Staff' }, mine: true, messages: 2, client: { id: p.alpha, name: 'Alpha Trading Ltd' } })
    expect(own.startedAt).toBe(NOW.toISOString())
    expect(own.items.map((m) => [m.role, m.content, m.model, m.toolCalls])).toEqual([
      ['user', 'Who is overdue?', null, null],
      ['assistant', 'Nothing is overdue.', 'llama3.1:8b', null]
    ])
    // A manager or a partner reads anyone's, and is told it isn't their own.
    for (const role of ['manager', 'partner'] as const) {
      const read = await p.ok(role, 'assistant.conversation', { id: sams })
      expect([role, read.mine, read.owner.name, read.items.map((m) => m.content)]).toEqual([role, false, 'Sam Staff', ['Who is overdue?', 'Nothing is overdue.']])
    }

    // A member of staff is refused another person's, one that is gone, and a call that names none; signed out, everything.
    expect(await p.refused('staff', 'assistant.conversation', { id: morgans })).toEqual({ code: 'forbidden', message: 'That conversation isn’t yours.' })
    expect(await p.refused('staff', 'assistant.conversation', { id: 999 })).toEqual({ code: 'not_found', message: 'That conversation no longer exists.' })
    expect(await p.refused('staff', 'assistant.conversation', {} as never)).toMatchObject({ code: 'invalid', field: 'id' })
    p.ipc.signOut()
    expect(await p.ipc.call('assistant.conversation', { id: sams })).toMatchObject({ ok: false, error: { code: 'unauthenticated' } })
  })

  it('deletes one with its messages and no audit entry, and refuses a member of staff another person’s', async () => {
    const p = await setUp()
    const sams = (await chat(p.db, staff, { message: 'Who is overdue?' }, 'm', deps)).conversationId
    const second = (await chat(p.db, staff, { message: 'And next month?' }, 'm', deps)).conversationId
    const morgans = (await chat(p.db, manager, { message: 'What is owed?' }, 'm', deps)).conversationId
    const audited = p.ipc.auditCount()

    // Another person's: refused, and it stays as it was.
    expect(await p.refused('staff', 'assistant.deleteConversation', { id: morgans })).toEqual({ code: 'forbidden', message: 'That conversation isn’t yours.' })
    expect(stored(p, morgans)).toEqual({ conversations: 1, messages: 2 })

    // Their own: gone with its messages, and only it.
    expect(await p.ok('staff', 'assistant.deleteConversation', { id: sams })).toEqual({ deleted: true })
    expect(stored(p, sams)).toEqual({ conversations: 0, messages: 0 })
    expect(stored(p, second)).toEqual({ conversations: 1, messages: 2 })
    expect((await p.ok('staff', 'assistant.conversations', undefined)).map((c) => c.id)).toEqual([second])
    expect(await p.refused('staff', 'assistant.conversation', { id: sams })).toMatchObject({ code: 'not_found' })
    expect(await p.refused('staff', 'assistant.deleteConversation', { id: sams })).toEqual({ code: 'not_found', message: 'That conversation no longer exists.' })
    expect(await p.refused('staff', 'assistant.deleteConversation', { id: 0 })).toMatchObject({ code: 'invalid', field: 'id' })

    // A manager or a partner may delete anyone's, as they may read it.
    expect(await p.ok('manager', 'assistant.deleteConversation', { id: second })).toEqual({ deleted: true })
    expect(await p.ok('partner', 'assistant.deleteConversation', { id: morgans })).toEqual({ deleted: true })
    expect(await p.ok('partner', 'assistant.conversations', undefined)).toEqual([])
    // They are the person's own notes, so deleting one is kept out of the audit log (`audited: false`).
    expect(p.ipc.auditCount()).toBe(audited)
  })

  it('deletes nothing while the app is read-only', async () => {
    const p = practice({ readOnly: true })
    const sams = (await chat(p.db, staff, { message: 'Who is overdue?' }, 'm', deps)).conversationId
    expect(await p.refused('staff', 'assistant.deleteConversation', { id: sams })).toMatchObject({ code: 'read_only' })
    expect(stored(p, sams)).toEqual({ conversations: 1, messages: 2 })
    // Reading is still allowed.
    expect((await p.ok('staff', 'assistant.conversation', { id: sams })).items).toHaveLength(2)
  })
})

describe('cancelling a model download', () => {
  const original = ollamaAddress()
  let server: Server | null = null
  let stopTap: (() => void) | null = null

  /** A stand-in Ollama whose download sends one line of progress and then waits: only a cancel ends it. */
  async function standInOllama(): Promise<{ cutOff: () => number }> {
    let cutOff = 0
    server = createServer((req, res) => {
      req.resume()
      if (req.url === '/api/version') return void res.end(JSON.stringify({ version: '0.5.7' }))
      if (req.url === '/api/tags') return void res.end(JSON.stringify({ models: [] }))
      if (req.url !== '/api/pull') return void res.writeHead(404).end('{}')
      res.on('close', () => void (cutOff += 1))
      res.write(`${JSON.stringify({ status: 'pulling abc', total: 1000, completed: 10 })}\n`)
    })
    await new Promise<void>((r) => server!.listen(0, '127.0.0.1', () => r()))
    setOllamaAddress('127.0.0.1', (server.address() as AddressInfo).port)
    return { cutOff: () => cutOff }
  }

  afterEach(async () => {
    stopTap?.()
    stopTap = null
    // A download a failed test left running is stopped, as it is when the app quits.
    stopAssistantDownloads()
    setOllamaAddress(original.host, original.port)
    if (server) {
      server.closeAllConnections()
      await new Promise<void>((r) => server!.close(() => r()))
    }
    server = null
  })

  it('stops it for a manager or a partner and says which model it was; staff are refused and it carries on', async () => {
    const p = await setUp()
    const model = 'llama3.1:8b'
    // Nothing is downloading: there is nothing to cancel, and the answer says so.
    expect(await p.ok('manager', 'assistant.cancelPull', undefined)).toEqual({ cancelled: null })

    const ollama = await standInOllama()
    const progress: AiPullProgress[] = []
    stopTap = tapEvents((event, payload) => {
      if (event === 'assistant.pullProgressed') progress.push(payload as AiPullProgress)
    })
    expect(await p.ok('manager', 'assistant.pullModel', { model })).toEqual({ started: true, model })
    await vi.waitFor(() => expect(progress.map((x) => x.status)).toContain('pulling abc'))
    expect((await p.ok('staff', 'assistant.status', undefined)).pulling).toEqual({ model, status: 'pulling abc', completed: 10, total: 1000, done: false, error: null })

    // A member of staff can't cancel it, and it is still downloading afterwards.
    expect(await p.refused('staff', 'assistant.cancelPull', undefined)).toEqual({ code: 'forbidden', message: 'Only a manager or a partner can cancel a download.' })
    expect(holdNames()).toEqual([DOWNLOAD_HOLD])
    expect(ollama.cutOff()).toBe(0)
    expect(progress.some((x) => x.done)).toBe(false)

    // A partner cancels the download a manager started.
    expect(await p.ok('partner', 'assistant.cancelPull', undefined)).toEqual({ cancelled: model })
    await vi.waitFor(() => expect(holdCount()).toBe(0))
    expect(progress.at(-1)).toEqual({ model, status: 'Cancelled', completed: 10, total: 1000, done: true, error: null })
    expect(progress.filter((x) => x.done)).toHaveLength(1)
    await vi.waitFor(() => expect(ollama.cutOff()).toBe(1))
    expect((await p.ok('manager', 'assistant.status', undefined)).pulling).toBeNull()
    // Only a finished download is recorded.
    expect(p.audit('assistant.download')).toEqual([])
    expect(await p.ok('manager', 'assistant.cancelPull', undefined)).toEqual({ cancelled: null })
  })
})

describe('the Mac’s memory in the assistant’s settings (P9.76i)', () => {
  const GB = 2 ** 30
  const original = ollamaAddress()
  let closedPort = 0

  /** Runs `fn` with process.platform reading as `platform`. */
  async function onPlatform<T>(platform: NodeJS.Platform, fn: () => Promise<T>): Promise<T> {
    const real = Object.getOwnPropertyDescriptor(process, 'platform') as PropertyDescriptor
    Object.defineProperty(process, 'platform', { ...real, value: platform })
    try {
      return await fn()
    } finally {
      Object.defineProperty(process, 'platform', real)
    }
  }

  afterEach(() => {
    setOllamaAddress(original.host, original.port)
  })

  /** Ollama at a port nothing listens on, so the settings say it isn't running and nothing else on this computer is asked. */
  async function noOllama(): Promise<void> {
    const server = createServer()
    await new Promise<void>((r) => server.listen(0, '127.0.0.1', () => r()))
    closedPort = (server.address() as AddressInfo).port
    await new Promise<void>((r) => server.close(() => r()))
    setOllamaAddress('127.0.0.1', closedPort)
  }

  it('reads the memory on a Mac only, in whole GB as the Mac is sold', () => {
    expect(macMemoryGb('darwin', () => 36 * GB)).toBe(36)
    expect(macMemoryGb('darwin', () => 128 * GB)).toBe(128)
    expect(macMemoryGb('darwin', () => 16 * GB - 300 * 2 ** 20)).toBe(16)
    expect(macMemoryGb('darwin', () => 24.4 * GB)).toBe(24)
    const memory = vi.fn(() => 36 * GB)
    for (const platform of ['win32', 'linux'] as const) expect(macMemoryGb(platform, memory)).toBeUndefined()
    expect(memory).not.toHaveBeenCalled()
  })

  it('adds macMemoryGb to the answer on a Mac, and gives the very answer back anywhere else', () => {
    const settings: AssistantSettings = { model: 'llama3.1:8b', defaultModel: 'llama3.1:8b', models: ['llama3.1:8b'], running: true, canChange: true }
    expect(withMacMemory(settings, 'darwin', () => 64 * GB)).toEqual({ ...settings, macMemoryGb: 64 })
    expect(Object.keys(withMacMemory(settings, 'darwin', () => 64 * GB))).toEqual(['model', 'defaultModel', 'models', 'running', 'canChange', 'macMemoryGb'])
    expect(withMacMemory(settings, 'win32', () => 64 * GB)).toBe(settings)
  })

  it('assistant.settings and assistant.saveSettings name this Mac’s memory on a Mac', async () => {
    const p = practice()
    await noOllama()
    const expected = Math.round(totalmem() / GB)
    const read = await onPlatform('darwin', () => p.ok('staff', 'assistant.settings', undefined))
    expect(read).toEqual({ model: 'llama3.1:8b', defaultModel: 'llama3.1:8b', models: [], running: false, canChange: false, macMemoryGb: expected })
    const saved = await onPlatform('darwin', () => p.ok('manager', 'assistant.saveSettings', { model: 'mistral:7b' }))
    expect(saved).toMatchObject({ model: 'mistral:7b', canChange: true, macMemoryGb: expected })
  })

  it('Windows proof: on win32 assistant.settings’ answer deep-equals today’s, with no macMemoryGb key', async () => {
    const p = practice()
    await noOllama()
    // Today's answer, as readSettings gives it, with nothing added.
    const today = { model: 'llama3.1:8b', defaultModel: 'llama3.1:8b', models: [], running: false, canChange: true }
    const read = await onPlatform('win32', () => p.ok('manager', 'assistant.settings', undefined))
    expect(read).toStrictEqual(today)
    expect('macMemoryGb' in read).toBe(false)
    const saved = await onPlatform('win32', () => p.ok('manager', 'assistant.saveSettings', { model: 'mistral:7b' }))
    expect(saved).toStrictEqual({ ...today, model: 'mistral:7b' })
  })
})
