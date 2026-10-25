import { useCallback, useEffect, useState } from 'react'
import { Plus, Star } from 'lucide-react'
import type { ClientContact, ContactInput, IdvStatus, LookupValue } from '@shared/types'
import { dayText } from '@renderer/lib/dates'
import { FormDialog } from '@renderer/components/forms/FormDialog'
import { call, dangerButton, Field, inputClass, Notice, Section, smallButton } from '../references/ui'
import { confirmAction } from '@renderer/components/ui/Confirm'

export const IDV_LABELS: Record<IdvStatus, string> = {
  unknown: 'Not known',
  code_held: 'Has a personal code',
  verified: 'Verified',
  not_required: 'Not needed'
}

/** The practice's contact kinds, with the usual ones when the list hasn't loaded. */
const FALLBACK_KINDS: Array<Pick<LookupValue, 'value_key' | 'label'>> = [
  { value_key: 'primary', label: 'Primary' }, { value_key: 'director', label: 'Director' }, { value_key: 'payroll', label: 'Payroll' },
  { value_key: 'bookkeeper', label: 'Bookkeeper' }, { value_key: 'accountant', label: 'Accountant' }, { value_key: 'other', label: 'Other' }
]

interface Draft {
  id: number | null
  title: string
  name: string
  contact_type: string
  role: string
  email: string
  phone: string
  is_primary: boolean
  idv_status: IdvStatus
  idv_verified_on: string
  ch_personal_code: string
  notes: string
}

const draftFrom = (c?: ClientContact): Draft => ({
  id: c?.id ?? null, title: c?.title ?? '', name: c?.name ?? '', contact_type: c?.contact_type ?? 'other', role: c?.role ?? '', email: c?.email ?? '',
  phone: c?.phone ?? '', is_primary: c?.is_primary === 1, idv_status: c?.idv_status ?? 'unknown', idv_verified_on: c?.idv_verified_on?.slice(0, 10) ?? '',
  ch_personal_code: c?.ch_personal_code ?? '', notes: c?.notes ?? ''
})

function ContactDialog({ clientRef, kinds, draft, onChange, onClose, onSaved }: {
  clientRef: string
  kinds: ReadonlyArray<Pick<LookupValue, 'value_key' | 'label'>>
  draft: Draft
  onChange: (d: Draft) => void
  onClose: () => void
  onSaved: (message: string) => void
}): JSX.Element {
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const set = <K extends keyof Draft>(key: K, value: Draft[K]): void => onChange({ ...draft, [key]: value })

  const save = async (): Promise<void> => {
    setError(null)
    if (!draft.name.trim() && !draft.email.trim()) return setError('Give the contact a name or an email address.')
    const input: ContactInput = {
      ...(draft.id === null ? { client_ref: clientRef } : { id: draft.id }),
      title: draft.title.trim() || null,
      name: draft.name.trim() || null,
      contact_type: draft.contact_type,
      role: draft.role.trim() || null,
      email: draft.email.trim() || null,
      phone: draft.phone.trim() || null,
      is_primary: draft.is_primary,
      idv_status: draft.idv_status,
      ...(draft.idv_status === 'verified' ? { idv_verified_on: draft.idv_verified_on || null } : {}),
      ch_personal_code: draft.ch_personal_code.trim() || null,
      notes: draft.notes.trim() || null
    }
    setBusy(true)
    const r = await window.api.registers.saveContact(input)
    setBusy(false)
    if (!r.ok) return setError(r.error)
    onSaved(draft.id === null ? 'Contact added.' : 'Contact saved.')
  }

  return (
    <FormDialog
      open
      title={draft.id === null ? 'Add a contact' : draft.name || 'Contact'}
      onClose={onClose}
      onSubmit={save}
      submitLabel={draft.id === null ? 'Add contact' : 'Save'}
      busy={busy}
      error={error}
      testid="contact-dialog"
    >
      <div className="grid gap-3 sm:grid-cols-[6rem_1fr]">
        <Field label="Title">
          <input className={inputClass} value={draft.title} onChange={(e) => set('title', e.target.value)} placeholder="Ms" />
        </Field>
        <Field label="Name">
          <input className={inputClass} value={draft.name} onChange={(e) => set('name', e.target.value)} data-testid="contact-name" />
        </Field>
      </div>
      <div className="grid gap-3 sm:grid-cols-2">
        <Field label="Kind">
          <select className={inputClass} value={draft.contact_type} onChange={(e) => set('contact_type', e.target.value)}>
            {kinds.map((k) => (
              <option key={k.value_key} value={k.value_key}>
                {k.label}
              </option>
            ))}
            {!kinds.some((k) => k.value_key === draft.contact_type) && <option value={draft.contact_type}>{draft.contact_type}</option>}
          </select>
        </Field>
        <Field label="Role" hint="Finance director, company secretary…">
          <input className={inputClass} value={draft.role} onChange={(e) => set('role', e.target.value)} />
        </Field>
        <Field label="Email">
          <input type="email" className={inputClass} value={draft.email} onChange={(e) => set('email', e.target.value)} data-testid="contact-email" />
        </Field>
        <Field label="Phone">
          <input type="tel" className={inputClass} value={draft.phone} onChange={(e) => set('phone', e.target.value)} />
        </Field>
      </div>
      <label className="flex items-center gap-2 text-sm text-white/75">
        <input type="checkbox" checked={draft.is_primary} onChange={(e) => set('is_primary', e.target.checked)} />
        The main contact for this client
      </label>
      <fieldset className="grid gap-3 rounded-xl border border-white/10 p-3 sm:grid-cols-2">
        <legend className="px-1 text-xs text-white/55">Companies House identity verification</legend>
        <Field label="Where it stands">
          <select className={inputClass} value={draft.idv_status} onChange={(e) => set('idv_status', e.target.value as IdvStatus)}>
            {(Object.keys(IDV_LABELS) as IdvStatus[]).map((s) => (
              <option key={s} value={s}>
                {IDV_LABELS[s]}
              </option>
            ))}
          </select>
        </Field>
        {draft.idv_status === 'verified' && (
          <Field label="Verified on" hint="Today if left blank.">
            <input type="date" className={inputClass} value={draft.idv_verified_on} onChange={(e) => set('idv_verified_on', e.target.value)} />
          </Field>
        )}
        <Field label="Personal code">
          <input className={`${inputClass} font-mono`} value={draft.ch_personal_code} onChange={(e) => set('ch_personal_code', e.target.value)} />
        </Field>
      </fieldset>
      <Field label="Notes">
        <textarea className={`${inputClass} min-h-[4rem]`} value={draft.notes} onChange={(e) => set('notes', e.target.value)} />
      </Field>
    </FormDialog>
  )
}

/** The people at the client: added, changed and removed here, with one main contact. */
export function ContactsPanel({ clientRef, onChanged }: { clientRef: string; onChanged?: () => void }): JSX.Element {
  const [contacts, setContacts] = useState<ClientContact[] | null>(null)
  const [kinds, setKinds] = useState<ReadonlyArray<Pick<LookupValue, 'value_key' | 'label'>>>(FALLBACK_KINDS)
  const [editing, setEditing] = useState<Draft | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [note, setNote] = useState<string | null>(null)

  const load = useCallback(async () => {
    const list = await call(window.api.registers.getContacts(clientRef), setError)
    if (list) setContacts(list)
  }, [clientRef])
  useEffect(() => {
    void load()
    void call(window.api.registers.getLookups('contact_type'), () => undefined).then((l) => l && l.length && setKinds(l))
  }, [load])

  const kindLabel = (key: string): string => kinds.find((k) => k.value_key === key)?.label ?? key
  const changed = async (message: string): Promise<void> => {
    setEditing(null)
    setNote(message)
    await load()
    onChanged?.()
  }
  const remove = async (c: ClientContact): Promise<void> => {
    if (!(await confirmAction({ title: `Remove ${c.name || c.email} from this client’s contacts?`, confirm: 'Remove contact', tone: 'danger' }))) return
    const r = await window.api.registers.deleteContact(c.id)
    if (!r.ok) setError(r.error)
    else await changed('Contact removed.')
  }
  const makePrimary = async (c: ClientContact): Promise<void> => {
    const r = await window.api.registers.saveContact({ id: c.id, is_primary: true })
    if (!r.ok) setError(r.error)
    else await changed(`${c.name || c.email} is now the main contact.`)
  }

  return (
    <Section
      title="Contacts"
      description="The people at the client, and where their Companies House identity verification stands."
      actions={
        <button type="button" className={`${smallButton} inline-flex items-center gap-1`} onClick={() => setEditing(draftFrom())} data-testid="contact-new">
          <Plus size={12} aria-hidden /> Add a contact
        </button>
      }
    >
      {error && <Notice tone="error">{error}</Notice>}
      {note && (
        <p role="status" className="mb-2 text-sm text-emerald-200/90">
          {note}
        </p>
      )}
      {contacts === null ? (
        <p className="text-sm text-white/50" aria-busy="true">
          Loading contacts…
        </p>
      ) : contacts.length === 0 ? (
        <p className="text-sm text-white/50">No contacts yet.</p>
      ) : (
        <ul className="divide-y divide-white/5 rounded-xl border border-white/10" data-testid="client-contacts">
          {contacts.map((c) => (
            <li key={c.id} className="flex flex-wrap items-start justify-between gap-3 px-3 py-2.5">
              <div className="min-w-0 text-sm">
                <p className="text-white/85">
                  {c.is_primary === 1 && <Star role="img" size={12} className="mr-1 inline text-aether" aria-label="Main contact" />}
                  {[c.title, c.name].filter(Boolean).join(' ') || <span className="text-white/60">No name</span>}
                  <span className="ml-2 text-xs text-white/60">
                    {kindLabel(c.contact_type)}
                    {c.role ? ` · ${c.role}` : ''}
                  </span>
                </p>
                <p className="text-xs text-white/55">
                  {c.email && (
                    <a href={`mailto:${c.email}`} className="text-aether/90 underline-offset-2 hover:underline">
                      {c.email}
                    </a>
                  )}
                  {c.email && c.phone && ' · '}
                  {c.phone}
                </p>
                {c.idv_status !== 'unknown' && (
                  <p className="text-xs text-white/60">
                    Identity: {IDV_LABELS[c.idv_status]}
                    {c.idv_status === 'verified' && c.idv_verified_on ? ` on ${dayText(c.idv_verified_on.slice(0, 10))}` : ''}
                  </p>
                )}
              </div>
              <div className="flex shrink-0 gap-1">
                {c.is_primary !== 1 && (
                  <button type="button" className={smallButton} onClick={() => void makePrimary(c)}>
                    Make main
                  </button>
                )}
                <button type="button" className={smallButton} onClick={() => setEditing(draftFrom(c))} data-testid="contact-edit">
                  Change
                </button>
                <button type="button" className={dangerButton} onClick={() => void remove(c)}>
                  Remove
                </button>
              </div>
            </li>
          ))}
        </ul>
      )}
      {editing && (
        <ContactDialog clientRef={clientRef} kinds={kinds} draft={editing} onChange={setEditing} onClose={() => setEditing(null)} onSaved={(m) => void changed(m)} />
      )}
    </Section>
  )
}
