/**
 * Flow: the practice's own mailbox, read into the practice's records and
 * answered from them, through the screens a partner uses and against a mail
 * server on this computer (block 11D, 08 §7; run by npm run smoke -- --flows,
 * see e2e/launch.mjs). The clientFolders, enquiries, mailboxes and
 * microsoftMailboxes switches are turned on for this flow alone.
 *
 *   1. Client folders are chosen, and a client is added with an address.
 *   2. Settings → Mailboxes: the mailbox is tried with a wrong password, then
 *      the right one, and added. One at Microsoft 365 is refused until the
 *      practice's own registration there is saved in Settings → Email, which
 *      is as far as it goes without Microsoft. Then the mail is checked.
 *   3. The client's email is in their conversation, with its file in
 *      Incoming and the email itself in Correspondence; what the practice
 *      sent them from another program is there too. A stranger's email waits
 *      on the review list with why, and is made an enquiry. A newsletter is
 *      left on the server.
 *   4. The client's email is answered by SMTP with a file from their folder.
 *      The server is given the file, and which email it answers.
 *   5. The mail is checked again, with that answer now among what was sent:
 *      nothing comes twice. And nothing on the server was ever changed.
 */
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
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

const CLIENT = 'Harbour Test Ltd'
const ANN = 'ann.lee@harbour.example'
const OFFICE = { username: 'office@practice.example', password: 'a made-up app password' }
const STATEMENT = { name: 'Statement.pdf', content: '%PDF-1.4 a made-up statement' }
const REPLY = 'Thank you. This is what we have so far.'

const today = new Date()
/** An email as a server has it. @param {{ id: string, from: string, to: string, subject: string, text: string, headers?: string[], file?: { name: string, content: string } }} email */
const raw = ({ id, from, to, subject, text, headers = [], file }) => {
  const head = [`Message-ID: <${id}>`, `From: ${from}`, `To: ${to}`, `Subject: ${subject}`, `Date: ${today.toUTCString().replace('GMT', '+0000')}`, ...headers, 'MIME-Version: 1.0']
  const plain = ['Content-Type: text/plain; charset=utf-8', '', text]
  if (!file) return [...head, ...plain, ''].join('\r\n')
  const attached = [`Content-Type: application/pdf; name="${file.name}"`, `Content-Disposition: attachment; filename="${file.name}"`, 'Content-Transfer-Encoding: base64', '', Buffer.from(file.content).toString('base64')]
  return [...head, 'Content-Type: multipart/mixed; boundary="b"', '', '--b', ...plain, '--b', ...attached, '--b--', ''].join('\r\n')
}
const FROM_ANN = { id: 'a1@harbour.example', from: `Ann Lee <${ANN}>`, to: OFFICE.username, subject: 'September statement', text: 'Here is the September statement.', file: STATEMENT }
const FROM_NOBODY = { id: 'n1@enquiry.example', from: 'Robin Reed <robin@enquiry.example>', to: OFFICE.username, subject: 'Taking on a café', text: 'Do you look after cafés?' }
const NEWSLETTER = { id: 'l1@post.example', from: 'Offers <offers@post.example>', to: OFFICE.username, subject: 'Cheap printing', text: 'Offers, offers.', headers: ['List-Unsubscribe: <https://post.example/off>'] }
const SENT_ELSEWHERE = { id: 's1@practice.example', from: `The office <${OFFICE.username}>`, to: ANN, subject: 'A word about payroll', text: 'We will run it on Friday.' }

const scratch = mkdtempSync(join(tmpdir(), 'aeterna-mailbox-'))
const place = join(scratch, 'Client folders')
mkdirSync(place)
// A flow that fails ends the process where it stands (runFlow), so the folders go as it ends.
process.on('exit', () => rmSync(scratch, { recursive: true, force: true }))

// The certificate is made for this run, and only the app this flow starts trusts it.
const TLS = selfSignedCertificate()
writeFileSync(join(scratch, 'ca.pem'), TLS.cert)
const inbox = [FROM_NOBODY, FROM_ANN, NEWSLETTER].map((email, i) => ({ uid: i + 1, raw: raw(email), at: today }))
const sent = [{ uid: 1, raw: raw(SENT_ELSEWHERE), at: today }]
const imap = await imapServer({ ...TLS, ...OFFICE, folders: [{ name: 'INBOX', messages: inbox }, { name: 'Sent', use: '\\Sent', messages: sent }] })
const smtp = await mailServer({ ...TLS, ...OFFICE })

/** Fails the flow unless something the screens don't show is as it should be. @param {boolean} so @param {string} what */
const holds = (so, what) => {
  if (!so) throw new Error(`it isn’t as it should be: ${what}`)
}
/** The files in one of the client's sub-folders. @param {string} name */
const inFolder = (name) => {
  const folder = join(place, `CL0001 ${CLIENT}`, name)
  return existsSync(folder) ? readdirSync(folder).map((file) => join(folder, file)) : []
}

await runFlow(
  'mailbox',
  async (flow) => {
    const page = flow.page
    const main = page.locator('main')
    const sidebar = page.getByRole('navigation', { name: 'Main' })
    const messages = page.getByRole('list', { name: 'Messages' })
    const settings = async (/** @type {string} */ section) => {
      await sidebar.locator('[data-nav="settings"]').click()
      await page.locator(`[data-section="${section}"]`).click()
    }
    const conversation = async () => {
      await sidebar.locator('[data-nav="clients"]').click()
      await main.getByRole('row', { name: `Open ${CLIENT}` }).click()
      await page.getByRole('tab', { name: 'Communications' }).click()
    }
    const item = (/** @type {string} */ text) => main.getByTestId('timeline-item').filter({ hasText: text })

    flow.step('choose where client folders are kept, and add a client')
    await settings('clientFolders')
    await flow.answerDialog([place])
    await page.getByTestId('client-folders-choose').click()
    await flow.sees('the place ready', page.getByTestId('client-folders-state').filter({ hasText: 'Ready' }))
    await sidebar.locator('[data-nav="clients"]').click()
    await page.getByTestId('clients-add').click()
    const adding = page.getByRole('dialog', { name: 'Add a client' })
    await adding.getByTestId('quick-add-name').fill(CLIENT)
    await adding.getByRole('textbox', { name: /^Email/ }).fill(ANN)
    await adding.getByRole('button', { name: 'Add and open' }).click()
    await flow.sees(`${CLIENT}’s file`, page.locator('main[data-route="clientFile"] h1', { hasText: CLIENT }))

    flow.step('add the mailbox')
    await settings('mailboxes')
    await flow.sees('that none is read yet', main.getByText('No mailbox is read yet'))
    await flow.shot('none')
    await page.getByTestId('mailbox-add').first().click()
    const mailbox = page.getByRole('dialog', { name: 'Add a mailbox' })
    await mailbox.getByRole('textbox', { name: /^Email address/ }).fill(OFFICE.username)
    await mailbox.getByRole('textbox', { name: /^What you call it/ }).fill('Office')
    await mailbox.getByRole('textbox', { name: /^Server/ }).fill('127.0.0.1')
    await mailbox.getByRole('textbox', { name: /^Port/ }).fill(String(imap.port))
    await mailbox.getByRole('textbox', { name: /^User name/ }).fill(OFFICE.username)
    await mailbox.getByLabel('Password', { exact: true }).fill('not the password')
    await page.getByTestId('mailbox-try').click()
    await flow.sees('that the server refused the password', mailbox.getByText(/didn’t accept the user name or the password/))
    await mailbox.getByLabel('Password', { exact: true }).fill(OFFICE.password)
    await page.getByTestId('mailbox-try').click()
    await flow.sees('that it can be read', page.getByTestId('mailbox-tried').filter({ hasNotText: 'accept' }))
    await flow.shot('add')
    await mailbox.getByRole('button', { name: 'Add it' }).click()
    await flow.sees('it in the list', main.getByRole('row', { name: 'Change Office' }))

    flow.step('be told what one at Microsoft 365 needs first')
    // Signing in goes to Microsoft itself, so the flow stops where the practice's own registration is asked for.
    await page.getByTestId('mailbox-add-microsoft').click()
    const microsoft = page.getByRole('dialog', { name: 'Add a Microsoft 365 mailbox' })
    await microsoft.getByRole('textbox', { name: /shared mailbox/ }).fill('info@alder.example')
    await microsoft.getByRole('button', { name: 'Sign in at Microsoft' }).click()
    await flow.sees('where the two ids go', microsoft.getByText(/^Enter the tenant ID and the application \(client\) ID first, in Settings → Email/))
    await flow.shot('microsoft')
    await microsoft.getByRole('button', { name: 'Cancel' }).click()
    await settings('email')
    await flow.sees('what the two are for', main.getByText(/^For reading mailboxes at Microsoft 365/))
    await main.getByRole('button', { name: /^How to register/ }).click()
    await flow.sees('what the administrator allows', main.getByText(/Mail\.Read and Mail\.Read\.Shared/))
    await main.getByRole('textbox', { name: /^Tenant ID/ }).fill('practice.onmicrosoft.com')
    await main.getByRole('textbox', { name: 'Application (client) ID' }).fill('1a2b3c4d-0000-4000-8000-00000000abcd')
    await flow.shot('registration')
    await page.getByTestId('email-save').click()
    await flow.sees('them saved, with emails still opened in the mail app', messages.getByText('Emails open in the mail app on this computer.'))
    await settings('mailboxes')

    flow.step('check the mail')
    await page.getByTestId('mailboxes-check').click()
    await flow.sees('what came of it', messages.getByText(/1 email waits on the review list|The mailboxes were checked/))
    await flow.shot('checked')

    flow.step('find the client’s email on their record')
    await conversation()
    await flow.sees('the client’s email', item(FROM_ANN.text))
    await flow.sees('its file with it', item(FROM_ANN.text).getByRole('button', { name: /^Open .*Statement/ }))
    await flow.sees('what was sent to them from another program', item(SENT_ELSEWHERE.text))
    await flow.shot('conversation')
    holds(inFolder('Incoming').some((file) => file.includes('Statement') && readFileSync(file, 'utf8') === STATEMENT.content), 'the statement in Incoming')
    holds(inFolder('Correspondence').filter((file) => file.endsWith('.eml')).length === 2, 'the two emails themselves in Correspondence')

    flow.step('answer it, with a file')
    await settings('email')
    await main.getByRole('radio', { name: /^SMTP server/ }).click()
    await main.getByRole('textbox', { name: /^Server/ }).fill('127.0.0.1')
    await main.getByRole('textbox', { name: /^Port/ }).fill(String(smtp.port))
    await main.getByRole('textbox', { name: /^Username/ }).fill(OFFICE.username)
    await main.getByLabel('Password', { exact: true }).fill(OFFICE.password)
    await main.getByRole('textbox', { name: /^Emails come from/ }).fill(OFFICE.username)
    await flow.shot('email-settings')
    await page.getByTestId('email-save').click()
    await flow.sees('the settings saved', messages.getByText('Email settings saved'))
    await conversation()
    await item(FROM_ANN.text).getByTestId('timeline-reply').click()
    const writing = page.getByRole('dialog', { name: 'New email' })
    await flow.sees('its subject', writing.getByTestId('compose-subject'))
    holds((await writing.getByTestId('compose-subject').inputValue()) === `Re: ${FROM_ANN.subject}`, 'the answer’s subject')
    await writing.getByTestId('compose-files').click()
    await writing.getByRole('checkbox', { name: /Statement/ }).check({ force: true })
    await flow.shot('files')
    const body = writing.getByTestId('compose-body')
    await body.fill(`${REPLY}${await body.inputValue()}`)
    await flow.shot('reply')
    await page.getByTestId('compose-send').click()
    await flow.sees('that it was sent', messages.getByText('Email sent'))
    await flow.sees('it in the conversation', item(REPLY))
    const [given] = smtp.received
    holds(smtp.received.length === 1 && given.to.includes(ANN), 'one email given to the server, for the client')
    holds(given.raw.includes(`In-Reply-To: <${FROM_ANN.id}>`), 'which email it answers')
    holds(given.raw.replace(/\s/g, '').includes(Buffer.from(STATEMENT.content).toString('base64')), 'the statement with it')

    flow.step('check the mail again, with the answer among what was sent')
    sent.push({ uid: 2, raw: given.raw, at: new Date() })
    const items = await main.getByTestId('timeline-item').count()
    await sidebar.locator('[data-nav="communications"]').click()
    await page.getByRole('tab', { name: /^Review list/ }).click()
    await flow.sees('the stranger’s email waiting', main.getByText(FROM_NOBODY.subject))
    await page.getByTestId('review-mail').getByRole('button', { name: 'Check now' }).click()
    await flow.sees('that nothing new came', messages.getByText(/nothing new/i))
    await flow.shot('review-list')
    holds(imap.commands.every((command) => /^(CAPABILITY|ID|NAMESPACE|LIST|LSUB|AUTHENTICATE|LOGIN|NOOP|EXAMINE|STATUS|UID SEARCH|UID FETCH|LOGOUT)\b/i.test(command)), 'nothing on the mail server was changed')
    await main.getByText(FROM_NOBODY.subject).first().click()
    await flow.sees('why it waits', main.getByText('Nobody the practice knows has this address.'))
    await flow.shot('waits')
    await page.getByTestId('message-enquiry').click()
    await page.getByRole('dialog', { name: 'New enquiry from this message' }).getByRole('button', { name: 'Make the enquiry' }).click()
    await flow.sees('that nothing waits', main.getByText('Nothing to review'))
    await conversation()
    await flow.sees('the conversation again', item(REPLY))
    holds((await main.getByTestId('timeline-item').count()) === items, 'nothing came twice')
    await Promise.all([imap.close(), smtp.close()])
  },
  { env: { AETERNA_CLIENT_FOLDERS: '1', AETERNA_ENQUIRIES: '1', AETERNA_MAILBOXES: '1', AETERNA_MICROSOFT_MAILBOXES: '1', NODE_EXTRA_CA_CERTS: join(scratch, 'ca.pem') } }
)
