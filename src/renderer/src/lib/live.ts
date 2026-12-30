/**
 * Lists that change while they are off the screen. A screen reads again when
 * the main process says that something of its own changed (useApiEvent), but
 * only while it is there; what it had read stays good for 15 seconds after it
 * is left (App.tsx), so somebody who came back within them saw the list as it
 * had been. Mounted once, by App.tsx.
 */
import { useEffect } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import { EVENTS } from '@shared/ipc/events'
import { onEvent } from './api'

/** The events that say something was changed, whatever it was: `files.changed`, `messages.changed` and the others. */
const CHANGES = EVENTS.filter((event) => event.endsWith('.changed'))

/** Has everything read afresh when it is next shown, once anything has changed. Reads nothing itself: what is on the screen then is read again by its own screen. */
export function useStaleWhenChanged(): void {
  const queryClient = useQueryClient()
  useEffect(() => {
    const stale = (): void => void queryClient.invalidateQueries({ refetchType: 'none' })
    const off = CHANGES.map((event) => onEvent(event, stale))
    return () => off.forEach((stop) => stop())
  }, [queryClient])
}
