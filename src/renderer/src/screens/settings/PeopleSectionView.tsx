/**
 * Settings → People, drawn: everyone who can sign in, with their role and
 * how their sign-in stands, and a line for any account locked; the
 * invitations waiting, each with New code and Cancel; how the practice signs
 * people out and what wrong passwords do; and the person, invitation and
 * new-code dialogs while open. Visual only (CLAUDE.md, State Separation;
 * 03_UI_Spec §7.1): everything it shows and does comes from
 * usePeopleSection(). Owned by the auth domain.
 */
import { CalendarClock, LockKeyhole, RefreshCw, Timer, UserPlus, Users, X } from 'lucide-react'
import type { PendingInvite, Person } from '@shared/contracts/auth'
import { IDLE_CHOICES, SELF_UNLOCK_MINUTES, idleLabel } from '@shared/domain/auth'
import { instantToLondonDate } from '@shared/domain/dates'
import { Avatar, EmptyState, Field, GlassBadge, GlassButton, GlassTable, Select, type Column } from '@renderer/components/ui'
import { formatDate, formatDateTime, formatRelative, plural } from '@renderer/lib/format'
import { InviteCodeDialog, InviteDialog } from '@renderer/screens/auth/people/InviteDialog'
import { PersonBadges, RoleBadge } from '@renderer/screens/auth/people/people-ui'
import { PersonDialog } from '@renderer/screens/auth/people/PersonDialog'
import type { PeopleSectionReady } from './usePeopleSection'

const ROLE_ORDER = { partner: 0, manager: 1, staff: 2 } as const

const COLUMNS: readonly Column<Person>[] = [
  {
    id: 'name',
    header: 'Person',
    sortValue: (p) => p.name,
    cell: (p) => (
      <span className="flex min-w-0 items-center gap-3">
        <Avatar name={p.name} size="sm" decorative />
        <span className="min-w-0">
          <span className="flex items-center gap-2">
            <span className="truncate font-medium text-fg">{p.name}</span>
            {p.isYou && (
              <GlassBadge tone="accent" size="sm">
                You
              </GlassBadge>
            )}
          </span>
          <span className="block truncate text-xs text-fg-subtle">{p.username}</span>
        </span>
      </span>
    )
  },
  { id: 'role', header: 'Role', sortValue: (p) => ROLE_ORDER[p.role], cell: (p) => <RoleBadge role={p.role} />, width: '8rem' },
  { id: 'status', header: 'Sign-in', cell: (p) => <PersonBadges person={p} /> },
  {
    id: 'clients',
    header: 'Clients',
    align: 'end',
    hideBelow: 'lg',
    width: '6rem',
    sortValue: (p) => p.clients.assigned,
    cell: (p) => (p.clients.assigned ? p.clients.assigned.toLocaleString('en-GB') : <span className="text-fg-subtle">None</span>)
  },
  {
    id: 'last',
    header: 'Last signed in',
    hideBelow: 'md',
    width: '10rem',
    sortValue: (p) => p.lastSignInAt ?? '',
    cell: (p) => (p.lastSignInAt ? <span title={formatDateTime(p.lastSignInAt)}>{formatRelative(p.lastSignInAt)}</span> : <span className="text-fg-subtle">Not yet</span>)
  }
]

const IDLE_OPTIONS = IDLE_CHOICES.map((m) => ({ value: String(m), label: idleLabel(m) }))

export type PeopleSectionViewProps = Omit<PeopleSectionReady, 'state'>

export function PeopleSectionView(props: PeopleSectionViewProps): JSX.Element {
  const { everyone, signedIn, locked, invites, firmName, lockAfter, open, inviting, renewed } = props
  return (
    <div className="flex flex-col gap-8">
      <section aria-labelledby="people-heading">
        <div className="mb-3 flex flex-wrap items-center justify-between gap-3">
          <h3 id="people-heading" className="sr-only">
            Everyone who can sign in
          </h3>
          <p className="text-sm text-fg-muted">
            <span className="font-medium text-fg">{plural(everyone.length, 'person', 'people')}</span>
            {signedIn ? ` · ${signedIn} signed in now` : ''}
            {invites.length ? ` · ${plural(invites.length, 'invitation')} waiting` : ''}
          </p>
          <GlassButton variant="primary" icon={UserPlus} onClick={props.openInvite} data-testid="people-invite">
            Invite someone
          </GlassButton>
        </div>
        {locked.length > 0 && (
          <p role="status" className="mb-3 flex items-center gap-2 rounded-xl bg-warning/10 px-3 py-2 text-[13px] text-fg">
            <LockKeyhole size={15} aria-hidden className="shrink-0 text-warning" />
            {locked.length === 1 ? `${locked[0].name}’s account is locked.` : `${locked.length} accounts are locked.`} Open {locked.length === 1 ? 'it' : 'one'} to unlock.
          </p>
        )}
        <GlassTable caption="People" columns={COLUMNS} rows={everyone} rowKey={(p) => p.id} onRowClick={props.openPerson} rowLabel={(p) => `Open ${p.name}`} initialSort={null} />
        {everyone.length === 1 && (
          <div className="mt-4">
            <EmptyState
              size="sm"
              icon={Users}
              title="It’s just you so far"
              body="Invite the rest of the practice. Each person gets a code to set up their own username and password on this PC."
              action={
                <GlassButton icon={UserPlus} onClick={props.openInvite}>
                  Invite someone
                </GlassButton>
              }
            />
          </div>
        )}
      </section>

      {invites.length > 0 && <Invitations invites={invites} renewingId={props.renewingId} onRenew={props.renewInvite} onCancel={props.cancelInvite} />}

      <IdlePolicy practiceMinutes={props.practiceMinutes} lockAfter={lockAfter} onChoose={props.chooseIdle} saving={props.savingIdle} />

      <PersonDialog person={open} onClose={props.closePerson} lockAfter={lockAfter} />
      <InviteDialog open={inviting} onClose={props.closeInvite} firmName={firmName} />
      <InviteCodeDialog created={renewed} firmName={firmName} onClose={props.closeRenewed} />
    </div>
  )
}

interface InvitationsProps {
  invites: PendingInvite[]
  renewingId: number | null
  onRenew: (invite: PendingInvite) => void
  onCancel: (invite: PendingInvite) => void
}

function Invitations({ invites, renewingId, onRenew, onCancel }: InvitationsProps): JSX.Element {
  return (
    <section aria-labelledby="invites-heading">
      <h3 id="invites-heading" className="font-display text-[15px] font-semibold text-fg">
        Invitations waiting
      </h3>
      <p className="mb-3 text-[13px] text-fg-muted">Each code works once. If one is lost, make a new code; the old one stops working.</p>
      <ul className="glass hairline divide-y rounded-2xl">
        {invites.map((inv) => (
          <li key={inv.id} className="flex flex-wrap items-center gap-3 px-4 py-3">
            <Avatar name={inv.name} size="sm" decorative />
            <div className="min-w-0 flex-1">
              <p className="flex flex-wrap items-center gap-2 text-sm">
                <span className="font-medium text-fg">{inv.name}</span>
                <RoleBadge role={inv.role} />
                {inv.expired ? (
                  <GlassBadge tone="warning" size="sm" icon={CalendarClock}>
                    Expired {formatDate(instantToLondonDate(inv.expiresAt))}
                  </GlassBadge>
                ) : (
                  <GlassBadge tone="neutral" size="sm" icon={CalendarClock}>
                    Until {formatDate(instantToLondonDate(inv.expiresAt))}
                  </GlassBadge>
                )}
              </p>
              <p className="truncate text-xs text-fg-subtle">
                {[inv.email, inv.invitedBy ? `invited by ${inv.invitedBy}` : null, `on ${formatDate(instantToLondonDate(inv.createdAt))}`].filter(Boolean).join(' · ')}
              </p>
            </div>
            <div className="flex gap-1.5">
              <GlassButton size="sm" icon={RefreshCw} loading={renewingId === inv.id} onClick={() => onRenew(inv)} aria-label={`Make a new code for ${inv.name}`}>
                New code
              </GlassButton>
              <GlassButton size="sm" variant="ghost" icon={X} aria-label={`Cancel ${inv.name}’s invitation`} onClick={() => onCancel(inv)}>
                Cancel
              </GlassButton>
            </div>
          </li>
        ))}
      </ul>
    </section>
  )
}

interface IdlePolicyProps {
  practiceMinutes: number
  lockAfter: number
  onChoose: (value: string) => void
  saving: boolean
}

function IdlePolicy({ practiceMinutes, lockAfter, onChoose, saving }: IdlePolicyProps): JSX.Element {
  return (
    <section aria-labelledby="signing-in-heading">
      <h3 id="signing-in-heading" className="mb-3 font-display text-[15px] font-semibold text-fg">
        Keeping sign-ins safe
      </h3>
      <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
        <div className="glass-sunken flex flex-col gap-3 rounded-2xl p-4">
          <p className="flex items-center gap-2 text-sm font-medium text-fg">
            <Timer size={16} aria-hidden className="text-accent-text" />
            Signing out when nobody is using it
          </p>
          <Field label="Sign everyone out after" hint="With a minute’s warning first. People can choose a shorter time for themselves in Your sign-in.">
            <Select value={String(practiceMinutes)} onChange={onChoose} options={IDLE_OPTIONS} disabled={saving} />
          </Field>
        </div>
        <div className="glass-sunken flex flex-col gap-2 rounded-2xl p-4">
          <p className="flex items-center gap-2 text-sm font-medium text-fg">
            <LockKeyhole size={16} aria-hidden className="text-accent-text" />
            Wrong passwords
          </p>
          <p className="text-[13px] text-fg-muted">
            After {lockAfter} wrong passwords in a row, an account locks until a partner unlocks it here. If the only partner is locked out, the lock lifts by itself after {SELF_UNLOCK_MINUTES} minutes.
          </p>
          <p className="text-[13px] text-fg-muted">Someone who has forgotten their password gets a temporary one from a partner, and chooses their own when they sign in.</p>
        </div>
      </div>
    </section>
  )
}
