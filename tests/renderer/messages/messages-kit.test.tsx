// @vitest-environment jsdom
/** What the review list's screens draw alike (block 11C; src/renderer/src/screens/messages/messagesKit.tsx). Everyone is made up. */
import { cleanup, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { useState } from 'react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { choicesOf, deletedWords, FilePlaces, fromWords, likely, offeredWords, toPlace, usualPlaces, type Places } from '@renderer/screens/messages/messagesKit'
import { HARBOUR, installBridge, message, renderWithApp, ROBIN } from './kit'

afterEach(cleanup)

describe('the words', () => {
  it('say who a message is from, always with what it came from', () => {
    expect(fromWords({ senderName: 'Ann Lee', senderAddress: 'ann.lee@example.com' })).toBe('Ann Lee (ann.lee@example.com)')
    expect(fromWords({ senderName: null, senderAddress: '07700 900123' })).toBe('07700 900123')
  })

  it('say when it goes', () => {
    expect(deletedWords('2027-03-30', '2026-12-30')).toBe('Deleted on 30 Mar 2027 if nobody acts')
    expect(deletedWords('2026-12-30', '2026-12-30')).toBe('Due to be deleted today')
  })

  it('say why someone is offered, and whether it is more than a name', () => {
    expect([HARBOUR, ROBIN, { ...HARBOUR, by: ['email' as const, 'name' as const], remembered: true }, { ...HARBOUR, by: [], remembered: true }].map(offeredWords)).toEqual([
      'the same email address', 'the same name', 'chosen for this sender before; the same email address and name', 'chosen for this sender before'
    ])
    expect([HARBOUR, ROBIN, { ...ROBIN, by: [], remembered: true }].map(likely)).toEqual([true, false, true])
  })
})

describe('where each file goes', () => {
  const { files } = message()

  it('is the folder to start with, or the encrypted store where there are no folders, and nothing for a program', () => {
    expect(toPlace(files).map((f) => f.id)).toEqual([1, 2])
    expect(choicesOf(usualPlaces(files, true))).toEqual([{ id: 1, to: 'folder' }, { id: 2, to: 'folder' }])
    expect(choicesOf(usualPlaces(files, false))).toEqual([{ id: 1, to: 'encrypted', category: 'general' }, { id: 2, to: 'encrypted', category: 'general' }])
  })

  it('is chosen file by file', async () => {
    installBridge({})
    const told = vi.fn()
    function Held(): JSX.Element {
      const [places, setPlaces] = useState<Places>(usualPlaces(files, true))
      told(choicesOf(places))
      return <FilePlaces files={files} places={places} setPlace={(id, place) => setPlaces((p) => ({ ...p, [id]: place }))} withFolders />
    }
    renderWithApp(<Held />)
    const user = userEvent.setup()
    await user.selectOptions(screen.getByLabelText('Where Passport.jpg goes'), 'Encrypted: Identity (AML)')
    await user.selectOptions(screen.getByLabelText('Where Letter.pdf goes'), 'Don’t keep it')
    expect(told).toHaveBeenLastCalledWith([{ id: 1, to: 'none' }, { id: 2, to: 'encrypted', category: 'identity' }])
    const group = screen.getByRole('group', { name: 'Where each file goes' })
    expect(within(group).getByText('Not kept: a program')).toBeTruthy()
    expect(screen.queryByLabelText('Where run.exe goes')).toBeNull()
  })

  it('offers no folder where there are none, and is not there without files', () => {
    installBridge({})
    renderWithApp(<FilePlaces files={files} places={usualPlaces(files, false)} setPlace={vi.fn()} withFolders={false} />)
    expect(within(screen.getByLabelText('Where Letter.pdf goes')).queryByText('The Incoming folder')).toBeNull()
    cleanup()
    renderWithApp(<FilePlaces files={[]} places={{}} setPlace={vi.fn()} withFolders />)
    expect(screen.queryByRole('group')).toBeNull()
  })
})
