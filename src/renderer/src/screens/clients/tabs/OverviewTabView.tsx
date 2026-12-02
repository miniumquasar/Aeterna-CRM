/**
 * The client file's Overview, drawn: the assistant's briefing (when the
 * assistant is available), then the client at a glance — services and fees,
 * the key dates, the people to speak to, registrations and the notes — each
 * with a way to change it. Visual only (CLAUDE.md, State Separation;
 * 03_UI_Spec §7.1): OverviewTabView draws what useOverviewTab() returns and
 * ClientOverviewView what useClientOverview() returns, and the container
 * fills the slots (the briefing, the cards once the client is read, and the
 * dialog open). Owned by the clients domain.
 */
import type { ReactNode } from 'react'
import { BadgePoundSterling, CalendarDays, ClipboardList, Landmark, Mail, Phone, Plus, StickyNote, Star, Users } from 'lucide-react'
import { companyStatusLabel } from '@shared/domain/client-status'
import {
  CONTACT_ROLE_LABELS,
  PAYROLL_STATUS_LABELS,
  SA_STATUS_LABELS,
  SERVICE_FEE_PER,
  VAT_SCHEME_LABELS,
  VAT_STAGGER_LABELS,
  formatYearEnd,
  hasCompanyRecord,
  isPerson
} from '@shared/domain/clients'
import { formatUtr, formatVatNumber } from '@shared/domain/references'
import { Amount, GlassBadge, GlassButton, GlassCard, Loading, Reference, Skeleton } from '@renderer/components/ui'
import { WriteButton } from '@renderer/components/licence/WriteButton'
import { formatDate, formatDateTime, plural } from '@renderer/lib/format'
import { ClientProblem, Facts, QuietEmpty, type Fact } from '../kit/ui'
import type { ClientOverviewState, OverviewTabState } from './useOverviewTab'

/** What the container draws inside the tab. */
export interface OverviewTabSlots {
  /** The assistant's briefing on the client, above everything else. */
  briefing: ReactNode
  /** The cards, drawn by ClientOverviewView once the client is read. */
  overview: ReactNode
}

export type OverviewTabViewProps = OverviewTabState & OverviewTabSlots

export function OverviewTabView({ read, briefing, overview }: OverviewTabViewProps): JSX.Element {
  return (
    <div className="flex flex-col gap-[var(--gap-section)]">
      {briefing}
      {read.state === 'ready' ? (
        overview
      ) : read.state === 'error' ? (
        <ClientProblem error={read.error} onRetry={read.retry} retrying={read.retrying} what="The overview" />
      ) : (
        <Loading label="Loading the overview…" />
      )}
    </div>
  )
}

/** What the container draws inside the cards. */
export interface ClientOverviewSlots {
  /** The service, client or contact dialog while one is open. */
  dialogs?: ReactNode
}

export type ClientOverviewViewProps = ClientOverviewState & ClientOverviewSlots

export function ClientOverviewView(props: ClientOverviewViewProps): JSX.Element {
  const { client: c, nextYearEndOn, servicesRead, fees, contactsRead, contacts, registers: reg, dialogs } = props
  const { running, ended, yearlyPence: yearly, unpriced } = fees
  const { primary, others } = contacts

  const dates: Fact[] = [
    ...(c.type !== 'individual' || c.yearEnd ? [{ label: 'Year end', value: c.yearEnd && nextYearEndOn ? `${formatYearEnd(c.yearEnd, true)} · next ${formatDate(nextYearEndOn)}` : null, empty: 'Not set' }] : []),
    ...(hasCompanyRecord(c.type) || c.incorporationDate ? [{ label: 'Incorporated', value: c.incorporationDate ? formatDate(c.incorporationDate) : null, empty: 'Not set' }] : []),
    ...(isPerson(c.type) || c.dateOfBirth ? [{ label: 'Date of birth', value: c.dateOfBirth ? formatDate(c.dateOfBirth) : null, empty: 'Not set' }] : []),
    { label: 'Engagement letter', value: c.engagementLetterOn ? `Signed ${formatDate(c.engagementLetterOn)}` : null, empty: 'None on file' },
    { label: 'On file since', value: formatDate(c.createdAt.slice(0, 10)) },
    ...(c.relationshipEndedOn ? [{ label: 'Relationship ended', value: formatDate(c.relationshipEndedOn) }] : []),
    // "by" stays with the name, which moves to a line of its own rather than breaking, and wraps only when
    // it is longer than the column.
    { label: 'Last changed', value: c.updatedBy ? <>{formatDateTime(c.updatedAt)} <span className="inline-block max-w-full">by {c.updatedBy}</span></> : formatDateTime(c.updatedAt) }
  ]

  const registrations: Fact[] = [
    ...(hasCompanyRecord(c.type) || c.companyNumber
      ? [
          {
            label: 'Companies House',
            value: c.companyNumber ? (
              <span>
                <Reference>{c.companyNumber}</Reference>
                {c.companyStatus && <span className="text-fg-muted"> · {companyStatusLabel(c.companyStatus)}</span>}
              </span>
            ) : null,
            empty: 'No company number'
          }
        ]
      : []),
    {
      label: 'VAT',
      value: c.vatNumber ? (
        <span>
          <Reference>{formatVatNumber(c.vatNumber)}</Reference>
          <span className="block text-[13px] text-fg-muted">
            {[c.vatStagger ? VAT_STAGGER_LABELS[c.vatStagger] : null, c.vatScheme ? VAT_SCHEME_LABELS[c.vatScheme] : null, c.mtdVat ? 'Making Tax Digital' : null].filter(Boolean).join(' · ') || 'Periods not set'}
          </span>
        </span>
      ) : null,
      empty: 'Not registered'
    },
    {
      label: 'PAYE',
      value: reg ? (
        reg.payroll.length ? (
          <span>
            {reg.payroll.map((s) => (
              <span key={s.id} className="block">
                <Reference>{s.payeReference}</Reference> <span className="text-[13px] text-fg-muted">· {PAYROLL_STATUS_LABELS[s.status]}</span>
              </span>
            ))}
          </span>
        ) : c.payeRef ? (
          <Reference>{c.payeRef}</Reference>
        ) : null
      ) : (
        <Skeleton width="7rem" />
      ),
      empty: 'No scheme'
    },
    {
      label: 'Workplace pension',
      value: reg ? (reg.pensions.length ? reg.pensions.map((p) => `${p.provider ?? 'Provider not set'}${p.dutiesStartDate ? `, duties from ${formatDate(p.dutiesStartDate)}` : ''}`).join('; ') : null) : <Skeleton width="8rem" />,
      empty: 'None on file'
    },
    {
      label: 'Self Assessment',
      value: reg ? (
        reg.sa ? (
          <span>
            {SA_STATUS_LABELS[reg.sa.status]}
            {reg.sa.utr && (
              <span className="text-fg-muted">
                {' '}
                · <Reference>{formatUtr(reg.sa.utr)}</Reference>
              </span>
            )}
          </span>
        ) : c.utr && isPerson(c.type) ? (
          <span>
            UTR <Reference>{formatUtr(c.utr)}</Reference>
          </span>
        ) : null
      ) : (
        <Skeleton width="6rem" />
      ),
      empty: 'Not registered'
    },
    ...(c.ctUtr || hasCompanyRecord(c.type) ? [{ label: 'Corporation Tax', value: c.ctUtr ? <Reference>{formatUtr(c.ctUtr)}</Reference> : null, empty: 'No UTR' }] : [])
  ]

  return (
    <div className="grid grid-cols-1 gap-[var(--gap-section)] lg:grid-cols-2">
      <GlassCard
        title="Services and fees"
        subtitle={running.length ? `${plural(running.length, 'service')} running` : undefined}
        actions={
          <WriteButton size="sm" icon={Plus} onClick={() => props.openService('new')}>
            Add a service
          </WriteButton>
        }
        footer={
          running.length > 0 ? (
            <div className="flex items-baseline justify-between text-sm">
              <span className="text-fg-muted">Fees over a year{unpriced ? ` (${plural(unpriced, 'service')} without a fee)` : ''}</span>
              <Amount pence={yearly} className="text-base font-semibold text-fg" />
            </div>
          ) : undefined
        }
      >
        {servicesRead.state === 'loading' ? (
          <Skeleton lines={3} />
        ) : servicesRead.state === 'error' ? (
          <ClientProblem size="sm" error={servicesRead.error} onRetry={servicesRead.retry} what="The services" />
        ) : running.length === 0 && ended.length === 0 ? (
          <QuietEmpty icon={BadgePoundSterling} title="No services yet" body="Add what the practice does for this client, with the fees. Deadlines and expected billing follow them." />
        ) : (
          <ul className="hairline -my-1 divide-y">
            {[...running, ...ended].map((s) => (
              <li key={s.id}>
                <button type="button" onClick={() => props.openService(s)} className="flex w-full items-center justify-between gap-4 rounded-lg px-2 py-2 text-left text-sm hover:bg-fg/[0.04] focus-visible:outline focus-visible:outline-2 focus-visible:outline-focus">
                  <span className="min-w-0">
                    <span className="flex items-center gap-2">
                      <span className="truncate font-medium text-fg">{s.label}</span>
                      {!s.active && <GlassBadge size="sm">Ended</GlassBadge>}
                    </span>
                    {s.notes && <span className="block truncate text-xs text-fg-muted">{s.notes}</span>}
                  </span>
                  <span className="shrink-0 text-right">
                    {s.feePence === null ? <span className="text-fg-subtle">No fee</span> : <Amount pence={s.feePence} />}
                    {s.feePence !== null && <span className="block text-xs text-fg-muted">{SERVICE_FEE_PER[s.frequency]}</span>}
                  </span>
                </button>
              </li>
            ))}
          </ul>
        )}
      </GlassCard>

      <GlassCard title="Key dates" actions={<WriteButton size="sm" variant="ghost" icon={CalendarDays} onClick={props.edit}>Change</WriteButton>}>
        <Facts items={dates} />
      </GlassCard>

      <GlassCard
        title="Contacts"
        subtitle={contacts.count ? plural(contacts.count, 'person', 'people') : undefined}
        actions={
          <GlassButton size="sm" variant="ghost" icon={Users} onClick={props.openContacts}>
            All contacts
          </GlassButton>
        }
      >
        {contactsRead.state === 'loading' ? (
          <Skeleton lines={2} />
        ) : contactsRead.state === 'error' ? (
          <ClientProblem size="sm" error={contactsRead.error} onRetry={contactsRead.retry} what="The contacts" />
        ) : !primary ? (
          <QuietEmpty
            icon={Users}
            title="No contacts yet"
            body={isPerson(c.type) ? 'Add anyone else the practice deals with for them: a spouse, an adviser, a bookkeeper.' : 'Add the directors, the people with significant control, and whoever you speak to.'}
            action={
              <WriteButton size="sm" onClick={props.addContact}>
                Add a contact
              </WriteButton>
            }
          />
        ) : (
          <div className="flex flex-col gap-2 text-sm">
            <span className="flex items-center gap-2">
              <span className="font-medium text-fg">{primary.name}</span>
              <span className="text-fg-muted">{primary.position ?? CONTACT_ROLE_LABELS[primary.role]}</span>
              {primary.isPrimary && (
                <GlassBadge size="sm" tone="accent" icon={Star}>
                  Primary
                </GlassBadge>
              )}
            </span>
            {(primary.email || c.email) && (
              <span className="flex items-center gap-2 text-fg-muted">
                <Mail size={14} aria-hidden /> {primary.email ?? c.email}
              </span>
            )}
            {(primary.phone || primary.mobile || c.phone) && (
              <span className="flex items-center gap-2 text-fg-muted">
                <Phone size={14} aria-hidden /> {primary.phone ?? primary.mobile ?? c.phone}
              </span>
            )}
            {others > 0 && <span className="text-[13px] text-fg-muted">and {plural(others, 'other')}</span>}
          </div>
        )}
      </GlassCard>

      <GlassCard
        title="Registrations"
        actions={
          <GlassButton size="sm" variant="ghost" icon={Landmark} onClick={props.openRegisters}>
            Registers
          </GlassButton>
        }
      >
        <Facts items={registrations} />
      </GlassCard>

      {c.notes ? (
        <GlassCard title="Notes" className="lg:col-span-2" actions={<WriteButton size="sm" variant="ghost" icon={StickyNote} onClick={props.edit}>Edit</WriteButton>}>
          <p className="whitespace-pre-line text-sm leading-6 text-fg">{c.notes}</p>
        </GlassCard>
      ) : (
        <p className="flex items-center gap-2 text-[13px] text-fg-muted lg:col-span-2">
          <ClipboardList size={15} aria-hidden />
          Anything the practice should remember about {c.name} goes in its notes.
          <WriteButton size="sm" variant="ghost" onClick={props.edit}>
            Add notes
          </WriteButton>
        </p>
      )}

      {dialogs}
    </div>
  )
}
