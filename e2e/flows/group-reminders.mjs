/**
 * Flow: one message to a group of clients, through the screens a manager uses
 * and against mail servers on this computer (block 11E, 08 §7.5; run by npm
 * run smoke -- --flows, see e2e/launch.mjs). The enquiries, mailboxes and
 * groupReminders switches are turned on for this flow alone.
 *
 *   1. Four clients are added, one of them with no address, and email is set
 *      up to go by SMTP; the pace is made five seconds.
 *   2. Communications → Group reminders: a message is written with fields,
 *      and the list says who gets it, what each gets, and who can't and why.
 *      One is ticked off, and it is sent.
 *   3. One goes, and the server refuses the other; the list says why. The
 *      address is put right on the client's record, and it is tried again.
 *   4. The mail server reports that the first didn't arrive after all: once
 *      the mailbox has been checked it says Came back, there and in the
 *      client's conversation.
 *   5. A client is said to take no group reminders, and the next one leaves
 *      them out.
 */
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { tsImport } from 'tsx/esm/api'
import { runFlow } from '../launch.mjs'

/** @type {typeof import('../../tests/main/comms/test-cert')} */
const { selfSignedCertificate } = await tsImport('../../tests/main/comms/test-cert.ts', import.meta.url)
/** @type {typeof import('../../tests/main/comms/mail-server')} */
const { mailServer } = await tsImport('../../tests/main/comms/mail-server.ts', import.meta.url)
/** @type {typeof import('../../tests/main/messages/mail/imap-server')} */
const { imapServer } = await tsImport('../../tests/main/messages/mail/imap-server.ts', import.meta.url)

const OFFICE = { username: 'office@practice.example', password: 'a made-up app password' }
const HARBOUR = { name: 'Harbour Test Ltd', email: 'ann@harbour.example' }
const QUAY = { name: 'Quayside Test Ltd', email: 'old@quayside.example' }
const REEF = { name: 'Reef Test Ltd', email: 'sam@reef.example' }
const NOWHERE = { name: 'Shoal Test Ltd', email: null }
const PUT_RIGHT = 'new@quayside.example'

const scratch = mkdtempSync(join(tmpdir(), 'aeterna-group-'))
// A flow that fails ends the process where it stands (runFlow), so the folder goes as it ends.
process.on('exit', () => rmSync(scratch, { recursive: true, force: true }))

// The certificate is made for this run, and only the app this flow starts trusts it.
const TLS = selfSignedCertificate()
writeFileSync(join(scratch, 'ca.pem'), TLS.cert)
/** @type {Array<{ uid: number, raw: string, at: Date }>} */
const inbox = []
const imap = await imapServer({ ...TLS, ...OFFICE, folders: [{ name: 'INBOX', messages: inbox }, { name: 'Sent', use: '\\Sent', messages: [] }] })
const smtp = await mailServer({ ...TLS, ...OFFICE, refuses: [QUAY.email] })

/** Fails the flow unless something the screens don't show is as it should be. @param {boolean} so @param {string} what */
const holds = (so, what) => {
  if (!so) throw new Error(`it isn’t as it should be: ${what}`)
}
/** A mail server's report that an email didn't arrive. @param {string} id @param {string} address */
const cameBack = (id, address) =>
  [
    'Message-ID: <r1@mx.practice.example>', 'From: Mail Delivery System <mailer-daemon@practice.example>', `To: ${OFFICE.username}`,
    'Subject: Undelivered Mail Returned to Sender', `Date: ${new Date().toUTCString().replace('GMT', '+0000')}`, 'MIME-Version: 1.0',
    'Content-Type: multipart/report; report-type=delivery-status; boundary="r"', '', '--r', 'Content-Type: text/plain', '', 'It could not be delivered.', '',
    '--r', 'Content-Type: message/delivery-status', '', 'Reporting-MTA: dns; mx.practice.example', '', `Final-Recipient: rfc822; ${address}`, 'Action: failed', 'Status: 5.2.2', 'Diagnostic-Code: smtp; 552 The mailbox is full', '',
    '--r', 'Content-Type: text/rfc822-headers', '', `Message-ID: <${id}>`, '', '--r--', ''
  ].join('\r\n')

await runFlow(
  'group-reminders',
  async (flow) => {
    const page = flow.page
    const main = page.locator('main')
    const sidebar = page.getByRole('navigation', { name: 'Main' })
    const messages = page.getByRole('list', { name: 'Messages' })
    const settings = async (/** @type {string} */ section) => {
      await sidebar.locator('[data-nav="settings"]').click()
      await page.locator(`[data-section="${section}"]`).click()
    }
    const reminders = async () => {
      await sidebar.locator('[data-nav="communications"]').click()
      await page.getByRole('tab', { name: 'Group reminders' }).click()
    }
    const progress = page.getByTestId('group-progress')
    const row = (/** @type {string} */ name) => main.getByRole('row').filter({ hasText: name })

    flow.step('add four clients')
    for (const [i, { name, email }] of [HARBOUR, QUAY, REEF, NOWHERE].entries()) {
      await sidebar.locator('[data-nav="clients"]').click()
      await page.getByTestId('clients-add').first().click()
      const adding = page.getByRole('dialog', { name: 'Add a client' })
      await adding.getByTestId('quick-add-name').fill(name)
      if (email) await adding.getByRole('textbox', { name: /^Email/ }).fill(email)
      await adding.getByRole('button', { name: 'Add and open' }).click()
      if (i === 0) await flow.sees(`${name}’s file`, page.locator('main[data-route="clientFile"] h1', { hasText: name }))
      else await page.locator('main[data-route="clientFile"] h1', { hasText: name }).waitFor()
    }

    flow.step('see that none can be sent through the mail app')
    await reminders()
    await flow.sees('that none can be sent yet', page.getByTestId('group-cant-send'))
    await flow.shot('cant-send')
    await main.getByRole('button', { name: 'Open Settings → Email' }).click()

    flow.step('set email up to go by SMTP, one every five seconds')
    await main.getByRole('radio', { name: /^SMTP server/ }).click()
    await main.getByRole('textbox', { name: /^Server/ }).fill('127.0.0.1')
    await main.getByRole('textbox', { name: /^Port/ }).fill(String(smtp.port))
    await main.getByRole('textbox', { name: /^Username/ }).fill(OFFICE.username)
    await main.getByLabel('Password', { exact: true }).fill(OFFICE.password)
    await main.getByRole('textbox', { name: /^Emails come from/ }).fill(OFFICE.username)
    await page.getByTestId('email-save').click()
    await flow.sees('the settings saved', messages.getByText('Email settings saved'))
    await page.getByTestId('group-seconds').fill('5')
    await flow.shot('pace')
    await page.getByTestId('group-pace-save').click()
    await flow.sees('the pace saved', messages.getByText('Saved', { exact: true }))

    flow.step('write one to everybody')
    await reminders()
    await flow.sees('that there are none yet', main.getByText('No group reminders yet'))
    await flow.shot('none')
    await page.getByTestId('group-new').click()
    await flow.sees('how many it is for', page.getByTestId('group-size').filter({ hasText: '4 clients' }))
    await page.getByTestId('group-subject').fill('Records for {client_name}')
    await page.getByTestId('group-body').fill('{greeting}\n\nPlease send us your records.')
    await flow.shot('write')
    await page.getByTestId('group-check').click()
    const list = page.getByRole('dialog', { name: 'Who gets it' })
    await flow.sees('who gets it', list.getByRole('button', { name: 'Send to 3 clients' }))
    await flow.sees('what the first gets', page.getByTestId('group-reading').filter({ hasText: `Records for ${HARBOUR.name}` }))
    await flow.shot('check')
    await list.getByRole('row').filter({ hasText: REEF.name }).getByRole('checkbox').uncheck({ force: true })
    await list.getByRole('radio', { name: /^Can’t/ }).click()
    await flow.sees('who can’t, and why', list.getByRole('row').filter({ hasText: NOWHERE.name }).filter({ hasText: 'No email address on their record' }))
    await flow.shot('cant')
    holds(smtp.received.length === 0, 'nothing went before Send')
    await list.getByRole('button', { name: 'Send to 2 clients' }).click()
    await flow.sees('that it has started', messages.getByText('The group reminder has started'))

    flow.step('see one go and one refused')
    await flow.sees('one sent and one not', progress.filter({ hasText: '1 of 2 sent, 1 not sent' }))
    await flow.sees('why it wasn’t', row(QUAY.name).filter({ hasText: 'No such mailbox' }))
    await flow.shot('refused')
    holds(smtp.received.length === 1 && smtp.received[0].to.join() === HARBOUR.email, 'one email, to the first client alone')
    holds(/^Subject: Records for Harbour Test Ltd\r?$/m.test(smtp.received[0].raw), 'its own client’s name in it')

    flow.step('put the address right, and try it again')
    await sidebar.locator('[data-nav="clients"]').click()
    await main.getByRole('row', { name: `Open ${QUAY.name}` }).click()
    await page.getByTestId('client-edit').click()
    const editing = page.getByRole('dialog')
    await editing.getByRole('tab', { name: 'Contact' }).click()
    await editing.getByRole('textbox', { name: /^Email/ }).first().fill(PUT_RIGHT)
    await editing.getByRole('button', { name: /^Save/ }).click()
    await editing.waitFor({ state: 'detached' })
    await reminders()
    await page.getByTestId('group-again').click()
    await flow.sees('that both have theirs', progress.filter({ hasText: '2 of 2 sent' }))
    await flow.sees('that it is done', page.getByTestId('group-row').filter({ hasText: /Sent$/ }))
    holds(smtp.received.length === 2 && smtp.received[1].to.join() === PUT_RIGHT, 'the second email, to the address that was put right')

    flow.step('hear that the first came back')
    await settings('mailboxes')
    await page.getByTestId('mailbox-add').first().click()
    const mailbox = page.getByRole('dialog', { name: 'Add a mailbox' })
    await mailbox.getByRole('textbox', { name: /^Email address/ }).fill(OFFICE.username)
    await mailbox.getByRole('textbox', { name: /^What you call it/ }).fill('Office')
    await mailbox.getByRole('textbox', { name: /^Server/ }).fill('127.0.0.1')
    await mailbox.getByRole('textbox', { name: /^Port/ }).fill(String(imap.port))
    await mailbox.getByRole('textbox', { name: /^User name/ }).fill(OFFICE.username)
    await mailbox.getByLabel('Password', { exact: true }).fill(OFFICE.password)
    await mailbox.getByRole('button', { name: 'Add it' }).click()
    await flow.sees('the mailbox in the list', main.getByRole('row', { name: 'Change Office' }))
    const id = /^Message-ID: <([^>]+)>/im.exec(smtp.received[0].raw)?.[1] ?? ''
    holds(id !== '', 'the email has an id')
    inbox.push({ uid: 1, raw: cameBack(id, HARBOUR.email), at: new Date() })
    await page.getByTestId('mailboxes-check').click()
    await flow.sees('that one came back', messages.getByText(/1 email you sent came back/))
    await reminders()
    await flow.sees('which one, and why', row(HARBOUR.name).filter({ hasText: 'Came back' }).filter({ hasText: '552 The mailbox is full' }))
    await flow.shot('came-back')
    await row(HARBOUR.name).click()
    await flow.sees('it in their conversation', main.getByTestId('timeline-item').filter({ hasText: 'The mail server said: 552 The mailbox is full' }))

    flow.step('leave them out from now on')
    await main.getByRole('switch', { name: 'Takes group reminders' }).click()
    await flow.sees('that they take none', main.locator('[role="switch"][aria-checked="false"]'))
    await flow.shot('conversation')
    await reminders()
    await page.getByTestId('group-new').click()
    await page.getByTestId('group-subject').fill('A second one')
    await page.getByTestId('group-body').fill('Please ring us.')
    await page.getByTestId('group-check').click()
    await list.getByRole('radio', { name: 'Can’t · 2' }).click()
    await flow.sees('that they are left out', list.getByRole('row').filter({ hasText: HARBOUR.name }).filter({ hasText: 'Takes no group reminders' }))
    await list.getByRole('button', { name: 'Cancel' }).click()
    holds(smtp.received.length === 2, 'nothing more went')
    await Promise.all([imap.close(), smtp.close()])
  },
  { env: { AETERNA_ENQUIRIES: '1', AETERNA_MAILBOXES: '1', AETERNA_GROUP_REMINDERS: '1', NODE_EXTRA_CA_CERTS: join(scratch, 'ca.pem') } }
)
