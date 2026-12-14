/**
 * One conversation, newest first: the emails and WhatsApp messages sent,
 * and the calls, meetings, notes and messages received that were logged.
 * Each item shows what it was, when, who with, what happened to it and
 * where its follow-up stands; a follow-up can be marked done (with Undo),
 * a logged item changed, and any item removed. Used by the Communications
 * screen and the client file. Owned by the comms domain.
 *
 * The container: useTimeline() holds the state and the calls, and
 * TimelineView draws them (03_UI_Spec §7.1, OD-2 strict).
 */
import { TimelineView } from './TimelineView'
import { useTimeline, type TimelineProps } from './useTimeline'

export type { TimelineProps } from './useTimeline'

export function Timeline(props: TimelineProps): JSX.Element {
  return <TimelineView {...props} {...useTimeline()} />
}
