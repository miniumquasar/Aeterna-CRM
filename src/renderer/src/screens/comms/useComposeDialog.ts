/**
 * Writing to a client: state and actions for ComposeDialogView.tsx, which
 * draws what this returns (03_UI_Spec §7.1, OD-2 strict). Owned by the comms
 * domain.
 *
 * An answer to an email a client sent starts from that email (reply.ts), and
 * the client's files can go with an email where the app sends any
 * (useAttachedFiles.ts); both came with block 11D.
 *
 * Two hooks, because the form starts from what is read first:
 *  - useComposeDialog() reads what the message starts from: the client's
 *    conversation (`comms.timeline`, for the record and its contacts), how
 *    email goes (`email.status`), the templates (`templates.list`), the
 *    client's merge values (`templates.merge`) and, when the dialog was
 *    opened with a template, that template filled in (`templates.merge`
 *    with its key, and what only the opener knows, such as what onboarding
 *    waits for);
 *  - useComposeForm() holds the form once they are read: the way it is
 *    sent, who it goes to, the template, the subject and message, the
 *    follow-up, the dialog's own checks and the fields a refusal sends the
 *    person to. Choosing a template fills it in from the client's record
 *    (`templates.merge`, asking first before what has been written is
 *    replaced); Suggest one asks which template suits the client now
 *    (`templates.suggest`) and says why. Send runs `email.send` or
 *    `whatsapp.open`, each invalidating through COMMS_QUERIES, with the same
 *    toasts.
 *
 *   const opening = useComposeDialog(clientId, templateKey)
 *   // once opening.state is 'ready':
 *   <ComposeDialogView {...useComposeForm(opening.start, mode, onClose)} />
 */
import { useRef, useState, type RefObject } from 'react'
import type { ClientTimeline, Communication, EmailStatus, EmailTemplate, MergeInput, TemplateSuggestion } from '@shared/contracts/comms'
import { unfilled } from '@shared/domain/comms'
import { addDays, type CivilDate } from '@shared/domain/dates'
import type { SelectOption } from '@renderer/components/ui'
import { toast } from '@renderer/stores/toast'
import { useConfirm } from '@renderer/stores/confirm'
import { invoke, useApiMutation, useApiQuery, type ApiCallError } from '@renderer/lib/api'
import { refusedField } from '@renderer/screens/clients/kit/ui'
import { COMMS_QUERIES, emailRecipients, insertAt, phoneRecipients, useEmailStatus, useToday } from './kit'
import { replyTo, withoutQuoted } from './reply'
import { useAttachedFiles, type AttachedFiles } from './useAttachedFiles'

export type ComposeMode = 'email' | 'whatsapp'

/** The dialog's title for each way of sending. */
export const composeTitle = (mode: ComposeMode): string => (mode === 'whatsapp' ? 'WhatsApp message' : 'New email')

/** What the form starts from, once it is read. */
export interface ComposeStart {
  timeline: ClientTimeline
  status: EmailStatus
  templates: EmailTemplate[]
  /** The client's merge values, for the field picker. */
  values: Record<string, string>
  /** The template the dialog was opened with, filled in from the client's record; null when none. */
  template: { key: string; subject: string; body: string } | null
  /** What a template is filled with that no record holds; nothing for most. */
  given: MergeInput['values']
  /** The email it answers; null for one that starts afresh. */
  answers: Communication | null
}

/** What the message starts from: being read, couldn't be read (with Try again), or read. */
export type ComposeOpening =
  | { state: 'loading' }
  | { state: 'error'; error: ApiCallError; retry: () => void }
  | { state: 'ready'; start: ComposeStart }

export function useComposeDialog(clientId: number, templateKey?: string | null, given?: MergeInput['values']): ComposeOpening {
  const more = given ? { values: given } : {}
  const timeline = useApiQuery('comms.timeline', { clientId }, { staleTime: 30_000 })
  const status = useEmailStatus()
  const templates = useApiQuery('templates.list', undefined, { staleTime: 60_000 })
  const values = useApiQuery('templates.merge', { clientId, ...more }, { staleTime: 30_000 })
  const start = useApiQuery('templates.merge', { clientId, templateKey: templateKey ?? null, ...more }, { enabled: !!templateKey, staleTime: 30_000 })
  const problem = timeline.error ?? status.error ?? templates.error ?? values.error ?? (templateKey ? start.error : null)
  if (problem) return { state: 'error', error: problem, retry: () => void Promise.all([timeline.refetch(), status.refetch(), templates.refetch(), values.refetch()]) }
  if (!timeline.data || !status.data || !templates.data || !values.data || (templateKey && !start.data)) return { state: 'loading' }
  return {
    state: 'ready',
    start: {
      timeline: timeline.data,
      status: status.data,
      templates: templates.data,
      values: values.data.values,
      template: templateKey && start.data ? { key: templateKey, subject: start.data.subject, body: start.data.body } : null,
      given,
      answers: null
    }
  }
}

/** The choice that means an address (or number) not on the client's record, typed instead. */
const OTHER = '__other__'

/** Who it goes to: one of the record's addresses (or numbers), or another, typed. */
export interface RecipientField {
  /** The record's addresses (or numbers), with Another… last; empty when the record has none. */
  options: Array<SelectOption<string>>
  value: string
  choose: (value: string) => void
  /** Whether the typed one is shown: Another… is chosen, or the record has none. */
  typing: boolean
  typed: string
  setTyped: (text: string) => void
}

/** A quick follow-up button: in a week, in two weeks, in a month, or No follow-up. */
export interface QuickFollowUp {
  label: string
  on: CivilDate | null
  pressed: boolean
}

export interface ComposeFormState {
  onClose: () => void
  /** 'New email' or 'WhatsApp message', following the way it is sent. */
  title: string
  /** The client, by name and code. */
  description: string
  clientName: string
  mode: ComposeMode
  /** Change the way it is sent, clearing the To and number checks. */
  changeMode: (mode: ComposeMode) => void
  /** How it will go, under the switch. */
  howItGoes: string
  /** What stops email from being sent, shown beside how it goes; null when nothing does, or for WhatsApp. */
  emailProblem: string | null
  saveLabel: string
  saving: boolean
  /** Email can't be sent yet. */
  saveDisabled: boolean
  send: () => void
  /** A refusal that names no field. */
  problem: string | null
  /** What sending does, for the read-only note. */
  what: string
  /** The dialog's checks and the refusals that name a field, by field (to, cc, subject, body, phone, followUpOn). */
  errors: Readonly<Record<string, string>>
  templateKey: string
  templateChoices: Array<SelectOption<string>>
  chooseTemplate: (key: string) => void
  suggesting: boolean
  suggest: () => void
  /** Why the template in use was suggested; null when it wasn't. */
  reason: string | null
  /** What suits the client now, while the list is open; null when it is closed. */
  suggestions: readonly TemplateSuggestion[] | null
  closeSuggestions: () => void
  takeSuggestion: (suggestion: TemplateSuggestion) => void
  to: RecipientField
  cc: string
  changeCc: (text: string) => void
  phone: RecipientField
  subject: string
  changeSubject: (text: string) => void
  body: string
  changeBody: (text: string) => void
  bodyRef: RefObject<HTMLTextAreaElement>
  /** Put a merge field (or its value) where the cursor is in the message. */
  insert: (text: string) => void
  /** The client's merge values, for the field picker. */
  values: Record<string, string>
  /** What is still in braces or brackets, to fill in. */
  blanks: string[]
  followUpOn: CivilDate | null
  setFollowUpOn: (on: CivilDate | null) => void
  /** The earliest follow-up date. */
  today: CivilDate
  quickFollowUps: QuickFollowUp[]
  /** The client's files that go with an email; null while the app sends none. */
  attached: AttachedFiles | null
}

/** The line above what is quoted, which is nothing anybody wrote. */
const WROTE = /^On .* wrote:$/m

const REFUSED_FIELDS = ['to', 'cc', 'subject', 'body', 'phone', 'message', 'followUpOn']

export function useComposeForm({ timeline, status, templates, values, template, given, answers }: ComposeStart, startMode: ComposeMode, onClose: () => void, onSent?: () => void): ComposeFormState {
  const today = useToday()
  const confirm = useConfirm()
  const client = timeline.client
  const emails = emailRecipients(client, client.contacts)
  const phones = phoneRecipients(client, client.contacts)
  const [mode, setMode] = useState<ComposeMode>(startMode)
  const [reply] = useState(() => answers && replyTo(answers))
  const known = reply?.to ? emails.find((r) => r.value.toLowerCase() === reply.to) : emails[0]
  const [to, setTo] = useState(known?.value ?? OTHER)
  const [toOther, setToOther] = useState(known ? '' : (reply?.to ?? ''))
  const [cc, setCc] = useState('')
  const [phone, setPhone] = useState(phones[0]?.value ?? OTHER)
  const [phoneOther, setPhoneOther] = useState('')
  const [templateKey, setTemplateKey] = useState(template?.key ?? '')
  const [subject, setSubject] = useState(template?.subject ?? reply?.subject ?? '')
  const [body, setBody] = useState(template?.body ?? reply?.body ?? '')
  const [followUpOn, setFollowUpOn] = useState<CivilDate | null>(null)
  const [suggestions, setSuggestions] = useState<TemplateSuggestion[] | null>(null)
  const [suggesting, setSuggesting] = useState(false)
  const [reason, setReason] = useState<string | null>(null)
  const [errors, setErrors] = useState<Record<string, string>>({})
  const [problem, setProblem] = useState<string | null>(null)
  const bodyRef = useRef<HTMLTextAreaElement>(null)
  const attached = useAttachedFiles(client.id, status.files)
  const sendEmail = useApiMutation('email.send', { invalidates: COMMS_QUERIES })
  const openWhatsApp = useApiMutation('whatsapp.open', { invalidates: COMMS_QUERIES })

  const templateChoices = templates.filter((t) => t.channel === 'both' || t.channel === mode).map((t) => ({ value: t.key, label: t.name }))
  const clear = (field: string): void => setErrors((e) => (field in e ? Object.fromEntries(Object.entries(e).filter(([k]) => k !== field)) : e))
  const fail = (err: unknown): void => {
    const f = refusedField(err)
    if (f.field && REFUSED_FIELDS.includes(f.field)) setErrors({ [f.field === 'message' ? 'body' : f.field]: f.message })
    else setProblem(f.message)
  }
  const resolvedTo = to === OTHER ? toOther.trim() : to
  const resolvedPhone = phone === OTHER ? phoneOther.trim() : phone
  const blanks = unfilled(`${mode === 'email' ? subject : ''}\n${answers ? withoutQuoted(body) : body}`)

  const apply = async (key: string, filled?: { subject: string; body: string; reason?: string }): Promise<void> => {
    if (!key) {
      setTemplateKey('')
      setReason(null)
      return
    }
    // An answer nobody has written into yet has nothing in it to lose.
    if (body.trim() && body !== reply?.body && !(await confirm({ title: 'Replace what you’ve written with this template?', confirmLabel: 'Use the template', cancelLabel: 'Keep my message' }))) return
    setTemplateKey(key)
    setSuggestions(null)
    if (filled) {
      setSubject(filled.subject)
      setBody(filled.body)
      setReason(filled.reason ?? null)
      return
    }
    setReason(null)
    const r = await invoke('templates.merge', { clientId: client.id, templateKey: key, ...(given ? { values: given } : {}) })
    if (!r.ok) {
      toast.error('The template couldn’t be filled in', { description: r.error.message })
      return
    }
    setSubject(r.data.subject)
    setBody(r.data.body)
  }

  const suggest = async (): Promise<void> => {
    setSuggesting(true)
    const r = await invoke('templates.suggest', { clientId: client.id })
    setSuggesting(false)
    if (!r.ok) {
      toast.error('Nothing could be suggested', { description: r.error.message })
      return
    }
    setSuggestions(r.data.suggestions)
  }

  const insert = (text: string): void => {
    const el = bodyRef.current
    const start = el?.selectionStart ?? body.length
    const end = el?.selectionEnd ?? body.length
    const next = insertAt(body, start, end, text)
    setBody(next.value)
    requestAnimationFrame(() => {
      el?.focus()
      el?.setSelectionRange(next.cursor, next.cursor)
    })
  }

  const send = (): void => {
    setProblem(null)
    if (!body.trim() || (answers && !withoutQuoted(body).replace(WROTE, '').trim())) {
      setErrors({ body: 'Write the message.' })
      return
    }
    if (mode === 'email') {
      if (!resolvedTo) {
        setErrors({ to: 'Say who the email is to.' })
        return
      }
      if (!subject.trim()) {
        setErrors({ subject: 'Give the email a subject.' })
        return
      }
      if (attached?.tooMuch) {
        setProblem(attached.tooMuch)
        return
      }
      sendEmail.mutate(
        {
          clientId: client.id, to: resolvedTo, cc: cc.trim() || null, subject: subject.trim(), body, templateKey: templateKey || null, followUpOn,
          ...(attached && attached.ids.length > 0 ? { files: attached.ids } : {}),
          ...(answers ? { answers: answers.id } : {})
        },
        {
          onSuccess: (r) => {
            if (r.outcome === 'failed') toast.error('The email wasn’t sent', { description: `${r.error ?? ''} It is recorded in the conversation as not sent.`.trim(), durationMs: 12_000 })
            else if (r.outcome === 'opened') {
              const next = r.onClipboard ? 'The message was too long to pass across, so it is on the clipboard: paste it into the email.' : 'Check it there and send it. It is recorded in the conversation.'
              toast.success('Opened in your mail app', { description: r.filesShown ? `Drag the files into the email from the window they are shown in. ${next}` : next, ...(r.filesShown ? { durationMs: 12_000 } : {}) })
            } else if (r.copyNotKept) toast.warning('Email sent, but its copy isn’t in the client’s folder', { description: `${r.copyNotKept} What it says is in the conversation.` })
            else toast.success('Email sent', { description: `To ${r.communication.recipients ?? resolvedTo}.` })
            if (r.outcome !== 'failed') onSent?.()
            onClose()
          },
          onError: fail
        }
      )
      return
    }
    if (!resolvedPhone) {
      setErrors({ phone: 'Say which number to message.' })
      return
    }
    openWhatsApp.mutate(
      { clientId: client.id, phone: resolvedPhone, message: body, templateKey: templateKey || null, followUpOn },
      {
        onSuccess: (r) => {
          toast.success('WhatsApp opened with the message filled in', { description: `To +${r.number}. Send it from there; it is recorded in the conversation.` })
          onSent?.()
          onClose()
        },
        onError: fail
      }
    )
  }

  const quick = (label: string, on: CivilDate | null): QuickFollowUp => ({ label, on, pressed: followUpOn === on })

  return {
    onClose,
    title: composeTitle(mode),
    description: `${client.name} (${client.code})`,
    clientName: client.name,
    mode,
    changeMode: (m) => {
      setMode(m)
      clear('to')
      clear('phone')
    },
    howItGoes: mode === 'whatsapp' ? 'It opens in WhatsApp with the message filled in, ready to send from there.' : status.sendsDirectly ? `It will be sent from ${status.from}.` : 'It opens in the mail app on this computer, ready to check and send from there.',
    emailProblem: mode === 'email' && !status.ready && status.problem ? status.problem : null,
    saveLabel: mode === 'whatsapp' ? 'Open in WhatsApp' : status.sendsDirectly ? (blanks.length ? 'Send as it is' : 'Send') : 'Open in mail app',
    saving: sendEmail.isPending || openWhatsApp.isPending,
    saveDisabled: mode === 'email' ? !status.ready : false,
    send,
    problem,
    what: mode === 'email' ? 'send emails' : 'send WhatsApp messages',
    errors,
    templateKey,
    templateChoices,
    chooseTemplate: (key) => void apply(key),
    suggesting,
    suggest: () => void suggest(),
    reason,
    suggestions,
    closeSuggestions: () => setSuggestions(null),
    takeSuggestion: (s) => void apply(s.templateKey, { subject: s.subject, body: s.body, reason: s.reason }),
    to: {
      options: emails.length > 0 ? [...emails.map((r) => ({ value: r.value, label: `${r.value} — ${r.label}` })), { value: OTHER, label: 'Another address…' }] : [],
      value: to,
      choose: (v) => {
        setTo(v)
        clear('to')
      },
      typing: to === OTHER || emails.length === 0,
      typed: toOther,
      setTyped: (text) => {
        setToOther(text)
        clear('to')
      }
    },
    cc,
    changeCc: (text) => {
      setCc(text)
      clear('cc')
    },
    phone: {
      options: phones.length > 0 ? [...phones.map((r) => ({ value: r.value, label: `${r.value} — ${r.label}` })), { value: OTHER, label: 'Another number…' }] : [],
      value: phone,
      choose: (v) => {
        setPhone(v)
        clear('phone')
      },
      typing: phone === OTHER || phones.length === 0,
      typed: phoneOther,
      setTyped: (text) => {
        setPhoneOther(text)
        clear('phone')
      }
    },
    subject,
    changeSubject: (text) => {
      setSubject(text)
      clear('subject')
    },
    body,
    changeBody: (text) => {
      setBody(text)
      clear('body')
    },
    bodyRef,
    insert,
    values,
    blanks,
    followUpOn,
    setFollowUpOn,
    today,
    quickFollowUps: [quick('In a week', addDays(today, 7)), quick('In two weeks', addDays(today, 14)), quick('In a month', addDays(today, 30)), ...(followUpOn ? [quick('No follow-up', null)] : [])],
    attached
  }
}
