// @vitest-environment jsdom
/**
 * Pasting a list of clients, with a fake main process (P3.99a, §3H): what
 * was read from the paste, the columns guessed from its headings with each
 * field in one column only, the names needed before the list is checked,
 * the rows sent to be checked and then added, main's refusal shown above
 * the buttons, too many rows refused before anything is sent, and the way
 * to Import for a partner. It pins the dialog as it was before P3.99b moved
 * it onto usePasteImportDialog() and PasteImportDialogView. Made-up data
 * only.
 */
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { cleanup, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import type { ImportPreview, ImportResult } from '@shared/contracts/clients'
import { PasteImportDialog } from '@renderer/screens/clients/PasteImportDialog'
import { useRouter } from '@renderer/stores/router'
import { callsTo, installBridge, ok, refuse, renderWithApp } from './kit'

const PASTED = 'Client name\tEmail\tPhone\nAlder Bakeries Ltd\toffice@alder.example\t01632 960001\nBirch & Sons\t\t01632 960002\n'

const SENT = {
  rows: [
    { name: 'Alder Bakeries Ltd', email: 'office@alder.example', phone: '01632 960001' },
    { name: 'Birch & Sons', phone: '01632 960002' }
  ],
  defaultType: 'partnership',
  assignedToId: 3
}

const PREVIEW: ImportPreview = {
  rows: [
    { index: 0, name: 'Alder Bakeries Ltd', type: 'company', typeFrom: 'name', status: 'active', ready: true, skipReason: null, notes: [] },
    { index: 1, name: 'Birch & Sons', type: 'partnership', typeFrom: 'default', status: 'active', ready: false, skipReason: 'A client with this name already exists: Birch & Sons (CL0002).', notes: [] }
  ],
  ready: 1,
  skipped: 1
}

const ADDED: ImportResult = { added: [{ index: 0, id: 41, code: 'CL0041', name: 'Alder Bakeries Ltd' }], skipped: [{ index: 1, name: 'Birch & Sons', reason: 'A client with this name already exists: Birch & Sons (CL0002).' }] }

const button = (name: string): HTMLButtonElement => screen.getByRole('button', { name }) as HTMLButtonElement
const column = (name: string): HTMLSelectElement => screen.getByRole('combobox', { name }) as HTMLSelectElement

async function paste(user: ReturnType<typeof userEvent.setup>, text: string): Promise<void> {
  await user.click(screen.getByTestId('paste-text'))
  await user.paste(text)
}

beforeEach(() => {
  useRouter.getState().reset()
})

afterEach(() => {
  cleanup()
  delete window.aeterna
})

describe('pasting a list of clients', () => {
  it('reads the paste, guesses the columns, and sends the rows to be checked and then added', async () => {
    const bridge = installBridge({ 'clients.importPreview': () => ok(PREVIEW), 'clients.importRows': () => ok(ADDED) })
    const user = userEvent.setup()
    let closed = false
    renderWithApp(<PasteImportDialog onClose={() => (closed = true)} />)
    expect(screen.getByRole('dialog', { name: 'Paste a list of clients' })).toBeTruthy()
    expect(button('Next: the columns').disabled).toBe(true)

    await paste(user, PASTED)
    expect(screen.getByText('2 rows under a row of headings, 3 columns.')).toBeTruthy()
    expect(button('Next: the columns').disabled).toBe(false)
    await user.click(button('Next: the columns'))

    expect(await screen.findByText('Say what each column holds. A column left out isn’t added.')).toBeTruthy()
    expect(column('Column 1: “Client name”').value).toBe('name')
    expect(column('Column 2: “Email”').value).toBe('email')
    expect(column('Column 3: “Phone”').value).toBe('phone')
    expect(screen.getByText('Alder Bakeries Ltd · Birch & Sons')).toBeTruthy()

    // A field given to one column is taken from any other.
    await user.selectOptions(column('Column 3: “Phone”'), 'email')
    expect(column('Column 2: “Email”').value).toBe('skip')
    expect(column('Column 3: “Phone”').value).toBe('email')

    // With no column holding the names, the list can't be checked.
    await user.selectOptions(column('Column 1: “Client name”'), 'skip')
    expect(screen.getByRole('alert').textContent).toBe('Choose the column that holds the clients’ names.')
    expect(button('Check the list').disabled).toBe(true)

    await user.selectOptions(column('Column 1: “Client name”'), 'name')
    await user.selectOptions(column('Column 3: “Phone”'), 'phone')
    await user.selectOptions(column('Column 2: “Email”'), 'email')
    expect(screen.queryByRole('alert')).toBeNull()
    await user.selectOptions(column('Rows that don’t say their type'), 'partnership')
    await screen.findByRole('option', { name: 'Sam Staff' })
    await user.selectOptions(column('Looked after by'), '3')
    await user.click(button('Check the list'))

    await waitFor(() => expect(callsTo(bridge, 'clients.importPreview')).toEqual([SENT]))
    expect(await screen.findByText(/will be added, 1 row left out\. Each gets the next client code\./)).toBeTruthy()
    expect(screen.getByText('A client with this name already exists: Birch & Sons (CL0002).')).toBeTruthy()
    expect(screen.getByText('From the name')).toBeTruthy()
    expect(screen.getByText('The default')).toBeTruthy()
    expect(callsTo(bridge, 'clients.importRows')).toEqual([])

    await user.click(screen.getByTestId('paste-add'))
    await waitFor(() => expect(callsTo(bridge, 'clients.importRows')).toEqual([SENT]))
    await waitFor(() => expect(closed).toBe(true))
  })

  it('shows main’s refusal above the buttons and stays on the columns', async () => {
    installBridge({ 'clients.importPreview': () => refuse('invalid', 'The list couldn’t be checked. Try again.') })
    const user = userEvent.setup()
    renderWithApp(<PasteImportDialog onClose={() => undefined} />)
    await paste(user, PASTED)
    await user.click(button('Next: the columns'))
    await user.click(await screen.findByRole('button', { name: 'Check the list' }))
    expect((await screen.findByRole('alert')).textContent).toBe('The list couldn’t be checked. Try again.')
    expect(column('Column 1: “Client name”').value).toBe('name')
  })

  it('refuses more rows than a paste takes before anything is sent', async () => {
    const bridge = installBridge({})
    const user = userEvent.setup()
    renderWithApp(<PasteImportDialog onClose={() => undefined} />)
    await paste(user, Array.from({ length: 501 }, (_, i) => `Client ${i + 1}`).join('\n'))
    expect(screen.getByText('501 rows, 1 column.')).toBeTruthy()
    await user.click(button('Next: the columns'))
    expect((await screen.findByRole('alert')).textContent).toBe('That’s 501 rows. Paste at most 500 at a time, or bring the workbook in through Import.')
    expect(screen.getByTestId('paste-text')).toBeTruthy()
    expect(callsTo(bridge, 'clients.importPreview')).toEqual([])
  })

  it('offers a partner the way to Import, closing the dialog', async () => {
    installBridge({})
    const user = userEvent.setup()
    let closed = false
    renderWithApp(<PasteImportDialog onClose={() => (closed = true)} />)
    expect(await screen.findByText('Bringing in the practice’s whole workbook?')).toBeTruthy()
    await user.click(button('Open Import'))
    expect(closed).toBe(true)
    expect(useRouter.getState().location).toEqual({ id: 'import', params: {} })
  })
})
