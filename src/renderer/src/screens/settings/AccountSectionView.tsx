/**
 * Settings → Your sign-in, drawn: who you are signed in as (with Open People
 * for a partner), Change your password, the second factor at sign-in
 * (TotpSetupView), When you step away, Touch ID on this Mac (only where the
 * hook offers it, a Mac whose macOS can ask; OD-133 (b)), and your recent
 * sign-ins. Visual only
 * (CLAUDE.md, State Separation; 03_UI_Spec §7.1): everything it shows and
 * does comes from useAccountSection(). Owned by the auth domain.
 */
import type { ReactNode } from 'react'
import { CircleAlert, CircleCheck, KeyRound, LockKeyhole, ShieldOff, Timer, UserX } from 'lucide-react'
import type { SignInOutcome } from '@shared/domain/auth'
import type { Role } from '@shared/domain/roles'
import { PasswordField } from '@renderer/components/session/PasswordField'
import { Avatar, Field, GlassBadge, GlassButton, Select, Toggle, type BadgeTone } from '@renderer/components/ui'
import { formatDateTime, formatRelative } from '@renderer/lib/format'
import { TotpSetupView } from '@renderer/screens/security/TotpSetupView'
import type { AccountIdleChoice, AccountPasswordForm, AccountSectionReady, AccountSignIn, AccountTouchId, AccountYou } from './useAccountSection'

const ROLE_TONE: Record<Role, BadgeTone> = { partner: 'accent', manager: 'info', staff: 'neutral' }

/** How each outcome looks in the list; its words come from the hook. */
const OUTCOME_LOOK: Record<SignInOutcome, { icon: typeof CircleCheck; tone: string }> = {
  success: { icon: CircleCheck, tone: 'text-success' },
  wrong_password: { icon: CircleAlert, tone: 'text-warning' },
  unknown_user: { icon: UserX, tone: 'text-warning' },
  locked: { icon: LockKeyhole, tone: 'text-danger' },
  access_off: { icon: ShieldOff, tone: 'text-danger' }
}

export function AccountSectionView({ you, password, totp, idle, touchId, signIns }: AccountSectionReady): JSX.Element {
  return (
    <div className="flex flex-col gap-6">
      <You {...you} />
      <ChangePassword {...password} />
      <TotpSetupView {...totp} />
      <IdleChoice {...idle} />
      {touchId && <TouchIdChoice {...touchId} />}
      <RecentSignIns events={signIns} />
    </div>
  )
}

function Block({ id, title, description, children }: { id: string; title: string; description?: string; children: ReactNode }): JSX.Element {
  return (
    <section aria-labelledby={id} className="hairline border-t pt-6 first:border-t-0 first:pt-0">
      <h3 id={id} className="font-display text-[15px] font-semibold text-fg">
        {title}
      </h3>
      {description && <p className="mb-4 mt-0.5 text-[13px] text-fg-muted">{description}</p>}
      {children}
    </section>
  )
}

function You({ name, username, email, role, roleLabel, passwordWords, whoChanges, openPeople }: AccountYou): JSX.Element {
  return (
    <section aria-label="You" className="flex flex-wrap items-center gap-4">
      <Avatar name={name} size="lg" decorative />
      <div className="min-w-0 flex-1">
        <p className="flex flex-wrap items-center gap-2">
          <span className="font-display text-lg font-semibold text-fg">{name}</span>
          <GlassBadge tone={ROLE_TONE[role]} size="sm">
            {roleLabel}
          </GlassBadge>
        </p>
        <p className="text-[13px] text-fg-muted">
          Signs in as <span className="font-medium text-fg">{username}</span>
          {email ? ` · ${email}` : ''}
        </p>
        <p className="text-xs text-fg-subtle">
          {passwordWords} {whoChanges}
        </p>
      </div>
      {openPeople && (
        <GlassButton size="sm" onClick={openPeople}>
          Open People
        </GlassButton>
      )}
    </section>
  )
}

function ChangePassword({ current, setCurrent, next, setNext, again, setAgain, context, nextHint, errors, submit, changing }: AccountPasswordForm): JSX.Element {
  return (
    <Block id="account-password" title="Change your password" description="Any other session of yours ends; this one carries on.">
      <form
        noValidate
        className="grid max-w-2xl grid-cols-1 gap-4 md:grid-cols-2"
        onSubmit={(e) => {
          e.preventDefault()
          submit()
        }}
      >
        <PasswordField label="Current password" value={current} onChange={setCurrent} autoComplete="current-password" error={errors.currentPassword} className="md:col-span-2 md:max-w-sm" testId="account-current-password" />
        <PasswordField label="New password" hint={nextHint} value={next} onChange={setNext} autoComplete="new-password" strength={context} error={errors.newPassword} testId="account-new-password" />
        <PasswordField label="New password again" hint="To be sure it’s what you meant." value={again} onChange={setAgain} autoComplete="new-password" error={errors.again} testId="account-new-password-again" />
        {errors.form && (
          <p role="alert" className="flex items-start gap-2 text-sm text-danger md:col-span-2">
            <CircleAlert size={16} aria-hidden className="mt-0.5 shrink-0" />
            {errors.form}
          </p>
        )}
        <div className="md:col-span-2">
          <GlassButton type="submit" variant="primary" icon={KeyRound} loading={changing}>
            Change password
          </GlassButton>
        </div>
      </form>
    </Block>
  )
}

function IdleChoice({ value, options, choose, saving, whoSets }: AccountIdleChoice): JSX.Element {
  return (
    <Block id="account-idle" title="When you step away" description="AETERNA CRM signs you out after a while without use, with a minute’s warning first. You can choose a shorter time than the practice’s.">
      <Field label="Sign me out after" className="max-w-sm">
        <Select value={value} onChange={choose} options={options} disabled={saving} />
      </Field>
      <p className="mt-2 flex items-center gap-1.5 text-xs text-fg-subtle">
        <Timer size={13} aria-hidden />
        {whoSets}
      </p>
    </Block>
  )
}

function TouchIdChoice({ on, choose, saving }: AccountTouchId): JSX.Element {
  return (
    <Block id="account-touch-id" title="Touch ID on this Mac" description="Only after you’re signed out for being away, and only for you, on this Mac. Your first sign-in always uses your password, and your password always works instead.">
      <Toggle
        checked={on}
        onChange={choose}
        disabled={saving}
        label="Sign me back in with Touch ID"
        description="Turning it on asks for your password first. Changes that need your password still ask for it."
        className="max-w-2xl"
      />
    </Block>
  )
}

function RecentSignIns({ events }: { events: AccountSignIn[] }): JSX.Element {
  return (
    <Block id="account-history" title="Your recent sign-ins" description="If one of these wasn’t you, change your password and tell a partner.">
      {events.length === 0 ? (
        <p className="text-[13px] text-fg-muted">No sign-ins recorded yet.</p>
      ) : (
        <ul className="glass-sunken hairline divide-y rounded-2xl">
          {events.map((e) => {
            const look = OUTCOME_LOOK[e.outcome]
            const Icon = look.icon
            return (
              <li key={e.id} className="flex items-start gap-3 px-4 py-2.5">
                <Icon size={16} aria-hidden className={`mt-0.5 shrink-0 ${look.tone}`} />
                <div className="min-w-0 flex-1">
                  <p className="text-[13px] font-medium text-fg">{e.label}</p>
                  {e.note && <p className="text-xs text-fg-muted first-letter:uppercase">{e.note}</p>}
                </div>
                <span className="shrink-0 text-xs text-fg-subtle" title={formatDateTime(e.at)}>
                  {formatRelative(e.at)}
                </span>
              </li>
            )
          })}
        </ul>
      )}
    </Block>
  )
}
