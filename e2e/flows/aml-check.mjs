/**
 * Flow: customer due diligence recorded with a passport number, which stays
 * sealed until a partner asks to see it, through the screens a partner uses
 * (R-13; run by npm run smoke -- --flows, see e2e/launch.mjs).
 *
 *   1. Clients → Add a client: a new company, Add and open.
 *   2. AML: the client's row says No check yet. The row opens the client's
 *      AML tab, where the standing card says no check is recorded yet.
 *   3. Record customer due diligence: a passport, its number, seen in
 *      person, screened clear for PEPs and sanctions, verified; Record.
 *      A message says it was recorded.
 *   4. The AML tab: the standing is In date, and the document number shows
 *      as dots, the number itself nowhere on the screen.
 *   5. Show the ID document number: the partner gave their password moments
 *      ago (setting up the practice), so under the reveal rule (P1.57,
 *      OD-7: a manager or partner who gave their password in the last five
 *      minutes) the number shows at once; Hide puts the dots back.
 *   6. AML: the client's row now says In date.
 *   7. Security → Audit log: the look at the number is recorded.
 */
import { runFlow } from '../launch.mjs'

const CLIENT = 'Cedar Lodge Ltd'
/** A made-up passport number. */
const ID_NUMBER = 'FL0W12345'
const MASK = '•••• •••• ••'

await runFlow('aml-check', async (flow) => {
  const page = flow.page
  const main = page.locator('main')
  const sidebar = page.getByRole('navigation', { name: 'Main' })
  const messages = page.getByRole('list', { name: 'Messages' })
  // The AML screen's row for the client; its name ends with the client's standing.
  const amlRow = (/** @type {string} */ standing) => main.getByRole('row', { name: `Open the AML tab of ${CLIENT}: ${standing}` })
  // The AML standing card: the innermost section with that heading.
  const standingCard = main.locator('section').filter({ has: page.getByRole('heading', { name: 'AML standing' }) }).last()
  const show = main.getByRole('button', { name: /^Show the ID document number$/i })
  const hide = main.getByRole('button', { name: /^Hide the ID document number$/i })

  flow.step('add a client from the Clients screen')
  await sidebar.locator('[data-nav="clients"]').click()
  await page.getByTestId('clients-add').click()
  const adding = page.getByRole('dialog', { name: 'Add a client' })
  await adding.getByTestId('quick-add-name').fill(CLIENT)
  await adding.getByRole('button', { name: 'Add and open' }).click()
  await flow.sees(`${CLIENT}’s file`, page.locator('main[data-route="clientFile"] h1', { hasText: CLIENT }))

  flow.step('find the client on the AML screen, with no check yet')
  await sidebar.locator('[data-nav="aml"]').click()
  await flow.sees(`${CLIENT} on the AML screen with no check yet`, amlRow('no check yet'))
  await flow.shot('aml-before')
  await amlRow('no check yet').click()
  await flow.sees('the client’s AML tab', page.getByRole('tab', { name: 'AML', selected: true }))
  await flow.sees('no check recorded yet on the standing card', main.getByText('No check recorded yet'))

  flow.step('record customer due diligence with a passport number')
  await page.getByTestId('aml-record-client').click()
  const recording = page.getByRole('dialog', { name: 'Record customer due diligence' })
  await recording.getByLabel('Kind of evidence').selectOption({ label: 'Passport' })
  await recording.getByLabel('Document number').fill(ID_NUMBER)
  await recording.getByLabel('How it was verified').selectOption({ label: 'Original seen in person' })
  await recording.getByLabel('Politically exposed person').selectOption({ label: 'Clear' })
  await recording.getByLabel('Sanctions').selectOption({ label: 'Clear' })
  await recording.getByTestId('aml-save').click()
  await flow.sees('a message that the due diligence was recorded', messages.getByText(`Customer due diligence recorded for ${CLIENT}`))
  await flow.seesNot('the Record customer due diligence dialog closed', recording)

  flow.step('see the standing in date and the number sealed')
  await flow.sees('the standing In date', standingCard.getByText('In date', { exact: true }))
  await flow.sees('the document number as dots', standingCard.getByText(MASK))
  await flow.seesNot('the number itself nowhere on the screen', main.getByText(ID_NUMBER))
  await flow.shot('recorded-sealed')

  flow.step('show the number, then hide it again')
  await show.first().click()
  await flow.sees('the number shown, the partner having given their password moments ago', standingCard.getByText(ID_NUMBER))
  await flow.shot('number-shown')
  await hide.first().click()
  await flow.seesNot('the number hidden again', main.getByText(ID_NUMBER))
  await flow.sees('the dots back', standingCard.getByText(MASK))

  flow.step('see the client in date on the AML screen')
  await sidebar.locator('[data-nav="aml"]').click()
  await flow.sees(`${CLIENT} on the AML screen in date`, amlRow('in date'))
  await flow.shot('aml-after')

  flow.step('find the look in the audit log')
  await sidebar.locator('[data-nav="security"]').click()
  await main.getByRole('tab', { name: 'Audit log' }).click()
  const look = main.getByText(`Looked at the ID document number on the customer due diligence of ${CLIENT}`)
  await flow.sees('the look at the number recorded in the audit log', look)
  await flow.seesNot('the number itself not in the audit log', main.getByText(ID_NUMBER))
  await look.first().scrollIntoViewIfNeeded()
  await flow.shot('audit-log')
})
