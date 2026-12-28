// @vitest-environment jsdom
/**
 * The Licence Desk window's state hook (tools/licence-desk/renderer/src/useDesk.ts,
 * P4.37), with a stand-in for window.desk: what it reads on opening, what it
 * sends, what it keeps and what it forgets. Made-up firms and secrets only.
 */
import { act, renderHook, waitFor } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi, type Mock } from 'vitest'
import type { DeskBridge, DeskStatus, LicenceRow, RunRequest, RunResult } from '../../../tools/licence-desk/contract'
import { numberOf, useDesk } from '../../../tools/licence-desk/renderer/src/useDesk'

const HOME = '/made-up/licensing'
const status = (signingKeys: number[], home = HOME): DeskStatus => ({ home, signingKeys, register: { ok: true, lines: 2 }, version: '1.0.0' })

const row = (over: Partial<LicenceRow> = {}): LicenceRow => ({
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
  withdrawn: null,
  ...over
})

const issued: RunResult = { ok: true, output: 'Licence 000002 for Made Up Ltd', summary: 'Licence 000002 for Made Up Ltd', message: 'Your key\n\nAAAA-BBBB', key: 'AAAA-BBBB' }

/** A stand-in bridge whose answers a test can change. */
function bridge(over: Partial<DeskBridge> = {}) {
  const fake = {
    status: vi.fn<DeskBridge['status']>(async () => status([0])),
    licences: vi.fn<DeskBridge['licences']>(async () => ({ ok: true, rows: [row()] })),
    run: vi.fn<DeskBridge['run']>(async () => issued),
    chooseFolder: vi.fn<DeskBridge['chooseFolder']>(async () => null),
    saveTrustFile: vi.fn<DeskBridge['saveTrustFile']>(async () => null),
    copy: vi.fn<DeskBridge['copy']>(async () => undefined),
    openFolder: vi.fn<DeskBridge['openFolder']>(async () => undefined)
  }
  for (const [name, answer] of Object.entries(over)) (fake[name as keyof typeof fake] as Mock).mockImplementation(answer as never)
  window.desk = fake
  return fake
}

/** The hook, once it has read the folder. */
async function opened() {
  const hook = renderHook(() => useDesk())
  await waitFor(() => expect(hook.result.current.status).not.toBeNull())
  return hook
}

beforeEach(() => {
  delete (window as { desk?: DeskBridge }).desk
})

describe('useDesk: opening', () => {
  it('reads the folder’s status and the list, and opens the list when there is a signing key', async () => {
    const fake = bridge()
    const { result } = await opened()
    expect(fake.status).toHaveBeenCalledTimes(1)
    expect(fake.licences).toHaveBeenCalledTimes(1)
    expect(result.current).toMatchObject({ page: 'licences', action: null, status: status([0]), list: { ok: true, rows: [row()] }, busy: false, result: null })
  })

  it('opens Signing key when the folder has none', async () => {
    bridge({ status: vi.fn(async () => status([])) })
    const { result } = await opened()
    expect(result.current.page).toBe('setup')
    expect(result.current.action?.command).toBe('init')
  })
})

describe('useDesk: sending an action', () => {
  it('sends the fields and the passphrase once, shows the result, clears the secrets and the fields, and reads the list again', async () => {
    const fake = bridge()
    const { result } = await opened()
    act(() => result.current.open('issue'))
    act(() => result.current.setValue('firm', 'Made Up Ltd'))
    act(() => result.current.setValue('new-account', true))
    act(() => result.current.setSecret('passphrase', 'a made-up passphrase'))
    expect(result.current.values).toEqual({ firm: 'Made Up Ltd', 'new-account': true })
    expect(result.current.secrets.passphrase).toBe('a made-up passphrase')

    act(() => result.current.submit())
    // Sent, and already forgotten, before the answer comes back.
    expect(result.current.busy).toBe(true)
    expect(result.current.secrets).toEqual({ passphrase: '', passphraseAgain: '', hmrcSecret: '', hmrcSecretAgain: '' })
    await waitFor(() => expect(result.current.busy).toBe(false))

    expect(fake.run).toHaveBeenCalledTimes(1)
    expect(fake.run).toHaveBeenCalledWith({ action: 'issue', values: { firm: 'Made Up Ltd', 'new-account': true }, passphrase: 'a made-up passphrase' })
    expect(result.current.result).toEqual(issued)
    expect(result.current.values).toEqual({})
    expect(fake.status).toHaveBeenCalledTimes(2)
    expect(fake.licences).toHaveBeenCalledTimes(2)
  })

  it('sends only the secrets the action needs', async () => {
    const fake = bridge()
    const { result } = await opened()
    const everySecret = (): void => {
      for (const name of ['passphrase', 'passphraseAgain', 'hmrcSecret', 'hmrcSecretAgain'] as const) act(() => result.current.setSecret(name, `made-up ${name}`))
    }
    const sent = async (page: 'show' | 'setup' | 'hmrc-block'): Promise<RunRequest> => {
      act(() => result.current.open(page))
      everySecret()
      act(() => result.current.submit())
      await waitFor(() => expect(result.current.busy).toBe(false))
      return fake.run.mock.calls.at(-1)?.[0] as RunRequest
    }
    expect(await sent('show')).toEqual({ action: 'show', values: {} })
    expect(await sent('setup')).toEqual({ action: 'setup', values: {}, passphrase: 'made-up passphrase', passphraseAgain: 'made-up passphraseAgain' })
    expect(await sent('hmrc-block')).toEqual({
      action: 'hmrc-block',
      values: {},
      passphrase: 'made-up passphrase',
      hmrcSecret: 'made-up hmrcSecret',
      hmrcSecretAgain: 'made-up hmrcSecretAgain'
    })
  })

  it('keeps the fields and shows the reason when the action is refused, and doesn’t read the list again', async () => {
    const refused: RunResult = { ok: false, error: 'Made Up Ltd already has licence 000001.' }
    const fake = bridge({ run: vi.fn(async () => refused) })
    const { result } = await opened()
    act(() => result.current.open('issue'))
    act(() => result.current.setValue('firm', 'Made Up Ltd'))
    act(() => result.current.setSecret('passphrase', 'a made-up passphrase'))
    act(() => result.current.submit())
    await waitFor(() => expect(result.current.busy).toBe(false))
    expect(result.current.result).toEqual(refused)
    expect(result.current.values).toEqual({ firm: 'Made Up Ltd' })
    expect(result.current.secrets.passphrase).toBe('')
    expect(fake.licences).toHaveBeenCalledTimes(1)
  })

  it('keeps the fields of an action that changes nothing, and doesn’t read the list again', async () => {
    const fake = bridge({ run: vi.fn(async (): Promise<RunResult> => ({ ok: true, output: 'Valid licence', summary: 'Valid licence', message: null, key: null })) })
    const { result } = await opened()
    act(() => result.current.open('check'))
    act(() => result.current.setValue('key', 'AAAA-BBBB'))
    act(() => result.current.submit())
    await waitFor(() => expect(result.current.busy).toBe(false))
    expect(result.current.values).toEqual({ key: 'AAAA-BBBB' })
    expect(fake.licences).toHaveBeenCalledTimes(1)
  })

  it('doesn’t send a second time while the first is running', async () => {
    let answer: (r: RunResult) => void = () => undefined
    const fake = bridge({ run: vi.fn(() => new Promise<RunResult>((resolve) => (answer = resolve))) })
    const { result } = await opened()
    act(() => result.current.open('show'))
    act(() => result.current.submit())
    act(() => result.current.submit())
    expect(fake.run).toHaveBeenCalledTimes(1)
    await act(async () => answer(issued))
    await waitFor(() => expect(result.current.busy).toBe(false))
  })

  it('says so when the main process can’t be reached', async () => {
    bridge({ run: vi.fn(async () => Promise.reject(new Error('gone'))) })
    const { result } = await opened()
    act(() => result.current.open('show'))
    act(() => result.current.submit())
    await waitFor(() => expect(result.current.busy).toBe(false))
    expect(result.current.result).toEqual({ ok: false, error: expect.stringMatching(/couldn’t reach its own main process/) })
  })

  it('saves the trust file through its own call, and shows nothing when no place was chosen', async () => {
    const saved: RunResult = { ok: true, output: 'Wrote /made-up/public-keys.ts', summary: 'Wrote /made-up/public-keys.ts', message: null, key: null }
    const fake = bridge()
    const { result } = await opened()
    act(() => result.current.open('trust-file'))
    act(() => result.current.submit())
    await waitFor(() => expect(result.current.busy).toBe(false))
    expect(fake.run).not.toHaveBeenCalled()
    expect(result.current.result).toBeNull()

    fake.saveTrustFile.mockResolvedValueOnce(saved)
    act(() => result.current.submit())
    await waitFor(() => expect(result.current.result).toEqual(saved))
  })
})

describe('useDesk: pages, rows and the folder', () => {
  it('keeps each action’s fields and result when another page is opened, and forgets the secrets', async () => {
    bridge()
    const { result } = await opened()
    act(() => result.current.open('renew'))
    act(() => result.current.setValue('serial', '1'))
    act(() => result.current.setSecret('passphrase', 'a made-up passphrase'))
    act(() => result.current.open('licences'))
    expect(result.current.values).toEqual({})
    expect(result.current.secrets.passphrase).toBe('')
    act(() => result.current.open('renew'))
    expect(result.current.values).toEqual({ serial: '1' })
    expect(result.current.secrets.passphrase).toBe('')
    // On the list nothing is typed into an action.
    act(() => result.current.open('licences'))
    act(() => result.current.setValue('serial', '9'))
    act(() => result.current.open('renew'))
    expect(result.current.values).toEqual({ serial: '1' })
  })

  it('opens Renew, Send again or Withdraw for a row with its number filled in and no old result', async () => {
    bridge()
    const { result } = await opened()
    act(() => result.current.open('renew'))
    act(() => result.current.submit())
    await waitFor(() => expect(result.current.result).toEqual(issued))
    act(() => result.current.openFor('renew', row({ serial: 12, label: '000012' })))
    expect(result.current).toMatchObject({ page: 'renew', values: { serial: '12' }, result: null })
    act(() => result.current.openFor('withdraw', row({ serial: 12 })))
    expect(result.current).toMatchObject({ page: 'withdraw', values: { serial: '12' } })
    act(() => result.current.openFor('show', row({ serial: 12 })))
    expect(result.current).toMatchObject({ page: 'show', values: { serial: '12' } })
  })

  it('writes a row’s number with its signing key when another key has issued the same number', () => {
    const underKey0 = row({ id: '1', serial: 1, keyId: 0 })
    const underKey1 = row({ id: '2', serial: 1, keyId: 1, label: '1/000001' })
    const alone = row({ id: '3', serial: 2, keyId: 1, label: '1/000002' })
    const block = row({ id: '4', serial: 2, keyId: 0, kind: 'hmrc-block' })
    const rows = [underKey0, underKey1, alone, block]
    expect([numberOf(underKey0, rows), numberOf(underKey1, rows), numberOf(alone, rows)]).toEqual(['0/1', '1/1', '2'])
  })

  it('copies the result’s message or key and says which', async () => {
    const fake = bridge()
    const { result } = await opened()
    act(() => result.current.copy('key'))
    expect(fake.copy).not.toHaveBeenCalled()
    act(() => result.current.open('show'))
    act(() => result.current.submit())
    await waitFor(() => expect(result.current.result).toEqual(issued))
    act(() => result.current.copy('key'))
    await waitFor(() => expect(result.current.copied).toBe('key'))
    expect(fake.copy).toHaveBeenLastCalledWith('AAAA-BBBB')
    act(() => result.current.copy('message'))
    await waitFor(() => expect(result.current.copied).toBe('message'))
    expect(fake.copy).toHaveBeenLastCalledWith('Your key\n\nAAAA-BBBB')
    act(() => result.current.open('licences'))
    expect(result.current.copied).toBeNull()
  })

  it('reads another folder afresh: nothing typed or shown for the old one stays', async () => {
    const fake = bridge()
    const { result } = await opened()
    act(() => result.current.open('show'))
    act(() => result.current.setValue('serial', '1'))
    act(() => result.current.submit())
    await waitFor(() => expect(result.current.result).toEqual(issued))

    // Nothing chosen: nothing changes.
    act(() => result.current.chooseFolder())
    await waitFor(() => expect(fake.chooseFolder).toHaveBeenCalledTimes(1))
    expect(result.current).toMatchObject({ page: 'show', values: { serial: '1' }, result: issued })

    const other = status([], '/made-up/other')
    fake.chooseFolder.mockResolvedValueOnce(other)
    fake.status.mockResolvedValue(other)
    fake.licences.mockResolvedValue({ ok: true, rows: [] })
    act(() => result.current.chooseFolder())
    await waitFor(() => expect(result.current.status).toEqual(other))
    expect(result.current).toMatchObject({ page: 'setup', values: {}, result: null, list: { ok: true, rows: [] } })
    act(() => result.current.open('show'))
    expect(result.current.values).toEqual({})
    expect(result.current.result).toBeNull()

    act(() => result.current.openFolder())
    expect(fake.openFolder).toHaveBeenCalledTimes(1)
    act(() => result.current.setFilter('made'))
    expect(result.current.filter).toBe('made')
  })
})
