/**
 * The messages domain's handlers (block 11C, 08 §6): the review list. The
 * rules are in src/main/messages/.
 *
 * Every handler here starts with requireEnquiries(), so while the `enquiries`
 * switch is off the domain answers `unavailable` and looks at nothing; its
 * jobs, listeners and kept-record checks are registered only with the switch
 * on. The handlers arrive task by task (docs/06_Plan.md, block 11C).
 */
import type { Actor } from '@shared/domain/roles'
import { requireEnquiries } from '../files/switch'
import { candidatesFor } from '../messages/match'
import { heldMessage, heldMessages } from '../messages/messages'
import type { HandlerContext } from './context'
import { record, requiredId } from './input'
import { handle } from './registry'

/** Who is calling, once the switch is known to be on. */
function caller(ctx: HandlerContext): Actor {
  requireEnquiries()
  return ctx.requireActor()
}

const messageIdOf = (req: unknown): number => requiredId(record(req).id, 'id', 'The message')

export function registerMessagesHandlers(): void {
  handle('messages.held', (req, ctx) => heldMessages(ctx.db, caller(ctx), req))
  handle('messages.get', (req, ctx) => heldMessage(ctx.db, caller(ctx), messageIdOf(req)))
  handle('messages.candidates', (req, ctx) => candidatesFor(ctx.db, caller(ctx), messageIdOf(req)))
}
