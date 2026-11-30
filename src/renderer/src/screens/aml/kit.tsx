/**
 * Small pieces the AML tab, the client file's AML tab, the Data issues
 * screen, the client file's Issues tab and the audit log share: the status
 * pills, the review date with how far off it is, the screening words, the
 * queries a change makes stale, and a "when" cell. Owned by the aml domain.
 *
 * The drawn pieces are in AmlKitView.tsx and re-exported here, so importers
 * do not change.
 */
import { useState } from 'react'
import type { AmlRevealResult } from '@shared/contracts/aml'
import { REAUTH_ACTIONS } from '@shared/contracts/auth'
import type { Channel } from '@shared/ipc/contract'
import { toast } from '@renderer/components/ui'
import { ReauthCancelled, withReauth } from '@renderer/components/session/reauth'
import { useApiMutation } from '@renderer/lib/api'
import { copyText } from '@renderer/screens/clients/kit/ui'
import { SealedIdNumberView } from './AmlKitView'

export { AmlStateBadge, IssueStatusBadge, OutcomeBadge, ReviewCell, RiskBadge, ScreeningBadge, SealedIdNumberView, SeverityBadge, WhenCell, orDash, screeningWords } from './AmlKitView'
export type { SealedIdNumberViewProps } from './AmlKitView'

/** Every query a change to an AML check can affect. */
export const AML_QUERIES: readonly Channel[] = ['aml.list', 'aml.summary', 'aml.forClient', 'aml.get', 'onboarding.gaps', 'onboarding.forClient', 'clients.deleteCheck']

/** Every query a change to an issue can affect. */
export const ISSUE_QUERIES: readonly Channel[] = ['issues.list', 'issues.summary', 'issues.get']

/** The design system's fact, under the name this kit's screens use (D-05). */
export { Fact } from '@renderer/components/ui'

/**
 * The sealed ID document number of a check: dots until shown with the eye
 * (which the main process records in the audit log), with a copy button,
 * drawn by SealedIdNumberView.
 * It is shown only to a manager or a partner who entered their password
 * lately: a refusal for want of it asks for the password and tries once more.
 */
export function SealedIdNumber({ checkId, set, label = 'ID document number' }: { checkId: number; set: boolean; label?: string }): JSX.Element {
  const [shown, setShown] = useState<string | null>(null)
  const look = useApiMutation('aml.reveal')
  const open = async (): Promise<string | null> => {
    if (shown) return shown
    let r: AmlRevealResult
    try {
      // The number asks for the password again when it wasn't given lately (OD-7); the question is answered here, not as an error.
      r = await withReauth(() => look.mutateAsync({ id: checkId }), { action: REAUTH_ACTIONS.idNumber })
    } catch (err) {
      if (!(err instanceof ReauthCancelled)) toast.error(`The ${label.toLowerCase()} couldn’t be shown`, { description: err instanceof Error ? err.message : String(err) })
      return null
    }
    if (!r.value) return null
    setShown(r.value)
    return r.value
  }
  return (
    <SealedIdNumberView
      label={label}
      held={set}
      shown={shown}
      busy={look.isPending}
      onReveal={() => void open()}
      onHide={() => setShown(null)}
      onCopy={() => {
        void open().then((v) => {
          if (v) void copyText(v, label)
        })
      }}
    />
  )
}
