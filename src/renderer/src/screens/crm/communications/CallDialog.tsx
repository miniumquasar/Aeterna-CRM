import { useState } from 'react'
import type { Interaction } from '@shared/types'
import { todayIso } from '@renderer/lib/dates'
import { ClientCombobox, type ClientOption } from '@renderer/components/forms/ClientCombobox'
import { FormDialog } from '@renderer/components/forms/FormDialog'
import { PersonSelect, usePeople } from '@renderer/components/forms/people'
import { Field, inputClass } from '../references/ui'

export const CALL_KINDS = ['Call', 'Meeting', 'Email', 'Letter', 'Note'] as const
export const CALL_KIND_LABELS: Record<string, string> = { Call: 'Phone call', Meeting: 'Meeting', Email: 'Email', Letter: 'Letter', Note: 'Note to file' }
const METHODS = ['Phone', 'Video call', 'In person', 'Email', 'Letter', 'WhatsApp']

export interface CallDraft {
  id: number | null
  client_ref: string | null
  type: string
  contact_method: string
  date: string
  summary: string
  followup_date: string
  followup_done: boolean
  staff_member: string | null
}

export const newCall = (clientRef: string | null, me: string | null): CallDraft => ({
  id: null, client_ref: clientRef, type: 'Call', contact_method: 'Phone', date: todayIso(), summary: '', followup_date: '', followup_done: false, staff_member: me
})

export const callDraftFrom = (i: Interaction): CallDraft => ({
  id: i.id, client_ref: i.client_ref, type: i.type ?? 'Call', contact_method: i.contact_method ?? '', date: i.date.slice(0, 10), summary: i.summary,
  followup_date: i.followup_date?.slice(0, 10) ?? '', followup_done: i.followup_done === 1, staff_member: i.staff_member
})

/** Logs a call, meeting or note — or changes one — with an optional follow-up date. */
export function CallDialog({ draft, clients, clientFixed, onChange, onClose, onSaved }: {
  draft: CallDraft
  clients: readonly ClientOption[]
  /** The client is already chosen (the client's own conversation). */
  clientFixed: boolean
  onChange: (d: CallDraft) => void
  onClose: () => void
  onSaved: (message: string) => void
}): JSX.Element {
  const people = usePeople()
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const set = <K extends keyof CallDraft>(key: K, value: CallDraft[K]): void => onChange({ ...draft, [key]: value })

  const save = async (): Promise<void> => {
    setError(null)
    if (!draft.client_ref) return setError('Choose the client.')
    if (!draft.summary.trim()) return setError('Write what was said or agreed.')
    const values: Partial<Interaction> = {
      client_ref: draft.client_ref,
      type: draft.type,
      contact_method: draft.contact_method || null,
      date: draft.date || todayIso(),
      summary: draft.summary.trim(),
      followup_date: draft.followup_date || null,
      followup_done: draft.followup_date && draft.followup_done ? 1 : 0,
      staff_member: draft.staff_member
    }
    setBusy(true)
    const res = draft.id === null ? await window.api.createInteraction(values) : await window.api.updateInteraction(draft.id, values)
    setBusy(false)
    if (!res.success) return setError(res.error || 'It couldn’t be saved.')
    onSaved(draft.id === null ? 'Logged.' : 'Saved.')
  }

  return (
    <FormDialog
      open
      title={draft.id === null ? 'Log a call or meeting' : CALL_KIND_LABELS[draft.type] ?? 'Call or meeting'}
      onClose={onClose}
      onSubmit={save}
      submitLabel={draft.id === null ? 'Log it' : 'Save'}
      busy={busy}
      error={error}
      testid="call-dialog"
    >
      {!clientFixed && <ClientCombobox clients={clients} value={draft.client_ref} onChange={(ref) => set('client_ref', ref)} testid="call-client" />}
      <div className="grid gap-3 sm:grid-cols-3">
        <Field label="What">
          <select className={inputClass} value={draft.type} onChange={(e) => set('type', e.target.value)} data-testid="call-kind">
            {CALL_KINDS.map((k) => (
              <option key={k} value={k}>
                {CALL_KIND_LABELS[k]}
              </option>
            ))}
            {!(CALL_KINDS as readonly string[]).includes(draft.type) && <option value={draft.type}>{draft.type}</option>}
          </select>
        </Field>
        <Field label="How">
          <select className={inputClass} value={draft.contact_method} onChange={(e) => set('contact_method', e.target.value)}>
            <option value="">Not recorded</option>
            {METHODS.map((m) => (
              <option key={m} value={m}>
                {m}
              </option>
            ))}
            {draft.contact_method && !METHODS.includes(draft.contact_method) && <option value={draft.contact_method}>{draft.contact_method}</option>}
          </select>
        </Field>
        <Field label="When">
          <input type="date" className={inputClass} value={draft.date} onChange={(e) => set('date', e.target.value)} />
        </Field>
      </div>
      <Field label="What was said or agreed">
        <textarea className={`${inputClass} min-h-[7rem]`} value={draft.summary} onChange={(e) => set('summary', e.target.value)} data-testid="call-summary" />
      </Field>
      <div className="grid gap-3 sm:grid-cols-2">
        <Field label="Follow up on" hint="Leave blank if there’s nothing to follow up.">
          <input type="date" className={inputClass} value={draft.followup_date} onChange={(e) => set('followup_date', e.target.value)} data-testid="call-followup" />
        </Field>
        <PersonSelect label="Who it was" nobody="Not recorded" value={draft.staff_member} onChange={(v) => set('staff_member', v)} people={people} />
      </div>
      {draft.id !== null && draft.followup_date && (
        <label className="flex items-center gap-2 text-sm text-white/75">
          <input type="checkbox" checked={draft.followup_done} onChange={(e) => set('followup_done', e.target.checked)} />
          The follow-up is done
        </label>
      )}
    </FormDialog>
  )
}
