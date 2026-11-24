/**
 * Writing to a client: by email (through the mail app, or sent from the app
 * as Settings → Email says) or by WhatsApp. Pick a template, filled from the
 * client's record, or ask which one suits the client now (Suggest one, which
 * says why); fill in the blanks; choose who it goes to from the client's
 * record and contacts; set a follow-up. Owned by the comms domain.
 */
import { useRef, useState } from 'react'
import { Lightbulb, Mail, MessageCircle } from 'lucide-react'
import type { ClientTimeline, EmailStatus, EmailTemplate, TemplateSuggestion } from '@shared/contracts/comms'
import { COMMS_LIMITS, unfilled } from '@shared/domain/comms'
import { addDays, type CivilDate } from '@shared/domain/dates'
import { DateInput, Field, GlassBadge, GlassButton, GlassModal, GlassPanel, Loading, LoadProblem, Segmented, Select, TextArea, TextInput, toast, useConfirm, type BadgeTone } from '@renderer/components/ui'
import { invoke, useApiMutation, useApiQuery } from '@renderer/lib/api'
import { refusedField } from '@renderer/screens/clients/kit/ui'
import { COMMS_QUERIES, CommsFormDialog, MergeFieldPicker, Pair, emailRecipients, insertAt, phoneRecipients, useEmailStatus, useToday } from './kit'

export type ComposeMode = 'email' | 'whatsapp'

export interface ComposeDialogProps {
  clientId: number
  mode: ComposeMode
  /** A template to start from. */
  templateKey?: string | null
  onClose: () => void
}

export function ComposeDialog({ clientId, mode, templateKey, onClose }: ComposeDialogProps): JSX.Element {
  const timeline = useApiQuery('comms.timeline', { clientId }, { staleTime: 30_000 })
  const status = useEmailStatus()
  const templates = useApiQuery('templates.list', undefined, { staleTime: 60_000 })
  const values = useApiQuery('templates.merge', { clientId }, { staleTime: 30_000 })
  const start = useApiQuery('templates.merge', { clientId, templateKey: templateKey ?? null }, { enabled: !!templateKey, staleTime: 30_000 })
  const problem = timeline.error ?? status.error ?? templates.error ?? values.error ?? (templateKey ? start.error : null)
  const ready = timeline.data && status.data && templates.data && values.data && (!templateKey || start.data)
  if (problem || !ready) {
    return (
      <GlassModal open onClose={onClose} title={mode === 'whatsapp' ? 'WhatsApp message' : 'New email'} size="lg">
        {problem ? (
          <LoadProblem size="sm" title="The message couldn’t be started" error={problem} onRetry={() => void Promise.all([timeline.refetch(), status.refetch(), templates.refetch(), values.refetch()])} />
        ) : (
          <Loading label="Opening…" />
        )}
      </GlassModal>
    )
  }
  return <ComposeForm timeline={timeline.data} status={status.data} templates={templates.data} values={values.data.values} startMode={mode} startTemplate={templateKey ? { key: templateKey, subject: start.data!.subject, body: start.data!.body } : null} onClose={onClose} />
}

const URGENCY_TONE: Record<TemplateSuggestion['urgency'], BadgeTone> = { overdue: 'danger', due: 'warning', missing: 'info', routine: 'neutral' }
const URGENCY_LABEL: Record<TemplateSuggestion['urgency'], string> = { overdue: 'Overdue', due: 'Due soon', missing: 'Missing', routine: 'Routine' }

const OTHER = '__other__'

function ComposeForm({ timeline, status, templates, values, startMode, startTemplate, onClose }: { timeline: ClientTimeline; status: EmailStatus; templates: EmailTemplate[]; values: Record<string, string>; startMode: ComposeMode; startTemplate: { key: string; subject: string; body: string } | null; onClose: () => void }): JSX.Element {
  const today = useToday()
  const confirm = useConfirm()
  const client = timeline.client
  const emails = emailRecipients(client, client.contacts)
  const phones = phoneRecipients(client, client.contacts)
  const [mode, setMode] = useState<ComposeMode>(startMode)
  const [to, setTo] = useState(emails[0]?.value ?? OTHER)
  const [toOther, setToOther] = useState('')
  const [cc, setCc] = useState('')
  const [phone, setPhone] = useState(phones[0]?.value ?? OTHER)
  const [phoneOther, setPhoneOther] = useState('')
  const [templateKey, setTemplateKey] = useState(startTemplate?.key ?? '')
  const [subject, setSubject] = useState(startTemplate?.subject ?? '')
  const [body, setBody] = useState(startTemplate?.body ?? '')
  const [followUpOn, setFollowUpOn] = useState<CivilDate | null>(null)
  const [suggestions, setSuggestions] = useState<TemplateSuggestion[] | null>(null)
  const [suggesting, setSuggesting] = useState(false)
  const [reason, setReason] = useState<string | null>(null)
  const [errors, setErrors] = useState<Record<string, string>>({})
  const [problem, setProblem] = useState<string | null>(null)
  const bodyRef = useRef<HTMLTextAreaElement>(null)
  const sendEmail = useApiMutation('email.send', { invalidates: COMMS_QUERIES })
  const openWhatsApp = useApiMutation('whatsapp.open', { invalidates: COMMS_QUERIES })

  const choices = templates.filter((t) => t.channel === 'both' || t.channel === mode).map((t) => ({ value: t.key, label: t.name }))
  const clear = (field: string): void => setErrors((e) => (field in e ? Object.fromEntries(Object.entries(e).filter(([k]) => k !== field)) : e))
  const fail = (err: unknown): void => {
    const f = refusedField(err)
    if (f.field && ['to', 'cc', 'subject', 'body', 'phone', 'message', 'followUpOn'].includes(f.field)) setErrors({ [f.field === 'message' ? 'body' : f.field]: f.message })
    else setProblem(f.message)
  }
  const resolvedTo = to === OTHER ? toOther.trim() : to
  const resolvedPhone = phone === OTHER ? phoneOther.trim() : phone
  const blanks = unfilled(`${mode === 'email' ? subject : ''}\n${body}`)

  const apply = async (key: string, filled?: { subject: string; body: string; reason?: string }): Promise<void> => {
    if (!key) {
      setTemplateKey('')
      setReason(null)
      return
    }
    if (body.trim() && !(await confirm({ title: 'Replace what you’ve written with this template?', confirmLabel: 'Use the template', cancelLabel: 'Keep my message' }))) return
    setTemplateKey(key)
    setSuggestions(null)
    if (filled) {
      setSubject(filled.subject)
      setBody(filled.body)
      setReason(filled.reason ?? null)
      return
    }
    setReason(null)
    const r = await invoke('templates.merge', { clientId: client.id, templateKey: key })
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

  const submit = (): void => {
    setProblem(null)
    if (!body.trim()) {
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
      sendEmail.mutate(
        { clientId: client.id, to: resolvedTo, cc: cc.trim() || null, subject: subject.trim(), body, templateKey: templateKey || null, followUpOn },
        {
          onSuccess: (r) => {
            if (r.outcome === 'failed') toast.error('The email wasn’t sent', { description: `${r.error ?? ''} It is recorded in the conversation as not sent.`.trim(), durationMs: 12_000 })
            else if (r.outcome === 'opened') toast.success('Opened in your mail app', { description: r.onClipboard ? 'The message was too long to pass across, so it is on the clipboard: paste it into the email.' : 'Check it there and send it. It is recorded in the conversation.' })
            else toast.success('Email sent', { description: `To ${r.communication.recipients ?? resolvedTo}.` })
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
          onClose()
        },
        onError: fail
      }
    )
  }

  const quick = (label: string, d: CivilDate | null): JSX.Element => (
    <GlassButton key={label} size="sm" variant="ghost" onClick={() => setFollowUpOn(d)} aria-pressed={followUpOn === d}>
      {label}
    </GlassButton>
  )
  const canSend = mode === 'email' ? status.ready : true

  return (
    <CommsFormDialog
      open
      onClose={onClose}
      title={mode === 'email' ? 'New email' : 'WhatsApp message'}
      description={`${client.name} (${client.code})`}
      size="lg"
      saveLabel={mode === 'whatsapp' ? 'Open in WhatsApp' : status.sendsDirectly ? (blanks.length ? 'Send as it is' : 'Send') : 'Open in mail app'}
      saving={sendEmail.isPending || openWhatsApp.isPending}
      saveDisabled={!canSend}
      onSave={submit}
      problem={problem}
      what={mode === 'email' ? 'send emails' : 'send WhatsApp messages'}
      testId="compose-send"
    >
      <div className="flex flex-wrap items-end justify-between gap-3">
        <Segmented
          label="How to send it"
          value={mode}
          onChange={(m) => {
            setMode(m)
            clear('to')
            clear('phone')
          }}
          options={[
            { value: 'email', label: 'Email', icon: Mail },
            { value: 'whatsapp', label: 'WhatsApp', icon: MessageCircle }
          ]}
        />
        <p className="text-xs text-fg-muted">
          {mode === 'whatsapp' ? 'It opens in WhatsApp with the message filled in, ready to send from there.' : status.sendsDirectly ? `It will be sent from ${status.from}.` : 'It opens in the mail app on this computer, ready to check and send from there.'}
          {mode === 'email' && !status.ready && status.problem && <span className="text-danger"> {status.problem}</span>}
        </p>
      </div>

      <Pair>
        <Field label="Template" optional>
          <Select value={templateKey} placeholder="No template" options={choices} onChange={(k) => void apply(k)} data-testid="compose-template" />
        </Field>
        <div className="flex items-end">
          <GlassButton icon={Lightbulb} loading={suggesting} onClick={() => void suggest()} data-testid="compose-suggest">
            Suggest one
          </GlassButton>
        </div>
      </Pair>
      {reason && (
        <p className="-mt-2 text-xs text-fg-muted" role="status" data-testid="compose-reason">
          Suggested because: {reason}
        </p>
      )}
      {suggestions && (
        <GlassPanel tone="sunken" padding="sm" aria-label="Suggestions" data-testid="compose-suggestions">
          <div className="flex items-center justify-between gap-2">
            <p className="text-sm font-medium text-fg">What suits {client.name} now</p>
            <GlassButton size="sm" variant="ghost" onClick={() => setSuggestions(null)}>
              Close
            </GlassButton>
          </div>
          <ul className="hairline mt-2 flex flex-col divide-y">
            {suggestions.map((s) => (
              <li key={s.templateKey} className="flex flex-wrap items-center gap-2 py-2">
                <GlassBadge tone={URGENCY_TONE[s.urgency]} dot size="sm">
                  {URGENCY_LABEL[s.urgency]}
                </GlassBadge>
                <span className="min-w-0 flex-1">
                  <span className="block text-sm font-medium text-fg">{s.templateName}</span>
                  <span className="block text-xs text-fg-muted">{s.reason}</span>
                </span>
                <GlassButton size="sm" onClick={() => void apply(s.templateKey, { subject: s.subject, body: s.body, reason: s.reason })}>
                  Use this
                </GlassButton>
              </li>
            ))}
          </ul>
        </GlassPanel>
      )}

      {mode === 'email' ? (
        <Pair>
          <Field label="To" required error={errors.to ?? null}>
            {emails.length > 0 && (
              <Select
                value={to}
                options={[...emails.map((r) => ({ value: r.value, label: `${r.value} — ${r.label}` })), { value: OTHER, label: 'Another address…' }]}
                onChange={(v) => {
                  setTo(v)
                  clear('to')
                }}
                data-testid="compose-to"
              />
            )}
            {(to === OTHER || emails.length === 0) && (
              <TextInput
                type="email"
                value={toOther}
                placeholder="name@example.co.uk"
                autoComplete="off"
                onChange={(e) => {
                  setToOther(e.target.value)
                  clear('to')
                }}
                data-testid="compose-to-other"
              />
            )}
          </Field>
          <Field label="Cc" optional error={errors.cc ?? null} hint="Separate addresses with commas">
            <TextInput
              value={cc}
              autoComplete="off"
              onChange={(e) => {
                setCc(e.target.value)
                clear('cc')
              }}
            />
          </Field>
        </Pair>
      ) : (
        <Field label="WhatsApp number" required error={errors.phone ?? null} hint="UK numbers are written in international form for you (07700 900123 becomes +44 7700 900123)">
          {phones.length > 0 && (
            <Select
              value={phone}
              options={[...phones.map((r) => ({ value: r.value, label: `${r.value} — ${r.label}` })), { value: OTHER, label: 'Another number…' }]}
              onChange={(v) => {
                setPhone(v)
                clear('phone')
              }}
              data-testid="compose-phone"
            />
          )}
          {(phone === OTHER || phones.length === 0) && (
            <TextInput
              inputMode="tel"
              value={phoneOther}
              placeholder="07700 900123"
              autoComplete="off"
              onChange={(e) => {
                setPhoneOther(e.target.value)
                clear('phone')
              }}
            />
          )}
        </Field>
      )}

      {mode === 'email' && (
        <Field label="Subject" required error={errors.subject ?? null}>
          <TextInput
            value={subject}
            maxLength={COMMS_LIMITS.subject}
            onChange={(e) => {
              setSubject(e.target.value)
              clear('subject')
            }}
            data-testid="compose-subject"
          />
        </Field>
      )}
      <Field label="Message" required error={errors.body ?? null} hint="Fields like {client_name} are filled in from the client’s record; anything left in braces or brackets is yours to fill in.">
        <TextArea
          ref={bodyRef}
          value={body}
          rows={mode === 'email' ? 11 : 7}
          maxLength={COMMS_LIMITS.body}
          onChange={(e) => {
            setBody(e.target.value)
            clear('body')
          }}
          data-testid="compose-body"
        />
        <div className="flex flex-wrap items-center justify-between gap-2" data-print="hide">
          <MergeFieldPicker onInsert={insert} values={values} className="w-64" />
          {blanks.length > 0 && (
            <span className="text-xs text-warning" role="status" data-testid="compose-blanks">
              Still to fill in: {blanks.join(', ')}
            </span>
          )}
        </div>
      </Field>
      <Field label="Follow up on" optional hint="A reminder to chase, shown in the conversation and on the follow-ups list." error={errors.followUpOn ?? null}>
        <DateInput value={followUpOn} onChange={setFollowUpOn} min={today} />
        <div className="flex flex-wrap gap-1" data-print="hide">
          {quick('In a week', addDays(today, 7))}
          {quick('In two weeks', addDays(today, 14))}
          {quick('In a month', addDays(today, 30))}
          {followUpOn && quick('No follow-up', null)}
        </div>
      </Field>
    </CommsFormDialog>
  )
}
