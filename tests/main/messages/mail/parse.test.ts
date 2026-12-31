/** What an email says, from its bytes (block 11D; src/main/messages/mail/parse.ts). Everyone is made up. */
import MailComposer from 'nodemailer/lib/mail-composer'
import type Mail from 'nodemailer/lib/mailer'
import { describe, expect, it } from 'vitest'
import { MESSAGE_LIMITS } from '@shared/domain/messages'
import { CUT, parseEmail } from '@main/messages/mail/parse'
import { idsIn } from '@main/messages/mail/words'

/** An email as a mail program writes one. */
const made = (mail: Mail.Options): Promise<Buffer> =>
  new Promise((resolve, reject) => {
    const node = new MailComposer(mail).compile()
    node.keepBcc = true
    node.build((err, raw) => (err ? reject(err) : resolve(raw)))
  })
const lines = (...all: string[]): Buffer => Buffer.from(all.join('\r\n'), 'utf8')

const FROM = { name: 'Ann Lee', address: 'Ann.Lee@Example.com' }

describe('reading an email', () => {
  it('gives who, whom, when, what about, the text and the files', async () => {
    const mail = await parseEmail(await made({
      from: FROM, to: 'office@alder.example', cc: 'Sam Staff <sam@alder.example>', bcc: 'hidden@alder.example', subject: 'Accounts for our café', date: new Date('2026-12-29T18:30:00Z'),
      messageId: '<m1@example.com>', inReplyTo: '<ours@alder.example>', references: ['<first@alder.example>', '<ours@alder.example>'], text: 'We are six people.\r\n\r\n\r\n\r\n\r\nWhat would it cost?  \n',
      attachments: [{ filename: 'Letter é.pdf', content: Buffer.from('%PDF made up') }]
    }))
    expect(mail).toMatchObject({
      id: 'm1@example.com', answers: ['ours@alder.example', 'first@alder.example'], from: { name: 'Ann Lee', address: 'ann.lee@example.com' }, subject: 'Accounts for our café', sentAt: '2026-12-29T18:30:00.000Z',
      text: 'We are six people.\n\n\nWhat would it cost?', toAList: false, replyTo: null
    })
    expect(mail.to.map((c) => c.address)).toEqual(['office@alder.example', 'sam@alder.example', 'hidden@alder.example'])
    expect(mail.files.map((f) => [f.name, f.content.toString()])).toEqual([['Letter é.pdf', '%PDF made up']])
  })

  it('takes the text out of its HTML when that is all there is', async () => {
    expect((await parseEmail(await made({ from: FROM, html: '<p>Hello</p><p>There</p>' }))).text).toBe('Hello\n\nThere')
    expect((await parseEmail(await made({ from: FROM, text: 'Plain', html: '<p>Drawn</p>' }))).text).toBe('Plain')
    expect((await parseEmail(await made({ from: FROM, subject: 'Nothing in it' }))).text).toBe('')
  })

  it('leaves a picture the text shows in the email, and names what has no name', async () => {
    const mail = await parseEmail(await made({
      from: FROM, html: '<p>Hello <img src="cid:logo"></p>',
      attachments: [
        { filename: 'logo.png', content: Buffer.from('png'), cid: 'logo', contentType: 'image/png' },
        { filename: 'photo.jpg', content: Buffer.from('jpg'), contentType: 'image/jpeg' },
        { filename: false, content: Buffer.from('%PDF'), contentType: 'application/pdf' },
        { filename: false, content: Buffer.from('?'), contentType: 'application/x-made-up' }
      ]
    }))
    expect(mail.files.map((f) => f.name)).toEqual(['photo.jpg', 'document.pdf', 'file'])
  })

  it('keeps an email that was forwarded as a file, and doesn’t mix its words or its files in', async () => {
    const inner = await made({ from: 'Quay Test <quay@example.com>', subject: 'The first one', text: 'Inner words', attachments: [{ filename: 'inner.pdf', content: 'x' }] })
    const parts = ['--b', 'Content-Type: text/plain', '', 'See below', '--b', 'Content-Type: message/rfc822', '', inner.toString('utf8'), '--b--', '']
    const raw = lines('From: ann.lee@example.com', 'MIME-Version: 1.0', 'Content-Type: multipart/mixed; boundary="b"', '', ...parts)
    const mail = await parseEmail(raw)
    expect(mail.text).toBe('See below')
    expect(mail.files.map((f) => f.name)).toEqual(['email.eml'])
    expect(mail.files[0].content.toString()).toContain('Inner words')
  })

  it('has every file that was sent with it, and not the pictures its own text shows', async () => {
    const part = (type: string, name: string, id?: string): string[] => [`Content-Type: ${type}; name="${name}"`, ...(id ? [`Content-ID: <${id}>`] : [`Content-Disposition: attachment; filename="${name}"`]), '', 'x']
    const mail = await parseEmail(
      lines(
        'From: ann.lee@example.com', 'MIME-Version: 1.0', 'Content-Type: multipart/mixed; boundary="m"', '',
        '--m', 'Content-Type: multipart/related; boundary="r"', '', '--r', 'Content-Type: text/html', '', '<p>Hello <img src="cid:logo"></p>', '--r', ...part('image/png', 'logo.png', 'logo'),
        '--r', ...part('application/pdf', 'terms.pdf', 'terms'), '--r--',
        '--m', ...part('image/jpeg', 'receipt.jpg'), '--m--', ''
      )
    )
    expect(mail.files.map((f) => f.name)).toEqual(['terms.pdf', 'receipt.jpg'])
  })

  it('names what it answers first, then what came before that, the nearest first', async () => {
    const { answers } = await parseEmail(lines('From: ann.lee@example.com', 'In-Reply-To: <c@x>', 'References: <a@x> <b@x> <c@x>', '', 'x'))
    expect(answers).toEqual(['c@x', 'b@x', 'a@x'])
  })

  it('is known by its own id, or by its bytes', async () => {
    const without = lines('From: ann.lee@example.com', 'Subject: x', '', 'Hello')
    const [one, again, other] = await Promise.all([parseEmail(without), parseEmail(Buffer.from(without)), parseEmail(lines('From: ann.lee@example.com', 'Subject: x', '', 'Hello!'))])
    expect(one.id).toMatch(/^sha256:[0-9a-f]{64}$/)
    expect(again.id).toBe(one.id)
    expect(other.id).not.toBe(one.id)
    expect(idsIn('<a@b> <c@d>\r\n <e@f> junk <has space@x>')).toEqual(['a@b', 'c@d', 'e@f'])
    expect(idsIn(undefined)).toEqual([])
  })

  it('knows what was sent to a list of people, and not what a website’s form sends', async () => {
    const sent = async (header: string): Promise<boolean> => (await parseEmail(lines('From: a@example.com', header, '', 'x'))).toAList
    expect(await Promise.all(['Precedence: bulk', 'List-Id: <news.example.com>', 'List-Unsubscribe: <https://example.com>', 'Auto-Submitted: auto-generated', 'X-Any: thing'].map(sent))).toEqual([true, true, true, false, false])
  })

  it('gives whom it asks to be answered', async () => {
    expect((await parseEmail(lines('From: office@alder.example', 'Reply-To: "Ann Lee" <Ann.Lee@Example.com>', '', 'x'))).replyTo).toEqual({ name: 'Ann Lee', address: 'ann.lee@example.com' })
    expect((await parseEmail(lines('From: office@alder.example', '', 'x'))).replyTo).toBeNull()
  })
})

describe('an email that isn’t as it should be', () => {
  it('gives no sender, no date and no name that isn’t one', async () => {
    const mail = await parseEmail(lines('From: "Ann" <not an address>', 'To: also-not, good@example.com', 'Date: the day before yesterday', '', 'x'))
    expect([mail.from, mail.sentAt, mail.subject]).toEqual([null, null, null])
    expect(mail.to.map((c) => c.address)).toEqual(['good@example.com'])
    expect((await parseEmail(Buffer.alloc(0))).from).toBeNull()
  })

  it('has nothing hidden in its names or its text, and nothing that turns the reading order round', async () => {
    const mail = await parseEmail(lines('From: "Ann\u202egro.elpmaxe\u200b" <ann.lee@example.com>', 'Subject: One\u2066two\u0007', '', 'A\u0000B\u202eC\ufeff'))
    expect(mail.from?.name).toBe('Anngro.elpmaxe')
    expect(mail.subject).toBe('Onetwo')
    expect(mail.text).toBe('ABC')
  })

  it('is cut where it is longer than a message can be, and says so', async () => {
    const mail = await parseEmail(lines('From: a@example.com', '', '😀'.repeat(MESSAGE_LIMITS.body)))
    expect(mail.text.length).toBeLessThanOrEqual(MESSAGE_LIMITS.body)
    expect(mail.text.endsWith(CUT)).toBe(true)
    expect(mail.text.replace(CUT, '')).toMatch(/^(😀)+$/u)
    expect((await parseEmail(lines('From: a@example.com', `Subject: ${'x'.repeat(2_000)}`, '', 'y'))).subject).toHaveLength(MESSAGE_LIMITS.subject)
  })

  it('is refused when it is made to take for ever', async () => {
    const nested = Array.from({ length: 80 }, (_, i) => `Content-Type: multipart/mixed; boundary="b${i}"\r\n\r\n--b${i}\r\n`).join('')
    await expect(parseEmail(Buffer.from(`From: a@example.com\r\n${nested}`))).rejects.toThrow()
    const parts = 'Content-Type: multipart/mixed; boundary="b"\r\n\r\n' + '--b\r\n\r\nx\r\n'.repeat(1_500)
    await expect(parseEmail(Buffer.from(`From: a@example.com\r\n${parts}`))).rejects.toThrow()
  })
})
