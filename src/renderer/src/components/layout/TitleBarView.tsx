/**
 * The window's own title bar, drawn (the window has no native one): the
 * product mark and the firm the licence names, Go to… (Ctrl+K, ⌘K on a Mac),
 * the assistant and the notification bell. It is the drag region; on Windows
 * the system's window controls sit over its right end (see
 * src/main/app/window.ts). Visual only (CLAUDE.md, State Separation;
 * 03_UI_Spec §7.1): the name it shows, what the assistant button does and
 * the keys Go to…'s hint shows come from useTitleBar.ts through TitleBar.tsx,
 * and Go to… from the shell; the bell is its own container
 * (NotificationBell.tsx). Owned by the design domain (the shell).
 *
 * On a Mac it also draws presenting mode's toggle (P9.74l, M-031), and wraps
 * the bell in data-private, so its count is blurred while presenting. Off a
 * Mac `presenting` is null and the bar is drawn exactly as before.
 *
 * While a Mac is offline it shows an Offline badge (P9.74o, M-068), which
 * says the HMRC and Companies House checks wait until it is back online.
 * Off a Mac `offline` is always false and no badge is drawn.
 */
import { Presentation, Search, Sparkles, WifiOff } from 'lucide-react'
import { PRODUCT_NAME } from '@shared/product'
import { NotificationBell } from '../notifications/NotificationBell'
import { GlassBadge, GlassButton, Kbd, Tooltip } from '../ui'
import { BrandMark } from './BrandMark'
import type { TitleBarState } from './useTitleBar'

export interface TitleBarViewProps extends TitleBarState {
  /** Go to… (Ctrl+K, ⌘K on a Mac): opens the command palette. */
  onOpenPalette: () => void
}

/** What the Offline badge says the hold means (P9.75h, P9.75i). */
export const OFFLINE_HOLD = 'HMRC and Companies House checks wait until the Mac is back online.'

export function TitleBarView({ holder, openAssistant, goToKeys, goToAria, offline, presenting, onOpenPalette }: TitleBarViewProps): JSX.Element {
  return (
    <header className="titlebar relative z-20 flex shrink-0 items-center gap-3 pl-5" data-testid="title-bar">
      <div className="flex min-w-0 shrink items-center gap-2.5">
        <BrandMark size={22} />
        <span className="whitespace-nowrap text-[12.5px] font-semibold tracking-[0.18em] text-fg">{PRODUCT_NAME}</span>
        {holder && (
          <>
            <span className="h-3.5 w-px bg-[color:var(--hairline)]" aria-hidden />
            <span className="truncate text-[13px] text-fg-muted" data-testid="firm-name" title={holder}>
              {holder}
            </span>
          </>
        )}
      </div>
      <div className="flex min-w-0 flex-1 justify-center px-4">
        <div className="no-drag relative w-full max-w-[26rem]">
          <button
            type="button"
            onClick={onOpenPalette}
            className="glass-sunken group inline-flex h-[30px] w-full items-center gap-2 rounded-[10px] pl-3 pr-[4.75rem] text-[13px] text-fg-muted transition-colors hover:text-fg"
            aria-label="Go to a client or a screen"
            aria-keyshortcuts={goToAria}
          >
            <Search size={14} aria-hidden className="text-fg-subtle group-hover:text-fg-muted" />
            <span className="flex-1 truncate text-left">Go to…</span>
          </button>
          {/* The shortcut's hint, drawn over the button's right end rather than inside it: text inside a button is read as
              part of its label, which its name ("Go to a client or a screen") must contain (WCAG 2.5.3, P4.13b), and the
              shortcut reaches assistive technology through aria-keyshortcuts. A click on it falls through to the button. */}
          <span aria-hidden className="pointer-events-none absolute inset-y-0 right-[13px] flex items-center">
            <Kbd keys={goToKeys} />
          </span>
        </div>
      </div>
      <div className="flex shrink-0 items-center gap-1 pr-3">
        {offline && (
          <span role="status" className="no-drag mr-1 inline-flex" title={OFFLINE_HOLD} data-testid="offline-badge">
            <GlassBadge tone="warning" size="sm" icon={WifiOff}>
              Offline
            </GlassBadge>
            <span className="sr-only">{OFFLINE_HOLD}</span>
          </span>
        )}
        <Tooltip content="Assistant" describe={false}>
          <GlassButton variant="ghost" size="sm" iconOnly icon={Sparkles} aria-label="Assistant" onClick={openAssistant} />
        </Tooltip>
        {presenting ? (
          <>
            {/* While it is on the button is raised (the secondary variant's glass), so its state shows without a new colour. */}
            <Tooltip content={<>Hide other clients while presenting <Kbd keys={presenting.keys} /></>} describe={false}>
              <GlassButton
                variant={presenting.on ? 'secondary' : 'ghost'}
                size="sm"
                iconOnly
                icon={Presentation}
                aria-label="Presenting mode"
                aria-pressed={presenting.on}
                aria-keyshortcuts={presenting.aria}
                onClick={presenting.toggle}
                data-testid="presenting-toggle"
              />
            </Tooltip>
            <span className="inline-flex" data-private="">
              <NotificationBell />
            </span>
          </>
        ) : (
          <NotificationBell />
        )}
      </div>
    </header>
  )
}
