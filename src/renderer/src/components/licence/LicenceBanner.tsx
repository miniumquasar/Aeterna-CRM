/**
 * The licence banner at the top of every screen (the shell renders it):
 *
 *   trial      the trial's days left, quietly, and it can be hidden until
 *              AETERNA CRM is next opened
 *   reminder   from 30 days before the licence (or the trial) ends
 *   grace      the 3 days after a licence ends
 *   read-only  calm: what still works, and how to end it
 *
 * each with 'Enter a licence key' (partners and managers; others see the
 * licence). Nothing at all while a licence has more than 30 days left, or on
 * the Licence screen itself, which says the same in full. A click on a
 * licence reminder on the desktop opens the Licence screen from here.
 */
import { useState } from 'react'
import { CalendarClock, Hourglass, KeyRound, Lock, X, type LucideIcon } from 'lucide-react'
import { useApiEvent } from '../../lib/api'
import { cx } from '../../lib/cx'
import { navigate, useRoute } from '../../stores/router'
import { GlassButton, GlassPanel, Tooltip } from '../ui'
import { ICON_TILE_TONE } from '../ui/tones'
import { useCanEnterKeys, useLicenceStatus } from './useLicence'
import { bannerFor, type BannerKind } from './words'

const HIDDEN_KEY = 'aeterna.licence.trialBannerHidden'

function trialBannerHidden(): boolean {
  try {
    return window.sessionStorage.getItem(HIDDEN_KEY) === '1'
  } catch {
    return false
  }
}

function hideTrialBanner(): void {
  try {
    window.sessionStorage.setItem(HIDDEN_KEY, '1')
  } catch {
    // Storage can be off; the banner is then hidden until the screen changes.
  }
}

const ICON: Record<BannerKind, LucideIcon> = { trial: Hourglass, reminder: CalendarClock, grace: Hourglass, readOnly: Lock }

export function LicenceBanner(): JSX.Element | null {
  const status = useLicenceStatus()
  const route = useRoute()
  const canEnter = useCanEnterKeys()
  const [hidden, setHidden] = useState(trialBannerHidden)
  useApiEvent('licence.reminderOpened', () => navigate('licence'))

  if (!status.data || route.id === 'licence') return null
  const words = bannerFor(status.data)
  if (!words || (words.kind === 'trial' && hidden)) return null
  const action = (
    <GlassButton size="sm" variant={words.kind === 'trial' ? 'ghost' : 'secondary'} icon={KeyRound} onClick={() => navigate('licence')} data-print="hide">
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
            <GlassButton
              size="sm"
              variant="ghost"
              iconOnly
              icon={X}
              aria-label="Hide the trial notice until AETERNA CRM is next opened"
              onClick={() => {
                hideTrialBanner()
                setHidden(true)
              }}
            />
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
