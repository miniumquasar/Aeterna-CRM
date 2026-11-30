/**
 * The client file: the client's header — name, code, type, status, who
 * looks after them and their partner, the key references with copy buttons
 * (sealed ones masked until shown) and quick actions — then the tabs every
 * domain fills (clientFileTabs.ts). A client that isn't there, or isn't the
 * person's, says so calmly; the tabs stay, each saying the same. With no
 * client in the route, an empty state points to the client list and Go to….
 * The route's `edit` param opens the edit dialog at that group on arrival
 * (the HMRC tab's **Open the client's details** sends `edit: 'references'`,
 * where the VAT number is); closing the dialog takes the param out of the
 * route.
 *
 * The container (03_UI_Spec §7.1): useClientFileScreen() holds the client,
 * the tabs and the edit dialog's group; this draws NoClientChosenView with
 * no client in the route, ClientFileWaitingView while no tab is open, or
 * ClientFileScreenView with what the hook returns.
 */
import type { ScreenProps } from '@renderer/navigation/routes'
import { ClientFileScreenView, ClientFileWaitingView, NoClientChosenView } from './ClientFileScreenView'
import { useClientFileScreen } from './useClientFileScreen'

export default function ClientFileScreen({ params }: ScreenProps): JSX.Element {
  const s = useClientFileScreen(params)
  if (s.clientId === null) return <NoClientChosenView openClients={s.openClients} />
  // No tab is open while the person signed in is still being read (or has just signed out).
  if (!s.tab) return <ClientFileWaitingView openClients={s.openClients} />
  return <ClientFileScreenView {...s} clientId={s.clientId} tab={s.tab} />
}
