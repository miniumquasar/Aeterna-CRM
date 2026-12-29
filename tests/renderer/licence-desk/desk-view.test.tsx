// @vitest-environment jsdom
/**
 * The Licence Desk's frame and its container (P4.39): DeskView with props,
 * then App with a stand-in for window.desk, read as a person would see the
 * window. Made-up firms only.
 */
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { ACTIONS, type DeskBridge, type DeskStatus, type LicenceRow } from '../../../tools/licence-desk/contract'
import { App } from '../../../tools/licence-desk/renderer/src/App'
import { DeskView, signingKeyLine, type DeskViewProps } from '../../../tools/licence-desk/renderer/src/DeskView'

afterEach(() => {
  cleanup()
  delete (window as { desk?: DeskBridge }).desk
})

const HOME = '/made-up/a long way down/to the licensing folder'
const status = (signingKeys: number[], over: Partial<DeskStatus> = {}): DeskStatus => ({ home: HOME, signingKeys, register: { ok: true, lines: 1 }, version: '1.0.0', ...over })

const row: LicenceRow = {
  id: '1',
  label: '000001',
  serial: 1,
  keyId: 0,
  kind: 'licence',
  firm: 'Made Up Ltd',
  covers: '1 January 2027 to 31 December 2027',
  machineCode: null,
  reference: null,
  state: 'current',
  withdrawn: null
}

function frame(over: Partial<DeskViewProps> = {}) {
  const props: DeskViewProps = {
    status: status([0]),
    list: { ok: true, rows: [row] },
    page: 'licences',
    action: null,
    values: {},
    secrets: { passphrase: '', passphraseAgain: '', hmrcSecret: '', hmrcSecretAgain: '' },
    result: null,
    busy: false,
    filter: '',
    copied: null,
    open: vi.fn(),
    setValue: vi.fn(),
    setSecret: vi.fn(),
    submit: vi.fn(),
    setFilter: vi.fn(),
    copy: vi.fn(),
    openFor: vi.fn(),
    chooseFolder: vi.fn(),
    openFolder: vi.fn(),
    ...over
  }
  render(<DeskView {...props} />)
  return props
}

describe('DeskView', () => {
  it('lists the pages as buttons in a nav, the open one marked, and opens the one pressed', () => {
    const props = frame()
    const nav = screen.getByRole('navigation', { name: 'Pages' })
    const buttons = within(nav).getAllByRole('button')
    expect(buttons.map((b) => b.textContent)).toEqual(['Licences', ...ACTIONS.map((a) => a.nav)])
    expect(buttons.filter((b) => b.getAttribute('aria-current') === 'page').map((b) => b.textContent)).toEqual(['Licences'])
    fireEvent.click(within(nav).getByRole('button', { name: 'Renew' }))
    expect(props.open).toHaveBeenCalledWith('renew')
  })

  it('shows the folder’s whole path with Change folder… and Open folder, the signing key and the version', () => {
    const props = frame()
    expect(screen.getByText(HOME).tagName).toBe('CODE')
    fireEvent.click(screen.getByRole('button', { name: 'Change folder…' }))
    expect(props.chooseFolder).toHaveBeenCalledTimes(1)
    fireEvent.click(screen.getByRole('button', { name: 'Open folder' }))
    expect(props.openFolder).toHaveBeenCalledTimes(1)
    expect(screen.getByText('Signing key 0.')).toBeTruthy()
    expect(screen.getByRole('contentinfo').textContent).toBe('Version 1.0.0. For Bitopi only: this tool is never given to a firm.')
    expect(screen.queryByRole('alert')).toBeNull()
  })

  it('says what the folder holds to sign with', () => {
    expect(signingKeyLine([])).toBe('No signing key in this folder yet. Create one before issuing anything.')
    expect(signingKeyLine([0])).toBe('Signing key 0.')
    expect(signingKeyLine([0, 1])).toBe('Signing keys 0 and 1. New keys are signed with 1.')
    expect(signingKeyLine([0, 1, 4])).toBe('Signing keys 0, 1 and 4. New keys are signed with 4.')
    frame({ status: status([]) })
    expect(screen.getByText(/No signing key in this folder yet/)).toBeTruthy()
  })

  it('warns when the register can’t be trusted, and says it is reading before the folder is known', () => {
    frame({ status: status([0], { register: { ok: false, error: 'Register line 2 fails its integrity check' } }), list: { ok: false, error: 'Register line 2 fails its integrity check' } })
    const alerts = screen.getAllByRole('alert').map((a) => a.textContent ?? '')
    expect(alerts.some((text) => text.includes('can’t be trusted, so nothing can be issued from it'))).toBe(true)
    cleanup()
    frame({ status: null, list: null })
    expect(screen.getByText('Reading the licensing folder…')).toBeTruthy()
    expect(screen.queryByRole('button', { name: 'Change folder…' })).toBeNull()
    expect(screen.getByRole('contentinfo').textContent).toBe('For Bitopi only: this tool is never given to a firm.')
  })

  it('draws the list on Licences and hands its presses on', () => {
    const props = frame()
    expect(screen.getByRole('heading', { level: 1, name: 'Licences' })).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'Renew 000001, Made Up Ltd' }))
    expect(props.openFor).toHaveBeenLastCalledWith('renew', row)
    fireEvent.click(screen.getByRole('button', { name: 'Send 000001, Made Up Ltd again' }))
    expect(props.openFor).toHaveBeenLastCalledWith('show', row)
    fireEvent.click(screen.getByRole('button', { name: 'Withdraw 000001, Made Up Ltd' }))
    expect(props.openFor).toHaveBeenLastCalledWith('withdraw', row)
    fireEvent.change(screen.getByLabelText('Find a firm, a number or a reference'), { target: { value: 'made' } })
    expect(props.setFilter).toHaveBeenCalledWith('made')
    cleanup()
    const empty = frame({ list: { ok: true, rows: [] } })
    fireEvent.click(screen.getByRole('button', { name: 'Issue the first licence' }))
    expect(empty.open).toHaveBeenCalledWith('issue')
  })

  it('draws the open action’s form and hands its changes on', () => {
    const issue = ACTIONS.find((a) => a.id === 'issue')
    const props = frame({ page: 'issue', action: issue })
    expect(screen.getByRole('heading', { level: 1, name: 'Issue a licence to a new firm' })).toBeTruthy()
    expect(within(screen.getByRole('navigation')).getByRole('button', { name: 'New licence' }).getAttribute('aria-current')).toBe('page')
    fireEvent.change(screen.getByLabelText('Firm’s name'), { target: { value: 'Made Up Ltd' } })
    expect(props.setValue).toHaveBeenCalledWith('firm', 'Made Up Ltd')
    fireEvent.change(screen.getByLabelText('Passphrase'), { target: { value: 'typed' } })
    expect(props.setSecret).toHaveBeenCalledWith('passphrase', 'typed')
    fireEvent.click(screen.getByRole('button', { name: 'Issue licence' }))
    expect(props.submit).toHaveBeenCalledTimes(1)
    expect(screen.getAllByRole('main')).toHaveLength(1)
  })
})

describe('App', () => {
  const bridge = (signingKeys: number[]): DeskBridge => {
    const fake: DeskBridge = {
      status: vi.fn(async () => status(signingKeys)),
      licences: vi.fn(async () => ({ ok: true as const, rows: signingKeys.length ? [row] : [] })),
      run: vi.fn(async () => ({ ok: false as const, error: 'not used' })),
      chooseFolder: vi.fn(async () => null),
      saveTrustFile: vi.fn(async () => null),
      copy: vi.fn(async () => undefined),
      openFolder: vi.fn(async () => undefined)
    }
    window.desk = fake
    return fake
  }

  it('opens on the list when the folder has a signing key, and a row’s Renew opens Renew with its number', async () => {
    bridge([0])
    render(<App />)
    await waitFor(() => expect(screen.getByRole('table')).toBeTruthy())
    expect(screen.getByText('Signing key 0.')).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'Renew 000001, Made Up Ltd' }))
    expect(screen.getByRole('heading', { level: 1, name: 'Renew a firm’s licence' })).toBeTruthy()
    expect((screen.getByLabelText('Licence number') as HTMLInputElement).value).toBe('1')
  })

  it('brings each new result into view once, and moves nothing for typing, copying or a change of page', async () => {
    const fake = bridge([0])
    const issued = { ok: true as const, output: 'o', summary: 'Licence 000001 for Made Up Ltd', message: 'm\n\nAAAA', key: 'AAAA' }
    vi.mocked(fake.run).mockResolvedValueOnce(issued).mockResolvedValueOnce({ ok: false, error: 'There is no licence 9 in the register.' })
    const seen: Array<[string, ScrollIntoViewOptions]> = []
    Element.prototype.scrollIntoView = function (this: Element, options?: boolean | ScrollIntoViewOptions) {
      seen.push([this.id, options as ScrollIntoViewOptions])
    }
    try {
      render(<App />)
      await waitFor(() => expect(screen.getByRole('table')).toBeTruthy())
      fireEvent.click(screen.getByRole('button', { name: 'Send 000001, Made Up Ltd again' }))
      expect(seen).toEqual([])

      fireEvent.click(screen.getByRole('button', { name: 'Show key' }))
      await waitFor(() => expect(screen.getByRole('status')).toBeTruthy())
      expect(seen).toEqual([['action-result', { block: 'start', behavior: 'smooth' }]])

      fireEvent.change(screen.getByLabelText('Licence number'), { target: { value: '9' } })
      fireEvent.click(screen.getByRole('button', { name: 'Copy key' }))
      await waitFor(() => expect(screen.getByText('Key copied.')).toBeTruthy())
      fireEvent.click(within(screen.getByRole('navigation')).getByRole('button', { name: 'Licences' }))
      fireEvent.click(within(screen.getByRole('navigation')).getByRole('button', { name: 'Send a key again' }))
      expect(screen.getByRole('status')).toBeTruthy()
      expect(seen).toHaveLength(1)

      // A refusal is a new result too.
      fireEvent.click(screen.getByRole('button', { name: 'Show key' }))
      await waitFor(() => expect(screen.getByRole('alert')).toBeTruthy())
      expect(seen.map(([id]) => id)).toEqual(['action-result', 'action-result'])
    } finally {
      delete (Element.prototype as { scrollIntoView?: unknown }).scrollIntoView
    }
  })

  it('opens on Signing key and says what to do first when the folder has none', async () => {
    bridge([])
    render(<App />)
    await waitFor(() => expect(screen.getByRole('heading', { level: 1, name: 'Create a signing key' })).toBeTruthy())
    expect(screen.getByText(/No signing key in this folder yet/)).toBeTruthy()
    expect(within(screen.getByRole('navigation')).getByRole('button', { name: 'Signing key' }).getAttribute('aria-current')).toBe('page')
  })
})
