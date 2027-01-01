// @vitest-environment jsdom
/** Settings → Proposals and letters (block 11H, 08 §10): the fee table, the wording of each kind, VAT and the days a proposal stays open; and where the block's tabs and section are, by switch. */
import { cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { SaveLetterSettings } from '@shared/contracts/letters'
import { STARTING_WORDING } from '@shared/domain/letters'
import { FILES_AND_MESSAGES } from '@shared/files-and-messages'
import { clientFileTabsFor } from '@renderer/screens/clients/clientFileTabs'
import LettersSection from '@renderer/screens/settings/LettersSection'
import { sectionsFor } from '@renderer/screens/settings/sections'
import { toast } from '@renderer/stores/toast'
import { ACCOUNTS, OLD, PAYROLL, callsTo, lettersBridge, ok, refuse, renderWithApp, settings, type Answer, type FakeBridge } from './kit'

const told: string[] = []
beforeEach(() => {
  told.length = 0
  for (const tone of ['success', 'error'] as const) vi.spyOn(toast, tone).mockImplementation((words, options) => told.push([words, options?.description].filter(Boolean).join(': ')))
})
afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
  delete window.aeterna
})

function section(role: 'partner' | 'manager' = 'partner', table: Record<string, Answer> = {}): FakeBridge {
  const bridge = lettersBridge({ 'letters.settings': () => ok(settings()), 'letters.saveSettings': () => ok(settings()), ...table }, role)
  renderWithApp(<LettersSection />)
  return bridge
}
const saved = (bridge: FakeBridge): SaveLetterSettings => callsTo(bridge, 'letters.saveSettings').at(-1) as SaveLetterSettings
const feeTable = (): Promise<HTMLElement> => screen.findByRole('list', { name: 'Fee table' })

describe('Settings → Proposals and letters', () => {
  it('lists the fee table in order: the name, the fee, the service it is, and what it includes', async () => {
    section('partner', { 'letters.settings': () => ok(settings({ fees: [{ ...ACCOUNTS, label: 'Accounts pack' }, PAYROLL, OLD] })) })
    const items = within(await feeTable()).getAllByRole('listitem').map((li) => li.textContent)
    expect(items[0]).toMatch(/^Accounts pack£900\.00 a year.+\. Accounts and the filing of them\.$/)
    expect(items[1]).toBe('Payroll£45.00 a month')
    expect(items[2]).toContain('To be agreedOff')
  })

  it('moves a service, sending the whole table and nothing else', async () => {
    const bridge = section('partner', { 'letters.saveSettings': () => refuse('invalid', 'The fee table was changed on another PC.') })
    await feeTable()
    expect(screen.getByRole<HTMLButtonElement>('button', { name: 'Move Year-end accounts up' }).disabled).toBe(true)
    expect(screen.getByRole<HTMLButtonElement>('button', { name: 'Move VAT return down' }).disabled).toBe(true)
    await userEvent.click(screen.getByRole('button', { name: 'Move Payroll up' }))
    await waitFor(() => expect(told).toEqual(['“Payroll” wasn’t moved: The fee table was changed on another PC.']))
    expect(saved(bridge)).toEqual({ fees: [PAYROLL, ACCOUNTS, OLD] })
    await userEvent.click(screen.getByRole('button', { name: 'Move Year-end accounts down' }))
    await waitFor(() => expect(told).toHaveLength(2))
    expect(saved(bridge)).toEqual({ fees: [PAYROLL, ACCOUNTS, OLD] })
    await userEvent.click(screen.getByRole('button', { name: 'Move Payroll down' }))
    await waitFor(() => expect(told).toHaveLength(3))
    expect(saved(bridge)).toEqual({ fees: [ACCOUNTS, OLD, PAYROLL] })
  })

  it('adds a service last, named by the service that is chosen until it is given a name', async () => {
    const bridge = section()
    await userEvent.click(await screen.findByTestId('fee-add'))
    const dialog = await screen.findByRole('dialog', { name: 'Add a service to the fee table' })
    const add = (): Promise<void> => userEvent.click(within(dialog).getByRole('button', { name: 'Add it' }))
    await add()
    expect(within(dialog).getByText('Choose the service.')).toBeTruthy()
    await userEvent.selectOptions(within(dialog).getByTestId('fee-service'), 'payroll')
    const name = within(dialog).getByTestId<HTMLInputElement>('fee-label')
    const suggested = name.value
    expect(suggested).not.toBe('')
    expect(within(dialog).getByLabelText<HTMLSelectElement>(/^Charged/).value).toBe('monthly')
    await userEvent.selectOptions(within(dialog).getByTestId('fee-service'), 'accounts')
    expect(name.value).not.toBe(suggested)
    expect(within(dialog).getByLabelText<HTMLSelectElement>(/^Charged/).value).toBe('annual')
    await userEvent.clear(name)
    await add()
    expect(within(dialog).getByText('Give it a name.')).toBeTruthy()
    await userEvent.type(name, ' Sole trader accounts ')
    expect(within(dialog).queryByText('Give it a name.')).toBeNull()
    await userEvent.selectOptions(within(dialog).getByTestId('fee-service'), 'self_assessment')
    expect(name.value).toBe(' Sole trader accounts ')
    await userEvent.type(within(dialog).getByLabelText(/What it includes/), ' One trade. ')
    await userEvent.type(within(dialog).getByTestId('fee-amount'), 'abc')
    await userEvent.tab()
    await add()
    expect(callsTo(bridge, 'letters.saveSettings')).toEqual([])
    await userEvent.clear(within(dialog).getByTestId('fee-amount'))
    await userEvent.type(within(dialog).getByTestId('fee-amount'), '350')
    await userEvent.tab()
    await add()
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
    expect(saved(bridge)).toEqual({ fees: [ACCOUNTS, PAYROLL, OLD, { key: expect.stringMatching(/^[0-9a-f-]{36}$/), service: 'self_assessment', label: 'Sole trader accounts', about: 'One trade.', frequency: 'annual', feePence: 35_000, on: true }] })
  })

  it('changes one where it stands, and removes one once that is said', async () => {
    let refused = true
    let answer: (() => void) | null = null
    const bridge = section('partner', { 'letters.saveSettings': () => (refused ? refuse('invalid', 'The fee table takes 60 services.', 'fees') : new Promise((done) => (answer = () => done(ok(settings()))))) })
    await userEvent.click(await screen.findByRole('button', { name: 'Change Payroll' }))
    let dialog = await screen.findByRole('dialog', { name: 'Change a service in the fee table' })
    await userEvent.click(within(dialog).getByRole('switch', { name: /^Offered/ }))
    await userEvent.click(within(dialog).getByRole('button', { name: 'Save' }))
    expect(await within(dialog).findByText('The fee table takes 60 services.')).toBeTruthy()
    expect(saved(bridge)).toEqual({ fees: [ACCOUNTS, { ...PAYROLL, on: false }, OLD] })
    refused = false
    await userEvent.click(within(dialog).getByRole('button', { name: 'Save' }))
    await waitFor(() => expect(answer).toBeTruthy())
    expect(within(dialog).queryByText('The fee table takes 60 services.')).toBeNull()
    answer!()
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
    await userEvent.click(screen.getByRole('button', { name: 'Change Payroll' }))
    dialog = await screen.findByRole('dialog', { name: 'Change a service in the fee table' })
    await userEvent.click(within(dialog).getByRole('button', { name: 'Remove it' }))
    await userEvent.click(within(await screen.findByRole('alertdialog', { name: 'Remove “Payroll” from the fee table?' })).getByRole('button', { name: 'Cancel' }))
    await waitFor(() => expect(screen.queryByRole('alertdialog')).toBeNull())
    expect(callsTo(bridge, 'letters.saveSettings')).toHaveLength(2)
    await userEvent.click(within(dialog).getByRole('button', { name: 'Remove it' }))
    await userEvent.click(within(await screen.findByRole('alertdialog', { name: 'Remove “Payroll” from the fee table?' })).getByRole('button', { name: 'Remove it' }))
    await waitFor(() => expect(saved(bridge)).toEqual({ fees: [ACCOUNTS, OLD] }))
  })

  it('says of each kind whether its wording is written, counts the blanks, and saves that kind alone', async () => {
    const engagement = { title: 'Engagement', body: 'Pay us at [Our bank].', email: '' }
    const clearance = { title: 'Clearance', body: 'Dear {previous_accountant}', email: '' }
    const bridge = section('partner', { 'letters.settings': () => ok(settings({ wording: { ...STARTING_WORDING, engagement, clearance } })) })
    const items = within(await screen.findByRole('list', { name: 'Wording' })).getAllByRole('listitem').map((li) => li.textContent)
    expect(items.map((t) => (t?.includes('Still to be written') ? 'blank' : t?.includes('Written') ? 'written' : t))).toEqual(['blank', 'blank', 'written'])
    await userEvent.click(screen.getByTestId('wording-proposal'))
    const dialog = await screen.findByRole('dialog', { name: 'Proposal: your wording' })
    expect(within(dialog).getByRole('status').textContent).toBe('2 blanks are left. Put your own words in place of each one in brackets, or take its heading out.')
    expect(within(dialog).queryByRole('button', { name: 'Back to the headings alone' })).toBeNull()
    fireEvent.change(within(dialog).getByTestId('letter-body'), { target: { value: 'Hello\n\n[Bank details]\n\n{services_and_fees}' } })
    expect(within(dialog).getByRole('status').textContent).toContain('1 blank is left.')
    fireEvent.change(within(dialog).getByTestId('letter-body'), { target: { value: 'Hello\n\n{services_and_fees}' } })
    expect(within(dialog).getByRole('status').textContent).toBe('Nothing is left blank.')
    fireEvent.change(within(dialog).getByTestId('wording-title'), { target: { value: 'For [whom]' } })
    expect(within(dialog).getByRole('status').textContent).toContain('1 blank is left.')
    fireEvent.change(within(dialog).getByTestId('wording-title'), { target: { value: 'Our proposal' } })
    fireEvent.change(within(dialog).getByTestId('wording-email'), { target: { value: 'Attached.' } })
    await userEvent.click(within(dialog).getByRole('button', { name: 'Save' }))
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
    expect(saved(bridge)).toEqual({ wording: { proposal: { title: 'Our proposal', body: 'Hello\n\n{services_and_fees}', email: 'Attached.' } } })
  })

  it('goes back to the headings alone, and shows a refusal at the box it names', async () => {
    let tried = 0
    section('partner', { 'letters.saveSettings': () => ((tried += 1) < 3 ? refuse('invalid', '{vat_owed} isn’t a field a letter of this kind can hold.', 'body') : new Promise(() => {})) })
    await userEvent.click(await screen.findByTestId('wording-engagement'))
    const dialog = await screen.findByRole('dialog', { name: 'Engagement letter: your wording' })
    const box = within(dialog).getByTestId<HTMLTextAreaElement>('letter-body')
    fireEvent.change(box, { target: { value: '{vat_owed}' } })
    await userEvent.click(within(dialog).getByRole('button', { name: 'Save' }))
    expect(await within(dialog).findByText('{vat_owed} isn’t a field a letter of this kind can hold.')).toBeTruthy()
    await userEvent.click(within(dialog).getByRole('button', { name: 'Back to the headings alone' }))
    expect(box.value).toBe(STARTING_WORDING.engagement.body)
    expect(within(dialog).queryByText(/isn’t a field a letter/)).toBeNull()
    await userEvent.click(within(dialog).getByRole('button', { name: 'Save' }))
    await within(dialog).findByText(/isn’t a field a letter/)
    await userEvent.click(within(dialog).getByRole('button', { name: 'Save' }))
    await waitFor(() => expect(tried).toBe(3))
    expect(within(dialog).queryByText(/isn’t a field a letter/)).toBeNull()
  })

  it('saves whether VAT is added, and the days a proposal stays open, each alone and within its limits', async () => {
    let openDays = 30
    let refused = false
    const bridge = section('partner', {
      'letters.settings': () => ok(settings({ openDays })),
      'letters.saveSettings': (req) => (refused ? refuse('unavailable', 'It can’t be saved just now.') : ((openDays = (req as SaveLetterSettings).openDays ?? openDays), ok(settings({ openDays }))))
    })
    await userEvent.click(await screen.findByRole('switch', { name: /^VAT is added/ }))
    await waitFor(() => expect(saved(bridge)).toEqual({ plusVat: false }))
    const box = screen.getByLabelText<HTMLInputElement>(/Days a proposal stays open/)
    const save = screen.getByRole<HTMLButtonElement>('button', { name: 'Save' })
    const type = async (text: string): Promise<void> => (await userEvent.clear(box), await userEvent.type(box, text))
    expect(save.disabled).toBe(true)
    await type('30 ')
    expect(save.disabled).toBe(true)
    for (const wrong of ['366', '0']) {
      await type(wrong)
      expect(screen.queryByText('Enter a number of days from 1 to 365.')).toBeNull()
      await userEvent.click(save)
      expect(await screen.findByText('Enter a number of days from 1 to 365.')).toBeTruthy()
    }
    refused = true
    await type('14 ')
    await userEvent.click(save)
    expect(await screen.findByText('It can’t be saved just now.')).toBeTruthy()
    refused = false
    await userEvent.click(save)
    await waitFor(() => expect(told).toEqual(['Saved']))
    expect(saved(bridge)).toEqual({ openDays: 14 })
    await waitFor(() => expect(box.value).toBe('14'))
  })

  it('stays on the screen when it can’t be read again after a change', async () => {
    let read = 0
    const bridge = lettersBridge({ 'letters.settings': () => ((read += 1) === 1 ? ok(settings()) : refuse('internal', 'No.')), 'letters.saveSettings': () => ok(settings()) }, 'partner')
    const { client } = renderWithApp(<LettersSection />)
    await feeTable()
    await userEvent.click(screen.getByRole('switch', { name: /^VAT is added/ }))
    await waitFor(() => expect(client.getQueryState(['letters.settings'])?.status ?? client.getQueryCache().find({ queryKey: ['letters.settings'], exact: false })?.state.status).toBe('error'))
    expect(saved(bridge)).toEqual({ plusVat: false })
    expect(screen.getByRole('list', { name: 'Fee table' })).toBeTruthy()
  })

  it('is to be read, not changed, by a manager, and says when it can’t be loaded', async () => {
    section('manager')
    await feeTable()
    await waitFor(() => expect(screen.queryAllByRole('button')).toEqual([]))
    expect(screen.getByRole<HTMLButtonElement>('switch', { name: /^VAT is added/ }).disabled).toBe(true)
    expect(screen.getByText('A partner changes these.')).toBeTruthy()
    cleanup()
    section('partner', { 'letters.settings': () => refuse('internal', 'No.') })
    expect(await screen.findByText('The fee table and the wording couldn’t be loaded')).toBeTruthy()
    cleanup()
    section('partner', { 'letters.settings': () => ok(settings({ fees: [] })) })
    expect(await screen.findByText('No services yet')).toBeTruthy()
  })
})

describe('where letters are, by their switches', () => {
  it('adds a tab after Files and a section after Backups and Client folders, and needs client folders for both', () => {
    const folders = { ...FILES_AND_MESSAGES, clientFolders: true, letters: false }
    const on = { ...folders, letters: true }
    const tabs = clientFileTabsFor(folders).map((t) => t.id)
    const files = tabs.indexOf('documents') + 1
    expect(clientFileTabsFor(on).map((t) => t.id)).toEqual([...tabs.slice(0, files), 'letters', ...tabs.slice(files)])
    const sections = sectionsFor(folders).map((s) => s.id)
    const folder = sections.indexOf('clientFolders') + 1
    expect(folder).toBe(sections.indexOf('backups') + 2)
    expect(sectionsFor(on).map((s) => s.id)).toEqual([...sections.slice(0, folder), 'letters', ...sections.slice(folder)])
    const without = { ...on, clientFolders: false }
    expect(clientFileTabsFor(without).map((t) => t.id)).not.toContain('letters')
    expect(sectionsFor(without).map((s) => s.id)).not.toContain('letters')
  })
})
