/**
 * Flow: a new client's onboarding, through the screens a practice uses
 * (block 11G, 08 §9; run by npm run smoke -- --flows, see e2e/launch.mjs).
 * The onboarding and clientFolders switches are turned on for this flow alone.
 *
 *   1. Client folders get a place, and a partner adds a step of the
 *      practice's own to the checklist.
 *   2. A client is added and put to Onboarding: their checklist starts, and
 *      they are in the list of those being onboarded.
 *   3. They can't be made active from their record while steps are left, and
 *      the record says which.
 *   4. A file is put on a step, which is then received, and verified by a
 *      person; one step isn't needed, with the reason.
 *   5. A partner makes them active with a reason, and it stays on their
 *      checklist, which holds what was left.
 */
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { runFlow } from '../launch.mjs'

const CLIENT = 'Rowan Joinery Ltd'
const OWN = 'Bank feed set up'
const PASSPORT = 'Passport and bank statement.pdf'
const REASON = 'Their payroll starts tomorrow'

const scratch = mkdtempSync(join(tmpdir(), 'aeterna-onboarding-'))
const [place, outside] = ['Client folders', 'Outside'].map((name) => join(scratch, name))
for (const folder of [place, outside]) mkdirSync(folder)
// A flow that fails ends the process where it stands (runFlow), so the folders go as it ends.
process.on('exit', () => rmSync(scratch, { recursive: true, force: true }))
writeFileSync(join(outside, PASSPORT), '%PDF-1.4 a made-up passport')

await runFlow(
  'onboarding',
  async (flow) => {
    const page = flow.page
    const main = page.locator('main')
    const sidebar = page.getByRole('navigation', { name: 'Main' })
    const step = (/** @type {string} */ name) => main.getByRole('article', { name })
    const settings = async (/** @type {string} */ section) => {
      await sidebar.locator('[data-nav="settings"]').click()
      await page.locator(`[data-section="${section}"]`).click()
    }
    const onboardingTab = async () => {
      await sidebar.locator('[data-nav="clients"]').click()
      await page.getByRole('tab', { name: 'Onboarding' }).click()
    }

    flow.step('choose where client folders are kept')
    await settings('clientFolders')
    await flow.answerDialog([place])
    await page.getByTestId('client-folders-choose').click()
    await flow.sees('the place ready', page.getByTestId('client-folders-state').filter({ hasText: 'Ready' }))

    flow.step('add a step of the practice’s own')
    await settings('onboarding')
    const steps = main.getByRole('list', { name: 'Onboarding steps' })
    await flow.sees('the usual steps', steps.getByText('Photo ID and proof of address').first())
    await flow.shot('settings')
    await page.getByTestId('onboarding-step-add').click()
    const adding = page.getByRole('dialog', { name: 'Add a step' })
    await adding.getByRole('textbox', { name: /^Name/ }).fill(OWN)
    await adding.getByRole('combobox', { name: /^Comes after/ }).selectOption({ label: 'Engagement letter signed' })
    await adding.getByRole('switch', { name: /^Required/ }).click()
    await flow.shot('step')
    await adding.getByRole('button', { name: 'Add it' }).click()
    await flow.sees('the new step at the end', steps.getByRole('listitem').last().filter({ hasText: OWN }))

    flow.step('see that nobody is being onboarded')
    await onboardingTab()
    await flow.sees('that there is nobody', main.getByText('Nobody is being onboarded'))
    await flow.shot('nobody')

    flow.step('add a client who is being onboarded')
    await sidebar.locator('[data-nav="clients"]').click()
    await page.getByRole('tab', { name: 'Clients' }).click()
    await page.getByTestId('clients-add').first().click()
    const client = page.getByRole('dialog', { name: 'Add a client' })
    await client.getByTestId('quick-add-name').fill(CLIENT)
    await client.getByRole('textbox', { name: /^Email/ }).fill('office@rowan.example')
    await client.getByRole('button', { name: 'Add and open' }).click()
    await flow.sees(`${CLIENT}’s file`, page.locator('main[data-route="clientFile"] h1', { hasText: CLIENT }))
    await page.getByTestId('client-edit').click()
    const editing = page.getByRole('dialog')
    await editing.getByRole('combobox', { name: /^Status/ }).selectOption({ label: 'Onboarding' })
    await editing.getByRole('button', { name: /^Save/ }).click()
    await editing.waitFor({ state: 'detached' })
    await onboardingTab()
    await flow.sees('them in the list', main.getByRole('row').filter({ hasText: CLIENT }).filter({ hasText: '0 of 9' }))
    await flow.shot('list')

    flow.step('see that they can’t be made active yet')
    await main.getByRole('row').filter({ hasText: CLIENT }).click()
    await flow.sees('their checklist', page.getByTestId('onboarding-progress').filter({ hasText: '0 of 9 steps settled' }))
    await flow.shot('checklist')
    await page.getByTestId('client-edit').click()
    await editing.getByRole('combobox', { name: /^Status/ }).selectOption({ label: 'Active' })
    await editing.getByRole('button', { name: /^Save/ }).click()
    await flow.sees('why not, and where to settle it', editing.getByText(/is still being onboarded: .*Photo ID and proof of address/).first())
    await flow.shot('held')
    await editing.getByRole('button', { name: 'Cancel' }).click()
    await editing.waitFor({ state: 'detached' })

    flow.step('put a file on a step')
    await page.getByRole('tab', { name: 'Files' }).click()
    await flow.sees('that they have no folder yet', main.getByText('This client’s folder isn’t made yet'))
    await flow.answerDialog([join(outside, PASSPORT)])
    await page.getByTestId('files-add').click()
    await flow.sees('the file, in the folder that came with it', main.getByRole('row', { name: `Open ${PASSPORT}` }))
    await page.getByRole('tab', { name: 'Onboarding' }).click()
    const identity = step('Photo ID and proof of address')
    await identity.getByRole('button', { name: 'Put files on it…' }).click()
    const files = page.getByRole('dialog', { name: 'Put files on “Photo ID and proof of address”' })
    await files.getByRole('checkbox', { name: new RegExp(`^${PASSPORT}`) }).check({ force: true })
    await flow.shot('files')
    await files.getByRole('button', { name: 'Put 1 file on it' }).click()
    await flow.sees('that it was received', identity.getByText('Received', { exact: true }))
    await flow.sees('the file on it', identity.getByRole('button', { name: `Open ${PASSPORT}` }))
    await identity.getByRole('button', { name: 'Mark as verified' }).click()
    await flow.sees('that it was verified', identity.getByText('Verified', { exact: true }))

    flow.step('say that a step isn’t needed')
    const letter = step('Engagement letter signed')
    await letter.getByRole('button', { name: 'Not needed…' }).click()
    await page.getByTestId('onboarding-reason').fill('Signed on paper in 2024')
    await page.getByTestId('onboarding-reason-save').click()
    await flow.sees('that it isn’t needed, and why', letter.getByText(/Signed on paper in 2024/))
    await flow.sees('how far it has come', page.getByTestId('onboarding-progress').filter({ hasText: '2 of 9 steps settled' }))
    await flow.shot('under-way')

    flow.step('see whom to ask again')
    await sidebar.locator('[data-nav="communications"]').click()
    await page.getByRole('tab', { name: /^Chasers due/ }).click()
    await flow.sees('that nobody is due on the first day', main.getByText('Nobody to ask again today'))
    await flow.shot('chasers')

    flow.step('make them active with a reason')
    await onboardingTab()
    await main.getByRole('row').filter({ hasText: CLIENT }).click()
    await page.getByTestId('onboarding-override').click()
    await flow.shot('override')
    await page.getByTestId('onboarding-reason').fill(REASON)
    await page.getByTestId('onboarding-reason-save').click()
    await flow.sees('that it was ended early, and why', main.getByText(new RegExp(`Made active early by .*${REASON}`)))
    await flow.shot('ended')
    await onboardingTab()
    await flow.sees('that nobody is being onboarded any more', main.getByText('Nobody is being onboarded'))
  },
  { env: { AETERNA_CLIENT_FOLDERS: '1', AETERNA_ONBOARDING: '1' } }
)
