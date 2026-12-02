/**
 * WhatsApp: the message opens in WhatsApp (the desktop app or the web) at
 * https://wa.me/<number>?text=…, with the number put into international
 * form, and is recorded in the client's conversation as opened — whether it
 * was then sent isn't known. Owned by the comms domain.
 */
import type { WhatsAppResult } from '@shared/contracts/comms'
import { COMMS_LIMITS, whatsappLink, whatsappNumber } from '@shared/domain/comms'
import type { Actor } from '@shared/domain/roles'
import type { Db } from '../../db/connection'
import { UserFacingError, invalid } from '../../ipc/errors'
import { optionalDate, optionalText, record, requiredId, requiredText } from '../../ipc/input'
import { clientFor } from './common'
import { getCommunication, recordMessage } from './communications'
import type { CommsPlatform } from './platform'

export async function openWhatsApp(db: Db, actor: Actor, req: unknown, platform: CommsPlatform, now: Date): Promise<WhatsAppResult> {
  const body = record(req)
  const clientId = requiredId(body.clientId, 'clientId', 'The client')
  const client = clientFor(db, actor, clientId)
  const phone = requiredText(body.phone, 'phone', 'The phone number', { max: 40 })
  const number = whatsappNumber(phone)
  if (!number) throw invalid('Enter a mobile number WhatsApp can use, like 07700 900123 or +44 7700 900123.', 'phone')
  const message = requiredText(body.message, 'message', 'The message', { max: COMMS_LIMITS.body })
  const templateKey = optionalText(body.templateKey, 'templateKey', 'The template', { max: COMMS_LIMITS.templateKey })
  const followUpOn = optionalDate(body.followUpOn, 'followUpOn', 'The follow-up date')
  const url = whatsappLink(number, message)
  try {
    await platform.openExternal(url)
  } catch {
    throw new UserFacingError('unavailable', 'WhatsApp couldn’t be opened. Check WhatsApp is installed on this computer, or that a browser is set up for web links.')
  }
  const id = recordMessage(db, actor, { clientId: client.client_id, channel: 'whatsapp', subject: null, body: message, recipients: `+${number}`, status: 'opened', sentVia: 'whatsapp', templateKey, followUpOn }, now)
  return { number, url, communication: getCommunication(db, actor, id, now) }
}
