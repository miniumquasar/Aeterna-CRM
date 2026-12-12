/**
 * The dot in the window's close button on a Mac (P9.73q, M-097): a screen
 * that keeps unsaved changes passes whether it has any, and the Mac shows
 * the dot while it does (`system.documentEdited`, P9.73n).
 *
 *   const [dirty, setDirty] = useState(false)
 *   useDocumentEdited(dirty)
 *
 * It asks for the dot when `dirty` turns true, and takes it away when
 * `dirty` turns false again or the screen goes (its unmount), so a closed
 * dialog never leaves the dot behind. While `dirty` stays the same it asks
 * nothing. Off a Mac (lib/platform.ts) it never calls the channel, so the
 * Windows app is exactly as it was. Nothing is shown if the call fails: the
 * dot is a hint, and the screen's own unsaved state is unchanged.
 */
import { useEffect } from 'react'
import { invoke } from './api'
import { isMac } from './platform'

export function useDocumentEdited(dirty: boolean): void {
  // Read in the hook's body, never at module scope (lib/platform.ts).
  const mac = isMac()
  useEffect(() => {
    if (!mac || !dirty) return
    void invoke('system.documentEdited', { edited: true })
    return () => {
      void invoke('system.documentEdited', { edited: false })
    }
  }, [mac, dirty])
}
