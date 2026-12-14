/**
 * Small pieces the comms screens share: the icon and words for each kind of
 * item, the status and follow-up pills, the form dialog every comms record
 * uses (its save button explains itself while read-only), the merge-field
 * picker, who a message can go to, and the queries a change makes stale.
 * Owned by the comms domain.
 *
 * The drawn pieces are in CommsKitView.tsx and the state and queries in
 * useCommsKit.ts; both are re-exported here, so importers do not change.
 */
export { CHANNEL_ICONS, ChannelIcon, CommsFormDialog, FollowUpBadge, MergeFieldPicker, StatusBadge, Sub, happenedWords, itemTitle, kindWords } from './CommsKitView'
export type { CommsFormDialogProps } from './CommsKitView'
export { COMMS_QUERIES, emailRecipients, insertAt, phoneRecipients, useEmailStatus, useToday, type Recipient } from './useCommsKit'

/** The design system's form problem and field pair, under the names this kit's screens use (D-05). */
export { FormProblem as Problem, FieldPair as Pair } from '@renderer/components/ui'
