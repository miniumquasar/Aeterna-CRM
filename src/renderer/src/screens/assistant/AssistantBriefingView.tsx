/**
 * The assistant's briefing, drawn: a card with Write a briefing (Write it
 * again once one is written); the briefing, with the model's name and the
 * time it was written; the problem when it can't be written; and What the
 * assistant was given, opened on request so the answer can be checked: the
 * assistant can be wrong. Visual only (CLAUDE.md, State Separation;
 * 03_UI_Spec §7.1): everything it shows comes from useAssistantBriefing(),
 * and the container draws nothing until the assistant is ready. Owned by
 * the integrations domain.
 */
import { ChevronDown, ChevronRight, Sparkles } from 'lucide-react'
import { GlassButton, GlassCard } from '@renderer/components/ui'
import type { AssistantBriefingState } from './useAssistantBriefing'

export type AssistantBriefingViewProps = AssistantBriefingState

export function AssistantBriefingView({ what, briefing, written, busy, error, write, showGiven, toggleGiven }: AssistantBriefingViewProps): JSX.Element {
  return (
    <GlassCard
      title="Briefing from the assistant"
      subtitle={briefing ? `Written by ${briefing.model} on this computer at ${written}. Check it against the figures: the assistant can be wrong.` : `A short briefing on ${what}, written on this computer from the figures shown here.`}
      actions={
        <GlassButton size="sm" variant={briefing ? 'secondary' : 'primary'} icon={Sparkles} onClick={write} loading={busy} data-testid="briefing-write" data-print="hide">
          {busy ? 'Writing… this can take a minute' : briefing ? 'Write it again' : 'Write a briefing'}
        </GlassButton>
      }
      data-testid="assistant-briefing"
    >
      {error && (
        <p className="text-sm text-danger" role="alert">
          {error}
        </p>
      )}
      {briefing ? (
        <div className="flex flex-col gap-3" aria-live="polite">
          <p className="whitespace-pre-line text-sm leading-6 text-fg" data-testid="briefing-text">
            {briefing.text}
          </p>
          <div>
            <button type="button" className="inline-flex items-center gap-1 rounded-md text-[13px] text-fg-muted hover:text-fg focus-visible:outline focus-visible:outline-2 focus-visible:outline-focus" aria-expanded={showGiven} onClick={toggleGiven}>
              {showGiven ? <ChevronDown size={14} aria-hidden /> : <ChevronRight size={14} aria-hidden />}
              What the assistant was given
            </button>
            {showGiven && <pre className="mt-2 max-h-80 overflow-auto whitespace-pre-wrap rounded-xl bg-fg/[0.04] p-3 font-sans text-[12px] leading-5 text-fg-muted">{briefing.context}</pre>}
          </div>
        </div>
      ) : (
        !error && <p className="text-[13px] text-fg-muted">It is given only the facts on this screen, never a tax reference, NI number or code.</p>
      )}
    </GlassCard>
  )
}
