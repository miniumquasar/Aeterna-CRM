/**
 * The assistant's briefing on Forecast and the client file, when the local
 * assistant is set up. Owned by the integrations domain; the analytics
 * domain's ForecastScreen and the clients domain's Overview tab render it.
 * Nothing shows until the assistant is ready on this computer; then a
 * button asks for the briefing, and the answer comes with the model's name
 * and exactly what it was given, so it can be checked: the assistant can be
 * wrong.
 */
import { useState } from 'react'
import { ChevronDown, ChevronRight, Sparkles } from 'lucide-react'
import type { AssistantBriefing as Briefing, BriefingSubject } from '@shared/contracts/integrations'
import { GlassButton, GlassCard } from '@renderer/components/ui'
import { ApiCallError, call } from '@renderer/lib/api'
import { useAiStatus } from './kit'

export type { BriefingSubject }

export interface AssistantBriefingProps {
  subject: BriefingSubject
}

export function AssistantBriefing({ subject }: AssistantBriefingProps): JSX.Element | null {
  const { ready, refresh } = useAiStatus()
  const [busy, setBusy] = useState(false)
  const [briefing, setBriefing] = useState<Briefing | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [showGiven, setShowGiven] = useState(false)
  if (!ready) return null

  const write = async (): Promise<void> => {
    setBusy(true)
    setError(null)
    try {
      setBriefing(await call('assistant.briefing', subject))
    } catch (err) {
      setError(err instanceof ApiCallError ? err.message : 'The assistant couldn’t answer. Try again.')
      refresh()
    } finally {
      setBusy(false)
    }
  }
  const what = subject.kind === 'forecast' ? 'the months ahead' : 'this client'
  const written = briefing ? new Date(briefing.writtenAt).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' }) : ''

  return (
    <GlassCard
      title="Briefing from the assistant"
      subtitle={briefing ? `Written by ${briefing.model} on this computer at ${written}. Check it against the figures: the assistant can be wrong.` : `A short briefing on ${what}, written on this computer from the figures shown here.`}
      actions={
        <GlassButton size="sm" variant={briefing ? 'secondary' : 'primary'} icon={Sparkles} onClick={() => void write()} loading={busy} data-testid="briefing-write" data-print="hide">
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
            <button type="button" className="inline-flex items-center gap-1 rounded-md text-[13px] text-fg-muted hover:text-fg focus-visible:outline focus-visible:outline-2 focus-visible:outline-focus" aria-expanded={showGiven} onClick={() => setShowGiven((v) => !v)}>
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
