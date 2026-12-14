/**
 * The assistant's briefing on Forecast and the client file: state and
 * actions for AssistantBriefingView.tsx, which draws what this returns
 * (03_UI_Spec §7.1, OD-2 strict). Owned by the integrations domain.
 *
 * The channel, called on request: `assistant.briefing` with the subject.
 * When it can't be answered, the refusal's own words are kept to show and
 * the status is asked again (Ollama may have stopped, or the model gone).
 * Nothing is saved or invalidated: the briefing is not stored, and each
 * request writes a fresh one.
 *
 * Also here: whether the assistant is ready on this computer (nothing is
 * drawn until it is), the subject in words, the time the briefing was
 * written, and whether what the assistant was given is shown.
 *
 *   const s = useAssistantBriefing(subject)
 *   return s.ready ? <AssistantBriefingView {...s} /> : null
 */
import { useState } from 'react'
import type { AssistantBriefing as Briefing, BriefingSubject } from '@shared/contracts/integrations'
import { ApiCallError, call } from '@renderer/lib/api'
import { useAiStatus } from './kit'

export interface AssistantBriefingState {
  /** The assistant can run on this computer; until it can, nothing is drawn. */
  ready: boolean
  /** The subject in words: the months ahead on Forecast, this client on the client file. */
  what: string
  /** The briefing last written, or null before the first. */
  briefing: Briefing | null
  /** The time the briefing was written, in hours and minutes; empty before the first. */
  written: string
  /** A briefing is being written. */
  busy: boolean
  /** Why the last request couldn't be answered, in words, or null. */
  error: string | null
  /** Asks for a briefing, or for a fresh one. */
  write: () => void
  /** What the assistant was given is shown under the briefing. */
  showGiven: boolean
  toggleGiven: () => void
}

export function useAssistantBriefing(subject: BriefingSubject): AssistantBriefingState {
  const { ready, refresh } = useAiStatus()
  const [busy, setBusy] = useState(false)
  const [briefing, setBriefing] = useState<Briefing | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [showGiven, setShowGiven] = useState(false)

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

  return {
    ready,
    what: subject.kind === 'forecast' ? 'the months ahead' : 'this client',
    briefing,
    written: briefing ? new Date(briefing.writtenAt).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' }) : '',
    busy,
    error,
    write: () => void write(),
    showGiven,
    toggleGiven: () => setShowGiven((v) => !v)
  }
}
