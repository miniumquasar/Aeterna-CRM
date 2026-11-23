/**
 * Settings → Assistant: whether the assistant can run on this PC (Ollama
 * installed, running, the model downloaded) with the steps if not, the
 * model the practice uses (managers and partners choose; any model on this
 * PC, or another by name), and the way to the Assistant screen. Owned by
 * the integrations domain.
 */
import { useState } from 'react'
import { ArrowRight, Check, Sparkles } from 'lucide-react'
import { DEFAULT_MODEL, MODEL_NAME } from '@shared/contracts/integrations'
import { ReadOnlyNote } from '@renderer/components/licence/ReadOnlyNote'
import { WriteButton } from '@renderer/components/licence/WriteButton'
import { Field, GlassBadge, GlassButton, Loading, LoadProblem, Select, TextInput, toast } from '@renderer/components/ui'
import { useApiMutation, useApiQuery } from '@renderer/lib/api'
import { navigate } from '@renderer/stores/router'
import { aiStateText, AssistantSetup, useAiStatus } from '@renderer/screens/assistant/kit'

const CUSTOM = '__custom__'

export default function AssistantSection(): JSX.Element {
  const ai = useAiStatus(10_000)
  const settings = useApiQuery('assistant.settings', undefined)
  // null until the person changes something: the saved model is shown to begin with.
  const [choiceState, setChoice] = useState<string | null>(null)
  const [customState, setCustom] = useState<string | null>(null)
  const save = useApiMutation('assistant.saveSettings', {
    invalidates: ['assistant.settings', 'assistant.status'],
    onSuccess: (s) => {
      setChoice(null)
      setCustom(null)
      toast.success(`The assistant will use ${s.model}`)
    },
    onError: (e) => toast.error('The model couldn’t be saved', { description: e.message })
  })
  const savedIsListed = !!settings.data && settings.data.models.includes(settings.data.model)
  const choice = choiceState ?? (settings.data ? (savedIsListed ? settings.data.model : CUSTOM) : '')
  const custom = customState ?? (settings.data && !savedIsListed ? settings.data.model : '')

  if (settings.isPending || !ai.status) return ai.error && !ai.status ? <LoadProblem size="sm" title="The assistant couldn’t be checked" error={ai.error} onRetry={ai.refresh} retrying={ai.checking} /> : <Loading label="Checking the assistant…" />
  if (settings.isError) return <LoadProblem size="sm" title="The assistant’s settings couldn’t be read" error={settings.error} onRetry={() => void settings.refetch()} retrying={settings.isFetching} />
  const s = settings.data
  const chosen = choice === CUSTOM ? custom.trim() : choice
  const problem = choice === CUSTOM && custom.trim() && !MODEL_NAME.test(custom.trim()) ? 'Names look like “llama3.1:8b” or “mistral:7b”.' : null
  const changed = chosen !== '' && chosen !== s.model && !problem
  const options = [...new Set([...s.models, ...(s.models.includes(s.model) ? [] : [])])].map((m) => ({ value: m, label: m }))

  return (
    <div className="flex flex-col gap-6">
      <section aria-labelledby="assistant-status-heading" className="flex flex-col gap-3">
        <div className="flex flex-wrap items-center gap-2">
          <h3 id="assistant-status-heading" className="font-display text-[15px] font-semibold text-fg">
            On this PC
          </h3>
          <GlassBadge tone={ai.ready ? 'success' : 'warning'} dot>
            {ai.ready ? 'Ready' : ai.status.state === 'no_model' ? 'Model not downloaded' : ai.status.state === 'not_running' ? 'Ollama not running' : ai.status.state === 'not_verified' ? 'Not confirmed as Ollama' : 'Ollama not installed'}
          </GlassBadge>
        </div>
        {ai.ready ? (
          <p className="text-[13px] leading-5 text-fg-muted">
            {aiStateText(ai.status)}
            {ai.status.version ? ` Ollama ${ai.status.version}.` : ''}
          </p>
        ) : (
          <AssistantSetup status={ai.status} checking={ai.checking} finished={ai.finished} onCheck={ai.refresh} compact />
        )}
      </section>

      <section aria-labelledby="assistant-model-heading" className="hairline flex flex-col gap-4 border-t pt-6">
        <div>
          <h3 id="assistant-model-heading" className="font-display text-[15px] font-semibold text-fg">
            The model
          </h3>
          <p className="mt-0.5 text-[13px] text-fg-muted">
            Every PC in the practice uses the same model name, and downloads it once. {DEFAULT_MODEL} unless another is chosen; {DEFAULT_MODEL} and mistral:7b need about 8 GB of free memory, and a smaller model answers faster on an older PC.
          </p>
        </div>
        {!s.canChange ? (
          <p className="text-[13px] text-fg">
            The assistant uses <span className="font-medium">{s.model}</span>. A partner or manager chooses the model.
          </p>
        ) : (
          <>
            <ReadOnlyNote what="change the assistant’s model" />
            <div className="grid max-w-xl grid-cols-1 gap-4 sm:grid-cols-2">
              <Field label="Model" hint={s.running ? (s.models.length ? 'The models on this PC, or another by name.' : 'No models are on this PC yet.') : 'Ollama isn’t running, so the models on this PC can’t be listed.'}>
                <Select value={choice} onChange={setChoice} options={[...options, { value: CUSTOM, label: 'Another model, by name…' }]} />
              </Field>
              {choice === CUSTOM && (
                <Field label="Model name" error={problem} hint="As Ollama writes it, from ollama.com/library.">
                  <TextInput value={custom} onChange={(e) => setCustom(e.target.value)} placeholder={DEFAULT_MODEL} invalid={!!problem} />
                </Field>
              )}
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <WriteButton variant="primary" size="sm" icon={Check} onClick={() => save.mutate({ model: chosen })} disabled={!changed} loading={save.isPending}>
                Use this model
              </WriteButton>
              <span className="text-[13px] text-fg-muted">
                Using <span className="font-medium text-fg">{s.model}</span>
                {s.model === s.defaultModel ? ' (the default)' : ''}.
              </span>
            </div>
          </>
        )}
      </section>

      <div className="hairline flex flex-wrap items-center justify-between gap-3 border-t pt-5">
        <p className="text-[13px] text-fg-muted">Ask the assistant about clients, deadlines, tasks, money, AML and Companies House. It runs on this PC and can be wrong.</p>
        <GlassButton icon={ArrowRight} iconPosition="end" onClick={() => navigate('assistant')}>
          Open the assistant
        </GlassButton>
      </div>
      <p className="flex items-center gap-2 text-[13px] text-fg-subtle">
        <Sparkles size={14} aria-hidden />
        The app talks to Ollama at 127.0.0.1, port 11434, on this PC only.
      </p>
    </div>
  )
}
