/**
 * communications.ts — the log of messages sent, and which template suits a
 * client now. Staff work on their own clients' messages only
 * (../records/communications.ts, ../records/suggest.ts).
 */
import { ipcMain } from 'electron'
import { getDb } from '../db/schema'
import type { CommunicationLog } from '@shared/types'
import { deleteMessage, listMessages, recordMessage } from '../records/communications'
import { suggestTemplate } from '../records/suggest'
import { actor, reply, result, rows } from './session'

export function registerCommunicationsHandlers(): void {
  // The person signed in is recorded as the sender, whatever the screen sends.
  ipcMain.handle('comms:log-send', (_e, data: Partial<CommunicationLog>) => reply('comms', () => recordMessage(getDb(), actor(), data)))

  // The log, for one client or (most recent 200) for every client the person may see.
  ipcMain.handle('comms:get-log', (_e, clientRef?: string): CommunicationLog[] => rows('comms', [], () => listMessages(getDb(), actor(), clientRef)))

  ipcMain.handle('comms:delete-log', (_e, id: number) =>
    reply('comms', () => {
      deleteMessage(getDb(), actor(), id)
      return {}
    })
  )

  // The template that suits the client now, from its deadlines, fees and missing information.
  ipcMain.handle('comms:suggest-template', (_e, clientRef: unknown) => result('comms', () => suggestTemplate(getDb(), actor(), clientRef)))
}
