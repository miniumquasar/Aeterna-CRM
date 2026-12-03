/**
 * Flow: a deadline marked filed, found among the filed ones, and reopened,
 * through the screens a partner uses (R-13; run by npm run smoke -- --flows,
 * see e2e/launch.mjs).
 *
 *   1. Clients → Add a client: a new company, Add and open.
 *   2. The client's Deadlines tab → Add a deadline: the annual accounts for a
 *      year that ended eight months ago, due in 30 days (inside the Deadlines
 *      screen's first window, the next 90 days). A message says it was added.
 *   3. Deadlines: the open list has the accounts. Mark filed on its row: the
 *      date filed is today already; a reference; Mark filed. A message says
 *      it was marked filed, and the row leaves the open list.
 *   4. Filed and not needed: the accounts are there, filed, with Reopen.
 *   5. Reopen: a message says they were reopened, and the row leaves the
 *      filed ones.
 *   6. Open: the accounts are back in the open list, to be marked filed.
 */
import { runFlow } from '../launch.mjs'

const CLIENT = 'Birch Joinery Ltd'
const KIND = 'Annual accounts'
const REFERENCE = 'CH-FLOW-0001'

/** Today in London, as the app counts it (and as a date field takes it: yyyy-mm-dd). */
const today = new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/London' }).format(new Date())
/** A date `days` from today (before it when negative). @param {number} days */
const fromToday = (days) => new Date(Date.parse(`${today}T12:00:00Z`) + days * 86_400_000).toISOString().slice(0, 10)

await runFlow('deadline-filed', async (flow) => {
  const page = flow.page
  const sidebar = page.getByRole('navigation', { name: 'Main' })
  const messages = page.getByRole('list', { name: 'Messages' })
  const deadlines = page.locator('main[data-route="deadlines"]')
  const openList = deadlines.getByRole('table', { name: 'Open deadlines' })
  const doneList = deadlines.getByRole('table', { name: 'Filed and not needed' })
  // A deadline's row opens it; its name starts "Open", the kind and the client, then the due date and its status.
  const row = (/** @type {import('playwright').Locator} */ table) => table.getByRole('row', { name: new RegExp(`^Open ${KIND} for ${CLIENT},`) })
  const markFiled = page.getByRole('button', { name: `Mark ${KIND} for ${CLIENT} filed` })
  const reopen = page.getByRole('button', { name: `Reopen ${KIND} for ${CLIENT}` })

  flow.step('add a client from the Clients screen')
  await sidebar.locator('[data-nav="clients"]').click()
  await page.getByTestId('clients-add').click()
  const adding = page.getByRole('dialog', { name: 'Add a client' })
  await adding.getByTestId('quick-add-name').fill(CLIENT)
  await adding.getByRole('button', { name: 'Add and open' }).click()
  await flow.sees(`${CLIENT}’s file`, page.locator('main[data-route="clientFile"] h1', { hasText: CLIENT }))

  flow.step('add the annual accounts on the client’s Deadlines tab')
  await page.locator('main').getByRole('tab', { name: 'Deadlines' }).click()
  await page.getByTestId('deadline-add').click()
  const editor = page.getByRole('dialog', { name: 'Add a deadline' })
  await editor.getByLabel('Kind').selectOption({ label: KIND })
  await editor.getByLabel('Period end').fill(fromToday(-240))
  await editor.getByLabel('Due date').fill(fromToday(30))
  await editor.getByLabel('Why').fill('Agreed with the client at the year-end meeting.')
  await editor.getByTestId('deadline-editor-save').click()
  await flow.sees(`a message that the ${KIND.toLowerCase()} were added`, messages.getByText(`${KIND} added`))
  await flow.seesNot('the Add a deadline dialog closed', editor)

  flow.step('mark the accounts filed from the Deadlines screen')
  await sidebar.locator('[data-nav="deadlines"]').click()
  await flow.sees(`the ${KIND.toLowerCase()} in the open list`, row(openList))
  await flow.shot('open-list')
  await markFiled.click()
  const filing = page.getByRole('dialog', { name: `Mark filed: ${KIND}` })
  await flow.sees('the date filed given as today', filing.locator(`input[type="date"][value="${today}"]`))
  await filing.getByLabel('Reference').fill(REFERENCE)
  await filing.getByTestId('deadline-save-filed').click()
  await flow.sees(`a message that the ${KIND.toLowerCase()} were marked filed`, messages.getByText(`${KIND} marked filed`))
  await flow.seesNot('the Mark filed dialog closed', filing)
  await flow.seesNot(`the ${KIND.toLowerCase()} gone from the open list`, row(openList))
  await flow.shot('filed')

  flow.step('find the accounts among the filed ones')
  await deadlines.getByRole('radio', { name: 'Filed and not needed' }).click()
  await flow.sees(`the ${KIND.toLowerCase()} among the filed ones`, row(doneList))
  await flow.sees('their status, Filed', row(doneList).getByText('Filed', { exact: true }))
  await flow.shot('done-view')

  flow.step('reopen the accounts')
  await reopen.click()
  await flow.sees(`a message that the ${KIND.toLowerCase()} were reopened`, messages.getByText(`${KIND} reopened`))
  await flow.seesNot(`the ${KIND.toLowerCase()} gone from the filed ones`, row(doneList))

  flow.step('see the accounts back in the open list')
  await deadlines.getByRole('radio', { name: 'Open', exact: true }).click()
  await flow.sees(`the ${KIND.toLowerCase()} back in the open list`, row(openList))
  await flow.sees('Mark filed offered on its row again', markFiled)
  await flow.shot('reopened')
})
