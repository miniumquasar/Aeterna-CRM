/**
 * The client file's AML tab: state and actions for ClientAmlTabView.tsx,
 * which draws what this returns (03_UI_Spec §7.1, OD-2 strict). Owned by
 * the aml domain.
 *
 * The channel:
 *  - `aml.forClient`: the client's standing from its latest check, the
 *    retention rule, and every check on file, newest first.
 *
 * The tab saves nothing itself: the check's dialog (AmlCheckDialog) saves,
 * and invalidates through AML_QUERIES.
 *
 * Also here: the latest check, the words of the "kept on file" banner for a
 * client the practice no longer acts for, and which check the dialog is
 * open on (a new one starting as a review once a check is on file, as
 * customer due diligence before), with the client a new check is for.
 *
 *   const s = useClientAmlTab(clientId)
 *   <ClientAmlTabView {...s} dialog={s.open && <AmlCheckDialog check={s.open.check} client={s.client} defaultKind={s.newKind} onClose={s.closeCheck} />} />
 */
import { useState } from 'react'
import type { AmlCheck, ClientAml } from '@shared/contracts/aml'
import { AML_RETENTION_YEARS, type AmlCheckKind } from '@shared/domain/aml'
import { useApiQuery, type ApiCallError } from '@renderer/lib/api'
import { formatDate } from '@renderer/lib/format'

/** The check the dialog is open on: null for a new one. */
export interface OpenClientAmlCheck {
  check: AmlCheck | null
}

export interface ClientAmlTabState {
  /** Why the checks couldn't be read; null otherwise. */
  problem: { error: ApiCallError; retry: () => void; retrying: boolean } | null
  /** The client's AML file, once it has come. */
  data: ClientAml | undefined
  /** The newest check on file, or null when none is recorded. */
  latest: AmlCheck | null
  /** The banner for a client the practice no longer acts for, or null while it acts for them. */
  keptOnFile: { title: string; body: string } | null
  /** The client a new check is recorded for, once the file has come. */
  client: { id: number; name: string; code: string } | null
  /** What a new check starts as: a review once a check is on file, customer due diligence before. */
  newKind: AmlCheckKind
  /** The check the dialog is open on, or null while it is closed. */
  open: OpenClientAmlCheck | null
  /** Record a check or a review: the dialog opens on a new one. */
  recordCheck: () => void
  /** Open a check on file to edit. */
  openCheck: (check: AmlCheck) => void
  closeCheck: () => void
}

/** The "kept on file" banner's words, for a client the practice no longer acts for. */
function keptOnFileWords(d: ClientAml): { title: string; body: string } | null {
  const r = d.retention
  if (!r.noLonger) return null
  return {
    title: `Kept on file${r.keepUntil ? ` until ${formatDate(r.keepUntil)}` : ''}`,
    body: r.keepUntil
      ? `The practice no longer acts for ${d.client.name}${r.relationshipEndedOn ? ` (the relationship ended ${formatDate(r.relationshipEndedOn)})` : ''}. AML records are kept for ${AML_RETENTION_YEARS} years after that${r.deletable ? '; the period has passed, so a partner may delete them' : ''}.`
      : `The practice no longer acts for ${d.client.name}. AML records are kept for ${AML_RETENTION_YEARS} years after the relationship ends: enter the date it ended on the client’s record so the retention period is known.`
  }
}

export function useClientAmlTab(clientId: number): ClientAmlTabState {
  const q = useApiQuery('aml.forClient', { clientId })
  const [open, setOpen] = useState<OpenClientAmlCheck | null>(null)
  const d = q.data
  const latest = d?.checks[0] ?? null

  return {
    problem: q.isError ? { error: q.error, retry: () => void q.refetch(), retrying: q.isFetching } : null,
    data: d,
    latest,
    keptOnFile: d ? keptOnFileWords(d) : null,
    client: d ? { id: d.client.id, name: d.client.name, code: d.client.code } : null,
    newKind: latest ? 'review' : 'cdd',
    open,
    recordCheck: () => setOpen({ check: null }),
    openCheck: (check) => setOpen({ check }),
    closeCheck: () => setOpen(null)
  }
}
