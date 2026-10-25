import { useCallback, useEffect, useMemo, useState } from 'react'
import { Pencil, Plus } from 'lucide-react'
import type { WipItem } from '@shared/types'
import { useAuthStore } from '@renderer/stores/crm/auth'
import { dayText, todayIso } from '@renderer/lib/dates'
import { openClient } from '@renderer/lib/open-client'
import { ClientCombobox } from '@renderer/components/forms/ClientCombobox'
import { FormDialog, primaryButton } from '@renderer/components/forms/FormDialog'
import { PersonSelect, useClientOptions, usePeople } from '@renderer/components/forms/people'
import { dangerButton, Field, inputClass, Notice, smallButton } from './references/ui'
import { confirmAction } from '@renderer/components/ui/Confirm'

export const WIP_STATUSES = ['Not Started', 'Waiting on client', 'In Progress', 'Ready for review', 'Completed'] as const
const KINDS = ['Annual accounts', 'Corporation tax return', 'Self assessment', 'VAT return', 'Payroll', 'Bookkeeping', 'Confirmation statement', 'Management accounts', 'Tax advice']

export const isDone = (w: Pick<WipItem, 'status'>): boolean => (w.status ?? '').trim().toLowerCase() === 'completed'

/** The stored status in plain words: "Not Started" reads "Not started"; capitals like VAT stay. */
export const statusText = (status: string | null): string => {
  const words = (status ?? '').trim().split(/\s+/).filter(Boolean)
  if (!words.length) return 'Not started'
  return words.map((w, i) => (i === 0 ? w.charAt(0).toUpperCase() + w.slice(1) : w === w.toUpperCase() ? w : w.toLowerCase())).join(' ')
}

const daysUntil = (date: string, today: string): number => Math.round((Date.parse(`${date.slice(0, 10)}T12:00:00`) - Date.parse(`${today}T12:00:00`)) / 86_400_000)

interface Draft {
  id: number | null
  client_ref: string | null
  type: string
  assigned_to: string | null
  deadline: string
  status: string
  notes: string
}

const newDraft = (me: string | null): Draft => ({ id: null, client_ref: null, type: '', assigned_to: me, deadline: '', status: 'Not Started', notes: '' })
const draftFrom = (w: WipItem): Draft => ({
  id: w.id,
  client_ref: w.client_ref,
  type: w.type ?? '',
  assigned_to: w.assigned_to,
  deadline: (w.deadline ?? w.due_date ?? '').slice(0, 10),
  status: w.status ?? 'Not Started',
  notes: w.notes ?? ''
})

function WipDialog({ draft, original, onChange, onClose, onSaved }: {
  draft: Draft
  original: WipItem | null
  onChange: (d: Draft) => void
  onClose: () => void
  onSaved: (message: string) => void
}): JSX.Element {
  const isPartner = useAuthStore((s) => s.user?.role === 'partner')
  const { clients } = useClientOptions()
  const people = usePeople()
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const set = <K extends keyof Draft>(key: K, value: Draft[K]): void => onChange({ ...draft, [key]: value })
  const older = original ? [original.phone && `phone ${original.phone}`, original.email && `email ${original.email}`, original.services && `services ${original.services}`, original.sa_status && `Self Assessment ${original.sa_status}`].filter(Boolean) : []

  const save = async (): Promise<void> => {
    setError(null)
    if (!draft.client_ref) return setError('Choose the client the work is for.')
    if (!draft.type.trim()) return setError('Say what the work is.')
    const values: Partial<WipItem> = {
      client_ref: draft.client_ref,
      type: draft.type.trim(),
      assigned_to: draft.assigned_to,
      deadline: draft.deadline || null,
      status: draft.status,
      notes: draft.notes.trim() || null
    }
    setBusy(true)
    const res = draft.id === null ? await window.api.createWipItem(values) : await window.api.updateWipItem(draft.id, values)
    setBusy(false)
    if (!res.success) return setError(res.error || 'The work couldn’t be saved.')
    onSaved(draft.id === null ? 'Work added.' : 'Work saved.')
  }

  const remove = async (): Promise<void> => {
    if (draft.id === null) return
    if (!(await confirmAction({ title: 'Delete this work-in-progress record?', body: 'The practice normally keeps it: marking it Completed keeps the record.', confirm: 'Delete record', tone: 'danger' }))) return
    setBusy(true)
    const res = await window.api.deleteWipItem(draft.id)
    setBusy(false)
    if (!res.success) return setError(res.error || 'It couldn’t be deleted.')
    onSaved('Work deleted.')
  }

  return (
    <FormDialog
      open
      title={draft.id === null ? 'New work in progress' : 'Work in progress'}
      description={original?.client_name ?? undefined}
      onClose={onClose}
      onSubmit={save}
      submitLabel={draft.id === null ? 'Add' : 'Save'}
      busy={busy}
      error={error}
      testid="wip-dialog"
      actions={
        draft.id !== null && isPartner ? (
          <button type="button" className={dangerButton} onClick={() => void remove()} disabled={busy}>
            Delete
          </button>
        ) : undefined
      }
    >
      <ClientCombobox clients={clients} value={draft.client_ref} onChange={(ref) => set('client_ref', ref)} testid="wip-client" />
      <Field label="The work">
        <input className={inputClass} list="wip-kinds" value={draft.type} onChange={(e) => set('type', e.target.value)} placeholder="Annual accounts" data-testid="wip-type" />
        <datalist id="wip-kinds">
          {KINDS.map((k) => (
            <option key={k} value={k} />
          ))}
        </datalist>
      </Field>
      <div className="grid gap-3 sm:grid-cols-2">
        <PersonSelect label="Who is doing it" value={draft.assigned_to} onChange={(v) => set('assigned_to', v)} people={people} />
        <Field label="Deadline">
          <input type="date" className={inputClass} value={draft.deadline} onChange={(e) => set('deadline', e.target.value)} />
        </Field>
      </div>
      <Field label="Where it stands">
        <select className={inputClass} value={draft.status} onChange={(e) => set('status', e.target.value)} data-testid="wip-status">
          {WIP_STATUSES.map((s) => (
            <option key={s} value={s}>
              {statusText(s)}
            </option>
          ))}
          {!(WIP_STATUSES as readonly string[]).includes(draft.status) && <option value={draft.status}>{draft.status}</option>}
        </select>
      </Field>
      <Field label="Notes">
        <textarea className={`${inputClass} min-h-[5rem]`} value={draft.notes} onChange={(e) => set('notes', e.target.value)} />
      </Field>
      {older.length > 0 && <p className="text-xs text-white/60">From the old workbook: {older.join(' · ')}. These now live on the client’s record.</p>}
    </FormDialog>
  )
}

type Show = 'active' | 'done' | 'all'

/**
 * Billing → Work in progress: the jobs on the go, soonest deadline first, with
 * who is doing them. Anyone who works on the client adds and changes them;
 * only partners delete one, since the practice keeps the record.
 */
export function WIP(): JSX.Element {
  const me = useAuthStore((s) => s.user)
  const [items, setItems] = useState<WipItem[] | null>(null)
  const [show, setShow] = useState<Show>('active')
  const [editing, setEditing] = useState<{ draft: Draft; original: WipItem | null } | null>(null)
  const [note, setNote] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)

  const load = useCallback(async () => {
    try {
      setItems(await window.api.getWipItems())
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err))
    }
  }, [])
  useEffect(() => {
    void load()
  }, [load])

  const today = todayIso()
  const rows = useMemo(() => {
    const list = (items ?? []).filter((w) => (show === 'all' ? true : show === 'done' ? isDone(w) : !isDone(w)))
    const when = (w: WipItem): string => (w.deadline ?? w.due_date ?? '9999-12-31').slice(0, 10)
    return list.sort((a, b) => when(a).localeCompare(when(b)) || (a.client_name ?? '').localeCompare(b.client_name ?? ''))
  }, [items, show])

  if (error) return <Notice tone="error">{error}</Notice>

  return (
    <div className="max-w-6xl space-y-6" data-testid="wip-screen">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div className="flex flex-wrap gap-1" role="group" aria-label="Which work">
          {(
            [
              ['active', 'On the go'],
              ['done', 'Completed'],
              ['all', 'All']
            ] as const
          ).map(([value, label]) => (
            <button
              key={value}
              type="button"
              aria-pressed={show === value}
              onClick={() => setShow(value)}
              className={`rounded-lg border px-3 py-2 text-xs ${show === value ? 'border-aether/50 bg-aether/[0.1] text-white' : 'border-white/10 text-white/60 hover:border-white/20'}`}
            >
              {label}
            </button>
          ))}
        </div>
        <button
          type="button"
          className={`${primaryButton} flex items-center gap-1.5`}
          onClick={() => {
            setNote(null)
            setEditing({ draft: newDraft(me?.name ?? null), original: null })
          }}
          data-testid="wip-new"
        >
          <Plus size={14} aria-hidden /> New work
        </button>
      </div>

      {note && (
        <p role="status" className="text-sm text-emerald-200/90">
          {note}
        </p>
      )}

      {items === null ? (
        <p className="text-sm text-white/50" aria-busy="true">
          Loading work in progress…
        </p>
      ) : rows.length === 0 ? (
        <Notice>{items.length === 0 ? 'No work in progress yet. Add a job with New work.' : 'Nothing here for this choice.'}</Notice>
      ) : (
        <div className="overflow-x-auto rounded-2xl border border-white/10">
          <table className="w-full text-left text-sm">
            <thead>
              <tr className="border-b border-white/10 text-xs text-white/60">
                <th scope="col" className="px-4 py-2.5 font-normal">Deadline</th>
                <th scope="col" className="px-4 py-2.5 font-normal">Client</th>
                <th scope="col" className="px-4 py-2.5 font-normal">The work</th>
                <th scope="col" className="px-4 py-2.5 font-normal">With</th>
                <th scope="col" className="px-4 py-2.5 font-normal">Where it stands</th>
                <th scope="col" className="px-4 py-2.5 font-normal">
                  <span className="sr-only">Change</span>
                </th>
              </tr>
            </thead>
            <tbody>
              {rows.map((w) => {
                const when = (w.deadline ?? w.due_date ?? '').slice(0, 10)
                const d = when ? daysUntil(when, today) : null
                const late = d !== null && d < 0 && !isDone(w)
                return (
                  <tr key={w.id} className="border-b border-white/5 last:border-0" data-testid="wip-row">
                    <td className="whitespace-nowrap px-4 py-2.5">
                      {when ? <span className={late ? 'text-rose-300' : 'text-white/80'}>{dayText(when)}</span> : <span className="text-white/60">None</span>}
                      {late && <span className="ml-2 text-xs text-rose-300">{-d!} day{d === -1 ? '' : 's'} late</span>}
                    </td>
                    <td className="px-4 py-2.5">
                      {w.client_ref ? (
                        <button type="button" className="text-left text-white/85 underline-offset-2 hover:text-aether hover:underline" onClick={() => w.client_ref && openClient({ id: 0, ref: w.client_ref })}>
                          {w.client_name}
                        </button>
                      ) : (
                        <span className="text-white/60">{w.client_name}</span>
                      )}
                    </td>
                    <td className="px-4 py-2.5 text-white/75">
                      {w.type || '—'}
                      {w.notes && <span className="block max-w-[24rem] truncate text-xs text-white/60">{w.notes}</span>}
                    </td>
                    <td className="px-4 py-2.5 text-white/65">{w.assigned_to || <span className="text-white/60">Nobody yet</span>}</td>
                    <td className="px-4 py-2.5 text-xs text-white/60">{statusText(w.status)}</td>
                    <td className="px-4 py-2.5 text-right">
                      <button
                        type="button"
                        className={`${smallButton} inline-flex items-center gap-1`}
                        onClick={() => {
                          setNote(null)
                          setEditing({ draft: draftFrom(w), original: w })
                        }}
                        aria-label={`Change ${w.type || 'work'} for ${w.client_name ?? 'this client'}`}
                        data-testid="wip-edit"
                      >
                        <Pencil size={11} aria-hidden /> Change
                      </button>
                    </td>
                  </tr>
                )
              })}
            </tbody>
          </table>
        </div>
      )}

      {editing && (
        <WipDialog
          draft={editing.draft}
          original={editing.original}
          onChange={(draft) => setEditing({ ...editing, draft })}
          onClose={() => setEditing(null)}
          onSaved={(message) => {
            setEditing(null)
            setNote(message)
            void load()
          }}
        />
      )}
    </div>
  )
}
