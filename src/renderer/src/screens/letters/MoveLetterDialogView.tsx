/**
 * Saying what became of a letter, drawn: the day, the file that came back or
 * where it is kept, and, for a client's proposal, whether its services go on
 * their record. Visual only (CLAUDE.md, State Separation; 03_UI_Spec §7.1):
 * everything it shows and does comes from useMoveLetter(). Owned by the intake
 * domain.
 */
import { LETTER_KIND_LABELS, LETTER_LIMITS, type LetterKind } from '@shared/domain/letters'
import { DateInput, Field, Select, TextArea, Toggle } from '@renderer/components/ui'
import { FormDialog } from '@renderer/screens/clients/kit/ui'
import type { MoveLetterState } from './useMoveLetter'

/** What follows, said before it does. */
function whatFollows({ letter, to, canPut }: MoveLetterState): string | undefined {
  if (to === 'withdrawn') return 'It stays here with its PDF, as withdrawn. Tell them yourself if it had gone.'
  if (letter.kind === 'engagement' && to === 'accepted') return 'The day goes on the client’s record as the engagement letter date, and settles that step of their onboarding.'
  if (letter.kind === 'clearance') return to === 'sent' ? 'That step of their onboarding is settled with it.' : 'The reply is then received on their onboarding, for you to look at.'
  if (to === 'accepted' && !canPut) return 'When you make them a client, these services and fees go on their record.'
  return undefined
}

const FILE_LABELS: Record<LetterKind, string> = { proposal: 'Their answer', engagement: 'The signed copy', clearance: 'The reply' }

export function MoveLetterDialogView(s: MoveLetterState): JSX.Element {
  const what = LETTER_KIND_LABELS[s.letter.kind].toLowerCase()
  const needed = s.letter.kind === 'engagement' && s.to === 'accepted'
  return (
    <FormDialog
      open
      onClose={s.onClose}
      title={s.to === 'withdrawn' ? `Withdraw the ${what} for ${s.name}` : `Mark the ${what} for ${s.name} as ${s.label.toLowerCase()}`}
      description={whatFollows(s)}
      what="change letters"
      saveLabel={s.to === 'withdrawn' ? 'Withdraw it' : `Mark as ${s.label.toLowerCase()}`}
      saving={s.saving}
      onSave={s.save}
      problem={s.problem}
    >
      <Field label="On" error={s.errors.on}>
        <DateInput value={s.on} onChange={s.setOn} max={s.today} data-autofocus />
      </Field>
      {s.withFile && (
        <Field label={FILE_LABELS[s.letter.kind]} optional={!needed} error={s.errors.fileId} hint="One of their files. If it came by post, add it to their files first, or say below where it is kept.">
          <Select value={s.fileId} placeholder="Choose a file" options={s.files} onChange={s.setFileId} data-testid="letter-answer-file" />
        </Field>
      )}
      {s.to !== 'sent' && (
        <Field label={needed ? 'Or where it is kept' : 'Note'} optional={!needed} error={s.errors.note}>
          <TextArea value={s.note} rows={2} maxLength={LETTER_LIMITS.note} onChange={(e) => s.setNote(e.target.value)} data-testid="letter-answer-note" />
        </Field>
      )}
      {s.canPut && <Toggle checked={s.putServices} onChange={s.setPutServices} label="Put these services and fees on their record" description="A service they have already takes the new fee. Deadlines follow the services." />}
    </FormDialog>
  )
}
