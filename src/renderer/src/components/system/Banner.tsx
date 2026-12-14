/**
 * A notice at the top of a screen or a section, in the shell's banner style
 * (the licence banner's): a toned glass panel with an icon tile, a title, a
 * line of explanation, its actions and, when it can be put away, a close
 * button. Owned by the backup domain; the database status banner, the
 * recovery sheet prompt and Settings → Backups use it.
 */
import type { ReactNode } from 'react'
import { X, type LucideIcon } from 'lucide-react'
import { cx } from '../../lib/cx'
import { GlassButton, GlassPanel, Tooltip } from '../ui'
import { ICON_TILE_TONE } from '../ui/tones'

export type BannerTone = 'accent' | 'success' | 'warning' | 'danger' | 'info'

export interface BannerProps {
  tone: BannerTone
  icon: LucideIcon
  title: ReactNode
  body?: ReactNode
  actions?: ReactNode
  /** Names the region for screen readers ('Database status'). */
  label: string
  /** Shows a close button that hides it. */
  onDismiss?: () => void
  dismissLabel?: string
  /** role="alert" for something that needs attention at once. */
  urgent?: boolean
  className?: string
  testId?: string
}

export function Banner({ tone, icon: Icon, title, body, actions, label, onDismiss, dismissLabel = 'Hide this notice', urgent = false, className, testId }: BannerProps): JSX.Element {
  return (
    <GlassPanel as="section" tone={tone} padding="sm" aria-label={label} role={urgent ? 'alert' : undefined} className={className} data-testid={testId}>
      <div className="flex flex-wrap items-center gap-x-4 gap-y-3">
        <span className={cx('flex h-9 w-9 shrink-0 items-center justify-center rounded-xl', ICON_TILE_TONE[tone])} aria-hidden>
          <Icon size={17} strokeWidth={1.8} />
        </span>
        <div className="min-w-[14rem] flex-1">
          <p className="text-sm font-semibold leading-5 text-fg">{title}</p>
          {body && <div className="text-[13px] leading-5 text-fg-muted">{body}</div>}
        </div>
        {(actions || onDismiss) && (
          <div className="flex flex-wrap items-center gap-2" data-print="hide">
            {actions}
            {onDismiss && (
              <Tooltip content={dismissLabel} describe={false}>
                <GlassButton size="sm" variant="ghost" iconOnly icon={X} aria-label={dismissLabel} onClick={onDismiss} />
              </Tooltip>
            )}
          </div>
        )}
      </div>
    </GlassPanel>
  )
}
