/**
 * The client file's Registers: state and actions for RegistersTabView.tsx,
 * which draws what this returns (03_UI_Spec §7.1, OD-2 strict). Owned by the
 * clients domain.
 *
 * The channels: `clients.get` and `clients.registers` for the tab (being
 * read, the problem with Try again for whichever couldn't be read, or both
 * as read), and `clients.contacts` for the PAYE scheme dialog's payroll
 * contact (none until they are read).
 *
 * Nothing here changes a record: each Add, Edit, Change and row opens one of
 * the register dialogs, which save, remove and invalidate through
 * CLIENT_QUERIES themselves. This holds which of them is open, and the
 * container draws it in the view's dialog slot. A linked client's Open goes
 * to that client's file, so the view never reaches the router. The kinds of
 * member and the members' heading come from `@shared/domain/clients`;
 * nothing the tab works out is worked out anywhere else, so nothing moves
 * there.
 *
 *   const tab = useRegistersTab(clientId)
 *   <RegistersTabView {...tab} dialogs={tab.read.state === 'ready' && tab.open && <the open dialog />} />
 */
import { useState } from 'react'
import type { Client, ClientContact, ClientLink, ClientMember, ClientRegisters, IncomeSource, OtherName, PayrollScheme, PayrollYear, PensionScheme } from '@shared/contracts/clients'
import { isPerson, memberKindsFor, type MemberKind } from '@shared/domain/clients'
import { useApiQuery, type ApiCallError } from '@renderer/lib/api'
import { navigate } from '@renderer/stores/router'

/** The register dialog open: a new record (null) or one to change. */
export type RegisterOpen =
  | { kind: 'scheme'; scheme: PayrollScheme | null }
  | { kind: 'year'; scheme: PayrollScheme; year: PayrollYear | null }
  | { kind: 'pension'; pension: PensionScheme | null }
  | { kind: 'sa' }
  | { kind: 'income'; source: IncomeSource | null }
  | { kind: 'link'; link: ClientLink | null }
  | { kind: 'name'; name: OtherName | null }
  | { kind: 'member'; member: ClientMember | null }

/** The tab's cards, in the order they are drawn. */
export type RegisterSection = 'members' | 'sa' | 'payroll' | 'pensions' | 'links' | 'names'

/** The People card's summary of who is on the register now. */
export interface MembersNow {
  /** Those who haven't left. */
  count: number
  /** Their shares added up, leaving out those with no share given. */
  shares: number
}

/** The client and its registers, read for the tab. */
export type RegistersRead =
  | { state: 'loading' }
  | { state: 'error'; error: ApiCallError; retry: () => void; retrying: boolean }
  | {
      state: 'ready'
      client: Client
      registers: ClientRegisters
      /** The cards shown for this client, in order: the people and Self Assessment only where they apply or something is held. */
      sections: readonly RegisterSection[]
      membersNow: MembersNow
      /** The kinds of member the member dialog offers: the client type's, or partner, member and trustee when it has none. */
      memberKinds: readonly MemberKind[]
    }

export interface RegistersTabState {
  read: RegistersRead
  /** The client's contacts, for the PAYE scheme dialog (none until they are read). */
  contacts: readonly ClientContact[]
  /** The register dialog open, or null. */
  open: RegisterOpen | null
  onOpen: (open: RegisterOpen) => void
  close: () => void
  /** A linked client's file. */
  openClient: (clientId: number) => void
}

const NO_CONTACTS: readonly ClientContact[] = []
const ANY_MEMBER: readonly MemberKind[] = ['partner', 'member', 'trustee']

function membersNow(members: readonly ClientMember[]): MembersNow {
  const current = members.filter((m) => !m.resignedOn)
  return { count: current.length, shares: current.filter((m) => m.sharePercent !== null).reduce((sum, m) => sum + (m.sharePercent ?? 0), 0) }
}

function sectionsFor(client: Client, registers: ClientRegisters, kinds: readonly MemberKind[]): RegisterSection[] {
  const shown: Record<RegisterSection, boolean> = {
    members: kinds.length > 0 || registers.members.length > 0,
    sa: isPerson(client.type) || client.type === 'partnership' || client.type === 'trust' || registers.sa !== null || registers.incomeSources.length > 0,
    payroll: true,
    pensions: true,
    links: true,
    names: true
  }
  return (['members', 'sa', 'payroll', 'pensions', 'links', 'names'] as const).filter((s) => shown[s])
}

export function useRegistersTab(clientId: number): RegistersTabState {
  const client = useApiQuery('clients.get', { id: clientId })
  const registers = useApiQuery('clients.registers', { clientId })
  const contacts = useApiQuery('clients.contacts', { clientId })
  const [open, setOpen] = useState<RegisterOpen | null>(null)

  const failed = client.error ?? registers.error
  let read: RegistersRead
  if (failed) {
    read = {
      state: 'error',
      error: failed,
      retry: () => {
        void client.refetch()
        void registers.refetch()
      },
      retrying: client.isFetching || registers.isFetching
    }
  } else if (!client.data || !registers.data) {
    read = { state: 'loading' }
  } else {
    const kinds = memberKindsFor(client.data.type)
    read = {
      state: 'ready',
      client: client.data,
      registers: registers.data,
      sections: sectionsFor(client.data, registers.data, kinds),
      membersNow: membersNow(registers.data.members),
      memberKinds: kinds.length ? kinds : ANY_MEMBER
    }
  }

  return {
    read,
    contacts: contacts.data ?? NO_CONTACTS,
    open,
    onOpen: setOpen,
    close: () => setOpen(null),
    openClient: (id) => navigate('clientFile', { clientId: id })
  }
}
