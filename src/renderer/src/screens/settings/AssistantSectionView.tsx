/**
 * Settings → Assistant, drawn: whether the assistant can run on this PC
 * (Ollama installed, running, the model downloaded) with the set-up panel's
 * place if not, the model the practice uses (managers and partners choose;
 * any model on this PC, or another by name; on a Mac with plenty of memory, a
 * larger model suggested under the field), and the way to the Assistant
 * screen. Visual only (CLAUDE.md, State Separation; 03_UI_Spec §7.1):
 * everything it shows and does comes from useAssistantSection(); the
 * container fills the set-up panel, which reads for itself. Owned by the
 * integrations domain.
 */
import type { ReactNode } from 'react'
import { ArrowRight, Check, Sparkles } from 'lucide-react'
import { DEFAULT_MODEL } from '@shared/contracts/integrations'
import { ReadOnlyNote } from '@renderer/components/licence/ReadOnlyNote'
import { WriteButton } from '@renderer/components/licence/WriteButton'
import { Field, GlassBadge, GlassButton, Select, TextInput } from '@renderer/components/ui'
import type { AssistantSectionReady } from './useAssistantSection'

export interface AssistantSectionViewProps extends Omit<AssistantSectionReady, 'state' | 'setup'> {
  /** The set-up panel, while the assistant isn't ready on this PC (the container's AssistantSetup). */
  setup?: ReactNode
}

export function AssistantSectionView(props: AssistantSectionViewProps): JSX.Element {
  const { ready, badge, readyText, setup, openAssistant } = props
  return (
    <div className="flex flex-col gap-6">
      <section aria-labelledby="assistant-status-heading" className="flex flex-col gap-3">
        <div className="flex flex-wrap items-center gap-2">
          <h3 id="assistant-status-heading" className="font-display text-[15px] font-semibold text-fg">
            On this PC
          </h3>
          <GlassBadge tone={ready ? 'success' : 'warning'} dot>
            {badge}
          </GlassBadge>
        </div>
        {ready ? <p className="text-[13px] leading-5 text-fg-muted">{readyText}</p> : setup}
      </section>

      <ModelPanel {...props} />

      <div className="hairline flex flex-wrap items-center justify-between gap-3 border-t pt-5">
        <p className="text-[13px] text-fg-muted">Ask the assistant about clients, deadlines, tasks, money, AML and Companies House. It runs on this PC and can be wrong.</p>
        <GlassButton icon={ArrowRight} iconPosition="end" onClick={openAssistant}>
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

function ModelPanel({ model, isDefault, canChange, modelHint, choice, setChoice, options, typing, customName, setCustomName, problem, canSave, save, saving, largerModel }: AssistantSectionViewProps): JSX.Element {
  return (
    <section aria-labelledby="assistant-model-heading" className="hairline flex flex-col gap-4 border-t pt-6">
      <div>
        <h3 id="assistant-model-heading" className="font-display text-[15px] font-semibold text-fg">
          The model
        </h3>
        <p className="mt-0.5 text-[13px] text-fg-muted">
          Every PC in the practice uses the same model name, and downloads it once. {DEFAULT_MODEL} unless another is chosen; {DEFAULT_MODEL} and mistral:7b need about 8 GB of free memory, and a smaller model answers faster on an older PC.
        </p>
      </div>
      {!canChange ? (
        <p className="text-[13px] text-fg">
          The assistant uses <span className="font-medium">{model}</span>. A partner or manager chooses the model.
        </p>
      ) : (
        <>
          <ReadOnlyNote what="change the assistant’s model" />
          <div className="grid max-w-xl grid-cols-1 gap-4 sm:grid-cols-2">
            <Field label="Model" hint={modelHint}>
              <Select value={choice} onChange={setChoice} options={options} />
            </Field>
            {typing && (
              <Field label="Model name" error={problem} hint="As Ollama writes it, from ollama.com/library.">
                <TextInput value={customName} onChange={(e) => setCustomName(e.target.value)} placeholder={DEFAULT_MODEL} invalid={!!problem} />
              </Field>
            )}
          </div>
          {largerModel && (
            <p className="max-w-xl text-[13px] leading-5 text-fg-muted" data-testid="assistant-larger-model">
              This Mac has {largerModel.memoryGb} GB of memory, enough for a larger model such as <span className="font-medium text-fg">{largerModel.model}</span> (about {largerModel.aboutGb} GB), which gives fuller answers but answers more slowly. Every PC in the practice uses the model chosen here, so choose it only if each one has the memory. Nothing is downloaded until someone asks.
            </p>
          )}
          <div className="flex flex-wrap items-center gap-2">
            <WriteButton variant="primary" size="sm" icon={Check} onClick={save} disabled={!canSave} loading={saving}>
              Use this model
            </WriteButton>
            <span className="text-[13px] text-fg-muted">
              Using <span className="font-medium text-fg">{model}</span>
              {isDefault ? ' (the default)' : ''}.
            </span>
          </div>
        </>
      )}
    </section>
  )
}
