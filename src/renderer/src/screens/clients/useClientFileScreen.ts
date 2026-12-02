/**
 * The client file: state and actions for ClientFileScreenView.tsx, which
 * draws what this returns (03_UI_Spec §7.1, OD-2 strict). Owned by the
 * clients domain.
 *
 * The channel:
 *  - `clients.get`: the client in the route, read only when one is chosen.
 *    A client that isn't there, or isn't the person's, is said calmly
 *    (not found, not theirs, or another problem); the tabs stay. It changes
 *    nothing, so nothing is invalidated (the edit dialog's saves invalidate
 *    through CLIENT_QUERIES in useClientEditDialog.ts).
 *
 * Also here: the tabs the person signed in may open (clientFileTabs.ts,
 * through roleAtLeast) and the one shown, which none is while the person is
 * still being read (or has just signed out); choosing a tab, in the route
 * and replaced; the header's facts (the references with a note to look at,
 * the Companies House status when it needs a look, and whether any reference
 * is held); where the header's buttons go; and the edit dialog's group. The
 * route's `edit` param opens the dialog at that group on arrival (the HMRC
 * tab's **Open the client's details** sends `edit: 'references'`, where the
 * VAT number is), unless the app is read-only, when it gets what Edit gives,
 * which is nothing; closing the dialog takes the param out of the route,
 * replaced, so Back doesn't reopen it.
 *
 *   const s = useClientFileScreen(params)
 *   <ClientFileScreenView {...s} />
 */
import { useState } from 'react'
import type { Client } from '@shared/contracts/clients'
import { hasCompanyRecord, isPerson } from '@shared/domain/clients'
import { companyStatusLabel, companyStatusNeedsLook } from '@shared/domain/client-status'
import { roleAtLeast } from '@shared/domain/roles'
import type { TabItem } from '@renderer/components/ui'
import { useReadOnly } from '@renderer/components/licence/useLicence'
import { ApiCallError, useApiQuery } from '@renderer/lib/api'
import type { RouteParams } from '@renderer/navigation/routes'
import { navigate } from '@renderer/stores/router'
import { useActor } from '@renderer/stores/session'
import { CLIENT_FILE_TABS, type ClientFileTab } from './clientFileTabs'
import type { Group } from './useClientEditDialog'

/** The edit dialog's groups the route may ask for. */
const EDIT_AT: readonly Group[] = ['details', 'references', 'contact', 'practice']

/** Why the client couldn't be read: not in the practice, not one of the person's, or another problem. */
export type ClientFileProblem = 'not_found' | 'forbidden' | 'other'

/** What the header shows about the client, once read. */
export interface ClientHeaderState {
  client: Client
  /** How many references have a note to look at. */
  notes: number
  /** The client has a Companies House record: its UTR is the company's, and an auth code can be held. */
  company: boolean
  /** The client is a person: the NI number is shown, set or not. */
  person: boolean
  /** Dissolved at Companies House while the client's own status says otherwise. */
  dissolvedAtCompaniesHouse: boolean
  /** The Companies House status in words when it needs a look and the client is still one; null otherwise. */
  companiesHouse: string | null
  /** No reference is held, and none is expected (the client isn't a person): Add them is offered. */
  noReferences: boolean
  /** Assign: the edit dialog at Practice. */
  assign: () => void
  /** The references to look at, or Add them: the edit dialog at References. */
  references: () => void
}

/** What ClientFileScreenView draws, and what it calls back. */
export interface ClientFileScreenState {
  /** The client chosen in the route, or null: the empty state with the way to the client list. */
  clientId: number | null
  /** The tab shown; null while the person signed in is still being read (or has just signed out). */
  tab: ClientFileTab | null
  /** The tabs the person signed in may open. */
  tabs: TabItem[]
  /** Shows a tab, in the route and replaced. */
  chooseTab: (id: string) => void
  /** The header's facts, once the client has been read. */
  header: ClientHeaderState | null
  /** Why the client couldn't be read, once it couldn't. */
  problem: ClientFileProblem | null
  /** All clients and Open the client list. */
  openClients: () => void
  /** Email: Communications, writing an email to the client. */
  email: () => void
  /** Log a call: Communications, logging a call with the client. */
  logCall: () => void
  /** New task: Tasks, adding one for the client. */
  newTask: () => void
  /** Edit: the edit dialog at Details. */
  edit: () => void
  /** The group the edit dialog is open at, or null while it is closed. */
  editAt: Group | null
  /** Closes the edit dialog, taking the route's ask out of the route. */
  closeEdit: () => void
}

export function useClientFileScreen(params: RouteParams): ClientFileScreenState {
  const actor = useActor()
  const clientId = typeof params.clientId === 'number' && params.clientId > 0 ? params.clientId : null
  const allowed = CLIENT_FILE_TABS.filter((t) => roleAtLeast(actor?.role, t.minRole))
  const tab = allowed.find((t) => t.id === params.tab) ?? allowed[0] ?? null
  const client = useApiQuery('clients.get', { id: clientId ?? 0 }, { enabled: clientId !== null })
  const [editing, setEditing] = useState<Group | null>(null)
  const readOnly = useReadOnly().readOnly
  // The route can ask for the edit dialog; while read-only it gets what Edit gives, which is nothing.
  const asked = readOnly ? null : (EDIT_AT.find((g) => g === params.edit) ?? null)

  const closeEdit = (): void => {
    setEditing(null)
    if (params.edit === undefined) return
    // Out of the route, replaced, so Back doesn't reopen the dialog.
    const { edit: _edit, ...rest } = params
    navigate('clientFile', rest, { replace: true })
  }

  const c = client.data
  const problem: ClientFileProblem | null = client.error instanceof ApiCallError ? (client.error.code === 'not_found' || client.error.code === 'forbidden' ? client.error.code : 'other') : client.isError ? 'other' : null
  const ch = c && companyStatusNeedsLook(c.companyStatus) ? companyStatusLabel(c.companyStatus) : null
  const person = c ? isPerson(c.type) : false
  const header: ClientHeaderState | null = c
    ? {
        client: c,
        notes: Object.keys(c.referenceNotes).length,
        company: hasCompanyRecord(c.type),
        person,
        dissolvedAtCompaniesHouse: c.noLonger === 'Dissolved' && c.status !== 'dissolved',
        companiesHouse: ch && !c.noLonger ? ch : null,
        noReferences: !c.companyNumber && !c.utr && !c.ctUtr && !c.vatNumber && !c.payeRef && !c.accountsOfficeRef && !c.charityNumber && !person && !c.nino.set,
        assign: () => setEditing('practice'),
        references: () => setEditing('references')
      }
    : null

  /** Opens a route for the client once read; the buttons that call it are drawn only then. */
  const forClient = (open: (id: number) => void) => (): void => {
    if (c) open(c.id)
  }

  return {
    clientId,
    tab,
    tabs: allowed.map((t) => ({ id: t.id, label: t.title, icon: t.icon })),
    chooseTab: (id) => {
      if (clientId !== null) navigate('clientFile', { clientId, tab: id }, { replace: true })
    },
    header,
    problem,
    openClients: () => navigate('clients'),
    email: forClient((id) => navigate('communications', { clientId: id, compose: 'email' })),
    logCall: forClient((id) => navigate('communications', { clientId: id, log: 'call' })),
    newTask: forClient((id) => navigate('tasks', { clientId: id, new: 'task' })),
    edit: () => setEditing('details'),
    editAt: c ? (editing ?? asked) : null,
    closeEdit
  }
}
