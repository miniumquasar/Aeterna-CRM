/**
 * A practice with client folders on a scratch disk and a review list, for the
 * tests of attaching messages (block 11C). Everyone in it is made up.
 */
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { SYSTEM_ACTOR } from '@main/access/audit'
import type { Db } from '@main/db/connection'
import type { AddDeps } from '@main/files/add'
import { setEnquiryKeeper } from '@main/files/enquiry-folders'
import { newLocationId, recordPracticeLocation, writeMarker } from '@main/files/location'
import { enquiryFolderKeeper } from '@main/intake/folders'
import type { FilingDeps } from '@main/messages/filing'
import { filesOf, holdMessage, type IncomingMessage } from '@main/messages/messages'
import { removeOpenedCopies, setDocumentsKey } from '@main/records/comms/documents'
import { TEST_DB_KEY, addClient, createTestDb } from '../../helpers/db'

export const NOW = new Date('2026-12-30T10:00:00.000Z')
/** The review list's own files for a message, by default: a letter and a passport. */
export const LETTER = 'Letter.pdf'
export const PASSPORT = 'Passport.jpg'
export const contentOf = (name: string): string => `The made-up content of ${name}`

export interface Practice {
  db: Db
  scratch: string
  /** The client folders' place, and the app's data folder. */
  root: string
  dataRoot: string
  deps: FilingDeps
  /** Makes the client folders unreachable, or reachable again. */
  reach(yes: boolean): void
  /** A client with a folder on the disk. */
  client(code: string, name: string): number
  /** A held email from Ann Lee, or what is given instead. */
  hold(over?: Partial<IncomingMessage>, fileNames?: readonly string[]): Promise<{ id: number; files: number[] }>
  /** The files under a folder of the place, by their paths in it. */
  under(...parts: string[]): string[]
  read(...parts: string[]): string
  held(): string[]
  /** Everything the audit log has, as text. */
  audit(): string
  done(): void
}

const walk = (dir: string, under = ''): string[] =>
  readdirSync(dir, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? walk(join(dir, e.name), `${under}${e.name}/`) : [`${under}${e.name}`]))

export async function practice(): Promise<Practice> {
  const scratch = realpathSync.native(mkdtempSync(join(tmpdir(), 'aeterna-review-')))
  const root = join(scratch, 'Client folders')
  const dataRoot = join(scratch, 'data')
  const heldRoot = join(dataRoot, 'documents', '.held')
  const documentsRoot = join(dataRoot, 'documents')
  for (const dir of [root, documentsRoot]) mkdirSync(dir, { recursive: true })
  const db = createTestDb().db
  setDocumentsKey(TEST_DB_KEY)
  setEnquiryKeeper(enquiryFolderKeeper)
  const locationId = newLocationId()
  recordPracticeLocation(db, locationId, null, NOW)
  await writeMarker(root, locationId)
  let reachable = true
  let sent = 0
  const place: AddDeps = { root, dataRoot }
  return {
    db, scratch, root, dataRoot,
    deps: { heldRoot, documentsRoot, findPlace: async () => (reachable ? place : null) },
    reach: (yes) => void (reachable = yes),
    client(code, name) {
      const id = addClient(db, { code, name })
      for (const sub of ['General', 'Incoming']) mkdirSync(join(root, `${code} ${name}`, sub), { recursive: true })
      db.prepare('INSERT INTO file_folders (client_id, folder_name, made_at) VALUES (?, ?, ?)').run(id, `${code} ${name}`, NOW.toISOString())
      return id
    },
    async hold(over = {}, fileNames = [LETTER, PASSPORT]) {
      sent += 1
      const files = fileNames.map((name) => {
        writeFileSync(join(scratch, name), contentOf(name))
        return join(scratch, name)
      })
      const message: IncomingMessage = {
        channel: 'email', source: 'mailbox', outsideId: `<${sent}@mail.example>`, senderName: 'Ann Lee', senderAddress: 'ann.lee@example.com', subject: 'Accounts for our café',
        body: 'We are six people.\nWhat would it cost?', sentAt: '2026-12-29T23:30:00.000Z', files, ...over
      }
      const got = await holdMessage(db, SYSTEM_ACTOR, message, { heldRoot, dataRoot }, NOW)
      if (got.outcome !== 'held') throw new Error(got.outcome)
      return { id: got.id, files: filesOf(db, got.id).map((f) => f.id) }
    },
    under: (...parts) => walk(join(root, ...parts)).filter((p) => !p.endsWith('.json') && !p.startsWith('.')).sort(),
    read: (...parts) => readFileSync(join(root, ...parts), 'utf8'),
    held: () => {
      try {
        return readdirSync(heldRoot).sort((a, b) => Number(a) - Number(b))
      } catch {
        return []
      }
    },
    audit: () => JSON.stringify(db.prepare('SELECT action, summary, before_json, after_json FROM audit_log').all()),
    done() {
      setEnquiryKeeper(null)
      removeOpenedCopies()
      setDocumentsKey(undefined)
      rmSync(scratch, { recursive: true, force: true })
    }
  }
}
