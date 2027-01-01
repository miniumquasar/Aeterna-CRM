/**
 * Flow: proposals and letters, through the screens a practice uses (block
 * 11H, 08 §10; run by npm run smoke -- --flows, see e2e/launch.mjs). The
 * letters, enquiries and clientFolders switches are turned on for this flow
 * alone.
 *
 *   1. Client folders get a place; a partner puts a service in the fee table
 *      and the practice's own wording in place of the blanks.
 *   2. An enquiry gets a proposal: it is written from the fee table, looked
 *      at, made into a PDF in the enquiry's folder, marked as sent and
 *      accepted.
 *   3. The enquiry becomes a client: the proposal goes with it, and the
 *      services and fees that were accepted are on the client's record.
 *   4. The client gets an engagement letter, which starts with those services
 *      and is signed: the day goes on their record.
 *   5. Both are in the list of every letter.
 */
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { runFlow } from '../launch.mjs'

const NAME = 'Juniper Bakery Ltd'
const FOLDER = 'Engagement and letters'
const KEPT = 'The paper copy is in the safe'

const scratch = mkdtempSync(join(tmpdir(), 'aeterna-letters-'))
const place = join(scratch, 'Client folders')
mkdirSync(place)
// A flow that fails ends the process where it stands (runFlow), so the folder goes as it ends.
process.on('exit', () => rmSync(scratch, { recursive: true, force: true }))

await runFlow(
  'letters',
  async (flow) => {
    const page = flow.page
    const main = page.locator('main')
    const sidebar = page.getByRole('navigation', { name: 'Main' })
    const letters = page.getByTestId('letters')
    const settings = async (/** @type {string} */ section) => {
      await sidebar.locator('[data-nav="settings"]').click()
      await page.locator(`[data-section="${section}"]`).click()
    }
    /** The one PDF in a folder's own letters folder. */
    const pdfIn = (/** @type {string[]} */ ...folder) => {
      const at = join(place, ...folder, FOLDER)
      const names = readdirSync(at).filter((n) => n.endsWith('.pdf'))
      if (!names.length || names.some((n) => readFileSync(join(at, n)).subarray(0, 5).toString() !== '%PDF-')) throw new Error(`no PDF in ${folder.join('/')}/${FOLDER}: ${names.join(', ') || 'nothing there'}`)
      return names
    }
    const write = async (/** @type {string} */ kind, /** @type {string} */ words) => {
      await page.getByTestId(`wording-${kind}`).click()
      const dialog = page.getByRole('dialog')
      const box = dialog.getByTestId('letter-body')
      await box.fill((await box.inputValue()).replaceAll('[Your own wording]', words))
      await flow.sees('that nothing is left blank', dialog.getByText('Nothing is left blank.'))
      await flow.shot(`wording-${kind}`)
      await dialog.getByRole('button', { name: 'Save' }).click()
      await dialog.waitFor({ state: 'detached' })
    }

    flow.step('choose where client folders are kept')
    await settings('clientFolders')
    await flow.answerDialog([place])
    await page.getByTestId('client-folders-choose').click()
    await flow.sees('the place ready', page.getByTestId('client-folders-state').filter({ hasText: 'Ready' }))

    flow.step('fill in the fee table and the wording')
    await settings('letters')
    await flow.sees('that there are no services yet', main.getByText('No services yet'))
    await flow.shot('settings-first')
    await page.getByTestId('fee-add').click()
    const fee = page.getByRole('dialog', { name: 'Add a service to the fee table' })
    await fee.getByTestId('fee-service').selectOption({ label: 'Annual accounts' })
    await fee.getByTestId('fee-amount').fill('950')
    await flow.shot('fee')
    await fee.getByRole('button', { name: 'Add it' }).click()
    await flow.sees('it in the fee table', main.getByRole('list', { name: 'Fee table' }).getByText('£950.00 a year'))
    await write('proposal', 'These are the made-up words of a made-up practice.')
    await write('engagement', 'These are the made-up terms of a made-up practice.')
    await flow.sees('both kinds written', main.getByRole('list', { name: 'Wording' }).getByText('Written', { exact: true }).nth(1))
    await flow.shot('settings')

    flow.step('write a proposal for an enquiry')
    await sidebar.locator('[data-nav="clients"]').click()
    await page.getByRole('tab', { name: 'Enquiries' }).click()
    await page.getByTestId('enquiry-add').first().click()
    const enquiry = page.getByRole('dialog')
    await enquiry.getByRole('textbox', { name: /^Name/ }).fill(NAME)
    await enquiry.getByRole('button', { name: /^Add/ }).click()
    await flow.sees('the enquiry', page.locator('main[data-route="enquiry"] h1', { hasText: NAME }))
    await page.getByTestId('letter-new-proposal').click()
    const writing = page.getByRole('dialog', { name: `Proposal for ${NAME}` })
    const add = writing.getByTestId('letter-add-service')
    await add.selectOption({ label: 'Annual accounts, £950.00 a year' })
    await add.selectOption({ label: 'Payroll (not in the fee table)' })
    await writing.getByRole('textbox', { name: 'Fee for Payroll' }).fill('40')
    await flow.shot('write')
    await writing.getByRole('radio', { name: 'How it reads' }).click()
    await flow.sees('the fees in the table', writing.getByTestId('letter-page').getByText('£40.00 a month').first())
    await flow.shot('reads')
    await flow.seesNot('anything missing', writing.getByTestId('letter-missing'))
    await writing.getByRole('button', { name: 'Save the draft' }).click()
    await flow.sees('the draft', letters.getByText('Draft', { exact: true }))

    flow.step('make it into a PDF, and say that it was sent and accepted')
    await page.getByTestId('letter-make').click()
    await flow.sees('that it is ready', letters.getByText('Ready to send', { exact: true }))
    pdfIn('Enquiries', NAME)
    await flow.shot('enquiry')
    const moving = page.getByRole('dialog')
    await page.getByTestId('letter-sent').click()
    await moving.getByRole('button', { name: 'Mark as sent' }).click()
    await flow.sees('that it was sent', letters.getByText('Sent', { exact: true }))
    await page.getByTestId('letter-accepted').click()
    await flow.shot('accepted')
    await moving.getByRole('button', { name: 'Mark as accepted' }).click()
    await flow.sees('that it was accepted', letters.getByText('Accepted', { exact: true }))

    flow.step('make them a client')
    await page.getByTestId('enquiry-convert').click()
    await page.getByRole('dialog', { name: `Convert ${NAME} to a client` }).getByRole('button', { name: 'Convert and open' }).click()
    await flow.sees('the client’s file', page.locator('main[data-route="clientFile"] h1', { hasText: NAME }))
    pdfIn(`CL0001 ${NAME}`)
    await flow.sees('the services that were accepted, on their record', main.getByText('2 services running'))
    await flow.sees('what they come to in a year', main.getByText('£1,430.00').first())
    await flow.shot('services')

    flow.step('write the engagement letter, and say that it was signed')
    await page.getByRole('tab', { name: 'Letters', exact: true }).click()
    await flow.sees('the proposal, which came with them', letters.getByText('Accepted', { exact: true }))
    await page.getByTestId('letter-new-engagement').click()
    const engaging = page.getByRole('dialog', { name: `Engagement letter for ${NAME}` })
    await flow.sees('the services on their record', engaging.getByTestId('letter-line').nth(1))
    // Nobody has given their address, so that line is taken out.
    const terms = engaging.getByTestId('letter-body')
    await terms.fill((await terms.inputValue()).replace('{client_address}\n', ''))
    await engaging.getByRole('button', { name: 'Save the draft' }).click()
    await page.getByTestId('letter-make').click()
    await flow.sees('that it is ready', letters.getByText('Ready to send', { exact: true }))
    await page.getByTestId('letter-sent').click()
    await moving.getByRole('button', { name: 'Mark as sent' }).click()
    await page.getByTestId('letter-accepted').click()
    await moving.getByRole('button', { name: 'Mark as signed' }).click()
    await flow.sees('that the signed copy is asked for', moving.getByRole('alert').or(moving.getByText(/signed copy/i)).first())
    await flow.shot('signed')
    await page.getByTestId('letter-answer-note').fill(KEPT)
    await moving.getByRole('button', { name: 'Mark as signed' }).click()
    await flow.sees('that it was signed, and where it is kept', letters.getByText(KEPT))
    await flow.shot('client')
    if (pdfIn(`CL0001 ${NAME}`).length !== 2) throw new Error('the client’s letters folder doesn’t hold both PDFs')

    flow.step('see every letter in one list')
    await sidebar.locator('[data-nav="communications"]').click()
    await page.getByRole('tab', { name: 'Letters', exact: true }).click()
    await main.getByRole('radio', { name: /^Closed/ }).click()
    await flow.sees('the engagement letter', main.getByRole('row', { name: `Open the engagement letter for ${NAME}` }))
    await flow.sees('the proposal', main.getByRole('row', { name: `Open the proposal for ${NAME}` }))
    await flow.shot('list')
  },
  { env: { AETERNA_CLIENT_FOLDERS: '1', AETERNA_ENQUIRIES: '1', AETERNA_LETTERS: '1' } }
)
