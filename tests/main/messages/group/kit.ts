/**
 * A practice that can send emails from the app, for the tests of group
 * reminders (block 11E): clients with addresses, a template, and a stand-in
 * for what sends one email. Everyone in it is made up.
 */
import type { GroupDraft } from '@shared/contracts/group-messages'
import type { SendEmailInput } from '@shared/contracts/comms'
import type { Db } from '@main/db/connection'
import { saveEmailSettings } from '@main/email/service'
import type { UserFacingError } from '@main/ipc/errors'
import type { RunDeps } from '@main/messages/group/run'
import { getCommunication, recordMessage, settleMessage } from '@main/records/comms/communications'
import { actorFor, addClient, createTestDb } from '../../../helpers/db'

export const NOW = new Date('2026-12-30T09:00:00.000Z')
export const later = (seconds: number): Date => new Date(NOW.getTime() + seconds * 1000)

/** A practice whose emails go by SMTP, so that they are sent from the app. */
export function practice(): Db {
  const { db } = createTestDb()
  saveEmailSettings(db, actorFor('partner'), { method: 'smtp', fromName: 'Alder Accounts', smtp: { host: 'smtp.alder.example', port: 587, security: 'starttls', username: 'office', from: 'office@alder.example', password: 'made up' } }, NOW)
  return db
}

export function clientWith(db: Db, name: string, email: string | null, over: Parameters<typeof addClient>[1] = {}): number {
  const id = addClient(db, { name, ...over })
  db.prepare('UPDATE clients SET email = ? WHERE id = ?').run(email, id)
  return id
}

export const draft = (over: Partial<GroupDraft> = {}): GroupDraft => ({ filter: {}, templateKey: null, subject: 'Records for {client_name}', body: '{greeting}\n\nPlease send your records.', ...over })

export interface StandIn {
  sent: SendEmailInput[]
  /** Whose name each was sent in. */
  by: string[]
  refuses: string | null
  throws: UserFacingError | null
  send: RunDeps['send']
}
/** Stands in for sending one email: records it as the app does, and sends it nowhere. */
export function standIn(): StandIn {
  const self: StandIn = {
    sent: [],
    by: [],
    refuses: null,
    throws: null,
    send: async (db, actor, input, now) => {
      self.sent.push(input)
      self.by.push(actor.name)
      if (self.throws) throw self.throws
      const id = recordMessage(db, actor, { clientId: input.clientId, channel: 'email', subject: input.subject, body: input.body, recipients: input.to,
        status: 'pending', sentVia: 'smtp', templateKey: input.templateKey ?? null, followUpOn: null }, now)
      settleMessage(db, actor, id, self.refuses ? { status: 'failed', error: self.refuses } : { status: 'sent', messageId: `${id}@alder.example` }, now)
      return { outcome: self.refuses ? 'failed' : 'sent', via: 'smtp', communication: getCommunication(db, actor, id, now), error: self.refuses, onClipboard: false }
    }
  }
  return self
}
