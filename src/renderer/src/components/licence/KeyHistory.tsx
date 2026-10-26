/**
 * The licence keys entered on this PC, newest first: the licence number,
 * the firm each names, the days it covers, whether it counts today (and why
 * not, when it doesn't), and who entered it and when.
 */
import { KeyRound } from 'lucide-react'
import type { LicenceKeyRecord } from '@shared/contracts/licence'
import { formatCivilDate, formatInstant } from '@shared/domain/dates'
import { EmptyState, GlassBadge, GlassTable, Reference, type Column } from '../ui'
import { STANDING, covers } from './words'

const COLUMNS: readonly Column<LicenceKeyRecord>[] = [
  {
    id: 'serial',
    header: 'Licence',
    width: '9rem',
    sortValue: (k) => k.id,
    cell: (k) => (
      <span className="flex flex-col gap-0.5">
        <Reference label="Licence number">{k.serial}</Reference>
        {k.development && <span className="text-[11px] text-fg-subtle">Development key</span>}
      </span>
    )
  },
  {
    id: 'firm',
    header: 'Firm',
    sortValue: (k) => k.firm,
    cell: (k) => (k.kind === 'clock_reset' ? <span className="text-fg-muted">Clock reset for this PC</span> : <span className="font-medium text-fg">{k.firm}</span>)
  },
  {
    id: 'covers',
    header: 'Covers',
    sortValue: (k) => k.startsOn,
    cell: (k) =>
      k.kind === 'clock_reset' ? (
        <span className="tabular-nums text-fg-muted">Issued {formatCivilDate(k.issuedOn)}</span>
      ) : (
        <span className="flex flex-col">
          <span className="tabular-nums">{covers(k.startsOn, k.validUntil)}</span>
          <span className="text-xs text-fg-subtle">
            {k.term}
            {k.machineBound ? ' · this PC only' : ''}
          </span>
        </span>
      )
  },
  {
    id: 'standing',
    header: 'Status',
    sortValue: (k) => STANDING[k.standing].label,
    cell: (k) => (
      <span className="flex flex-col items-start gap-1">
        <GlassBadge tone={STANDING[k.standing].tone} dot size="sm">
          {STANDING[k.standing].label}
        </GlassBadge>
        {k.note && <span className="max-w-[22rem] text-xs leading-4 text-fg-muted">{k.note}</span>}
      </span>
    )
  },
  {
    id: 'entered',
    header: 'Entered',
    hideBelow: 'lg',
    sortValue: (k) => k.enteredAt,
    cell: (k) =>
      k.enteredAt ? (
        <span className="flex flex-col">
          <span>{k.enteredBy ?? 'Someone since removed'}</span>
          <span className="text-xs tabular-nums text-fg-subtle">{formatInstant(k.enteredAt, { time: true })}</span>
        </span>
      ) : (
        <span className="text-fg-muted">Before this database</span>
      )
  }
]

export function KeyHistory({ keys, canEnterKeys }: { keys: readonly LicenceKeyRecord[]; canEnterKeys: boolean }): JSX.Element {
  return (
    <GlassTable
      caption="Licence keys entered on this PC"
      columns={COLUMNS}
      rows={keys}
      rowKey={(k) => k.id}
      dense
      empty={
        <EmptyState
          size="sm"
          icon={KeyRound}
          title="No keys entered on this PC yet"
          body={canEnterKeys ? 'Each key you enter appears here, with the days it covers and who entered it.' : 'Each key a partner or manager enters appears here, with the days it covers.'}
        />
      }
    />
  )
}
