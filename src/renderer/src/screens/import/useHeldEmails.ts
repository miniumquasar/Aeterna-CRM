/**
 * The Email addresses tab of Import corrections (07 §4.2, §4.4): state and
 * actions for HeldEmailsTab.tsx, which draws what this returns (03_UI_Spec
 * §7.1, OD-2 strict). Owned by the import domain. Partners only (OD-19 (a)):
 * the route asks for a partner, and main refuses everyone else.
 *
 * The channels:
 *  - `import.heldList { kind: 'email', search }`: the email rows the import
 *    held back, in every state, each address masked in the main process
 *    ('j•••@example.org'), never in clear; the search matches where the row
 *    came from, the workbook's CLIENT_ID and the address's domain;
 *  - `import.revealHeld`: one row in clear, through `withReauth` with the
 *    action 'show a held email address' (HELD_REVEAL_ACTIONS), so a refusal
 *    for want of a recent password asks for it and tries once more, and a
 *    cancelled question shows nothing and says nothing (07 §4.4). What is
 *    shown lives only in this hook, goes when the tab does, and is never
 *    copied to the clipboard; main records the look without the value;
 *  - `import.discardHeld`: the ticked rows still held, or every row still
 *    held that wasn't shown here (*Discard all unreviewed*), after asking
 *    (tone danger), at most HELD_DISCARD_MAX ids a call, invalidating the
 *    list and the summary behind the tiles;
 *  - **Attach to a client…** opens AttachHeldDialog (useAttachHeld.ts calls
 *    `import.attributeHeld`) for one row still held: this hook holds which
 *    row, as it was when opened, so the dialog stays on it while the list
 *    refreshes behind it after the attachment.
 *
 * Showing and discarding both stay open while AETERNA CRM is read-only
 * (P5.23; 07 §10: a look, and deleting held personal data), so the tab
 * draws them as plain buttons, not WriteButtons, which would refuse them.
 * Attaching is refused while read-only, so Attach to a client… is one.
 *
 *   const h = useHeldEmails()
 *   if (h.state === 'ready') h.show(row.id)
 */
import { useState } from 'react'
import { keepPreviousData } from '@tanstack/react-query'
import { HELD_DISCARD_MAX, HELD_REVEAL_ACTIONS, type HeldEmailValue, type HeldRow } from '@shared/contracts/import'
import { ReauthCancelled, withReauth } from '@renderer/components/session/reauth'
import type { RowKey } from '@renderer/components/ui'
import { useConfirm } from '@renderer/stores/confirm'
import { toast } from '@renderer/stores/toast'
import { call, errorMessage, useApiMutation, useApiQuery } from '@renderer/lib/api'
import { formatCount, plural } from '@renderer/lib/format'
import { useDebounced } from '@renderer/lib/hooks'

/** Which discard is under way: the ticked rows, or every row not reviewed here. */
export type HeldEmailsDiscarding = 'ticked' | 'unreviewed' | null

export interface HeldEmailsReady {
  state: 'ready'
  /** The listed rows, in the workbook's order. */
  rows: readonly HeldRow[]
  /** Rows shown in clear on this visit, by id; only while the row is still held. */
  shown: ReadonlyMap<number, HeldEmailValue>
  /** The row whose value is being fetched, or null. */
  showing: number | null
  /** Shows one row in clear, asking for the password again when main wants it. */
  show: (id: number) => void
  /** Folds a shown row back to its masked form. */
  hide: (id: number) => void
  /** What is typed in the search box. */
  search: string
  setSearch: (value: string) => void
  /** The rows answer a search (or are the last answer while the next is read), so an empty list isn't "nothing held". */
  filtered: boolean
  /** The ticked rows. */
  selected: ReadonlySet<RowKey>
  setSelected: (keys: Set<RowKey>) => void
  /** Rows still held, of those listed. */
  held: number
  /** Ticked rows still held: what Discard takes. */
  tickedHeld: number
  /** Rows still held that weren't shown here: what Discard all unreviewed takes. */
  unreviewed: number
  /** Asks, then discards the ticked rows still held. */
  discardTicked: () => void
  /** Asks, then discards every listed row still held that wasn't shown here. */
  discardUnreviewed: () => void
  discarding: HeldEmailsDiscarding
  /** The row Attach to a client… was pressed on, as it was then, or null. */
  attaching: HeldRow | null
  /** Opens Attach to a client… for one row still held. */
  attach: (id: number) => void
  closeAttach: () => void
}

export type HeldEmailsState = { state: 'loading' } | { state: 'error'; error: unknown; retry: () => void; retrying: boolean } | HeldEmailsReady

/** "1 email address" / "12 email addresses". */
const addresses = (n: number): string => plural(n, 'email address', 'email addresses')

/** The toast after a discard: how many went, and any left as they were. */
function sayDiscarded(discarded: number, skipped: number): void {
  const title = discarded === 0 ? 'No email address was discarded' : discarded === 1 ? 'The email address was discarded' : `${formatCount(discarded)} email addresses were discarded`
  const left = skipped === 1 ? 'it was' : 'they were'
  toast.success(title, {
    description: skipped
      ? `${plural(skipped, 'row')} had already been attached, discarded or deleted, so ${left} left as ${left}.`
      : `${discarded === 1 ? 'Its value is' : 'Their values are'} deleted, and the audit log records each discard, never the address.`
  })
}

export function useHeldEmails(): HeldEmailsState {
  const [search, setSearch] = useState('')
  const query = useDebounced(search.trim(), 150)
  const list = useApiQuery('import.heldList', { kind: 'email', search: query || null }, { placeholderData: keepPreviousData })
  const [selected, setSelected] = useState<ReadonlySet<RowKey>>(() => new Set())
  const [shown, setShown] = useState<ReadonlyMap<number, HeldEmailValue>>(() => new Map())
  /** Every row shown on this visit, kept after it is folded away: the reviewed ones. */
  const [reviewed, setReviewed] = useState<ReadonlySet<number>>(() => new Set())
  const [showing, setShowing] = useState<number | null>(null)
  const [discarding, setDiscarding] = useState<HeldEmailsDiscarding>(null)
  const [attaching, setAttaching] = useState<HeldRow | null>(null)
  const confirm = useConfirm()
  const discard = useApiMutation('import.discardHeld', { invalidates: ['import.heldList', 'import.heldSummary'] })

  if (list.isPending) return { state: 'loading' }
  if (list.isError) return { state: 'error', error: list.error, retry: () => void list.refetch(), retrying: list.isFetching }

  const rows = list.data
  const stillHeld = rows.filter((r) => r.status === 'held')
  const tickedIds = stillHeld.filter((r) => selected.has(r.id)).map((r) => r.id)
  const unreviewedIds = stillHeld.filter((r) => !reviewed.has(r.id)).map((r) => r.id)
  const heldIds = new Set(stillHeld.map((r) => r.id))
  const shownHeld = new Map([...shown].filter(([id]) => heldIds.has(id)))

  const show = async (id: number): Promise<void> => {
    if (shown.has(id) || showing !== null) return
    setShowing(id)
    try {
      const r = await withReauth(() => call('import.revealHeld', { id }), { action: HELD_REVEAL_ACTIONS.email })
      if (r.value.kind !== 'email') return
      const value = r.value
      setShown((s) => new Map(s).set(id, value))
      setReviewed((s) => new Set(s).add(id))
      toast.info('This look is recorded in the audit log', { description: r.sourceRef })
    } catch (err) {
      // Cancelled: nothing shown and nothing recorded, so nothing to say (07 §4.4).
      if (!(err instanceof ReauthCancelled)) toast.error('The email address couldn’t be shown', { description: errorMessage(err) })
    } finally {
      setShowing(null)
    }
  }

  const hide = (id: number): void =>
    setShown((s) => {
      const next = new Map(s)
      next.delete(id)
      return next
    })

  /** Discards the ids, HELD_DISCARD_MAX at a time, then says what went. */
  const run = async (ids: number[], which: Exclude<HeldEmailsDiscarding, null>): Promise<void> => {
    setDiscarding(which)
    let discarded = 0
    let skipped = 0
    try {
      for (let i = 0; i < ids.length; i += HELD_DISCARD_MAX) {
        const r = await discard.mutateAsync({ ids: ids.slice(i, i + HELD_DISCARD_MAX) })
        discarded += r.discarded
        skipped += r.skipped
      }
      sayDiscarded(discarded, skipped)
    } catch (err) {
      if (discarded) sayDiscarded(discarded, skipped)
      toast.error('The email addresses couldn’t all be discarded', { description: errorMessage(err) })
    } finally {
      const gone = new Set(ids)
      setSelected((s) => new Set([...s].filter((k) => typeof k !== 'number' || !gone.has(k))))
      setShown((s) => new Map([...s].filter(([id]) => !gone.has(id))))
      setDiscarding(null)
    }
  }

  const discardTicked = async (): Promise<void> => {
    const ids = tickedIds
    if (!ids.length || discarding) return
    const one = ids.length === 1
    const yes = await confirm({
      title: one ? 'Discard this email address?' : `Discard ${formatCount(ids.length)} email addresses?`,
      body: `${one ? 'The address, its name on record and the workbook’s notes are' : 'Each address, its name on record and the workbook’s notes are'} deleted for good. The audit log records the discard, never the address, and importing the workbook again doesn’t bring ${one ? 'it' : 'them'} back.`,
      confirmLabel: one ? 'Discard it' : `Discard ${formatCount(ids.length)}`,
      tone: 'danger'
    })
    if (yes) await run(ids, 'ticked')
  }

  const discardUnreviewed = async (): Promise<void> => {
    const ids = unreviewedIds
    if (!ids.length || discarding) return
    const kept = stillHeld.length - ids.length
    const yes = await confirm({
      title: ids.length === 1 ? 'Discard the email address you haven’t reviewed?' : `Discard the ${formatCount(ids.length)} email addresses you haven’t reviewed?`,
      body:
        `Every address still held${query ? ' that matches the search' : ''} and not shown here is deleted for good, with its name on record and the workbook’s notes. ` +
        (kept ? `The ${kept === 1 ? 'one' : formatCount(kept)} you showed ${kept === 1 ? 'stays' : 'stay'} held, to attach or discard on ${kept === 1 ? 'its' : 'their'} own. ` : '') +
        'The audit log records each discard, never the address.',
      confirmLabel: `Discard ${addresses(ids.length)}`,
      tone: 'danger'
    })
    if (yes) await run(ids, 'unreviewed')
  }

  return {
    state: 'ready',
    rows,
    shown: shownHeld,
    showing,
    show: (id) => void show(id),
    hide,
    search,
    setSearch,
    filtered: query !== '' || list.isPlaceholderData,
    selected,
    setSelected,
    held: stillHeld.length,
    tickedHeld: tickedIds.length,
    unreviewed: unreviewedIds.length,
    discardTicked: () => void discardTicked(),
    discardUnreviewed: () => void discardUnreviewed(),
    discarding,
    attaching,
    attach: (id) => setAttaching(stillHeld.find((r) => r.id === id) ?? null),
    closeAttach: () => setAttaching(null)
  }
}
