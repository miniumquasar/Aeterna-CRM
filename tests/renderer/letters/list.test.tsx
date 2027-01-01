// @vitest-environment jsdom
/** Communications → Letters (block 11H, 08 §10): every proposal and letter this person may see, by what is still to be done with it. */
import { cleanup, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { LetterRow } from '@shared/contracts/letters'
import LettersTab from '@renderer/screens/letters/LettersTab'
import * as router from '@renderer/stores/router'
import { HAZEL, callsTo, hearEvents, lettersBridge, ok, refuse, renderWithApp, row, type FakeBridge } from './kit'

afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
  delete window.aeterna
})

const ROWS: LetterRow[] = [
  row({ id: 1, updatedAt: '2026-12-29T10:00:00.000Z' }),
  row({ id: 2, kind: 'engagement', state: 'ready', party: { kind: 'client', id: 2, name: 'Birch Ltd', code: 'CL0002' }, updatedAt: '2026-12-28T10:00:00.000Z' }),
  row({ id: 3, party: HAZEL, state: 'sent', sentOn: '2026-11-01', validUntil: '2026-12-01', past: true, updatedAt: '2026-11-01T10:00:00.000Z' }),
  row({ id: 4, kind: 'clearance', state: 'sent', sentOn: '2026-12-20', yearlyPence: null, validUntil: null, party: { kind: 'client', id: 3, name: 'Cedar Ltd', code: 'CL0003' }, updatedAt: '2026-12-20T10:00:00.000Z' }),
  row({ id: 5, state: 'declined', party: { kind: 'client', id: 4, name: 'Damson Ltd', code: 'CL0004' }, updatedAt: '2026-12-10T10:00:00.000Z' })
]
function list(rows: LetterRow[] = ROWS): FakeBridge {
  const bridge = lettersBridge({ 'letters.list': () => ok(rows) }, 'staff')
  renderWithApp(<LettersTab />)
  return bridge
}
const shown = (): string[] => within(screen.getByRole('table')).getAllByRole('row').slice(1).map((r) => within(r).getAllByRole('cell')[0].textContent ?? '')

describe('the list of proposals and letters', () => {
  it('shows the open ones, the last changed first, and narrows to what is still to be done', async () => {
    const bridge = list()
    await waitFor(() => expect(shown()).toEqual(['Alder LtdCL0001', 'Birch LtdCL0002', 'Cedar LtdCL0003', 'Hazel TradingEnquiry']))
    expect(callsTo(bridge, 'letters.list')).toEqual([{ state: 'all' }])
    const pick = (name: RegExp): Promise<void> => userEvent.click(screen.getByRole('radio', { name }))
    expect(screen.getAllByRole('radio').map((r) => r.textContent)).toEqual(['Open · 4', 'To send · 2', 'Waiting · 2', 'Past their day · 1', 'Closed · 1'])
    await pick(/^To send/)
    expect(shown()).toEqual(['Alder LtdCL0001', 'Birch LtdCL0002'])
    await pick(/^Waiting/)
    expect(shown()).toEqual(['Cedar LtdCL0003', 'Hazel TradingEnquiry'])
    await pick(/^Past/)
    expect(shown()).toEqual(['Hazel TradingEnquiry'])
    expect(screen.getByRole('table').textContent).toContain('Past its day')
    await pick(/^Closed/)
    expect(shown()).toEqual(['Damson LtdCL0004'])
  })

  it('opens the client at their letters, or the enquiry', async () => {
    const go = vi.spyOn(router, 'navigate').mockImplementation(() => true as never)
    list()
    await waitFor(() => expect(shown()).toHaveLength(4))
    await userEvent.click(screen.getByText('Birch Ltd'))
    await userEvent.click(screen.getByText('Hazel Trading'))
    expect(go.mock.calls).toEqual([['clientFile', { clientId: 2, tab: 'letters' }], ['enquiry', { enquiryId: 7 }]])
  })

  it('is read again when any letter changes, and stays when that fails', async () => {
    let read = 0
    const bridge = lettersBridge({ 'letters.list': () => ((read += 1) === 1 ? ok(ROWS) : refuse('internal', 'No.')) }, 'staff')
    const emit = hearEvents(bridge)
    const { client } = renderWithApp(<LettersTab />)
    await waitFor(() => expect(shown()).toHaveLength(4))
    emit('letters.changed', { clientId: 9, enquiryId: null, at: '2026-12-30T09:00:00.000Z' })
    await waitFor(() => expect(client.getQueryState(['letters.list', { state: 'all' }])?.status).toBe('error'))
    expect(callsTo(bridge, 'letters.list')).toHaveLength(2)
    expect(shown()).toHaveLength(4)
  })

  it('says when there are none at all, when none are in a view, and when they can’t be loaded', async () => {
    list([])
    expect(await screen.findByText('No proposals or letters yet')).toBeTruthy()
    cleanup()
    list([row()])
    await waitFor(() => expect(shown()).toHaveLength(1))
    await userEvent.click(screen.getByRole('radio', { name: /^Closed/ }))
    expect(await screen.findByText('None of them')).toBeTruthy()
    cleanup()
    lettersBridge({ 'letters.list': () => refuse('internal', 'No.') })
    renderWithApp(<LettersTab />)
    expect(await screen.findByText('The proposals and letters couldn’t be loaded')).toBeTruthy()
  })
})
