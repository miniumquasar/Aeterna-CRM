// @vitest-environment jsdom
/**
 * The key box: a sentence as soon as what was typed or pasted can't be a
 * whole key, Paste key reading the key out of the clipboard, Check key
 * showing who the key names before anything changes, Enter key, and the
 * main process's refusals shown under the box. On a Mac, no Paste key and a
 * hint to press ⌘V (P9.76h), with Windows' button and words pinned.
 */
import { afterEach, describe, expect, it, vi } from 'vitest'
import { cleanup, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import type { LicenceActivation, LicenceKeyPreview } from '@shared/contracts/licence'
import { KeyEntry } from '@renderer/components/licence/KeyEntry'
import { callsTo, installBridge, licenceStatus, ok, refuse, renderWithApp } from './kit'

afterEach(() => {
  cleanup()
  delete window.aeterna
})

const KEY = 'ABCDEFGH-JKMNPQRS-TVWXYZ01-23456789'.repeat(5).slice(0, 199)

const preview: LicenceKeyPreview = {
  id: '0:12',
  serial: '000012',
  kind: 'term',
  firm: 'Alder & Birch LLP',
  term: '12 months',
  issuedOn: '2026-10-02',
  startsOn: '2026-10-02',
  validUntil: '2027-10-01',
  machineBound: false,
  development: false,
  validUntilAfter: '2027-10-01',
  startsLater: false,
  firmNameDiffers: true,
  firmOnRecord: 'Test Practice LLP'
}

const activation: LicenceActivation = {
  kind: 'term',
  added: '12 months',
  previousValidUntil: null,
  newValidUntil: '2027-10-01',
  licensedTo: 'Alder & Birch LLP',
  firmNameDiffers: true,
  status: licenceStatus({ state: 'licensed', licensedTo: 'Alder & Birch LLP', validUntil: '2027-10-01' })
}

describe('the key box', () => {
  it('says what is wrong with what was typed, in a sentence, once it is clear', async () => {
    installBridge({})
    renderWithApp(<KeyEntry />)
    const user = userEvent.setup()
    const box = screen.getByLabelText('Licence key')
    await user.click(screen.getByRole('button', { name: 'Check key' }))
    expect(screen.getByText('Paste the licence key from Bitopi’s email.')).toBeTruthy()
    await user.type(box, 'abcd£')
    await user.tab()
    expect(screen.getByText(/“£” isn’t part of one/)).toBeTruthy()
    await user.clear(box)
    await user.type(box, 'ABCD1234')
    await user.tab()
    expect(screen.getByText(/^That’s 8 characters, and a whole key has about 170/)).toBeTruthy()
    expect(box.getAttribute('aria-invalid')).toBe('true')
  })

  it('pastes the key from the clipboard, checks it, shows who it names, then enters it', async () => {
    const entered = vi.fn()
    const bridge = installBridge({
      'licence.clipboardKey': () => ok({ key: KEY }),
      'licence.check': () => ok(preview),
      'licence.activate': () => ok(activation)
    })
    renderWithApp(<KeyEntry onEntered={entered} />)
    const user = userEvent.setup()
    await user.click(screen.getByRole('button', { name: 'Paste key' }))
    const checked = await screen.findByRole('region', { name: 'The key, checked' })
    expect(checked.textContent).toContain('Licence 000012 for Alder & Birch LLP')
    expect(checked.textContent).toContain('Covers 2 Oct 2026 to 1 Oct 2027 (12 months).')
    expect(checked.textContent).toContain('The same key works on every PC in the firm.')
    expect(checked.textContent).toContain('names the firm “Test Practice LLP”')
    expect(callsTo(bridge, 'licence.check')).toEqual([{ key: KEY }])
    await waitFor(() => expect(document.activeElement?.textContent).toBe('Enter key'))
    await user.keyboard('{Enter}')
    await waitFor(() => expect(entered).toHaveBeenCalledWith(activation))
    expect(callsTo(bridge, 'licence.activate')).toEqual([{ key: KEY }])
    expect((screen.getByLabelText('Licence key') as HTMLTextAreaElement).value).toBe('')
  })

  it('shows the main process’s refusal under the box', async () => {
    installBridge({ 'licence.check': () => refuse('invalid', 'Bitopi has withdrawn this key (it was refunded, replaced or reported lost), so it no longer works.', 'key') })
    renderWithApp(<KeyEntry />)
    const user = userEvent.setup()
    const box = screen.getByLabelText('Licence key')
    await user.click(box)
    await user.paste(KEY)
    await user.keyboard('{Enter}')
    expect(await screen.findByText(/Bitopi has withdrawn this key/)).toBeTruthy()
    expect(screen.queryByRole('region', { name: 'The key, checked' })).toBeNull()
  })

  it('says so when there is no key on the clipboard', async () => {
    installBridge({ 'licence.clipboardKey': () => ok({ key: null }) })
    renderWithApp(<KeyEntry />)
    await userEvent.setup().click(screen.getByRole('button', { name: 'Paste key' }))
    expect(await screen.findByText(/There’s no licence key on the clipboard/)).toBeTruthy()
  })

  it('can be put aside after checking, back to the box', async () => {
    installBridge({ 'licence.check': () => ok({ ...preview, firmNameDiffers: false, startsLater: true, startsOn: '2027-10-02', validUntil: '2028-10-01', validUntilAfter: '2028-10-01' }) })
    renderWithApp(<KeyEntry />)
    const user = userEvent.setup()
    await user.click(screen.getByLabelText('Licence key'))
    await user.paste(KEY)
    await user.click(screen.getByRole('button', { name: 'Check key' }))
    expect((await screen.findByRole('region', { name: 'The key, checked' })).textContent).toContain('Its days start on 2 Oct 2027')
    await user.click(screen.getByRole('button', { name: 'Cancel' }))
    expect(screen.queryByRole('region', { name: 'The key, checked' })).toBeNull()
    expect(document.activeElement).toBe(screen.getByLabelText('Licence key'))
  })
})

describe('the key box on a Mac and on Windows (P9.76h)', () => {
  const TODAY_HINT = 'Paste the whole key from Bitopi’s email. Capitals, spaces, dashes and line breaks don’t matter.'

  afterEach(() => {
    delete document.documentElement.dataset.platform
  })

  /** The box's hint, read through the box's description. */
  const hintOf = (box: HTMLElement): string =>
    (box.getAttribute('aria-describedby') ?? '')
      .split(' ')
      .map((id) => document.getElementById(id)?.textContent ?? '')
      .join(' ')
      .trim()

  it('on a Mac offers no Paste key, says to press ⌘V, and never reads the clipboard in the main process', async () => {
    document.documentElement.dataset.platform = 'darwin'
    const bridge = installBridge({ 'licence.clipboardKey': () => ok({ key: KEY }), 'licence.check': () => ok(preview) })
    renderWithApp(<KeyEntry />)
    const box = screen.getByLabelText('Licence key')
    expect(screen.queryByRole('button', { name: 'Paste key' })).toBeNull()
    expect(hintOf(box)).toBe('Copy the whole key from Bitopi’s email. Press ⌘V to paste the key. Capitals, spaces, dashes and line breaks don’t matter.')
    expect(screen.getByText(/Press ⌘V to paste the key\./)).toBeTruthy()
    // ⌘V into the box is the way in: the key is checked as before.
    const user = userEvent.setup()
    await user.click(box)
    await user.paste(KEY)
    await user.click(screen.getByRole('button', { name: 'Check key' }))
    expect((await screen.findByRole('region', { name: 'The key, checked' })).textContent).toContain('Licence 000012 for Alder & Birch LLP')
    expect(callsTo(bridge, 'licence.check')).toEqual([{ key: KEY }])
    expect(callsTo(bridge, 'licence.clipboardKey')).toEqual([])
  })

  it('Windows proof: with data-platform win32 the Paste key button and the hint are as today', async () => {
    document.documentElement.dataset.platform = 'win32'
    const bridge = installBridge({ 'licence.clipboardKey': () => ok({ key: null }) })
    renderWithApp(<KeyEntry />)
    const box = screen.getByLabelText('Licence key')
    expect(hintOf(box)).toBe(TODAY_HINT)
    expect(screen.queryByText(/⌘V/)).toBeNull()
    const buttons = screen.getAllByRole('button').map((b) => b.textContent)
    expect(buttons).toEqual(['Check key', 'Paste key'])
    await userEvent.setup().click(screen.getByRole('button', { name: 'Paste key' }))
    expect(await screen.findByText(/There’s no licence key on the clipboard/)).toBeTruthy()
    expect(callsTo(bridge, 'licence.clipboardKey')).toHaveLength(1)
  })
})
