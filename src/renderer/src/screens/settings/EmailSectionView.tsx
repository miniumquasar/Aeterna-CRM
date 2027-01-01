/**
 * Settings → Email, drawn: how emails to clients go out. The mail app on this
 * computer by default; a partner or manager can instead have AETERNA CRM send
 * through an SMTP server, Microsoft 365 (Graph, after a browser sign-in) or
 * Resend, with a test email to check. Secrets are never shown again once
 * saved. Visual only (CLAUDE.md, State Separation; 03_UI_Spec §7.1):
 * everything it shows and does comes from useEmailForm(). Owned by the comms
 * domain.
 */
import { ChevronDown, ChevronRight, LogIn, LogOut, Send } from 'lucide-react'
import type { SmtpSecurity } from '@shared/contracts/comms'
import { EMAIL_FILES_MB } from '@shared/domain/comms'
import { ReadOnlyNote } from '@renderer/components/licence/ReadOnlyNote'
import { WriteButton } from '@renderer/components/licence/WriteButton'
import { PasswordField } from '@renderer/components/session/PasswordField'
import { Field, FieldPair, FormProblem, GlassButton, GlassPanel, RadioCards, Select, TextInput, type SelectOption } from '@renderer/components/ui'
import type { EmailFormState } from './useEmailSection'

/** The SMTP security choices, each with the port it usually uses. */
const SMTP_SECURITY_OPTIONS: readonly SelectOption<SmtpSecurity>[] = [
  { value: 'starttls', label: 'STARTTLS (usually port 587)' },
  { value: 'tls', label: 'TLS (usually port 465)' }
]

const FILES_HINT = `From ${EMAIL_FILES_MB.least} to ${EMAIL_FILES_MB.most}. Many mailboxes refuse an email over 20 to 25 MB, and files grow by about a third on the way.`

/** A secret's hint once one is saved and none is typed. */
const KEPT = 'Saved. Type a new one to replace it.'

export function EmailSectionView(props: EmailFormState): JSX.Element {
  const { form, errors, problem } = props
  return (
    <form
      noValidate
      className="flex flex-col gap-6"
      onSubmit={(e) => {
        e.preventDefault()
        props.save()
      }}
    >
      <ReadOnlyNote what="change the email settings" />
      <p className="text-sm text-fg-muted">How emails to clients go out. Every email is recorded in the client’s conversation, with who sent it, who it went to and the full text.</p>
      <RadioCards label="How emails go out" columns={2} value={form.method} onChange={props.setMethod} options={props.methodOptions} />
      {errors.method && <FormProblem>{errors.method}</FormProblem>}

      {form.method !== 'mail_app' && (
        <FieldPair>
          <Field label="Name emails come from" error={errors.fromName ?? null}>
            <TextInput value={form.fromName} maxLength={100} onChange={(e) => props.setFromName(e.target.value)} />
          </Field>
          <Field label="Replies go to" optional hint="Leave empty for replies to go to the sending address." error={errors.replyTo ?? null}>
            <TextInput type="email" value={form.replyTo} placeholder="office@yourpractice.co.uk" onChange={(e) => props.setReplyTo(e.target.value)} />
          </Field>
        </FieldPair>
      )}

      {form.method === 'smtp' && <SmtpPanel {...props} />}
      {form.method === 'smtp' && form.filesMb !== null && (
        <Field label="The most a client’s files may come to with one email (MB)" hint={FILES_HINT} error={errors.filesMb ?? null}>
          <TextInput inputMode="numeric" className="tabular max-w-[8rem]" value={form.filesMb} onChange={(e) => props.setFilesMb(e.target.value)} data-testid="email-files-mb" />
        </Field>
      )}
      {(form.method === 'microsoft365' || props.readsMicrosoft) && <Microsoft365Panel {...props} />}

      {form.method === 'resend' && (
        <GlassPanel tone="sunken" padding="sm" aria-label="Resend">
          <FieldPair>
            <PasswordField label="API key" value={props.resendKey} onChange={props.setResendKey} autoComplete="new-password" hint={props.resendKeyKept ? KEPT : 'From resend.com → API Keys (sending access is enough).'} error={errors['resend.apiKey'] ?? null} />
            <Field label="Emails come from" hint="On a domain verified in Resend." error={errors['resend.from'] ?? null}>
              <TextInput type="email" value={form.resend.from} placeholder="office@yourpractice.co.uk" onChange={(e) => props.setResendFrom(e.target.value)} />
            </Field>
          </FieldPair>
        </GlassPanel>
      )}

      {problem && <FormProblem>{problem}</FormProblem>}

      <div className="flex flex-wrap items-end justify-between gap-4">
        <WriteButton variant="primary" type="submit" loading={props.saving} disabled={!props.changed || props.busy} data-testid="email-save">
          Save email settings
        </WriteButton>
        <div className="flex flex-wrap items-end gap-2">
          <Field label="Send a test email to" error={errors.to ?? null}>
            <TextInput type="email" className="min-w-[16rem]" value={props.testTo} placeholder="you@yourpractice.co.uk" onChange={(e) => props.setTestTo(e.target.value)} />
          </Field>
          <WriteButton icon={Send} loading={props.testing} disabled={props.busy || !props.testTo.trim() || props.changed} title={props.changed ? 'Save first' : undefined} onClick={props.sendTest} data-testid="email-test">
            Send a test
          </WriteButton>
        </div>
      </div>
    </form>
  )
}

function SmtpPanel({ form, errors, smtpPassword, setSmtpPassword, smtpPasswordKept, setSmtpHost, setSmtpPort, setSmtpSecurity, setSmtpUsername, setSmtpFrom }: EmailFormState): JSX.Element {
  return (
    <GlassPanel tone="sunken" padding="sm" className="flex flex-col gap-4" aria-label="SMTP server">
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
        <Field label="Server" error={errors['smtp.host'] ?? null}>
          <TextInput value={form.smtp.host} placeholder="smtp.example.com" autoComplete="off" onChange={(e) => setSmtpHost(e.target.value)} />
        </Field>
        <Field label="Port" error={errors['smtp.port'] ?? null}>
          <TextInput inputMode="numeric" className="tabular" value={form.smtp.port} onChange={(e) => setSmtpPort(e.target.value)} />
        </Field>
        <Field label="Security" error={errors['smtp.security'] ?? null}>
          <Select value={form.smtp.security} options={SMTP_SECURITY_OPTIONS} onChange={setSmtpSecurity} />
        </Field>
      </div>
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
        <Field label="Username" error={errors['smtp.username'] ?? null}>
          <TextInput value={form.smtp.username} autoComplete="off" onChange={(e) => setSmtpUsername(e.target.value)} />
        </Field>
        <PasswordField label="Password" value={smtpPassword} onChange={setSmtpPassword} autoComplete="new-password" hint={smtpPasswordKept ? KEPT : 'An app password, for most providers.'} error={errors['smtp.password'] ?? null} />
        <Field label="Emails come from" error={errors['smtp.from'] ?? null}>
          <TextInput type="email" value={form.smtp.from} placeholder="office@yourpractice.co.uk" onChange={(e) => setSmtpFrom(e.target.value)} />
        </Field>
      </div>
      <p className="text-xs text-fg-muted">Microsoft 365 mailboxes: choose Microsoft 365 instead. Microsoft is switching off password sign-in for SMTP, so SMTP with a Microsoft 365 password will stop working.</p>
    </GlassPanel>
  )
}

function Microsoft365Panel({ form, errors, setTenant, setClientId, howToOpen, toggleHowTo, readsMicrosoft, ...signing }: EmailFormState): JSX.Element {
  const { signedIn, account, signIn, canSignIn, signingIn, waitingForBrowser, signOut, signingOut } = signing
  // The same registration serves for sending and for reading mailboxes; the sign-in here is the one for sending.
  const sends = form.method === 'microsoft365'
  return (
    <GlassPanel tone="sunken" padding="sm" className="flex flex-col gap-4" aria-label="Microsoft 365">
      {!sends && <p className="text-[13px] text-fg-muted">For reading mailboxes at Microsoft 365: the practice’s own registration there. Save these two, then add the mailbox in Settings → Mailboxes. Leave them empty if it has none.</p>}
      <FieldPair>
        <Field label="Tenant ID (or the organisation’s domain)" error={errors['microsoft365.tenant'] ?? null}>
          <TextInput value={form.m365.tenant} placeholder="yourpractice.onmicrosoft.com" autoComplete="off" onChange={(e) => setTenant(e.target.value)} />
        </Field>
        <Field label="Application (client) ID" error={errors['microsoft365.clientId'] ?? null}>
          <TextInput value={form.m365.clientId} placeholder="1a2b3c4d-…" className="ref-figures" autoComplete="off" onChange={(e) => setClientId(e.target.value)} />
        </Field>
      </FieldPair>
      {sends && (
        <div className="flex flex-wrap items-center gap-3">
          {signedIn ? (
            <>
              <span className="text-sm text-success">Signed in as {account}</span>
              <WriteButton size="sm" icon={LogOut} loading={signingOut} onClick={signOut}>
                Sign out
              </WriteButton>
            </>
          ) : (
            <WriteButton size="sm" icon={LogIn} loading={signingIn} disabled={!canSignIn} onClick={signIn}>
              {waitingForBrowser ? 'Waiting for the browser…' : 'Sign in to Microsoft 365…'}
            </WriteButton>
          )}
        </div>
      )}
      <GlassButton size="sm" variant="ghost" icon={howToOpen ? ChevronDown : ChevronRight} onClick={toggleHowTo} aria-expanded={howToOpen} className="self-start">
        How to register AETERNA CRM in Microsoft 365 (once, by an administrator)
      </GlassButton>
      {howToOpen && (
        <ol className="list-decimal space-y-1 pl-5 text-[13px] leading-5 text-fg-muted">
          <li>Sign in to the Microsoft Entra admin centre (entra.microsoft.com) as an administrator.</li>
          <li>App registrations → New registration. Name: AETERNA CRM. Accounts in this organisational directory only.</li>
          <li>Redirect URI: choose “Public client/native (mobile &amp; desktop)” and enter http://localhost. Register.</li>
          <li>Authentication → Advanced settings → Allow public client flows: Yes. Save.</li>
          <li>API permissions → Add a permission → Microsoft Graph → Delegated: Mail.Send and User.Read{readsMicrosoft && '; and, to read mailboxes here, Mail.Read and Mail.Read.Shared'}. Then “Grant admin consent”.</li>
          <li>From Overview, copy the Directory (tenant) ID and the Application (client) ID into the boxes above, then {sends ? 'sign in' : 'save'}.</li>
        </ol>
      )}
    </GlassPanel>
  )
}
