/**
 * Licence handlers: the status (public: sign-in and setup show it), the
 * keys on this PC, checking and entering a key, the setup wizard's trial
 * choice and the Paste key button. The rules live in src/main/licence/.
 *
 * Everyone signed in sees the licence; partners and managers enter keys.
 * Entering a key is allowed when read-only (that is how read-only ends), and
 * tells every screen to re-read (licence.changed). Registering also adds the
 * licence's two background jobs (reminders.ts), the check that keeps a
 * person who entered a key from being removed (their access is turned off
 * instead, so the key history still names them), and — once the licence
 * service is running (start-up step 5 comes before the handlers) — tells
 * the setup wizard whether its licence step is done.
 */
import { findKeyInText } from '@shared/contracts/licence'
import { roleAtLeast } from '@shared/domain/roles'
import { requireRole } from '../access/policy'
import { firmName, registerPersonLinkCheck, registerSetupProbe } from '../auth'
import type { Db } from '../db/connection'
import { getSetting } from '../db/settings'
import { intervalJob, registerJob } from '../jobs'
import { clockTick, reminderTick } from '../licence/reminders'
import { clipboardReader, licenceService } from '../licence/runtime'
import type { LicenceService } from '../licence/service'
import { UserFacingError, invalid } from './errors'
import { record } from './input'
import { handle } from './registry'

/** No key, however wrapped in a pasted email, is longer than this. */
const MAX_KEY_INPUT = 20_000

function service(): LicenceService {
  const s = licenceService()
  if (!s) throw new UserFacingError('unavailable', 'The licence check hasn’t started. Restart AETERNA CRM; if this keeps happening, contact Bitopi.')
  return s
}

function keyText(req: unknown): string {
  const key = record(req).key
  if (typeof key !== 'string' || key.trim() === '') throw invalid('Paste the licence key from Bitopi’s email.', 'key')
  if (key.length > MAX_KEY_INPUT) throw invalid('That’s far longer than a licence key. Paste just the key from Bitopi’s email.', 'key')
  return key
}

/** The setup wizard's licence step is done once a key counts here or someone chose the trial. */
export function licenceStepDone(db: Db): boolean {
  if (licenceService()?.hasLicenceKey()) return true
  if ((db.prepare('SELECT 1 FROM licence_keys WHERE kind = ? LIMIT 1').get('term') as unknown) !== undefined) return true
  const chosen = getSetting<{ at?: unknown }>(db, 'licence', 'trialChosen')
  return !!chosen && typeof chosen.at === 'string'
}

/** How many licence keys a person entered on this PC (the key history names them). */
export function keysEnteredBy(db: Db, userId: number): number {
  return (db.prepare('SELECT count(*) AS n FROM licence_keys WHERE entered_by = ?').get(userId) as { n: number }).n
}

export function registerLicenceHandlers(): void {
  // Without a running service (tests that don't start one) the wizard treats the step as it treats any it can't ask about.
  if (licenceService()) registerSetupProbe('licence', licenceStepDone)
  registerPersonLinkCheck({
    id: 'licence.keys',
    count: keysEnteredBy,
    describe: (n) => (n === 1 ? '1 licence key they entered' : `${n.toLocaleString('en-GB')} licence keys they entered`)
  })
  registerJob(intervalJob('licence.clock', { firstRunAfterMs: 20_000, everyMs: 5 * 60_000 }, clockTick))
  registerJob(intervalJob('licence.reminder', { firstRunAfterMs: 90_000, everyMs: 60 * 60_000 }, reminderTick))

  handle('licence.status', (_req, ctx) => service().status(ctx.now()))

  handle('licence.keys', (_req, ctx) => {
    const actor = ctx.requireActor()
    const s = service()
    return { keys: s.keys(ctx.now()), machineCode: s.machineCode, canEnterKeys: roleAtLeast(actor.role, 'manager') }
  })

  handle('licence.check', (req, ctx) => {
    requireRole(ctx.actor, 'manager', 'enter licence keys')
    return service().check(keyText(req), firmName(ctx.db), ctx.now())
  })

  handle('licence.activate', (req, ctx) => {
    const actor = requireRole(ctx.actor, 'manager', 'enter licence keys')
    const result = service().activate(keyText(req), actor, firmName(ctx.db), ctx.now())
    ctx.emit('licence.changed', { readOnly: result.status.readOnly })
    return result
  })

  handle('licence.chooseTrial', (_req, ctx) => {
    const actor = requireRole(ctx.actor, 'manager', 'choose the free trial')
    return service().chooseTrial(actor, ctx.now())
  })

  handle('licence.clipboardKey', async (_req, ctx) => {
    requireRole(ctx.actor, 'manager', 'enter licence keys')
    const read = clipboardReader()
    if (!read) throw new UserFacingError('unavailable', 'The clipboard can’t be read here. Click in the key box and press Ctrl+V instead.')
    let text = ''
    try {
      text = await read()
    } catch {
      text = ''
    }
    return { key: findKeyInText(text.slice(0, MAX_KEY_INPUT)) }
  })
}
