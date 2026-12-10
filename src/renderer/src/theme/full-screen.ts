/**
 * A Mac's full screen, marked on <html> for the styles.
 *
 * In macOS full screen the traffic lights are hidden, so the title bar needs no room for them
 * (styles/glass.css). The main process says when the window enters or leaves full screen, and
 * again each time the page finishes loading ('window.fullScreenChanged', sent on a Mac only), so
 * a page loaded afresh in full screen is marked too. While it is on, <html> carries
 * data-fullscreen="true". Off a Mac nothing is listened for, so the attribute never appears.
 */
import type { ApiEvents } from '@shared/ipc/events'
import { onEvent } from '../lib/api'

/** How the mark hears of a change: lib/api's onEvent, or a test's stand-in. It returns what stops the listening. */
export type FullScreenSubscribe = (event: 'window.fullScreenChanged', listener: (payload: ApiEvents['window.fullScreenChanged']) => void) => () => void

/**
 * Keeps data-fullscreen on `root` in step with the Mac window. Call it once the page's platform is on `root`
 * (data-platform, main.tsx). It returns what stops it; off a Mac that does nothing, as nothing was started.
 */
export function markFullScreen(root: HTMLElement = document.documentElement, subscribe: FullScreenSubscribe = onEvent): () => void {
  if (root.dataset.platform !== 'darwin') return () => undefined
  return subscribe('window.fullScreenChanged', ({ on }) => {
    if (on) root.dataset.fullscreen = 'true'
    else delete root.dataset.fullscreen
  })
}
