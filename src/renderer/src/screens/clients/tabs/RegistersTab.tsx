/**
 * The client file's Registers: partners, LLP members and trustees; PAYE
 * schemes with a line per tax year; workplace pensions; the Self
 * Assessment registration and sources of income; links to other clients,
 * read from both sides; and other names the client goes by. In the order
 * that matters for the type of client. Owned by the clients domain.
 */
import { useState, type ReactNode } from 'react'
import { ArrowUpRight, BriefcaseBusiness, Link2, PiggyBank, Plus, Tags, UsersRound } from 'lucide-react'
import {
  DECLARATION_STATUS_LABELS,
  FILING_ROUTE_LABELS,
  INCOME_SOURCE_LABELS,
  MEMBER_KIND_LABELS,
  OTHER_NAME_KIND_LABELS,
  PAYROLL_FREQUENCY_LABELS,
  PAYROLL_STATUS_LABELS,
  RTI_STATUS_LABELS,
  SA_STATUS_LABELS,
  isPerson,
  memberKindsFor,
  membersHeading,
  type Client,
  type ClientLink,
  type ClientMember,
  type ClientRegisters,
  type IncomeSource,
  type OtherName,
  type PayrollScheme,
  type PayrollYear,
  type PensionScheme
} from '@shared/contracts/clients'
import { formatAccountsOfficeReference, formatUtr } from '@shared/domain/references'
import { Amount, GlassBadge, GlassButton, GlassCard, GlassTable, Loading, Reference, type Column } from '@renderer/components/ui'
import { WriteButton } from '@renderer/components/licence/WriteButton'
import { useApiQuery } from '@renderer/lib/api'
import { formatCount, formatDate, plural } from '@renderer/lib/format'
import { navigate } from '@renderer/stores/router'
import type { ClientFileTabProps } from '@renderer/screens/clients/clientFileTabs'
import { IncomeSourceDialog, LinkDialog, MemberDialog, OtherNameDialog, PayrollSchemeDialog, PayrollYearDialog, PensionDialog, SaDialog } from '../dialogs/RegisterDialogs'
import { ClientProblem, CopyButton, Facts, NoteMark, QuietEmpty, SealedReference } from '../kit/ui'

type Open =
  | { kind: 'scheme'; scheme: PayrollScheme | null }
  | { kind: 'year'; scheme: PayrollScheme; year: PayrollYear | null }
  | { kind: 'pension'; pension: PensionScheme | null }
  | { kind: 'sa' }
  | { kind: 'income'; source: IncomeSource | null }
  | { kind: 'link'; link: ClientLink | null }
  | { kind: 'name'; name: OtherName | null }
  | { kind: 'member'; member: ClientMember | null }

export default function RegistersTab({ clientId }: ClientFileTabProps): JSX.Element {
  const client = useApiQuery('clients.get', { id: clientId })
  const registers = useApiQuery('clients.registers', { clientId })
  const contacts = useApiQuery('clients.contacts', { clientId })
  const [open, setOpen] = useState<Open | null>(null)

  const failed = client.error ?? registers.error
  if (failed) {
    return (
      <ClientProblem
        error={failed}
        onRetry={() => {
          void client.refetch()
          void registers.refetch()
        }}
        retrying={client.isFetching || registers.isFetching}
        what="The registers"
      />
    )
  }
  if (!client.data || !registers.data) return <Loading label="Loading the registers…" />

  const c = client.data
  const r = registers.data
  const kinds = memberKindsFor(c.type)
  const person = isPerson(c.type)
  const sections: Array<{ id: string; show: boolean; node: ReactNode }> = [
    { id: 'members', show: kinds.length > 0 || r.members.length > 0, node: <Members key="members" client={c} registers={r} onOpen={setOpen} /> },
    { id: 'sa', show: person || c.type === 'partnership' || c.type === 'trust' || r.sa !== null || r.incomeSources.length > 0, node: <SelfAssessment key="sa" registers={r} onOpen={setOpen} /> },
    { id: 'payroll', show: true, node: <Payroll key="payroll" registers={r} onOpen={setOpen} /> },
    { id: 'pensions', show: true, node: <Pensions key="pensions" registers={r} onOpen={setOpen} /> },
    { id: 'links', show: true, node: <Links key="links" registers={r} onOpen={setOpen} /> },
    { id: 'names', show: true, node: <OtherNames key="names" registers={r} onOpen={setOpen} /> }
  ]

  return (
    <div className="flex flex-col gap-[var(--gap-section)]">
      {sections.filter((s) => s.show).map((s) => s.node)}
      {open?.kind === 'scheme' && <PayrollSchemeDialog clientId={c.id} scheme={open.scheme} contacts={contacts.data ?? []} onClose={() => setOpen(null)} />}
      {open?.kind === 'year' && <PayrollYearDialog scheme={open.scheme} year={open.year} onClose={() => setOpen(null)} />}
      {open?.kind === 'pension' && <PensionDialog clientId={c.id} pension={open.pension} onClose={() => setOpen(null)} />}
      {open?.kind === 'sa' && <SaDialog clientId={c.id} sa={r.sa} onClose={() => setOpen(null)} />}
      {open?.kind === 'income' && <IncomeSourceDialog clientId={c.id} source={open.source} onClose={() => setOpen(null)} />}
      {open?.kind === 'link' && <LinkDialog clientId={c.id} clientName={c.name} link={open.link} onClose={() => setOpen(null)} />}
      {open?.kind === 'name' && <OtherNameDialog clientId={c.id} name={open.name} onClose={() => setOpen(null)} />}
      {open?.kind === 'member' && <MemberDialog clientId={c.id} kinds={kinds.length ? kinds : ['partner', 'member', 'trustee']} member={open.member} onClose={() => setOpen(null)} />}
    </div>
  )
}

type OnOpen = (open: Open) => void

const AddButton = ({ children, onClick }: { children: ReactNode; onClick: () => void }): JSX.Element => (
  <WriteButton size="sm" icon={Plus} onClick={onClick}>
    {children}
  </WriteButton>
)

/** A list of rows, each a button that opens it. */
function RowList<T>({ items, label, render, onOpen }: { items: readonly T[]; label: (item: T) => string; render: (item: T) => ReactNode; onOpen: (item: T) => void }): JSX.Element {
  return (
    <ul className="-my-1 divide-y divide-line/10">
      {items.map((item, i) => (
        <li key={i}>
          <button
            type="button"
            aria-label={label(item)}
            onClick={() => onOpen(item)}
            className="flex w-full items-center justify-between gap-4 rounded-lg px-2 py-2.5 text-left text-sm hover:bg-fg/[0.04] focus-visible:outline focus-visible:outline-2 focus-visible:outline-focus"
          >
            {render(item)}
          </button>
        </li>
      ))}
    </ul>
  )
}

// ── People ──────────────────────────────────────────────────────────────────

function Members({ client, registers, onOpen }: { client: Client; registers: ClientRegisters; onOpen: OnOpen }): JSX.Element {
  const shares = registers.members.filter((m) => !m.resignedOn && m.sharePercent !== null).reduce((sum, m) => sum + (m.sharePercent ?? 0), 0)
  const columns: Array<Column<ClientMember>> = [
    {
      id: 'name',
      header: 'Name',
      cell: (m) => (
        <span className="block min-w-0">
          <span className="block truncate font-medium text-fg">{m.name}</span>
          <span className="block truncate text-xs text-fg-muted">
            {MEMBER_KIND_LABELS[m.kind]}
            {m.resignedOn ? ` · left ${formatDate(m.resignedOn)}` : m.appointedOn ? ` · since ${formatDate(m.appointedOn)}` : ''}
          </span>
        </span>
      )
    },
    {
      id: 'utr',
      header: 'UTR',
      width: '10rem',
      cell: (m) =>
        m.utr ? (
          <span className="flex items-center gap-1.5">
            <Reference className="text-[13px]">{formatUtr(m.utr)}</Reference>
            {m.referenceNotes.utr && <NoteMark note={m.referenceNotes.utr} />}
          </span>
        ) : (
          <span className="text-fg-subtle">—</span>
        )
    },
    {
      id: 'nino',
      header: 'NI number',
      width: '13rem',
      hideBelow: 'md',
      cell: (m) => (
        <SealedReference bare label="NI number" set={m.nino.set} reveal={{ kind: 'member', id: m.id, field: 'nino' }} note={m.referenceNotes.nino} />
      )
    },
    { id: 'share', header: 'Share', width: '6rem', align: 'end', hideBelow: 'lg', cell: (m) => (m.sharePercent === null ? <span className="text-fg-subtle">—</span> : <span className="tabular">{m.sharePercent}%</span>) },
    { id: 'capital', header: 'Capital', width: '8rem', align: 'end', hideBelow: 'lg', cell: (m) => <Amount pence={m.capitalPence} /> }
  ]
  return (
    <GlassCard
      title={membersHeading(client.type)}
      subtitle={registers.members.length ? `${formatCount(registers.members.filter((m) => !m.resignedOn).length)} on the register now${shares > 0 ? ` · current shares add up to ${shares}%` : ''}` : undefined}
      actions={<AddButton onClick={() => onOpen({ kind: 'member', member: null })}>Add someone</AddButton>}
    >
      {registers.members.length === 0 ? (
        <QuietEmpty icon={UsersRound} title="Nobody on the register yet" body="Add the partners, members or trustees, with their UTRs and NI numbers. Each is checked as you type." />
      ) : (
        <GlassTable caption={membersHeading(client.type)} columns={columns} rows={registers.members} rowKey={(m) => m.id} onRowClick={(m) => onOpen({ kind: 'member', member: m })} rowLabel={(m) => `Open ${m.name}`} stickyHeader={false} />
      )}
      {shares > 100.001 && <p className="mt-3 text-[13px] text-warning">The current shares add up to more than 100%.</p>}
    </GlassCard>
  )
}

// ── Payroll ─────────────────────────────────────────────────────────────────

function Payroll({ registers, onOpen }: { registers: ClientRegisters; onOpen: OnOpen }): JSX.Element {
  return (
    <GlassCard
      title="Payroll"
      subtitle={registers.payroll.length ? plural(registers.payroll.length, 'PAYE scheme') : undefined}
      actions={<AddButton onClick={() => onOpen({ kind: 'scheme', scheme: null })}>Add a PAYE scheme</AddButton>}
    >
      {registers.payroll.length === 0 ? (
        <QuietEmpty icon={BriefcaseBusiness} title="No PAYE scheme" body="If the client employs anyone, add the employer’s PAYE and Accounts Office references, then a line for each tax year." />
      ) : (
        <div className="flex flex-col gap-4">
          {registers.payroll.map((s) => (
            <Scheme key={s.id} scheme={s} onOpen={onOpen} />
          ))}
        </div>
      )}
    </GlassCard>
  )
}

const YEAR_COLUMNS: readonly Column<PayrollYear>[] = [
  { id: 'year', header: 'Tax year', width: '8rem', cell: (y) => <span className="tabular font-medium">{y.taxYear}</span> },
  { id: 'employees', header: 'Employees', width: '7rem', align: 'end', cell: (y) => <span className="tabular">{formatCount(y.employees)}</span> },
  { id: 'subs', header: 'CIS subcontractors', width: '10rem', align: 'end', hideBelow: 'md', cell: (y) => <span className="tabular">{formatCount(y.cisSubcontractors)}</span> },
  { id: 'rti', header: 'RTI', cell: (y) => (y.rtiStatus ? RTI_STATUS_LABELS[y.rtiStatus] : <span className="text-fg-subtle">Not set</span>) },
  { id: 'file', header: 'Where it’s kept', hideBelow: 'lg', cell: (y) => y.payrollFile ?? <span className="text-fg-subtle">—</span> }
]

function Scheme({ scheme: s, onOpen }: { scheme: PayrollScheme; onOpen: OnOpen }): JSX.Element {
  const tone = s.status === 'running' ? 'success' : s.status === 'closed' ? 'neutral' : s.status === 'unknown' ? 'warning' : 'info'
  return (
    <div className="glass-sunken rounded-xl p-4">
      <div className="mb-3 flex flex-wrap items-start justify-between gap-3">
        <div className="flex flex-wrap items-center gap-x-5 gap-y-2 text-sm">
          <span className="flex items-center gap-1.5">
            <span className="text-fg-muted">PAYE</span>
            <Reference className="font-medium">{s.payeReference}</Reference>
            {s.referenceNotes.payeReference && <NoteMark note={s.referenceNotes.payeReference} />}
            <CopyButton value={s.payeReference} what="PAYE reference" />
          </span>
          {s.accountsOfficeRef && (
            <span className="flex items-center gap-1.5">
              <span className="text-fg-muted">Accounts Office</span>
              <Reference>{formatAccountsOfficeReference(s.accountsOfficeRef)}</Reference>
              {s.referenceNotes.accountsOfficeRef && <NoteMark note={s.referenceNotes.accountsOfficeRef} />}
              <CopyButton value={s.accountsOfficeRef} what="Accounts Office reference" />
            </span>
          )}
          <GlassBadge size="sm" tone={tone} dot>
            {PAYROLL_STATUS_LABELS[s.status]}
          </GlassBadge>
          {s.cisContractor && <GlassBadge size="sm">CIS contractor</GlassBadge>}
        </div>
        <div className="flex gap-2">
          <GlassButton size="sm" variant="ghost" onClick={() => onOpen({ kind: 'scheme', scheme: s })} aria-label={`Edit PAYE scheme ${s.payeReference}`}>
            Edit
          </GlassButton>
          <WriteButton size="sm" icon={Plus} onClick={() => onOpen({ kind: 'year', scheme: s, year: null })}>
            Add a tax year
          </WriteButton>
        </div>
      </div>
      <p className="mb-3 text-[13px] text-fg-muted">
        {[s.frequency ? `Paid ${PAYROLL_FREQUENCY_LABELS[s.frequency].toLowerCase()}` : null, s.payrollContact ? `payroll contact ${s.payrollContact.name}` : null].filter(Boolean).join(' · ') || 'Pay frequency and payroll contact not set'}
      </p>
      {s.years.length === 0 ? (
        <p className="text-[13px] text-fg-muted">No tax years yet: add one for each year the practice runs this payroll.</p>
      ) : (
        <GlassTable caption={`Tax years on ${s.payeReference}`} columns={YEAR_COLUMNS} rows={s.years} rowKey={(y) => y.id} onRowClick={(y) => onOpen({ kind: 'year', scheme: s, year: y })} rowLabel={(y) => `Open ${y.taxYear}`} dense stickyHeader={false} />
      )}
    </div>
  )
}

// ── Pensions ────────────────────────────────────────────────────────────────

function Pensions({ registers, onOpen }: { registers: ClientRegisters; onOpen: OnOpen }): JSX.Element {
  return (
    <GlassCard title="Workplace pensions" actions={<AddButton onClick={() => onOpen({ kind: 'pension', pension: null })}>Add a pension</AddButton>}>
      {registers.pensions.length === 0 ? (
        <QuietEmpty icon={PiggyBank} title="No workplace pension" body="An employer must enrol staff in a workplace pension. Add the scheme with its duties start date, and the re-declaration deadlines follow." />
      ) : (
        <RowList
          items={registers.pensions}
          label={(p) => `Open the workplace pension${p.provider ? ` with ${p.provider}` : ''}`}
          onOpen={(p) => onOpen({ kind: 'pension', pension: p })}
          render={(p) => (
            <>
              <span className="min-w-0">
                <span className="block font-medium text-fg">{p.provider ?? 'Provider not set'}</span>
                <span className="block text-xs text-fg-muted">
                  {p.dutiesStartDate ? `Duties from ${formatDate(p.dutiesStartDate)}` : 'Duties start date not set'}
                  {p.declarationStatus ? ` · declaration ${DECLARATION_STATUS_LABELS[p.declarationStatus].toLowerCase()}${p.declarationDate ? ` ${formatDate(p.declarationDate)}` : ''}` : ''}
                </span>
              </span>
              <span className="flex shrink-0 items-center gap-1.5 text-[13px]">
                {p.letterCode ? <Reference>{p.letterCode}</Reference> : <span className="text-fg-subtle">No letter code</span>}
                {p.referenceNotes.letterCode && <NoteMark note={p.referenceNotes.letterCode} />}
              </span>
            </>
          )}
        />
      )}
    </GlassCard>
  )
}

// ── Self Assessment ─────────────────────────────────────────────────────────

function SelfAssessment({ registers, onOpen }: { registers: ClientRegisters; onOpen: OnOpen }): JSX.Element {
  const sa = registers.sa
  return (
    <GlassCard
      title="Self Assessment"
      actions={
        <>
          {sa ? (
            <GlassButton size="sm" variant="ghost" onClick={() => onOpen({ kind: 'sa' })}>
              Edit
            </GlassButton>
          ) : (
            <WriteButton size="sm" variant="secondary" icon={Plus} onClick={() => onOpen({ kind: 'sa' })}>
              Add the registration
            </WriteButton>
          )}
          <AddButton onClick={() => onOpen({ kind: 'income', source: null })}>Add income</AddButton>
        </>
      }
    >
      {sa ? (
        <>
          <Facts
            columns={3}
            items={[
              { label: 'Registration', value: SA_STATUS_LABELS[sa.status] },
              {
                label: 'UTR',
                value: sa.utr ? (
                  <span className="flex items-center gap-1.5">
                    <Reference>{formatUtr(sa.utr)}</Reference>
                    {sa.referenceNotes.utr && <NoteMark note={sa.referenceNotes.utr} />}
                    <CopyButton value={sa.utr} what="UTR" />
                  </span>
                ) : null,
                empty: 'Not held'
              },
              { label: 'Registered', value: sa.registeredOn ? formatDate(sa.registeredOn) : null, empty: 'Not known' },
              { label: 'Filed', value: sa.filingRoutes.map((r) => FILING_ROUTE_LABELS[r]).join(', '), empty: 'Not set' },
              { label: 'Years on file', value: sa.firstYearOnFile || sa.lastYearOnFile ? `${sa.firstYearOnFile ?? '…'} to ${sa.lastYearOnFile ?? 'now'}` : null, empty: 'Not set' },
              ...(sa.businessDescription ? [{ label: 'Trade', value: sa.businessDescription }] : [])
            ]}
          />
          {sa.utrDiffersFromRecord && <p className="mt-3 text-[13px] text-warning">This UTR differs from the one on the client record. One of them is wrong.</p>}
        </>
      ) : (
        <p className="text-[13px] text-fg-muted">No Self Assessment registration on file.</p>
      )}
      <h4 className="mb-1 mt-5 text-[13px] font-semibold text-fg">Sources of income</h4>
      {registers.incomeSources.length === 0 ? (
        <p className="text-[13px] text-fg-muted">None recorded. Add self-employment, property, employment and the rest, so the return’s pages are known.</p>
      ) : (
        <RowList
          items={registers.incomeSources}
          label={(s) => `Open ${INCOME_SOURCE_LABELS[s.kind]}${s.detail ? `: ${s.detail}` : ''}`}
          onOpen={(s) => onOpen({ kind: 'income', source: s })}
          render={(s) => (
            <>
              <span className="min-w-0">
                <span className="block font-medium text-fg">{INCOME_SOURCE_LABELS[s.kind]}</span>
                {s.detail && <span className="block truncate text-xs text-fg-muted">{s.detail}</span>}
              </span>
              {!s.active && <GlassBadge size="sm">Ended</GlassBadge>}
            </>
          )}
        />
      )}
    </GlassCard>
  )
}

// ── Links ───────────────────────────────────────────────────────────────────

function Links({ registers, onOpen }: { registers: ClientRegisters; onOpen: OnOpen }): JSX.Element {
  return (
    <GlassCard title="Linked clients" subtitle="Shown on both clients’ files" actions={<AddButton onClick={() => onOpen({ kind: 'link', link: null })}>Link a client</AddButton>}>
      {registers.links.length === 0 ? (
        <QuietEmpty icon={Link2} title="No links yet" body="Link directors to their companies, spouses, group companies and trusts, so each client’s file shows the others." />
      ) : (
        <ul className="-my-1 divide-y divide-line/10">
          {registers.links.map((l) => (
            <li key={l.id} className="flex flex-wrap items-center justify-between gap-3 py-2.5 text-sm">
              <span className="min-w-0">
                <span className="block text-fg">{l.sentence}</span>
                <span className="block text-xs text-fg-muted">
                  <Reference>{l.other.code}</Reference>
                  {l.other.noLonger ? ` · ${l.other.noLonger}` : ''}
                  {l.basis ? ` · ${l.basis}` : ''}
                </span>
              </span>
              <span className="flex gap-1.5">
                {l.other.name && (
                  <GlassButton size="sm" variant="ghost" icon={ArrowUpRight} onClick={() => navigate('clientFile', { clientId: l.other.id })} aria-label={`Open ${l.other.name}`}>
                    Open
                  </GlassButton>
                )}
                <GlassButton size="sm" variant="ghost" onClick={() => onOpen({ kind: 'link', link: l })} aria-label={`Change the link: ${l.sentence}`}>
                  Change
                </GlassButton>
              </span>
            </li>
          ))}
        </ul>
      )}
    </GlassCard>
  )
}

// ── Other names ─────────────────────────────────────────────────────────────

function OtherNames({ registers, onOpen }: { registers: ClientRegisters; onOpen: OnOpen }): JSX.Element {
  return (
    <GlassCard title="Other names" subtitle="Search and Go to… find the client by these" actions={<AddButton onClick={() => onOpen({ kind: 'name', name: null })}>Add a name</AddButton>}>
      {registers.otherNames.length === 0 ? (
        <p className="flex items-center gap-2 text-[13px] text-fg-muted">
          <Tags size={15} aria-hidden /> No trading, former or other names on file.
        </p>
      ) : (
        <ul className="flex flex-wrap gap-2">
          {registers.otherNames.map((n) => (
            <li key={n.id}>
              <GlassButton size="sm" onClick={() => onOpen({ kind: 'name', name: n })} aria-label={`Open ${OTHER_NAME_KIND_LABELS[n.kind]} ${n.name}`}>
                <span className="text-fg-muted">{OTHER_NAME_KIND_LABELS[n.kind]}</span>
                <span className="font-medium">{n.name}</span>
              </GlassButton>
            </li>
          ))}
        </ul>
      )}
    </GlassCard>
  )
}

