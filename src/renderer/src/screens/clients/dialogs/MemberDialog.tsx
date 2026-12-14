/**
 * The member dialog behind the Registers tab: a partner, member or trustee on
 * the client's file, with their references, share, capital account and dates.
 * The UTR and NI number are checked as they are typed and kept, with a note,
 * when they don't pass. RegisterDialogs.tsx re-exports it, so importers are
 * unchanged.
 */
import { useMemo, useState } from 'react'
import type { ClientMember, MemberKind } from '@shared/contracts/clients'
import { MEMBER_KIND_LABELS, emailProblem, phoneProblem } from '@shared/domain/clients'
import { todayInLondon } from '@shared/domain/dates'
import { checkNino, checkUtr, formatUtr } from '@shared/domain/references'
import { DateInput, Field, MoneyInput, Select, TextArea, TextInput } from '@renderer/components/ui'
import { ReferenceField, SealedField } from '../kit/fields'
import { FormDialog, Pair } from '../kit/ui'
import { useRegisterDialog } from './useRegisterDialog'

const t = (s: string): string | null => s.trim() || null
const useToday = (): string => useMemo(() => todayInLondon(), [])

// ── Partners, members and trustees ──────────────────────────────────────────

export function MemberDialog({ clientId, kinds, member, onClose }: { clientId: number; kinds: readonly MemberKind[]; member: ClientMember | null; onClose: () => void }): JSX.Element {
  const today = useToday()
  const choices = member && !kinds.includes(member.kind) ? [...kinds, member.kind] : kinds
  const [kind, setKind] = useState<MemberKind>(member?.kind ?? choices[0] ?? 'partner')
  const [name, setName] = useState(member?.name ?? '')
  const [utr, setUtr] = useState(member?.utr ?? '')
  const [nino, setNino] = useState<string | null | undefined>(member?.nino.set ? undefined : '')
  const [dob, setDob] = useState<string | null>(member?.dateOfBirth ?? null)
  const [share, setShare] = useState(member?.sharePercent?.toString() ?? '')
  const [capital, setCapital] = useState<number | null>(member?.capitalPence ?? null)
  const [capitalProblem, setCapitalProblem] = useState<string | null>(null)
  const [appointed, setAppointed] = useState<string | null>(member?.appointedOn ?? null)
  const [resigned, setResigned] = useState<string | null>(member?.resignedOn ?? null)
  const [email, setEmail] = useState(member?.email ?? '')
  const [phone, setPhone] = useState(member?.phone ?? '')
  const [notes, setNotes] = useState(member?.notes ?? '')
  const [local, setLocal] = useState<Record<string, string>>({})
  const { form, save, remove, saving, removing } = useRegisterDialog({ save: 'clients.saveMember', remove: 'clients.removeMember' }, onClose)
  const showsShare = kind !== 'trustee' && kind !== 'settlor' && kind !== 'protector'

  const submit = (): void => {
    const problems: Record<string, string> = {}
    if (!name.trim()) problems.name = 'Enter their name.'
    if (share.trim() && !/^\d{1,3}(\.\d{1,2})?$/.test(share.replace('%', '').trim())) problems.sharePercent = 'Their share is a percentage from 0 to 100, to two decimal places.'
    const e = emailProblem(email)
    if (e) problems.email = e
    const p = phoneProblem(phone)
    if (p) problems.phone = p
    setLocal(problems)
    if (Object.keys(problems).length || capitalProblem) return
    const values = {
      kind,
      name: name.trim(),
      utr: t(utr),
      ...(nino === undefined ? {} : { nino: nino === null ? null : t(nino) }),
      dateOfBirth: dob,
      sharePercent: share.trim() ? Number(share.replace('%', '').trim()) : null,
      capitalPence: capital,
      appointedOn: appointed,
      resignedOn: resigned,
      email: t(email),
      phone: t(phone),
      notes: t(notes)
    }
    save(member ? { clientId, id: member.id, values } : { clientId, values }, (m) => (member ? `${m.name} saved` : `${m.name} added`))
  }
  const err = (k: string): string | null => local[k] ?? form.errors[k] ?? null

  return (
    <FormDialog
      open
      onClose={onClose}
      title={member ? `Edit ${member.name}` : `Add ${MEMBER_KIND_LABELS[kind].toLowerCase()}`}
      what="add or change the people on a client’s file"
      size="lg"
      saveLabel={member ? 'Save' : 'Add'}
      saving={saving}
      onSave={submit}
      onRemove={member ? () => void remove({ id: member.id }, { title: `Remove ${member.name}?`, body: 'To keep them on file, give the date they left instead.', confirmLabel: 'Remove', done: `${member.name} removed` }) : undefined}
      removing={removing}
      problem={form.problem}
    >
      <Pair>
        <Field label="Name" error={err('name')}>
          <TextInput value={name} onChange={(e) => setName(e.target.value)} data-autofocus autoComplete="off" />
        </Field>
        <Field label="Role" error={err('kind')}>
          <Select value={kind} onChange={setKind} options={choices.map((k) => ({ value: k, label: MEMBER_KIND_LABELS[k] }))} />
        </Field>
      </Pair>
      <Pair>
        <ReferenceField
          label="UTR"
          value={utr}
          onChange={(v) => {
            setUtr(v)
            form.clear('utr')
          }}
          check={checkUtr}
          format={formatUtr}
          shape="10 digits"
          error={form.errors.utr ?? null}
        />
        <SealedField
          label="NI number"
          held={member?.nino.set ?? false}
          value={nino}
          onChange={(v) => {
            setNino(v)
            form.clear('nino')
          }}
          check={checkNino}
          shape="2 letters, 6 digits and a letter A to D"
          error={form.errors.nino ?? null}
        />
      </Pair>
      <Pair>
        <Field label="Date of birth" optional error={err('dateOfBirth')}>
          <DateInput value={dob} onChange={setDob} max={today} />
        </Field>
        {showsShare ? (
          <Field label="Share" optional hint="As a percentage" error={err('sharePercent')}>
            <TextInput inputMode="decimal" value={share} onChange={(e) => setShare(e.target.value)} trailing={<span aria-hidden>%</span>} className="tabular" autoComplete="off" />
          </Field>
        ) : (
          <span />
        )}
      </Pair>
      {/* A capital account can't be below zero (OD-9); one saved below zero before is shown, and saved, as it is. */}
      {showsShare && (
        <Field
          label="Capital account"
          optional
          hint={(member?.capitalPence ?? 0) < 0 ? 'Kept as saved. A new amount can’t be below zero.' : undefined}
          error={capitalProblem ?? err('capitalPence')}
        >
          <MoneyInput value={capital} onChange={setCapital} onValidityChange={setCapitalProblem} label="The capital account" />
        </Field>
      )}
      <Pair>
        <Field label="Appointed" optional error={err('appointedOn')}>
          <DateInput value={appointed} onChange={setAppointed} />
        </Field>
        <Field label="Left" optional error={err('resignedOn')}>
          <DateInput value={resigned} onChange={setResigned} max={today} min={appointed ?? undefined} />
        </Field>
      </Pair>
      <Pair>
        <Field label="Email" optional error={err('email')}>
          <TextInput type="email" value={email} onChange={(e) => setEmail(e.target.value)} autoComplete="off" />
        </Field>
        <Field label="Phone" optional error={err('phone')}>
          <TextInput type="tel" value={phone} onChange={(e) => setPhone(e.target.value)} autoComplete="off" />
        </Field>
      </Pair>
      <Field label="Notes" optional>
        <TextArea value={notes} onChange={(e) => setNotes(e.target.value)} rows={2} />
      </Field>
    </FormDialog>
  )
}
