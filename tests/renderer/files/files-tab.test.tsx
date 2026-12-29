// @vitest-environment jsdom
/**
 * P11.59a: the Clients screen's two tabs, Clients and Files, behind the
 * `clientFolders` switch (02_AppFlow §11.4), against a stand-in API. With
 * the switch on, a strip stands under the screen's title, the route chooses
 * the tab, and the Files tab draws the list of every client's files; with it
 * off there is no strip and the screen is as it always was, whatever the
 * route says. Made-up clients and files only.
 */
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { cleanup, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import type { FileSearchPage, FoundFile } from '@shared/contracts/files'
import type { Role } from '@shared/domain/roles'
import ClientsScreen from '@renderer/screens/clients/ClientsScreen'
import { useClientList } from '@renderer/screens/clients/listState'
import { useFilesList } from '@renderer/screens/files/useFilesTab'
import { useRouter } from '@renderer/stores/router'
import { listItem, page } from '../clients/kit'
import { licenceStatus } from '../licence/fixtures'
import { callsTo, file, installBridge, ok, renderWithApp, TAGS, type Answer } from './kit'

beforeEach(() => {
  useRouter.getState().reset()
  useClientList.getState().reset()
  useFilesList.getState().reset()
})

afterEach(() => {
  cleanup()
  delete window.aeterna
  window.sessionStorage.clear()
})

const ALDER = { id: 7, code: 'CL0007', name: 'Alder Ltd' }
const BIRCH = { id: 8, code: 'CL0008', name: 'Birch & Co' }
const found = (over: Partial<FoundFile> & { client?: FoundFile['client'] } = {}): FoundFile => {
  const { sameContent: _none, ...rest } = file(over)
  return { ...rest, client: over.client ?? ALDER }
}
const filesPage = (rows: FoundFile[], over: Partial<FileSearchPage> = {}): FileSearchPage => ({ rows, total: rows.length, page: 1, pageSize: 50, pages: 1, sort: { by: 'name', dir: 'asc' }, ...over })

/** The Clients screen on a stand-in API, with client folders switched on or off, as a person of a role. */
function open(params: Record<string, string>, switchedOn: boolean, role: Role = 'partner', over: Record<string, Answer> = {}) {
  const bridge = installBridge(
    {
      'licence.status': () => ok(licenceStatus()),
      'clients.list': () => ok(page([listItem({ id: 7, code: 'CL0007', name: 'Alder Ltd' })])),
      'clients.filterOptions': () => ok({ people: [], partners: [], services: [], canAssign: role !== 'staff', canImport: role !== 'staff' }),
      'fileTags.list': () => ok(TAGS),
      'fileLocation.get': () => ok({ state: 'ready' }),
      'files.search': () => ok(filesPage([found({ id: 1, fileName: 'Accounts 2026.pdf' }), found({ id: 2, fileName: 'Bank letter.docx', extension: 'docx', client: BIRCH })])),
      ...over
    },
    role
  )
  bridge.info = { ...bridge.info, switches: { clientFolders: switchedOn } }
  useRouter.getState().navigate('clients', params)
  const Routed = (): JSX.Element => <ClientsScreen params={useRouter((s) => s.location.params)} />
  renderWithApp(<Routed />)
  return { bridge, user: userEvent.setup() }
}

describe('the Clients screen with client folders switched off', () => {
  it('has no tabs, and shows the client list whatever the route says', async () => {
    const { bridge } = open({ tab: 'files' }, false)
    expect(await screen.findByRole('table', { name: 'Clients' })).toBeTruthy()
    expect(screen.queryByRole('tablist')).toBeNull()
    expect(screen.queryByRole('tab')).toBeNull()
    expect(screen.getByRole('searchbox', { name: 'Search clients' })).toBeTruthy()
    expect(callsTo(bridge, 'files.search')).toEqual([])
    expect(callsTo(bridge, 'fileLocation.get')).toEqual([])
  })
})

describe('the Clients screen with client folders switched on', () => {
  it('draws Clients and Files as tabs under its title, with the client list first', async () => {
    const { bridge } = open({}, true)
    const strip = await screen.findByRole('tablist', { name: 'Clients' })
    expect(within(strip).getAllByRole('tab').map((tab) => [tab.textContent, tab.getAttribute('aria-selected')])).toEqual([
      ['Clients', 'true'],
      ['Files', 'false']
    ])
    // The title stands above the strip, and the list, with its search and filters, in the tab's panel.
    const title = screen.getByRole('heading', { level: 1, name: 'Clients' })
    expect(title.compareDocumentPosition(strip) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
    const panel = screen.getByRole('tabpanel')
    expect(await within(panel).findByRole('table', { name: 'Clients' })).toBeTruthy()
    expect(within(panel).getByRole('searchbox', { name: 'Search clients' })).toBeTruthy()
    expect(within(panel).queryByRole('heading', { level: 1 })).toBeNull()
    // The files are not asked for until their tab is shown.
    expect(callsTo(bridge, 'files.search')).toEqual([])
  })

  it('shows the Files list when the route asks for it, under the same title and buttons', async () => {
    open({ tab: 'files' }, true)
    const panel = await screen.findByRole('tabpanel')
    const table = await within(panel).findByRole('table', { name: 'Files' })
    expect(screen.getByRole('tab', { name: 'Files' }).getAttribute('aria-selected')).toBe('true')
    expect(await within(table).findByText('Accounts 2026.pdf')).toBeTruthy()
    expect(within(table).getByText('Birch & Co')).toBeTruthy()
    expect(screen.getByRole('heading', { level: 1, name: 'Clients' })).toBeTruthy()
    expect(screen.getByRole('button', { name: 'Add a client' })).toBeTruthy()
    // The client list's own search, filters and table are the other tab's.
    expect(screen.queryByRole('searchbox', { name: 'Search clients' })).toBeNull()
    expect(screen.queryByRole('table', { name: 'Clients' })).toBeNull()
    // The route keeps its tab: the client list takes nothing of it for a filter.
    expect(useRouter.getState().location).toEqual({ id: 'clients', params: { tab: 'files' } })
  })

  it('still adds a client from the Files tab: the screen’s dialogs are drawn on both', async () => {
    const { user } = open({ tab: 'files' }, true)
    await screen.findByRole('table', { name: 'Files' })
    await user.click(screen.getByRole('button', { name: 'Add a client' }))
    expect(await screen.findByRole('dialog', { name: 'Add a client' })).toBeTruthy()
  })

  it('goes from one tab to the other by the route, with a click and with the arrow keys', async () => {
    const { user } = open({}, true)
    await screen.findByRole('table', { name: 'Clients' })
    await user.click(screen.getByRole('tab', { name: 'Files' }))
    expect(useRouter.getState().location).toEqual({ id: 'clients', params: { tab: 'files' } })
    expect(await screen.findByRole('table', { name: 'Files' })).toBeTruthy()
    // ← from Files is Clients, and the route says so with no tab at all.
    screen.getByRole('tab', { name: 'Files' }).focus()
    await user.keyboard('{ArrowLeft}')
    expect(useRouter.getState().location).toEqual({ id: 'clients', params: {} })
    expect(await screen.findByRole('table', { name: 'Clients' })).toBeTruthy()
    await user.keyboard('{ArrowRight}')
    expect(useRouter.getState().location).toEqual({ id: 'clients', params: { tab: 'files' } })
  })

  it('treats any other tab in the route as the client list', async () => {
    open({ tab: 'elsewhere' }, true)
    expect(await screen.findByRole('table', { name: 'Clients' })).toBeTruthy()
    expect(screen.getByRole('tab', { name: 'Clients' }).getAttribute('aria-selected')).toBe('true')
  })

  it('shows a member of staff what the main process answers them, and asks for no client by name', async () => {
    const theirs = filesPage([found({ id: 1, fileName: 'Accounts 2026.pdf' })])
    const { bridge } = open({ tab: 'files' }, true, 'staff', { 'files.search': () => ok(theirs) })
    const table = await screen.findByRole('table', { name: 'Files' })
    await waitFor(() => expect(within(table).getAllByRole('row')).toHaveLength(2))
    expect(within(table).getByText('Alder Ltd')).toBeTruthy()
    expect(within(table).queryByText('Birch & Co')).toBeNull()
    expect(screen.getByText('1–1 of 1 file')).toBeTruthy()
    // Whose files a person sees is the main process's to decide: the screen sends a page, and no client.
    expect(callsTo(bridge, 'files.search')).toEqual([{ page: 1 }])
  })
})
