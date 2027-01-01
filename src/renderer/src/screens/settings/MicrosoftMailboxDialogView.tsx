/**
 * The dialog of a mailbox at Microsoft 365, drawn: whose it is and what is
 * read of it. A new one is added by signing in, in the browser; one that is
 * there can be signed in to again. Visual only (CLAUDE.md, State Separation;
 * 03_UI_Spec §7.1): everything it shows and does comes from
 * useMicrosoftMailboxDialog(). Owned by the messages domain.
 */
import { ExternalLink } from 'lucide-react'
import { MAILBOX_LIMITS } from '@shared/domain/mailboxes'
import { WriteButton } from '@renderer/components/licence/WriteButton'
import { Field, Select, TextInput, Toggle } from '@renderer/components/ui'
import { FormDialog, Pair } from '@renderer/screens/clients/kit/ui'
import { READ_BACK } from './MailboxDialogView'
import type { MicrosoftMailboxDialogState } from './useMicrosoftMailboxDialog'

export function MicrosoftMailboxDialogView({ mailbox, form, change, error, problem, signIn, signingIn, save, saving, remove, removing, onClose }: MicrosoftMailboxDialogState): JSX.Element {
  const isNew = mailbox === null
  return (
    <FormDialog
      open
      onClose={onClose}
      title={isNew ? 'Add a Microsoft 365 mailbox' : mailbox.name}
      description={isNew ? 'You sign in at Microsoft, in your browser. AETERNA CRM never sees the password, and may only read.' : `${mailbox.address}, signed in to as ${mailbox.account}.`}
      size="lg"
      what="change the mailboxes"
      saveLabel={isNew ? 'Sign in at Microsoft' : 'Save'}
      saving={isNew ? signingIn : saving}
      onSave={isNew ? signIn : save}
      problem={problem}
      {...(remove ? { onRemove: remove, removeLabel: 'Stop reading it', removing } : {})}
      secondary={
        !isNew && (
          <WriteButton variant="secondary" icon={ExternalLink} loading={signingIn} disabled={saving} onClick={signIn} data-testid="mailbox-sign-in-again">
            Sign in again
          </WriteButton>
        )
      }
    >
      {isNew ? (
        <>
          <Pair>
            <Field label="A shared mailbox’s address" optional hint="Leave it empty to read the mailbox of whoever signs in." error={error('address')}>
              <TextInput
                type="email"
                value={form.address}
                maxLength={MAILBOX_LIMITS.address}
                placeholder="info@yourpractice.co.uk"
                autoComplete="off"
                data-autofocus
                onChange={(e) => change('address', e.target.value)}
                data-testid="microsoft-mailbox-address"
              />
            </Field>
            <Field label="What you call it" optional error={error('name')}>
              <TextInput value={form.name} maxLength={MAILBOX_LIMITS.name} placeholder="Office" autoComplete="off" onChange={(e) => change('name', e.target.value)} />
            </Field>
          </Pair>
          <Field label="How far back it is read" hint="Older email stays in the mailbox and isn’t brought in." error={error('readBack')}>
            <Select value={form.readBack} options={READ_BACK} onChange={(readBack) => change('readBack', readBack)} />
          </Field>
        </>
      ) : (
        <Field label="What you call it" optional error={error('name')}>
          <TextInput value={form.name} maxLength={MAILBOX_LIMITS.name} autoComplete="off" data-autofocus onChange={(e) => change('name', e.target.value)} />
        </Field>
      )}
      <Toggle checked={form.readsSent} onChange={(on) => change('readsSent', on)} label="Read what is sent from it too" description="So that a client’s record has both sides, whichever program an email was sent with." />
      {!isNew && <Toggle checked={form.paused} onChange={(on) => change('paused', on)} label="Pause it" description="Nothing is read until this is off again. Then it goes on from where it stopped." />}
      {signingIn && (
        <p role="status" className="rounded-xl bg-info/10 px-3 py-2 text-[13px] text-fg" data-testid="mailbox-signing-in">
          Your browser has Microsoft’s sign-in page. Finish there, within five minutes, and this closes by itself.
        </p>
      )}
    </FormDialog>
  )
}
