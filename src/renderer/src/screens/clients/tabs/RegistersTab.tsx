/**
 * The client file's Registers: partners, LLP members and trustees; PAYE
 * schemes with a line per tax year; workplace pensions; the Self
 * Assessment registration and sources of income; links to other clients,
 * read from both sides; and other names the client goes by. In the order
 * that matters for the type of client. Owned by the clients domain.
 *
 * The container (03_UI_Spec §7.1, OD-2 strict): useRegistersTab() reads the
 * client, its registers and its contacts, and RegistersTabView draws them,
 * with the register dialog open, once the client and the registers are
 * read, in its dialog slot.
 */
import type { Client, ClientContact, ClientRegisters, MemberKind } from '@shared/contracts/clients'
import type { ClientFileTabProps } from '@renderer/screens/clients/clientFileTabs'
import { IncomeSourceDialog, LinkDialog, MemberDialog, OtherNameDialog, PayrollSchemeDialog, PayrollYearDialog, PensionDialog, SaDialog } from '../dialogs/RegisterDialogs'
import { RegistersTabView } from './RegistersTabView'
import { useRegistersTab, type RegisterOpen } from './useRegistersTab'

export default function RegistersTab({ clientId }: ClientFileTabProps): JSX.Element {
  const tab = useRegistersTab(clientId)
  const { read, open } = tab
  return (
    <RegistersTabView
      {...tab}
      dialogs={
        read.state === 'ready' &&
        open && <RegisterDialog open={open} client={read.client} registers={read.registers} contacts={tab.contacts} memberKinds={read.memberKinds} onClose={tab.close} />
      }
    />
  )
}

function RegisterDialog({
  open,
  client: c,
  registers: r,
  contacts,
  memberKinds,
  onClose
}: {
  open: RegisterOpen
  client: Client
  registers: ClientRegisters
  contacts: readonly ClientContact[]
  memberKinds: readonly MemberKind[]
  onClose: () => void
}): JSX.Element {
  switch (open.kind) {
    case 'scheme':
      return <PayrollSchemeDialog clientId={c.id} scheme={open.scheme} contacts={contacts} onClose={onClose} />
    case 'year':
      return <PayrollYearDialog scheme={open.scheme} year={open.year} onClose={onClose} />
    case 'pension':
      return <PensionDialog clientId={c.id} pension={open.pension} onClose={onClose} />
    case 'sa':
      return <SaDialog clientId={c.id} sa={r.sa} onClose={onClose} />
    case 'income':
      return <IncomeSourceDialog clientId={c.id} source={open.source} onClose={onClose} />
    case 'link':
      return <LinkDialog clientId={c.id} clientName={c.name} link={open.link} onClose={onClose} />
    case 'name':
      return <OtherNameDialog clientId={c.id} name={open.name} onClose={onClose} />
    case 'member':
      return <MemberDialog clientId={c.id} kinds={memberKinds} member={open.member} onClose={onClose} />
  }
}
