/**
 * Joining the practice on this PC with an invitation code: type the code a
 * partner gave you, see who it is for, choose a username and password, and
 * you are signed in. A code works once, until it expires. Owned by the auth
 * domain.
 *
 * The container (03_UI_Spec §7.1): useInviteFlow() holds the two steps, the
 * check of the code and the account it makes; InviteFlowView draws what it
 * returns.
 */
import { InviteFlowView } from './InviteFlowView'
import { useInviteFlow } from './useInviteFlow'

export function InviteFlow({ onBack }: { onBack: () => void }): JSX.Element {
  return <InviteFlowView {...useInviteFlow(onBack)} />
}
