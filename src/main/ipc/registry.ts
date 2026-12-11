/**
 * The one place every IPC call goes through.
 *
 *   handle('clients.update', (req, ctx) => updateClient(ctx.db, ctx.actor, req.id, req.values))
 *
 * For every call, in this order:
 *   1. the channel must exist in CHANNELS;
 *   2. the session bound to the calling window is resolved (the renderer
 *      never holds a token);
 *   3. without a session, only `auth: 'public'` channels run ('unauthenticated');
 *   4. writes are refused with 'read_only' when the licence gate says so,
 *      unless the channel is `allowWhenReadOnly`;
 *   5. the handler runs. A thrown UserFacingError becomes its Result; anything
 *      else becomes 'internal', with the detail logged and never sent.
 *
 * With a gate in the deps (07 §53.8; none is installed until P9.32), the gate
 * is asked after step 1, before the database is fetched. Its answer is the
 * call's, with no handler run and the database untouched; otherwise steps 2
 * to 5 run as above and the gate's `leave` is called once, whatever they gave.
 * A gate with `ready` is asked it at once after letting a call in, and an
 * answer it is still waiting for (an opening that waits for a network
 * folder's lease, 07 §58.2 item 6, P9.55) is waited for before step 2.
 *
 * After a write (unless its flags say `audited: false`), the registry checks
 * that if rows changed, an audit entry was added too; one that wasn't goes
 * to `onUnauditedWrite` (createTestIpc fails the test). Without that hook, as
 * in the app, it is logged as an error and raised as a data issue, one per
 * channel; the handler ran outside any transaction of the registry's, so the
 * write can't be rolled back and the call still returns its result.
 *
 * On a Mac (P9.76c, OD-142; M-133) a refused action plays the Mac's alert
 * sound once before the answer goes back: a handler's UserFacingError with
 * the code 'forbidden' or 'read_only', and step 4's licence refusal (the
 * one place a 'read_only' answer is made today). Off a Mac nothing sounds.
 */
import { CHANNELS, isChannel, type Channel, type Req, type Res } from '@shared/ipc/contract'
import { fail, ok, type ErrorCode, type Result } from '@shared/ipc/result'
import { INVOKE_CHANNEL } from '@shared/ipc/transport'
import { raiseIssue } from '../access/issues'
import { log as appLog, type Logger } from '../app/logger'
import { getDb, type Db } from '../db/connection'
import { emit as emitEvent, type Emit } from '../events'
import { isReadOnly as licenceIsReadOnly } from '../licence/gate'
import { createContext, resolveActor, type HandlerContext } from './context'
import { isUserFacingError } from './errors'

export type Handler<C extends Channel> = (req: Req<C>, ctx: HandlerContext) => Res<C> | Promise<Res<C>>

type AnyHandler = (req: unknown, ctx: HandlerContext) => unknown

const handlers = new Map<Channel, AnyHandler>()

/** Registers the handler for a channel declared in the contract. Each channel has exactly one. */
export function handle<C extends Channel>(channel: C, handler: Handler<C>): void {
  if (!isChannel(channel)) throw new Error(`“${String(channel)}” isn’t in the IPC contract (src/shared/contracts/).`)
  if (handlers.has(channel)) throw new Error(`The channel ${channel} already has a handler.`)
  handlers.set(channel, handler as AnyHandler)
}

export function handledChannels(): Channel[] {
  return [...handlers.keys()]
}

/** Forgets every handler (tests). */
export function clearHandlers(): void {
  handlers.clear()
}

export interface RegistryDeps {
  getDb: () => Db
  log: Logger
  now: () => Date
  emit: Emit
  isReadOnly: () => boolean
  /** A write changed rows without adding an audit entry. Without it, the registry logs an error and raises a data issue. */
  onUnauditedWrite?: (channel: Channel) => void
  /** Asked before each call, ahead of the database (07 §53.8). Without one, every call runs as it always has. */
  gate?: DispatchGate
  /** The Mac's alert sound (Electron's shell.beep), for a refused action (P9.76c). Without it nothing sounds. */
  beep?: () => void | Promise<void>
  /** The platform the alert sound is for: only 'darwin' plays it. Without it, this process's. */
  platform?: NodeJS.Platform
}

/**
 * What `dispatch` asks before each call, ahead of the database: the closing
 * controller (P9.29) answers from its copy, refuses, or opens the database
 * and holds it for the call.
 */
export interface DispatchGate {
  /**
   * Called before the database is fetched. A Result is the call's answer: no
   * handler runs, the database is not touched and `leave` is not called.
   * Undefined lets the call run. A throw answers 'internal', logged.
   */
  enter(channel: Channel, senderId: number): Result<unknown> | undefined
  /**
   * Optional (P9.55). Asked at once after `enter` let a call run, before the
   * database is fetched: a promise is waited for (an opening of the
   * practice's data that waits for a network folder's lease, 07 §58.2 item 6).
   * A Result it gives is the call's answer and no handler runs; undefined, or
   * nothing to wait for, lets the call run. A throw or a rejection answers
   * 'internal', logged. Either way `leave` is still called once, with the answer.
   */
  ready?(channel: Channel, senderId: number): Promise<Result<unknown> | undefined> | undefined
  /**
   * Called exactly once after a call `enter` let run, with what the call gave
   * (a result, a refusal, a person-facing error or 'internal'). A throw is
   * logged; the call's answer stands, as its work is done.
   */
  leave(channel: Channel, senderId: number, result: Result<unknown>): void
}

interface WriteMark {
  changes: number
  lastAuditId: number
}

/** How many rows this connection has changed so far, and the newest audit entry. */
function writeMark(db: Db): WriteMark {
  const row = db.prepare('SELECT total_changes() AS changes, (SELECT max(id) FROM audit_log) AS lastAuditId').get() as { changes: number; lastAuditId: number | null }
  return { changes: row.changes, lastAuditId: row.lastAuditId ?? 0 }
}

/** The data issue for a channel that wrote without auditing: one per channel, however often it happens. */
export const unauditedWriteKey = (channel: Channel): string => `unaudited_write:${channel}`

/** Logs the unaudited write and puts it on Data issues. Never throws: the call it follows has already done its work. */
function reportUnauditedWrite(deps: RegistryDeps, db: Db, channel: Channel, now: Date): void {
  deps.log.error(`${channel} changed stored data without an audit entry (recordChange).`)
  try {
    raiseIssue(
      db,
      {
        dedupeKey: unauditedWriteKey(channel),
        source: 'audit',
        kind: 'unaudited_write',
        severity: 'error',
        title: 'A change was saved without an entry in the audit log',
        detail: `The action “${channel}” changed stored data, but nothing was added to the audit log, so the log doesn’t show who made the change or when. The change itself was saved. Tell support: this needs a fix in the app.`,
        entity: 'channel',
        entityId: channel
      },
      now
    )
  } catch (err) {
    deps.log.error(`The data issue for the unaudited write by ${channel} couldn’t be raised`, err)
  }
}

/** Electron's shell.beep, loaded when first played so the registry stays importable under plain Node. */
async function electronBeep(): Promise<void> {
  const { shell } = await import('electron')
  shell.beep()
}

export function defaultRegistryDeps(): RegistryDeps {
  return { getDb, log: appLog(), now: () => new Date(), emit: emitEvent, isReadOnly: licenceIsReadOnly, beep: electronBeep, platform: process.platform }
}

/** The refusals that play the alert sound on a Mac. */
const ALERTED: ReadonlySet<ErrorCode> = new Set<ErrorCode>(['forbidden', 'read_only'])

/** On a Mac, plays the alert sound once for a refused action (forbidden or read-only). Never throws. */
async function alertRefusal(deps: RegistryDeps, code: ErrorCode): Promise<void> {
  if ((deps.platform ?? process.platform) !== 'darwin' || !deps.beep || !ALERTED.has(code)) return
  try {
    await deps.beep()
  } catch (err) {
    deps.log.warn('The alert sound for a refused action couldn’t be played', err)
  }
}

const MESSAGES = {
  unknown: 'That isn’t something this version of AETERNA CRM can do.',
  signIn: 'Sign in to carry on.',
  readOnly:
    'AETERNA CRM is read-only because the licence or free trial has ended. Everything can still be viewed and exported; a partner or manager can enter a licence key in Settings → Licence.',
  notReady: 'That part of AETERNA CRM isn’t available in this version yet.',
  internal: 'Something went wrong, so that didn’t finish. The details were saved in the app’s log; if it keeps happening, contact support.'
} as const

/** Runs one call through every check. Never throws. */
export async function dispatch(deps: RegistryDeps, senderId: number, channel: unknown, req: unknown): Promise<Result<unknown>> {
  // 1. The channel exists.
  if (!isChannel(channel)) return fail('not_found', MESSAGES.unknown)
  const gate = deps.gate
  if (!gate) return runCall(deps, senderId, channel, req)
  // The gate, before the database is fetched.
  let answer: Result<unknown> | undefined
  try {
    answer = gate.enter(channel, senderId)
  } catch (err) {
    deps.log.error(`${channel} failed at the database gate`, err)
    return fail('internal', MESSAGES.internal)
  }
  if (answer) return answer
  let result: Result<unknown> = fail('internal', MESSAGES.internal)
  try {
    // An answer the gate is still waiting for (P9.55), before the database is fetched.
    let early: Result<unknown> | undefined
    try {
      const waiting = gate.ready?.(channel, senderId)
      early = waiting ? await waiting : undefined
    } catch (err) {
      deps.log.error(`${channel} failed while it waited at the database gate`, err)
      return result
    }
    if (early) {
      result = early
      return result
    }
    result = await runCall(deps, senderId, channel, req)
    return result
  } finally {
    try {
      gate.leave(channel, senderId, result)
    } catch (err) {
      deps.log.error(`The database gate couldn’t be left after ${channel}`, err)
    }
  }
}

/** Steps 2 to 5 for a channel in the contract. Never throws. */
async function runCall(deps: RegistryDeps, senderId: number, channel: Channel, req: unknown): Promise<Result<unknown>> {
  const flags = CHANNELS[channel]
  try {
    const db = deps.getDb()
    const now = deps.now()
    // 2. The session bound to the calling window.
    const actor = resolveActor(db, senderId, now)
    // 3. Signed in, unless the channel is public.
    if (!actor && flags.auth !== 'public') return fail('unauthenticated', MESSAGES.signIn)
    // 4. The licence's read-only gate.
    if (flags.kind === 'write' && !flags.allowWhenReadOnly && deps.isReadOnly()) {
      await alertRefusal(deps, 'read_only')
      return fail('read_only', MESSAGES.readOnly)
    }
    // 5. The handler.
    const handler = handlers.get(channel)
    if (!handler) {
      deps.log.error(`No handler is registered for ${channel}.`)
      return fail('unavailable', MESSAGES.notReady)
    }
    const ctx = createContext({ db, senderId, actor, now: deps.now, emit: deps.emit, log: deps.log.child(channel) })
    const mark = flags.kind === 'write' && flags.audited !== false ? writeMark(db) : null
    const data = await handler(req, ctx)
    if (mark) {
      const after = writeMark(db)
      if (after.changes > mark.changes && after.lastAuditId === mark.lastAuditId) {
        if (deps.onUnauditedWrite) deps.onUnauditedWrite(channel)
        else reportUnauditedWrite(deps, db, channel, deps.now())
      }
    }
    return ok(data)
  } catch (err) {
    if (isUserFacingError(err)) {
      await alertRefusal(deps, err.code)
      return fail(err.code, err.message, err.field)
    }
    deps.log.error(`${channel} failed`, err)
    return fail('internal', MESSAGES.internal)
  }
}

/** The part of Electron's ipcMain the registry uses (a fake in tests). */
export interface IpcMainLike {
  handle(channel: string, listener: (event: IpcInvokeEventLike, ...args: unknown[]) => unknown): void
  removeHandler?(channel: string): void
}

export interface IpcInvokeEventLike {
  sender: { id: number }
  senderFrame?: { url: string; parent?: unknown } | null
}

export interface InstallOptions {
  /** Refuses calls from anything but the app's own page (the main window's top frame). */
  isTrustedSender?: (event: IpcInvokeEventLike) => boolean
}

/** Connects the registry to ipcMain: one invoke channel carries every typed call. */
export function installIpc(ipcMain: IpcMainLike, deps: RegistryDeps = defaultRegistryDeps(), options: InstallOptions = {}): void {
  ipcMain.removeHandler?.(INVOKE_CHANNEL)
  ipcMain.handle(INVOKE_CHANNEL, (event, channel, req) => {
    if (options.isTrustedSender && !options.isTrustedSender(event)) {
      deps.log.warn(`Refused a call to ${String(channel)} from an untrusted page.`)
      return fail('forbidden', 'That request didn’t come from AETERNA CRM itself, so it was refused.')
    }
    return dispatch(deps, event.sender.id, channel, req)
  })
}

export interface WiringReport {
  /** Channels in the contract with no handler. */
  missing: Channel[]
  total: number
}

export function wiringReport(): WiringReport {
  const all = Object.keys(CHANNELS) as Channel[]
  return { missing: all.filter((c) => !handlers.has(c)), total: all.length }
}
