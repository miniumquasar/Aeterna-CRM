/**
 * Settings → Email: how emails to clients go out. The mail app on this
 * computer by default; a partner or manager can instead have AETERNA CRM
 * send through an SMTP server, Microsoft 365 (Graph, after a browser
 * sign-in) or Resend, with a test email to check. Secrets are never shown
 * again once saved. Owned by the comms domain.
 */
import { useState } from 'react'
import { ChevronDown, ChevronRight, LogIn, LogOut, Send } from 'lucide-react'
import type { EmailMethod, EmailSettings, EmailSettingsInput, SmtpSecurity } from '@shared/contracts/comms'
import { EMAIL_METHODS, EMAIL_METHOD_DESCRIPTIONS, EMAIL_METHOD_LABELS } from '@shared/domain/comms'
import { Field, GlassButton, GlassPanel, Loading, LoadProblem, RadioCards, Select, TextInput, toast } from '@renderer/components/ui'
import { ReadOnlyNote } from '@renderer/components/licence/ReadOnlyNote'
import { WriteButton } from '@renderer/components/licence/WriteButton'
import { PasswordField } from '@renderer/components/session/PasswordField'
import { useApiMutation, useApiQuery } from '@renderer/lib/api'
import { refusedField } from '@renderer/screens/clients/kit/ui'
import { Pair, Problem } from '@renderer/screens/comms/kit'

const INVALIDATES = ['email.settings', 'email.status'] as const

export default function EmailSection(): JSX.Element {
  const q = useApiQuery('email.settings', undefined)
  if (q.isPending) return <Loading label="Loading the email settings…" />
  if (q.isError) return <LoadProblem title="The email settings couldn’t be loaded" error={q.error} onRetry={() => void q.refetch()} retrying={q.isFetching} />
  return <EmailForm key={JSON.stringify(q.data)} saved={q.data} />
}

type Draft = { method: EmailMethod; fromName: string; replyTo: string; smtp: { host: string; port: string; security: SmtpSecurity; username: string; from: string }; m365: { tenant: string; clientId: string }; resend: { from: string } }

const draftOf = (s: EmailSettings): Draft => ({
  method: s.method,
  fromName: s.fromName,
  replyTo: s.replyTo ?? '',
  smtp: { host: s.smtp.host, port: String(s.smtp.port), security: s.smtp.security, username: s.smtp.username, from: s.smtp.from },
  m365: { tenant: s.microsoft365.tenant, clientId: s.microsoft365.clientId },
  resend: { from: s.resend.from }
})

function EmailForm({ saved }: { saved: EmailSettings }): JSX.Element {
  const [form, setForm] = useState<Draft>(() => draftOf(saved))
  const [smtpPassword, setSmtpPassword] = useState('')
  const [resendKey, setResendKey] = useState('')
  const [testTo, setTestTo] = useState('')
  const [howTo, setHowTo] = useState(false)
  const [errors, setErrors] = useState<Record<string, string>>({})
  const [problem, setProblem] = useState<string | null>(null)
  const save = useApiMutation('email.saveSettings', { invalidates: INVALIDATES })
  const test = useApiMutation('email.sendTest')
  const signIn = useApiMutation('email.microsoftSignIn', { invalidates: INVALIDATES })
  const signOut = useApiMutation('email.microsoftSignOut', { invalidates: INVALIDATES })
  const busy = save.isPending || test.isPending || signIn.isPending || signOut.isPending
  const changed = JSON.stringify(form) !== JSON.stringify(draftOf(saved)) || !!smtpPassword || !!resendKey

  const input = (method: EmailMethod = form.method): EmailSettingsInput => ({
    method,
    fromName: form.fromName,
    replyTo: form.replyTo || null,
    smtp: { host: form.smtp.host, port: Number(form.smtp.port) || 0, security: form.smtp.security, username: form.smtp.username, from: form.smtp.from, ...(smtpPassword ? { password: smtpPassword } : {}) },
    microsoft365: { tenant: form.m365.tenant, clientId: form.m365.clientId },
    resend: { from: form.resend.from, ...(resendKey ? { apiKey: resendKey } : {}) }
  })
  const fail = (err: unknown): void => {
    const f = refusedField(err)
    if (f.field) setErrors({ [f.field]: f.message })
    else setProblem(f.message)
  }
  const doSave = (): void => {
    setErrors({})
    setProblem(null)
    save.mutate(input(), {
      onSuccess: (s) => {
        setSmtpPassword('')
        setResendKey('')
        toast.success('Email settings saved', { description: s.method === 'mail_app' ? 'Emails open in the mail app on this computer.' : `Emails are sent by ${EMAIL_METHOD_LABELS[s.method]}. Send a test email to check.` })
      },
      onError: fail
    })
  }
  const doSignIn = (): void => {
    setErrors({})
    setProblem(null)
    // The IDs are saved first (keeping the way currently in use); the sign-in uses the saved ones.
    save.mutate(input(saved.method), {
      onSuccess: () => {
        toast.info('A sign-in page has opened in your browser', { description: 'Sign in with the mailbox the practice sends from, then come back here.', durationMs: 10_000 })
        signIn.mutate(undefined, {
          onSuccess: (r) => {
            save.mutate({ method: 'microsoft365' }, { onError: fail })
            toast.success(`Signed in as ${r.account}`, { description: 'Emails are now sent through Microsoft 365. Send a test email to check.' })
          },
          onError: fail
        })
      },
      onError: fail
    })
  }
  const doSignOut = (): void =>
    signOut.mutate(undefined, {
      onSuccess: () => toast.success('Signed out of Microsoft 365', { description: 'Emails open in the mail app until another way is chosen.' }),
      onError: fail
    })
  const doTest = (): void => {
    setErrors({})
    setProblem(null)
    test.mutate(
      { to: testTo },
      {
        onSuccess: (r) => (r.outcome === 'opened' ? toast.success('The test email opened in your mail app', { description: `Addressed to ${r.to}. Send it from there.` }) : toast.success(`Test email sent to ${r.to}`, { description: 'Check it arrived (and isn’t in junk).' })),
        onError: fail
      }
    )
  }
  const set = <K extends keyof Draft>(k: K, v: Draft[K]): void => setForm((f) => ({ ...f, [k]: v }))
  const hint = (saved: boolean, typed: string, otherwise: string): string => (saved && !typed ? 'Saved. Type a new one to replace it.' : otherwise)

  return (
    <form
      noValidate
      className="flex flex-col gap-6"
      onSubmit={(e) => {
        e.preventDefault()
        doSave()
      }}
    >
      <ReadOnlyNote what="change the email settings" />
      <p className="text-sm text-fg-muted">How emails to clients go out. Every email is recorded in the client’s conversation, with who sent it, who it went to and the full text.</p>
      <RadioCards label="How emails go out" columns={2} value={form.method} onChange={(m) => set('method', m)} options={EMAIL_METHODS.map((m) => ({ value: m, label: `${EMAIL_METHOD_LABELS[m]}${saved.method === m ? ' · in use' : ''}`, description: EMAIL_METHOD_DESCRIPTIONS[m] }))} />
      {errors.method && <Problem>{errors.method}</Problem>}

      {form.method !== 'mail_app' && (
        <Pair>
          <Field label="Name emails come from" error={errors.fromName ?? null}>
            <TextInput value={form.fromName} maxLength={100} onChange={(e) => set('fromName', e.target.value)} />
          </Field>
          <Field label="Replies go to" optional hint="Leave empty for replies to go to the sending address." error={errors.replyTo ?? null}>
            <TextInput type="email" value={form.replyTo} placeholder="office@yourpractice.co.uk" onChange={(e) => set('replyTo', e.target.value)} />
          </Field>
        </Pair>
      )}

      {form.method === 'smtp' && (
        <GlassPanel tone="sunken" padding="sm" className="flex flex-col gap-4" aria-label="SMTP server">
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
            <Field label="Server" error={errors['smtp.host'] ?? null}>
              <TextInput value={form.smtp.host} placeholder="smtp.example.com" autoComplete="off" onChange={(e) => set('smtp', { ...form.smtp, host: e.target.value })} />
            </Field>
            <Field label="Port" error={errors['smtp.port'] ?? null}>
              <TextInput inputMode="numeric" className="tabular" value={form.smtp.port} onChange={(e) => set('smtp', { ...form.smtp, port: e.target.value.replace(/\D/g, '') })} />
            </Field>
            <Field label="Security" error={errors['smtp.security'] ?? null}>
              <Select
                value={form.smtp.security}
                options={[
                  { value: 'starttls', label: 'STARTTLS (usually port 587)' },
                  { value: 'tls', label: 'TLS (usually port 465)' }
                ]}
                onChange={(s) => set('smtp', { ...form.smtp, security: s, port: s === 'tls' ? '465' : '587' })}
              />
            </Field>
          </div>
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
            <Field label="Username" error={errors['smtp.username'] ?? null}>
              <TextInput value={form.smtp.username} autoComplete="off" onChange={(e) => set('smtp', { ...form.smtp, username: e.target.value })} />
            </Field>
            <PasswordField label="Password" value={smtpPassword} onChange={setSmtpPassword} autoComplete="new-password" hint={hint(saved.smtp.hasPassword, smtpPassword, 'An app password, for most providers.')} error={errors['smtp.password'] ?? null} />
            <Field label="Emails come from" error={errors['smtp.from'] ?? null}>
              <TextInput type="email" value={form.smtp.from} placeholder="office@yourpractice.co.uk" onChange={(e) => set('smtp', { ...form.smtp, from: e.target.value })} />
            </Field>
          </div>
          <p className="text-xs text-fg-muted">Microsoft 365 mailboxes: choose Microsoft 365 instead. Microsoft is switching off password sign-in for SMTP, so SMTP with a Microsoft 365 password will stop working.</p>
        </GlassPanel>
      )}

      {form.method === 'microsoft365' && (
        <GlassPanel tone="sunken" padding="sm" className="flex flex-col gap-4" aria-label="Microsoft 365">
          <Pair>
            <Field label="Tenant ID (or the organisation’s domain)" error={errors['microsoft365.tenant'] ?? null}>
              <TextInput value={form.m365.tenant} placeholder="yourpractice.onmicrosoft.com" autoComplete="off" onChange={(e) => set('m365', { ...form.m365, tenant: e.target.value.trim() })} />
            </Field>
            <Field label="Application (client) ID" error={errors['microsoft365.clientId'] ?? null}>
              <TextInput value={form.m365.clientId} placeholder="1a2b3c4d-…" className="ref-figures" autoComplete="off" onChange={(e) => set('m365', { ...form.m365, clientId: e.target.value.trim() })} />
            </Field>
          </Pair>
          <div className="flex flex-wrap items-center gap-3">
            {saved.microsoft365.connected ? (
              <>
                <span className="text-sm text-success">Signed in as {saved.microsoft365.account}</span>
                <WriteButton size="sm" icon={LogOut} loading={signOut.isPending} onClick={doSignOut}>
                  Sign out
                </WriteButton>
              </>
            ) : (
              <WriteButton size="sm" icon={LogIn} loading={signIn.isPending || save.isPending} disabled={!form.m365.tenant || !form.m365.clientId} onClick={doSignIn}>
                {signIn.isPending ? 'Waiting for the browser…' : 'Sign in to Microsoft 365…'}
              </WriteButton>
            )}
          </div>
          <GlassButton size="sm" variant="ghost" icon={howTo ? ChevronDown : ChevronRight} onClick={() => setHowTo((v) => !v)} aria-expanded={howTo} className="self-start">
            How to register AETERNA CRM in Microsoft 365 (once, by an administrator)
          </GlassButton>
          {howTo && (
            <ol className="list-decimal space-y-1 pl-5 text-[13px] leading-5 text-fg-muted">
              <li>Sign in to the Microsoft Entra admin centre (entra.microsoft.com) as an administrator.</li>
              <li>App registrations → New registration. Name: AETERNA CRM. Accounts in this organisational directory only.</li>
              <li>Redirect URI: choose “Public client/native (mobile &amp; desktop)” and enter http://localhost. Register.</li>
              <li>Authentication → Advanced settings → Allow public client flows: Yes. Save.</li>
              <li>API permissions → Add a permission → Microsoft Graph → Delegated: Mail.Send and User.Read. Then “Grant admin consent”.</li>
              <li>From Overview, copy the Directory (tenant) ID and the Application (client) ID into the boxes above, then sign in.</li>
            </ol>
          )}
        </GlassPanel>
      )}

      {form.method === 'resend' && (
        <GlassPanel tone="sunken" padding="sm" aria-label="Resend">
          <Pair>
            <PasswordField label="API key" value={resendKey} onChange={setResendKey} autoComplete="new-password" hint={hint(saved.resend.hasKey, resendKey, 'From resend.com → API Keys (sending access is enough).')} error={errors['resend.apiKey'] ?? null} />
            <Field label="Emails come from" hint="On a domain verified in Resend." error={errors['resend.from'] ?? null}>
              <TextInput type="email" value={form.resend.from} placeholder="office@yourpractice.co.uk" onChange={(e) => set('resend', { from: e.target.value })} />
            </Field>
          </Pair>
        </GlassPanel>
      )}

      {problem && <Problem>{problem}</Problem>}

      <div className="flex flex-wrap items-end justify-between gap-4">
        <WriteButton variant="primary" type="submit" loading={save.isPending} disabled={!changed || busy} data-testid="email-save">
          Save email settings
        </WriteButton>
        <div className="flex flex-wrap items-end gap-2">
          <Field label="Send a test email to" error={errors.to ?? null}>
            <TextInput type="email" className="min-w-[16rem]" value={testTo} placeholder="you@yourpractice.co.uk" onChange={(e) => setTestTo(e.target.value)} />
          </Field>
          <WriteButton icon={Send} loading={test.isPending} disabled={busy || !testTo.trim() || changed} title={changed ? 'Save first' : undefined} onClick={doTest} data-testid="email-test">
            Send a test
          </WriteButton>
        </div>
      </div>
    </form>
  )
}
