/**
 * IPC handlers for the integrations domain: Companies House and the local
 * assistant. The rules live in src/main/integrations/; every handler names
 * the person signed in, and every write is audited there.
 *
 * Registering also: sets up the Companies House watch (the check two
 * minutes after start, for companies not looked at in the last hour, then
 * hourly for those not looked at in four hours (OD-66), and the optional
 * stream) as a background job; hears every change to a
 * client, so a new or changed company number is watched from then on;
 * and registers the register's dates (the last made-up-to date, the accounts
 * next due date, the accounting reference date) as facts for compliance's
 * deadline rules (07 §24 items 7 and 8). Companies House red flags reach
 * the Risk report through app/cross-domain.ts, not from here. The HMRC integration's handlers
 * are registered from here too (./hmrc.ts, 07 §26.1).
 *
 * A model download is the one piece of work a handler leaves running, so it
 * holds the database (07 §53.11) until its audit entry is written.
 *
 * On a Mac, `assistant.settings` and `assistant.saveSettings` also say how much
 * memory the Mac has (`macMemoryGb`, P9.76i), for Settings → Assistant's
 * advice on a larger model; everywhere else their answer is as before.
 */
import { totalmem } from 'node:os'
import { DEFAULT_MODEL, MODEL_NAME, type AiPullProgress, type AiStatus, type AssistantBriefing, type AssistantSettings, type BriefingSubject, type CompanyDetail, type CompanySearchResult } from '@shared/contracts/integrations'
import { companyNumber } from '@shared/domain/companies-house'
import { roleAtLeast, type Actor } from '@shared/domain/roles'
import { recordChange } from '../access/audit'
import { assertClientAccess, clientScopeSql, requireRole } from '../access/policy'
import { log } from '../app/logger'
import type { Db } from '../db/connection'
import { getDb } from '../db/connection'
import { hold } from '../db/gate'
import { emit } from '../events'
import { CLIENT_INSTRUCTION, clientContext, FORECAST_INSTRUCTION, forecastContext } from '../integrations/assistant/context'
import { chat, deleteConversation, listConversations, readConversation } from '../integrations/assistant/chat'
import { generate, listModels, LocalAiError, MAX_CONTEXT, ollamaStatus, pullModel, setOllamaAddress } from '../integrations/assistant/ollama'
import { chosenModel, readSettings as readAssistantSettings, saveModel } from '../integrations/assistant/settings'
import { CompaniesHouseClient, CompaniesHouseError, emptySection, NO_KEY_MESSAGE, requireCompanyNumber } from '../integrations/companies-house/client'
import { setCompaniesHouseWatch, companiesHouseWatch } from '../integrations/companies-house'
import { COMPANIES_HOUSE_FACT_SOURCE } from '../integrations/companies-house/facts'
import { applyUpdate, clientForUpdate, listDiffering, previewUpdate } from '../integrations/companies-house/preview'
import { CompaniesHouseWatch, type WatchDeps } from '../integrations/companies-house/service'
import { cleanKey, readSettings as readChSettings, saveSettings as saveChSettings } from '../integrations/companies-house/settings'
import { companyStateFor, listChanges, listFlagged, listNotFound } from '../integrations/companies-house/watch'
import { runtimeInfo } from '../app/runtime'
import { registerJob } from '../jobs'
import { isReadOnly } from '../licence/gate'
import { registerClientChangeListener } from '../records/clients'
import { registerDeadlineFactSource } from '../records/compliance'
import { UserFacingError } from './errors'
import { registerHmrcHandlers } from './hmrc'
import { record, requiredId } from './input'
import { handle } from './registry'

export const READ_ONLY_REFUSAL = 'AETERNA CRM is read-only until a licence key is entered, so nothing from Companies House can be saved just now.'

/** Tests point the watch at a stand-in Companies House. */
let testWiring: Pick<WatchDeps, 'http' | 'connect' | 'streamBase' | 'paceMs' | 'backOffMs'> = {}
export function configureCompaniesHouseWatch(wiring: typeof testWiring): void {
  testWiring = wiring
}

const clientIdOf = (req: unknown): number => requiredId(record(req).clientId, 'clientId', 'The client')
const idOf = (req: unknown): number => requiredId(record(req).id, 'id', 'The record')

/** The REST client with the saved key, or a plain refusal. */
function restClient(): CompaniesHouseClient {
  const client = companiesHouseWatch().restClient()
  if (!client) throw new UserFacingError('unavailable', NO_KEY_MESSAGE)
  return client
}

/** A Companies House failure as the screen should see it. */
async function fromCompaniesHouse<T>(work: () => Promise<T>): Promise<T> {
  try {
    return await work()
  } catch (err) {
    if (err instanceof CompaniesHouseError) throw new UserFacingError(err.status === 404 ? 'not_found' : err.status === 401 || err.status === 403 ? 'forbidden' : 'unavailable', err.message)
    throw err
  }
}

/**
 * The client already holding a company number, named only to someone who may
 * see it (a manager, a partner, or the member of staff it is assigned to);
 * anyone else gets null, as for a number no client holds (GAP-SC-09).
 */
function clientHolding(db: Db, actor: Actor, number: string): CompanySearchResult['client'] {
  const scope = clientScopeSql(actor, 'c')
  return (db.prepare(`SELECT c.id, c.code, c.name FROM clients c WHERE c.company_number = ? COLLATE NOCASE AND ${scope.sql}`).get(number, ...scope.params) as { id: number; code: string; name: string } | undefined) ?? null
}

async function readCompany(db: Db, actor: Actor, number: string): Promise<CompanyDetail> {
  const client = restClient()
  let n: string
  try {
    n = requireCompanyNumber(number)
  } catch (err) {
    throw new UserFacingError('invalid', err instanceof Error ? err.message : 'Enter a company number.', 'companyNumber')
  }
  const profile = await fromCompaniesHouse(() => client.profile(n))
  const why = (r: PromiseSettledResult<unknown>): string => (r.status === 'rejected' && r.reason instanceof Error ? r.reason.message : 'This part couldn’t be read.')
  const [officers, pscs, filings] = await Promise.allSettled([client.officers(n), client.pscs(n), client.filings(n)])
  return {
    profile,
    officers: officers.status === 'fulfilled' ? officers.value : emptySection(why(officers)),
    pscs: pscs.status === 'fulfilled' ? pscs.value : emptySection(why(pscs)),
    filings: filings.status === 'fulfilled' ? filings.value : emptySection(why(filings)),
    fetchedAt: new Date().toISOString(),
    client: clientHolding(db, actor, n)
  }
}

// ── Downloading a model ──────────────────────────────────────────────────────

let pulling: { model: string; last: AiPullProgress; cancel: () => void } | null = null

/** The name a model download holds the database under (07 §53.11). */
export const DOWNLOAD_HOLD = 'integrations.assistant.download'

/**
 * Starts downloading a model; progress goes to the window, a few times a
 * second, and always the last. The download holds the database from its start
 * until its audit entry is written, or it fails or is cancelled.
 */
function startPull(db: Db, model: string, actor: Actor): { started: boolean; model: string } {
  if (pulling) {
    if (pulling.model === model) return { started: false, model }
    throw new UserFacingError('conflict', `“${pulling.model}” is downloading. Wait for it to finish, or cancel it first.`)
  }
  const release = hold(DOWNLOAD_HOLD)
  let sentAt = -Infinity
  let lastStatus = ''
  const job = pullModel(model, (p) => {
    if (pulling) pulling.last = p
    const now = Date.now()
    if (p.done || p.status !== lastStatus || now - sentAt >= 250) {
      sentAt = now
      lastStatus = p.status
      emit('assistant.pullProgressed', p)
    }
  })
  pulling = { model, last: { model, status: 'Starting', completed: null, total: null, done: false, error: null }, cancel: job.cancel }
  void job.done.then((final) => {
    pulling = null
    if (!final.error && final.status === 'Downloaded') {
      try {
        recordChange(db, actor, { action: 'assistant.download', entity: 'settings', entityId: 'assistant', summary: `Downloaded the assistant’s model ${model}`, after: { model } })
      } catch (err) {
        log().warn('The model download couldn’t be recorded in the audit log.', err)
      }
    }
  }).finally(release)
  return { started: true, model }
}

/** Stops a download started from the app (at quit). */
export function stopAssistantDownloads(): void {
  pulling?.cancel()
}

/**
 * Unpackaged builds only: a stand-in Companies House and Ollama on this PC
 * (the screenshot script), so screens can be checked with no network and no
 * model. An installed app never reads these.
 */
function standIns(): void {
  if (runtimeInfo().packaged) return
  const ch = process.env.AETERNA_COMPANIES_HOUSE_BASE?.trim()
  if (ch && /^https?:\/\/(127\.0\.0\.1|localhost)(:\d+)?\/?$/.test(ch)) testWiring = { ...testWiring, http: { ...testWiring.http, base: ch }, streamBase: ch }
  const port = Number(process.env.AETERNA_OLLAMA_PORT)
  if (Number.isInteger(port) && port > 0 && port < 65536) setOllamaAddress('127.0.0.1', port)
}

/** A gigabyte as the Mac's memory is sold: 2^30 bytes (a 36 GB Mac reports 36 × 2^30). */
const GIB = 2 ** 30

/**
 * The Mac's memory in GB, os.totalmem rounded, for Settings → Assistant's
 * advice on a larger local model (P9.76i, M-173, with M-170 and M-076); undefined
 * on any other platform, where nothing is read.
 */
export function macMemoryGb(platform: NodeJS.Platform = process.platform, memory: () => number = totalmem): number | undefined {
  return platform === 'darwin' ? Math.round(memory() / GIB) : undefined
}

/** The assistant's settings with the Mac's memory added on a Mac; anywhere else the very answer given. */
export function withMacMemory(settings: AssistantSettings, platform: NodeJS.Platform = process.platform, memory: () => number = totalmem): AssistantSettings {
  const gb = macMemoryGb(platform, memory)
  return gb === undefined ? settings : { ...settings, macMemoryGb: gb }
}

export function registerIntegrationsHandlers(): void {
  standIns()
  const writeRefusal = (): string | null => (isReadOnly() ? READ_ONLY_REFUSAL : null)
  // The watch reads the database the handlers are given (a test's in-memory one), or the app's own from a background job.
  let handlerDb: Db | null = null
  const watch = new CompaniesHouseWatch({ db: () => handlerDb ?? getDb(), now: () => new Date(), writeRefusal, emit, log: log().child('companies-house'), ...testWiring })
  const watchOn = (db: Db): CompaniesHouseWatch => {
    handlerDb = db
    return watch
  }
  setCompaniesHouseWatch(watch)
  registerJob({
    name: 'integrations.companiesHouse',
    start() {
      watch.start()
      return () => watch.stop()
    }
  })
  registerClientChangeListener({
    id: 'integrations.companies',
    onChange: (_db, change) => {
      if (change.kind === 'created' || change.kind === 'deleting' || change.kind === 'status' || (change.kind === 'updated' && change.fields.includes('companyNumber'))) watch.companiesChanged()
    }
  })
  registerDeadlineFactSource(COMPANIES_HOUSE_FACT_SOURCE)

  // ── Companies House ───────────────────────────────────────────────────────
  handle('companiesHouse.settings', (_req, ctx) => readChSettings(ctx.db, ctx.requireActor()))
  handle('companiesHouse.saveSettings', (req, ctx) => {
    const actor = requireRole(ctx.actor, 'manager', 'change the Companies House settings')
    const r = saveChSettings(ctx.db, actor, req, ctx.now())
    if (r.apiKeyChanged) watchOn(ctx.db).apiKeyChanged()
    if (r.streamChanged) watchOn(ctx.db).restartStream()
    ctx.emit('companiesHouse.changed', { at: ctx.now().toISOString(), changes: 0 })
    return r.settings
  })
  handle('companiesHouse.testKey', async (req, ctx) => {
    requireRole(ctx.actor, 'manager', 'test the Companies House key')
    const body = req && typeof req === 'object' ? req : {}
    const typed = body.apiKey !== undefined && body.apiKey !== null && body.apiKey !== '' ? cleanKey(body.apiKey, 'apiKey', 'the Companies House API key') : null
    const client = typed ? new CompaniesHouseClient(typed, testWiring.http) : watchOn(ctx.db).restClient()
    if (!client) return { ok: false, message: NO_KEY_MESSAGE }
    return client.test()
  })
  handle('companiesHouse.status', (_req, ctx) => {
    ctx.requireActor()
    return watchOn(ctx.db).status()
  })
  handle('companiesHouse.checkNow', (_req, ctx) => {
    requireRole(ctx.actor, 'manager', 'start the Companies House check')
    return watchOn(ctx.db).checkNow()
  })
  handle('companiesHouse.search', async (req, ctx) => {
    const actor = ctx.requireActor()
    const query = typeof record(req).query === 'string' ? (record(req).query as string).trim() : ''
    if (!query) return []
    if (query.length > 200) throw new UserFacingError('invalid', 'Keep the search under 200 characters.', 'query')
    watchOn(ctx.db)
    const results = await fromCompaniesHouse(() => restClient().search(query))
    return results.map((r) => ({ ...r, client: clientHolding(ctx.db, actor, r.companyNumber) }))
  })
  handle('companiesHouse.company', (req, ctx) => {
    const actor = ctx.requireActor()
    watchOn(ctx.db)
    return readCompany(ctx.db, actor, String(record(req).companyNumber ?? ''))
  })
  handle('companiesHouse.changes', (req, ctx) => listChanges(ctx.db, ctx.requireActor(), req, ctx.now()))
  // The watch screen's lists: every client for managers and partners, staff their own (clientScopeSql, in watch.ts).
  handle('companiesHouse.flagged', (req, ctx) => listFlagged(ctx.db, ctx.requireActor(), req))
  handle('companiesHouse.notFoundList', (_req, ctx) => listNotFound(ctx.db, ctx.requireActor()))
  // OD-27 (a): the clients whose record differs from the register as last seen, from the stored profiles (preview.ts); scoped the same way.
  handle('companiesHouse.differing', (_req, ctx) => listDiffering(ctx.db, ctx.requireActor()))
  handle('companiesHouse.forClient', (req, ctx) => {
    const actor = ctx.requireActor()
    const clientId = clientIdOf(req)
    assertClientAccess(ctx.db, actor, clientId)
    const row = ctx.db.prepare('SELECT company_number FROM clients WHERE id = ?').get(clientId) as { company_number: string | null }
    const held = row.company_number?.trim() || null
    const number = companyNumber(held)
    return {
      clientId,
      companyNumber: number,
      companyNumberProblem: held && !number ? `The company number on the record, “${held}”, isn’t one Companies House would recognise: numbers are 8 characters, such as 01234567 or SC123456.` : null,
      state: companyStateFor(ctx.db, number),
      changes: listChanges(ctx.db, actor, { days: 400, clientId, limit: 50 }, ctx.now()),
      apiKey: watchOn(ctx.db).restClient() !== null,
      canChangeSettings: roleAtLeast(actor.role, 'manager')
    }
  })
  handle('companiesHouse.preview', async (req, ctx) => {
    const actor = ctx.requireActor()
    const client = clientForUpdate(ctx.db, actor, clientIdOf(req))
    watchOn(ctx.db)
    const number = companyNumber(client.company_number)
    if (!number) throw new UserFacingError('invalid', 'Give the client a company number first, then Companies House can be read for it.', 'companyNumber')
    const profile = await fromCompaniesHouse(() => restClient().profile(number))
    return previewUpdate(client, profile, ctx.now().toISOString())
  })
  handle('companiesHouse.applyToClient', async (req, ctx) => {
    const actor = ctx.requireActor()
    const client = clientForUpdate(ctx.db, actor, clientIdOf(req))
    watchOn(ctx.db)
    const number = companyNumber(client.company_number)
    if (!number) throw new UserFacingError('invalid', 'Give the client a company number first.', 'companyNumber')
    const profile = await fromCompaniesHouse(() => restClient().profile(number))
    const r = applyUpdate(ctx.db, actor, req, profile, ctx.now())
    if (r.applied.length) watchOn(ctx.db).companiesChanged()
    return r
  })

  // ── The assistant ─────────────────────────────────────────────────────────
  handle('assistant.status', async (_req, ctx): Promise<AiStatus> => {
    const actor = ctx.requireActor()
    const status = await ollamaStatus(chosenModel(ctx.db), { canDownload: roleAtLeast(actor.role, 'manager') })
    return { ...status, pulling: pulling?.last ?? null }
  })
  handle('assistant.settings', async (_req, ctx) => {
    const actor = ctx.requireActor()
    const models = await listModels()
    return withMacMemory(readAssistantSettings(ctx.db, actor, models.ok ? models.models : [], models.ok))
  })
  handle('assistant.saveSettings', async (req, ctx) => {
    const actor = requireRole(ctx.actor, 'manager', 'choose the assistant’s model')
    saveModel(ctx.db, actor, req, ctx.now())
    const models = await listModels()
    return withMacMemory(readAssistantSettings(ctx.db, actor, models.ok ? models.models : [], models.ok))
  })
  handle('assistant.pullModel', (req, ctx) => {
    const actor = requireRole(ctx.actor, 'manager', 'download a model for the assistant')
    const body = req && typeof req === 'object' ? req : {}
    const name = typeof body.model === 'string' && body.model.trim() ? body.model.trim() : chosenModel(ctx.db)
    if (!MODEL_NAME.test(name)) throw new UserFacingError('invalid', `That isn’t a model name. Names look like “${DEFAULT_MODEL}”.`, 'model')
    return startPull(ctx.db, name, actor)
  })
  handle('assistant.cancelPull', (_req, ctx) => {
    requireRole(ctx.actor, 'manager', 'cancel a download')
    const was = pulling?.model ?? null
    pulling?.cancel()
    return { cancelled: was }
  })
  handle('assistant.chat', (req, ctx) => chat(ctx.db, ctx.requireActor(), req, chosenModel(ctx.db), { writeRefusal, now: ctx.now, log: ctx.log }))
  handle('assistant.conversations', (_req, ctx) => listConversations(ctx.db, ctx.requireActor()))
  handle('assistant.conversation', (req, ctx) => readConversation(ctx.db, ctx.requireActor(), { id: idOf(req) }))
  handle('assistant.deleteConversation', (req, ctx) => deleteConversation(ctx.db, ctx.requireActor(), { id: idOf(req) }))
  handle('assistant.briefing', async (req, ctx): Promise<AssistantBriefing> => {
    const actor = ctx.requireActor()
    const subject = (req && typeof req === 'object' ? req : {}) as Partial<BriefingSubject>
    let context: string
    let instruction: string
    if (subject.kind === 'forecast') {
      // The Forecast is a manager's screen (OD-3 (a)), and so is its briefing.
      context = forecastContext(ctx.db, requireRole(actor, 'manager', 'see the Forecast'), ctx.now())
      instruction = FORECAST_INSTRUCTION
    } else if (subject.kind === 'client') {
      context = clientContext(ctx.db, actor, requiredId((subject as { clientId?: unknown }).clientId, 'clientId', 'The client'), ctx.now())
      instruction = CLIENT_INSTRUCTION
    } else {
      throw new UserFacingError('invalid', 'Choose what to summarise.', 'kind')
    }
    const model = chosenModel(ctx.db)
    const given = context.slice(0, MAX_CONTEXT)
    try {
      const text = await generate(model, `${instruction}\n\n${given}`, 120_000)
      if (!text) throw new UserFacingError('unavailable', 'The assistant gave an empty answer. Try again.')
      return { text, model, context: given, writtenAt: ctx.now().toISOString() }
    } catch (err) {
      throw err instanceof LocalAiError ? new UserFacingError('unavailable', err.message) : err
    }
  })

  // ── HMRC ──────────────────────────────────────────────────────────────────
  registerHmrcHandlers()
}
