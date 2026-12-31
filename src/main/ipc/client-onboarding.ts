/**
 * What starts and keeps clients' onboarding checklists: the clients' change
 * hook, and a job (block 11G, 08 §9). The rules are in
 * src/main/intake/onboarding/. Owned by the intake domain.
 *
 * While the `onboarding` switch is off no checklist starts, no client is
 * held, and the job isn't registered.
 *
 * The job puts the checklists right after an import, which gives a client a
 * status without a word to anybody (so does looking at one), writes down how every open one stands, since a step can be settled by something no
 * checklist hears of (an AML check, an authorisation), and tells whoever looks
 * after a client that a step has stalled.
 */
import { filesSwitches } from '../files/switch'
import { catchUp, onboardingListener } from '../intake/onboarding/course'
import { tellStalled } from '../intake/onboarding/list'
import { intervalJob, registerJob, type JobContext } from '../jobs'
import { isReadOnly } from '../licence/gate'
import { registerClientChangeListener } from '../records/clients/hooks'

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

export function registerClientOnboardingHandlers(): void {
  registerClientChangeListener(onboardingListener(() => filesSwitches().onboarding))
  if (filesSwitches().onboarding) registerJob(intervalJob(ONBOARDING_JOB.name, ONBOARDING_JOB, keep))
}
