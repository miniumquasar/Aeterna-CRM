/**
 * Import corrections, the Email addresses tab (07 §4.2, §4.4): the email
 * rows the import held back, one a row with tick boxes (Row, Match words,
 * Client ref, Address masked, Expires, Status); **Show** on a held row
 * expands it to the address, the name on record and the workbook's notes,
 * after the password when main asks for it; **Discard** takes the ticked
 * rows and **Discard all unreviewed** every row still held that wasn't
 * shown here, each after asking. The address is never drawn until Show
 * answers, and never copied. Both actions stay open while read-only (P5.23;
 * 07 §10), so they are plain buttons. Visual only: every call and all state
 * are in useHeldEmails.ts. Owned by the import domain.
 */
import { CircleCheck, Eye, EyeOff, Mail, SearchX, Trash2 } from 'lucide-react'
import type { HeldEmailValue, HeldRow, HeldRowStatus } from '@shared/contracts/import'
import { EmptyState, Fact, GlassBadge, GlassButton, GlassTable, Loading, LoadProblem, Reference, SearchInput, type BadgeTone, type Column } from '@renderer/components/ui'
import { formatCount, formatDate } from '@renderer/lib/format'
import { useHeldEmails, type HeldEmailsReady } from './useHeldEmails'

/** A held row's state, in words and a tone; the words say what the tone means. */
const STATUS: Record<HeldRowStatus, { label: string; tone: BadgeTone }> = {
  held: { label: 'Held', tone: 'warning' },
  attributed: { label: 'Attached', tone: 'success' },
  discarded: { label: 'Discarded', tone: 'neutral' },
  expired: { label: 'Deleted on its date', tone: 'neutral' }
}

const muted = (text: string): JSX.Element => <span className="text-fg-subtle">{text}</span>

export default function HeldEmailsTab(): JSX.Element {
  const h = useHeldEmails()
  if (h.state === 'loading') return <Loading label="Reading the email addresses the import held back…" />
  if (h.state === 'error') return <LoadProblem title="The held email addresses couldn’t be read" error={h.error} onRetry={h.retry} retrying={h.retrying} />
  if (h.rows.length === 0 && !h.filtered) return <EmptyState size="sm" icon={Mail} tone="success" title="No email addresses are held" />
  return (
    <div className="flex flex-col gap-3">
      {h.held === 0 && !h.filtered && (
        <EmptyState size="sm" icon={CircleCheck} tone="success" title="No email addresses are held" body="Every one the import held back has been attached, discarded or deleted on its date; the rows below say which." />
      )}
      <Toolbar h={h} />
      <GlassTable
        caption="Email addresses the import held back"
        columns={columnsOf(h)}
        rows={h.rows}
        rowKey={(r) => r.id}
        rowLabel={(r) => r.sourceRef}
        selectedKeys={h.selected}
        onSelectionChange={h.setSelected}
        dense
        empty={<EmptyState size="sm" icon={SearchX} title="No held email address matches the search" body="The search looks at where the row came from, the workbook’s CLIENT_ID and the address’s domain." />}
      />
    </div>
  )
}

/** The search and the two discards. */
function Toolbar({ h }: { h: HeldEmailsReady }): JSX.Element {
  return (
    <div className="flex flex-wrap items-center gap-2" role="region" aria-label="Actions on the held email addresses" data-print="hide">
      <SearchInput value={h.search} onChange={h.setSearch} label="Search the held email addresses" placeholder="Row, client ref or domain" size="sm" className="w-full sm:w-72" />
      <span className="text-[13px] text-fg-muted" aria-live="polite">
        {h.tickedHeld ? `${formatCount(h.tickedHeld)} ticked` : h.held ? 'Tick rows to discard them' : null}
      </span>
      <GlassButton
        size="sm"
        variant="danger"
        icon={Trash2}
        className="ml-auto"
        disabled={h.tickedHeld === 0 || (h.discarding !== null && h.discarding !== 'ticked')}
        loading={h.discarding === 'ticked'}
        onClick={h.discardTicked}
        data-testid="held-emails-discard"
      >
        {h.tickedHeld ? `Discard ${formatCount(h.tickedHeld)}` : 'Discard'}
      </GlassButton>
      <GlassButton
        size="sm"
        variant="secondary"
        icon={Trash2}
        disabled={h.unreviewed === 0 || (h.discarding !== null && h.discarding !== 'unreviewed')}
        loading={h.discarding === 'unreviewed'}
        onClick={h.discardUnreviewed}
        data-testid="held-emails-discard-unreviewed"
      >
        Discard all unreviewed
      </GlassButton>
    </div>
  )
}

/** A shown row: the address, the name on record and the workbook's notes, and Hide. */
function ShownValue({ row, value, onHide }: { row: HeldRow; value: HeldEmailValue; onHide: () => void }): JSX.Element {
  return (
    <div className="flex min-w-0 max-w-[24rem] flex-col gap-1.5 py-1.5">
      <dl className="grid gap-1.5">
        <Fact label="Address">
          <span className="break-all">{value.address ?? 'No address in the workbook'}</span>
        </Fact>
        <Fact label="Name on record">{value.nameOnRecord ?? muted('None given')}</Fact>
        <Fact label="Notes">{value.notes ?? muted('None')}</Fact>
      </dl>
      <span>
        <GlassButton size="sm" variant="ghost" icon={EyeOff} onClick={onHide} aria-label={`Hide the email address from ${row.sourceRef}`}>
          Hide
        </GlassButton>
      </span>
    </div>
  )
}

/** The Address cell: the masked form and Show while held, the value once shown, nothing once gone. */
function AddressCell({ row, h }: { row: HeldRow; h: HeldEmailsReady }): JSX.Element {
  const value = h.shown.get(row.id)
  return (
    <div className="min-w-0" data-testid={`held-email-${row.id}`}>
      {row.status !== 'held' ? (
        muted('No longer held')
      ) : value ? (
        <ShownValue row={row} value={value} onHide={() => h.hide(row.id)} />
      ) : (
        <span className="flex min-w-0 items-center gap-1.5">
          {row.masked ? <Reference className="truncate">{row.masked}</Reference> : muted('Can’t be opened')}
          <GlassButton
            size="sm"
            variant="ghost"
            icon={Eye}
            loading={h.showing === row.id}
            disabled={h.showing !== null && h.showing !== row.id}
            onClick={() => h.show(row.id)}
            aria-label={`Show the email address from ${row.sourceRef}`}
            data-print="hide"
          >
            Show
          </GlassButton>
        </span>
      )}
    </div>
  )
}

function columnsOf(h: HeldEmailsReady): Column<HeldRow>[] {
  return [
    { id: 'row', header: 'Row', width: '15rem', sortValue: (r) => r.sourceRef, cell: (r) => <Reference className="block truncate text-[13px]">{r.sourceRef}</Reference> },
    { id: 'match', header: 'Match words', width: '9rem', hideBelow: 'lg', sortValue: (r) => r.matchWords, cell: (r) => (r.matchWords ? <span className="line-clamp-2 text-[13px] text-fg-muted">{r.matchWords}</span> : muted('—')) },
    { id: 'clientRef', header: 'Client ref', width: '7.5rem', hideBelow: 'md', sortValue: (r) => r.clientRef, cell: (r) => (r.clientRef ? <Reference>{r.clientRef}</Reference> : muted('—')) },
    { id: 'address', header: 'Address', cell: (r) => <AddressCell row={r} h={h} /> },
    { id: 'expires', header: 'Expires', width: '7.5rem', sortValue: (r) => (r.status === 'held' ? r.expiresOn : null), cell: (r) => (r.status === 'held' ? <span className="tabular text-fg-muted">{formatDate(r.expiresOn)}</span> : muted('—')) },
    { id: 'status', header: 'Status', width: '9rem', sortValue: (r) => r.status, cell: (r) => <GlassBadge size="sm" dot tone={STATUS[r.status].tone}>{STATUS[r.status].label}</GlassBadge> }
  ]
}
