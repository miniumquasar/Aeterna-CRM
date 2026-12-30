/**
 * The intake domain's handlers (block 11C, 08 §6): enquiries, from the first
 * note of one until it is a client or is erased. The rules are in
 * src/main/intake/.
 *
 * Every handler here starts with requireEnquiries(), so while the `enquiries`
 * switch is off the domain answers `unavailable` and looks at nothing; its
 * jobs, listeners and kept-record checks are registered only with the switch
 * on. The handlers arrive task by task (docs/06_Plan.md, block 11C): there
 * are none yet.
 */

export function registerIntakeHandlers(): void {
  // No channel yet.
}
