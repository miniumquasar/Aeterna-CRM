/**
 * Adding or changing a service the practice provides the client, with its
 * fee in pounds and pence and how often it is charged. Deadlines and the
 * forecast's expected billing follow the services.
 *
 * The container (03_UI_Spec §7.1, OD-2 strict): useServiceDialog() holds the
 * save, Remove and the form, and ServiceDialogView draws what it returns.
 */
import { ServiceDialogView } from './ServiceDialogView'
import { useServiceDialog, type ServiceDialogProps } from './useServiceDialog'

export type { ServiceDialogProps } from './useServiceDialog'

export function ServiceDialog(props: ServiceDialogProps): JSX.Element {
  return <ServiceDialogView {...useServiceDialog(props)} />
}
