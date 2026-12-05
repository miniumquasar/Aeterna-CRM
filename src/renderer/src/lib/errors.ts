/**
 * A refused call, and the sentence any error is shown as.
 *
 * Kept apart from `api.ts` so that a presentational component (`LoadProblem`)
 * can word an error without pulling in react-query and the demo backend; it
 * takes only types. `api.ts` throws this class from `call()` and re-exports
 * both names, so there is one class for `instanceof` (P3.170n, OD-121 (a)).
 */
import type { Channel } from '@shared/ipc/contract'
import type { ApiError, ErrorCode } from '@shared/ipc/result'

/** A refused call, as react-query sees it. */
export class ApiCallError extends Error {
  readonly code: ErrorCode
  readonly field?: string
  readonly channel: Channel

  constructor(error: ApiError, channel: Channel) {
    super(error.message)
    this.name = 'ApiCallError'
    this.code = error.code
    this.channel = channel
    if (error.field !== undefined) this.field = error.field
  }
}

/** A sentence for any error: the contract's message, or a general one. */
export function errorMessage(error: unknown): string {
  if (error instanceof ApiCallError) return error.message
  return 'Something went wrong. Try again, and if it keeps happening, restart AETERNA CRM.'
}
