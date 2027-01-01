/**
 * Emailing a letter, drawn: who it goes to, what the email says, and how the
 * PDF goes with it; or, while no file can go with an email from here, what to
 * do instead. Visual only (CLAUDE.md, State Separation; 03_UI_Spec §7.1):
 * everything it shows and does comes from useSendLetter(). Owned by the intake
 * domain.
 */
import { Paperclip } from 'lucide-react'
import { COMMS_LIMITS } from '@shared/domain/comms'
import { Field, GlassButton, GlassModal, LoadProblem, Loading, TextArea, TextInput } from '@renderer/components/ui'
import { FormDialog, Pair } from '@renderer/screens/clients/kit/ui'
import type { SendLetterState } from './useSendLetter'

const HOW = {
  attached: 'goes with it',
  dragged: 'is shown in a window of its own, for you to drag into the email'
} as const

export function SendLetterDialogView(s: SendLetterState): JSX.Element {
  const title = s.what ? `Send the ${s.what.toLowerCase()} for ${s.name}` : 'Send it'
  if (s.how === 'none') {
    return (
      <GlassModal open onClose={s.onClose} title={title} footer={<GlassButton onClick={s.onClose}>Close</GlassButton>}>
        <p className="text-sm leading-6 text-fg">
          Files can’t go with an email the way this practice sends them now. Open the PDF and send it yourself, then choose Mark as sent. A manager or a
          partner can change how emails are sent in Settings → Email: the SMTP server and the mail app both take files.
        </p>
      </GlassModal>
    )
  }
  return (
    <FormDialog
      open
      onClose={s.onClose}
      title={title}
      description={s.how === 'attached' ? 'It is marked as sent once it has gone.' : 'It opens in your mail app, and you send it from there. Then mark it as sent here.'}
      size="lg"
      what="send letters"
      saveLabel={s.how !== 'attached' ? 'Open the email' : s.blanks.length > 0 ? 'Send as it is' : 'Send it'}
      saving={s.sending}
      onSave={s.send}
      problem={s.problem}
    >
      {s.readProblem ? (
        <LoadProblem size="sm" title="The email couldn’t be prepared" error={s.readProblem.error} onRetry={s.readProblem.retry} retrying={s.readProblem.retrying} />
      ) : !s.form ? (
        <Loading size="sm" label="Preparing the email…" />
      ) : (
        <>
          <Pair>
            <Field label="To" required error={s.errors.to}>
              <TextInput type="email" value={s.form.to} autoComplete="off" onChange={(e) => s.change('to', e.target.value)} data-autofocus data-testid="letter-email-to" />
            </Field>
            <Field label="Cc" optional error={s.errors.cc} hint="Separate addresses with commas">
              <TextInput value={s.form.cc} autoComplete="off" onChange={(e) => s.change('cc', e.target.value)} />
            </Field>
          </Pair>
          <Field label="Subject" required error={s.errors.subject}>
            <TextInput value={s.form.subject} maxLength={COMMS_LIMITS.subject} onChange={(e) => s.change('subject', e.target.value)} data-testid="letter-email-subject" />
          </Field>
          <Field label="Message" required error={s.errors.body}>
            <TextArea value={s.form.body} rows={9} maxLength={COMMS_LIMITS.body} onChange={(e) => s.change('body', e.target.value)} data-testid="letter-email-body" />
          </Field>
          {s.blanks.length > 0 && (
            <p className="text-xs text-warning" role="status" data-testid="letter-email-blanks">
              Still to fill in: {s.blanks.join(', ')}
            </p>
          )}
          <p className="flex items-center gap-2 text-[13px] text-fg-muted">
            <Paperclip aria-hidden className="size-4 shrink-0" />
            <span>
              <span className="font-medium text-fg">{s.fileName}</span> {HOW[s.how]}.
            </span>
          </p>
          {s.errors.files && <p className="text-[13px] text-danger">{s.errors.files}</p>}
        </>
      )}
    </FormDialog>
  )
}
