/**
 * The practice's wording for one kind of letter, drawn: its title, its text
 * with the fields that can be put in it, and the email it goes with. Visual
 * only (CLAUDE.md, State Separation; 03_UI_Spec §7.1): everything it shows and
 * does comes from useWordingDialog(). Owned by the intake domain.
 */
import { LETTER_KIND_LABELS, LETTER_LIMITS } from '@shared/domain/letters'
import { Field, GlassButton, TextArea, TextInput } from '@renderer/components/ui'
import { plural } from '@renderer/lib/format'
import { FormDialog } from '@renderer/screens/clients/kit/ui'
import { LetterTextView } from '@renderer/screens/letters/LetterTextView'
import type { WordingDialogState } from './useWordingDialog'

export function WordingDialogView(s: WordingDialogState): JSX.Element {
  const { kind, title, setTitle, text, email, setEmail, blanks, startAgain, errors, problem, save, saving, onClose } = s
  return (
    <FormDialog
      open
      onClose={onClose}
      title={`${LETTER_KIND_LABELS[kind]}: your wording`}
      description="Paste your own in. It holds for the letters that are written from now on."
      size="xl"
      what="change the wording of letters"
      saveLabel="Save"
      saving={saving}
      onSave={save}
      problem={problem}
      secondary={
        startAgain && (
          <GlassButton variant="ghost" onClick={startAgain} disabled={saving}>
            Back to the headings alone
          </GlassButton>
        )
      }
    >
      <Field label="Title" error={errors.title}>
        <TextInput value={title} maxLength={LETTER_LIMITS.title} onChange={(e) => setTitle(e.target.value)} data-autofocus data-testid="wording-title" />
      </Field>
      <LetterTextView {...text} error={errors.body} />
      <p className="text-[13px] leading-5 text-fg-muted" role="status">
        {blanks === 0 ? 'Nothing is left blank.' : `${plural(blanks, 'blank is', 'blanks are')} left. Put your own words in place of each one in brackets, or take its heading out.`}
      </p>
      <Field label="The email it goes with" hint="You see it, and can change it, before each one is sent." error={errors.email}>
        <TextArea value={email} rows={6} maxLength={LETTER_LIMITS.emailText} onChange={(e) => setEmail(e.target.value)} data-testid="wording-email" />
      </Field>
    </FormDialog>
  )
}
