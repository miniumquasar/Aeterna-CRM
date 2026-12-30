/**
 * The intake domain's handlers (block 11C, 08 §6): enquiries, from the first
 * note of one until it is a client or is erased. The rules are in
 * src/main/intake/.
 *
 * Every handler here starts with requireEnquiries(), so while the `enquiries`
 * switch is off the domain answers `unavailable` and looks at nothing; its
 * jobs, listeners and kept-record checks are registered only with the switch
 * on. The handlers arrive task by task (docs/06_Plan.md, block 11C).
 */
import type { Actor } from '@shared/domain/roles'
import { requireEnquiries } from '../files/switch'
import { findDuplicates } from '../intake/duplicates'
import { getEnquiry } from '../intake/enquiries'
import { listEnquiries } from '../intake/list'
import { enquiryTimeline } from '../intake/timeline'
import type { HandlerContext } from './context'
import { record, requiredId } from './input'
import { handle } from './registry'

/** Who is calling, once the switch is known to be on. */
function caller(ctx: HandlerContext): Actor {
  requireEnquiries()
  return ctx.requireActor()
}

const enquiryIdOf = (req: unknown): number => requiredId(record(req).id, 'id', 'The enquiry')

export function registerIntakeHandlers(): void {
  handle('enquiries.list', (req, ctx) => listEnquiries(ctx.db, caller(ctx), req))
  handle('enquiries.get', (req, ctx) => getEnquiry(ctx.db, caller(ctx), enquiryIdOf(req)))
  handle('enquiries.duplicates', (req, ctx) => findDuplicates(ctx.db, caller(ctx), req))
  handle('enquiries.timeline', (req, ctx) => enquiryTimeline(ctx.db, caller(ctx), enquiryIdOf(req)))
}
