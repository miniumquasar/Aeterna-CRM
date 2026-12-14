/**
 * Onboarding gaps, drawn: the header with its line, Copy as table and
 * Recheck all clients, the requirement chips with their counts, the search,
 * the type, who looks after them (managers and partners) and the sort; the
 * problem, the loading line, the two empty states and the no-match state;
 * the clients with gaps, each gap a button that opens the mark dialog; and
 * the mark dialog itself (Provided, or Not needed with a reason).
 * Visual only (CLAUDE.md, State Separation; 03_UI_Spec §7.1): everything it
 * shows and does comes from useOnboardingGapsScreen() and useMarkDialog().
 * Owned by the compliance domain.
 */
import type { ReactNode } from 'react'
import { Check, ClipboardCopy, ClipboardList, PartyPopper, RefreshCw, SearchX, Undo2, X } from 'lucide-react'
import { CLIENT_TYPE_LABELS } from '@shared/domain/clients'
import { EmptyState, Field, GlassButton, GlassCard, GlassModal, LoadProblem, Loading, PageHeader, SearchInput, Select, TextArea } from '@renderer/components/ui'
import { ReadOnlyNote } from '@renderer/components/licence/ReadOnlyNote'
import { WriteButton } from '@renderer/components/licence/WriteButton'
import { formatCount } from '@renderer/lib/format'
import { PersonChip } from '@renderer/screens/clients/kit/ui'
import { Chip } from './kit'
import type { MarkDialogState, OnboardingGapsScreenState } from './useOnboardingGapsScreen'

export interface OnboardingGapsScreenViewProps extends OnboardingGapsScreenState {
  /** The mark dialog while a gap is being marked, filled by the container. */
  dialog: ReactNode
}

export function OnboardingGapsScreenView({ dialog, ...s }: OnboardingGapsScreenViewProps): JSX.Element {
  const { data, requirement, visible } = s

  const header = (
    <PageHeader
      title="Onboarding gaps"
      icon={ClipboardList}
      subtitle={s.subtitle}
      actions={
        <>
          <GlassButton variant="ghost" icon={ClipboardCopy} onClick={s.copy} disabled={visible.length === 0}>
            Copy as table
          </GlassButton>
          <WriteButton icon={RefreshCw} loading={s.rechecking} onClick={s.recheck} data-testid="gaps-recheck">
            Recheck all clients
          </WriteButton>
        </>
      }
    >
      {data && data.totals.gaps > 0 && (
        <div className="flex flex-col gap-3" data-print="hide">
          <div className="flex flex-wrap items-center gap-2" role="group" aria-label="Show clients missing">
            <Chip label="All gaps" on={requirement === null} onToggle={() => s.setRequirement(null)} />
            {data.requirements.map((r) => (
              <Chip key={r.key} label={r.label} count={r.clients} on={requirement === r.key} onToggle={() => s.setRequirement(requirement === r.key ? null : r.key)} />
            ))}
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <div className="min-w-[14rem] flex-1">
              <SearchInput value={s.search} onChange={s.setSearch} label="Find a client" placeholder="Name or code" size="sm" />
            </div>
            <Select size="sm" aria-label="Type of client" value={s.type} placeholder="Any type" options={s.typeOptions} onChange={s.setType} className="w-40" />
            {s.assigneeOptions && (
              <Select size="sm" aria-label="Looked after by" value={s.assignee} placeholder="Anyone looking after" options={s.assigneeOptions} onChange={s.setAssignee} className="w-48" />
            )}
            <Select size="sm" aria-label="Sort" value={s.sort} options={s.sortOptions} onChange={s.setSort} className="w-40" />
            {s.filtered && (
              <GlassButton size="sm" variant="ghost" icon={X} onClick={s.clear}>
                Clear
              </GlassButton>
            )}
          </div>
        </div>
      )}
    </PageHeader>
  )

  if (s.problem) {
    return (
      <>
        {header}
        <LoadProblem title="The gaps couldn’t be loaded" error={s.problem.error} onRetry={s.problem.retry} retrying={s.problem.retrying} />
      </>
    )
  }
  if (!data) {
    return (
      <>
        {header}
        <Loading label="Checking every client…" />
      </>
    )
  }

  if (data.totals.gaps === 0) {
    const none = data.totals.clientsChecked === 0
    return (
      <>
        {header}
        <EmptyState
          tone={none ? 'accent' : 'success'}
          icon={none ? ClipboardList : PartyPopper}
          title={none ? 'No current clients to check' : 'No gaps'}
          body={
            none
              ? 'Gaps are worked out for the clients the practice acts for now: what each must have on file by type of client and service.'
              : 'Every current client has what they need on file: contact details, an engagement letter, AML due diligence, and the references their services need.'
          }
          action={<GlassButton onClick={s.openClientList}>Open the client list</GlassButton>}
        />
        {dialog}
      </>
    )
  }

  return (
    <>
      {header}
      {visible.length === 0 ? (
        <EmptyState size="sm" icon={SearchX} title="No clients match" body="Nothing matches the search and filters." action={<GlassButton onClick={s.clear}>Clear the search and filters</GlassButton>} />
      ) : (
        <GlassCard padding="none">
          <ul className="hairline divide-y" aria-label="Clients with gaps">
            {visible.map((r) => (
              <li key={r.client.id} className="grid gap-x-6 gap-y-2.5 px-5 py-3.5 lg:grid-cols-[19rem_minmax(0,1fr)]">
                <div className="min-w-0">
                  <button
                    type="button"
                    onClick={() => s.openClient(r.client.id)}
                    className="rounded text-left text-sm font-medium text-fg hover:text-accent-text focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus"
                  >
                    {r.client.name}
                  </button>
                  <p className="mt-0.5 flex flex-wrap items-center gap-x-2 text-xs text-fg-muted">
                    <span className="ref-figures">{r.client.code}</span>
                    <span aria-hidden>·</span>
                    <span>{CLIENT_TYPE_LABELS[r.client.type]}</span>
                    <span aria-hidden>·</span>
                    <PersonChip person={r.assignee} fallback="Nobody looks after them" />
                    <span aria-hidden>·</span>
                    <span className="tabular">
                      {formatCount(r.gaps.length)} of {r.applies} missing
                    </span>
                  </p>
                </div>
                <ul className="flex min-w-0 flex-wrap gap-1.5" aria-label={`What ${r.client.name} is missing`}>
                  {r.gaps.map((g) => (
                    <li key={g.key}>
                      <WriteButton
                        size="sm"
                        variant="secondary"
                        className={g.key === requirement ? 'bg-accent-soft ring-1 ring-accent/45' : undefined}
                        aria-label={`${g.label}: mark provided or waived for ${r.client.name}`}
                        onClick={() => s.openMark(r, g)}
                      >
                        {g.label}
                      </WriteButton>
                    </li>
                  ))}
                </ul>
              </li>
            ))}
          </ul>
        </GlassCard>
      )}
      {dialog}
    </>
  )
}

// ── Provided or waived ──────────────────────────────────────────────────────

/** The two ways to close a gap by hand, with the reason it is asked for. */
export function MarkDialogView(s: MarkDialogState): JSX.Element {
  const { gap, waive, saving } = s
  return (
    <GlassModal
      open
      onClose={s.dismiss}
      title={gap.label}
      description={`${s.clientName} · ${gap.reason}`}
      size="sm"
      closeOnBackdrop={false}
      onSubmit={s.submit}
      footer={
        <>
          <GlassButton variant="ghost" onClick={waive ? s.back : s.onClose} icon={waive ? Undo2 : undefined} disabled={saving}>
            {waive ? 'Back' : 'Cancel'}
          </GlassButton>
          {waive ? (
            <WriteButton variant="primary" type="submit" loading={saving}>
              Waive
            </WriteButton>
          ) : (
            <>
              <WriteButton onClick={s.chooseWaive} disabled={saving}>
                Not needed…
              </WriteButton>
              <WriteButton variant="primary" type="submit" icon={Check} loading={saving} data-testid="gap-provided">
                Mark as provided
              </WriteButton>
            </>
          )}
        </>
      }
    >
      <div className="flex flex-col gap-3 pt-1">
        <ReadOnlyNote what="mark gaps" />
        {waive ? (
          <Field label="Why it isn’t needed" required error={s.error}>
            <TextArea value={s.reason} onChange={(e) => s.setReason(e.target.value)} rows={3} maxLength={500} data-autofocus />
          </Field>
        ) : (
          <>
            <p className="text-sm leading-6 text-fg">
              <span className="font-medium">Provided</span> means it is held somewhere the record doesn’t show (a paper file, another system). <span className="font-medium">Not needed</span> waives it, with a reason.
            </p>
            <p className="text-[13px] leading-5 text-fg-muted">Either way the mark stands until the record has it; if the field is later cleared, the gap shows again.</p>
            {s.error && (
              <p role="alert" className="text-[13px] leading-5 text-danger">
                {s.error}
              </p>
            )}
          </>
        )}
      </div>
    </GlassModal>
  )
}
