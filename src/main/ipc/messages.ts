/**
 * The messages domain's handlers (block 11C, 08 §6): the review list. The
 * rules are in src/main/messages/.
 *
 * Every handler here starts with requireEnquiries(), so while the `enquiries`
 * switch is off the domain answers `unavailable` and looks at nothing; its
 * jobs, listeners and kept-record checks are registered only with the switch
 * on. The handlers arrive task by task (docs/06_Plan.md, block 11C): there
 * are none yet.
 */

export function registerMessagesHandlers(): void {
  // No channel yet.
}
