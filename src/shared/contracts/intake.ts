/**
 * Enquiries: people who have asked about the practice's services and are not
 * clients (block 11C, docs/08_Client_Files_Messages_Onboarding.md §6;
 * OD-154), each with an owner, a status, a timeline and a folder, until it is
 * converted to a client or lost and erased. Owned by the intake domain, which
 * block 11G's onboarding will extend.
 *
 * Every channel here answers `unavailable` while the `enquiries` switch is off
 * (src/shared/files-and-messages.ts). The channels arrive task by task
 * (docs/06_Plan.md, block 11C); this file starts with none.
 */
import type { ChannelTable } from '../ipc/spec'

/** The intake domain's channels: none yet. */
export type IntakeContract = Record<never, never>

export const intakeChannels = {} as const satisfies ChannelTable<IntakeContract>
