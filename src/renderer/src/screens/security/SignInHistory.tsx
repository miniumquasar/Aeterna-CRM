/**
 * The sign-in history: every sign-in, sign-out, wrong password and refused
 * attempt, newest first. Partners and managers see everyone's and can
 * narrow to one person; staff see their own. Owned by the analytics domain.
 */
import { useState } from 'react'
import { keepPreviousData } from '@tanstack/react-query'
import { History, TriangleAlert } from 'lucide-react'
import { SIGN_IN_DAY_CHOICES, type SignInHistoryEvent } from '@shared/contracts/analytics'
import { Checkbox, EmptyState, GlassCard, GlassTable, LoadProblem, Select, type Column } from '@renderer/components/ui'
import { useApiQuery } from '@renderer/lib/api'
import { formatCount, formatDateTime } from '@renderer/lib/format'

const DAY_LABELS: Record<number, string> = { 7: 'The last 7 days', 30: 'The last 30 days', 90: 'The last 90 days', 365: 'The last year' }
const LIMIT = 300

export function SignInHistory({ manager }: { manager: boolean }): JSX.Element {
  const [days, setDays] = useState<`${number}`>('30')
  const [failedOnly, setFailedOnly] = useState(false)
  const [person, setPerson] = useState('')
  const history = useApiQuery('security.signIns', { days: Number(days), failedOnly, userId: person ? Number(person) : null, limit: LIMIT }, { placeholderData: keepPreviousData })
  const data = history.data

  const columns: Array<Column<SignInHistoryEvent>> = [
    { id: 'when', header: 'When', width: '11rem', cell: (e) => <span className="tabular text-fg-muted">{formatDateTime(e.at)}</span> },
    ...(manager ? [{ id: 'who', header: 'Who', width: '14rem', cell: (e: SignInHistoryEvent) => <span className="text-fg">{e.person?.name ?? (e.attempted ? `“${e.attempted}”` : 'Unknown')}</span> } as Column<SignInHistoryEvent>] : []),
    {
      id: 'what',
      header: 'What happened',
      cell: (e) => (
        <span className={e.failed ? 'inline-flex items-start gap-1.5 font-medium text-danger' : 'text-fg'}>
          {e.failed && <TriangleAlert size={13} className="mt-0.5 shrink-0" aria-hidden />}
          {e.text}
        </span>
      )
    }
  ]

  return (
    <GlassCard as="section" title="Sign-in history" subtitle={manager ? 'Everyone’s sign-ins, sign-outs and wrong passwords, newest first.' : 'Your own sign-ins, sign-outs and wrong passwords, newest first.'} data-testid="security-sign-ins">
      <div className="mb-3 flex flex-wrap items-center gap-3" data-print="hide">
        <Select size="sm" aria-label="How far back" value={days} onChange={setDays} options={SIGN_IN_DAY_CHOICES.map((d) => ({ value: String(d) as `${number}`, label: DAY_LABELS[d] }))} className="w-44" />
        {manager && <Select size="sm" aria-label="Whose sign-ins" value={person} placeholder="Everyone" onChange={setPerson} options={(data?.people ?? []).map((p) => ({ value: String(p.id), label: p.name }))} className="w-52" />}
        <Checkbox checked={failedOnly} onChange={setFailedOnly} label="Only failed attempts" />
      </div>
      {history.isError && !data ? (
        <LoadProblem size="sm" title="The sign-ins couldn’t be read" error={history.error} onRetry={() => void history.refetch()} retrying={history.isFetching} />
      ) : (
        <>
          <GlassTable
            caption="Sign-in history"
            columns={columns}
            rows={data?.events ?? []}
            rowKey={(e) => e.id}
            dense
            maxHeight="28rem"
            loading={history.isPending}
            empty={<EmptyState size="sm" icon={History} tone={failedOnly ? 'success' : 'accent'} title={failedOnly ? 'No failed attempts in this time' : 'No sign-ins in this time'} body={failedOnly ? 'Nobody typed a wrong password or an unknown username.' : 'Choose a longer period to look further back.'} />}
          />
          {data?.truncated && <p className="mt-2 text-xs text-fg-muted">Showing the newest {formatCount(LIMIT)}. Choose a shorter period, or one person, to see the rest.</p>}
        </>
      )}
    </GlassCard>
  )
}
