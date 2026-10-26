/**
 * Where the licence stands, for the Licence screen and Settings → Licence:
 * the big validity date with the days left, whose licence it is, and the
 * notices that apply now (only those): the reminder, the grace, read-only,
 * a clock set back, a licence waiting to start, a copy that can't check
 * keys yet, a copy run from source.
 */
import type { ReactNode } from 'react'
import { CalendarClock, Clock3, Code2, Hourglass, KeyRound, Lock, ShieldAlert, ShieldQuestion, type LucideIcon } from 'lucide-react'
import { dayCount, type LicenceStatus } from '@shared/contracts/licence'
import { formatCivilDate } from '@shared/domain/dates'
import { cx } from '../../lib/cx'
import { GlassBadge, GlassPanel, ProgressRing, type Tone } from '../ui'
import { ICON_TILE_TONE } from '../ui/tones'
import { PRICE, SUPPORT, headlineFor } from './words'

const date = (d: string | null | undefined): string => formatCivilDate(d)

export interface LicenceSummaryProps {
  status: LicenceStatus
  /** The firm's own name (Settings → Firm details), shown while no key names the firm. */
  firmName?: string | null
  /** Smaller, for Settings → Licence. */
  compact?: boolean
}

/** The big date, the days left and whose licence it is. */
export function LicenceSummary({ status: s, firmName, compact = false }: LicenceSummaryProps): JSX.Element {
  const h = headlineFor(s)
  const holder = s.licensedTo
  return (
    <GlassPanel
      as="section"
      aria-label="The licence"
      padding={compact ? 'md' : 'lg'}
      tone={compact ? 'sunken' : 'default'}
      specular={!compact}
      radius={compact ? 'lg' : '2xl'}
      data-testid="licence-summary"
      data-state={s.state}
    >
      <div className="flex flex-wrap items-center justify-between gap-6">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-2">
            <p className="text-[11px] font-semibold uppercase tracking-[0.16em] text-fg-muted">{h.label}</p>
            <GlassBadge tone={h.badge.tone} dot size="sm">
              {h.badge.label}
            </GlassBadge>
          </div>
          <p className={cx('mt-1.5 font-display font-semibold tabular-nums tracking-[-0.02em] text-fg', compact ? 'text-[28px] leading-9' : 'text-[44px] leading-[1.1]')} data-testid="licence-valid-until">
            {h.date}
          </p>
          <p className="mt-2 text-sm leading-6 text-fg-muted">{h.detail}</p>
          <p className="mt-3 text-[13px] leading-5 text-fg">
            {holder ? (
              <>
                <span className="text-fg-muted">Licensed to </span>
                <span className="font-semibold" data-testid="licence-holder">
                  {holder}
                </span>
              </>
            ) : firmName ? (
              <>
                <span className="text-fg-muted">For </span>
                <span className="font-semibold">{firmName}</span>
                <span className="text-fg-muted"> · no licence key entered yet</span>
              </>
            ) : (
              <span className="text-fg-muted">No licence key entered yet</span>
            )}
          </p>
        </div>
        {h.ring && (
          <div className="flex shrink-0 flex-col items-center gap-1.5">
            <div className="relative">
              <ProgressRing value={h.ring.value} max={h.ring.max} tone={h.ring.tone} size={compact ? 76 : 104} thickness={compact ? 6 : 8} label={`${dayCount(s.daysRemaining)} left of ${dayCount(s.periodDays)}`} />
              <span className="pointer-events-none absolute inset-0 flex flex-col items-center justify-center" aria-hidden>
                <span className={cx('font-display font-semibold tabular-nums leading-none text-fg', compact ? 'text-xl' : 'text-[28px]')}>{s.daysRemaining.toLocaleString('en-GB')}</span>
                <span className="mt-1 text-[11px] text-fg-muted">{s.daysRemaining === 1 ? 'day left' : 'days left'}</span>
              </span>
            </div>
          </div>
        )}
      </div>
    </GlassPanel>
  )
}

interface NoticeProps {
  icon: LucideIcon
  tone: Tone
  title: string
  children: ReactNode
  id: string
}

function Notice({ icon: Icon, tone, title, children, id }: NoticeProps): JSX.Element {
  const glassTone = tone === 'neutral' ? 'default' : tone
  return (
    <GlassPanel as="section" tone={glassTone} padding="sm" aria-labelledby={`licence-notice-${id}`} data-notice={id}>
      <div className="flex items-start gap-3">
        <span className={cx('flex h-9 w-9 shrink-0 items-center justify-center rounded-xl', ICON_TILE_TONE[tone])} aria-hidden>
          <Icon size={17} strokeWidth={1.8} />
        </span>
        <div className="min-w-0 pt-0.5">
          <h3 id={`licence-notice-${id}`} className="text-sm font-semibold leading-5 text-fg">
            {title}
          </h3>
          <div className="mt-0.5 text-[13px] leading-5 text-fg-muted">{children}</div>
        </div>
      </div>
    </GlassPanel>
  )
}

/** The notices that apply now; nothing when none does. */
export function LicenceNotices({ status: s, machineCode }: { status: LicenceStatus; machineCode?: string | null }): JSX.Element | null {
  const notices: JSX.Element[] = []
  if (s.state === 'grace') {
    notices.push(
      <Notice key="grace" id="grace" icon={Hourglass} tone="danger" title={`The licence ended on ${date(s.validUntil)}: ${dayCount(s.daysRemaining)} of grace left`}>
        Everything keeps working until {date(s.graceEndsOn)}. After that AETERNA CRM becomes read-only until a renewal key is entered. Renew with Bitopi on {SUPPORT}.
      </Notice>
    )
  } else if (s.readOnly) {
    notices.push(
      <Notice key="read-only" id="read-only" icon={Lock} tone="info" title="AETERNA CRM is read-only">
        {s.state === 'trial_expired' ? 'The free trial has ended.' : `The licence ended on ${date(s.validUntil)} and its grace on ${date(s.graceEndsOn)}.`} Everything can still be
        viewed, searched, printed and exported. Enter a licence key to make changes again; a licence is {PRICE} from Bitopi ({SUPPORT}).
      </Notice>
    )
  } else if (s.remind && s.state === 'licensed') {
    notices.push(
      <Notice key="reminder" id="reminder" icon={CalendarClock} tone="warning" title={`The licence ends in ${dayCount(s.daysRemaining)}`}>
        It runs until {date(s.validUntil)}. Renew with Bitopi on {SUPPORT}: the new year starts the day after this one ends, so renewing early loses nothing.
      </Notice>
    )
  } else if (s.remind && s.state === 'trial' && !s.pendingFrom) {
    notices.push(
      <Notice key="reminder" id="reminder" icon={CalendarClock} tone="warning" title={`The free trial ends in ${dayCount(s.daysRemaining)}`}>
        It runs until {date(s.validUntil)}. A licence is {PRICE} for the whole firm, on every PC: contact Bitopi on {SUPPORT}, and enter the key they send.
      </Notice>
    )
  }
  if (s.pendingFrom) {
    notices.push(
      <Notice key="pending" id="pending" icon={KeyRound} tone="info" title={`A licence entered here starts on ${date(s.pendingFrom)}`}>
        {s.state === 'trial' ? 'The free trial carries on until then, so no time is lost.' : 'Its days follow on from the period before it.'}
      </Notice>
    )
  }
  if (s.clockWarning) {
    notices.push(
      <Notice key="clock" id="clock" icon={Clock3} tone="warning" title="This PC’s clock is behind a date AETERNA CRM has already seen">
        Days are counted from {date(s.today)}, so setting the clock back adds nothing. Set the right date and time in Windows. If the clock had run ahead by mistake, ask Bitopi for a
        clock reset key{machineCode ? `, giving this PC’s machine code, ${machineCode}` : ''}.
      </Notice>
    )
  }
  if (s.trialForfeited) {
    notices.push(
      <Notice key="forfeited" id="forfeited" icon={ShieldAlert} tone="warning" title="The free trial no longer counts on this PC">
        The licence records on this PC were changed outside AETERNA CRM, so the trial doesn’t apply here. Licence keys entered here still count.
      </Notice>
    )
  }
  if (!s.configured) {
    notices.push(
      <Notice key="configured" id="configured" icon={ShieldQuestion} tone="info" title="This copy can’t check licence keys yet">
        It was built before Bitopi’s signing key was added, so the free trial works as normal but a key can’t be entered. Contact Bitopi on {SUPPORT} for the current version.
      </Notice>
    )
  }
  if (s.development) {
    notices.push(
      <Notice key="development" id="development" icon={Code2} tone="neutral" title="A copy run from source">
        It also accepts development keys (npm run licence -- issue --dev), which an installed copy never does.
      </Notice>
    )
  }
  return notices.length ? <div className="flex flex-col gap-3">{notices}</div> : null
}
