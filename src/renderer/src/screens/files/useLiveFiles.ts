/**
 * Keeping a files list live (block 11B, 08 §5; P11.56), for the two files
 * lists. Owned by the files domain.
 *
 * The main process says whose files changed after a scan and after every
 * change made through the app (`files.changed`): the list is read again when
 * that concerns it. A change made on another PC, or to a share this PC can't
 * watch, tells nobody here, so the list is also read again when the window
 * comes back to the front, at most once in five seconds (by a clock that
 * never goes back). Only the reads are done again: what a screen holds
 * itself (ticks, a search, an open dialog) stays.
 *
 *   const readAgain = useCallback(() => …invalidate the list…, [queryClient, clientId])
 *   useLiveFiles(readAgain, (clientIds) => clientIds === null || clientIds.includes(clientId))
 *
 * `readAgain` keeps its identity while what it reads stays the same
 * (useCallback): the window is listened to afresh when it changes.
 */
import { useEffect, useRef } from 'react'
import { useApiEvent } from '@renderer/lib/api'

/** The window coming back to the front reads the list again, but not more often than this (milliseconds). */
export const FOCUS_READ_EVERY_MS = 5_000

/**
 * Reads again on `files.changed` when `concerns` says the event is this
 * list's (it is given the clients named, or null when there were too many
 * to name; every event, where none is given), and on the window's return.
 */
export function useLiveFiles(readAgain: () => void, concerns: (clientIds: readonly number[] | null) => boolean = () => true): void {
  useApiEvent('files.changed', ({ clientIds }) => {
    if (concerns(clientIds)) readAgain()
  })
  const lastFocusRead = useRef<number | null>(null)
  useEffect(() => {
    const onFocus = (): void => {
      const now = performance.now()
      if (lastFocusRead.current !== null && now - lastFocusRead.current < FOCUS_READ_EVERY_MS) return
      lastFocusRead.current = now
      readAgain()
    }
    window.addEventListener('focus', onFocus)
    return () => window.removeEventListener('focus', onFocus)
  }, [readAgain])
}
