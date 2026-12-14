/**
 * Forecast: where the work falls in the months ahead, and the money with it —
 * deadlines by month, by kind of work and by person; tasks and work in
 * progress; the billing the recorded fees add up to; money received and
 * falling due; and the assistant's briefing when it is available. One row
 * of choices at the top (whose work, how many months) scopes everything
 * below it. Owned by the analytics domain.
 *
 * The container (03_UI_Spec §7.1): useForecastScreen() holds the read, the
 * two choices and the figures each card draws; ForecastScreenView draws what
 * it returns.
 */
import { ForecastScreenView } from './ForecastScreenView'
import { useForecastScreen } from './useForecastScreen'

export default function ForecastScreen(): JSX.Element {
  return <ForecastScreenView {...useForecastScreen()} />
}
