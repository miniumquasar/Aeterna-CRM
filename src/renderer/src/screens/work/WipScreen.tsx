/**
 * Work in progress: time and fixed fees not yet billed, with the total per
 * client and a Bill button that puts a client's entries on a draft invoice;
 * tick boxes bill or write off a selection; the billed and not-billable
 * entries are a filter away. Owned by the work domain.
 *
 * Links can open it: { clientId } filters to one client; { new: 'entry', clientId } records work for them.
 *
 * The container (03_UI_Spec §7.1): useWipScreen() holds the queries, Bill
 * and Mark billable with their asks and toasts, the filters, the link, the
 * ticks and the dialog; WipScreenView draws what it returns.
 */
import type { ScreenProps } from '@renderer/navigation/routes'
import { WipScreenView } from './WipScreenView'
import { useWipScreen } from './useWipScreen'

export default function WipScreen({ params }: ScreenProps): JSX.Element {
  return <WipScreenView {...useWipScreen(params)} />
}
