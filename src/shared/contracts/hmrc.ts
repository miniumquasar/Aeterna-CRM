/**
 * The HMRC integration's channels. Owned by the integrations domain
 * (docs/DOMAINS.md) and spread into the integrations contract
 * (`./integrations.ts`), so `src/shared/ipc/contract.ts` and the preload never
 * change for it (07 §26.1, Contract).
 *
 * The `hmrc.*` area is compliance's submission log (`hmrc.list`, `hmrc.get`,
 * `hmrc.save`, `hmrc.delete` in `./compliance.ts`) and stays there. The
 * integration's areas are `hmrcConnection.*`, `hmrcAgent.*`, `hmrcVat.*`,
 * `hmrcItsa.*`, `hmrcPay.*`, `hmrcApiLog.*`, `hmrcSync.*` and
 * `hmrcSandbox.*`; each channel is declared here, handled in
 * `src/main/ipc/hmrc.ts` and classified in the access matrix in one task
 * (07 §33).
 *
 * Empty for now: the channels arrive with the tasks that handle them.
 */
import type { ChannelTable } from '../ipc/spec'

export interface HmrcContract {}

export const hmrcChannels = {} as const satisfies ChannelTable<HmrcContract>
