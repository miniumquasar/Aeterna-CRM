/**
 * What HMRC's record suggests for the client's file, drawn (07 §30.2,
 * §27.3): each previewed change (VAT periods, the registration date, the
 * Flat Rate Scheme, the VAT and Income Tax services) with what the record
 * holds now, what HMRC's record suggests and its apply action, and the Flat
 * Rate Scheme's first-year 1% discount reminder. A flag has nothing to
 * apply. Nothing applies until the identity is confirmed (§27.1), and
 * nothing is ever applied unseen (OD-40). Visual only (CLAUDE.md, State
 * Separation): it shows the `hmrcSync.suggestions` answer it is given and
 * calls back with the suggestion to apply; nothing is read or decided here.
 */
import { ArrowRight, Check, Lightbulb } from 'lucide-react'
import type { HmrcClientSuggestions, HmrcSuggestionId, HmrcSuggestionInfo, HmrcSuggestionKind } from '@shared/contracts/hmrc'
import { ReadOnlyNote } from '@renderer/components/licence/ReadOnlyNote'
import { WriteButton } from '@renderer/components/licence/WriteButton'
import { EmptyState, GlassBadge, GlassCard, Loading, LoadProblem, type Tone } from '@renderer/components/ui'

const KIND_LABEL: Record<HmrcSuggestionKind, string> = {
  fill: 'Blank on the record',
  change: 'Differs from the record',
  warning: 'Differs from HMRC',
  flag: 'To check'
}

const KIND_TONE: Record<HmrcSuggestionKind, Tone> = {
  fill: 'info',
  change: 'accent',
  warning: 'warning',
  flag: 'neutral'
}

export interface SuggestionsReady {
  state: 'ready'
  suggestions: HmrcClientSuggestions
  /** The suggestion being applied, while it is saved. */
  applying: HmrcSuggestionId | null
  /** Applies one previewed suggestion, with the value shown. */
  onApply: (suggestion: HmrcSuggestionInfo) => void
}

export type SuggestionsViewProps = { state: 'loading' } | { state: 'error'; error: unknown; retry: () => void; retrying: boolean } | SuggestionsReady

export function SuggestionsView(props: SuggestionsViewProps): JSX.Element {
  if (props.state === 'loading') return <Loading label="Reading what HMRC’s record suggests…" />
  if (props.state === 'error') return <LoadProblem size="sm" title="What HMRC’s record suggests couldn’t be read" error={props.error} onRetry={props.retry} retrying={props.retrying} />
  const { suggestions: s, applying, onApply } = props
  return (
    <GlassCard title="Suggestions from HMRC" subtitle="Changes HMRC’s record suggests for the client’s file. Each one is applied only when you choose it." data-testid="client-hmrc-suggestions">
      {s.suggestions.length === 0 ? (
        <EmptyState size="sm" icon={Lightbulb} title="Nothing to suggest" body="The client’s file agrees with HMRC’s record, or HMRC’s record hasn’t been read yet." />
      ) : (
        <div className="flex flex-col gap-4">
          {!s.identityConfirmed && (
            <p className="rounded-xl border border-warning/25 bg-warning-soft px-4 py-3 text-[13px] text-fg" data-testid="client-hmrc-suggestions-locked">
              A manager or partner confirms the business HMRC returns is this client before any suggestion can be applied.
            </p>
          )}
          <ul className="flex flex-col divide-y divide-line/10">
            {s.suggestions.map((item) => (
              <li key={item.id}>
                <SuggestionRow item={item} canApply={s.identityConfirmed} applying={applying === item.id} busy={applying !== null} onApply={onApply} />
              </li>
            ))}
          </ul>
          <ReadOnlyNote what="apply HMRC’s suggestions" />
        </div>
      )}
    </GlassCard>
  )
}

interface RowProps {
  item: HmrcSuggestionInfo
  canApply: boolean
  applying: boolean
  busy: boolean
  onApply: (suggestion: HmrcSuggestionInfo) => void
}

function SuggestionRow({ item, canApply, applying, busy, onApply }: RowProps): JSX.Element {
  return (
    <div className="flex flex-wrap items-start justify-between gap-3 py-3" data-testid={`client-hmrc-suggestion-${item.id}`}>
      <div className="flex min-w-0 flex-col gap-1">
        <span className="flex flex-wrap items-center gap-2">
          <span className="font-medium text-fg">{item.label}</span>
          <GlassBadge size="sm" tone={KIND_TONE[item.kind]} dot>
            {KIND_LABEL[item.kind]}
          </GlassBadge>
        </span>
        {(item.from !== null || item.to !== null) && (
          <span className="flex flex-wrap items-center gap-2 text-[13px]" data-testid={`client-hmrc-suggestion-${item.id}-change`}>
            <span className="text-fg-muted">{item.from ?? 'Blank'}</span>
            <ArrowRight size={14} strokeWidth={1.8} className="shrink-0 text-fg-muted" aria-label="becomes" />
            <span className="text-fg">{item.to ?? 'Blank'}</span>
          </span>
        )}
        <p className="text-[13px] text-fg-muted">{item.message}</p>
        {item.reminder && (
          <p className="text-[13px] text-info" data-testid={`client-hmrc-suggestion-${item.id}-reminder`}>
            {item.reminder}
          </p>
        )}
      </div>
      {item.action && (
        <WriteButton size="sm" variant="secondary" icon={Check} loading={applying} disabled={!canApply || (busy && !applying)} onClick={() => onApply(item)} data-print="hide">
          {item.action}
        </WriteButton>
      )}
    </div>
  )
}
