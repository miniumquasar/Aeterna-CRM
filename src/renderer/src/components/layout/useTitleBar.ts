/**
 * The title bar's state, for TitleBarView.tsx, which draws what this returns
 * (03_UI_Spec §7.1, OD-2 strict; GAP-UI-15). Owned by the design domain (the
 * shell).
 *
 * It reads:
 *  - `system.info` (kept for five minutes): the licence holder's name, which
 *    wins over the firm's name from setup once there is one.
 *
 * It holds no mutation or event, so it invalidates nothing; the Assistant
 * button opens the Assistant screen.
 *
 * It also gives Go to…'s shortcut as this platform shows it (lib/platform.ts,
 * asked at each draw): Ctrl and K, or ⌘ and K on a Mac, where ⌘K is the View
 * menu's key for Go to…, which opens and closes it (useAppShell.ts, P9.65c).
 *
 * On a Mac it also gives presenting mode's toggle (P9.74l, M-031): whether it
 * is on, what turns it on and off, and its shortcut, ⇧⌘P, which this hook
 * listens for. Off a Mac `presenting` is null, nothing listens for the keys,
 * and the bar draws as it did before.
 *
 *   <TitleBarView {...useTitleBar(firmName)} onOpenPalette={onOpenPalette} />
 */
import { useApiQuery } from '../../lib/api'
import { useHotkey } from '../../lib/hooks'
import { ariaShortcut, isMac, shortcutKeys } from '../../lib/platform'
import { togglePresenting, usePresenting } from '../../lib/presenting'
import { navigate } from '../../stores/router'

export interface TitleBarState {
  /** The firm the bar names: the licence holder's name, or the firm's name from setup until there is one; null when neither is known. */
  holder: string | null
  /** The Assistant button: opens the Assistant screen. */
  openAssistant: () => void
  /** Go to…'s shortcut as the keys of its hint: ['Ctrl', 'K'], or ['⌘', 'K'] on a Mac. */
  goToKeys: readonly string[]
  /** The same shortcut for aria-keyshortcuts: 'Control+K', or 'Meta+K' on a Mac. */
  goToAria: string
  /** Presenting mode's toggle on a Mac (P9.74l); null everywhere else, where the bar has no toggle. */
  presenting: PresentingToggle | null
}

/** Presenting mode's toggle in the title bar, on a Mac: other clients are blurred on screen while it is on. */
export interface PresentingToggle {
  /** Whether presenting mode is on now. */
  on: boolean
  /** Turns it on if it is off, and off if it is on. */
  toggle: () => void
  /** Its shortcut as the keys of its hint: ['⇧', '⌘', 'P']. */
  keys: readonly string[]
  /** The same shortcut for aria-keyshortcuts: 'Meta+Shift+P'. */
  aria: string
}

const PRESENTING_KEYS: readonly string[] = ['⇧', '⌘', 'P']

export function useTitleBar(firmName: string | null): TitleBarState {
  const info = useApiQuery('system.info', undefined, { staleTime: 5 * 60_000 })
  const mac = isMac()
  const presenting = usePresenting()
  // ⇧⌘P, on a Mac only; it works while typing in a field, as the app's other ⌘ shortcuts do.
  useHotkey('p', togglePresenting, { mod: true, shift: true, enabled: mac })
  return {
    holder: info.data?.licenceHolder ?? firmName,
    openAssistant: () => navigate('assistant'),
    goToKeys: shortcutKeys('K'),
    goToAria: ariaShortcut('K'),
    presenting: mac ? { on: presenting, toggle: togglePresenting, keys: PRESENTING_KEYS, aria: 'Meta+Shift+P' } : null
  }
}
