/**
 * Flow: a message from somebody the practice doesn't know yet, from the
 * review list until it is in a client's conversation, through the screens a
 * partner uses and the folders themselves (block 11C, 08 §6; run by npm run
 * smoke -- --flows, see e2e/launch.mjs). The clientFolders and enquiries
 * switches are turned on for this flow alone.
 *
 *   1. Settings → Client folders: a partner chooses where they are kept.
 *   2. Communications → Review list: a message is added by hand, with a
 *      letter, a passport and a program; the program is named and not kept.
 *      No file of it lies open anywhere.
 *   3. It is made into a new enquiry as it stands, the letter to its folder
 *      and the passport encrypted: the enquiry has the message on its
 *      timeline, the letter in its folder and the passport kept encrypted.
 *   4. The enquiry is converted: the client has the message in their
 *      conversation, the letter in their folder and the passport sealed.
 *   5. A second message from the same address is offered to that client first,
 *      and attached.
 *   6. A third, from somebody else, has its sender blocked; another from them
 *      is refused; they are unblocked in Settings. A last one is dismissed.
 */
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { runFlow } from '../launch.mjs'

const ANN = { name: 'Ann Lee', address: 'ann.lee@enquiry.example', subject: 'Accounts for our café', text: 'We are six people. What would it cost?' }
const MORE = { ...ANN, subject: 'One more thing', text: 'Could you do the payroll too?' }
const OFFERS = { name: '', address: 'offers@post.example', subject: 'Cheap printing', text: 'Offers, offers.' }
const LETTER = { name: 'Letter.pdf', content: '%PDF-1.4 a made-up letter' }
const PASSPORT = { name: 'Passport.jpg', content: 'a made-up picture of a made-up passport' }
const PROGRAM = { name: 'run.exe', content: 'MZ made-up' }

const scratch = mkdtempSync(join(tmpdir(), 'aeterna-review-'))
const [place, outside] = ['Client folders', 'Outside'].map((name) => join(scratch, name))
for (const folder of [place, outside]) mkdirSync(folder)
// A flow that fails ends the process where it stands (runFlow), so the folders go as it ends.
process.on('exit', () => rmSync(scratch, { recursive: true, force: true }))
for (const file of [LETTER, PASSPORT, PROGRAM]) writeFileSync(join(outside, file.name), file.content)

/** Fails the flow unless the disk is as it should be. @param {boolean} so @param {string} what */
const onDisk = (so, what) => {
  if (!so) throw new Error(`the disk isn’t as it should be: ${what}`)
}
/** Every file under a folder. @param {string} folder @returns {string[]} */
const under = (folder) => (existsSync(folder) ? readdirSync(folder, { recursive: true, withFileTypes: true }).filter((e) => e.isFile()).map((e) => join(e.parentPath, e.name)) : [])

await runFlow(
  'review-list',
  async (flow) => {
    const page = flow.page
    const main = page.locator('main')
    const sidebar = page.getByRole('navigation', { name: 'Main' })
    const reviewList = async () => {
      await sidebar.locator('[data-nav="communications"]').click()
      await page.getByRole('tab', { name: /^Review list/ }).click()
    }
    const add = async (/** @type {typeof ANN} */ message, /** @type {string[]} */ files = []) => {
      await page.getByTestId('message-add').click()
      const dialog = page.getByRole('dialog', { name: 'Add a message' })
      await dialog.getByTestId('message-from').fill(message.address)
      if (message.name) await dialog.getByRole('textbox', { name: /^Name/ }).fill(message.name)
      await dialog.getByRole('textbox', { name: /^Subject/ }).fill(message.subject)
      await dialog.getByTestId('message-text').fill(message.text)
      if (files.length > 0) {
        await flow.answerDialog(files.map((name) => join(outside, name)))
        await dialog.getByRole('button', { name: 'Choose files' }).click()
        await dialog.getByText(files[files.length - 1]).waitFor()
      }
      return dialog
    }

    flow.step('choose where client folders are kept')
    await sidebar.locator('[data-nav="settings"]').click()
    await page.locator('[data-section="clientFolders"]').click()
    await flow.answerDialog([place])
    await page.getByTestId('client-folders-choose').click()
    await flow.sees('the place ready', page.getByTestId('client-folders-state').filter({ hasText: 'Ready' }))

    flow.step('add a message by hand')
    await reviewList()
    await flow.sees('that nothing waits', main.getByText('Nothing to review'))
    await flow.shot('nothing')
    const adding = await add(ANN, [LETTER.name, PASSPORT.name, PROGRAM.name])
    await flow.shot('add')
    await adding.getByRole('button', { name: 'Add it' }).click()
    await flow.sees('it, open', page.getByTestId('message-body').getByText(ANN.text))
    await flow.sees('that the program wasn’t kept', main.getByText('Not kept: a program'))
    await flow.shot('message')
    onDisk(under(place).every((file) => ![LETTER.name, PASSPORT.name, PROGRAM.name].some((name) => file.endsWith(name))), 'no file of it lies in the client folders')
    onDisk(under(flow.dataDir).every((file) => !readFileSync(file).includes(LETTER.content)), 'no file of it lies open in the app’s own folder')

    flow.step('make it an enquiry')
    await page.getByTestId('message-enquiry').click()
    const making = page.getByRole('dialog', { name: 'New enquiry from this message' })
    await making.getByLabel(`Where ${PASSPORT.name} goes`).selectOption({ label: 'Encrypted: Identity (AML)' })
    await flow.shot('new-enquiry')
    await making.getByRole('button', { name: 'Make the enquiry' }).click()
    await flow.sees('that nothing waits any more', main.getByText('Nothing to review'))
    await page.getByRole('button', { name: 'Open', exact: true }).click()
    await flow.sees('the enquiry’s own screen', page.locator('main[data-route="enquiry"] h1', { hasText: ANN.name }))
    await flow.sees('the message on its timeline', page.getByTestId('enquiry-timeline').getByText(ANN.text))
    // It is named with the day and the sender, so that the folder says what it is without the app.
    await flow.sees('the letter in its folder', main.getByRole('row', { name: new RegExp(`^Open .*${ANN.name}.*Letter`) }))
    await flow.sees('the passport kept encrypted', main.getByRole('list', { name: 'Files kept encrypted' }).getByText(PASSPORT.name))
    await flow.shot('enquiry')
    onDisk(under(join(place, 'Enquiries')).some((file) => file.includes('Letter') && readFileSync(file, 'utf8') === LETTER.content), 'the letter in the enquiry’s folder')
    onDisk(!under(place).some((file) => file.includes('Passport')), 'the passport isn’t in a folder')

    flow.step('convert it to a client')
    await page.getByTestId('enquiry-convert').click()
    const converting = page.getByRole('dialog', { name: `Convert ${ANN.name} to a client` })
    await converting.getByLabel(/^Type of client/).selectOption({ label: 'Individual' })
    await converting.getByRole('button', { name: 'Convert and open' }).click()
    await flow.sees('the client’s file', page.locator('main[data-route="clientFile"] h1', { hasText: ANN.name }))
    await page.getByRole('tab', { name: 'Files' }).click()
    await flow.sees('the letter', main.getByRole('row').filter({ hasText: 'Letter' }))
    await flow.sees('the passport, sealed', main.getByRole('row').filter({ hasText: 'Passport' }).getByText('Sealed'))
    await flow.shot('client-files')
    onDisk(!under(place).some((file) => file.includes('Passport')), 'the passport still isn’t in a folder')
    await page.getByRole('tab', { name: 'Communications' }).click()
    await flow.sees('the message in the client’s conversation', main.getByText(ANN.text))

    flow.step('attach the next one to that client')
    await reviewList()
    await (await add(MORE)).getByRole('button', { name: 'Add it' }).click()
    await flow.sees('whom it may be from', main.getByRole('list', { name: 'Who it may be from' }).getByText(ANN.name))
    await page.getByTestId('message-attach').click()
    const attaching = page.getByRole('dialog', { name: 'Attach this message' })
    await flow.sees('that client chosen', attaching.getByRole('radio', { name: new RegExp(ANN.name), checked: true }))
    await flow.shot('attach')
    await attaching.getByRole('button', { name: 'Attach', exact: true }).click()
    await flow.sees('that nothing waits again', main.getByText('Nothing to review'))
    await page.getByRole('button', { name: 'Open', exact: true }).last().click()
    await flow.sees('it in the client’s conversation', main.getByText(MORE.text))

    flow.step('block a sender, and unblock them')
    await reviewList()
    await (await add(OFFERS)).getByRole('button', { name: 'Add it' }).click()
    await page.getByTestId('message-block').click()
    await page.getByRole('alertdialog').getByRole('button', { name: 'Block the sender' }).click()
    await flow.sees('that nothing waits', main.getByText('Nothing to review'))
    const refused = await add(OFFERS)
    await refused.getByRole('button', { name: 'Add it' }).click()
    await flow.sees('that a blocked sender’s message isn’t kept', refused.getByText(/This sender is blocked/))
    await refused.getByRole('button', { name: 'Cancel' }).click()
    await sidebar.locator('[data-nav="settings"]').click()
    await page.locator('[data-section="enquiries"]').click()
    await flow.sees('them in the settings', main.getByRole('table', { name: 'Senders' }).getByText(OFFERS.address))
    await flow.shot('settings')
    await main.getByRole('button', { name: `Unblock ${OFFERS.address}` }).click()
    await flow.sees('that nobody is blocked', main.getByText('Nobody yet'))

    flow.step('dismiss the last')
    await reviewList()
    await (await add(OFFERS)).getByRole('button', { name: 'Add it' }).click()
    await page.getByTestId('message-dismiss').click()
    await page.getByRole('alertdialog').getByRole('button', { name: 'Dismiss' }).click()
    await flow.sees('that nothing waits at the end', main.getByText('Nothing to review'))
  },
  { env: { AETERNA_CLIENT_FOLDERS: '1', AETERNA_ENQUIRIES: '1' } }
)
