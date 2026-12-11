/**
 * Security → Overview, drawn: what needs attention said first, then the
 * database, the Mac's disk encryption (on a Mac only), the licence, backups,
 * the encryption key's recovery sheet, the vault and the audit log at a
 * glance; your own account and who can sign in;
 * and the sign-in history. Staff see the database, the licence, their own
 * account and their own sign-ins. Visual only (CLAUDE.md, State Separation;
 * 03_UI_Spec §7.1): everything it shows and does comes from useOverviewTab(),
 * and the container fills the two slots (the recovery sheet's actions and the
 * sign-in history). Owned by the analytics domain.
 */
import type { ReactNode } from 'react'
import { Database, FileKey2, HardDrive, KeyRound, Lock, LockKeyhole, RefreshCw, ScrollText, ShieldAlert, ShieldCheck, TriangleAlert, Users, type LucideIcon } from 'lucide-react'
import { SECURITY_TONE_WORDS, type SecurityTone } from '@shared/contracts/analytics'
import { GlassButton, GlassCard, GlassPanel, LoadProblem, Reference, Skeleton, Tooltip } from '@renderer/components/ui'
import { cx } from '@renderer/lib/cx'
import { formatCount, formatDateTime, plural } from '@renderer/lib/format'
import type { OverviewTabState } from './useOverviewTab'
import { idleWords, peopleSentence } from './words'

/** What the container draws inside the view. */
export interface OverviewTabSlots {
  /** Save as PDF and Print for the recovery sheet, shown to partners once the sheet has a fingerprint. */
  recoveryActions: ReactNode
  /** The sign-in history, under the cards once the overview is read. */
  signInHistory: ReactNode
}

export type OverviewTabViewProps = OverviewTabState & OverviewTabSlots

const TONE_DOT: Record<SecurityTone, string> = { ok: 'bg-success', attention: 'bg-warning', problem: 'bg-danger', off: 'bg-fg-subtle' }
const TONE_TEXT: Record<SecurityTone, string> = { ok: 'text-success', attention: 'text-warning', problem: 'text-danger', off: 'text-fg-muted' }

/**
 * The disk tile's badge when its tone is 'off': the main process gives that tone only when whether FileVault is on
 * couldn't be read (records/analytics/security.ts, P9.76e), so the tone's own words ('Not in use') would say it is off
 * (P9.76p, pass 361). The tone stays 'off', so an unread FileVault still asks for no look.
 */
const DISK_UNREAD_BADGE = 'Couldn’t be read'

function Tile({ icon: Icon, title, tone, text, badge, children, testId }: { icon: LucideIcon; title: string; tone: SecurityTone; text: string; badge?: string; children?: ReactNode; testId?: string }): JSX.Element {
  return (
    <GlassPanel as="section" padding="sm" aria-label={title} className="flex min-h-[9rem] flex-col" data-testid={testId}>
      <div className="flex items-center gap-2 text-[13px] font-medium text-fg-muted">
        <Icon size={15} aria-hidden />
        {title}
        <span className="ml-auto flex items-center gap-1.5">
          <span className={cx('h-2 w-2 rounded-full', TONE_DOT[tone])} aria-hidden />
          <span className={cx('text-[11px] font-medium', TONE_TEXT[tone])}>{badge ?? SECURITY_TONE_WORDS[tone]}</span>
        </span>
      </div>
      <p className="mt-2 flex-1 text-sm leading-5 text-fg">{text}</p>
      {children && (
        <div className="mt-3 flex flex-wrap items-center gap-2" data-print="hide">
          {children}
        </div>
      )}
    </GlassPanel>
  )
}

function Fact({ label, value, tone = 'neutral' }: { label: string; value: string; tone?: 'neutral' | 'danger' }): JSX.Element {
  return (
    <div className="flex flex-wrap justify-between gap-2 text-sm">
      <dt className="text-fg-muted">{label}</dt>
      <dd className={cx(tone === 'danger' ? 'font-medium text-danger' : 'text-fg')}>{value}</dd>
    </div>
  )
}

export function OverviewTabView({ manager, partner, read, links, recoveryActions, signInHistory }: OverviewTabViewProps): JSX.Element {
  if (read.state === 'error') return <LoadProblem title={read.title} error={read.error} onRetry={read.retry} retrying={read.retrying} />
  if (read.state === 'loading') {
    return (
      <div className="flex flex-col gap-4" aria-busy="true">
        <Skeleton className="h-6 w-2/3" />
        <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
          {[0, 1, 2, 3, 4, 5].map((i) => (
            <Skeleton key={i} className="h-36" />
          ))}
        </div>
      </div>
    )
  }

  const o = read.overview
  const Worst = o.worst === 'problem' ? TriangleAlert : o.worst === 'attention' ? ShieldAlert : ShieldCheck
  return (
    <div className="flex flex-col gap-[var(--gap-section)]">
      <div className="flex items-start justify-between gap-3">
        <p className="flex min-w-0 max-w-4xl flex-1 items-start gap-2 text-sm text-fg" data-testid="security-attention">
          <Worst size={16} className={cx('mt-0.5 shrink-0', TONE_TEXT[o.worst])} aria-hidden />
          <span>{o.attention}</span>
        </p>
        {/* The row doesn't wrap: a long sentence wraps beside the button, and the 32px button keeps to its
            first 20px line. */}
        <Tooltip content="Checks everything again" describe={false} className="-my-1.5 shrink-0">
          <GlassButton size="sm" variant="ghost" icon={RefreshCw} loading={read.checking} onClick={read.checkAgain} aria-label="Check again" iconOnly data-print="hide" />
        </Tooltip>
      </div>

      <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
        <Tile testId="security-database" icon={Database} title="Database" tone={o.database.tone} text={o.database.text}>
          {manager && (
            <GlassButton size="sm" onClick={links.openBackups}>
              Backups in Settings
            </GlassButton>
          )}
        </Tile>
        {/* The Mac's disk encryption (FileVault, P9.76f): the main process sends it on a Mac only, so off a Mac
            nothing is drawn here. Advice only: its words say where to look, and it offers no button. An unread FileVault
            ('off') is badged as unread, not as not in use (P9.76p). */}
        {o.disk && <Tile testId="security-disk" icon={Lock} title="Disk encryption" tone={o.disk.tone} text={o.disk.text} badge={o.disk.tone === 'off' ? DISK_UNREAD_BADGE : undefined} />}
        <Tile testId="security-licence" icon={KeyRound} title="Licence" tone={o.licence.tone} text={o.licence.text}>
          <GlassButton size="sm" onClick={links.openLicence}>
            Open Licence
          </GlassButton>
        </Tile>
        {o.backups && (
          <Tile testId="security-backups" icon={HardDrive} title="Backups" tone={o.backups.tone} text={o.backups.text}>
            <GlassButton size="sm" onClick={links.openBackups}>
              Backups in Settings
            </GlassButton>
          </Tile>
        )}
        {o.recovery && (
          <Tile testId="security-recovery" icon={FileKey2} title="Recovery sheet" tone={o.recovery.tone} text={o.recovery.text}>
            {o.recovery.fingerprint && (partner ? recoveryActions : <span className="text-xs text-fg-muted">A partner saves or prints it.</span>)}
          </Tile>
        )}
        {o.vault && (
          <Tile testId="security-vault" icon={LockKeyhole} title="Vault" tone={o.vault.tone} text={o.vault.text}>
            {partner && (
              <GlassButton size="sm" onClick={links.openVault}>
                Vault in Settings
              </GlassButton>
            )}
          </Tile>
        )}
        {o.audit && (
          <Tile testId="security-audit" icon={ScrollText} title="Audit log" tone={o.audit.tone} text={o.audit.text}>
            <GlassButton size="sm" onClick={links.openAuditLog}>
              Open the audit log
            </GlassButton>
          </Tile>
        )}
      </div>

      {o.audit?.report.head && (
        <p className="max-w-3xl text-xs text-fg-muted" data-testid="security-fingerprint">
          The audit log’s fingerprint is <Reference className="font-medium text-fg">{o.audit.report.head.fingerprint}</Reference> (entry {formatCount(o.audit.report.head.id)}, {formatDateTime(o.audit.report.head.at)}). Write it down somewhere away from this PC now and then: if the log were ever rewritten, the fingerprint you kept would no longer appear.
        </p>
      )}

      <div className="grid gap-[var(--gap-section)] xl:grid-cols-2">
        <GlassCard as="section" title="Your account" data-testid="security-you" actions={<GlassButton size="sm" variant="ghost" onClick={links.openAccount}>Your sign-in</GlassButton>}>
          <dl className="space-y-2">
            <Fact label="Your last sign-in before this one" value={o.you.lastSignIn ? formatDateTime(o.you.lastSignIn) : 'This is your first'} />
            <Fact label="Wrong passwords on your account, last 30 days" value={formatCount(o.you.failed30Days)} tone={o.you.failed30Days > 0 ? 'danger' : 'neutral'} />
          </dl>
          <p className="mt-3 text-xs text-fg-muted">
            The app {idleWords(o.you.idleMinutes)}{partner ? ' (a partner changes the practice’s time in People)' : ''}. If a sign-in below wasn’t you, change your password and tell a partner.
          </p>
        </GlassCard>

        {o.people && (
          <GlassCard as="section" title="Who can sign in" data-testid="security-people" actions={partner ? <GlassButton size="sm" variant="ghost" icon={Users} onClick={links.openPeople}>People</GlassButton> : undefined}>
            <p className="text-sm text-fg">{peopleSentence(o.people)}</p>
            <ul className="mt-2 space-y-1 text-sm text-fg-muted">
              {o.people.locked > 0 && <li className="font-medium text-warning">{plural(o.people.locked, 'account')} paused after wrong passwords.</li>}
              {o.people.temporaryPasswords > 0 && <li>{plural(o.people.temporaryPasswords, 'person', 'people')} still to choose their own password.</li>}
              {o.people.noPassword > 0 && <li>{plural(o.people.noPassword, 'person', 'people')} with no password yet, who can’t sign in.</li>}
              {o.people.accessOff > 0 && <li>{plural(o.people.accessOff, 'account')} with access switched off.</li>}
              {o.people.invites > 0 && <li>{plural(o.people.invites, 'invitation')} not used yet.</li>}
              <li>
                Sign-ins in the last 30 days: {formatCount(o.signIns.last30Days)}; failed attempts: {formatCount(o.signIns.failed30Days)}
                {o.signIns.lastFailedAt ? `, the last on ${formatDateTime(o.signIns.lastFailedAt)}` : ''}.
              </li>
            </ul>
          </GlassCard>
        )}
      </div>

      {signInHistory}
    </div>
  )
}
