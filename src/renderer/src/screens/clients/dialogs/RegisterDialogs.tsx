/**
 * The dialogs behind the Registers tab: sources of income, links to other
 * clients, other names, and partners, members and trustees. References are
 * checked as they are typed and kept, with a note, when they don't pass. The
 * PAYE scheme and tax year dialogs live in PayrollDialogs.tsx, the workplace
 * pension dialog in PensionDialog.tsx and the Self Assessment registration
 * dialog in SaDialog.tsx; all are re-exported here, so importers are
 * unchanged.
 */
import { useMemo, useState } from 'react'
import {
  INCOME_SOURCE_KINDS,
  INCOME_SOURCE_LABELS,
  LINK_KINDS,
  LINK_KIND_LABELS,
  MEMBER_KIND_LABELS,
  OTHER_NAME_KINDS,
  OTHER_NAME_KIND_LABELS,
  SYMMETRIC_LINKS,
  emailProblem,
  linkStatement,
  phoneProblem,
  type ClientLink,
  type ClientMember,
  type IncomeSource,
  type IncomeSourceKind,
  type LinkKind,
  type MemberKind,
  type OtherName,
  type OtherNameKind
} from '@shared/contracts/clients'
import { todayInLondon } from '@shared/domain/dates'
import { validateLinkInput } from '@shared/domain/registers'
import { checkNino, checkUtr, formatUtr } from '@shared/domain/references'
import { DateInput, Field, MoneyInput, RadioCards, Select, TextArea, TextInput, Toggle } from '@renderer/components/ui'
import { ClientPicker, ReferenceField, SealedField } from '../kit/fields'
import { FormDialog, Pair } from '../kit/ui'
import { useRegisterDialog } from './useRegisterDialog'

export { PayrollSchemeDialog, PayrollYearDialog } from './PayrollDialogs'
export { PensionDialog } from './PensionDialog'
export { SaDialog } from './SaDialog'

const options = <K extends string>(keys: readonly K[], labels: Record<K, string>): Array<{ value: K; label: string }> => keys.map((k) => ({ value: k, label: labels[k] }))
const t = (s: string): string | null => s.trim() || null
const useToday = (): string => useMemo(() => todayInLondon(), [])

// ── Sources of income ───────────────────────────────────────────────────────

export function IncomeSourceDialog({ clientId, source, onClose }: { clientId: number; source: IncomeSource | null; onClose: () => void }): JSX.Element {
  const [kind, setKind] = useState<IncomeSourceKind | ''>(source?.kind ?? '')
  const [detail, setDetail] = useState(source?.detail ?? '')
  const [active, setActive] = useState(source?.active ?? true)
  const [notes, setNotes] = useState(source?.notes ?? '')
  const [missing, setMissing] = useState<string | null>(null)
  const { form, save, remove, saving, removing } = useRegisterDialog({ save: 'clients.saveIncomeSource', remove: 'clients.removeIncomeSource' }, onClose)

  const submit = (): void => {
    if (!kind) {
      setMissing('Choose the kind of income.')
      return
    }
    const values = { kind, detail: t(detail), active, notes: t(notes) }
    save(source ? { clientId, id: source.id, values } : { clientId, values }, () => (source ? 'Source of income saved' : 'Source of income added'))
  }

  return (
    <FormDialog
      open
      onClose={onClose}
      title={source ? INCOME_SOURCE_LABELS[source.kind] : 'Add a source of income'}
      what="add or change sources of income"
      saveLabel={source ? 'Save' : 'Add source'}
      saving={saving}
      onSave={submit}
      onRemove={source ? () => void remove({ id: source.id }, { title: 'Remove this source of income?', body: 'To keep it on file, mark it as ended instead.', confirmLabel: 'Remove', done: 'Source of income removed' }) : undefined}
      removing={removing}
      problem={form.problem}
    >
      <Field label="Kind of income" error={missing ?? form.errors.kind ?? null}>
        <Select
          value={kind}
          onChange={(k) => {
            setKind(k)
            setMissing(null)
          }}
          options={options(INCOME_SOURCE_KINDS, INCOME_SOURCE_LABELS)}
          placeholder="Choose…"
          autoFocus
        />
      </Field>
      <Field label="Which one" optional hint="The property, the trade, the employer" error={form.errors.detail ?? null}>
        <TextInput value={detail} onChange={(e) => setDetail(e.target.value)} autoComplete="off" />
      </Field>
      <Toggle label="Still has this income" checked={active} onChange={setActive} />
      <Field label="Notes" optional>
        <TextArea value={notes} onChange={(e) => setNotes(e.target.value)} rows={2} />
      </Field>
    </FormDialog>
  )
}

// ── Links between clients ───────────────────────────────────────────────────

export function LinkDialog({ clientId, clientName, link, onClose }: { clientId: number; clientName: string; link: ClientLink | null; onClose: () => void }): JSX.Element {
  const [other, setOther] = useState<{ id: number; name: string; code: string } | null>(link ? { id: link.other.id, name: link.other.name ?? `Client ${link.other.code}`, code: link.other.code } : null)
  const [kind, setKind] = useState<LinkKind | ''>(link?.kind ?? '')
  const [direction, setDirection] = useState<'outgoing' | 'incoming'>(link?.direction ?? 'outgoing')
  const [basis, setBasis] = useState(link?.basis ?? '')
  const [local, setLocal] = useState<Record<string, string>>({})
  const { form, save, remove, saving, removing } = useRegisterDialog({ save: 'clients.saveLink', remove: 'clients.removeLink' }, onClose)
  const symmetric = kind !== '' && SYMMETRIC_LINKS.has(kind)

  const submit = (): void => {
    const problems: Record<string, string> = {}
    for (const p of validateLinkInput({ otherClientId: other?.id ?? null, kind })) problems[p.field] = p.message
    setLocal(problems)
    if (!other || !kind) return
    const values = { otherClientId: other.id, kind, direction: symmetric ? ('outgoing' as const) : direction, basis: t(basis) }
    save(link ? { clientId, id: link.id, values } : { clientId, values }, (l) => l.sentence)
  }
  const err = (k: string): string | null => local[k] ?? form.errors[k] ?? null
  const otherName = other?.name ?? 'the other client'

  return (
    <FormDialog
      open
      onClose={onClose}
      title={link ? 'Change the link' : 'Link to another client'}
      what="link clients or change their links"
      description="A link shows on both clients’ files."
      size="lg"
      saveLabel={link ? 'Save link' : 'Add link'}
      saving={saving}
      onSave={submit}
      onRemove={link ? () => void remove({ clientId, id: link.id }, { title: 'Remove this link?', body: `${link.sentence}. It goes from both clients’ files.`, confirmLabel: 'Remove link', done: 'Link removed' }) : undefined}
      removeLabel="Remove link"
      removing={removing}
      problem={form.problem}
    >
      <ClientPicker
        label="The other client"
        value={other}
        onChange={(c) => {
          setOther(c)
          setLocal({})
        }}
        excludeId={clientId}
        error={err('otherClientId')}
      />
      <Field label="How they are linked" error={err('kind')}>
        <Select
          value={kind}
          onChange={(k) => {
            setKind(k)
            setLocal({})
          }}
          options={options(LINK_KINDS, LINK_KIND_LABELS)}
          placeholder="Choose…"
        />
      </Field>
      {kind !== '' && !symmetric && (
        <div>
          <p id="link-direction" className="mb-2 text-[13px] font-medium text-fg">
            Which way round
          </p>
          <RadioCards
            labelledBy="link-direction"
            columns={2}
            value={direction}
            onChange={setDirection}
            options={[
              { value: 'outgoing', label: linkStatement(kind, clientName, otherName) },
              { value: 'incoming', label: linkStatement(kind, otherName, clientName) }
            ]}
          />
        </div>
      )}
      {kind !== '' && symmetric && <p className="text-[13px] text-fg-muted">{linkStatement(kind, clientName, otherName)}.</p>}
      <Field label="How we know" optional hint="A Companies House appointment, the share register, the client told us">
        <TextInput value={basis} onChange={(e) => setBasis(e.target.value)} autoComplete="off" />
      </Field>
    </FormDialog>
  )
}

// ── Other names ─────────────────────────────────────────────────────────────

export function OtherNameDialog({ clientId, name, onClose }: { clientId: number; name: OtherName | null; onClose: () => void }): JSX.Element {
  const [text, setText] = useState(name?.name ?? '')
  const [kind, setKind] = useState<OtherNameKind>(name?.kind ?? 'trading_as')
  const [missing, setMissing] = useState<string | null>(null)
  const { form, save, remove, saving, removing } = useRegisterDialog({ save: 'clients.saveOtherName', remove: 'clients.removeOtherName' }, onClose)
  const submit = (): void => {
    if (!text.trim()) {
      setMissing('Write the other name.')
      return
    }
    const values = { name: text.trim(), kind }
    save(name ? { clientId, id: name.id, values } : { clientId, values }, (n) => `${n.name} saved`)
  }
  return (
    <FormDialog
      open
      onClose={onClose}
      title={name ? `Edit ${name.name}` : 'Add another name'}
      what="add or change other names"
      description="Search, Go to… and every client picker find the client by it."
      saveLabel={name ? 'Save name' : 'Add name'}
      saving={saving}
      onSave={submit}
      onRemove={name ? () => void remove({ id: name.id }, { title: `Remove ${name.name}?`, body: 'Searches stop finding the client by this name.', confirmLabel: 'Remove name', done: 'Name removed' }) : undefined}
      removeLabel="Remove name"
      removing={removing}
      problem={form.problem}
    >
      <Field label="Name" error={missing ?? form.errors.name ?? null}>
        <TextInput
          value={text}
          onChange={(e) => {
            setText(e.target.value)
            setMissing(null)
            form.clear('name')
          }}
          autoFocus
          autoComplete="off"
        />
      </Field>
      <Field label="What kind of name">
        <Select value={kind} onChange={setKind} options={options(OTHER_NAME_KINDS, OTHER_NAME_KIND_LABELS)} />
      </Field>
    </FormDialog>
  )
}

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
          <TextInput value={name} onChange={(e) => setName(e.target.value)} autoFocus autoComplete="off" />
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
