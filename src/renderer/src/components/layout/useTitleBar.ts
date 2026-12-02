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
 *   <TitleBarView {...useTitleBar(firmName)} onOpenPalette={onOpenPalette} />
 */
import { useApiQuery } from '../../lib/api'
import { navigate } from '../../stores/router'

export interface TitleBarState {
  /** The firm the bar names: the licence holder's name, or the firm's name from setup until there is one; null when neither is known. */
  holder: string | null
  /** The Assistant button: opens the Assistant screen. */
  openAssistant: () => void
}

export function useTitleBar(firmName: string | null): TitleBarState {
  const info = useApiQuery('system.info', undefined, { staleTime: 5 * 60_000 })
  return { holder: info.data?.licenceHolder ?? firmName, openAssistant: () => navigate('assistant') }
}
