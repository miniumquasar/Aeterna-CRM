/**
 * The handlers of proposals and letters (block 11H, 08 §10). The rules are in
 * src/main/intake/letters/. Owned by the intake domain.
 *
 * Every handler here starts with requireLetters(), so while the `letters`
 * switch or client folders are off they answer `unavailable` and look at
 * nothing.
 */
import type { Actor } from '@shared/domain/roles'
import { registerPersonLinkCheck } from '../auth'
import { requireLetters } from '../files/switch'
import { countMadeFor, countWrittenBy } from '../intake/letters/letters'
import { letterSettings, saveLetterSettings } from '../intake/letters/settings'
import { registerClientDeleteCheck } from '../records/clients'
import { many } from '../records/comms/common'
import type { HandlerContext } from './context'
import { handle } from './registry'

/** Who is calling, once the switches are known to be on. */
function caller(ctx: HandlerContext): Actor {
  requireLetters()
  return ctx.requireActor()
}

export function registerLettersHandlers(): void {
  // What was made is kept whichever way the switch stands: the records are there either way.
  registerClientDeleteCheck({ id: 'intake.letters', count: countMadeFor, describe: (n) => many(n, 'proposal or letter', 'proposals and letters'), tables: ['letters'] })
  registerPersonLinkCheck({ id: 'intake.letters', count: countWrittenBy, describe: (n) => many(n, 'proposal or letter they wrote', 'proposals and letters they wrote') })

  handle('letters.settings', (_req, ctx) => {
    caller(ctx)
    return letterSettings(ctx.db)
  })
  handle('letters.saveSettings', (req, ctx) => saveLetterSettings(ctx.db, caller(ctx), req, ctx.now()))
}
