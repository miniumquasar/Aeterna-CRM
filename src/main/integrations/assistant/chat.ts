/**
 * A conversation with the assistant: the question, the model's reply, and
 * the look-ups it made in between (at most three a question), all kept so
 * the conversation can be read again. Each conversation is its owner's;
 * partners and managers can read every one.
 */
import type { AssistantChatInput, AssistantChatResult, AssistantConversation, AssistantConversationDetail, AssistantMessage, AssistantToolCall } from '@shared/contracts/integrations'
import { roleAtLeast, type Actor } from '@shared/domain/roles'
import { assertClientAccess, seesAllClients } from '../../access/policy'
import { firmName } from '../../auth'
import type { Db } from '../../db/connection'
import { invalid, notFound, UserFacingError } from '../../ipc/errors'
import { generate, LocalAiError } from './ollama'
import { executeTool, TOOLS_TEXT, toolSummary } from './tools'
import { findToolCall, withoutToolCall } from './tool-call'

export const MAX_TOOL_CALLS = 3
const MAX_MESSAGE = 8_000

/** The opening of every prompt: who the assistant works for, how it speaks, and its tools. */
export function preamble(db: Db, actor: Actor, today: string): string {
  const firm = firmName(db) ?? 'the practice'
  return [
    `You are the assistant inside AETERNA CRM, working for ${firm}, a UK accountancy practice. You run on this computer, and nothing you are told leaves it.`,
    `You are talking to ${actor.name}, a ${actor.role === 'staff' ? 'member of staff' : actor.role} at the practice. Today is ${today}.`,
    'Answer in British English, briefly and specifically. Money is in pounds. Use only facts from the tools and the conversation. If you don’t know, say so. Never invent figures, dates or references.',
    '',
    TOOLS_TEXT
  ].join('\n')
}

/** A tool's result as the model reads it: JSON, cut short when long. */
const resultText = (result: unknown): string => {
  const text = JSON.stringify(result ?? null, null, 2) ?? 'null'
  return text.length > 6000 ? `${text.slice(0, 6000)}\n… (cut short)` : text
}

/** A tool's result as kept with the message: smaller still. */
const keptResult = (result: unknown): unknown => {
  const text = JSON.stringify(result ?? null) ?? 'null'
  return text.length > 2000 ? `${text.slice(0, 2000)}…` : result
}

export interface ChatDeps {
  /** One answer from the model (Ollama). */
  generate?: (model: string, prompt: string) => Promise<string>
  /** Why nothing can be written just now, or null. */
  writeRefusal: () => string | null
  now: () => Date
  log: { warn(message: string, err?: unknown): void }
}

interface ConversationRow {
  id: number
  user_id: number
  owner_name: string
  client_id: number | null
  client_code: string | null
  client_name: string | null
  title: string
  created_at: string
  updated_at: string
  messages: number
}

const SELECT_CONVERSATION = `
  SELECT v.id, v.user_id, u.name AS owner_name, v.client_id, c.code AS client_code, c.name AS client_name, v.title, v.created_at, v.updated_at,
         (SELECT count(*) FROM assistant_messages m WHERE m.conversation_id = v.id) AS messages
    FROM assistant_conversations v JOIN users u ON u.id = v.user_id LEFT JOIN clients c ON c.id = v.client_id`

const toConversation = (r: ConversationRow, actor: Actor): AssistantConversation => ({
  id: r.id,
  title: r.title,
  client: r.client_id !== null && r.client_code !== null && r.client_name !== null ? { id: r.client_id, code: r.client_code, name: r.client_name } : null,
  owner: { id: r.user_id, name: r.owner_name },
  mine: r.user_id === actor.id,
  messages: r.messages,
  startedAt: r.created_at,
  updatedAt: r.updated_at
})

interface MessageRow {
  id: number
  role: 'user' | 'assistant'
  content: string
  tool_calls_json: string | null
  model: string | null
  created_at: string
}

const toMessage = (r: MessageRow): AssistantMessage => {
  let toolCalls: AssistantToolCall[] | null = null
  if (r.tool_calls_json) {
    try {
      toolCalls = JSON.parse(r.tool_calls_json) as AssistantToolCall[]
    } catch {
      toolCalls = null
    }
  }
  return { id: r.id, role: r.role, content: r.content, toolCalls, model: r.model, createdAt: r.created_at }
}

/** The conversation, when the person may read it (their own; managers and partners every one). */
function conversationFor(db: Db, actor: Actor, id: number): ConversationRow {
  const row = db.prepare(`${SELECT_CONVERSATION} WHERE v.id = ?`).get(id) as ConversationRow | undefined
  if (!row) throw notFound('That conversation no longer exists.')
  if (row.user_id !== actor.id && !roleAtLeast(actor.role, 'manager')) throw new UserFacingError('forbidden', 'That conversation isn’t yours.')
  return row
}

/** The person's own conversations (managers and partners: everyone's), newest first. */
export function listConversations(db: Db, actor: Actor): AssistantConversation[] {
  const rows = (
    roleAtLeast(actor.role, 'manager')
      ? db.prepare(`${SELECT_CONVERSATION} ORDER BY v.updated_at DESC, v.id DESC LIMIT 100`).all()
      : db.prepare(`${SELECT_CONVERSATION} WHERE v.user_id = ? ORDER BY v.updated_at DESC, v.id DESC LIMIT 100`).all(actor.id)
  ) as ConversationRow[]
  return rows.map((r) => toConversation(r, actor))
}

export function readConversation(db: Db, actor: Actor, req: { id: number } | undefined): AssistantConversationDetail {
  const id = Number(req?.id)
  if (!Number.isInteger(id) || id < 1) throw invalid('The conversation wasn’t given.', 'id')
  const row = conversationFor(db, actor, id)
  const items = (db.prepare('SELECT id, role, content, tool_calls_json, model, created_at FROM assistant_messages WHERE conversation_id = ? ORDER BY id').all(id) as MessageRow[]).map(toMessage)
  return { ...toConversation(row, actor), items }
}

export function deleteConversation(db: Db, actor: Actor, req: { id: number } | undefined): { deleted: boolean } {
  const id = Number(req?.id)
  if (!Number.isInteger(id) || id < 1) throw invalid('The conversation wasn’t given.', 'id')
  conversationFor(db, actor, id)
  return { deleted: db.prepare('DELETE FROM assistant_conversations WHERE id = ?').run(id).changes > 0 }
}

function readInput(db: Db, actor: Actor, input: AssistantChatInput | undefined): { conversationId: number | null; message: string; clientId: number | null } {
  const body = (input && typeof input === 'object' ? input : {}) as Record<string, unknown>
  if (typeof body.message !== 'string' || !body.message.trim()) throw invalid('Type a question first.', 'message')
  if (body.message.length > MAX_MESSAGE) throw invalid(`That question is too long: keep it under ${MAX_MESSAGE.toLocaleString('en-GB')} characters.`, 'message')
  let conversationId: number | null = null
  if (body.conversationId !== undefined && body.conversationId !== null) {
    conversationId = Number(body.conversationId)
    if (!Number.isInteger(conversationId) || conversationId < 1) throw invalid('That conversation wasn’t found.', 'conversationId')
    const row = conversationFor(db, actor, conversationId)
    if (row.user_id !== actor.id) throw new UserFacingError('forbidden', 'Only its owner can carry on a conversation. Start your own.')
  }
  let clientId: number | null = null
  if (body.clientId !== undefined && body.clientId !== null && body.clientId !== '') {
    clientId = Number(body.clientId)
    if (!Number.isInteger(clientId) || clientId < 1) throw invalid('That client wasn’t found.', 'clientId')
    assertClientAccess(db, actor, clientId)
  }
  return { conversationId, message: body.message.trim(), clientId }
}

function mayWorkOn(db: Db, actor: Actor, clientId: number): boolean {
  try {
    assertClientAccess(db, actor, clientId)
    return true
  } catch (err) {
    if (err instanceof UserFacingError) return false
    throw err
  }
}

/** One question answered, with up to three look-ups, and both messages kept. */
export async function chat(db: Db, actor: Actor, input: AssistantChatInput | undefined, model: string, deps: ChatDeps): Promise<AssistantChatResult> {
  const { conversationId, message, clientId } = readInput(db, actor, input)
  const now = deps.now()
  const today = now.toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'Europe/London' })
  const ask = deps.generate ?? ((m: string, p: string) => generate(m, p, 90_000))

  const history = conversationId
    ? (db.prepare('SELECT id, role, content, tool_calls_json, model, created_at FROM assistant_messages WHERE conversation_id = ? ORDER BY id DESC LIMIT 10').all(conversationId) as MessageRow[]).reverse()
    : []
  const historyText = history.map((h) => `${h.role === 'user' ? 'User' : 'Assistant'}: ${h.content}`).join('\n')

  let clientLine = ''
  const contextClient = clientId ?? (conversationId ? ((db.prepare('SELECT client_id FROM assistant_conversations WHERE id = ?').get(conversationId) as { client_id: number | null } | undefined)?.client_id ?? null) : null)
  // A client kept with the conversation is checked again: the person may have lost it since (R-10).
  if (contextClient && (clientId !== null || mayWorkOn(db, actor, contextClient))) {
    const c = db.prepare('SELECT name, code, type, status FROM clients WHERE id = ?').get(contextClient) as { name: string; code: string; type: string; status: string } | undefined
    if (c) clientLine = `\nThe person is looking at the client ${c.name} (${c.code}, id ${contextClient}), a ${c.type.replace(/_/g, ' ')}, status ${c.status.replace(/_/g, ' ')}. "This client" means them.\n`
  }

  let prompt = `${preamble(db, actor, today)}\n${clientLine}\n${historyText ? `The conversation so far:\n${historyText}\n` : ''}User: ${message}\nAssistant:`
  const toolCalls: AssistantToolCall[] = []
  let answer: string
  try {
    for (;;) {
      const reply = await ask(model, prompt)
      const call = findToolCall(reply)
      if (!call) {
        answer = reply.trim() || 'I couldn’t find anything to say about that. Try asking another way.'
        break
      }
      if (toolCalls.length >= MAX_TOOL_CALLS) {
        answer = withoutToolCall(reply, call) || 'I couldn’t finish that within three look-ups. Ask about one thing at a time, or name the client.'
        break
      }
      let result: unknown
      try {
        result = executeTool(db, actor, call.tool, call.args, deps.now(), deps.writeRefusal)
      } catch (err) {
        if (err instanceof UserFacingError) result = { error: err.message }
        else {
          deps.log.warn(`The assistant's tool ${call.tool} failed.`, err)
          result = { error: 'That didn’t work. Nothing was changed.' }
        }
      }
      toolCalls.push({ tool: call.tool, args: call.args, result: keptResult(result), summary: toolSummary(call.tool, call.args) })
      prompt = `${prompt} ${reply}\nTool result for ${call.tool}:\n${resultText(result)}\nAssistant:`
    }
  } catch (err) {
    if (err instanceof LocalAiError) throw new UserFacingError('unavailable', err.message)
    throw err
  }

  return db.transaction((): AssistantChatResult => {
    const at = now.toISOString()
    let id = conversationId
    if (!id) {
      const title = message.replace(/\s+/g, ' ').slice(0, 80)
      id = Number(db.prepare('INSERT INTO assistant_conversations (user_id, client_id, title, created_at, updated_at) VALUES (?, ?, ?, ?, ?)').run(actor.id, contextClient, title, at, at).lastInsertRowid)
    } else {
      db.prepare('UPDATE assistant_conversations SET updated_at = ?, client_id = COALESCE(?, client_id) WHERE id = ?').run(at, clientId, id)
    }
    const insert = db.prepare('INSERT INTO assistant_messages (conversation_id, role, content, tool_calls_json, model, created_at) VALUES (?, ?, ?, ?, ?, ?)')
    const userId = Number(insert.run(id, 'user', message, null, null, at).lastInsertRowid)
    const replyId = Number(insert.run(id, 'assistant', answer, toolCalls.length ? JSON.stringify(toolCalls) : null, model, at).lastInsertRowid)
    return {
      conversationId: id,
      user: { id: userId, role: 'user', content: message, toolCalls: null, model: null, createdAt: at },
      reply: { id: replyId, role: 'assistant', content: answer, toolCalls: toolCalls.length ? toolCalls : null, model, createdAt: at }
    }
  })()
}

/** Whether the person may read everyone's conversations. */
export const readsAll = (actor: Actor): boolean => seesAllClients(actor)
