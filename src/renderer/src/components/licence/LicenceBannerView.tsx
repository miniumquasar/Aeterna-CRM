/**
 * The licence banner at the top of every screen, drawn:
 *
 *   trial      the trial's days left, quietly, with a ✕ that hides it until
 *              AETERNA CRM is next opened
 *   reminder   from 30 days before the licence (or the trial) ends
 *   grace      the 3 days after a licence ends
 *   read-only  calm: what still works, and how to end it
 *
 * each with 'Enter a licence key' (partners and managers) or 'See the
 * licence'. Visual only (CLAUDE.md, State Separation; 03_UI_Spec §7.1): what
 * it says and what its buttons do come from useLicenceBanner.ts through
 * LicenceBanner.tsx, which draws nothing when there is nothing to say. Owned
 * by the licence domain.
 */
import { CalendarClock, Hourglass, KeyRound, Lock, X, type LucideIcon } from 'lucide-react'
import { cx } from '../../lib/cx'
import { GlassButton, GlassPanel, Tooltip } from '../ui'
import { ICON_TILE_TONE } from '../ui/tones'
import type { BannerKind, BannerWords } from './words'

const ICON: Record<BannerKind, LucideIcon> = { trial: Hourglass, reminder: CalendarClock, grace: Hourglass, readOnly: Lock }

export interface LicenceBannerViewProps {
  /** What the banner says (bannerFor() in words.ts). */
  words: BannerWords
  /** Partners and managers are offered Enter a licence key; others See the licence. */
  canEnter: boolean
  /** The banner's button: opens the Licence screen. */
  openLicence: () => void
  /** The trial notice's ✕: hides it until AETERNA CRM is next opened. */
  hideTrial: () => void
}

export function LicenceBannerView({ words, canEnter, openLicence, hideTrial }: LicenceBannerViewProps): JSX.Element {
  const action = (
    <GlassButton size="sm" variant={words.kind === 'trial' ? 'ghost' : 'secondary'} icon={KeyRound} onClick={openLicence} data-print="hide">
      {canEnter ? 'Enter a licence key' : 'See the licence'}
    </GlassButton>
  )

  if (words.kind === 'trial') {
    return (
      <section aria-label="Licence" data-licence-banner="trial" data-print="hide" className="flex flex-wrap items-center gap-x-3 gap-y-1 rounded-xl border border-line/[0.12] bg-fg/[0.035] py-1 pl-3.5 pr-1.5">
        <Hourglass size={14} aria-hidden className="shrink-0 text-fg-subtle" />
        <p className="min-w-0 flex-1 text-[13px] leading-5">
          <span className="font-medium text-fg">{words.title}</span>
          <span className="text-fg-muted"> · {words.body}</span>
        </p>
        <div className="flex items-center gap-0.5">
          {action}
          <Tooltip content="Hide until AETERNA CRM is next opened" describe={false}>
            <GlassButton size="sm" variant="ghost" iconOnly icon={X} aria-label="Hide the trial notice until AETERNA CRM is next opened" onClick={hideTrial} />
          </Tooltip>
        </div>
      </section>
    )
  }

  const Icon = ICON[words.kind]
  return (
    <GlassPanel as="section" tone={words.tone === 'neutral' ? 'default' : words.tone} padding="sm" aria-label="Licence" data-licence-banner={words.kind}>
      <div className="flex flex-wrap items-center gap-x-4 gap-y-3">
        <span className={cx('flex h-9 w-9 shrink-0 items-center justify-center rounded-xl', ICON_TILE_TONE[words.tone])} aria-hidden>
          <Icon size={17} strokeWidth={1.8} />
        </span>
        <div className="min-w-0 flex-1">
          <p className="text-sm font-semibold leading-5 text-fg">{words.title}</p>
          <p className="text-[13px] leading-5 text-fg-muted">{words.body}</p>
        </div>
        {action}
      </div>
    </GlassPanel>
  )
}
