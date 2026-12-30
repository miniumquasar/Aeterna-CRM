/**
 * Flow: client folders from the first choice of a place to files put back
 * after the drive that held them is lost, through the screens a partner uses
 * and the folders themselves (08 §5; run by npm run smoke -- --flows, see
 * e2e/launch.mjs). The clientFolders switch is turned on for this flow alone.
 *
 *   1. Settings → Client folders: a partner chooses where they are kept.
 *   2. Clients → Add a client. Scan now: the client's folder is on the disk,
 *      with its sub-folders.
 *   3. The client's Files tab: a file added, tagged, and given another name,
 *      which the disk has too.
 *   4. Clients → Files: the file is found by a word of its name, and its row
 *      leads back to the client.
 *   5. A second file saved straight into the folder shows after Scan now.
 *      The first, renamed on the disk, keeps its tag under its new name.
 *   6. The second is sealed, and is gone from the folder; and unsealed, and
 *      is there again.
 *   7. Settings → Backups → Back up now: the backup says it holds two files
 *      of the client folders.
 *   8. The place is deleted, as if its drive had failed. The partner starts
 *      the client folders again in an empty folder and puts them back from
 *      the backup: both files are on the disk as they were, and in the
 *      client's Files tab, the first with its tag.
 */
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { PRACTICE, runFlow } from '../launch.mjs'

const CLIENT = 'Rowan Joinery Ltd'
const SUB_FOLDERS = ['Accounts', 'Bank and finance', 'Companies House', 'Correspondence', 'Engagement and letters', 'General', 'Incoming', 'Other', 'Payroll', 'Tax returns', 'VAT']
const FIRST = { name: 'Trial balance.xlsx', renamed: 'Trial balance 2026.xlsx', onDisk: 'Trial balance 2026 final.xlsx', content: 'made-up trial balance', tag: 'Accounts' }
/** Where the second file is put when it is unsealed. */
const UNSEALED_IN = 'Other'
const SECOND = { name: 'Lease.pdf', content: '%PDF-1.4 a made-up lease' }

const scratch = mkdtempSync(join(tmpdir(), 'aeterna-client-files-'))
const [place, newPlace, outside] = ['Client folders', 'New client folders', 'Outside'].map((name) => join(scratch, name))
for (const folder of [place, newPlace, outside]) mkdirSync(folder)
// A flow that fails ends the process where it stands (runFlow), so the folders go as it ends.
process.on('exit', () => rmSync(scratch, { recursive: true, force: true }))
writeFileSync(join(outside, FIRST.name), FIRST.content)

/** The client's folder in a place, or a path inside it. @param {string} root @param {string[]} parts */
const inFolder = (root, ...parts) => join(root, `CL0001 ${CLIENT}`, ...parts)
/** Fails the flow unless the disk is as it should be. @param {boolean} so @param {string} what */
const onDisk = (so, what) => {
  if (!so) throw new Error(`the disk isn’t as it should be: ${what}`)
}

await runFlow(
  'client-files',
  async (flow) => {
    const page = flow.page
    const main = page.locator('main')
    const sidebar = page.getByRole('navigation', { name: 'Main' })
    const messages = page.getByRole('list', { name: 'Messages' })
    const question = page.getByRole('alertdialog')
    const row = (/** @type {string} */ name) => main.getByRole('row', { name: `Open ${name}` })
    const state = page.getByTestId('client-folders-state')
    const settings = async (/** @type {string} */ section) => {
      await sidebar.locator('[data-nav="settings"]').click()
      await page.locator(`[data-section="${section}"]`).click()
    }
    const scanNow = async () => {
      await settings('clientFolders')
      await main.getByRole('button', { name: 'Scan now' }).click()
      await flow.sees('a message that the scan finished', messages.getByText('The scan finished').last())
    }
    const filesTab = async () => {
      await sidebar.locator('[data-nav="clients"]').click()
      await main.getByRole('row', { name: `Open ${CLIENT}` }).click()
      await page.getByRole('tab', { name: 'Files' }).click()
      await page.getByRole('tab', { name: 'Files', selected: true }).waitFor()
    }

    flow.step('choose where client folders are kept')
    await settings('clientFolders')
    await flow.sees('no place chosen yet', state.filter({ hasText: 'Not chosen yet' }))
    await flow.answerDialog([place])
    await page.getByTestId('client-folders-choose').click()
    await flow.sees('the place ready', state.filter({ hasText: 'Ready' }))
    await flow.shot('place-ready')

    flow.step('add a client, and see its folder on the disk')
    await sidebar.locator('[data-nav="clients"]').click()
    await page.getByTestId('clients-add').click()
    const adding = page.getByRole('dialog', { name: 'Add a client' })
    await adding.getByTestId('quick-add-name').fill(CLIENT)
    await adding.getByRole('button', { name: 'Add and open' }).click()
    await flow.sees(`${CLIENT}’s file`, page.locator('main[data-route="clientFile"] h1', { hasText: CLIENT }))
    await scanNow()
    onDisk(existsSync(inFolder(place)) && JSON.stringify(readdirSync(inFolder(place)).sort()) === JSON.stringify(SUB_FOLDERS), 'the client’s folder with its sub-folders')

    flow.step('add a file, tag it and rename it')
    await filesTab()
    await flow.answerDialog([join(outside, FIRST.name)])
    await page.getByTestId('files-add').click()
    await flow.sees('the file added', row(FIRST.name))
    onDisk(readFileSync(inFolder(place, 'General', FIRST.name), 'utf8') === FIRST.content, 'the file copied into General')
    onDisk(existsSync(join(outside, FIRST.name)), 'the file it was copied from still there')
    await main.getByRole('button', { name: `Tags for ${FIRST.name}` }).click()
    const tags = page.getByRole('dialog', { name: 'Tags' })
    await tags.getByRole('checkbox', { name: FIRST.tag, exact: true }).check()
    await tags.getByRole('button', { name: 'Apply' }).click()
    await flow.sees('the tag on the file', row(FIRST.name).getByText(FIRST.tag, { exact: true }))
    await main.getByRole('button', { name: `Change ${FIRST.name}` }).click()
    const file = page.getByRole('dialog', { name: 'File' })
    await file.getByRole('textbox', { name: /File name/ }).fill(FIRST.renamed)
    await file.getByRole('button', { name: 'Save' }).click()
    await flow.sees('the file under its new name', row(FIRST.renamed))
    onDisk(existsSync(inFolder(place, 'General', FIRST.renamed)) && !existsSync(inFolder(place, 'General', FIRST.name)), 'the file renamed in the folder')
    await flow.shot('files-tab')

    flow.step('find it in Clients → Files')
    await sidebar.locator('[data-nav="clients"]').click()
    await page.getByRole('tab', { name: 'Files' }).click()
    await main.getByRole('searchbox').fill('trial')
    await flow.sees('the file in the list across clients', row(FIRST.renamed))
    await flow.sees('its client named', row(FIRST.renamed).getByText(CLIENT))
    await flow.shot('files-list')

    flow.step('save a file straight into the folder, and rename the first there')
    writeFileSync(inFolder(place, 'Correspondence', SECOND.name), SECOND.content)
    renameSync(inFolder(place, 'General', FIRST.renamed), inFolder(place, 'General', FIRST.onDisk))
    await scanNow()
    await filesTab()
    await flow.sees('the file saved into the folder', row(SECOND.name))
    await flow.sees('the first under the name the disk gave it', row(FIRST.onDisk))
    await flow.sees('its tag kept', row(FIRST.onDisk).getByText(FIRST.tag, { exact: true }))
    await flow.seesNot('its earlier name', row(FIRST.renamed))
    await flow.shot('files-after-scan')

    flow.step('seal the second file, and unseal it')
    await main.getByRole('checkbox', { name: `Tick: Open ${SECOND.name}` }).check()
    await main.getByRole('button', { name: 'Seal…' }).click()
    await page.getByRole('dialog', { name: 'Seal files' }).getByRole('button', { name: 'Seal the file' }).click()
    await flow.sees('the file marked as sealed', row(SECOND.name).getByText('Sealed', { exact: true }))
    onDisk(!existsSync(inFolder(place, 'Correspondence', SECOND.name)), 'the sealed file gone from the folder')
    await flow.shot('sealed')
    await main.getByRole('checkbox', { name: `Tick: Open ${SECOND.name}` }).check()
    await main.getByRole('button', { name: 'Unseal…' }).click()
    const unsealing = page.getByRole('dialog', { name: 'Unseal files' })
    await unsealing.getByRole('combobox', { name: 'Folder' }).selectOption({ label: UNSEALED_IN })
    await unsealing.getByRole('button', { name: 'Unseal the file' }).click()
    await flow.seesNot('the mark of a sealed file', row(SECOND.name).getByText('Sealed', { exact: true }))
    onDisk(readFileSync(inFolder(place, UNSEALED_IN, SECOND.name), 'utf8') === SECOND.content, 'the unsealed file in the folder chosen')

    flow.step('back up')
    await settings('backups')
    await main.getByTestId('backup-now').click()
    await flow.sees('a message that says the backup holds the client folders’ files', messages.getByText('1 client, 0 documents and 2 client-folder files, checked as it was written.'))
    await flow.sees('the same in the list of backups', main.getByText('Client folders: 2 files'))
    await flow.shot('backup')
    // To the millisecond, as the index keeps it.
    const changedAt = (/** @type {string} */ root) => Math.floor(statSync(inFolder(root, 'General', FIRST.onDisk)).mtimeMs)
    const changed = changedAt(place)

    flow.step('lose the place, and start again in an empty folder')
    rmSync(place, { recursive: true })
    await settings('clientFolders')
    // The place was read as ready a moment ago, and files have changed since: it is read again as it is shown (P11.89a).
    await flow.sees('the place can’t be reached', state.filter({ hasText: 'Can’t be reached' }))
    await flow.answerDialog([newPlace])
    await main.getByRole('button', { name: /^Connect this PC/ }).click()
    await flow.sees('the question about an empty folder', question.getByText(/^That folder is empty/))
    await flow.shot('start-again')
    await question.getByRole('button', { name: 'Connect this PC' }).click()
    await flow.sees('the new place ready', state.filter({ hasText: 'Ready' }))

    flow.step('put the client folders back')
    await settings('backups')
    await main.getByRole('button', { name: /^Put the client folders back from the backup made / }).click()
    await flow.sees('the question, naming where they go', question.getByText(newPlace))
    await question.getByRole('button', { name: 'Put them back' }).click()
    // The partner gave their password setting up the practice; after five minutes it is asked for again.
    const password = page.getByTestId('reauth-password')
    await messages.getByText('The client folders are back').or(password).first().waitFor()
    if (await password.isVisible()) {
      await password.fill(PRACTICE.password)
      await password.press('Enter')
    }
    await flow.sees('a message that they are back', messages.getByText('2 files put back.'))
    onDisk(readFileSync(inFolder(newPlace, 'General', FIRST.onDisk), 'utf8') === FIRST.content, 'the first file back with its content')
    onDisk(changedAt(newPlace) === changed, 'the first file back with its date')
    onDisk(readFileSync(inFolder(newPlace, UNSEALED_IN, SECOND.name), 'utf8') === SECOND.content, 'the second file back with its content')
    await flow.shot('put-back')
    await filesTab()
    await flow.sees('the first file in the client’s Files tab, with its tag', row(FIRST.onDisk).getByText(FIRST.tag, { exact: true }))
    await flow.sees('the second beside it', row(SECOND.name))
    await flow.shot('files-back')
  },
  { env: { AETERNA_CLIENT_FOLDERS: '1' } }
)
