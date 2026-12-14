// @vitest-environment jsdom
/**
 * P3.157a: the temporary password dialog (Settings → People → a person →
 * Set a temporary password), pinned before its container moves onto
 * useResetPasswordDialog() and ResetPasswordDialogView (P3.157b): the
 * password's check before it is sent, Suggest one, the password shown once
 * it is set, a refusal under the box, Cancel, and a fresh form each time the
 * dialog opens.
 */
import { useState } from 'react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { cleanup, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import type { Person } from '@shared/contracts/auth'
import { passwordProblem } from '@shared/domain/auth'
import { ResetPasswordDialog } from '@renderer/screens/auth/people/ResetPasswordDialog'
import { callsTo, installBridge, ok, refuse, renderWithApp } from './kit'

afterEach(() => {
  cleanup()
  delete window.aeterna
})

const jo: Person = {
  id: 3,
  username: 'jo.junior1',
  name: 'Jo Junior',
  email: null,
  role: 'staff',
  active: true,
  locked: true,
  lockedAt: '2026-10-20T08:30:00.000Z',
  selfUnlocksAt: null,
  mustChangePassword: false,
  failedSignIns: 5,
  lastSignInAt: '2026-10-20T08:00:00.000Z',
  createdAt: '2026-01-01T09:00:00.000Z',
  signedIn: false,
  clients: { assigned: 2, responsible: 0 },
  secondFactor: 'off',
  isYou: false
}

/** The dialog as PersonDialog opens it, with a way to open it again once closed. */
function Harness({ person, onClose }: { person: Person; onClose: () => void }): JSX.Element {
  const [open, setOpen] = useState(true)
  return (
    <>
      <button type="button" onClick={() => setOpen(true)}>
        Open again
      </button>
      <ResetPasswordDialog
        person={person}
        open={open}
        onClose={() => {
          onClose()
          setOpen(false)
        }}
      />
    </>
  )
}

const box = (dialog: HTMLElement): HTMLInputElement => within(dialog).getByTestId('temporary-password') as HTMLInputElement

describe('Set a temporary password', () => {
  it('refuses a password that fails the check, under the box, without sending it', async () => {
    const bridge = installBridge({ 'people.resetPassword': () => ok(jo) })
    renderWithApp(<Harness person={jo} onClose={vi.fn()} />)
    const dialog = await screen.findByRole('dialog', { name: 'A temporary password for Jo Junior' })
    const user = userEvent.setup()
    await user.type(box(dialog), 'short')
    await user.click(within(dialog).getByRole('button', { name: 'Set temporary password' }))
    const tooShort = passwordProblem('short', { username: jo.username, name: jo.name }) ?? ''
    expect(tooShort).not.toBe('')
    expect(within(dialog).getByText(tooShort)).toBeTruthy()
    await user.type(box(dialog), 'x')
    expect(within(dialog).queryByText(tooShort)).toBeNull()
    await user.clear(box(dialog))
    await user.type(box(dialog), jo.username)
    await user.click(within(dialog).getByRole('button', { name: 'Set temporary password' }))
    const isUsername = passwordProblem(jo.username, { username: jo.username, name: jo.name }) ?? ''
    expect(isUsername).not.toBe('')
    expect(within(dialog).getByText(isUsername)).toBeTruthy()
    expect(callsTo(bridge, 'people.resetPassword')).toEqual([])
  })

  it('suggests an easy-to-read-out password', async () => {
    installBridge({})
    renderWithApp(<Harness person={jo} onClose={vi.fn()} />)
    const dialog = await screen.findByRole('dialog', { name: 'A temporary password for Jo Junior' })
    const user = userEvent.setup()
    await user.click(within(dialog).getByRole('button', { name: 'Suggest one' }))
    expect(box(dialog).value).toMatch(/^[a-z2-9]{4}-[a-z2-9]{4}-[a-z2-9]{4}$/)
  })

  it('sets the password, then shows it with what the person does next, and Done closes', async () => {
    const bridge = installBridge({ 'people.resetPassword': () => ok({ ...jo, locked: false, mustChangePassword: true }) })
    const onClose = vi.fn()
    renderWithApp(<Harness person={jo} onClose={onClose} />)
    const dialog = await screen.findByRole('dialog', { name: 'A temporary password for Jo Junior' })
    const user = userEvent.setup()
    await user.type(box(dialog), 'river otter lamp')
    await user.click(within(dialog).getByRole('button', { name: 'Set temporary password' }))
    await waitFor(() => expect(callsTo(bridge, 'people.resetPassword')).toEqual([{ id: 3, temporaryPassword: 'river otter lamp' }]))
    expect(await within(dialog).findByText('river otter lamp')).toBeTruthy()
    expect(within(dialog).getByRole('button', { name: 'Copy' })).toBeTruthy()
    const next = within(dialog).getByText((_text, el) => el?.tagName === 'P' && (el.textContent ?? '').startsWith('Jo Junior signs in with'))
    expect(next.textContent).toBe('Jo Junior signs in with jo.junior1 and this password, then chooses their own. Any session they had open has ended, and their account is unlocked.')
    expect(within(dialog).queryByTestId('temporary-password')).toBeNull()
    await user.click(within(dialog).getByRole('button', { name: 'Done' }))
    expect(onClose).toHaveBeenCalledTimes(1)
    expect(screen.queryByRole('dialog')).toBeNull()
  })

  it('leaves out the unlock line for someone who wasn’t locked', async () => {
    const free = { ...jo, locked: false, lockedAt: null, failedSignIns: 0 }
    installBridge({ 'people.resetPassword': () => ok(free) })
    renderWithApp(<Harness person={free} onClose={vi.fn()} />)
    const dialog = await screen.findByRole('dialog', { name: 'A temporary password for Jo Junior' })
    const user = userEvent.setup()
    await user.type(box(dialog), 'river otter lamp')
    await user.click(within(dialog).getByRole('button', { name: 'Set temporary password' }))
    const next = await within(dialog).findByText((_text, el) => el?.tagName === 'P' && (el.textContent ?? '').startsWith('Jo Junior signs in with'))
    expect(next.textContent).toBe('Jo Junior signs in with jo.junior1 and this password, then chooses their own. Any session they had open has ended.')
  })

  it('shows a refusal under the box and keeps the form', async () => {
    installBridge({ 'people.resetPassword': () => refuse('forbidden', 'Only a partner can set a temporary password.') })
    renderWithApp(<Harness person={jo} onClose={vi.fn()} />)
    const dialog = await screen.findByRole('dialog', { name: 'A temporary password for Jo Junior' })
    const user = userEvent.setup()
    await user.type(box(dialog), 'river otter lamp')
    await user.click(within(dialog).getByRole('button', { name: 'Set temporary password' }))
    expect(await within(dialog).findByText('Only a partner can set a temporary password.')).toBeTruthy()
    expect(box(dialog).value).toBe('river otter lamp')
    expect(within(dialog).queryByRole('button', { name: 'Done' })).toBeNull()
  })

  it('closes on Cancel without a call, and starts afresh when opened again', async () => {
    const bridge = installBridge({ 'people.resetPassword': () => ok(jo) })
    const onClose = vi.fn()
    renderWithApp(<Harness person={jo} onClose={onClose} />)
    const dialog = await screen.findByRole('dialog', { name: 'A temporary password for Jo Junior' })
    const user = userEvent.setup()
    await user.type(box(dialog), 'short')
    await user.click(within(dialog).getByRole('button', { name: 'Set temporary password' }))
    await user.click(within(dialog).getByRole('button', { name: 'Cancel' }))
    expect(onClose).toHaveBeenCalledTimes(1)
    expect(screen.queryByRole('dialog')).toBeNull()
    await user.click(screen.getByRole('button', { name: 'Open again' }))
    const again = await screen.findByRole('dialog', { name: 'A temporary password for Jo Junior' })
    expect(box(again).value).toBe('')
    expect(within(again).queryByText(passwordProblem('short') ?? '')).toBeNull()
    expect(callsTo(bridge, 'people.resetPassword')).toEqual([])
  })
})
