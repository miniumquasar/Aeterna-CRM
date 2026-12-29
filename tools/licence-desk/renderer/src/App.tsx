/**
 * The Licence Desk's window (docs/04_TRD.md §12.9): the container. It calls
 * useDesk(), which holds the state and the calls, and hands the model to the
 * frame, which only draws.
 *
 * One thing it does itself: a result is drawn under its form's button, which
 * on a long form is below the fold, so each result is brought into view when
 * it arrives (at once under Reduce motion), and only then: typing, copying,
 * or coming back to a page whose result has been seen moves nothing.
 */
import { useEffect, useRef } from 'react'
import type { RunResult } from '../../contract'
import { RESULT_ID } from './ActionFormView'
import { DeskView } from './DeskView'
import { useDesk } from './useDesk'

export function App(): JSX.Element {
  const model = useDesk()
  const { result } = model
  /** The results already brought into view. */
  const seen = useRef(new WeakSet<RunResult>())
  useEffect(() => {
    if (!result || seen.current.has(result)) return
    seen.current.add(result)
    const calm = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches
    document.getElementById(RESULT_ID)?.scrollIntoView?.({ block: 'start', behavior: calm ? 'auto' : 'smooth' })
  }, [result])
  return <DeskView {...model} />
}
