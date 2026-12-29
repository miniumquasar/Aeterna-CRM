// @vitest-environment jsdom
/**
 * The Licence Desk's two panels (P4.38): an action's form with its result
 * (ActionFormView) and the list of licences (LicencesView). Both are
 * presenters, so each test hands in props and reads the page a person would
 * see. Made-up firms, keys and secrets only.
 */
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { ACTIONS, type Action, type ActionId, type LicenceRow, type RunResult } from '../../../tools/licence-desk/contract'
import { ActionFormView, type ActionFormProps } from '../../../tools/licence-desk/renderer/src/ActionFormView'
import { LicencesView, matching, type LicencesProps } from '../../../tools/licence-desk/renderer/src/LicencesView'

afterEach(cleanup)

const action = (id: ActionId): Action => ACTIONS.find((a) => a.id === id) as Action
const NO_SECRETS = { passphrase: '', passphraseAgain: '', hmrcSecret: '', hmrcSecretAgain: '' }

function form(id: ActionId, over: Partial<ActionFormProps> = {}) {
  const props: ActionFormProps = {
    action: action(id),
    values: {},
    secrets: NO_SECRETS,
    result: null,
    busy: false,
    copied: null,
    onValue: vi.fn(),
    onSecret: vi.fn(),
    onSubmit: vi.fn(),
    onCopy: vi.fn(),
    ...over
  }
  render(<ActionFormView {...props} />)
  return props
}

const row = (over: Partial<LicenceRow> = {}): LicenceRow => ({
  id: '1',
  label: '000001',
  serial: 1,
  keyId: 0,
  kind: 'licence',
  firm: 'Made Up Ltd',
  covers: '1 January 2027 to 31 December 2027',
  machineCode: null,
  reference: 'INV-1',
  state: 'current',
  withdrawn: null,
  ...over
})

function list(over: Partial<LicencesProps> = {}) {
  const props: LicencesProps = { list: { ok: true, rows: [row()] }, filter: '', onFilter: vi.fn(), onRenew: vi.fn(), onShow: vi.fn(), onWithdraw: vi.fn(), onNew: vi.fn(), ...over }
  render(<LicencesView {...props} />)
  return props
}

describe('ActionFormView', () => {
  it.each(ACTIONS.map((a) => [a.id, a] as const))('draws %s from its data: heading, what it does, a labelled box per field, its button', (_id, a) => {
    form(a.id)
    expect(screen.getByRole('heading', { level: 1, name: a.title })).toBeTruthy()
    expect(screen.getByText(a.intro)).toBeTruthy()
    for (const field of a.fields) {
      // getByLabelText finds the control a visible label is tied to.
      const control = screen.getByLabelText(field.kind === 'tick' || field.required ? field.label : `${field.label} (optional)`)
      expect(control.tagName).toBe(field.kind === 'key' ? 'TEXTAREA' : 'INPUT')
      if (field.help) expect(document.getElementById(control.getAttribute('aria-describedby') ?? '')?.textContent).toBe(field.help)
      if (field.kind !== 'tick') expect(control.getAttribute('aria-required')).toBe(String(field.required))
    }
    expect(screen.getByRole('button', { name: a.submit }).getAttribute('type')).toBe('submit')
    expect(screen.queryByRole('status')).toBeNull()
    expect(screen.queryByRole('alert')).toBeNull()
  })

  it('asks for the secret the action needs, in password boxes, and for nothing else', () => {
    const labels = (): string[] => [...document.querySelectorAll<HTMLInputElement>('input[type="password"]')].map((box) => document.querySelector(`label[for="${box.id}"]`)?.textContent ?? '')
    form('show')
    expect(labels()).toEqual([])
    cleanup()
    form('issue')
    expect(labels()).toEqual(['Passphrase'])
    cleanup()
    form('setup')
    expect(labels()).toEqual(['New passphrase', 'The same passphrase again'])
    expect(screen.getByText(/12 or more characters/)).toBeTruthy()
    cleanup()
    form('hmrc-block')
    expect(labels()).toEqual(['Passphrase', 'Production client secret', 'The same secret again'])
  })

  it('shows what was typed and hands each change out', () => {
    const props = form('issue', { values: { firm: 'Made Up Ltd', 'new-account': true }, secrets: { ...NO_SECRETS, passphrase: 'a made-up passphrase' } })
    expect((screen.getByLabelText('Firm’s name') as HTMLInputElement).value).toBe('Made Up Ltd')
    expect((screen.getByLabelText(/different firm/) as HTMLInputElement).checked).toBe(true)
    expect((screen.getByLabelText('Passphrase') as HTMLInputElement).value).toBe('a made-up passphrase')
    expect(screen.getByLabelText('First day covered (optional)').getAttribute('type')).toBe('date')

    fireEvent.change(screen.getByLabelText('Firm’s name'), { target: { value: 'Made Up Two Ltd' } })
    expect(props.onValue).toHaveBeenLastCalledWith('firm', 'Made Up Two Ltd')
    fireEvent.click(screen.getByLabelText(/different firm/))
    expect(props.onValue).toHaveBeenLastCalledWith('new-account', false)
    fireEvent.change(screen.getByLabelText('Passphrase'), { target: { value: 'another' } })
    expect(props.onSecret).toHaveBeenLastCalledWith('passphrase', 'another')
  })

  it('sends once per press, by the button or the Enter key, and not while the action runs', () => {
    const props = form('show')
    fireEvent.submit(screen.getByRole('button', { name: 'Show key' }).closest('form') as HTMLFormElement)
    expect(props.onSubmit).toHaveBeenCalledTimes(1)
    cleanup()
    form('show', { busy: true })
    const working = screen.getByRole('button', { name: 'Working…' }) as HTMLButtonElement
    expect(working.disabled).toBe(true)
  })

  it('announces a result: the tool’s lines, the message for the firm, and Copy message and Copy key', () => {
    const result: RunResult = { ok: true, output: 'all of it', summary: 'Licence 000001 for Made Up Ltd', message: 'Your key covers 2027.\n\nAAAA-BBBB', key: 'AAAA-BBBB' }
    const props = form('issue', { result })
    const status = screen.getByRole('status')
    expect(within(status).getByRole('heading', { level: 2, name: 'Result' })).toBeTruthy()
    expect(within(status).getByText('Licence 000001 for Made Up Ltd')).toBeTruthy()
    expect(within(status).getByRole('heading', { level: 3, name: 'Message for the firm' })).toBeTruthy()
    expect(status.textContent).toContain('Your key covers 2027.')
    expect(status.textContent).not.toContain('all of it')
    fireEvent.click(within(status).getByRole('button', { name: 'Copy message' }))
    expect(props.onCopy).toHaveBeenLastCalledWith('message')
    fireEvent.click(within(status).getByRole('button', { name: 'Copy key' }))
    expect(props.onCopy).toHaveBeenLastCalledWith('key')
    expect(screen.queryByText(/copied/)).toBeNull()
  })

  it('says which was copied, offers no Copy key without a key, and no message panel without a message', () => {
    const block: RunResult = { ok: true, output: 'x', summary: 'HMRC block for licence 000001', message: 'Licence key:\nAAAA\n\nHMRC block:\nBBBB', key: null }
    form('hmrc-block', { result: block, copied: 'message' })
    expect(screen.getByText('Message copied.')).toBeTruthy()
    expect(screen.getByRole('button', { name: 'Copy message' })).toBeTruthy()
    expect(screen.queryByRole('button', { name: 'Copy key' })).toBeNull()
    cleanup()
    form('issue', { result: { ok: true, output: 'x', summary: 's', message: 'm\n\nK', key: 'K' }, copied: 'key' })
    expect(screen.getByText('Key copied.')).toBeTruthy()
    cleanup()
    form('check', { result: { ok: true, output: 'Valid licence 000001', summary: 'Valid licence 000001', message: null, key: null } })
    expect(screen.getByRole('status').textContent).toContain('Valid licence 000001')
    expect(screen.queryByText('Message for the firm')).toBeNull()
    expect(screen.queryByRole('button', { name: 'Copy message' })).toBeNull()
  })

  it('announces a refusal with its reason and offers nothing to copy', () => {
    form('issue', { result: { ok: false, error: 'Made Up Ltd already has licence 000001.' } })
    const alert = screen.getByRole('alert')
    expect(within(alert).getByRole('heading', { level: 2, name: 'Not done' })).toBeTruthy()
    expect(alert.textContent).toContain('Made Up Ltd already has licence 000001.')
    expect(screen.queryByRole('status')).toBeNull()
    expect(screen.queryByRole('button', { name: /Copy/ })).toBeNull()
  })
})

describe('LicencesView', () => {
  it('draws the register as a table with its headings and each row’s cells', () => {
    list({ list: { ok: true, rows: [row(), row({ id: '2', label: '000002', serial: 2, firm: 'Another Made Up Ltd', machineCode: 'ABCDE-FGHJK-MNPQ', reference: null, state: 'starts-later' })] } })
    expect(screen.getByRole('heading', { level: 1, name: 'Licences' })).toBeTruthy()
    expect(screen.getByRole('table', { name: 'Everything issued from this folder, newest first' })).toBeTruthy()
    expect(screen.getAllByRole('columnheader').map((h) => h.textContent)).toEqual(['Number', 'Firm', 'Covers', 'Computer', 'Reference', 'State', 'What to do'])
    const first = screen.getByRole('row', { name: /^000001 Made Up Ltd/ })
    expect(within(first).getByRole('rowheader').textContent).toBe('Made Up Ltd')
    expect([...first.querySelectorAll('td')].slice(0, 5).map((c) => c.textContent)).toEqual(['000001', '1 January 2027 to 31 December 2027', 'Any', 'INV-1', 'Current'])
    const second = screen.getByRole('row', { name: /Another Made Up Ltd/ })
    expect(second.textContent).toContain('ABCDE-FGHJK-MNPQ')
    expect(second.textContent).toContain('Starts later')
  })

  it('offers Renew, Send again and Withdraw on a licence, named for the row, and hands the row out', () => {
    const props = list()
    fireEvent.click(screen.getByRole('button', { name: 'Renew 000001, Made Up Ltd' }))
    expect(props.onRenew).toHaveBeenCalledWith(row())
    fireEvent.click(screen.getByRole('button', { name: 'Send 000001, Made Up Ltd again' }))
    expect(props.onShow).toHaveBeenCalledWith(row())
    fireEvent.click(screen.getByRole('button', { name: 'Withdraw 000001, Made Up Ltd' }))
    expect(props.onWithdraw).toHaveBeenCalledWith(row())
  })

  it('says why a withdrawn licence was withdrawn and offers only Send again; other kinds of line offer nothing', () => {
    list({
      list: {
        ok: true,
        rows: [
          row({ state: 'withdrawn', withdrawn: 'refund' }),
          row({ id: '2', kind: 'clock-reset', covers: 'Clock reset, issued 29 December 2026', state: null }),
          row({ id: '3', kind: 'hmrc-block', covers: 'HMRC block, generation 1, issued 29 December 2026', state: null }),
          row({ id: '4', kind: 'older-format', covers: 'Older format, issued 1 October 2026: issue a new key', state: null })
        ]
      }
    })
    const rows = screen.getAllByRole('row').slice(1)
    expect(rows[0].textContent).toContain('Withdrawn: refund')
    expect(within(rows[0]).getAllByRole('button').map((b) => b.textContent)).toEqual(['Send again'])
    for (const other of rows.slice(1)) expect(within(other).queryAllByRole('button')).toEqual([])
  })

  it('finds by number, firm or reference, whatever the case, and says when nothing matches', () => {
    const rows = [row(), row({ id: '2', label: '1/000002', firm: 'Another Made Up LLP', reference: null })]
    expect(matching(rows, '').length).toBe(2)
    expect(matching(rows, '  ANOTHER ').map((r) => r.id)).toEqual(['2'])
    expect(matching(rows, 'inv-1').map((r) => r.id)).toEqual(['1'])
    expect(matching(rows, '1/0000').map((r) => r.id)).toEqual(['2'])
    expect(matching(rows, 'zebra')).toEqual([])

    const props = list({ list: { ok: true, rows }, filter: 'another' })
    expect(screen.getAllByRole('row')).toHaveLength(2)
    fireEvent.change(screen.getByLabelText('Find a firm, a number or a reference'), { target: { value: 'made' } })
    expect(props.onFilter).toHaveBeenCalledWith('made')
    cleanup()
    list({ list: { ok: true, rows }, filter: ' zebra ' })
    expect(screen.queryByRole('table')).toBeNull()
    expect(screen.getByRole('status').textContent).toBe('Nothing issued matches “zebra”.')
    expect(screen.getByLabelText('Find a firm, a number or a reference')).toBeTruthy()
  })

  it('says how to issue the first licence when the register is empty', () => {
    const props = list({ list: { ok: true, rows: [] } })
    expect(screen.getByText('No licence has been issued from this folder yet.')).toBeTruthy()
    expect(screen.queryByRole('table')).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: 'Issue the first licence' }))
    expect(props.onNew).toHaveBeenCalledTimes(1)
  })

  it('shows the tool’s message in place of the table when the register is damaged, and a line while it is read', () => {
    list({ list: { ok: false, error: 'Register line 2 fails its integrity check: the register has been edited.' } })
    const alert = screen.getByRole('alert')
    expect(alert.textContent).toContain('Register line 2 fails its integrity check')
    expect(alert.textContent).toContain('put back from a backup')
    expect(screen.queryByRole('table')).toBeNull()
    cleanup()
    list({ list: null })
    expect(screen.getByText('Reading the register…')).toBeTruthy()
  })
})
