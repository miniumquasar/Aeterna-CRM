/**
 * The practice's own addresses (block 11D; src/main/messages/mail/own.ts).
 * Everyone is made up.
 */
import { expect, it } from 'vitest'
import { saveEmailSettings } from '@main/email/service'
import { saveMailbox } from '@main/messages/mail/mailboxes'
import { ownAddresses } from '@main/messages/mail/own'
import { actorFor, createTestDb } from '../../../helpers/db'

const NOW = new Date('2026-12-30T10:00:00.000Z')

it('are the mailboxes’, the people’s and what the app sends as, each in the form they are compared in', () => {
  const { db } = createTestDb()
  const partner = actorFor('partner')
  db.prepare('UPDATE users SET email = NULL').run()
  expect(ownAddresses(db)).toEqual(new Set())
  db.prepare("UPDATE users SET email = 'Sam@Alder.example ' WHERE id = ?").run(actorFor('staff').id)
  saveMailbox(db, partner, { values: { name: 'Office', address: 'Office@alder.example', host: 'imap.alder.example', port: 993, security: 'tls', username: 'login.name@alder.example', password: 'made up', readsSent: true } }, NOW)
  saveMailbox(db, partner, { values: { name: 'Other', address: 'info@alder.example', host: 'imap.alder.example', port: 993, security: 'tls', username: 'not-an-address', password: 'made up', readsSent: true } }, NOW)
  saveEmailSettings(db, partner, { replyTo: 'reply@alder.example', smtp: { from: 'post@alder.example' } }, NOW)
  expect([...ownAddresses(db)].sort()).toEqual(['info@alder.example', 'login.name@alder.example', 'office@alder.example', 'post@alder.example', 'reply@alder.example', 'sam@alder.example'])
})
