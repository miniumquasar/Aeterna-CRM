/**
 * The window's own title bar (the window has no native one): the product
 * mark and the firm the licence names, Go to… (Ctrl+K), the assistant and
 * the notification bell. It is the drag region; on Windows the system's
 * window controls sit over its right end (see src/main/app/window.ts).
 *
 * The container (03_UI_Spec §7.1, OD-2 strict; GAP-UI-15): useTitleBar()
 * reads the firm it names and opens the Assistant; TitleBarView draws what
 * it returns.
 */
import { TitleBarView } from './TitleBarView'
import { useTitleBar } from './useTitleBar'

export interface TitleBarProps {
  /** The firm's name from setup; the licence holder's name wins once there is one. */
  firmName: string | null
  onOpenPalette: () => void
}

export function TitleBar({ firmName, onOpenPalette }: TitleBarProps): JSX.Element {
  return <TitleBarView {...useTitleBar(firmName)} onOpenPalette={onOpenPalette} />
}
