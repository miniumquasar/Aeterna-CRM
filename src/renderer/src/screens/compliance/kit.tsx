/**
 * Small pieces the Deadlines screen, the client file's Deadlines tab, the
 * HMRC tab and Onboarding gaps share: the status pill, the due date with
 * how far off it is, a filter chip with its count, the queries a change
 * makes stale, and the close / reopen actions with Undo. Owned by the
 * compliance domain.
 *
 * The drawn pieces are in ComplianceKitView.tsx and the state and actions
 * in useComplianceKit.ts; both are re-exported here, so importers do not
 * change.
 */
export { Chip, DeadlineName, DeadlineStatusBadge, DueCell, statusWords } from './ComplianceKitView'
export { COMPLIANCE_QUERIES, useDeadlineActions, useToday, type DeadlineActions } from './useComplianceKit'
