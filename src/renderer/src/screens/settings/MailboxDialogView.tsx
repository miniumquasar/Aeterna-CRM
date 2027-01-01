/**
 * The mailbox dialog, drawn: whose it is, how it is signed in to, and what is
 * read of it, with a way to try it before it is saved. Visual only
 * (CLAUDE.md, State Separation; 03_UI_Spec §7.1): everything it shows and
 * does comes from useMailboxDialog(). Owned by the messages domain.
 */
import { MAILBOX_LIMITS, MAIL_SECURITIES, MAIL_SECURITY_LABELS, READ_BACK_DAYS, type MailSecurity, type ReadBackDays } from '@shared/domain/mailboxes'
import { PasswordField } from '@renderer/components/session/PasswordField'
import { Field, GlassButton, Select, TextInput, Toggle, type SelectOption } from '@renderer/components/ui'
import { FormDialog, Pair } from '@renderer/screens/clients/kit/ui'
import type { MailboxDialogState } from './useMailboxDialog'

const SECURITIES: readonly SelectOption<MailSecurity>[] = MAIL_SECURITIES.map((value) => ({ value, label: MAIL_SECURITY_LABELS[value] }))
const FROM: Record<ReadBackDays, string> = { 0: 'From today on', 7: 'From a week ago', 30: 'From a month ago', 90: 'From three months ago' }
export const READ_BACK: readonly SelectOption<`${ReadBackDays}`>[] = READ_BACK_DAYS.map((days) => ({ value: `${days}`, label: FROM[days] }))

export function MailboxDialogView({ isNew, form, change, error, problem, tried, tryIt, trying, save, saving, remove, removing, onClose }: MailboxDialogState): JSX.Element {
  return (
    <FormDialog
      open
      onClose={onClose}
      title={isNew ? 'Add a mailbox' : form.name || form.address}
      description="The provider’s help calls these the incoming mail, or IMAP, settings. The password is kept encrypted, and only ever sent to this server."
      size="lg"
      what="change the mailboxes"
      saveLabel={isNew ? 'Add it' : 'Save'}
      saving={saving}
      onSave={save}
      problem={problem}
      {...(remove ? { onRemove: remove, removeLabel: 'Stop reading it', removing } : {})}
      secondary={
        <GlassButton loading={trying} disabled={saving} onClick={tryIt} data-testid="mailbox-try">
          Try it
        </GlassButton>
      }
    >
      <Pair>
        <Field label="Email address" error={error('address')}>
          <TextInput type="email" value={form.address} maxLength={MAILBOX_LIMITS.address} placeholder="office@yourpractice.co.uk" autoComplete="off" data-autofocus={isNew || undefined} onChange={(e) => change('address', e.target.value)} />
        </Field>
        <Field label="What you call it" optional error={error('name')}>
          <TextInput value={form.name} maxLength={MAILBOX_LIMITS.name} placeholder="Office" autoComplete="off" onChange={(e) => change('name', e.target.value)} />
        </Field>
      </Pair>
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
        <Field label="Server" error={error('host')}>
          <TextInput value={form.host} maxLength={MAILBOX_LIMITS.host} placeholder="imap.example.com" autoComplete="off" onChange={(e) => change('host', e.target.value)} />
        </Field>
        <Field label="Security" error={error('security')}>
          <Select value={form.security} options={SECURITIES} onChange={(security) => change('security', security)} />
        </Field>
        <Field label="Port" error={error('port')}>
          <TextInput inputMode="numeric" className="tabular" value={form.port} onChange={(e) => change('port', e.target.value)} />
        </Field>
      </div>
      <Pair>
        <Field label="User name" hint="Usually the whole email address." error={error('username')}>
          <TextInput value={form.username} maxLength={MAILBOX_LIMITS.username} autoComplete="off" onChange={(e) => change('username', e.target.value)} />
        </Field>
        <PasswordField
          label="Password"
          value={form.password}
          onChange={(password) => change('password', password)}
          autoComplete="new-password"
          hint={isNew ? 'An app password, for most providers.' : 'Saved. Type a new one to replace it.'}
          error={error('password')}
        />
      </Pair>
      {isNew && (
        <Field label="How far back it is read" hint="Older email stays in the mailbox and isn’t brought in." error={error('readBack')}>
          <Select value={form.readBack} options={READ_BACK} onChange={(readBack) => change('readBack', readBack)} />
        </Field>
      )}
      <Toggle checked={form.readsSent} onChange={(on) => change('readsSent', on)} label="Read what is sent from it too" description="So that a client’s record has both sides, whichever program an email was sent with." />
      {!isNew && <Toggle checked={form.paused} onChange={(on) => change('paused', on)} label="Pause it" description="Nothing is read until this is off again. Then it goes on from where it stopped." />}
      {tried && (
        <p role="status" className={`rounded-xl px-3 py-2 text-[13px] text-fg ${tried.ok ? 'bg-success/10' : 'bg-warning/10'}`} data-testid="mailbox-tried">
          {tried.words}
        </p>
      )}
    </FormDialog>
  )
}
