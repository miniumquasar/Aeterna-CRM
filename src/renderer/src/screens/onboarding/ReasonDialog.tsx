/**
 * Asks for the reason a step isn't needed, or a client is made active before
 * their onboarding is finished (block 11G; 02_AppFlow §13.16). Owned by the
 * intake domain. What is typed is held here and drawn by the comms kit's form
 * dialog, since there is one box.
 */
import { useState } from 'react'
import { ONBOARDING_LIMITS } from '@shared/domain/onboarding'
import { Field, FormProblem, GlassButton, GlassModal, TextArea } from '@renderer/components/ui'
import { ReadOnlyNote } from '@renderer/components/licence/ReadOnlyNote'
import { WriteButton } from '@renderer/components/licence/WriteButton'
import type { OnboardingAsk } from './useClientOnboardingTab'

export interface ReasonDialogProps {
  ask: Exclude<OnboardingAsk, { what: 'files' }>
  /** The required steps that are left. */
  left: readonly string[]
  /** Resolves to a refusal in words, or null when it is done. */
  answer: (reason: string) => Promise<string | null>
  busy: boolean
  onClose: () => void
}

export function ReasonDialog({ ask, left, answer, busy, onClose }: ReasonDialogProps): JSX.Element {
  const [reason, setReason] = useState('')
  const [problem, setProblem] = useState<string | null>(null)
  const early = ask.what === 'finish'
  const send = async (): Promise<void> => setProblem(reason.trim() === '' ? 'Give the reason.' : await answer(reason.trim()))
  return (
    <GlassModal
      open
      onClose={busy ? () => undefined : onClose}
      title={early ? 'Make them active now?' : `“${ask.step.label}” isn’t needed`}
      description={early ? `Left on their checklist: ${left.join(', ')}. The reason is kept on their record and in the audit log.` : 'Say why, for whoever looks at this later.'}
      closeOnBackdrop={false}
      onSubmit={() => void send()}
      footer={
        <>
          <GlassButton variant="ghost" onClick={onClose} disabled={busy}>
            Cancel
          </GlassButton>
          <WriteButton variant="primary" type="submit" loading={busy} data-testid="onboarding-reason-save">
            {early ? 'Make them active' : 'Not needed'}
          </WriteButton>
        </>
      }
    >
      <div className="flex flex-col gap-4 pt-1">
        <ReadOnlyNote what="change onboarding checklists" />
        <Field label="Why" required>
          <TextArea value={reason} rows={3} maxLength={ONBOARDING_LIMITS.reason} onChange={(e) => setReason(e.target.value)} data-testid="onboarding-reason" />
        </Field>
      </div>
      <FormProblem>{problem}</FormProblem>
    </GlassModal>
  )
}
