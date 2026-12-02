// @vitest-environment jsdom
/**
 * The permission dialog, pinned as it is before it moves onto its hook and
 * presenter (06_Plan §3H, P3.159a): what it says and starts from (Given on
 * today and no later, How at Signed agreement with the other ways offered),
 * the check that a date is given, what Record permission sends and says, a
 * refusal on its box or above the buttons, Cancel, and that it waits to
 * close while the save runs. A fake main process and made-up data only;
 * nothing reaches the network.
 */
import { afterEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import type { CredentialConsent, CredentialConsentInput } from '@shared/contracts/references'
import { todayInLondon } from '@shared/domain/dates'
import { CONSENT_METHOD_LABELS, PERMISSION_EXPLAINED } from '@shared/domain/reference-types'
import { toast } from '@renderer/components/ui'
import { ConsentDialog } from '@renderer/screens/practice/ConsentDialog'
import { callsTo, installBridge, ok, refuse, renderWithApp, type Answer } from '../clients/kit'

afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
  delete window.aeterna
})

/** A made-up client. */
const CLIENT = { id: 7, name: 'Alder Joinery Ltd' }

const TITLE = 'Record the client’s permission'

/** What the main process answers once a permission is recorded: the record as sent. */
const recorded = (req: unknown): unknown => {
  const input = req as CredentialConsentInput
  const consent: CredentialConsent = {
    id: 3,
    clientId: input.clientId,
    givenOn: input.givenOn,
    method: input.method,
    methodLabel: CONSENT_METHOD_LABELS[input.method],
    evidence: input.evidence ?? null,
    scope: input.scope ?? null,
    notes: input.notes ?? null,
    recordedBy: { id: 1, name: 'Pat Partner' },
    recordedAt: '2026-10-27T10:00:00.000Z',
    withdrawnOn: null,
    withdrawnBy: null,
    active: true
  }
  return ok(consent)
}

function open(table: Record<string, Answer> = {}): { bridge: ReturnType<typeof installBridge>; onClose: ReturnType<typeof vi.fn> } {
  const bridge = installBridge({ 'vault.recordConsent': recorded, ...table })
  const onClose = vi.fn()
  renderWithApp(<ConsentDialog client={CLIENT} onClose={onClose} />)
  return { bridge, onClose }
}

const escaped = (text: string): string => text.replace(/[.*+?^$()|[\]\\{}]/g, '\\$&')

/** A box by its label, which may say "(optional)" after it. */
const box = (label: string): HTMLInputElement => screen.getByLabelText(new RegExp('^' + escaped(label) + '\\s*(\\(optional\\))?$')) as HTMLInputElement

const howBox = (): HTMLSelectElement => screen.getByRole('combobox', { name: 'How' }) as HTMLSelectElement
const recordButton = (): HTMLButtonElement => screen.getByRole('button', { name: 'Record permission' }) as HTMLButtonElement

describe('what the permission dialog shows', () => {
  it('says whose permission it records, explains it, and starts from today with a signed agreement', async () => {
    open()
    expect(await screen.findByRole('dialog', { name: TITLE })).toBeTruthy()
    expect(screen.getByText(`${CLIENT.name} has agreed in writing that the practice may hold their HMRC or GOV.UK sign-in.`)).toBeTruthy()
    expect(screen.getByText(PERMISSION_EXPLAINED)).toBeTruthy()

    const today = todayInLondon()
    expect(box('Given on').value).toBe(today)
    expect(box('Given on').getAttribute('max')).toBe(today)
    expect(howBox().value).toBe('signed_agreement')
    for (const label of Object.values(CONSENT_METHOD_LABELS)) expect(screen.getByRole('option', { name: label })).toBeTruthy()

    expect(box('Where the signed authority is filed').value).toBe('')
    expect(box('Where the signed authority is filed').getAttribute('placeholder')).toBe('For example Documents → Engagement, or the permissions folder')
    expect(box('What it covers').value).toBe('')
    expect(screen.getByText('For example HMRC Government Gateway and Companies House')).toBeTruthy()
    expect(box('Notes').value).toBe('')
    expect(screen.getByRole('button', { name: 'Cancel' })).toBeTruthy()
    expect(screen.getByTestId('consent-save').textContent).toBe('Record permission')
    expect(screen.queryByRole('alert')).toBeNull()
  })
})

describe('recording the permission', () => {
  it('stops Record permission until a date is given, and sends nothing', async () => {
    const user = userEvent.setup()
    const { bridge, onClose } = open()
    await screen.findByRole('dialog', { name: TITLE })

    fireEvent.change(box('Given on'), { target: { value: '' } })
    await user.click(recordButton())
    expect(await screen.findByText('Enter the date the client gave permission.')).toBeTruthy()
    expect(box('Given on').getAttribute('aria-invalid')).toBe('true')
    expect(callsTo(bridge, 'vault.recordConsent')).toEqual([])
    expect(onClose).not.toHaveBeenCalled()

    fireEvent.change(box('Given on'), { target: { value: '2026-10-20' } })
    expect(screen.queryByText('Enter the date the client gave permission.')).toBeNull()
    expect(box('Given on').getAttribute('aria-invalid')).toBeNull()
  })

  it('sends the date, the way it was given and the details trimmed, says so and closes', async () => {
    const user = userEvent.setup()
    const success = vi.spyOn(toast, 'success')
    const { bridge, onClose } = open()
    await screen.findByRole('dialog', { name: TITLE })

    fireEvent.change(box('Given on'), { target: { value: '2026-10-20' } })
    await user.selectOptions(howBox(), 'engagement_letter')
    await user.type(box('Where the signed authority is filed'), '  Permissions folder, 2026  ')
    await user.type(box('What it covers'), 'HMRC Government Gateway ')
    await user.type(box('Notes'), '   ')

    await user.click(recordButton())
    await waitFor(() => expect(onClose).toHaveBeenCalledTimes(1))
    expect(callsTo(bridge, 'vault.recordConsent')).toEqual([
      { clientId: 7, givenOn: '2026-10-20', method: 'engagement_letter', evidence: 'Permissions folder, 2026', scope: 'HMRC Government Gateway', notes: null }
    ])
    expect(success).toHaveBeenCalledWith('Permission recorded', { description: `${CLIENT.name}’s government sign-in can now be stored.` })
  })

  it('sends today, a signed agreement and blank details as null when nothing is changed', async () => {
    const user = userEvent.setup()
    const { bridge, onClose } = open()
    await screen.findByRole('dialog', { name: TITLE })

    await user.click(recordButton())
    await waitFor(() => expect(onClose).toHaveBeenCalledTimes(1))
    expect(callsTo(bridge, 'vault.recordConsent')).toEqual([{ clientId: 7, givenOn: todayInLondon(), method: 'signed_agreement', evidence: null, scope: null, notes: null }])
  })

  it('waits to close while the save runs', async () => {
    const user = userEvent.setup()
    let answer: (value: unknown) => void = () => undefined
    const { onClose } = open({ 'vault.recordConsent': (req) => new Promise((resolve) => (answer = () => resolve(recorded(req)))) })
    await screen.findByRole('dialog', { name: TITLE })

    await user.click(recordButton())
    await waitFor(() => expect(recordButton().disabled).toBe(true))
    expect((screen.getByRole('button', { name: 'Cancel' }) as HTMLButtonElement).disabled).toBe(true)
    await user.click(screen.getByRole('button', { name: 'Close' }))
    expect(onClose).not.toHaveBeenCalled()

    answer(undefined)
    await waitFor(() => expect(onClose).toHaveBeenCalledTimes(1))
  })
})

describe('a refusal', () => {
  it('shows one that names a field on its box, and stays open', async () => {
    const user = userEvent.setup()
    const { onClose } = open({ 'vault.recordConsent': () => refuse('invalid', 'The date permission was given can’t be after today.', 'givenOn') })
    await screen.findByRole('dialog', { name: TITLE })

    await user.click(recordButton())
    expect(await screen.findByText('The date permission was given can’t be after today.')).toBeTruthy()
    expect(box('Given on').getAttribute('aria-invalid')).toBe('true')
    expect(screen.queryByRole('alert')).toBeNull()
    expect(onClose).not.toHaveBeenCalled()
  })

  it('shows one that names none above the buttons, tied to Record permission, and stays open', async () => {
    const user = userEvent.setup()
    const { onClose } = open({ 'vault.recordConsent': () => refuse('conflict', 'Permission is already on record for this client.') })
    await screen.findByRole('dialog', { name: TITLE })

    await user.click(recordButton())
    const alert = await screen.findByRole('alert')
    expect(alert.textContent).toContain('Permission is already on record for this client.')
    expect(screen.getByTestId('consent-save').getAttribute('aria-describedby')).toBe(alert.id)
    expect(onClose).not.toHaveBeenCalled()
  })
})

describe('Cancel', () => {
  it('closes without sending anything', async () => {
    const user = userEvent.setup()
    const { bridge, onClose } = open()
    await screen.findByRole('dialog', { name: TITLE })

    await user.click(screen.getByRole('button', { name: 'Cancel' }))
    expect(onClose).toHaveBeenCalledTimes(1)
    expect(callsTo(bridge, 'vault.recordConsent')).toEqual([])
  })
})
