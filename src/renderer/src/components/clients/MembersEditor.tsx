import { useCallback, useEffect, useState } from 'react'
import { Pencil, Plus, Trash2 } from 'lucide-react'
import type { Client, PartnershipMember, TrustMember } from '@shared/types'
import { formatPence, parsePounds, penceToPounds } from '@shared/money'
import { useUiStore } from '@renderer/stores/ui'
import { dayText, todayIso } from '@renderer/lib/dates'
import { FormDialog } from '@renderer/components/forms/FormDialog'
import { Field, inputClass } from '@renderer/screens/crm/references/ui'
import { confirmAction } from '@renderer/components/ui/Confirm'

export type MembersKind = 'partnership' | 'trust'

export const ROLE_LABELS: Record<MembersKind, Record<string, string>> = {
  partnership: { partner: 'Partner', designated_member: 'Designated member', general_partner: 'General partner', limited_partner: 'Limited partner' },
  trust: { trustee: 'Trustee', beneficiary: 'Beneficiary', settlor: 'Settlor', protector: 'Protector' }
}

/** A partner or a person connected to a trust, as the list holds them. */
interface Member {
  id?: number
  name?: string
  member_type?: string | null
  utr?: string | null
  nino?: string | null
  dob?: string | null
  share_pct?: number | null
  capital_pence?: number | null
  appointed_on?: string | null
  resigned_on?: string | null
  notes?: string | null
}

/** The shares that must not come to more than 100%: current partners, or current beneficiaries. */
export function sharesOut(kind: MembersKind, people: readonly Member[], today = todayIso()): number {
  const total = people
    .filter((p) => !(p.resigned_on && p.resigned_on <= today) && (kind === 'partnership' || p.member_type === 'beneficiary'))
    .reduce((sum, p) => sum + (typeof p.share_pct === 'number' ? p.share_pct : 0), 0)
  return Math.round(total * 100) / 100
}

interface Draft {
  /** Where it is in the list; null for a new person. */
  index: number | null
  name: string
  member_type: string
  share: string
  capital: string
  utr: string
  nino: string
  dob: string
  appointed_on: string
  resigned_on: string
  notes: string
}

/** The usual role for someone new: an LLP's members are designated members, a limited partnership's general partners. */
export const usualRole = (kind: MembersKind, category: string | null | undefined): string =>
  kind === 'trust' ? 'trustee' : category === 'llp' ? 'designated_member' : category === 'limited_partnership' ? 'general_partner' : 'partner'

const draftFrom = (kind: MembersKind, m: Member | null, index: number | null, usual: string): Draft => ({
  index,
  name: m?.name ?? '',
  member_type: m?.member_type ?? usual,
  share: m?.share_pct != null ? String(m.share_pct) : '',
  capital: penceToPounds(m?.capital_pence ?? null),
  utr: m?.utr ?? '',
  nino: m?.nino ?? '',
  dob: m?.dob?.slice(0, 10) ?? '',
  appointed_on: m?.appointed_on?.slice(0, 10) ?? '',
  resigned_on: m?.resigned_on?.slice(0, 10) ?? '',
  notes: m?.notes ?? ''
})

/**
 * The partners of a partnership or LLP, or the trustees, beneficiaries,
 * settlors and protectors of a trust or estate. Each change saves the whole
 * list; the main process checks every person (UTR, National Insurance number,
 * dates) and that the current shares come to no more than 100%.
 */
export function MembersEditor({ client, kind }: { client: Client; kind: MembersKind }): JSX.Element {
  const hide = useUiStore((s) => s.hidePrivateData)
  const [people, setPeople] = useState<Member[] | null>(null)
  const [editing, setEditing] = useState<Draft | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const ref = client.ref
  const noun = kind === 'trust' ? 'person' : client.client_category === 'llp' ? 'member' : 'partner'

  const load = useCallback(async () => {
    if (!ref) return
    try {
      setPeople(kind === 'partnership' ? await window.api.getPartnershipMembers(ref) : await window.api.getTrustMembers(ref))
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err))
    }
  }, [ref, kind])
  useEffect(() => {
    void load()
  }, [load])

  /** Saves the list; returns what went wrong, or null. */
  const saveList = async (list: Member[]): Promise<string | null> => {
    if (!ref) return 'Give the client a code first.'
    setBusy(true)
    const res =
      kind === 'partnership'
        ? await window.api.savePartnershipMembers(ref, list as Array<Partial<PartnershipMember>>)
        : await window.api.saveTrustMembers(ref, list as Array<Partial<TrustMember>>)
    setBusy(false)
    if (!res.success) return res.error || 'The list couldn’t be saved.'
    await load()
    return null
  }

  const commit = async (): Promise<void> => {
    if (!editing || !people) return
    setError(null)
    if (!editing.name.trim()) return setError('Every person needs a name.')
    const capital = parsePounds(editing.capital, { label: 'The capital', allowNegative: true })
    if (!capital.ok) return setError(capital.error)
    const share = editing.share.trim() === '' ? null : Number(editing.share.replace(/%$/, ''))
    if (share !== null && !Number.isFinite(share)) return setError('A share is a percentage, like 50 or 33.33.')
    const before = editing.index !== null ? people[editing.index] : {}
    const person: Member = {
      ...before,
      name: editing.name.trim(),
      member_type: editing.member_type,
      share_pct: share,
      appointed_on: editing.appointed_on || null,
      resigned_on: editing.resigned_on || null,
      notes: editing.notes.trim() || null,
      nino: editing.nino.trim() || null,
      ...(kind === 'partnership' ? { utr: editing.utr.trim() || null, capital_pence: capital.pence } : { dob: editing.dob || null })
    }
    const list = editing.index === null ? [...people, person] : people.map((p, i) => (i === editing.index ? person : p))
    const failed = await saveList(list)
    if (failed) setError(failed)
    else setEditing(null)
  }

  const remove = async (index: number): Promise<void> => {
    if (!people) return
    const p = people[index]
    if (!(await confirmAction({ title: `Take ${p.name} off the list?`, body: 'If they have left, recording the date they left keeps the history.', confirm: 'Take off the list', tone: 'danger' }))) return
    setError(null)
    const failed = await saveList(people.filter((_, i) => i !== index))
    if (failed) setError(failed)
  }

  if (!ref) return <p className="text-sm text-muted-foreground italic">Give the client a code to record its {kind === 'partnership' ? 'partners' : 'trustees and beneficiaries'}.</p>
  const total = sharesOut(kind, people ?? [])
  const today = todayIso()
  const mask = (v: string | null | undefined): string | null => (v ? (hide ? '••••' + v.slice(-2) : v) : null)

  return (
    <div className="space-y-2" data-testid="members-editor">
      <div className="flex items-center justify-between">
        <p className="text-[10px] font-bold uppercase tracking-wider text-muted-foreground">{kind === 'partnership' ? 'Partners and members' : 'Trustees and beneficiaries'}</p>
        <button
          type="button"
          onClick={() => {
            setError(null)
            setEditing(draftFrom(kind, null, null, usualRole(kind, client.client_category)))
          }}
          className="flex h-6 items-center gap-1 rounded-lg bg-primary/10 px-2.5 text-[10px] font-medium text-primary hover:bg-primary/20"
          data-testid="member-new"
        >
          <Plus size={11} aria-hidden /> Add a {noun}
        </button>
      </div>
      {error && !editing && (
        <p role="alert" className="text-xs text-red-400">
          {error}
        </p>
      )}
      {people === null ? (
        <p className="text-xs text-muted-foreground" aria-busy="true">
          Loading…
        </p>
      ) : people.length === 0 ? (
        <p className="text-sm italic text-muted-foreground">Nobody recorded yet.</p>
      ) : (
        <>
          <ul className="space-y-1.5">
            {people.map((p, i) => {
              const left = !!p.resigned_on && p.resigned_on <= today
              return (
                <li key={p.id ?? `new-${i}`} className={`flex items-start justify-between gap-2 rounded-lg border border-border p-2.5 ${left ? 'opacity-60' : ''}`}>
                  <div className="min-w-0">
                    <p className="text-xs font-medium">
                      {p.name}
                      <span className="ml-1.5 text-[10px] text-muted-foreground">{ROLE_LABELS[kind][p.member_type ?? ''] ?? p.member_type}</span>
                    </p>
                    <p className="text-[10px] text-muted-foreground">
                      {[
                        p.share_pct != null ? `${p.share_pct}%` : null,
                        kind === 'partnership' && p.capital_pence != null ? `capital ${hide ? '••••' : formatPence(p.capital_pence)}` : null,
                        p.utr ? `UTR ${mask(p.utr)}` : null,
                        p.nino ? `NINO ${mask(p.nino)}` : null,
                        p.appointed_on ? `from ${dayText(p.appointed_on.slice(0, 10))}` : null,
                        p.resigned_on ? `left ${dayText(p.resigned_on.slice(0, 10))}` : null
                      ]
                        .filter(Boolean)
                        .join(' · ')}
                    </p>
                  </div>
                  <div className="flex shrink-0 gap-0.5">
                    <button
                      type="button"
                      onClick={() => {
                        setError(null)
                        setEditing(draftFrom(kind, p, i, usualRole(kind, client.client_category)))
                      }}
                      aria-label={`Change ${p.name}`}
                      className="rounded p-1 text-muted-foreground hover:bg-accent hover:text-foreground"
                    >
                      <Pencil aria-hidden size={11} />
                    </button>
                    <button type="button" onClick={() => void remove(i)} aria-label={`Take ${p.name} off the list`} className="rounded p-1 text-muted-foreground hover:bg-destructive/10 hover:text-destructive" disabled={busy}>
                      <Trash2 aria-hidden size={11} />
                    </button>
                  </div>
                </li>
              )
            })}
          </ul>
          <p className={`text-[10px] ${total > 100 ? 'text-red-400' : 'text-muted-foreground'}`}>
            {kind === 'partnership' ? 'Current partners’ shares' : 'Current beneficiaries’ shares'}: {total}%
          </p>
        </>
      )}
      {editing && (
        <FormDialog
          open
          title={editing.index === null ? `Add a ${noun}` : editing.name || 'Change'}
          description={client.client_name}
          onClose={() => setEditing(null)}
          onSubmit={commit}
          submitLabel={editing.index === null ? 'Add' : 'Save'}
          busy={busy}
          error={error}
          testid="member-dialog"
        >
          <div className="grid gap-3 sm:grid-cols-2">
            <Field label="Name">
              <input className={inputClass} value={editing.name} onChange={(e) => setEditing({ ...editing, name: e.target.value })} data-testid="member-name" />
            </Field>
            <Field label="Role">
              <select className={inputClass} value={editing.member_type} onChange={(e) => setEditing({ ...editing, member_type: e.target.value })}>
                {Object.entries(ROLE_LABELS[kind]).map(([value, label]) => (
                  <option key={value} value={value}>
                    {label}
                  </option>
                ))}
              </select>
            </Field>
            {(kind === 'partnership' || editing.member_type === 'beneficiary') && (
              <Field label="Share (%)">
                <input className={inputClass} inputMode="decimal" value={editing.share} onChange={(e) => setEditing({ ...editing, share: e.target.value })} data-testid="member-share" />
              </Field>
            )}
            {kind === 'partnership' && (
              <Field label="Capital account (£)" hint="Can be below zero.">
                <input className={inputClass} inputMode="decimal" value={editing.capital} onChange={(e) => setEditing({ ...editing, capital: e.target.value })} />
              </Field>
            )}
            {kind === 'partnership' && (
              <Field label="Self Assessment UTR">
                <input className={`${inputClass} font-mono`} value={editing.utr} onChange={(e) => setEditing({ ...editing, utr: e.target.value })} />
              </Field>
            )}
            <Field label="National Insurance number">
              <input className={`${inputClass} font-mono`} value={editing.nino} onChange={(e) => setEditing({ ...editing, nino: e.target.value })} />
            </Field>
            {kind === 'trust' && (
              <Field label="Date of birth">
                <input type="date" className={inputClass} max={today} value={editing.dob} onChange={(e) => setEditing({ ...editing, dob: e.target.value })} />
              </Field>
            )}
            <Field label="Joined">
              <input type="date" className={inputClass} value={editing.appointed_on} onChange={(e) => setEditing({ ...editing, appointed_on: e.target.value })} />
            </Field>
            <Field label="Left">
              <input type="date" className={inputClass} value={editing.resigned_on} onChange={(e) => setEditing({ ...editing, resigned_on: e.target.value })} />
            </Field>
          </div>
          <Field label="Notes">
            <textarea className={`${inputClass} min-h-[4rem]`} value={editing.notes} onChange={(e) => setEditing({ ...editing, notes: e.target.value })} />
          </Field>
        </FormDialog>
      )}
    </div>
  )
}
