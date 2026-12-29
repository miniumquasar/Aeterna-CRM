// @vitest-environment jsdom
/**
 * P11.51b: the tag picker, opened from a row's Tags on the Files tab against
 * a stand-in API: the tags under their headings, a tag put on and one taken
 * off, nothing changed, a tax year the list has no tag for, the search, a
 * new tag, refusals, the keyboard, and the tags read or not read. A mixed
 * tick box needs many files, which only the picker itself can be given until
 * the tab's bar opens it for many (P11.53), so that part draws the picker on
 * its own. The date is fixed, so the tax years offered are the same on any
 * day. Made-up clients, files and tags only.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { cleanup, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import type { ClientFile, FileTag } from '@shared/contracts/files'
import ClientFilesTab from '@renderer/screens/files/ClientFilesTab'
import { TagPicker } from '@renderer/screens/files/TagPicker'
import { foldText, nextTick } from '@renderer/screens/files/useTagPicker'
import type { FileRow } from '@renderer/screens/files/useClientFilesTab'
import { toast } from '@renderer/stores/toast'
import { callsTo, clientFiles, file, installBridge, ok, refuse, renderWithApp, TAGS, type Answer, type FakeBridge } from './kit'

const CLIENT = 7
const NAME = 'Accounts 2026.pdf'
/** A tag the practice made with an accent in its name, beside the kit's own. */
const CAFE: FileTag = { id: 42, name: 'Café receipts', colour: 'danger', kind: 'custom', parentId: null, heading: false, files: 0, children: [] }
/** A tag on the third level, under Year end pack / Signed: nothing may go under it. */
const THIRD: FileTag = { id: 43, name: 'By both directors', colour: 'neutral', kind: 'custom', parentId: 41, heading: false, files: 0, children: [] }
/** The tag `fileTags.save` makes in these tests, as the list gives it afterwards. */
const MADE: FileTag = { id: 50, name: 'Board minutes', colour: 'success', kind: 'custom', parentId: 40, heading: false, files: 0, children: [] }

beforeEach(() => {
  // 29 Dec 2026: the tax year in progress is 2026-27, and the six before it go back to 2020-21.
  vi.useFakeTimers({ toFake: ['Date'] })
  vi.setSystemTime(new Date('2026-12-29T12:00:00.000Z'))
})

afterEach(() => {
  cleanup()
  vi.useRealTimers()
  vi.restoreAllMocks()
  delete window.aeterna
  window.sessionStorage.clear()
})

type Opened = { bridge: FakeBridge; user: ReturnType<typeof userEvent.setup>; dialog: HTMLElement }

/** The tab with one file, carrying those tags, and the picker opened on it. */
async function openOn(tags: number[], over: Record<string, Answer> = {}): Promise<Opened> {
  const bridge = installBridge({
    'fileTags.list': () => ok([...TAGS, CAFE]),
    'files.list': () => ok(clientFiles({ files: [file({ id: 4, tags })] })),
    'files.tag': (req) => {
      const { ids, add, remove, taxYears } = req as { ids: number[]; add?: number[]; remove?: number[]; taxYears?: string[] }
      return ok({ files: ids.length, put: (add?.length ?? 0) + (taxYears?.length ?? 0), takenOff: remove?.length ?? 0 })
    },
    ...over
  })
  renderWithApp(<ClientFilesTab clientId={CLIENT} />)
  const user = userEvent.setup()
  await user.click(await screen.findByRole('button', { name: `Tags for ${NAME}` }))
  const dialog = await screen.findByRole('dialog', { name: 'Tags' })
  await within(dialog).findByRole('group', { name: 'Category' })
  return { bridge, user, dialog }
}

const gone = (): Promise<void> => waitFor(() => expect(screen.queryByRole('dialog', { name: 'Tags' })).toBeNull())
const tick = (dialog: HTMLElement, name: string): HTMLInputElement => within(dialog).getByRole('checkbox', { name }) as HTMLInputElement
/** A tick box's label: the tag's name, in its badge. */
const labelOf = (box: HTMLElement): string | null => (box as HTMLInputElement).labels?.[0]?.textContent ?? null
const shown = (dialog: HTMLElement): Array<string | null> => within(dialog).getAllByRole('checkbox').map(labelOf)
const namesIn = (dialog: HTMLElement, group: string): Array<string | null> => within(within(dialog).getByRole('group', { name: group })).getAllByRole('checkbox').map(labelOf)
const apply = (o: Opened): Promise<void> => o.user.click(within(o.dialog).getByRole('button', { name: 'Apply' }))

describe('the tag picker', () => {
  it('shows the tags under their headings, ticked as the file carries them, with the tax years newest first', async () => {
    const { bridge, dialog } = await openOn([11, 41])
    // The dialog says which file it is for, and opening it opens nothing else.
    expect(within(dialog).getByText(NAME)).toBeTruthy()
    expect(callsTo(bridge, 'files.open')).toEqual([])
    expect(within(dialog).getAllByRole('group').map((group) => group.querySelector('legend')?.textContent)).toEqual(['Category', 'Tax year', 'Source', 'The practice’s own tags'])
    // A heading is never put on a file, so it has no tick box.
    expect(within(dialog).queryByRole('checkbox', { name: 'Category' })).toBeNull()
    expect(within(dialog).queryByRole('checkbox', { name: 'Tax year' })).toBeNull()
    expect(namesIn(dialog, 'Category')).toEqual(['Accounts', 'Tax'])
    // The year the list has a tag for stands once, among the seven offered.
    expect(namesIn(dialog, 'Tax year')).toEqual(['2026-27', '2025-26', '2024-25', '2023-24', '2022-23', '2021-22', '2020-21'])
    // A tag under a tag follows it.
    expect(namesIn(dialog, 'The practice’s own tags')).toEqual(['Year end pack', 'Signed', 'Café receipts'])
    expect(tick(dialog, 'Accounts').checked).toBe(true)
    expect(tick(dialog, 'Signed').checked).toBe(true)
    expect(tick(dialog, 'Tax').checked).toBe(false)
    expect(tick(dialog, 'Year end pack').checked).toBe(false)
    expect(tick(dialog, '2026-27').checked).toBe(false)
    // One file: nothing is mixed.
    expect(within(dialog).getAllByRole('checkbox').some((box) => (box as HTMLInputElement).indeterminate)).toBe(false)
  })

  it('puts a tag on and takes one off in one call, with only what changed, says so, closes and has the list read again', async () => {
    const success = vi.spyOn(toast, 'success')
    const o = await openOn([11, 41])
    const lists = callsTo(o.bridge, 'files.list').length
    await o.user.click(tick(o.dialog, 'Tax'))
    await o.user.click(tick(o.dialog, 'Accounts'))
    expect(tick(o.dialog, 'Tax').checked).toBe(true)
    expect(tick(o.dialog, 'Accounts').checked).toBe(false)
    await apply(o)
    await gone()
    // The file by its record, the tags by their ids; Signed, which was left alone, isn't sent.
    expect(callsTo(o.bridge, 'files.tag')).toEqual([{ ids: [4], add: [12], remove: [11] }])
    expect(success).toHaveBeenCalledWith('Tags saved', { description: NAME })
    await waitFor(() => expect(callsTo(o.bridge, 'files.list').length).toBeGreaterThan(lists))
  })

  it('sends nothing and says nothing when nothing changed, or when a tick was put back as it was', async () => {
    const success = vi.spyOn(toast, 'success')
    const first = await openOn([11])
    await apply(first)
    await gone()
    expect(callsTo(first.bridge, 'files.tag')).toEqual([])
    cleanup()

    const second = await openOn([11])
    await second.user.click(tick(second.dialog, 'Tax'))
    await second.user.click(tick(second.dialog, 'Tax'))
    await second.user.click(tick(second.dialog, 'Accounts'))
    await second.user.click(tick(second.dialog, 'Accounts'))
    await second.user.click(tick(second.dialog, '2026-27'))
    await second.user.click(tick(second.dialog, '2026-27'))
    await apply(second)
    await gone()
    expect(callsTo(second.bridge, 'files.tag')).toEqual([])
    expect(success).not.toHaveBeenCalled()
  })

  it('sends a tax year the list has no tag for by its name, and one it has a tag for by the tag', async () => {
    const o = await openOn([])
    await o.user.click(tick(o.dialog, '2026-27'))
    await o.user.click(tick(o.dialog, '2024-25'))
    await o.user.click(tick(o.dialog, '2025-26'))
    expect(tick(o.dialog, '2026-27').checked).toBe(true)
    await apply(o)
    await gone()
    expect(callsTo(o.bridge, 'files.tag')).toEqual([{ ids: [4], add: [21], taxYears: ['2026-27', '2024-25'] }])
  })

  it('sends a tax year alone, and a tag taken off alone, each with nothing else beside it', async () => {
    const first = await openOn([11])
    await first.user.click(tick(first.dialog, '2026-27'))
    await apply(first)
    await gone()
    expect(callsTo(first.bridge, 'files.tag')).toEqual([{ ids: [4], taxYears: ['2026-27'] }])
    cleanup()

    const second = await openOn([11])
    await second.user.click(tick(second.dialog, 'Accounts'))
    await apply(second)
    await gone()
    expect(callsTo(second.bridge, 'files.tag')).toEqual([{ ids: [4], remove: [11] }])
  })

  it('searches the names without regard to case or accents, keeping what is under a tag found and what is above one', async () => {
    const o = await openOn([])
    const search = within(o.dialog).getByRole('searchbox', { name: 'Search the tags' })
    // A tag under a tag: the one above it stays to say where it is. Spaces round what was typed don't count.
    await o.user.type(search, '  SIG ')
    expect(shown(o.dialog)).toEqual(['Year end pack', 'Signed'])
    // A tag found keeps the tags under it.
    await o.user.clear(search)
    await o.user.type(search, 'year end')
    expect(shown(o.dialog)).toEqual(['Year end pack', 'Signed'])
    // An accent typed or not, the tag is found.
    await o.user.clear(search)
    await o.user.type(search, 'cafe')
    expect(shown(o.dialog)).toEqual(['Café receipts'])
    // A heading found keeps everything under it: Tax, in Category, and every tax year.
    await o.user.clear(search)
    await o.user.type(search, 'tax')
    expect(within(o.dialog).getAllByRole('group').map((group) => group.querySelector('legend')?.textContent)).toEqual(['Category', 'Tax year'])
    expect(namesIn(o.dialog, 'Category')).toEqual(['Tax'])
    expect(namesIn(o.dialog, 'Tax year')).toHaveLength(7)
    // A tick made while searching is kept when the search is cleared.
    await o.user.click(tick(o.dialog, 'Tax'))
    await o.user.clear(search)
    expect(tick(o.dialog, 'Tax').checked).toBe(true)
    expect(tick(o.dialog, 'Accounts').checked).toBe(false)
  })

  it('says when no tag has what was typed, and starts a new tag from it', async () => {
    const o = await openOn([], { 'fileTags.save': () => ok({ id: MADE.id, name: MADE.name, colour: 'neutral', kind: 'custom', parentId: null }) })
    await o.user.type(within(o.dialog).getByRole('searchbox', { name: 'Search the tags' }), '  Board minutes ')
    expect(within(o.dialog).getByTestId('tag-picker-none').textContent).toBe('No tag has “Board minutes” in its name.')
    expect(within(o.dialog).queryByRole('checkbox')).toBeNull()
    await o.user.click(within(o.dialog).getByRole('button', { name: 'New tag' }))
    expect((within(o.dialog).getByRole('textbox', { name: /Name/ }) as HTMLInputElement).value).toBe('Board minutes')
    // Added, the whole list is back: the search that found nothing is cleared.
    await o.user.click(within(o.dialog).getByRole('button', { name: 'Add the tag' }))
    const search = await within(o.dialog).findByRole('searchbox', { name: 'Search the tags' })
    expect((search as HTMLInputElement).value).toBe('')
    expect(tick(o.dialog, 'Accounts')).toBeTruthy()
  })

  it('starts a new tag with an empty name when the search found something', async () => {
    const o = await openOn([])
    await o.user.type(within(o.dialog).getByRole('searchbox', { name: 'Search the tags' }), 'tax')
    await o.user.click(within(o.dialog).getByRole('button', { name: 'New tag' }))
    expect((within(o.dialog).getByRole('textbox', { name: /Name/ }) as HTMLInputElement).value).toBe('')
  })

  it('leaves out at Apply a tag the list no longer has', async () => {
    let made = false
    const o = await openOn([], {
      // Once the new tag is saved, the list is read again, and someone else has removed Café receipts meanwhile.
      'fileTags.list': () => ok(made ? [...TAGS, { ...MADE, parentId: null }] : [...TAGS, CAFE]),
      'fileTags.save': () => ((made = true), ok({ id: MADE.id, name: MADE.name, colour: 'neutral', kind: 'custom', parentId: null }))
    })
    await o.user.click(tick(o.dialog, 'Café receipts'))
    await o.user.click(tick(o.dialog, 'Tax'))
    await o.user.click(within(o.dialog).getByRole('button', { name: 'New tag' }))
    await o.user.type(within(o.dialog).getByRole('textbox', { name: /Name/ }), 'Board minutes')
    await o.user.click(within(o.dialog).getByRole('button', { name: 'Add the tag' }))
    await within(o.dialog).findByRole('checkbox', { name: 'Board minutes' })
    await waitFor(() => expect(within(o.dialog).queryByRole('checkbox', { name: 'Café receipts' })).toBeNull())
    await apply(o)
    await gone()
    expect(callsTo(o.bridge, 'files.tag')).toEqual([{ ids: [4], add: [12, 50] }])
  })

  it('adds a new tag to the practice’s list, ticks it, and puts it on the file at Apply', async () => {
    let made = false
    const o = await openOn([], {
      'fileTags.list': () => ok(made ? [TAGS[0], TAGS[1], TAGS[2], { ...TAGS[3], children: [...TAGS[3].children, MADE] }, CAFE] : [...TAGS, CAFE]),
      'fileTags.save': () => ((made = true), ok({ id: MADE.id, name: MADE.name, colour: MADE.colour, kind: 'custom', parentId: MADE.parentId }))
    })
    await o.user.click(tick(o.dialog, 'Tax'))
    await o.user.click(within(o.dialog).getByRole('button', { name: 'New tag' }))
    // The form takes the list's place, under its own heading, and starts in the name's box, which is empty.
    const form = within(o.dialog).getByRole('group', { name: 'New tag' })
    expect(within(o.dialog).queryByRole('checkbox')).toBeNull()
    const name = within(form).getByRole('textbox', { name: /Name/ }) as HTMLInputElement
    await waitFor(() => expect(document.activeElement).toBe(name))
    expect(name.value).toBe('')
    expect(name.getAttribute('maxlength')).toBe('60')
    // Six colours, each named in words; grey unless another is chosen.
    const colours = within(form).getAllByRole('radio')
    expect(colours.map((card) => card.textContent)).toEqual(['TagGrey', 'TagTheme colour', 'TagGreen', 'TagAmber', 'TagRed', 'TagBlue'])
    expect(within(form).getByRole('radio', { name: /Grey/ }).getAttribute('aria-checked')).toBe('true')
    // Where it may go: the top, or under a tag with room below it; never straight under Tax year, nor under a tag on the third level.
    const under = within(form).getByRole('combobox', { name: 'Goes under' }) as HTMLSelectElement
    expect([...under.options].map((option) => option.textContent)).toEqual([
      'The top of the list',
      'Category',
      'Category / Accounts',
      'Category / Tax',
      'Tax year / 2025-26',
      'Source',
      'Source / Email',
      'Year end pack',
      'Year end pack / Signed',
      'Café receipts'
    ])
    await o.user.type(name, '  Board minutes ')
    await o.user.click(within(form).getByRole('radio', { name: /Green/ }))
    await o.user.selectOptions(under, 'Year end pack')
    await o.user.click(within(form).getByRole('button', { name: 'Add the tag' }))
    // The list is back, with the new tag ticked and what was ticked before kept; the button that opened the form has the focus again.
    const fresh = await within(o.dialog).findByRole('checkbox', { name: 'Board minutes' })
    expect(callsTo(o.bridge, 'fileTags.save')).toEqual([{ name: 'Board minutes', colour: 'success', parentId: 40 }])
    expect((fresh as HTMLInputElement).checked).toBe(true)
    expect(tick(o.dialog, 'Tax').checked).toBe(true)
    expect(within(o.dialog).queryByRole('group', { name: 'New tag' })).toBeNull()
    await waitFor(() => expect(document.activeElement).toBe(within(o.dialog).getByRole('button', { name: 'New tag' })))
    // Nothing is on the file until Apply.
    expect(callsTo(o.bridge, 'files.tag')).toEqual([])
    await apply(o)
    await gone()
    expect(callsTo(o.bridge, 'files.tag')).toEqual([{ ids: [4], add: [12, 50] }])
  })

  it('offers no place under a tag on the third level', async () => {
    const deep = { ...TAGS[3], children: [{ ...TAGS[3].children[0], children: [THIRD] }] }
    const o = await openOn([], { 'fileTags.list': () => ok([TAGS[0], TAGS[1], TAGS[2], deep]) })
    // It is drawn, under the tag it sits under.
    expect(namesIn(o.dialog, 'The practice’s own tags')).toEqual(['Year end pack', 'Signed', 'By both directors'])
    await o.user.click(within(o.dialog).getByRole('button', { name: 'New tag' }))
    const places = [...(within(o.dialog).getByRole('combobox', { name: 'Goes under' }) as HTMLSelectElement).options].map((option) => option.textContent)
    expect(places).toContain('Year end pack / Signed')
    expect(places.some((place) => place?.includes('By both directors'))).toBe(false)
  })

  it('puts a new tag at the top of the list unless a place is chosen, and adds it on Enter without applying', async () => {
    const o = await openOn([], { 'fileTags.save': () => ok({ id: 60, name: 'Urgent', colour: 'neutral', kind: 'custom', parentId: null }) })
    await o.user.click(within(o.dialog).getByRole('button', { name: 'New tag' }))
    await o.user.type(within(o.dialog).getByRole('textbox', { name: /Name/ }), 'Urgent{Enter}')
    await waitFor(() => expect(callsTo(o.bridge, 'fileTags.save')).toEqual([{ name: 'Urgent', colour: 'neutral', parentId: null }]))
    await waitFor(() => expect(within(o.dialog).queryByRole('group', { name: 'New tag' })).toBeNull())
    // Enter added the tag; the dialog is still open and nothing went on the file.
    expect(screen.getByRole('dialog', { name: 'Tags' })).toBeTruthy()
    expect(callsTo(o.bridge, 'files.tag')).toEqual([])
  })

  it('asks for a name, shows a refusal beside the field it names, and goes back to the list when the tag isn’t added', async () => {
    const TAKEN = 'There is already a tag called Signed under Year end pack.'
    const TOO_DEEP = 'Tags go three levels deep at most, and that would make a fourth.'
    let refusal: unknown = refuse('conflict', TAKEN, 'name')
    const o = await openOn([11], { 'fileTags.save': () => refusal })
    await o.user.click(tick(o.dialog, 'Tax'))
    await o.user.click(within(o.dialog).getByRole('button', { name: 'New tag' }))
    const form = within(o.dialog).getByRole('group', { name: 'New tag' })
    const name = within(form).getByRole('textbox', { name: /Name/ })
    await o.user.click(within(form).getByRole('button', { name: 'Add the tag' }))
    expect(await within(form).findByText('Give the tag a name.')).toBeTruthy()
    expect(callsTo(o.bridge, 'fileTags.save')).toEqual([])
    await o.user.type(name, 'Signed')
    // Typing clears what was said about the name.
    expect(within(form).queryByText('Give the tag a name.')).toBeNull()
    await o.user.click(within(form).getByRole('button', { name: 'Add the tag' }))
    expect(await within(form).findByText(TAKEN)).toBeTruthy()
    expect(name.getAttribute('aria-invalid')).toBe('true')
    refusal = refuse('invalid', TOO_DEEP, 'parentId')
    await o.user.click(within(form).getByRole('button', { name: 'Add the tag' }))
    expect(await within(form).findByText(TOO_DEEP)).toBeTruthy()
    expect(within(form).getByRole('combobox', { name: 'Goes under' }).getAttribute('aria-invalid')).toBe('true')
    expect(name.getAttribute('aria-invalid')).not.toBe('true')
    // A refusal that names no field of the form is said beside the name.
    refusal = refuse('forbidden', 'Sign in again to change the tags.')
    await o.user.click(within(form).getByRole('button', { name: 'Add the tag' }))
    expect(await within(form).findByText('Sign in again to change the tags.')).toBeTruthy()
    await o.user.click(within(form).getByRole('button', { name: 'Don’t add it' }))
    // The ticks are as they were left.
    expect(tick(o.dialog, 'Tax').checked).toBe(true)
    expect(tick(o.dialog, 'Accounts').checked).toBe(true)
    await waitFor(() => expect(document.activeElement).toBe(within(o.dialog).getByRole('button', { name: 'New tag' })))
  })

  it('shows a refusal of Apply above the buttons in the main process’s words, and stays open with the ticks kept', async () => {
    const GONE = 'One of those tags is no longer in the list. Close this and open it again.'
    const success = vi.spyOn(toast, 'success')
    const o = await openOn([], { 'files.tag': () => refuse('invalid', GONE) })
    await o.user.click(tick(o.dialog, 'Tax'))
    await apply(o)
    expect(await within(o.dialog).findByText(GONE)).toBeTruthy()
    expect(success).not.toHaveBeenCalled()
    expect(tick(o.dialog, 'Tax').checked).toBe(true)
    // Changing a tick takes the message away.
    await o.user.click(tick(o.dialog, 'Accounts'))
    expect(within(o.dialog).queryByText(GONE)).toBeNull()
  })

  it('is worked from the keyboard: arrows move between the search box and the tick boxes, Space ticks, Enter applies', async () => {
    const o = await openOn([])
    const search = within(o.dialog).getByRole('searchbox', { name: 'Search the tags' })
    await waitFor(() => expect(document.activeElement).toBe(search))
    await o.user.keyboard('{ArrowDown}')
    expect(document.activeElement).toBe(tick(o.dialog, 'Accounts'))
    await o.user.keyboard('{ArrowDown}')
    expect(document.activeElement).toBe(tick(o.dialog, 'Tax'))
    await o.user.keyboard(' ')
    expect(tick(o.dialog, 'Tax').checked).toBe(true)
    await o.user.keyboard('{End}')
    expect(document.activeElement).toBe(tick(o.dialog, 'Café receipts'))
    // Nothing is below the last one.
    await o.user.keyboard('{ArrowDown}')
    expect(document.activeElement).toBe(tick(o.dialog, 'Café receipts'))
    await o.user.keyboard('{Home}')
    expect(document.activeElement).toBe(tick(o.dialog, 'Accounts'))
    await o.user.keyboard('{ArrowUp}')
    expect(document.activeElement).toBe(search)
    // Up from the search box goes nowhere, and Home and End there are the box's own.
    await o.user.keyboard('{ArrowUp}{End}')
    expect(document.activeElement).toBe(search)
    await o.user.keyboard('{ArrowDown}{Enter}')
    await gone()
    expect(callsTo(o.bridge, 'files.tag')).toEqual([{ ids: [4], add: [12] }])
  })

  it('closes on Escape with nothing sent', async () => {
    const o = await openOn([])
    await o.user.click(tick(o.dialog, 'Tax'))
    await o.user.keyboard('{Escape}')
    await gone()
    expect(callsTo(o.bridge, 'files.tag')).toEqual([])
  })

  it('says so while the tags are read, and offers Try again when they can’t be', async () => {
    let answers = 0
    let release: (value: unknown) => void = () => undefined
    const bridge = installBridge({
      // The tab reads the tags too, to name each file's: it is answered at once. The picker's own read is held, then refused; Try again is answered.
      'fileTags.list': () => {
        answers += 1
        if (answers === 1) return ok(TAGS)
        if (answers === 2) return new Promise((resolve) => (release = resolve))
        return ok(TAGS)
      },
      'files.list': () => ok(clientFiles({ files: [file({ id: 4 })] }))
    })
    const { client } = renderWithApp(<ClientFilesTab clientId={CLIENT} />)
    const user = userEvent.setup()
    await screen.findByRole('button', { name: `Tags for ${NAME}` })
    // The tab's copy of the tags is thrown away, so the picker has to read them itself.
    client.removeQueries({ queryKey: ['fileTags.list'] })
    await user.click(screen.getByRole('button', { name: `Tags for ${NAME}` }))
    const dialog = await screen.findByRole('dialog', { name: 'Tags' })
    expect(await within(dialog).findByText('Reading the tags…')).toBeTruthy()
    expect(within(dialog).queryByRole('button', { name: 'Apply' })).toBeNull()
    release(refuse('unavailable', 'The tags can’t be read just now.'))
    expect(await within(dialog).findByText('The tags couldn’t be read')).toBeTruthy()
    expect(within(dialog).getByText('The tags can’t be read just now.')).toBeTruthy()
    await user.click(within(dialog).getByRole('button', { name: 'Try again' }))
    // Read, the picker is drawn in its form.
    expect(await screen.findByRole('group', { name: 'Category' })).toBeTruthy()
    expect(within(screen.getByRole('dialog', { name: 'Tags' })).getByRole('button', { name: 'Apply' })).toBeTruthy()
    expect(callsTo(bridge, 'fileTags.list')).toHaveLength(3)
  })
})

describe('the tag picker for many files', () => {
  const row = (over: Partial<ClientFile>): FileRow => ({ ...file(over), tagList: [] })
  /** Three files: Accounts on all three, Tax on one, Email on two, the rest on none. */
  const THREE = [row({ id: 4, fileName: 'One.pdf', tags: [11, 12, 31] }), row({ id: 5, fileName: 'Two.pdf', tags: [11, 31] }), row({ id: 6, fileName: 'Three.pdf', tags: [11] })]

  async function openMany(): Promise<Opened & { closed: ReturnType<typeof vi.fn> }> {
    const bridge = installBridge({ 'fileTags.list': () => ok(TAGS), 'files.tag': () => ok({ files: 3, put: 0, takenOff: 0 }) })
    const closed = vi.fn()
    renderWithApp(<TagPicker files={THREE} onClose={closed} />)
    // The picker reads the tags itself here, and is drawn in its form once they are read.
    await screen.findByRole('group', { name: 'Category' })
    return { bridge, user: userEvent.setup(), dialog: screen.getByRole('dialog', { name: 'Tags' }), closed }
  }

  it('says how many files it is for, and shows a tag only some of them carry as mixed, with how many', async () => {
    const { dialog } = await openMany()
    expect(within(dialog).getByText('3 files')).toBeTruthy()
    expect(tick(dialog, 'Accounts').checked).toBe(true)
    expect(tick(dialog, 'Accounts').indeterminate).toBe(false)
    expect(tick(dialog, 'Tax').indeterminate).toBe(true)
    expect(tick(dialog, 'Tax').checked).toBe(false)
    expect(within(dialog).getByText('On 1 of the 3 files')).toBeTruthy()
    expect(tick(dialog, 'Email').indeterminate).toBe(true)
    expect(within(dialog).getByText('On 2 of the 3 files')).toBeTruthy()
    expect(tick(dialog, 'Signed').checked).toBe(false)
    expect(tick(dialog, 'Signed').indeterminate).toBe(false)
  })

  it('takes a mixed tick box round mixed, ticked, unticked and mixed again, and sends each for every file', async () => {
    const o = await openMany()
    // Ticked: on every file. The count under it goes while it isn't mixed.
    await o.user.click(tick(o.dialog, 'Tax'))
    expect(tick(o.dialog, 'Tax').checked).toBe(true)
    expect(tick(o.dialog, 'Tax').indeterminate).toBe(false)
    expect(within(o.dialog).queryByText('On 1 of the 3 files')).toBeNull()
    // Unticked: off every file.
    await o.user.click(tick(o.dialog, 'Email'))
    await o.user.click(tick(o.dialog, 'Email'))
    expect(tick(o.dialog, 'Email').checked).toBe(false)
    expect(tick(o.dialog, 'Email').indeterminate).toBe(false)
    // Round to mixed again: left as it is, and not sent.
    await o.user.click(tick(o.dialog, 'Signed'))
    await o.user.click(tick(o.dialog, 'Accounts'))
    await o.user.click(tick(o.dialog, 'Accounts'))
    await apply(o)
    await waitFor(() => expect(o.closed).toHaveBeenCalledTimes(1))
    expect(callsTo(o.bridge, 'files.tag')).toEqual([{ ids: [4, 5, 6], add: [12, 41], remove: [31] }])
  })

  it('leaves a mixed tag alone once it has gone round to mixed again', async () => {
    const o = await openMany()
    await o.user.click(tick(o.dialog, 'Tax'))
    await o.user.click(tick(o.dialog, 'Tax'))
    await o.user.click(tick(o.dialog, 'Tax'))
    expect(tick(o.dialog, 'Tax').indeterminate).toBe(true)
    expect(within(o.dialog).getByText('On 1 of the 3 files')).toBeTruthy()
    await apply(o)
    await waitFor(() => expect(o.closed).toHaveBeenCalledTimes(1))
    expect(callsTo(o.bridge, 'files.tag')).toEqual([])
  })
})

describe('the tag picker’s rules', () => {
  it('nextTick: a mixed box goes round mixed, on, off; any other between on and off', () => {
    expect(nextTick('mixed', 'mixed')).toBe('on')
    expect(nextTick('on', 'mixed')).toBe('off')
    expect(nextTick('off', 'mixed')).toBe('mixed')
    expect(nextTick('off', 'off')).toBe('on')
    expect(nextTick('on', 'off')).toBe('off')
    expect(nextTick('on', 'on')).toBe('off')
    expect(nextTick('off', 'on')).toBe('on')
  })

  it('foldText: without regard to case or accents', () => {
    expect(foldText('Café RECEIPTS')).toBe('cafe receipts')
    expect(foldText('Ångström')).toBe('angstrom')
    expect(foldText('2026-27')).toBe('2026-27')
  })
})
