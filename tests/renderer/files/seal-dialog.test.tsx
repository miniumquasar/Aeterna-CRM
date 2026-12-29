// @vitest-environment jsdom
/**
 * P11.54b: the seal and unseal dialogs, opened from a row and from the bar
 * on the Files tab, against a stand-in API: sealing one file and many, the
 * files that can't be taken said first, a file that could not be sealed, one
 * that took a number and one whose plain copy stayed; who may unseal; the
 * folder asked for; the second question for an identity document, gone ahead
 * with and left sealed; refusals; and the list read again. Made-up clients,
 * folders, files and documents only.
 */
import { afterEach, describe, expect, it, vi } from 'vitest'
import { cleanup, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import type { ClientFile } from '@shared/contracts/files'
import type { Role } from '@shared/domain/roles'
import ClientFilesTab from '@renderer/screens/files/ClientFilesTab'
import { SealDialog } from '@renderer/screens/files/SealDialog'
import { SEAL_SAYS, UNSEAL_SAYS } from '@renderer/screens/files/SealDialogView'
import { IDENTITY_DOCUMENT, SEAL_WHY, UNSEAL_WHY } from '@renderer/screens/files/useSealDialog'
import { toast } from '@renderer/stores/toast'
import { callsTo, clientFiles, file, installBridge, ok, refuse, renderWithApp, SUB_FOLDERS, TAGS, type Answer, type FakeBridge } from './kit'

const CLIENT = 7

/** Two files in the folder, two sealed (the passport is an identity document, the minutes are not), and a missing one. */
const FILES: ClientFile[] = [
  file({ id: 1, fileName: 'Accounts 2026.pdf' }),
  file({ id: 2, fileName: 'Bank letter.docx', extension: 'docx', subFolder: 'Tax', folder: 'Tax' }),
  file({ id: 3, fileName: 'Minutes.pdf', state: 'sealed', subFolder: null, folder: '', documentId: 80 }),
  file({ id: 4, fileName: 'Passport.jpg', extension: 'jpg', state: 'sealed', subFolder: null, folder: '', documentId: 90 }),
  file({ id: 5, fileName: 'Old letter.docx', extension: 'docx', state: 'missing', missingSince: '2026-12-20T08:00:00.000Z' })
]
/** The client's stored documents, as far as these dialogs read them: which is an identity document. */
const DOCUMENTS = { documents: [{ id: 80, category: 'general' }, { id: 90, category: 'identity' }], folder: null, totalBytes: 0 }

afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
  delete window.aeterna
  window.sessionStorage.clear()
})

type Opened = { bridge: FakeBridge; user: ReturnType<typeof userEvent.setup> }

async function tab(over: Record<string, Answer> = {}, role: Role = 'partner'): Promise<Opened> {
  const bridge = installBridge(
    {
      'fileTags.list': () => ok(TAGS),
      'files.list': () => ok(clientFiles({ files: FILES })),
      'documents.list': () => ok(DOCUMENTS),
      'files.seal': (req) => ok({ sealed: (req as { ids: number[] }).ids.map((id) => ({ id, fileName: FILES.find((f) => f.id === id)?.fileName ?? '', documentId: 100 + id })), notSealed: [] }),
      'files.unseal': (req) => {
        const { ids, subFolder } = req as { ids: number[]; subFolder: string }
        return ok({ unsealed: ids.map((id) => ({ id, fileName: FILES.find((f) => f.id === id)?.fileName ?? '', subFolder })), notUnsealed: [] })
      },
      ...over
    },
    role
  )
  renderWithApp(<ClientFilesTab clientId={CLIENT} />)
  await screen.findByRole('table', { name: 'Files' })
  return { bridge, user: userEvent.setup() }
}

const tick = async (o: Opened, names: string[]): Promise<void> => {
  for (const name of names) await o.user.click(screen.getByRole('checkbox', { name: `Tick: Open ${name}` }))
}
const bar = (): HTMLElement => screen.getByRole('region', { name: 'Ticked files' })
const sealDialog = (): Promise<HTMLElement> => screen.findByRole('dialog', { name: 'Seal files' })
const unsealDialog = (): Promise<HTMLElement> => screen.findByRole('dialog', { name: 'Unseal files' })
const gone = (name: string): Promise<void> => waitFor(() => expect(screen.queryByRole('dialog', { name })).toBeNull())
const rows = (dialog: HTMLElement, list: string): Array<string | null> => within(within(dialog).getByRole('list', { name: list })).getAllByRole('listitem').map((row) => row.textContent)

describe('the seal dialog', () => {
  it('seals one file from its row: says what sealing does, leaves the category to the folder’s own, says so and has the list read again', async () => {
    const success = vi.spyOn(toast, 'success')
    const o = await tab()
    await o.user.click(screen.getByRole('button', { name: 'Seal Accounts 2026.pdf' }))
    const dialog = await sealDialog()
    // Opening it opens nothing else, and the dialog names the file.
    expect(callsTo(o.bridge, 'files.open')).toEqual([])
    expect(within(dialog).getByText('Accounts 2026.pdf')).toBeTruthy()
    expect(within(dialog).getByTestId('seal-says').textContent).toBe(SEAL_SAYS)
    expect(SEAL_SAYS).toBe('The file is encrypted inside the app and removed from the client’s folder. It then opens only through the app, as a read-only copy.')
    // One file, and it can be sealed: no list is needed.
    expect(within(dialog).queryByRole('list')).toBeNull()
    const category = within(dialog).getByRole('combobox', { name: /Stored under/ }) as HTMLSelectElement
    expect([...category.options].map((option) => option.textContent)).toEqual([
      'Its folder’s own',
      'General',
      'Accounts',
      'Tax returns',
      'VAT',
      'Payroll',
      'Companies House',
      'Identity (AML)',
      'Engagement and letters',
      'Correspondence',
      'Bank and finance',
      'Other'
    ])
    expect(category.value).toBe('')
    const lists = callsTo(o.bridge, 'files.list').length
    await o.user.click(within(dialog).getByRole('button', { name: 'Seal the file' }))
    await gone('Seal files')
    // The file by its record, and no category: the main process files it under its folder's.
    expect(callsTo(o.bridge, 'files.seal')).toEqual([{ ids: [1] }])
    expect(success).toHaveBeenCalledWith('File sealed', { description: 'Accounts 2026.pdf' })
    await waitFor(() => expect(callsTo(o.bridge, 'files.list').length).toBeGreaterThan(lists))
    // Sealing reads no documents: only unsealing asks which are identity documents.
    expect(callsTo(o.bridge, 'documents.list')).toEqual([])
  })

  it('sends the category chosen', async () => {
    const o = await tab()
    await o.user.click(screen.getByRole('button', { name: 'Seal Bank letter.docx' }))
    const dialog = await sealDialog()
    await o.user.selectOptions(within(dialog).getByRole('combobox', { name: /Stored under/ }), 'Identity (AML)')
    await o.user.click(within(dialog).getByRole('button', { name: 'Seal the file' }))
    await gone('Seal files')
    expect(callsTo(o.bridge, 'files.seal')).toEqual([{ ids: [2], category: 'identity' }])
  })

  it('seals the ticked files from the bar, leaving out and listing those that are sealed already or missing', async () => {
    const success = vi.spyOn(toast, 'success')
    const o = await tab()
    await tick(o, ['Bank letter.docx', 'Accounts 2026.pdf', 'Passport.jpg', 'Old letter.docx'])
    await o.user.click(within(bar()).getByRole('button', { name: 'Seal…' }))
    const dialog = await sealDialog()
    expect(within(dialog).getByText('4 files')).toBeTruthy()
    expect(within(dialog).getByText('2 of these 4 files will be sealed. These 2 stay as they are:')).toBeTruthy()
    expect(rows(dialog, 'Files that can’t be sealed')).toEqual([`Old letter.docx${SEAL_WHY.missing}`, `Passport.jpg${SEAL_WHY.sealed}`])
    // The files it will act on, in name order, under their own sentence.
    expect(within(dialog).getByText('The 2 to be sealed:')).toBeTruthy()
    expect(rows(dialog, 'Files to seal')).toEqual(['Accounts 2026.pdf', 'Bank letter.docx'])
    expect((within(dialog).getByRole('combobox', { name: /Stored under/ }) as HTMLSelectElement).options[0].textContent).toBe('Each file’s own folder’s')
    await o.user.click(within(dialog).getByRole('button', { name: 'Seal 2 files' }))
    await gone('Seal files')
    expect(callsTo(o.bridge, 'files.seal')).toEqual([{ ids: [1, 2] }])
    expect(success).toHaveBeenCalledWith('2 files sealed', { description: undefined })
  })

  it('offers no Seal when none of the files can be sealed, only Done', async () => {
    const o = await tab()
    // A sealed file ticked alone has no Seal… on the bar; with a file in the folder it has, and the dialog says which it takes.
    await tick(o, ['Passport.jpg'])
    expect(within(bar()).queryByRole('button', { name: 'Seal…' })).toBeNull()
    // A missing file's own button can't be used.
    expect((screen.getByRole('button', { name: 'Seal Old letter.docx' }) as HTMLButtonElement).disabled).toBe(true)
  })

  it('stays open to say which files were not sealed, which took a number and whose plain copy is still in the folder', async () => {
    const OPEN = 'The file couldn’t be sealed (EBUSY). If it is open in a program, close it there, then try again.'
    const STILL = 'Bank letter (2).docx is sealed, but Bank letter.docx is still in Tax: delete it there with File Explorer or Finder.'
    const success = vi.spyOn(toast, 'success')
    const o = await tab({
      'files.seal': () => ok({ sealed: [{ id: 2, fileName: 'Bank letter (2).docx', documentId: 102, warning: STILL }], notSealed: [{ id: 1, name: 'Accounts 2026.pdf', reason: OPEN }] })
    })
    await tick(o, ['Accounts 2026.pdf', 'Bank letter.docx'])
    await o.user.click(within(bar()).getByRole('button', { name: 'Seal…' }))
    await o.user.click(within(await sealDialog()).getByRole('button', { name: 'Seal 2 files' }))
    const after = await sealDialog()
    expect(await within(after).findByText('1 of 2 files sealed')).toBeTruthy()
    expect(within(after).getByText('This file was not sealed:')).toBeTruthy()
    expect(rows(after, 'Files that were not sealed')).toEqual([`Accounts 2026.pdf${OPEN}`])
    expect(within(after).getByText('A file of this name was already there, so this one took a number:')).toBeTruthy()
    expect(rows(after, 'Files that took a number')).toEqual(['Bank letter.docxNow Bank letter (2).docx'])
    expect(within(after).getByText('This file is sealed, but its plain copy is still in the client’s folder:')).toBeTruthy()
    expect(rows(after, 'Files whose plain copy is still in the folder')).toEqual([`Bank letter (2).docx${STILL}`])
    // What happened has taken the place of the fields.
    expect(within(after).queryByRole('combobox')).toBeNull()
    expect(success).not.toHaveBeenCalled()
    await o.user.click(within(after).getByRole('button', { name: 'Done' }))
    await gone('Seal files')
  })

  it('stays open for a file that took a number though every file was sealed, and for one whose plain copy stayed', async () => {
    const success = vi.spyOn(toast, 'success')
    const numbered = await tab({ 'files.seal': () => ok({ sealed: [{ id: 1, fileName: 'Accounts 2026 (2).pdf', documentId: 101 }], notSealed: [] }) })
    await numbered.user.click(screen.getByRole('button', { name: 'Seal Accounts 2026.pdf' }))
    await numbered.user.click(within(await sealDialog()).getByRole('button', { name: 'Seal the file' }))
    expect(await within(await sealDialog()).findByText('1 of 1 file sealed')).toBeTruthy()
    expect(rows(await sealDialog(), 'Files that took a number')).toEqual(['Accounts 2026.pdfNow Accounts 2026 (2).pdf'])
    cleanup()

    const STILL = 'Accounts 2026.pdf is sealed, but its plain copy is still in Accounts: delete it there with File Explorer or Finder.'
    const kept = await tab({ 'files.seal': () => ok({ sealed: [{ id: 1, fileName: 'Accounts 2026.pdf', documentId: 101, warning: STILL }], notSealed: [] }) })
    await kept.user.click(screen.getByRole('button', { name: 'Seal Accounts 2026.pdf' }))
    await kept.user.click(within(await sealDialog()).getByRole('button', { name: 'Seal the file' }))
    expect(await within(await sealDialog()).findByText('1 of 1 file sealed')).toBeTruthy()
    expect(rows(await sealDialog(), 'Files whose plain copy is still in the folder')).toEqual([`Accounts 2026.pdf${STILL}`])
    expect(success).not.toHaveBeenCalled()
  })

  it('counts what was sealed against the files it tried, not against those it left out', async () => {
    const o = await tab({ 'files.seal': () => ok({ sealed: [{ id: 1, fileName: 'Accounts 2026.pdf', documentId: 101 }], notSealed: [{ id: 2, name: 'Bank letter.docx', reason: 'The file changed while it was being sealed. Try again.' }] }) })
    await tick(o, ['Accounts 2026.pdf', 'Bank letter.docx', 'Passport.jpg'])
    await o.user.click(within(bar()).getByRole('button', { name: 'Seal…' }))
    await o.user.click(within(await sealDialog()).getByRole('button', { name: 'Seal 2 files' }))
    expect(await within(await sealDialog()).findByText('1 of 2 files sealed')).toBeTruthy()
  })

  it('drawn for files none of which can be sealed, says so and has only Done', async () => {
    const bridge = installBridge({})
    const closed = vi.fn()
    renderWithApp(<SealDialog mode="seal" files={[{ ...FILES[3], tagList: [] }, { ...FILES[4], tagList: [] }]} clientId={CLIENT} subFolders={SUB_FOLDERS} onClose={closed} />)
    const dialog = await sealDialog()
    expect(within(dialog).getByText('None of these 2 files can be sealed:')).toBeTruthy()
    expect(rows(dialog, 'Files that can’t be sealed')).toEqual([`Old letter.docx${SEAL_WHY.missing}`, `Passport.jpg${SEAL_WHY.sealed}`])
    expect(within(dialog).queryByRole('combobox')).toBeNull()
    expect(within(dialog).queryByRole('button', { name: /^Seal/ })).toBeNull()
    await userEvent.setup().click(within(dialog).getByRole('button', { name: 'Done' }))
    expect(closed).toHaveBeenCalledTimes(1)
    expect(callsTo(bridge, 'files.seal')).toEqual([])
  })

  it('says when no file was sealed at all', async () => {
    const o = await tab({ 'files.seal': () => ok({ sealed: [], notSealed: [{ id: 1, name: 'Accounts 2026.pdf', reason: 'The file changed while it was being sealed. Try again.' }] }) })
    await o.user.click(screen.getByRole('button', { name: 'Seal Accounts 2026.pdf' }))
    await o.user.click(within(await sealDialog()).getByRole('button', { name: 'Seal the file' }))
    const after = await sealDialog()
    expect(await within(after).findByText('No file was sealed')).toBeTruthy()
    expect(within(after).queryByRole('list', { name: 'Files that took a number' })).toBeNull()
    expect(within(after).queryByRole('list', { name: 'Files whose plain copy is still in the folder' })).toBeNull()
  })

  it('shows a refusal above the buttons in the main process’s words, and closes on Escape with nothing more sent', async () => {
    const o = await tab({ 'files.seal': () => refuse('invalid', 'Seal at most 200 files at a time.') })
    await o.user.click(screen.getByRole('button', { name: 'Seal Accounts 2026.pdf' }))
    const dialog = await sealDialog()
    await o.user.click(within(dialog).getByRole('button', { name: 'Seal the file' }))
    expect(await within(dialog).findByText('Seal at most 200 files at a time.')).toBeTruthy()
    await o.user.keyboard('{Escape}')
    await gone('Seal files')
    expect(callsTo(o.bridge, 'files.seal')).toHaveLength(1)
  })
})

describe('the unseal dialog', () => {
  it('is for managers and partners: a member of staff can’t unseal from a row and has no Unseal… on the bar', async () => {
    const staff = await tab({}, 'staff')
    expect((screen.getByRole('button', { name: 'Unseal Passport.jpg' }) as HTMLButtonElement).disabled).toBe(true)
    await tick(staff, ['Passport.jpg', 'Accounts 2026.pdf'])
    expect(within(bar()).queryByRole('button', { name: 'Unseal…' })).toBeNull()
    // Sealing is for anyone who may see the client.
    expect(within(bar()).getByRole('button', { name: 'Seal…' })).toBeTruthy()
    cleanup()

    const manager = await tab({}, 'manager')
    expect((screen.getByRole('button', { name: 'Unseal Passport.jpg' }) as HTMLButtonElement).disabled).toBe(false)
    await tick(manager, ['Passport.jpg'])
    expect(within(bar()).getByRole('button', { name: 'Unseal…' })).toBeTruthy()
    // With only files in the folder ticked there is nothing to unseal.
    await manager.user.click(within(bar()).getByRole('button', { name: 'Untick all' }))
    await tick(manager, ['Accounts 2026.pdf'])
    expect(within(bar()).queryByRole('button', { name: 'Unseal…' })).toBeNull()
  })

  it('unseals a sealed file that is no identity document to the folder chosen, with no second question', async () => {
    const success = vi.spyOn(toast, 'success')
    const o = await tab()
    await o.user.click(screen.getByRole('button', { name: 'Unseal Minutes.pdf' }))
    const dialog = await unsealDialog()
    expect(within(dialog).getByTestId('seal-says').textContent).toBe(UNSEAL_SAYS)
    expect(UNSEAL_SAYS).toBe('A plain copy is put in the client’s folder, where anyone who can open the folder can read it.')
    const folder = within(dialog).getByRole('combobox', { name: /^Folder/ }) as HTMLSelectElement
    expect([...folder.options].map((option) => option.textContent)).toEqual(['Choose a folder…', ...SUB_FOLDERS])
    // A folder is asked for before anything is sent.
    await o.user.click(within(dialog).getByRole('button', { name: 'Unseal the file' }))
    expect(await within(dialog).findByText('Choose the folder they go in.')).toBeTruthy()
    expect(folder.getAttribute('aria-invalid')).toBe('true')
    expect(callsTo(o.bridge, 'files.unseal')).toEqual([])
    await o.user.selectOptions(folder, 'Accounts')
    expect(within(dialog).queryByText('Choose the folder they go in.')).toBeNull()
    await o.user.click(within(dialog).getByRole('button', { name: 'Unseal the file' }))
    await gone('Unseal files')
    expect(screen.queryByRole('alertdialog')).toBeNull()
    expect(callsTo(o.bridge, 'files.unseal')).toEqual([{ ids: [3], subFolder: 'Accounts' }])
    expect(success).toHaveBeenCalledWith('File unsealed', { description: 'Minutes.pdf' })
    // Which documents are identity documents was read for this client, and for no other.
    expect(callsTo(o.bridge, 'documents.list')[0]).toEqual({ clientId: CLIENT })
    expect(callsTo(o.bridge, 'documents.list').every((req) => (req as { clientId: number }).clientId === CLIENT)).toBe(true)
  })

  it('marks an identity document, asks a second time by its name, and unseals it with the others when told to', async () => {
    const o = await tab()
    await tick(o, ['Passport.jpg', 'Minutes.pdf', 'Accounts 2026.pdf'])
    await o.user.click(within(bar()).getByRole('button', { name: 'Unseal…' }))
    const dialog = await unsealDialog()
    expect(within(dialog).getByText('2 of these 3 files will be unsealed. This one stays as it is:')).toBeTruthy()
    expect(rows(dialog, 'Files that can’t be unsealed')).toEqual([`Accounts 2026.pdf${UNSEAL_WHY.present}`])
    expect(within(dialog).getByText('The 2 to be unsealed:')).toBeTruthy()
    await waitFor(() => expect(rows(dialog, 'Files to unseal')).toEqual(['Minutes.pdf', `Passport.jpg${IDENTITY_DOCUMENT}`]))
    await o.user.selectOptions(within(dialog).getByRole('combobox', { name: /^Folder/ }), 'General')
    await o.user.click(within(dialog).getByRole('button', { name: 'Unseal 2 files' }))
    const question = await screen.findByRole('alertdialog')
    expect(within(question).getByText('Unseal the identity document “Passport.jpg” too?')).toBeTruthy()
    expect(within(question).getByText('A plain copy of it is put in the client’s folder, where anyone who can open the folder can read it.')).toBeTruthy()
    // Nothing is sent while the question stands.
    expect(callsTo(o.bridge, 'files.unseal')).toEqual([])
    await o.user.click(within(question).getByRole('button', { name: 'Unseal it too' }))
    await gone('Unseal files')
    expect(callsTo(o.bridge, 'files.unseal')).toEqual([{ ids: [3, 4], subFolder: 'General', confirmIdentity: true }])
  })

  it('leaves the identity document sealed when told to, and still unseals the others, without the confirmation', async () => {
    const success = vi.spyOn(toast, 'success')
    const o = await tab()
    await tick(o, ['Passport.jpg', 'Minutes.pdf'])
    await o.user.click(within(bar()).getByRole('button', { name: 'Unseal…' }))
    const dialog = await unsealDialog()
    await waitFor(() => expect(rows(dialog, 'Files to unseal')).toEqual(['Minutes.pdf', `Passport.jpg${IDENTITY_DOCUMENT}`]))
    await o.user.selectOptions(within(dialog).getByRole('combobox', { name: /^Folder/ }), 'General')
    await o.user.click(within(dialog).getByRole('button', { name: 'Unseal 2 files' }))
    await o.user.click(within(await screen.findByRole('alertdialog')).getByRole('button', { name: 'Leave it sealed' }))
    await gone('Unseal files')
    expect(callsTo(o.bridge, 'files.unseal')).toEqual([{ ids: [3], subFolder: 'General' }])
    expect(success).toHaveBeenCalledWith('File unsealed', { description: 'Minutes.pdf' })
  })

  it('sends nothing when the only file is an identity document that is left sealed, and stays open', async () => {
    const o = await tab()
    await o.user.click(screen.getByRole('button', { name: 'Unseal Passport.jpg' }))
    const dialog = await unsealDialog()
    // One file, and it is an identity document: it is listed, so that it can be marked as one.
    await waitFor(() => expect(rows(dialog, 'Files to unseal')).toEqual([`Passport.jpg${IDENTITY_DOCUMENT}`]))
    expect(within(dialog).getByText('To be unsealed:')).toBeTruthy()
    await o.user.selectOptions(within(dialog).getByRole('combobox', { name: /^Folder/ }), 'General')
    await o.user.click(within(dialog).getByRole('button', { name: 'Unseal the file' }))
    await o.user.click(within(await screen.findByRole('alertdialog')).getByRole('button', { name: 'Leave it sealed' }))
    await waitFor(() => expect(screen.queryByRole('alertdialog')).toBeNull())
    expect(callsTo(o.bridge, 'files.unseal')).toEqual([])
    expect(screen.getByRole('dialog', { name: 'Unseal files' })).toBeTruthy()
  })

  it('asks about several identity documents together', async () => {
    const o = await tab({ 'documents.list': () => ok({ ...DOCUMENTS, documents: [{ id: 80, category: 'identity' }, { id: 90, category: 'identity' }] }) })
    await tick(o, ['Passport.jpg', 'Minutes.pdf'])
    await o.user.click(within(bar()).getByRole('button', { name: 'Unseal…' }))
    const dialog = await unsealDialog()
    await waitFor(() => expect(rows(dialog, 'Files to unseal')).toEqual([`Minutes.pdf${IDENTITY_DOCUMENT}`, `Passport.jpg${IDENTITY_DOCUMENT}`]))
    await o.user.selectOptions(within(dialog).getByRole('combobox', { name: /^Folder/ }), 'General')
    await o.user.click(within(dialog).getByRole('button', { name: 'Unseal 2 files' }))
    const question = await screen.findByRole('alertdialog')
    expect(within(question).getByText('Unseal the 2 identity documents too?')).toBeTruthy()
    expect(within(question).getByText('A plain copy of each is put in the client’s folder, where anyone who can open the folder can read it.')).toBeTruthy()
    await o.user.click(within(question).getByRole('button', { name: 'Leave them sealed' }))
    await waitFor(() => expect(screen.queryByRole('alertdialog')).toBeNull())
    expect(callsTo(o.bridge, 'files.unseal')).toEqual([])
  })

  it('stays open to say which files were not unsealed, in the main process’s words, and which took a number', async () => {
    const KEPT = 'This document is kept for the client’s records, so it stays sealed.'
    const o = await tab({
      'files.unseal': () => ok({ unsealed: [{ id: 3, fileName: 'Minutes (2).pdf', subFolder: 'General' }], notUnsealed: [{ id: 4, name: 'Passport.jpg', reason: KEPT }] })
    })
    await tick(o, ['Passport.jpg', 'Minutes.pdf'])
    await o.user.click(within(bar()).getByRole('button', { name: 'Unseal…' }))
    const dialog = await unsealDialog()
    await o.user.selectOptions(within(dialog).getByRole('combobox', { name: /^Folder/ }), 'General')
    await o.user.click(within(dialog).getByRole('button', { name: 'Unseal 2 files' }))
    await o.user.click(within(await screen.findByRole('alertdialog')).getByRole('button', { name: 'Unseal it too' }))
    const after = await unsealDialog()
    expect(await within(after).findByText('1 of 2 files unsealed')).toBeTruthy()
    expect(within(after).getByText('This file was not unsealed:')).toBeTruthy()
    expect(rows(after, 'Files that were not unsealed')).toEqual([`Passport.jpg${KEPT}`])
    expect(rows(after, 'Files that took a number')).toEqual(['Minutes.pdfNow Minutes (2).pdf'])
  })

  it('shows a refusal above the buttons in the main process’s words', async () => {
    const o = await tab({ 'files.unseal': () => refuse('forbidden', 'A manager or a partner unseals a file.') })
    await o.user.click(screen.getByRole('button', { name: 'Unseal Minutes.pdf' }))
    const dialog = await unsealDialog()
    await o.user.selectOptions(within(dialog).getByRole('combobox', { name: /^Folder/ }), 'General')
    await o.user.click(within(dialog).getByRole('button', { name: 'Unseal the file' }))
    expect(await within(dialog).findByText('A manager or a partner unseals a file.')).toBeTruthy()
    expect(screen.getByRole('dialog', { name: 'Unseal files' })).toBeTruthy()
  })
})
