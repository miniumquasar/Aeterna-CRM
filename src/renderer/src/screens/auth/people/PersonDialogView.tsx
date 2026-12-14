/**
 * One person, drawn for a partner: their details, role, sign-in (unlock,
 * access on or off, a temporary password, their second factor turned off)
 * and removal, with the reason and the way forward when it is refused. For
 * the partner themselves, only their details and the way to Your sign-in.
 * Visual only (CLAUDE.md, State Separation; 03_UI_Spec §7.1): the dialog's
 * frame takes the person and their body as given, and everything the body
 * shows and does comes from usePersonDialog(). Owned by the auth domain.
 */
import type { ReactNode } from 'react'
import { KeyRound, LockKeyholeOpen, Save, ShieldOff, ShieldX, Trash2, UserRound } from 'lucide-react'
import type { Person } from '@shared/contracts/auth'
import { ROLE_DESCRIPTIONS } from '@shared/domain/auth'
import { ROLE_LABELS, ROLES } from '@shared/domain/roles'
import { Avatar, Field, GlassButton, GlassModal, GlassPanel, Segmented, TextInput, Toggle } from '@renderer/components/ui'
import { formatDateTime, formatRelative } from '@renderer/lib/format'
import { PersonBadges, RoleBadge } from './people-ui'
import { ResetPasswordDialog } from './ResetPasswordDialog'
import type { PersonDetailsState, PersonDialogState } from './usePersonDialog'

const ROLE_OPTIONS = ROLES.map((r) => ({ value: r, label: ROLE_LABELS[r] }))
const SECOND_FACTOR_LINE = {
  on: 'On: signing in asks for a code from their authenticator app.',
  setting_up: 'Being set up: it asks for a code once they enter their first one from the app.'
} as const

function Section({ title, children }: { title: string; children: ReactNode }): JSX.Element {
  return (
    <section className="hairline border-t pt-4">
      <h3 className="mb-3 text-xs font-semibold uppercase tracking-[0.14em] text-fg-subtle">{title}</h3>
      {children}
    </section>
  )
}

export interface PersonDialogViewProps {
  /** The person shown; null while the dialog is closed. */
  person: Person | null
  onClose: () => void
  /** Their body (PersonBodyView), drawn while a person is shown. */
  children?: ReactNode
}

/** The dialog's frame: the person's name, username and role in its title. */
export function PersonDialogView({ person, onClose, children }: PersonDialogViewProps): JSX.Element {
  return (
    <GlassModal
      open={person !== null}
      onClose={onClose}
      size="md"
      title={person?.name ?? ''}
      description={person ? `${person.username} · ${ROLE_LABELS[person.role]}${person.isYou ? ' · you' : ''}` : undefined}
    >
      {children}
    </GlassModal>
  )
}

/** Inside the frame: who they are, their details and, for anyone but the partner themselves, role, signing in and removing. */
export function PersonBodyView(props: PersonDialogState): JSX.Element {
  const { person, lockAfter, removal } = props
  return (
    <div className="flex flex-col gap-5 pb-4 pt-1">
      <div className="flex items-center gap-3">
        <Avatar name={person.name} size="lg" decorative />
        <div className="min-w-0 flex-1 space-y-1.5">
          <div className="flex flex-wrap items-center gap-2">
            <RoleBadge role={person.role} size="md" />
            <PersonBadges person={person} />
          </div>
          <p className="text-xs text-fg-subtle">
            {person.lastSignInAt ? (
              <>
                Last signed in <span title={formatDateTime(person.lastSignInAt)}>{formatRelative(person.lastSignInAt)}</span>
              </>
            ) : (
              'Hasn’t signed in yet'
            )}
            {person.clients.assigned + person.clients.responsible > 0 &&
              ` · looks after ${person.clients.assigned} client${person.clients.assigned === 1 ? '' : 's'}${person.clients.responsible ? `, partner for ${person.clients.responsible}` : ''}`}
          </p>
        </div>
      </div>

      <DetailsFormView {...props.details} />

      {person.isYou ? (
        <GlassPanel tone="info" padding="sm" radius="lg" className="flex items-start gap-3">
          <UserRound size={17} aria-hidden className="mt-0.5 shrink-0 text-info" />
          <div className="min-w-0 text-[13px] text-fg-muted">
            <p>This is you. Another partner changes your role and access. Your password and idle sign-out are in Your sign-in.</p>
            <GlassButton size="sm" className="mt-2" onClick={props.openOwnSignIn}>
              Open Your sign-in
            </GlassButton>
          </div>
        </GlassPanel>
      ) : (
        <>
          <Section title="Role">
            <Segmented label={`${person.name}’s role`} value={person.role} onChange={props.chooseRole} options={ROLE_OPTIONS} fullWidth />
            <p className="mt-2 text-xs text-fg-subtle">{ROLE_DESCRIPTIONS[person.role]}.</p>
          </Section>

          <Section title="Signing in">
            <div className="flex flex-col gap-4">
              {person.locked && (
                <GlassPanel tone="warning" padding="sm" radius="lg" className="flex flex-wrap items-center justify-between gap-3">
                  <p className="min-w-0 flex-1 text-[13px] text-fg">
                    Locked after {lockAfter} wrong passwords in a row
                    {person.lockedAt ? `, ${formatRelative(person.lockedAt)}` : ''}.
                    {person.selfUnlocksAt ? ` It unlocks by itself at ${formatDateTime(person.selfUnlocksAt).split(', ')[1]}.` : ''}
                  </p>
                  <GlassButton size="sm" variant="primary" icon={LockKeyholeOpen} loading={props.unlocking} onClick={props.unlock}>
                    Unlock
                  </GlassButton>
                </GlassPanel>
              )}
              {!person.locked && person.failedSignIns > 0 && (
                <p className="text-[13px] text-fg-muted">
                  {person.failedSignIns} wrong password{person.failedSignIns === 1 ? '' : 's'} since their last good one.{' '}
                  <GlassButton variant="ghost" size="sm" onClick={props.unlock} loading={props.unlocking}>
                    Clear the count
                  </GlassButton>
                </p>
              )}
              <Toggle
                checked={person.active}
                onChange={props.chooseAccess}
                disabled={props.accessPending}
                label="Can sign in"
                description={person.active ? 'Turn off to stop them signing in, keeping all their records.' : 'Their access is off. Turn it on to let them sign in again.'}
              />
              <div className="flex flex-wrap items-center justify-between gap-3">
                <p className="min-w-0 flex-1 text-[13px] text-fg-muted">
                  {person.mustChangePassword ? 'They have a temporary password and choose their own at their next sign-in.' : 'Forgotten their password? Set a temporary one for them.'}
                </p>
                <GlassButton size="sm" icon={KeyRound} onClick={props.openReset}>
                  Set a temporary password
                </GlassButton>
              </div>
              {person.secondFactor !== 'off' && (
                <div className="flex flex-wrap items-center justify-between gap-3" data-testid="person-second-factor">
                  <p className="min-w-0 flex-1 text-[13px] text-fg-muted">
                    <span className="font-medium text-fg">Second factor</span> · {SECOND_FACTOR_LINE[person.secondFactor]}
                  </p>
                  <GlassButton size="sm" icon={ShieldX} loading={props.turningOffSecondFactor} onClick={props.turnOffSecondFactor}>
                    Turn off second factor
                  </GlassButton>
                </div>
              )}
            </div>
          </Section>

          <Section title="Removing">
            {removal && !removal.canRemove ? (
              <GlassPanel tone="warning" padding="sm" radius="lg" role="status">
                <p className="text-[13px] font-medium text-fg">{person.name} can’t be removed yet</p>
                {removal.links.length > 0 ? (
                  <ul className="mt-1 list-disc pl-5 text-[13px] text-fg-muted">
                    {removal.links.map((l) => (
                      <li key={l.label}>{l.label}</li>
                    ))}
                  </ul>
                ) : (
                  <p className="mt-1 text-[13px] text-fg-muted">{removal.reason}</p>
                )}
                {removal.links.length > 0 && <p className="mt-2 text-[13px] text-fg-muted">Move these to someone else first, or turn their access off: their records stay as they are.</p>}
                {person.active && (
                  <GlassButton size="sm" className="mt-3" icon={ShieldOff} onClick={() => props.chooseAccess(false)}>
                    Turn access off instead
                  </GlassButton>
                )}
              </GlassPanel>
            ) : (
              <div className="flex flex-wrap items-center justify-between gap-3">
                <p className="min-w-0 flex-1 text-[13px] text-fg-muted">Only for someone with no clients or past work in the practice.</p>
                <GlassButton size="sm" variant="danger" icon={Trash2} loading={props.removing} onClick={props.startRemove}>
                  Remove from the practice
                </GlassButton>
              </div>
            )}
          </Section>
          <ResetPasswordDialog person={person} open={props.resetOpen} onClose={props.closeReset} />
        </>
      )}
    </div>
  )
}

/** Their name and email, with Save while either differs from what is saved. */
function DetailsFormView({ name, setName, email, setEmail, errors, changed, saving, submit }: PersonDetailsState): JSX.Element {
  return (
    <form noValidate className="grid grid-cols-1 items-start gap-3 md:grid-cols-[1fr_1fr_auto]" onSubmit={submit}>
      <Field label="Name" error={errors.name}>
        <TextInput value={name} onChange={(e) => setName(e.target.value)} autoComplete="off" />
      </Field>
      <Field label="Email" optional error={errors.email}>
        <TextInput type="email" value={email} onChange={(e) => setEmail(e.target.value)} autoComplete="off" spellCheck={false} />
      </Field>
      <GlassButton type="submit" icon={Save} disabled={!changed} loading={saving} className="md:mt-[26px]">
        Save
      </GlassButton>
      {errors.form && (
        <p role="alert" className="text-sm text-danger md:col-span-3">
          {errors.form}
        </p>
      )}
    </form>
  )
}
