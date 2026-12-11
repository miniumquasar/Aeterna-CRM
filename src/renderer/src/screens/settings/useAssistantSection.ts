/**
 * Settings → Assistant: state and actions for AssistantSectionView.tsx, which
 * draws what this returns (03_UI_Spec §7.1, OD-2 strict). Owned by the
 * integrations domain.
 *
 * What it holds:
 *  - the assistant's status from useAiStatus (assistant/kit.tsx), checked on
 *    open and every 10 seconds until it is ready, so starting Ollama shows
 *    without a click; the badge's words for it, the line once it is ready,
 *    and the set-up panel's props while it isn't;
 *  - `assistant.settings`: the model the practice uses, the models on this PC
 *    and whether this person may change it;
 *  - the model chosen from the list, or another typed by name (checked
 *    against MODEL_NAME), the saved model shown until something is changed;
 *  - `assistant.saveSettings` for Use this model, with its toasts; it
 *    invalidates through ASSISTANT_QUERIES, so the status is read again for
 *    the new model;
 *  - on a Mac with more than 32 GB of memory (the settings' `macMemoryGb`,
 *    sent on a Mac only), a larger model suggested by name, as advice under
 *    the model field (P9.76j, M-173): the practice keeps one model name, and
 *    nothing is chosen or downloaded without the person's click;
 *  - the way to the Assistant screen.
 *
 *   const a = useAssistantSection()
 *   if (a.state === 'ready') <AssistantSectionView {...a} setup={a.setup && <AssistantSetup {...a.setup} compact />} />
 */
import { useState } from 'react'
import { MODEL_NAME, type AiPullProgress, type AiStatus } from '@shared/contracts/integrations'
import type { SelectOption } from '@renderer/components/ui'
import { toast } from '@renderer/stores/toast'
import { useApiMutation, useApiQuery } from '@renderer/lib/api'
import { navigate } from '@renderer/stores/router'
import { aiStateText, ASSISTANT_QUERIES, useAiStatus } from '@renderer/screens/assistant/kit'

/** The list's last choice: another model, typed by name. */
export const CUSTOM_MODEL = '__custom__'

/** Above this much memory, in GB, a Mac is told of a larger local model (P9.76j, M-173). */
export const LARGER_MODEL_ABOVE_GB = 32

/** The larger model suggested, and its size, about 20 GB: no source here gives it (catalogue M-173 cites only docs/ASSISTANT.md and Ollama's GPU page), so the owner checks it on his Mac (P9.69 line (72)). Advice only: model advice dates. */
export const LARGER_MODEL = { name: 'qwen2.5:32b', aboutGb: 20 } as const

/** The advice under the model field on a Mac with plenty of memory. */
export interface LargerModelAdvice {
  /** The Mac's memory, in GB. */
  memoryGb: number
  /** The model suggested, by name. */
  model: string
  /** Its rough size in GB (LARGER_MODEL's, unsourced here). */
  aboutGb: number
}

/** The set-up panel's props, while the assistant isn't ready on this PC (the container's AssistantSetup). */
export interface AssistantSetupProps {
  status: AiStatus
  checking: boolean
  finished: AiPullProgress | null
  onCheck: () => void
}

export interface AssistantSectionReady {
  state: 'ready'
  /** Whether the assistant can run on this PC now. */
  ready: boolean
  /** The badge beside On this PC: 'Ready', or what is missing. */
  badge: string
  /** Once it is ready: the state in a sentence, with Ollama's version. */
  readyText: string | null
  /** For the container's AssistantSetup; null once the assistant is ready. */
  setup: AssistantSetupProps | null
  /** The model the practice uses now. */
  model: string
  /** Whether that is the default model. */
  isDefault: boolean
  /** Whether this person may choose the model (a partner or manager). */
  canChange: boolean
  /** The hint under Model: the models on this PC, none yet, or why they can't be listed. */
  modelHint: string
  /** The list's choice: a model on this PC, or CUSTOM_MODEL. */
  choice: string
  setChoice: (choice: string) => void
  /** The models on this PC, then Another model, by name…. */
  options: readonly SelectOption<string>[]
  /** Whether another model is being typed by name. */
  typing: boolean
  /** The name typed. */
  customName: string
  setCustomName: (name: string) => void
  /** Why the name typed won't do, or null. */
  problem: string | null
  /** Whether Use this model can be pressed: another model chosen, and one Ollama would know. */
  canSave: boolean
  /** On a Mac with more than 32 GB of memory, a larger model suggested by name; null otherwise, and always off a Mac, which sends no memory. */
  largerModel: LargerModelAdvice | null
  save: () => void
  saving: boolean
  openAssistant: () => void
}

export type AssistantSectionState =
  | { state: 'loading' }
  | { state: 'error'; title: string; error: unknown; retry: () => void; retrying: boolean }
  | AssistantSectionReady

/** The badge's words for each state. */
function badgeText(status: AiStatus): string {
  switch (status.state) {
    case 'ready':
      return 'Ready'
    case 'no_model':
      return 'Model not downloaded'
    case 'not_running':
      return 'Ollama not running'
    case 'not_verified':
      return 'Not confirmed as Ollama'
    case 'not_installed':
      return 'Ollama not installed'
  }
}

export function useAssistantSection(): AssistantSectionState {
  const ai = useAiStatus(10_000)
  const settings = useApiQuery('assistant.settings', undefined)
  // null until the person changes something: the saved model is shown to begin with.
  const [choiceState, setChoice] = useState<string | null>(null)
  const [customState, setCustom] = useState<string | null>(null)
  const save = useApiMutation('assistant.saveSettings', {
    invalidates: ASSISTANT_QUERIES,
    onSuccess: (s) => {
      setChoice(null)
      setCustom(null)
      toast.success(`The assistant will use ${s.model}`)
    },
    onError: (e) => toast.error('The model couldn’t be saved', { description: e.message })
  })

  if (settings.isPending || !ai.status) {
    if (ai.error && !ai.status) return { state: 'error', title: 'The assistant couldn’t be checked', error: ai.error, retry: ai.refresh, retrying: ai.checking }
    return { state: 'loading' }
  }
  if (settings.isError) return { state: 'error', title: 'The assistant’s settings couldn’t be read', error: settings.error, retry: () => void settings.refetch(), retrying: settings.isFetching }

  const s = settings.data
  const status = ai.status
  const savedIsListed = s.models.includes(s.model)
  const choice = choiceState ?? (savedIsListed ? s.model : CUSTOM_MODEL)
  const customName = customState ?? (savedIsListed ? '' : s.model)
  const typing = choice === CUSTOM_MODEL
  const typed = customName.trim()
  const chosen = typing ? typed : choice
  const problem = typing && typed && !MODEL_NAME.test(typed) ? 'Names look like “llama3.1:8b” or “mistral:7b”.' : null

  return {
    state: 'ready',
    ready: ai.ready,
    badge: badgeText(status),
    readyText: ai.ready ? `${aiStateText(status)}${status.version ? ` Ollama ${status.version}.` : ''}` : null,
    setup: ai.ready ? null : { status, checking: ai.checking, finished: ai.finished, onCheck: ai.refresh },
    model: s.model,
    isDefault: s.model === s.defaultModel,
    canChange: s.canChange,
    modelHint: s.running ? (s.models.length ? 'The models on this PC, or another by name.' : 'No models are on this PC yet.') : 'Ollama isn’t running, so the models on this PC can’t be listed.',
    choice,
    setChoice,
    options: [...[...new Set(s.models)].map((m) => ({ value: m, label: m })), { value: CUSTOM_MODEL, label: 'Another model, by name…' }],
    typing,
    customName,
    setCustomName: setCustom,
    problem,
    canSave: chosen !== '' && chosen !== s.model && !problem,
    largerModel:
      s.macMemoryGb !== undefined && s.macMemoryGb > LARGER_MODEL_ABOVE_GB && s.model !== LARGER_MODEL.name
        ? { memoryGb: s.macMemoryGb, model: LARGER_MODEL.name, aboutGb: LARGER_MODEL.aboutGb }
        : null,
    save: () => save.mutate({ model: chosen }),
    saving: save.isPending,
    openAssistant: () => navigate('assistant')
  }
}
