/**
 * Flow: from work done to money received, through the screens a partner uses
 * (R-13; run by npm run smoke -- --flows, see e2e/launch.mjs).
 *
 *   1. Clients → Add a client: a new client, Add and open; a message says it
 *      was added and its file opens.
 *   2. The client's Work tab → Record work: a fixed fee of £1,200 for the
 *      year-end accounts, which shows in the unbilled work.
 *   3. Bill unbilled, and yes to making the draft invoice: the draft opens
 *      at £1,440.00 (the fee with VAT at the standard rate, the practice's
 *      usual one). Save and issue…, and yes to issuing it for £1,440.00: a
 *      message gives its number, and its row on the Work tab offers Receipt.
 *   4. Billing: the Owed figure is £1,440.00.
 *   5. The client's Work tab again, from the client list → Receipt on the
 *      invoice: £1,440.00 is still owed and filled in; Record. A message
 *      says £1,440.00 was recorded, and the invoice has no Receipt left.
 *   6. Billing: the Owed figure is £0.00 again, and the receipt is on the
 *      Receipts tab.
 */
import { runFlow } from '../launch.mjs'

const CLIENT = 'Alder Fields Ltd'
const FEE = '1,200'
const TOTAL = '£1,440.00'

/** A pattern for text that starts with `words`, in order, with or without space between them. @param {...string} words */
const startsWith = (...words) => new RegExp(`^${words.map((w) => w.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('\\s*')}`)

await runFlow('invoice-to-receipt', async (flow) => {
  const page = flow.page
  const sidebar = page.getByRole('navigation', { name: 'Main' })
  const messages = page.getByRole('list', { name: 'Messages' })
  const question = page.getByRole('alertdialog')
  const billing = page.locator('main[data-route="billing"]')
  // Billing's Owed tile is a button that opens the invoices: its name is "Owed", the amount, then its line.
  const owed = (/** @type {string} */ amount) => billing.getByRole('button', { name: startsWith('Owed', amount) })
  const receiptFor = (/** @type {string} */ number) => page.getByRole('button', { name: `Record a receipt for ${number}` })

  const openWorkTab = async () => {
    await sidebar.locator('[data-nav="clients"]').click()
    // A row of the client list opens the client's file; its name is "Open" and the client's.
    await page.getByRole('row', { name: `Open ${CLIENT}` }).click()
    await page.locator('main[data-route="clientFile"] h1', { hasText: CLIENT }).waitFor()
    await page.locator('main').getByRole('tab', { name: 'Work' }).click()
    await flow.sees('the client’s Work tab', page.getByRole('tab', { name: 'Work', selected: true }))
  }

  flow.step('add a client from the Clients screen')
  await sidebar.locator('[data-nav="clients"]').click()
  await flow.sees('the Clients screen', page.locator('main[data-route="clients"] h1'))
  await page.getByTestId('clients-add').click()
  const adding = page.getByRole('dialog', { name: 'Add a client' })
  await adding.getByTestId('quick-add-name').fill(CLIENT)
  await adding.getByRole('button', { name: 'Add and open' }).click()
  await flow.sees(`a message that ${CLIENT} was added`, messages.getByText(`${CLIENT} added as`))
  await flow.seesNot('the Add a client dialog closed', adding)
  await flow.sees(`${CLIENT}’s file`, page.locator('main[data-route="clientFile"] h1', { hasText: CLIENT }))

  flow.step('record a fixed fee on the client’s Work tab')
  await page.locator('main').getByRole('tab', { name: 'Work' }).click()
  await page.getByTestId('client-wip-new').click()
  const recording = page.getByRole('dialog', { name: 'Record work' })
  await recording.getByRole('radio', { name: 'Fixed fee' }).click()
  await recording.getByTestId('wip-description').fill('Year-end accounts')
  await recording.getByLabel('Fee', { exact: true }).fill(FEE)
  await recording.getByTestId('wip-save').click()
  await flow.seesNot('the Record work dialog closed', recording)
  await flow.sees('the fee in the unbilled work', page.getByRole('table', { name: 'Unbilled work in progress' }).getByText('Year-end accounts'))
  await flow.shot('work-recorded')

  flow.step('bill the unbilled work onto a draft invoice')
  await page.getByTestId('client-bill').click()
  await question.getByRole('button', { name: 'Make the draft invoice' }).click()
  await flow.sees('a message that the draft invoice was made', messages.getByText('Draft invoice made'))
  const draft = page.getByRole('dialog', { name: 'Draft' })
  await flow.sees(`the draft invoice, at ${TOTAL}`, draft.getByText(TOTAL))
  await flow.shot('draft-invoice')

  flow.step('issue the draft invoice')
  await draft.getByTestId('invoice-issue').click()
  await flow.sees(`the question to issue it for ${TOTAL}`, question.getByText(`Issue this invoice for ${TOTAL}?`))
  await question.getByRole('button', { name: 'Issue', exact: true }).click()
  const issuedMessage = messages.getByText(/^Invoice \S+ issued$/)
  await flow.sees('a message that the invoice was issued, with its number', issuedMessage)
  // The message has its text: flow.sees() has just found it by that text (Playwright's type allows null).
  const number = /** @type {string} */ (await issuedMessage.first().textContent()).replace(/^Invoice (\S+) issued$/, '$1')
  await page.getByRole('dialog').locator('[data-dialog-close]').click()
  await flow.seesNot('the invoice closed', page.getByRole('dialog'))
  await flow.sees(`${number} on the Work tab with a Receipt to record`, receiptFor(number))

  flow.step('Billing shows what is owed')
  await sidebar.locator('[data-nav="billing"]').click()
  await flow.sees(`Billing’s Owed figure at ${TOTAL}`, owed(TOTAL))
  await flow.shot('billing-owed')

  flow.step(`record the receipt for ${number}`)
  await openWorkTab()
  await receiptFor(number).click()
  const receipt = page.getByRole('dialog', { name: 'Record a receipt' })
  await flow.sees(`${TOTAL} still owed on ${number}`, receipt.getByText(`${TOTAL} still owed on ${number}`))
  await flow.sees(`the amount filled in as ${TOTAL.slice(1)}`, receipt.locator(`[data-testid="receipt-amount"][value="${TOTAL.slice(1)}"]`))
  await receipt.getByTestId('receipt-save').click()
  await flow.sees(`a message that ${TOTAL} was recorded`, messages.getByText(`${TOTAL} recorded`))
  await flow.seesNot('the Record a receipt dialog closed', receipt)
  await flow.seesNot(`no Receipt left to record for ${number}`, receiptFor(number))
  await flow.shot('receipt-recorded')

  flow.step('Billing shows nothing owed')
  await sidebar.locator('[data-nav="billing"]').click()
  await flow.sees('Billing’s Owed figure back at £0.00', owed('£0.00'))
  await billing.getByRole('tab', { name: 'Receipts' }).click()
  await flow.sees(`the receipt for ${number} on Billing’s Receipts tab`, billing.getByRole('table').getByText(number))
  await flow.shot('billing-settled')
})
