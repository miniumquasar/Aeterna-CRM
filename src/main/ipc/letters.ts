/**
 * What holds a client's record, and a person's, while letters were made for
 * the one or by the other (block 11H, 08 §10). The rules are in
 * src/main/intake/letters/. Owned by the intake domain.
 */
import { registerPersonLinkCheck } from '../auth'
import { countMadeFor, countWrittenBy } from '../intake/letters/letters'
import { registerClientDeleteCheck } from '../records/clients'
import { many } from '../records/comms/common'

export function registerLettersHandlers(): void {
  // What was made is kept whichever way the switch stands: the records are there either way.
  registerClientDeleteCheck({ id: 'intake.letters', count: countMadeFor, describe: (n) => many(n, 'proposal or letter', 'proposals and letters'), tables: ['letters'] })
  registerPersonLinkCheck({ id: 'intake.letters', count: countWrittenBy, describe: (n) => many(n, 'proposal or letter they wrote', 'proposals and letters they wrote') })
}
