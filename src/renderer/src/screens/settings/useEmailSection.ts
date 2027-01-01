/**
 * Settings → Email: state and actions for EmailSectionView.tsx, which draws
 * what this returns (03_UI_Spec §7.1, OD-2 strict). Owned by the comms domain.
 *
 * useEmailSection() reads `email.settings`: loading, the problem with Try
 * again, or the settings saved with the key the container gives the form, so
 * the form starts afresh from whatever was saved last.
 *
 * useEmailForm(saved) holds the form, which the container keys by that key:
 *  - the draft (how emails go out, the name and reply address, the SMTP
 *    server, the Microsoft 365 IDs, the Resend address, how much a client's
 *    files may come to with one email) and the SMTP password and Resend API
 *    key typed, never shown again once saved;
 *  - `email.saveSettings` for Save, with its toast;
 *  - `email.microsoftSignIn` after the IDs are saved (keeping the way in
 *    use), then the way switched to Microsoft 365; `email.microsoftSignOut`;
 *  - `email.sendTest` to the address typed, once nothing is left unsaved;
 *  - a refused field shown on its box, any other refusal as the form's
 *    problem, and whether the Microsoft 365 how-to is open.
 *
 * Saves, the sign-in and the sign-out invalidate through COMMS_QUERIES; the
 * test email changes nothing the section shows.
 *
 *   const s = useEmailSection()
 *   if (s.state === 'ready') <EmailForm key={s.formKey} saved={s.saved} />
 *   // EmailForm: <EmailSectionView {...useEmailForm(saved)} />
 */
import { useState } from 'react'
import type { EmailSettings, EmailSettingsInput, SmtpSecurity } from '@shared/contracts/comms'
import { EMAIL_METHODS, EMAIL_METHOD_DESCRIPTIONS, EMAIL_METHOD_LABELS, type EmailMethod } from '@shared/domain/comms'
import { readsMicrosoft } from '@shared/files-and-messages'
import { currentSwitches } from '@renderer/lib/switches'
import { toast } from '@renderer/stores/toast'
import { useApiMutation, useApiQuery, type ApiCallError } from '@renderer/lib/api'
import { refusedField } from '@renderer/screens/clients/kit/ui'
import { COMMS_QUERIES } from '@renderer/screens/comms/kit'

export type EmailSectionState =
  | { state: 'loading' }
  | { state: 'error'; title: string; error: ApiCallError; retry: () => void; retrying: boolean }
  | { state: 'ready'; saved: EmailSettings; formKey: string }

export function useEmailSection(): EmailSectionState {
  const q = useApiQuery('email.settings', undefined)
  if (q.isPending) return { state: 'loading' }
  if (q.isError) return { state: 'error', title: 'The email settings couldn’t be loaded', error: q.error, retry: () => void q.refetch(), retrying: q.isFetching }
  return { state: 'ready', saved: q.data, formKey: JSON.stringify(q.data) }
}

/** The form as typed; numbers stay text until they are sent. */
export interface EmailDraft {
  method: EmailMethod
  fromName: string
  replyTo: string
  smtp: { host: string; port: string; security: SmtpSecurity; username: string; from: string }
  m365: { tenant: string; clientId: string }
  resend: { from: string }
  /** Null while the app sends no files with an email. */
  filesMb: string | null
}

/** One way emails can go out, as its card shows it ('SMTP server · in use'). */
export interface EmailMethodOption {
  value: EmailMethod
  label: string
  description: string
}

/** The port each SMTP security choice usually uses, put in when it is chosen. */
const USUAL_PORT: Record<SmtpSecurity, string> = { starttls: '587', tls: '465' }

export interface EmailFormState {
  /** The draft, for the boxes to show. */
  form: EmailDraft
  /** Every way emails can go out, the one saved marked "in use". */
  methodOptions: EmailMethodOption[]
  setMethod: (method: EmailMethod) => void
  setFromName: (name: string) => void
  setReplyTo: (address: string) => void
  setSmtpHost: (host: string) => void
  /** Keeps the digits only. */
  setSmtpPort: (port: string) => void
  /** Also puts in the port that security usually uses. */
  setSmtpSecurity: (security: SmtpSecurity) => void
  setSmtpUsername: (username: string) => void
  setSmtpFrom: (address: string) => void
  /** The SMTP password typed, not yet saved. */
  smtpPassword: string
  setSmtpPassword: (password: string) => void
  /** A password is saved and none is typed. */
  smtpPasswordKept: boolean
  /** Spaces trimmed as typed. */
  setTenant: (tenant: string) => void
  /** Spaces trimmed as typed. */
  setClientId: (clientId: string) => void
  /** A Microsoft 365 mailbox is signed in. */
  signedIn: boolean
  /** The account signed in, as Microsoft gave it. */
  account: string | null
  /** Saves the IDs typed, then opens the sign-in page in the browser. */
  signIn: () => void
  /** Both IDs are typed. */
  canSignIn: boolean
  /** The IDs are being saved or the sign-in is under way. */
  signingIn: boolean
  /** The sign-in page is open in the browser, waiting for the person. */
  waitingForBrowser: boolean
  signOut: () => void
  signingOut: boolean
  /** Mailboxes at Microsoft 365 can be read here, so its two IDs are asked for whichever way emails go out (block 11I). */
  readsMicrosoft: boolean
  /** Whether the Microsoft 365 how-to is open. */
  howToOpen: boolean
  toggleHowTo: () => void
  /** The Resend API key typed, not yet saved. */
  resendKey: string
  setResendKey: (key: string) => void
  /** A key is saved and none is typed. */
  resendKeyKept: boolean
  setResendFrom: (address: string) => void
  /** What a client's files may come to with one email, in MB; keeps the digits only. */
  setFilesMb: (mb: string) => void
  /** Refusals tied to a box, by field ('smtp.host', 'to', …). */
  errors: Record<string, string>
  /** A refusal tied to no box. */
  problem: string | null
  save: () => void
  saving: boolean
  /** Something differs from what is saved. */
  changed: boolean
  /** Save, a test, the sign-in or the sign-out is under way. */
  busy: boolean
  /** The address the test email goes to. */
  testTo: string
  setTestTo: (address: string) => void
  sendTest: () => void
  testing: boolean
}

const draftOf = (s: EmailSettings): EmailDraft => ({
  method: s.method,
  fromName: s.fromName,
  replyTo: s.replyTo ?? '',
  smtp: { host: s.smtp.host, port: String(s.smtp.port), security: s.smtp.security, username: s.smtp.username, from: s.smtp.from },
  m365: { tenant: s.microsoft365.tenant, clientId: s.microsoft365.clientId },
  resend: { from: s.resend.from },
  filesMb: s.filesMb === undefined ? null : String(s.filesMb)
})

export function useEmailForm(saved: EmailSettings): EmailFormState {
  const [form, setForm] = useState<EmailDraft>(() => draftOf(saved))
  const [smtpPassword, setSmtpPassword] = useState('')
  const [resendKey, setResendKey] = useState('')
  const [testTo, setTestTo] = useState('')
  const [howToOpen, setHowToOpen] = useState(false)
  const [errors, setErrors] = useState<Record<string, string>>({})
  const [problem, setProblem] = useState<string | null>(null)
  const save = useApiMutation('email.saveSettings', { invalidates: COMMS_QUERIES })
  const test = useApiMutation('email.sendTest')
  const signIn = useApiMutation('email.microsoftSignIn', { invalidates: COMMS_QUERIES })
  const signOut = useApiMutation('email.microsoftSignOut', { invalidates: COMMS_QUERIES })
  const busy = save.isPending || test.isPending || signIn.isPending || signOut.isPending
  const changed = JSON.stringify(form) !== JSON.stringify(draftOf(saved)) || !!smtpPassword || !!resendKey

  const input = (method: EmailMethod = form.method): EmailSettingsInput => ({
    method,
    fromName: form.fromName,
    replyTo: form.replyTo || null,
    smtp: { host: form.smtp.host, port: Number(form.smtp.port) || 0, security: form.smtp.security, username: form.smtp.username, from: form.smtp.from, ...(smtpPassword ? { password: smtpPassword } : {}) },
    microsoft365: { tenant: form.m365.tenant, clientId: form.m365.clientId },
    resend: { from: form.resend.from, ...(resendKey ? { apiKey: resendKey } : {}) },
    ...(form.filesMb === null ? {} : { filesMb: Number(form.filesMb) || 0 })
  })
  const fail = (err: unknown): void => {
    const f = refusedField(err)
    if (f.field) setErrors({ [f.field]: f.message })
    else setProblem(f.message)
  }
  const clear = (): void => {
    setErrors({})
    setProblem(null)
  }
  const doSave = (): void => {
    clear()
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
    clear()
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
    clear()
    test.mutate(
      { to: testTo },
      {
        onSuccess: (r) => (r.outcome === 'opened' ? toast.success('The test email opened in your mail app', { description: `Addressed to ${r.to}. Send it from there.` }) : toast.success(`Test email sent to ${r.to}`, { description: 'Check it arrived (and isn’t in junk).' })),
        onError: fail
      }
    )
  }
  const set = <K extends keyof EmailDraft>(k: K, v: EmailDraft[K]): void => setForm((f) => ({ ...f, [k]: v }))
  const setSmtp = (part: Partial<EmailDraft['smtp']>): void => setForm((f) => ({ ...f, smtp: { ...f.smtp, ...part } }))
  const setM365 = (part: Partial<EmailDraft['m365']>): void => setForm((f) => ({ ...f, m365: { ...f.m365, ...part } }))

  return {
    form,
    methodOptions: EMAIL_METHODS.map((m) => ({ value: m, label: `${EMAIL_METHOD_LABELS[m]}${saved.method === m ? ' · in use' : ''}`, description: EMAIL_METHOD_DESCRIPTIONS[m] })),
    setMethod: (m) => set('method', m),
    setFromName: (v) => set('fromName', v),
    setReplyTo: (v) => set('replyTo', v),
    setSmtpHost: (host) => setSmtp({ host }),
    setSmtpPort: (port) => setSmtp({ port: port.replace(/\D/g, '') }),
    setSmtpSecurity: (security) => setSmtp({ security, port: USUAL_PORT[security] }),
    setSmtpUsername: (username) => setSmtp({ username }),
    setSmtpFrom: (from) => setSmtp({ from }),
    smtpPassword,
    setSmtpPassword,
    smtpPasswordKept: saved.smtp.hasPassword && !smtpPassword,
    setTenant: (tenant) => setM365({ tenant: tenant.trim() }),
    setClientId: (clientId) => setM365({ clientId: clientId.trim() }),
    signedIn: saved.microsoft365.connected,
    account: saved.microsoft365.account,
    signIn: doSignIn,
    canSignIn: !!form.m365.tenant && !!form.m365.clientId,
    signingIn: signIn.isPending || save.isPending,
    waitingForBrowser: signIn.isPending,
    signOut: doSignOut,
    signingOut: signOut.isPending,
    readsMicrosoft: readsMicrosoft(currentSwitches()),
    howToOpen,
    toggleHowTo: () => setHowToOpen((v) => !v),
    resendKey,
    setResendKey,
    resendKeyKept: saved.resend.hasKey && !resendKey,
    setResendFrom: (from) => set('resend', { from }),
    setFilesMb: (mb) => set('filesMb', mb.replace(/\D/g, '')),
    errors,
    problem,
    save: doSave,
    saving: save.isPending,
    changed,
    busy,
    testTo,
    setTestTo,
    sendTest: doTest,
    testing: test.isPending
  }
}
