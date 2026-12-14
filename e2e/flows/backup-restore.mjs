/**
 * Flow: a backup made, a client added after it, and the backup restored, so
 * that after the next start the later client is gone and the earlier data is
 * as it was, through the screens a partner uses (R-13, 02_AppFlow §13.3; run
 * by npm run smoke -- --flows, see e2e/launch.mjs).
 *
 *   1. Clients → Add a client: the earlier client, with an email address.
 *   2. Settings → Backups → Back up now: a message says the backup was made,
 *      and the list has it, holding one client.
 *   3. Clients → Add a client: the later client; the list has two.
 *   4. Settings → Backups → Restore on the backup, and yes to Prepare the
 *      restore (the partner gave their password moments ago, setting up the
 *      practice, so it isn't asked for again): a message says the restore is
 *      ready, and the banner says it waits for the next start.
 *   5. The next start: the app is closed and started again, as a person
 *      would quit it and open it; the backup is swapped in as it starts.
 *      (Restart now does the same, but the copy it starts is one the test
 *      can't drive.) Sign in again.
 *   6. A notice says which backup was restored. Clients: the earlier client
 *      is there with its code, and Edit shows its email address; the later
 *      one is gone.
 *   7. Settings → Backups: the backup restored is still in the list, backed
 *      up by the partner and holding one client (P4.22a).
 */
import { signIn, PRACTICE, runFlow } from '../launch.mjs'

const EARLIER = { name: 'Elm Street Ltd', email: 'office@elm-street.example' }
const LATER = 'Hazel Grove Ltd'

await runFlow('backup-restore', async (flow) => {
  let page = flow.page
  const main = () => page.locator('main')
  const sidebar = () => page.getByRole('navigation', { name: 'Main' })
  const messages = () => page.getByRole('list', { name: 'Messages' })
  const clientRow = (/** @type {string} */ name) => main().getByRole('row', { name: `Open ${name}` })

  /** @param {string} name @param {string} [email] only the earlier client is given one */
  const addClient = async (name, email) => {
    await sidebar().locator('[data-nav="clients"]').click()
    await page.getByTestId('clients-add').click()
    const adding = page.getByRole('dialog', { name: 'Add a client' })
    await adding.getByTestId('quick-add-name').fill(name)
    if (email) await adding.getByLabel('Email').fill(email)
    await adding.getByRole('button', { name: 'Add and open' }).click()
    await flow.sees(`a message that ${name} was added`, messages().getByText(`${name} added as`))
    await flow.sees(`${name}’s file`, page.locator('main[data-route="clientFile"] h1', { hasText: name }))
  }
  const openBackups = async () => {
    await sidebar().locator('[data-nav="settings"]').click()
    await page.locator('[data-section="backups"]').click()
    await flow.sees('Settings → Backups', main().getByTestId('backup-now'))
  }

  flow.step('add the earlier client')
  await addClient(EARLIER.name, EARLIER.email)

  flow.step('back up now')
  await openBackups()
  await main().getByTestId('backup-now').click()
  await flow.sees('a message that the backup was made', messages().getByText('Backup made'))
  // The backup made by hand, as the list shows it: who made it and what it holds.
  const ours = main().getByRole('row').filter({ hasText: `Backed up by ${PRACTICE.name}` }).filter({ hasText: '1 client' })
  await flow.sees('the backup in the list, holding one client', ours)
  await flow.shot('backup-made')

  flow.step('add the later client')
  await addClient(LATER)
  await sidebar().locator('[data-nav="clients"]').click()
  await flow.sees(`${EARLIER.name} and ${LATER} in the client list`, main().getByRole('radio', { name: 'Current · 2' }))
  await flow.sees(`${LATER} in the client list`, clientRow(LATER))

  flow.step('prepare the restore of the backup')
  await openBackups()
  await ours.getByRole('button', { name: /^Restore the backup made / }).click()
  const question = page.getByRole('alertdialog', { name: 'Restore this backup?' })
  await question.getByRole('button', { name: 'Prepare the restore' }).click()
  await flow.sees('a message that the restore is ready', messages().getByText('The restore is ready'))
  await flow.sees('the banner saying a restore is waiting for the next start', main().getByText(/^A restore is waiting: the backup made /))
  await flow.sees('Restart now offered on the banner', main().getByRole('button', { name: 'Restart now' }))
  await flow.shot('restore-waiting')

  flow.step('start the app again, and sign in')
  page = await flow.launch()
  await page.getByTestId('splash').waitFor({ state: 'detached' }).catch(() => undefined)
  await flow.sees('the sign-in page', page.getByTestId('sign-in-username'))
  await signIn(page, PRACTICE)
  await flow.sees('a notice that the backup was restored', page.getByText(/Restored the backup made /))
  await flow.shot('restored-notice')

  flow.step('see the earlier data as it was, without the later client')
  await sidebar().locator('[data-nav="clients"]').click()
  await flow.sees(`${EARLIER.name} in the client list`, clientRow(EARLIER.name))
  await flow.sees(`${EARLIER.name} still CL0001`, clientRow(EARLIER.name).getByText('CL0001'))
  await flow.seesNot(`${LATER} gone from the client list`, clientRow(LATER))
  await flow.sees('one current client', main().getByRole('radio', { name: 'Current · 1' }))
  await flow.shot('clients-after')
  await clientRow(EARLIER.name).click()
  await flow.sees(`${EARLIER.name}’s file`, page.locator('main[data-route="clientFile"] h1', { hasText: EARLIER.name }))
  // The email address given when the client was added shows in Edit, under Contact (the file shows a contact's).
  await main().getByRole('button', { name: 'Edit', exact: true }).click()
  const editing = page.getByRole('dialog', { name: `Edit ${EARLIER.name}` })
  await editing.getByRole('tab', { name: 'Contact' }).click()
  await flow.sees(`${EARLIER.name}’s email address kept`, editing.locator(`input[type="email"][value="${EARLIER.email}"]`))
  await flow.shot('earlier-client')
  await editing.getByRole('button', { name: 'Cancel' }).click()
  await flow.seesNot('the Edit dialog closed with nothing changed', editing)

  flow.step('see the backup restored still in the list of backups')
  await openBackups()
  const kept = main().getByRole('row').filter({ hasText: `Backed up by ${PRACTICE.name}` }).filter({ hasText: '1 client' })
  await flow.sees('the backup restored in the list, backed up by the partner and holding one client', kept)
  await flow.sees('Restore offered on it again', kept.getByRole('button', { name: /^Restore the backup made / }))
  await flow.shot('backups-after')
})
