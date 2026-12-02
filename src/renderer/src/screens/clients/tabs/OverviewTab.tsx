/**
 * The client file's Overview: the assistant's briefing (when the assistant
 * is available), then the client at a glance — services and fees, the key
 * dates, the people to speak to, registrations — each with a way to change
 * it. Owned by the clients domain.
 *
 * The container (03_UI_Spec §7.1, OD-2 strict): useOverviewTab() reads the
 * client and OverviewTabView draws it, with AssistantBriefing in its
 * briefing slot. Once the client is read, the overview slot gets a panel
 * that draws ClientOverviewView from useClientOverview(), its dialog slot
 * holding the service, client or contact dialog while one is open.
 */
import type { Client } from '@shared/contracts/clients'
import { AssistantBriefing } from '@renderer/screens/assistant/AssistantBriefing'
import type { ClientFileTabProps } from '@renderer/screens/clients/clientFileTabs'
import { ClientEditDialog } from '../ClientEditDialog'
import { ContactDialog } from '../dialogs/ContactDialog'
import { ServiceDialog } from '../dialogs/ServiceDialog'
import { ClientOverviewView, OverviewTabView } from './OverviewTabView'
import { useClientOverview, useOverviewTab } from './useOverviewTab'

export default function OverviewTab({ clientId }: ClientFileTabProps): JSX.Element {
  const tab = useOverviewTab(clientId)
  return <OverviewTabView {...tab} briefing={<AssistantBriefing subject={{ kind: 'client', clientId }} />} overview={tab.read.state === 'ready' && <Overview client={tab.read.client} />} />
}

function Overview({ client }: { client: Client }): JSX.Element {
  const o = useClientOverview(client)
  return (
    <ClientOverviewView
      {...o}
      dialogs={
        <>
          {o.service && <ServiceDialog clientId={client.id} service={o.service === 'new' ? null : o.service} onClose={o.closeService} />}
          {o.editing && <ClientEditDialog client={client} onClose={o.closeEditing} />}
          {o.addingContact && <ContactDialog clientId={client.id} contact={null} onClose={o.closeAddingContact} />}
        </>
      }
    />
  )
}
