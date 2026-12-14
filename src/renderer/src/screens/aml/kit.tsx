/**
 * Small pieces the AML tab, the client file's AML tab, the Data issues
 * screen, the client file's Issues tab and the audit log share: the status
 * pills, the review date with how far off it is, the screening words, the
 * queries a change makes stale, a "when" cell, and the sealed ID document
 * number. Owned by the aml domain.
 *
 * The drawn pieces are in AmlKitView.tsx and the state and actions in
 * useAmlKit.ts; both are re-exported here, so importers do not change.
 * SealedIdNumber keeps its name and props: it takes its state from the hook
 * and draws its view.
 */
import { SealedIdNumberView } from './AmlKitView'
import { useSealedIdNumber } from './useAmlKit'

export { AmlStateBadge, IssueStatusBadge, OutcomeBadge, ReviewCell, RiskBadge, ScreeningBadge, SealedIdNumberView, SeverityBadge, WhenCell, orDash, screeningWords } from './AmlKitView'
export type { SealedIdNumberViewProps } from './AmlKitView'
export { AML_QUERIES, ISSUE_QUERIES, useSealedIdNumber, type SealedIdNumberState } from './useAmlKit'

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
  const number = useSealedIdNumber(checkId, label)
  return <SealedIdNumberView label={label} held={set} {...number} />
}
