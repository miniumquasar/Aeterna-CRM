/**
 * The Licence Desk's window (docs/04_TRD.md §12.9): the container. It calls
 * useDesk(), which holds the state and the calls, and hands the model to the
 * frame, which only draws.
 */
import { DeskView } from './DeskView'
import { useDesk } from './useDesk'

export function App(): JSX.Element {
  return <DeskView {...useDesk()} />
}
