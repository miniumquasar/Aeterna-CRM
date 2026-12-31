/**
 * The handlers of clients' onboarding checklists, and the job that keeps them
 * (block 11G, 08 §9). The rules are in src/main/intake/onboarding/. Owned by
 * the intake domain.
 *
 * Every handler here starts with requireOnboarding(), so while the
 * `onboarding` switch is off they answer `unavailable` and look at nothing,
 * no checklist starts, no client is held, and the job isn't registered.
 *
 * The job puts the checklists right after an import, which gives a client a
 * status without a word to anybody (so does looking at one), writes down how every open one stands, since a step can be settled by something no
 * checklist hears of (an AML check, an authorisation), and tells whoever looks
 * after a client that a step has stalled.
 */
import type { Actor } from '@shared/domain/roles'
import { filesSwitches, requireOnboarding } from '../files/switch'
import { addStepFiles, noteAsked, removeStepFile, setStep } from '../intake/onboarding/act'
import { catchUp, finishOnboarding, onboardingListener } from '../intake/onboarding/course'
import { clientOnboarding, listChasers, listOnboarding, tellStalled } from '../intake/onboarding/list'
import { readOnboardingSettings, saveOnboardingSettings } from '../intake/onboarding/settings'
import { intervalJob, registerJob, type JobContext } from '../jobs'
import { isReadOnly } from '../licence/gate'
import { registerClientChangeListener } from '../records/clients/hooks'
import type { HandlerContext } from './context'
import { notFound } from './errors'
import { record, requiredId } from './input'
import { handle } from './registry'

/** The job that keeps the checklists: a minute after start-up, then every six hours, so that a step stalls on its day. */
export const ONBOARDING_JOB = Object.freeze({ name: 'intake.onboarding', firstRunAfterMs: 60_000, everyMs: 6 * 60 * 60_000 })

/** One run of it. Nothing is written while the practice's data is read-only. */
async function keep(ctx: JobContext): Promise<void> {
  if (isReadOnly()) return
  const put = catchUp(ctx.db, ctx.now())
  const told = tellStalled(ctx.db, ctx.now())
  if (put > 0) ctx.log.info(`Onboarding checklists started, or ended, for clients whose status had changed: ${put}.`)
  if (put + told > 0) ctx.emit('clientOnboarding.changed', { clientId: null, at: ctx.now().toISOString() })
}

/** Who is calling, once the switch is known to be on. */
function caller(ctx: HandlerContext): Actor {
  requireOnboarding()
  return ctx.requireActor()
}

export function registerClientOnboardingHandlers(): void {
  registerClientChangeListener(onboardingListener(() => filesSwitches().onboarding))
  if (filesSwitches().onboarding) registerJob(intervalJob(ONBOARDING_JOB.name, ONBOARDING_JOB, keep))

  /** Tells the screens that a client's checklist changed, and answers with it as it stands. */
  const changed = (ctx: HandlerContext, actor: Actor, clientId: number): NonNullable<ReturnType<typeof clientOnboarding>> => {
    ctx.emit('clientOnboarding.changed', { clientId, at: ctx.now().toISOString() })
    const now = clientOnboarding(ctx.db, actor, clientId, ctx.now(), false)
    if (!now) throw notFound('This client has no onboarding checklist.')
    return now
  }
  /** The database, with the checklists put right first, unless nothing may be written. */
  const read = (ctx: HandlerContext): HandlerContext['db'] => {
    if (!isReadOnly()) catchUp(ctx.db, ctx.now())
    return ctx.db
  }
  const idOf = (req: unknown, what: string): number => requiredId(record(req).id, 'id', what)

  handle('clientOnboarding.list', (_req, ctx) => {
    const actor = caller(ctx)
    return listOnboarding(read(ctx), actor, ctx.now())
  })
  handle('clientOnboarding.get', (req, ctx) => {
    const actor = caller(ctx)
    return clientOnboarding(read(ctx), actor, requiredId(record(req).clientId, 'clientId', 'The client'), ctx.now(), !isReadOnly())
  })
  handle('clientOnboarding.setStep', (req, ctx) => {
    const actor = caller(ctx)
    return changed(ctx, actor, setStep(ctx.db, actor, req, ctx.now()))
  })
  handle('clientOnboarding.addFiles', (req, ctx) => {
    const actor = caller(ctx)
    return changed(ctx, actor, addStepFiles(ctx.db, actor, req, ctx.now()))
  })
  handle('clientOnboarding.removeFile', (req, ctx) => {
    const actor = caller(ctx)
    return changed(ctx, actor, removeStepFile(ctx.db, actor, idOf(req, 'The file'), ctx.now()))
  })
  handle('clientOnboarding.finish', (req, ctx) => {
    const actor = caller(ctx)
    return changed(ctx, actor, finishOnboarding(ctx.db, actor, req, ctx.now()))
  })
  handle('clientOnboarding.chasers', (_req, ctx) => {
    const actor = caller(ctx)
    return listChasers(read(ctx), actor, ctx.now())
  })
  handle('clientOnboarding.asked', (req, ctx) => {
    const actor = caller(ctx)
    changed(ctx, actor, noteAsked(ctx.db, actor, req, ctx.now()))
  })
  handle('clientOnboarding.settings', (_req, ctx) => readOnboardingSettings(ctx.db, caller(ctx)))
  handle('clientOnboarding.saveSettings', (req, ctx) => saveOnboardingSettings(ctx.db, caller(ctx), req, ctx.now()))
}
