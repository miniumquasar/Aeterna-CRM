// @vitest-environment jsdom
/**
 * The Clients screen's tabs (src/renderer/src/screens/clients/ClientsScreen.tsx)
 * by the Phase 11 switches that are on: which there are, which the route
 * chooses, and that a list whose switch is off can't be reached. Everyone is
 * made up.
 */
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { FILES_AND_MESSAGES } from '@shared/files-and-messages'
import { cleanup, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import ClientsScreen from '@renderer/screens/clients/ClientsScreen'
import { useClientList } from '@renderer/screens/clients/listState'
import { useEnquiriesList } from '@renderer/screens/enquiries/useEnquiriesTab'
import { useRouter } from '@renderer/stores/router'
import { listItem, page as clientsPage } from '../clients/kit'
import { licenceStatus } from '../licence/fixtures'
import { callsTo, installBridge, ok, page, renderWithApp, row } from './kit'

beforeEach(() => {
  useRouter.getState().reset()
  useClientList.getState().reset()
  useEnquiriesList.getState().reset()
})
afterEach(() => {
  cleanup()
  delete window.aeterna
})

function open(tab: string | null, switches: { enquiries: boolean; clientFolders: boolean }) {
  const bridge = installBridge({
    'licence.status': () => ok(licenceStatus()),
    'clients.list': () => ok(clientsPage([listItem({ id: 7, code: 'CL0007', name: 'Alder Ltd' })])),
    'clients.filterOptions': () => ok({ people: [], partners: [], services: [], canAssign: true, canImport: true }),
    'enquiries.list': () => ok(page([row()]))
  })
  bridge.info = { ...bridge.info, switches: { ...FILES_AND_MESSAGES, ...switches } }
  useRouter.getState().navigate('clients', tab ? { tab } : {})
  const Routed = (): JSX.Element => <ClientsScreen params={useRouter((s) => s.location.params)} />
  renderWithApp(<Routed />)
  return { bridge, user: userEvent.setup() }
}
const tabs = (): Array<string | null> => screen.queryAllByRole('tab').map((t) => t.textContent)

describe('the lists beside the client list', () => {
  it('are those whose switches are on', async () => {
    for (const [enquiries, clientFolders, expected] of [[true, true, ['Clients', 'Enquiries', 'Files']], [true, false, ['Clients', 'Enquiries']], [false, true, ['Clients', 'Files']], [false, false, []]] as const) {
      open(null, { enquiries, clientFolders })
      await screen.findByRole('table', { name: 'Clients' })
      expect(tabs()).toEqual(expected)
      cleanup()
    }
  })

  it('open from the strip and from the route, and give way to the client list again', async () => {
    const { user } = open('enquiries', { enquiries: true, clientFolders: false })
    expect(await screen.findByRole('table', { name: 'Enquiries' })).toBeTruthy()
    expect(screen.queryByRole('table', { name: 'Clients' })).toBeNull()
    await user.click(screen.getByRole('tab', { name: 'Clients' }))
    expect(await screen.findByRole('table', { name: 'Clients' })).toBeTruthy()
    expect(useRouter.getState().location.params).toEqual({})
    await user.click(screen.getByRole('tab', { name: 'Enquiries' }))
    expect(await screen.findByRole('table', { name: 'Enquiries' })).toBeTruthy()
    expect(useRouter.getState().location.params).toEqual({ tab: 'enquiries' })
  })

  it('are not reached by a route while their switch is off', async () => {
    const { bridge } = open('enquiries', { enquiries: false, clientFolders: true })
    expect(await screen.findByRole('table', { name: 'Clients' })).toBeTruthy()
    expect(screen.getByRole('tab', { name: 'Clients' }).getAttribute('aria-selected')).toBe('true')
    expect(callsTo(bridge, 'enquiries.list')).toEqual([])
  })
})
