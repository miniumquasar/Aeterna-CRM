/**
 * Practice details: state and actions for PracticeScreenView.tsx, which
 * draws what this returns (03_UI_Spec §7.1, OD-2 strict). Owned by the
 * references domain.
 *
 * The channel, read once: `practice.overview`, the firm's own identifiers
 * with the dates their renewals fall due, the references on the firm record,
 * the authorisation requests and posted codes still waiting on clients, and
 * the practice's own stored logins. The screen saves nothing itself: the
 * reference dialog and the vault panel run their own saves, invalidating
 * through REFERENCE_QUERIES and VAULT_QUERIES, so nothing invalidates here.
 *
 * Also here: the reference dialog, open to add one (from the header or the
 * empty card) or on a row; the figures worked out once from the overview
 * (the firm card's title and line, the firm record's references that are
 * held, the identifiers by group, the requests past their expiry); and where
 * the buttons and rows go.
 *
 *   const s = usePracticeScreen()
 *   <PracticeScreenView {...s} />
 */
import { useState } from 'react'
import type { FirmRecordReference, PracticeIdentifier, PracticeOverview, WaitingAuthorisation } from '@shared/contracts/references'
import { useApiQuery, type ApiCallError } from '@renderer/lib/api'
import { navigate } from '@renderer/stores/router'

/** The overview couldn't be read, with its error and a way to ask again. */
export interface PracticeProblem {
  error: ApiCallError
  retry: () => void
  retrying: boolean
}

/** The firm's identifiers in one group, in the order main lists them. */
export interface PracticeIdentifierGroup {
  category: string
  rows: PracticeIdentifier[]
}

/** What the screen draws, worked out once from the overview as last read. */
export interface PracticeFigures {
  overview: PracticeOverview
  /** The firm card's title: the firm's name, or "The firm" before it is entered. */
  firmTitle: string
  /** The firm card's line: the trading name and the address, or what is still to be entered. */
  firmSubtitle: string
  /** The references on the firm record that are held. */
  heldFirm: FirmRecordReference[]
  /** The firm's identifiers by group, each group in the order it first appears. */
  groups: PracticeIdentifierGroup[]
  /** Requests and posted codes waiting on clients that are past their expiry. */
  waitingOverdue: number
}

/** The reference dialog, open on an identifier, or with none to add one. */
export interface PracticeIdentifierDialog {
  identifier: PracticeIdentifier | null
}

/** Where the screen's buttons and rows go. */
export interface PracticeLinks {
  /** Settings → Firm details. */
  firm: () => void
  /** The client's References tab, for a request or code waiting on them. */
  waiting: (row: WaitingAuthorisation) => void
}

export interface PracticeScreenState {
  /** The figures as last read, or null before the first answer. */
  figures: PracticeFigures | null
  /** The overview couldn't be read. */
  problem: PracticeProblem | null
  /** The reference dialog; null when shut. */
  dialog: PracticeIdentifierDialog | null
  /** Opens the reference dialog on an identifier, or with null to add one. */
  openIdentifier: (identifier: PracticeIdentifier | null) => void
  closeIdentifier: () => void
  open: PracticeLinks
}

const OPEN: PracticeLinks = {
  firm: () => navigate('settings', { section: 'firm' }),
  waiting: (row) => navigate('clientFile', { clientId: row.client.id, tab: 'references' })
}

/** The figures the screen draws, from the overview. */
function figuresOf(o: PracticeOverview): PracticeFigures {
  const firm = o.firm.details
  const address = firm ? [firm.addressLine1, firm.addressLine2, firm.town, firm.county, firm.postcode].filter(Boolean).join(', ') : ''
  const categories = [...new Set(o.identifiers.map((i) => i.categoryLabel))]
  return {
    overview: o,
    firmTitle: firm?.name ?? 'The firm',
    firmSubtitle: firm ? [firm.tradingName ? `Trading as ${firm.tradingName}` : null, address || null].filter(Boolean).join(' · ') || 'Address not entered yet' : 'The firm’s details haven’t been entered yet.',
    heldFirm: o.fromFirm.filter((f) => f.value),
    groups: categories.map((category) => ({ category, rows: o.identifiers.filter((i) => i.categoryLabel === category) })),
    waitingOverdue: o.waiting.filter((w) => w.overdue).length
  }
}

export function usePracticeScreen(): PracticeScreenState {
  const q = useApiQuery('practice.overview', undefined)
  const [dialog, setDialog] = useState<PracticeIdentifierDialog | null>(null)

  return {
    figures: q.data ? figuresOf(q.data) : null,
    problem: q.isError ? { error: q.error, retry: () => void q.refetch(), retrying: q.isFetching } : null,
    dialog,
    openIdentifier: (identifier) => setDialog({ identifier }),
    closeIdentifier: () => setDialog(null),
    open: OPEN
  }
}
