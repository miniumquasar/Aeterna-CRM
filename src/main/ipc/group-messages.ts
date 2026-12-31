/**
 * Group reminders' handlers, and the sending of them (block 11E, 08 §7.5). The
 * rules are in src/main/messages/group/. Owned by the messages domain.
 *
 * Every handler here starts with requireGroupReminders(), so while the
 * `groupReminders` switch is off they answer `unavailable` and look at
 * nothing, and the job isn't registered.
 *
 * The job sends one email, waits as long as the practice has set, and sends
 * the next, for as long as there is one to send; starting a group reminder or
 * going on with one wakes it. Like any job it stops when the app closes or
 * another PC takes the data over, and when everybody has signed out, which
 * closes the data. When it starts again, whatever was being sent then is
 * paused, and a person says whether it goes on.
 */
import type { Actor } from '@shared/domain/roles'
import { heldWhile } from '../db/gate'
import { sendEmail } from '../email/service'
import { filesSwitches, requireGroupReminders } from '../files/switch'
import { registerJob, type Job, type JobContext } from '../jobs'
import { isReadOnly } from '../licence/gate'
import { groupMessageDetail, groupSeconds, listGroupMessages, pauseGroup, previewGroup, resumeGroup, saveGroupSeconds, setTakesGroupMessages, startGroup, stopGroup, takesGroupMessages, tryGroupAgain } from '../messages/group/batches'
import { beingSent, pauseInterrupted, sendNext, type RunDeps } from '../messages/group/run'
import { commsPlatform } from '../records/comms/platform'
import type { HandlerContext } from './context'
import { invalid } from './errors'
import { record, requiredId } from './input'
import { handle } from './registry'

export const GROUP_JOB = 'messages.group'
/** How long until it is looked at again, when nothing can be written just now: the data is read-only, or another PC may have it. */
const WAIT_MS = 60_000

/** Wakes the job, while it runs. */
let wake: (() => void) | null = null

/** Has the job look at once for anything to send. */
export function wakeGroupMessages(): void {
  wake?.()
}

/** What sends one email; a test's own in its place. */
let send: RunDeps['send'] = (db, actor, input, now) => sendEmail(db, actor, input, { platform: commsPlatform() }, now)
const usual = send
export function setGroupSend(stand: RunDeps['send'] | null): void {
  send = stand ?? usual
}

/** The job that sends them. */
export function groupJob(): Job {
  return {
    name: GROUP_JOB,
    start(ctx: JobContext) {
      let timer: ReturnType<typeof setTimeout> | null = null
      let busy = false
      /** Woken while a step was under way: there may be more to do than it saw. */
      let again = false
      let stopped = false
      let lastTried = -Infinity
      /** What was being sent when the app closed, until it has been paused for a person to say whether it goes on: at once, or as soon as the data can be written. */
      let interrupted: number[] | null = beingSent(ctx.db)
      const changed = (clientId: number | null): void => {
        const at = ctx.now().toISOString()
        ctx.emit('groupMessages.changed', { at })
        if (clientId !== null) ctx.emit('messages.changed', { at })
      }
      const pauseThose = (): void => {
        if (interrupted === null) return
        const paused = pauseInterrupted(ctx.db, interrupted, ctx.now())
        interrupted = null
        if (paused === 0) return
        ctx.log.info(`Group reminders paused because the app was closed while they were being sent: ${paused}.`)
        changed(null)
      }
      const after = (ms: number): void => {
        if (stopped) return
        if (timer) clearTimeout(timer)
        timer = setTimeout(() => void step(), Math.max(0, ms))
        timer.unref?.()
      }
      const step = async (): Promise<void> => {
        if (stopped) return
        if (busy) {
          again = true
          return
        }
        busy = true
        let next: number | null = null
        try {
          if (isReadOnly() || (ctx.mayRun && !ctx.mayRun(GROUP_JOB))) {
            next = WAIT_MS
            return
          }
          await heldWhile(GROUP_JOB, async () => {
            pauseThose()
            const wait = lastTried + groupSeconds(ctx.db) * 1000 - performance.now()
            if (wait > 0) {
              next = wait
              return
            }
            const done = await sendNext(ctx.db, { send, now: () => ctx.now(), log: (message, err) => ctx.log.error(message, err) })
            if (!done) return
            if (done.tried) lastTried = performance.now()
            next = 0
            changed(done.clientId)
          })
        } catch (err) {
          ctx.log.error('A group reminder couldn’t go on; it is tried again in a minute.', err)
          next = WAIT_MS
        } finally {
          busy = false
          if (again) next = 0
          again = false
          if (next !== null) after(next)
        }
      }
      if (!isReadOnly()) pauseThose()
      wake = () => after(0)
      after(0)
      return () => {
        stopped = true
        wake = null
        if (timer) clearTimeout(timer)
      }
    }
  }
}

/** Who is calling, once the switch is known to be on. */
function caller(ctx: HandlerContext): Actor {
  requireGroupReminders()
  return ctx.requireActor()
}
const idOf = (req: unknown): number => requiredId(record(req).id, 'id', 'The group reminder')
const clientIdOf = (req: unknown): number => requiredId(record(req).clientId, 'clientId', 'The client')

export function registerGroupMessagesHandlers(): void {
  if (filesSwitches().groupReminders) registerJob(groupJob())
  const changed = (ctx: HandlerContext): void => {
    ctx.emit('groupMessages.changed', { at: ctx.now().toISOString() })
    wakeGroupMessages()
  }

  handle('groupMessages.preview', (req, ctx) => previewGroup(ctx.db, caller(ctx), req, ctx.now()))
  handle('groupMessages.start', async (req, ctx) => {
    const started = await startGroup(ctx.db, caller(ctx), req, ctx.now())
    changed(ctx)
    return started
  })
  handle('groupMessages.list', (_req, ctx) => listGroupMessages(ctx.db, caller(ctx)))
  handle('groupMessages.get', (req, ctx) => groupMessageDetail(ctx.db, caller(ctx), idOf(req)))
  for (const [channel, act] of [['groupMessages.pause', pauseGroup], ['groupMessages.resume', resumeGroup], ['groupMessages.tryAgain', tryGroupAgain], ['groupMessages.stop', stopGroup]] as const) {
    handle(channel, (req, ctx) => {
      const now = act(ctx.db, caller(ctx), idOf(req), ctx.now())
      changed(ctx)
      return now
    })
  }
  handle('groupMessages.savePace', (req, ctx) => {
    const saved = saveGroupSeconds(ctx.db, caller(ctx), req, ctx.now())
    changed(ctx)
    return saved
  })
  handle('groupMessages.takes', (req, ctx) => takesGroupMessages(ctx.db, caller(ctx), clientIdOf(req)))
  handle('groupMessages.setTakes', (req, ctx) => {
    const actor = caller(ctx)
    const { takes } = record(req)
    if (typeof takes !== 'boolean') throw invalid('Say whether this client takes group reminders.', 'takes')
    return setTakesGroupMessages(ctx.db, actor, clientIdOf(req), takes, ctx.now())
  })
}
