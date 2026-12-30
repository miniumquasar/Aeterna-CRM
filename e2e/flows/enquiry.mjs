/**
 * Flow: an enquiry from its first note until it is a client, and another
 * until nothing is left of it, through the screens a partner uses and the
 * folders themselves (block 11C, 08 §6; run by npm run smoke -- --flows, see
 * e2e/launch.mjs). The clientFolders and enquiries switches are turned on for
 * this flow alone.
 *
 *   1. Settings → Client folders: a partner chooses where they are kept.
 *   2. Clients → Enquiries: the first enquiry is added, and opens.
 *   3. A call is logged on it, a file is added, and the file is on the disk in
 *      the enquiry's own folder.
 *   4. It is moved on until its main button is Convert to a client.
 *   5. It is converted: the client's file opens; the folder is the client's,
 *      at the top of the place, with the file in it; the call is in the
 *      client's conversation, and the file in its Files tab.
 *   6. A second enquiry is added and marked as lost, which says the day it is
 *      erased; it is erased now (the password was given on signing in, a few
 *      minutes before); its folder is gone from the disk, and it from the list.
 */
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { runFlow } from '../launch.mjs'

const FIRST = { name: 'Harbour Test Ltd', wants: 'Accounts and payroll for six people', said: 'Asked what payroll would cost' }
const SECOND = 'Quay Test LLP'
const FILE = { name: 'Last accounts.pdf', content: '%PDF-1.4 made-up accounts' }

const scratch = mkdtempSync(join(tmpdir(), 'aeterna-enquiry-'))
const [place, outside] = ['Client folders', 'Outside'].map((name) => join(scratch, name))
for (const folder of [place, outside]) mkdirSync(folder)
// A flow that fails ends the process where it stands (runFlow), so the folders go as it ends.
process.on('exit', () => rmSync(scratch, { recursive: true, force: true }))
writeFileSync(join(outside, FILE.name), FILE.content)

/** Fails the flow unless the disk is as it should be. @param {boolean} so @param {string} what */
const onDisk = (so, what) => {
  if (!so) throw new Error(`the disk isn’t as it should be: ${what}`)
}

await runFlow(
  'enquiry',
  async (flow) => {
    const page = flow.page
    const main = page.locator('main')
    const sidebar = page.getByRole('navigation', { name: 'Main' })
    const enquiries = async () => {
      await sidebar.locator('[data-nav="clients"]').click()
      await page.getByRole('tab', { name: 'Enquiries' }).click()
    }
    const add = async (/** @type {string} */ name, /** @type {string} */ wants) => {
      await enquiries()
      await page.getByTestId('enquiry-add').click()
      const dialog = page.getByRole('dialog', { name: 'Add an enquiry' })
      await dialog.getByTestId('enquiry-name').fill(name)
      await dialog.getByRole('textbox', { name: /What they want/ }).fill(wants)
      await flow.shot(`add-${name.split(' ')[0].toLowerCase()}`)
      await dialog.getByRole('button', { name: 'Add and open' }).click()
      await flow.sees(`${name}’s own screen`, page.locator('main[data-route="enquiry"] h1', { hasText: name }))
    }

    flow.step('choose where client folders are kept')
    await sidebar.locator('[data-nav="settings"]').click()
    await page.locator('[data-section="clientFolders"]').click()
    await flow.answerDialog([place])
    await page.getByTestId('client-folders-choose').click()
    await flow.sees('the place ready', page.getByTestId('client-folders-state').filter({ hasText: 'Ready' }))

    flow.step('add an enquiry')
    await enquiries()
    await flow.sees('that there are none yet', main.getByText('No enquiries yet'))
    await flow.shot('none-yet')
    await add(FIRST.name, FIRST.wants)
    await flow.shot('new')

    flow.step('log a call and add a file')
    await page.getByTestId('enquiry-call').click()
    await page.getByTestId('entry-body').fill(FIRST.said)
    await flow.shot('log-a-call')
    await page.getByRole('button', { name: 'Log it' }).click()
    await flow.sees('the call on the timeline', page.getByTestId('enquiry-timeline').getByText(FIRST.said))
    await flow.answerDialog([join(outside, FILE.name)])
    await page.getByTestId('enquiry-add-files').click()
    await flow.sees('the file in the list', main.getByRole('row', { name: `Open ${FILE.name}` }))
    onDisk(readFileSync(join(place, 'Enquiries', FIRST.name, 'Incoming', FILE.name), 'utf8') === FILE.content, 'the file in the enquiry’s own folder')

    flow.step('move it on')
    await page.getByTestId('enquiry-next').click()
    await flow.sees('that it is contacted', main.getByText('Contacted', { exact: true }))
    await page.getByTestId('enquiry-next').click()
    await flow.sees('that a proposal is sent', main.getByText('Proposal sent', { exact: true }))
    await flow.shot('proposal-sent')
    await enquiries()
    await flow.sees('it in the list, with what they want', main.getByRole('row', { name: `Open ${FIRST.name}` }).getByText(FIRST.wants))
    await flow.shot('list')
    await main.getByRole('row', { name: `Open ${FIRST.name}` }).click()

    flow.step('convert it to a client')
    await page.getByTestId('enquiry-convert').click()
    const converting = page.getByRole('dialog', { name: `Convert ${FIRST.name} to a client` })
    await flow.sees('what goes with it', converting.getByText('Its details go with it, and 1 timeline entry and 1 file.'))
    await flow.shot('convert')
    await converting.getByRole('button', { name: 'Convert and open' }).click()
    await flow.sees('the client’s file', page.locator('main[data-route="clientFile"] h1', { hasText: FIRST.name }))
    onDisk(readFileSync(join(place, `CL0001 ${FIRST.name}`, 'Incoming', FILE.name), 'utf8') === FILE.content, 'the file in the client’s folder')
    onDisk(readdirSync(join(place, 'Enquiries')).length === 0, 'no folder left under Enquiries')
    await page.getByRole('tab', { name: 'Files' }).click()
    await flow.sees('the file in the client’s Files tab', main.getByRole('row', { name: `Open ${FILE.name}` }))
    await page.getByRole('tab', { name: 'Communications' }).click()
    await flow.sees('the call in the client’s conversation', main.getByText(FIRST.said))
    await flow.shot('client')

    flow.step('lose another, and erase it now')
    await add(SECOND, 'A quote')
    await page.getByTestId('enquiry-open-folder').waitFor()
    await flow.answerDialog([join(outside, FILE.name)])
    await page.getByTestId('enquiry-add-files').click()
    await flow.sees('its file', main.getByRole('row', { name: `Open ${FILE.name}` }))
    await page.getByTestId('enquiry-lost').click()
    const losing = page.getByRole('dialog', { name: `Mark ${SECOND} as lost` })
    await losing.getByRole('combobox', { name: 'Why' }).selectOption({ label: 'Price' })
    await flow.shot('lose')
    await losing.getByRole('button', { name: 'Mark as lost' }).click()
    await flow.sees('the day it is erased', main.getByText(/Erased on/))
    await flow.shot('lost')
    await page.getByTestId('enquiry-erase').click()
    await page.getByRole('alertdialog').getByRole('button', { name: 'Erase' }).click()
    await flow.sees('the list again', page.getByRole('tab', { name: 'Enquiries', selected: true }))
    onDisk(!existsSync(join(place, 'Enquiries', SECOND)), 'its folder gone')
    await main.getByRole('radio', { name: /^All/ }).click()
    await flow.sees('the one that was won', main.getByRole('row', { name: `Open ${FIRST.name}` }))
    await flow.seesNot('the one that was erased', main.getByRole('row', { name: `Open ${SECOND}` }))
    await flow.shot('list-after')
  },
  { env: { AETERNA_CLIENT_FOLDERS: '1', AETERNA_ENQUIRIES: '1' } }
)
