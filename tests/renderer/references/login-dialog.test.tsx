// @vitest-environment jsdom
/**
 * Storing a login, with a fake main process (P3.115a, §3H): a new client
 * login with its one password to start with, the platform asked for before
 * anything is sent, the fields and only the secrets typed sent with the
 * owner and client, a login opened sending its id, main's refusal put by
 * its field, by a secret's row or under the fields, a government sign-in
 * held back while the practice's switch is off or the client's permission
 * isn't on record, the save held back while a secret is typed and the vault
 * is locked, and Remove asking first. It pins the dialog as it was before
 * P3.115b moved it onto useLoginDialog() and LoginDialogView. Made-up data
 * only.
 */
import { afterEach, describe, expect, it } from 'vitest'
import { cleanup, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import type { VaultEntry, VaultStatus } from '@shared/contracts/references'
import { GOVERNMENT_SIGN_IN_NEEDS_PERMISSION, GOVERNMENT_SIGN_IN_SWITCH_OFF } from '@shared/domain/reference-types'
import { LoginDialog, type LoginDialogProps } from '@renderer/screens/practice/LoginDialog'
import { Toaster } from '@renderer/components/layout/Toaster'
import { callsTo, installBridge, ok, refuse, renderWithApp } from '../clients/kit'

const CLIENT = { id: 1, name: 'Alder Bakeries Ltd', hasPermission: true }
const LOCKED_SENTENCE = 'Unlock the vault to store secrets; the login’s details save without them.'

function vault(over: Partial<VaultStatus> = {}): VaultStatus {
  return {
    setUp: true,
    unlocked: true,
    locksAt: '2026-10-27T10:15:00.000Z',
    keyVersion: 1,
    governmentSignIn: { allowed: true, changedBy: 'Pat Partner', changedAt: '2026-10-01T09:00:00.000Z' },
    sheet: { availableUntil: null, last: { at: '2026-10-01T09:05:00.000Z', by: 'Pat Partner', method: 'print', keyVersion: 1 }, outOfDate: false },
    pausedUntil: null,
    counts: { logins: 2, clientsWithPermission: 1, toFollowUp: 1 },
    can: { manage: true, setUp: false, administer: true },
    ...over
  }
}

function login(over: Partial<VaultEntry> = {}): VaultEntry {
  return {
    id: 20,
    owner: 'client',
    clientId: 1,
    kind: 'other',
    kindLabel: 'Other',
    platform: 'NEST',
    loginId: 'office@alder.example',
    url: null,
    flags: [],
    notes: null,
    secrets: [{ id: 31, field: 'password', fieldLabel: 'Password', label: '', revealCount: 0, lastRevealedAt: null, lastRevealedBy: null, current: true, updatedAt: '2026-10-20T10:00:00.000Z' }],
    updatedAt: '2026-10-20T10:00:00.000Z',
    updatedBy: 'Morgan Manager',
    ...over
  }
}

function open(props: Partial<LoginDialogProps> = {}): { closed: () => number } {
  let closed = 0
  renderWithApp(
    <>
      <LoginDialog owner="client" client={CLIENT} entry={null} vault={vault()} onClose={() => closed++} {...props} />
      <Toaster />
    </>
  )
  return { closed: () => closed }
}

const save = (): HTMLButtonElement => screen.getByTestId('login-save') as HTMLButtonElement
const box = (name: string | RegExp): HTMLInputElement => screen.getByRole('textbox', { name }) as HTMLInputElement
const kinds = (): HTMLSelectElement[] => screen.getAllByRole('combobox', { name: 'Kind of secret' }) as HTMLSelectElement[]

afterEach(() => {
  cleanup()
  delete window.aeterna
})

describe('storing a new login', () => {
  it('asks for the platform, then sends the fields and the secrets typed with the owner and client', async () => {
    const bridge = installBridge({ 'vault.saveLogin': () => ok(login()) })
    const user = userEvent.setup()
    const dialog = open()
    expect(screen.getByRole('dialog', { name: 'Store a login for Alder Bakeries Ltd' })).toBeTruthy()
    expect(kinds().map((k) => k.value)).toEqual(['password'])

    await user.click(save())
    expect(await screen.findByText('Say which platform or website the login is for.')).toBeTruthy()
    expect(callsTo(bridge, 'vault.saveLogin')).toEqual([])

    await user.type(box('Platform'), 'NEST')
    expect(screen.queryByText('Say which platform or website the login is for.')).toBeNull()
    await user.type(box(/^User ID or email/), 'office@alder.example')
    await user.type(box(/^Sign-in page/), 'https://nest.example/login')
    await user.type(screen.getByLabelText('Password'), 'made-up-secret-1')
    // A second secret is a recovery word once a password is listed.
    await user.click(screen.getByRole('button', { name: 'Add a secret' }))
    expect(kinds().map((k) => k.value)).toEqual(['password', 'recovery_word'])
    await user.type(box('Recovery word'), 'made-up word')
    await user.type(screen.getAllByRole('textbox', { name: 'Label' })[1], 'Pat')
    await user.type(box(/^Notes/), 'Pension scheme')
    await user.click(save())

    await waitFor(() => expect(dialog.closed()).toBe(1))
    expect(callsTo(bridge, 'vault.saveLogin')).toEqual([
      {
        values: {
          platform: 'NEST',
          loginId: 'office@alder.example',
          url: 'https://nest.example/login',
          notes: 'Pension scheme',
          secrets: [
            { field: 'password', label: '', value: 'made-up-secret-1' },
            { field: 'recovery_word', label: 'Pat', value: 'made-up word' }
          ],
          owner: 'client',
          clientId: 1
        }
      }
    ])
    expect(await screen.findByText('Login for NEST stored')).toBeTruthy()
    expect(screen.getByText('2 secrets sealed in the vault.')).toBeTruthy()
  })

  it('puts main’s refusal by its field, by a secret’s row, or under the fields', async () => {
    const answers = [
      refuse('invalid', 'Give the whole address, starting https://.', 'url'),
      refuse('invalid', 'A recovery word is at most 100 characters.', 'secrets.1.value'),
      refuse('conflict', 'The vault locked before the login was stored.')
    ]
    let n = 0
    const bridge = installBridge({ 'vault.saveLogin': () => answers[n++] })
    const user = userEvent.setup()
    open()
    await user.type(box('Platform'), 'NEST')
    await user.type(box(/^Sign-in page/), 'nest.example')
    await user.type(screen.getByLabelText('Password'), 'made-up-secret-1')
    await user.click(screen.getByRole('button', { name: 'Add a secret' }))
    await user.type(box('Recovery word'), 'made-up word')

    await user.click(save())
    expect(await screen.findByText('Give the whole address, starting https://.')).toBeTruthy()
    expect(box(/^Sign-in page/).getAttribute('aria-invalid')).toBe('true')
    // A change to the field clears its refusal.
    await user.type(box(/^Sign-in page/), '/login')
    expect(screen.queryByText('Give the whole address, starting https://.')).toBeNull()

    await user.click(save())
    expect(await screen.findByText('A recovery word is at most 100 characters.')).toBeTruthy()
    expect(box('Recovery word').getAttribute('aria-invalid')).toBe('true')
    expect(screen.getByLabelText('Password').getAttribute('aria-invalid')).toBeNull()

    await user.click(save())
    const problem = await screen.findByText('The vault locked before the login was stored.')
    expect(save().getAttribute('aria-describedby')).toBe(problem.id)
    expect(callsTo(bridge, 'vault.saveLogin')).toHaveLength(3)
    expect(screen.getByRole('dialog', { name: 'Store a login for Alder Bakeries Ltd' })).toBeTruthy()
  })

  it('holds the save back while a secret is typed and the vault is locked', async () => {
    installBridge({})
    const user = userEvent.setup()
    open({ vault: vault({ unlocked: false, locksAt: null }) })
    expect(save().disabled).toBe(false)
    await user.type(screen.getByLabelText('Password'), 'made-up-secret-1')
    expect(screen.getByText(LOCKED_SENTENCE)).toBeTruthy()
    expect(save().disabled).toBe(true)

    await user.click(screen.getByRole('button', { name: 'Remove this secret from the form' }))
    expect(screen.queryByText(LOCKED_SENTENCE)).toBeNull()
    expect(screen.getByText('No secrets: the login is kept as a record only.')).toBeTruthy()
    expect(save().disabled).toBe(false)
  })
})

describe('a government sign-in', () => {
  it('is held back for a client whose permission isn’t on record', async () => {
    installBridge({})
    const user = userEvent.setup()
    open({ client: { ...CLIENT, hasPermission: false } })
    await user.type(box('Platform'), 'HMRC Government Gateway')
    expect(screen.getByText('Government sign-in')).toBeTruthy()
    expect(screen.getByText(GOVERNMENT_SIGN_IN_NEEDS_PERMISSION)).toBeTruthy()
    expect(save().disabled).toBe(true)
  })

  it('is stored for the practice with the note about each person’s own user', async () => {
    installBridge({})
    const user = userEvent.setup()
    open({ owner: 'practice', client: null })
    expect(screen.getByRole('dialog', { name: 'Store one of the practice’s logins' })).toBeTruthy()
    await user.type(box('Platform'), 'Agent services account')
    expect(screen.getByText('The practice’s own agent sign-in. Give each person their own user in the agent services account where you can.')).toBeTruthy()
    expect(save().disabled).toBe(false)
  })

  it('is held back while the practice’s switch is off, from the sign-in page too', async () => {
    installBridge({})
    const user = userEvent.setup()
    open({ owner: 'practice', client: null, vault: vault({ governmentSignIn: { allowed: false, changedBy: 'Pat Partner', changedAt: '2026-10-01T09:00:00.000Z' } }) })
    await user.type(box('Platform'), 'Tax portal')
    expect(screen.queryByText('Government sign-in')).toBeNull()
    await user.type(box(/^Sign-in page/), 'https://www.tax.service.gov.uk/account')
    expect(screen.getByText(GOVERNMENT_SIGN_IN_SWITCH_OFF)).toBeTruthy()
    expect(save().disabled).toBe(true)
  })
})

describe('a login opened', () => {
  it('sends its id with the details and only the secrets typed', async () => {
    const bridge = installBridge({ 'vault.saveLogin': () => ok(login({ loginId: 'payroll@alder.example' })) })
    const user = userEvent.setup()
    const dialog = open({ entry: login() })
    expect(screen.getByRole('dialog', { name: 'Edit the NEST login' })).toBeTruthy()
    expect(screen.getByText('Anything already stored and not listed here is kept.')).toBeTruthy()
    expect(screen.queryAllByRole('combobox', { name: 'Kind of secret' })).toHaveLength(0)
    expect(box('Platform').value).toBe('NEST')

    await user.clear(box(/^User ID or email/))
    await user.type(box(/^User ID or email/), 'payroll@alder.example')
    await user.click(screen.getByRole('button', { name: 'Add a secret' }))
    await user.selectOptions(kinds()[0], 'memorable_info')
    await user.type(screen.getByLabelText('Memorable information'), 'made-up place')
    // With no password listed, the next secret added is a password; left empty, it isn't sent.
    await user.click(screen.getByRole('button', { name: 'Add a secret' }))
    expect(kinds().map((k) => k.value)).toEqual(['memorable_info', 'password'])
    await user.click(screen.getByRole('button', { name: 'Save login' }))

    await waitFor(() => expect(dialog.closed()).toBe(1))
    expect(callsTo(bridge, 'vault.saveLogin')).toEqual([
      { id: 20, values: { platform: 'NEST', loginId: 'payroll@alder.example', url: null, notes: null, secrets: [{ field: 'memorable_info', label: '', value: 'made-up place' }] } }
    ])
    expect(await screen.findByText('Login saved')).toBeTruthy()
    expect(screen.getByText('1 secret sealed in the vault.')).toBeTruthy()
  })

  it('asks before Remove, then removes the login and closes', async () => {
    const bridge = installBridge({ 'vault.removeLogin': () => ok(undefined) })
    const user = userEvent.setup()
    const dialog = open({ entry: login() })

    await user.click(screen.getByRole('button', { name: 'Remove' }))
    let ask = await screen.findByRole('alertdialog', { name: 'Remove the NEST login?' })
    expect(within(ask).getByText('Everything stored with it goes too.')).toBeTruthy()
    await user.click(within(ask).getByRole('button', { name: 'Cancel' }))
    await waitFor(() => expect(screen.queryByRole('alertdialog')).toBeNull())
    expect(callsTo(bridge, 'vault.removeLogin')).toEqual([])

    await user.click(screen.getByRole('button', { name: 'Remove' }))
    ask = await screen.findByRole('alertdialog', { name: 'Remove the NEST login?' })
    await user.click(within(ask).getByRole('button', { name: 'Remove login' }))
    await waitFor(() => expect(dialog.closed()).toBe(1))
    expect(callsTo(bridge, 'vault.removeLogin')).toEqual([{ id: 20 }])
    expect(await screen.findByText('Login removed')).toBeTruthy()
  })
})
