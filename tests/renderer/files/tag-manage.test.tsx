// @vitest-environment jsdom
/**
 * P11.51d: Manage tags, from the tag picker, against a stand-in API: every
 * tag listed with how many files carry it; a tag renamed, recoloured and
 * moved with only what changed sent; a ready-made tag, which keeps its name
 * and its place; a tag removed by a manager or a partner after a question;
 * refusals beside the field they name; and the tick boxes as they were left.
 * Made-up clients, files and tags only.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { cleanup, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import type { FileTag } from '@shared/contracts/files'
import type { Role } from '@shared/domain/roles'
import ClientFilesTab from '@renderer/screens/files/ClientFilesTab'
import { placesFor, READY_MADE } from '@renderer/screens/files/useTagPicker'
import { toast } from '@renderer/stores/toast'
import { callsTo, clientFiles, file, installBridge, ok, refuse, renderWithApp, type Answer, type FakeBridge } from './kit'

const CLIENT = 7
const NAME = 'Accounts 2026.pdf'

const made = (id: number, name: string, over: Partial<FileTag> = {}): FileTag => ({ id, name, colour: 'neutral', kind: 'custom', parentId: null, heading: false, files: 0, children: [], ...over })

/** The practice's list: the three headings with a tag under each, then its own: Year end pack with Signed under it, and Urgent. */
const LIST: FileTag[] = [
  made(1, 'Category', { kind: 'category', heading: true, colour: 'info', children: [made(11, 'Accounts', { kind: 'category', parentId: 1, colour: 'info', files: 12 })] }),
  made(2, 'Tax year', { kind: 'tax_year', heading: true, children: [made(21, '2025-26', { kind: 'tax_year', parentId: 2, files: 1 })] }),
  made(3, 'Source', { kind: 'source', heading: true, children: [made(31, 'Email', { kind: 'source', parentId: 3 })] }),
  made(40, 'Year end pack', { colour: 'success', files: 5, children: [made(41, 'Signed', { parentId: 40, colour: 'warning', files: 3 })] }),
  made(42, 'Urgent', { colour: 'danger', files: 1 })
]

beforeEach(() => {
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

/** The tab with one file, the picker opened on it, and Manage tags opened in the picker. */
async function manage(over: Record<string, Answer> = {}, role: Role = 'partner', ticks: string[] = []): Promise<Opened> {
  const bridge = installBridge(
    {
      'fileTags.list': () => ok(LIST),
      'files.list': () => ok(clientFiles({ files: [file({ id: 4, tags: [11] })] })),
      'fileTags.save': (req) => {
        const { id, name, colour, parentId } = req as { id: number; name?: string; colour?: string; parentId?: number | null }
        return ok({ id, name: name ?? 'As it was', colour: colour ?? 'neutral', kind: 'custom', parentId: parentId ?? null })
      },
      ...over
    },
    role
  )
  renderWithApp(<ClientFilesTab clientId={CLIENT} />)
  const user = userEvent.setup()
  await user.click(await screen.findByRole('button', { name: `Tags for ${NAME}` }))
  const dialog = await screen.findByRole('dialog', { name: 'Tags' })
  await within(dialog).findByRole('group', { name: 'Category' })
  for (const name of ticks) await user.click(within(dialog).getByRole('checkbox', { name }))
  await user.click(within(dialog).getByRole('button', { name: 'Manage tags' }))
  await within(dialog).findByRole('list', { name: 'Manage tags' })
  return { bridge, user, dialog }
}

const change = async (o: Opened, path: string): Promise<HTMLElement> => {
  await o.user.click(within(o.dialog).getByRole('button', { name: `Change the tag ${path}` }))
  return within(o.dialog).findByRole('group', { name: 'Change the tag' })
}
const options = (form: HTMLElement): Array<string | null> => [...(within(form).getByRole('combobox', { name: 'Goes under' }) as HTMLSelectElement).options].map((option) => option.textContent)
const backInList = (o: Opened): Promise<HTMLElement> => within(o.dialog).findByRole('list', { name: 'Manage tags' })

describe('Manage tags', () => {
  it('lists every tag in the list’s order, each with how many files carry it, and takes the place of the tick boxes', async () => {
    const o = await manage()
    const rows = within(within(o.dialog).getByRole('list', { name: 'Manage tags' })).getAllByRole('listitem')
    // A heading is never on a file, so it has no count; a tag on none says so. (Each row ends with its Change button.)
    expect(rows.map((row) => row.textContent?.replace(/Change$/, ''))).toEqual([
      'Category',
      'AccountsOn 12 files',
      'Tax year',
      '2025-26On 1 file',
      'Source',
      'EmailOn no files',
      'Year end packOn 5 files',
      'SignedOn 3 files',
      'UrgentOn 1 file'
    ])
    // A tag under another is set in from it.
    expect(rows.map((row) => (row.className.match(/\bpl-\d+/) ?? ['pl-0'])[0])).toEqual(['pl-0', 'pl-7', 'pl-0', 'pl-7', 'pl-0', 'pl-7', 'pl-0', 'pl-7', 'pl-0'])
    // Each Change says which tag it is for, by its place in the list.
    expect(within(o.dialog).getByRole('button', { name: 'Change the tag Year end pack / Signed' })).toBeTruthy()
    expect(within(o.dialog).getByText('A change here is for every file that carries the tag, for every client.')).toBeTruthy()
    // The tick boxes, the search and New tag give way while it is open; the first Change has the focus.
    expect(within(o.dialog).queryByRole('checkbox')).toBeNull()
    expect(within(o.dialog).queryByRole('searchbox')).toBeNull()
    expect(within(o.dialog).queryByRole('button', { name: 'New tag' })).toBeNull()
    await waitFor(() => expect(document.activeElement).toBe(within(o.dialog).getByRole('button', { name: 'Change the tag Category' })))
  })

  it('goes back to the tick boxes on Done, with what was ticked kept, and Apply then sends it', async () => {
    const o = await manage({ 'files.tag': () => ok({ files: 1, put: 1, takenOff: 0 }) }, 'partner', ['Urgent'])
    await o.user.click(within(o.dialog).getByRole('button', { name: 'Done' }))
    expect((await within(o.dialog).findByRole('checkbox', { name: 'Urgent' }) as HTMLInputElement).checked).toBe(true)
    expect((within(o.dialog).getByRole('checkbox', { name: 'Accounts' }) as HTMLInputElement).checked).toBe(true)
    expect(within(o.dialog).queryByRole('list', { name: 'Manage tags' })).toBeNull()
    // The button that opened Manage tags has the focus again.
    await waitFor(() => expect(document.activeElement).toBe(within(o.dialog).getByRole('button', { name: 'Manage tags' })))
    await o.user.click(within(o.dialog).getByRole('button', { name: 'Apply' }))
    await waitFor(() => expect(callsTo(o.bridge, 'files.tag')).toEqual([{ ids: [4], add: [42] }]))
  })

  it('opens a tag’s form as the tag stands, and offers no place under itself, under a tag of its own, or too deep', async () => {
    const o = await manage()
    const form = await change(o, 'Year end pack')
    const name = within(form).getByRole('textbox', { name: /Name/ }) as HTMLInputElement
    expect(name.value).toBe('Year end pack')
    expect(name.disabled).toBe(false)
    await waitFor(() => expect(document.activeElement).toBe(name))
    expect(within(form).getByRole('radio', { name: /Green/ }).getAttribute('aria-checked')).toBe('true')
    const under = within(form).getByRole('combobox', { name: 'Goes under' }) as HTMLSelectElement
    expect(under.selectedOptions[0].textContent).toBe('The top of the list')
    expect(under.disabled).toBe(false)
    // It has a tag under it, so it takes two levels: it fits at the top or under a top-level tag, never under Tax year, itself or Signed.
    expect(options(form)).toEqual(['The top of the list', 'Category', 'Source', 'Urgent'])
    expect(within(form).getByRole('button', { name: 'Save the tag' })).toBeTruthy()
    expect(within(form).getByRole('button', { name: 'Don’t change it' })).toBeTruthy()
    // The list, the search and the tick boxes give way to the form.
    expect(within(o.dialog).queryByRole('list', { name: 'Manage tags' })).toBeNull()
    await o.user.click(within(form).getByRole('button', { name: 'Don’t change it' }))
    await backInList(o)
    expect(callsTo(o.bridge, 'fileTags.save')).toEqual([])

    // A tag with none under it takes one level: it fits under a second-level tag too. It stands under the tag it is under.
    const signed = await change(o, 'Year end pack / Signed')
    expect((within(signed).getByRole('combobox', { name: 'Goes under' }) as HTMLSelectElement).selectedOptions[0].textContent).toBe('Year end pack')
    expect(options(signed)).toEqual(['The top of the list', 'Category', 'Category / Accounts', 'Tax year / 2025-26', 'Source', 'Source / Email', 'Year end pack', 'Urgent'])
  })

  it('saves a new name alone, trimmed, and goes back to the list with that tag’s Change in focus', async () => {
    const o = await manage()
    const form = await change(o, 'Urgent')
    const name = within(form).getByRole('textbox', { name: /Name/ })
    await o.user.clear(name)
    await o.user.type(name, '  Do first ')
    await o.user.click(within(form).getByRole('button', { name: 'Save the tag' }))
    await backInList(o)
    expect(callsTo(o.bridge, 'fileTags.save')).toEqual([{ id: 42, name: 'Do first' }])
    await waitFor(() => expect(document.activeElement).toBe(within(o.dialog).getByRole('button', { name: 'Change the tag Urgent' })))
  })

  it('saves a colour and a place with only those sent, and the top of the list as no tag above', async () => {
    const o = await manage()
    const form = await change(o, 'Urgent')
    await o.user.click(within(form).getByRole('radio', { name: /Blue/ }))
    await o.user.selectOptions(within(form).getByRole('combobox', { name: 'Goes under' }), 'Year end pack')
    await o.user.click(within(form).getByRole('button', { name: 'Save the tag' }))
    await backInList(o)
    expect(callsTo(o.bridge, 'fileTags.save')).toEqual([{ id: 42, colour: 'info', parentId: 40 }])

    const signed = await change(o, 'Year end pack / Signed')
    await o.user.selectOptions(within(signed).getByRole('combobox', { name: 'Goes under' }), 'The top of the list')
    await o.user.click(within(signed).getByRole('button', { name: 'Save the tag' }))
    await backInList(o)
    expect(callsTo(o.bridge, 'fileTags.save')[1]).toEqual({ id: 41, parentId: null })
  })

  it('sends nothing when nothing was changed, and saves on Enter in the name’s box without applying the dialog', async () => {
    const first = await manage()
    const untouched = await change(first, 'Urgent')
    await first.user.click(within(untouched).getByRole('button', { name: 'Save the tag' }))
    await backInList(first)
    expect(callsTo(first.bridge, 'fileTags.save')).toEqual([])
    cleanup()

    const second = await manage()
    const form = await change(second, 'Urgent')
    await second.user.type(within(form).getByRole('textbox', { name: /Name/ }), ' now{Enter}')
    await backInList(second)
    expect(callsTo(second.bridge, 'fileTags.save')).toEqual([{ id: 42, name: 'Urgent now' }])
    expect(screen.getByRole('dialog', { name: 'Tags' })).toBeTruthy()
    expect(callsTo(second.bridge, 'files.tag')).toEqual([])
  })

  it('keeps a ready-made tag’s name and place, says why, and saves its colour alone', async () => {
    const o = await manage()
    const form = await change(o, 'Category / Accounts')
    const name = within(form).getByRole('textbox', { name: /Name/ }) as HTMLInputElement
    expect(name.value).toBe('Accounts')
    expect(name.disabled).toBe(true)
    expect((within(form).getByRole('combobox', { name: 'Goes under' }) as HTMLSelectElement).disabled).toBe(true)
    expect(within(form).getByText(READY_MADE)).toBeTruthy()
    // The app's own tags are never removed.
    expect(within(form).queryByRole('button', { name: 'Remove the tag' })).toBeNull()
    await o.user.click(within(form).getByRole('radio', { name: /Amber/ }))
    await o.user.click(within(form).getByRole('button', { name: 'Save the tag' }))
    await backInList(o)
    expect(callsTo(o.bridge, 'fileTags.save')).toEqual([{ id: 11, colour: 'warning' }])

    // A heading is ready-made too: its colour, which a new tax year takes, can be changed.
    const heading = await change(o, 'Tax year')
    expect((within(heading).getByRole('textbox', { name: /Name/ }) as HTMLInputElement).disabled).toBe(true)
    expect(within(heading).queryByRole('button', { name: 'Remove the tag' })).toBeNull()
    await o.user.click(within(heading).getByRole('radio', { name: /Theme colour/ }))
    await o.user.click(within(heading).getByRole('button', { name: 'Save the tag' }))
    await backInList(o)
    expect(callsTo(o.bridge, 'fileTags.save')[1]).toEqual({ id: 2, colour: 'accent' })
  })

  it('asks for a name, and shows a refusal beside the field it names, staying on the form', async () => {
    const TAKEN = 'There is already a tag called Signed under Year end pack.'
    const TOO_DEEP = 'Tags go three levels deep at most, and that would make a fourth.'
    let refusal: unknown = refuse('conflict', TAKEN, 'name')
    const o = await manage({ 'fileTags.save': () => refusal })
    const form = await change(o, 'Urgent')
    const name = within(form).getByRole('textbox', { name: /Name/ })
    await o.user.clear(name)
    await o.user.click(within(form).getByRole('button', { name: 'Save the tag' }))
    expect(await within(form).findByText('Give the tag a name.')).toBeTruthy()
    expect(callsTo(o.bridge, 'fileTags.save')).toEqual([])
    await o.user.type(name, 'Signed')
    await o.user.click(within(form).getByRole('button', { name: 'Save the tag' }))
    expect(await within(form).findByText(TAKEN)).toBeTruthy()
    expect(name.getAttribute('aria-invalid')).toBe('true')
    refusal = refuse('invalid', TOO_DEEP, 'parentId')
    await o.user.click(within(form).getByRole('button', { name: 'Save the tag' }))
    expect(await within(form).findByText(TOO_DEEP)).toBeTruthy()
    expect(within(form).getByRole('combobox', { name: 'Goes under' }).getAttribute('aria-invalid')).toBe('true')
    expect(within(o.dialog).getByRole('group', { name: 'Change the tag' })).toBeTruthy()
  })

  it('removes one of the practice’s own tags for a partner, after a question that says how many files and that none is deleted', async () => {
    const success = vi.spyOn(toast, 'success')
    const o = await manage({ 'fileTags.remove': () => ok({ removed: true, files: 3 }) })
    // A tag with tags under it stays until they are moved or removed, so it has no Remove.
    const parent = await change(o, 'Year end pack')
    expect(within(parent).queryByRole('button', { name: 'Remove the tag' })).toBeNull()
    await o.user.click(within(parent).getByRole('button', { name: 'Don’t change it' }))
    await backInList(o)

    const form = await change(o, 'Year end pack / Signed')
    await o.user.click(within(form).getByRole('button', { name: 'Remove the tag' }))
    const question = await screen.findByRole('alertdialog')
    expect(within(question).getByText('Remove the tag “Signed” from 3 files?')).toBeTruthy()
    expect(within(question).getByText('No file is deleted.')).toBeTruthy()
    // Not gone ahead with: nothing is sent and the form is still there.
    await o.user.click(within(question).getByRole('button', { name: 'Cancel' }))
    await waitFor(() => expect(screen.queryByRole('alertdialog')).toBeNull())
    expect(callsTo(o.bridge, 'fileTags.remove')).toEqual([])
    expect(within(o.dialog).getByRole('group', { name: 'Change the tag' })).toBeTruthy()

    await o.user.click(within(o.dialog).getByRole('button', { name: 'Remove the tag' }))
    await o.user.click(within(await screen.findByRole('alertdialog')).getByRole('button', { name: 'Remove the tag' }))
    await backInList(o)
    expect(callsTo(o.bridge, 'fileTags.remove')).toEqual([{ id: 41 }])
    expect(success).toHaveBeenCalledWith('Tag removed', { description: 'Signed was taken off 3 files' })
  })

  it('says one file as one file in the question', async () => {
    const o = await manage({ 'fileTags.remove': () => ok({ removed: true, files: 1 }) }, 'manager')
    const form = await change(o, 'Urgent')
    await o.user.click(within(form).getByRole('button', { name: 'Remove the tag' }))
    const question = await screen.findByRole('alertdialog')
    expect(within(question).getByText('Remove the tag “Urgent” from 1 file?')).toBeTruthy()
    // The question is answered before the test ends: the app keeps one question at a time, whichever screen asked it.
    await o.user.click(within(question).getByRole('button', { name: 'Cancel' }))
    await waitFor(() => expect(screen.queryByRole('alertdialog')).toBeNull())
    expect(callsTo(o.bridge, 'fileTags.remove')).toEqual([])
  })

  it('offers a member of staff no Remove, though they may change a tag', async () => {
    const o = await manage({}, 'staff')
    const form = await change(o, 'Urgent')
    expect(within(form).queryByRole('button', { name: 'Remove the tag' })).toBeNull()
    expect(within(form).getByRole('button', { name: 'Save the tag' })).toBeTruthy()
  })

  it('shows a removal the main process refused, in its words, and keeps the tag', async () => {
    const REFUSED = 'Urgent has tags under it. Move or remove those first.'
    const success = vi.spyOn(toast, 'success')
    const o = await manage({ 'fileTags.remove': () => refuse('conflict', REFUSED) })
    const form = await change(o, 'Urgent')
    await o.user.click(within(form).getByRole('button', { name: 'Remove the tag' }))
    await o.user.click(within(await screen.findByRole('alertdialog')).getByRole('button', { name: 'Remove the tag' }))
    expect(await within(form).findByText(REFUSED)).toBeTruthy()
    expect(success).not.toHaveBeenCalled()
    expect(within(o.dialog).getByRole('group', { name: 'Change the tag' })).toBeTruthy()
  })

  it('leaves a tag removed here out of what Apply sends, though it was ticked', async () => {
    let removed = false
    const o = await manage(
      {
        'fileTags.list': () => ok(removed ? LIST.slice(0, 4) : LIST),
        'fileTags.remove': () => ((removed = true), ok({ removed: true, files: 1 })),
        'files.tag': () => ok({ files: 1, put: 1, takenOff: 0 })
      },
      'partner',
      ['Urgent', 'Email']
    )
    const form = await change(o, 'Urgent')
    await o.user.click(within(form).getByRole('button', { name: 'Remove the tag' }))
    await o.user.click(within(await screen.findByRole('alertdialog')).getByRole('button', { name: 'Remove the tag' }))
    const list = await backInList(o)
    await waitFor(() => expect(within(list).queryByText('Urgent')).toBeNull())
    // Its Change went with it, so Done has the focus.
    await waitFor(() => expect(document.activeElement).toBe(within(o.dialog).getByRole('button', { name: 'Done' })))
    await o.user.click(within(o.dialog).getByRole('button', { name: 'Done' }))
    await o.user.click(await within(o.dialog).findByRole('button', { name: 'Apply' }))
    await waitFor(() => expect(callsTo(o.bridge, 'files.tag')).toEqual([{ ids: [4], add: [31] }]))
  })
})

describe('placesFor', () => {
  const labels = (moving: FileTag | null): string[] => placesFor(LIST, moving).map((place) => place.label)

  it('offers a new tag the top of the list and every tag on the first two levels but Tax year itself', () => {
    expect(labels(null)).toEqual(['The top of the list', 'Category', 'Category / Accounts', 'Tax year / 2025-26', 'Source', 'Source / Email', 'Year end pack', 'Year end pack / Signed', 'Urgent'])
  })

  it('offers a tag that takes two levels only the top of the list and the first level, and never itself or a tag of its own', () => {
    expect(labels(LIST[3])).toEqual(['The top of the list', 'Category', 'Source', 'Urgent'])
  })

  it('offers a tag that takes three levels only the top of the list', () => {
    const three = made(60, 'Deep', { children: [made(61, 'Deeper', { parentId: 60, children: [made(62, 'Deepest', { parentId: 61 })] })] })
    expect(placesFor([...LIST, three], three).map((place) => place.label)).toEqual(['The top of the list'])
  })

  it('gives each place the tag’s id as text, and the top of the list as no id', () => {
    expect(placesFor(LIST, null).map((place) => place.value)).toEqual(['', '1', '11', '21', '3', '31', '40', '41', '42'])
  })
})
