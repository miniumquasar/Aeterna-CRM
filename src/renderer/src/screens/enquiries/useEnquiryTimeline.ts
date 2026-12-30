/**
 * An enquiry's timeline: state and actions for EnquiryTimelineView.tsx, which
 * draws what this returns (03_UI_Spec §7.1, OD-2 strict). Owned by the intake
 * domain.
 *
 * The channels:
 *  - `enquiries.timeline`: the entries, the newest first, each saying whether
 *    this person may change it. The enquiry's screen reads it again when the
 *    enquiry changes;
 *  - `enquiries.removeEntry`: takes out an entry that was logged by hand,
 *    after asking.
 *
 *   const t = useEnquiryTimeline(enquiry)
 *   <EnquiryTimelineView {...t} dialog={…while one is being logged…} />
 */
import { useState } from 'react'
import type { Enquiry, EnquiryEntry } from '@shared/contracts/intake'
import { isLoggedEntryKind, isOpenEnquiry, type LoggedEntryKind } from '@shared/domain/intake'
import { useApiMutation, useApiQuery, type ApiCallError } from '@renderer/lib/api'
import { useConfirm } from '@renderer/stores/confirm'
import { toast } from '@renderer/stores/toast'
import { ENQUIRY_QUERIES } from './enquiriesKit'

export interface EnquiryTimelineState {
  /** Null while they are being read. */
  entries: EnquiryEntry[] | null
  problem: { error: ApiCallError; retry: () => void; retrying: boolean } | null
  /** The enquiry is open, so it can be added to. */
  canAdd: boolean
  log: (kind: LoggedEntryKind) => void
  change: (entry: EnquiryEntry) => void
  remove: (entry: EnquiryEntry) => void
  /** What is being logged or changed; null while nothing is. */
  logging: { kind: LoggedEntryKind; entry: EnquiryEntry | null } | null
  closeLogging: () => void
  /** Whether a long entry is shown whole. */
  isWhole: (entry: EnquiryEntry) => boolean
  toggleWhole: (entry: EnquiryEntry) => void
}

const ASKED: Record<LoggedEntryKind, string> = { note: 'Remove this note?', call: 'Remove this call?', meeting: 'Remove this meeting?' }

export function useEnquiryTimeline(enquiry: Enquiry): EnquiryTimelineState {
  const read = useApiQuery('enquiries.timeline', { id: enquiry.id })
  const removal = useApiMutation('enquiries.removeEntry', { invalidates: ENQUIRY_QUERIES })
  const confirm = useConfirm()
  const [logging, setLogging] = useState<EnquiryTimelineState['logging']>(null)
  const [whole, setWhole] = useState<ReadonlySet<number>>(() => new Set())

  const remove = async (entry: EnquiryEntry): Promise<void> => {
    if (!isLoggedEntryKind(entry.kind)) return
    const ok = await confirm({ title: ASKED[entry.kind], body: 'It goes from the timeline. This can’t be undone.', confirmLabel: 'Remove', tone: 'danger' })
    if (!ok) return
    removal.mutate({ id: entry.id }, { onSuccess: () => toast.success('Removed'), onError: (err) => toast.error('It couldn’t be removed', { description: err.message }) })
  }

  return {
    entries: read.data ?? null,
    problem: read.isError ? { error: read.error, retry: () => void read.refetch(), retrying: read.isFetching } : null,
    canAdd: isOpenEnquiry(enquiry.status),
    log: (kind) => setLogging({ kind, entry: null }),
    change: (entry) => {
      if (isLoggedEntryKind(entry.kind)) setLogging({ kind: entry.kind, entry })
    },
    remove: (entry) => void remove(entry),
    logging,
    closeLogging: () => setLogging(null),
    isWhole: (entry) => whole.has(entry.id),
    toggleWhole: (entry) =>
      setWhole((ids) => {
        const next = new Set(ids)
        if (!next.delete(entry.id)) next.add(entry.id)
        return next
      })
  }
}
