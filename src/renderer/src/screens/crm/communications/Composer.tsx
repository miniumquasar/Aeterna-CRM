import { useEffect, useMemo, useRef, useState } from 'react'
import { Lightbulb, Mail, MessageCircle, Send } from 'lucide-react'
import type { Client, ClientContact, EmailTemplate } from '@shared/types'
import { formatPence } from '@shared/money'
import { useAuthStore } from '@renderer/stores/crm/auth'
import { sentence, useEmailSender } from '@renderer/components/email/useEmailSender'
import { fill, placeholderValues, unfilled } from '@renderer/lib/placeholders'
import { primaryButton } from '@renderer/components/forms/FormDialog'
import { Field, inputClass, smallButton } from '../references/ui'
import { emailRecipients, phoneRecipients, salutationTo, whatsAppNumber } from './conversation'
import { confirmAction } from '@renderer/components/ui/Confirm'

/**
 * Writing to a client: pick a template (the client's own version if it has
 * one), or ask which one suits the client now; fill in the blanks; send by
 * email (through the mail app or from the app, as Settings say) or open it in
 * WhatsApp, to the client record's details or one of its contacts.
 */
export function Composer({ client, contacts, templates, onSent, onNotice, onDirtyChange }: {
  client: Client
  contacts: readonly ClientContact[]
  templates: readonly EmailTemplate[]
  /** After a message is recorded in the log. */
  onSent: () => void
  onNotice: (text: string, ok: boolean) => void
  /** Whether there is a message being written that hasn't gone. */
  onDirtyChange?: (dirty: boolean) => void
}): JSX.Element {
  const me = useAuthStore((s) => s.user)
  const ref = client.ref as string
  const emails = useMemo(() => emailRecipients(client, contacts), [client, contacts])
  const phones = useMemo(() => phoneRecipients(client, contacts), [client, contacts])
  const [to, setTo] = useState(emails[0]?.value ?? '')
  const [waTo, setWaTo] = useState(phones[0]?.value ?? '')
  const [templateKey, setTemplateKey] = useState('')
  const [subject, setSubject] = useState('')
  const [body, setBody] = useState('')
  const [suggesting, setSuggesting] = useState(false)
  const [reason, setReason] = useState<string | null>(null)
  const [sendingBoth, setSendingBoth] = useState(false)
  const bothRef = useRef(false)

  useEffect(() => setTo((t) => (emails.some((e) => e.value === t) ? t : (emails[0]?.value ?? ''))), [emails])
  useEffect(() => setWaTo((t) => (phones.some((p) => p.value === t) ? t : (phones[0]?.value ?? ''))), [phones])
  useEffect(() => onDirtyChange?.(body.trim() !== ''), [body, onDirtyChange])

  // One entry per template: the client's own version in place of the practice's.
  const choices = useMemo(() => {
    const byKey = new Map<string, EmailTemplate>()
    for (const t of templates) if (!byKey.has(t.template_key) || t.client_ref) byKey.set(t.template_key, t)
    return [...byKey.values()].sort((a, b) => a.label.localeCompare(b.label, 'en-GB'))
  }, [templates])

  const logWhatsApp = async (number: string): Promise<void> => {
    const res = await window.api.logCommunication({
      client_ref: ref, channel: 'whatsapp', template_key: templateKey || undefined, subject, body_preview: body.slice(0, 500),
      status: 'opened', sent_via: 'whatsapp', recipients: number
    })
    if (!res.success) onNotice(res.error || 'It couldn’t be recorded in the log.', false)
    onSent()
  }

  const sendWhatsApp = (): void => {
    const number = whatsAppNumber(waTo)
    if (!number) return onNotice('There’s no phone number WhatsApp can use.', false)
    window.open(`https://wa.me/${number}?text=${encodeURIComponent(body)}`)
    void logWhatsApp(waTo)
    onNotice('WhatsApp opened with the message filled in. Send it from there.', true)
  }

  const email = useEmailSender((result) => {
    if (result) {
      onNotice(sentence(result), result.success)
      onSent()
      if (result.success && !bothRef.current) {
        setBody('')
        setSubject('')
        setTemplateKey('')
        setReason(null)
      }
    }
    if (bothRef.current) {
      bothRef.current = false
      setSendingBoth(false)
      if (result?.success) sendWhatsApp()
    }
  })

  const sendEmail = (): void => {
    if (!to) return onNotice('There’s no email address to send to.', false)
    void email.compose({ clientRef: ref, to, subject, body, templateKey: templateKey || null })
  }

  const sendBoth = (): void => {
    if (!to) return sendWhatsApp()
    bothRef.current = !!whatsAppNumber(waTo)
    setSendingBoth(bothRef.current)
    sendEmail()
  }

  /** Fills a template in: from the client's record, who it goes to, and (from a suggestion) the deadline or fees it is about. */
  const apply = async (key: string, known: Record<string, string> = {}): Promise<void> => {
    if (!key) return setTemplateKey('')
    if (body.trim() && !(await confirmAction({ title: 'Replace what you’ve written with this template?', confirm: 'Use the template', cancel: 'Keep my message', tone: 'danger' }))) return
    setTemplateKey(key)
    const tpl = await window.api.templates.get(key, ref)
    if (!tpl) return onNotice('That template is no longer there.', false)
    const values = await placeholderValues(client, me?.name)
    const dear = salutationTo(to, client, contacts, emails)
    if (dear) values.contact_name = dear
    try {
      const ar = await window.api.getClientAR(ref)
      if (ar) {
        if (ar.outstanding_pence > 0) values.amount_owed = formatPence(ar.outstanding_pence)
        if (ar.overdue_pence > 0) values.amount_overdue = formatPence(ar.overdue_pence)
      }
    } catch {
      /* amounts stay as blanks to fill in */
    }
    for (const [k, v] of Object.entries(known)) if (v) values[k] = v
    setSubject(fill(tpl.subject, values))
    setBody(fill(tpl.body, values))
  }

  const suggest = async (): Promise<void> => {
    setSuggesting(true)
    setReason(null)
    const r = await window.api.comms.suggestTemplate(ref)
    setSuggesting(false)
    if (!r.ok) return onNotice(r.error, false)
    if (!r.data) return setReason('Nothing stands out for this client right now.')
    setReason(`${r.data.label}: ${r.data.reason}`)
    await apply(r.data.templateKey, r.data.values)
  }

  const blanks = unfilled(`${subject}\n${body}`)

  return (
    <div className="space-y-3 rounded-2xl border border-white/10 bg-white/[0.02] p-4" data-testid="composer">
      <div className="flex flex-wrap items-end gap-2">
        <label className="flex min-w-[14rem] flex-1 flex-col gap-1">
          <span className="text-xs text-white/55">Template</span>
          <select className={inputClass} value={templateKey} onChange={(e) => void apply(e.target.value)} data-testid="composer-template">
            <option value="">No template</option>
            {choices.map((t) => (
              <option key={t.template_key} value={t.template_key}>
                {t.label}
                {t.client_ref ? ' (this client’s version)' : ''}
              </option>
            ))}
          </select>
        </label>
        <button type="button" className={`${smallButton} mb-[3px] inline-flex items-center gap-1.5 py-2`} onClick={() => void suggest()} disabled={suggesting} data-testid="composer-suggest">
          <Lightbulb size={12} aria-hidden />
          {suggesting ? 'Looking…' : 'Suggest one'}
        </button>
      </div>
      {reason && (
        <p className="text-xs text-white/60" role="status" data-testid="composer-reason">
          {reason}
        </p>
      )}
      <Field label="Subject">
        <input className={inputClass} value={subject} onChange={(e) => setSubject(e.target.value)} data-testid="composer-subject" />
      </Field>
      <Field label="Message" hint="Placeholders like {client_name} are filled in from the client’s record; anything left in braces is yours to fill in.">
        <textarea className={`${inputClass} min-h-[12rem] leading-relaxed`} value={body} onChange={(e) => setBody(e.target.value)} data-testid="composer-body" />
      </Field>
      {blanks.length > 0 && <p className="text-xs text-amber-100/85">Still to fill in: {blanks.join(', ')}</p>}
      <div className="grid gap-3 sm:grid-cols-2">
        <Field label="Email to">
          {emails.length ? (
            <select className={inputClass} value={to} onChange={(e) => setTo(e.target.value)} data-testid="composer-to">
              {emails.map((r) => (
                <option key={r.value} value={r.value}>
                  {r.value} — {r.label}
                </option>
              ))}
            </select>
          ) : (
            <input className={inputClass} disabled value="No email address on file" />
          )}
        </Field>
        <Field label="WhatsApp to">
          {phones.length ? (
            <select className={inputClass} value={waTo} onChange={(e) => setWaTo(e.target.value)}>
              {phones.map((r) => (
                <option key={r.value} value={r.value}>
                  {r.value} — {r.label}
                </option>
              ))}
            </select>
          ) : (
            <input className={inputClass} disabled value="No phone number on file" />
          )}
        </Field>
      </div>
      <div className="flex flex-wrap gap-2">
        <button type="button" className={`${smallButton} inline-flex items-center gap-1.5 py-2`} onClick={sendEmail} disabled={!to || !body.trim()} data-testid="composer-email">
          <Mail size={13} aria-hidden /> {email.actionLabel}
        </button>
        <button type="button" className={`${smallButton} inline-flex items-center gap-1.5 py-2`} onClick={sendWhatsApp} disabled={!phones.length || !body.trim()} data-testid="composer-whatsapp">
          <MessageCircle size={13} aria-hidden /> Open in WhatsApp
        </button>
        <button type="button" className={`${primaryButton} ml-auto inline-flex items-center gap-1.5`} onClick={sendBoth} disabled={sendingBoth || !body.trim() || (!to && !phones.length)}>
          <Send size={13} aria-hidden /> {sendingBoth ? 'Email first…' : 'Email and WhatsApp'}
        </button>
      </div>
      {email.dialog}
    </div>
  )
}
