/**
 * Security → the sign-in history, drawn: every sign-in, sign-out, wrong
 * password and refused attempt, newest first, with how far back to look,
 * whose sign-ins (partners and managers) and only failed attempts. Partners
 * and managers see everyone's, with a Who column; staff see their own.
 *
 * Visual only (CLAUDE.md, State Separation; 03_UI_Spec §7.1): everything it
 * shows and does comes from useSignInHistory(). Owned by the analytics
 * domain.
 */
import { History, TriangleAlert } from 'lucide-react'
import type { SignInHistoryEvent } from '@shared/contracts/analytics'
import { Checkbox, EmptyState, GlassCard, GlassTable, LoadProblem, Select, type Column } from '@renderer/components/ui'
import { formatCount, formatDateTime } from '@renderer/lib/format'
import type { SignInHistoryState } from './useSignInHistory'

export type SignInHistoryViewProps = SignInHistoryState

const WHEN: Column<SignInHistoryEvent> = { id: 'when', header: 'When', width: '11rem', cell: (e) => <span className="tabular text-fg-muted">{formatDateTime(e.at)}</span> }

/** Partners and managers only: whose sign-in, or the username typed for an attempt that matched nobody. */
const WHO: Column<SignInHistoryEvent> = { id: 'who', header: 'Who', width: '14rem', cell: (e) => <span className="text-fg">{e.person?.name ?? (e.attempted ? `“${e.attempted}”` : 'Unknown')}</span> }

const WHAT: Column<SignInHistoryEvent> = {
  id: 'what',
  header: 'What happened',
  cell: (e) => (
    <span className={e.failed ? 'inline-flex items-start gap-1.5 font-medium text-danger' : 'text-fg'}>
      {e.failed && <TriangleAlert size={13} className="mt-0.5 shrink-0" aria-hidden />}
      {e.text}
    </span>
  )
}

export function SignInHistoryView({
  manager,
  days,
  dayOptions,
  chooseDays,
  person,
  personOptions,
  choosePerson,
  failedOnly,
  setFailedOnly,
  problem,
  loading,
  events,
  truncated,
  limit
}: SignInHistoryViewProps): JSX.Element {
  const columns = manager ? [WHEN, WHO, WHAT] : [WHEN, WHAT]
  return (
    <GlassCard as="section" title="Sign-in history" subtitle={manager ? 'Everyone’s sign-ins, sign-outs and wrong passwords, newest first.' : 'Your own sign-ins, sign-outs and wrong passwords, newest first.'} data-testid="security-sign-ins">
      <div className="mb-3 flex flex-wrap items-center gap-3" data-print="hide">
        <Select size="sm" aria-label="How far back" value={days} onChange={chooseDays} options={dayOptions} className="w-44" />
        {manager && <Select size="sm" aria-label="Whose sign-ins" value={person} placeholder="Everyone" onChange={choosePerson} options={personOptions} className="w-52" />}
        <Checkbox checked={failedOnly} onChange={setFailedOnly} label="Only failed attempts" />
      </div>
      {problem ? (
        <LoadProblem size="sm" title="The sign-ins couldn’t be read" error={problem.error} onRetry={problem.retry} retrying={problem.retrying} />
      ) : (
        <>
          <GlassTable
            caption="Sign-in history"
            columns={columns}
            rows={events}
            rowKey={(e) => e.id}
            dense
            maxHeight="28rem"
            loading={loading}
            empty={<EmptyState size="sm" icon={History} tone={failedOnly ? 'success' : 'accent'} title={failedOnly ? 'No failed attempts in this time' : 'No sign-ins in this time'} body={failedOnly ? 'Nobody typed a wrong password or an unknown username.' : 'Choose a longer period to look further back.'} />}
          />
          {truncated && <p className="mt-2 text-xs text-fg-muted">Showing the newest {formatCount(limit)}. Choose a shorter period, or one person, to see the rest.</p>}
        </>
      )}
    </GlassCard>
  )
}
