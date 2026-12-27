/**
 * Client scoping for the files domain's channels (GAP-SC-09; block 11B):
 * each client-scoped channel of src/shared/contracts/files.ts, called as a
 * member of staff the client isn't assigned to, as the one it is, as a
 * manager and as a partner (proveClientScoping(), tests/helpers/access.ts).
 * The domain's channels are served only with the `clientFolders` switch on,
 * so every check here turns it on for itself.
 *
 * `fileTags.list` (P11.31) gives the practice's own list of tags, which is
 * the same for everyone, with how many files carry each tag. Those counts
 * are figures drawn from clients' files, so the channel is client-scoped:
 * each person's counts are of the files of the clients they may see. The
 * client under test has two files tagged VAT; the outsider's own client has
 * one tagged Email, so the outsider's answer has something of their own in
 * it and nothing of the client's.
 *
 * Records are written as the scan and setTags() write them; nothing here
 * needs a file on a disk. Made-up data only.
 */
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import type { FileTag } from '@shared/contracts/files'
import type { Db } from '@main/db/connection'
import { setFilesSwitches } from '@main/files/switch'
import { setTags } from '@main/files/tags'
import { clearSessionBindings } from '@main/ipc/context'
import { clearHandlers } from '@main/ipc/registry'
import { clearJobs } from '@main/jobs'
import { clearClientChangeListeners, clearClientDeleteChecks } from '@main/records/clients'
import { proveClientScoping, scopeKit, type ScopeKit } from '../../helpers/access'
import { actorFor } from '../../helpers/db'
import { registerAllForTest } from '../../helpers/ipc'

beforeEach(() => {
  setFilesSwitches({ clientFolders: true })
})

afterEach(() => {
  setFilesSwitches(null)
  clearHandlers()
  clearJobs()
  clearSessionBindings()
  clearClientChangeListeners()
  clearClientDeleteChecks()
})

/** A file's record in the client's folder, as a scan leaves it; the folder's record is made the first time. */
function fileOf(db: Db, clientId: number, name: string): number {
  const client = db.prepare('SELECT code, name FROM clients WHERE id = ?').get(clientId) as { code: string; name: string }
  db.prepare("INSERT OR IGNORE INTO file_folders (kind, client_id, folder_name) VALUES ('client', ?, ?)").run(clientId, `${client.code} ${client.name}`)
  const folder = db.prepare('SELECT id FROM file_folders WHERE client_id = ?').pluck().get(clientId) as number
  return Number(db.prepare('INSERT INTO client_files (folder_id, rel_path, file_name, size_bytes) VALUES (?, ?, ?, 1024)').run(folder, name, name).lastInsertRowid)
}

/** The tag at a path of the list: tagAt(tags, 'Category', 'VAT'). */
function tagAt(tags: readonly FileTag[], ...path: string[]): FileTag {
  let level = tags
  let found: FileTag | undefined
  for (const name of path) {
    found = level.find((tag) => tag.name === name)
    if (!found) throw new Error(`The list has no tag ${path.join(' / ')}.`)
    level = found.children
  }
  return found as FileTag
}

/** Two of the client's files tagged VAT, and one of the outsider's own client's tagged Email. */
function tagSomeFiles(kit: ScopeKit): void {
  const partner = actorFor('partner')
  const tagId = (name: string): number => Number(kit.db.prepare('SELECT id FROM file_tags WHERE name = ?').pluck().get(name))
  setTags(kit.db, partner, [fileOf(kit.db, kit.clientId, 'VAT return Q3.pdf'), fileOf(kit.db, kit.clientId, 'VAT return Q4.pdf')], [tagId('VAT')], [], kit.now())
  setTags(kit.db, partner, [fileOf(kit.db, kit.outsiderClientId, 'Engagement letter.pdf')], [tagId('Email')], [], kit.now())
}

proveClientScoping({
  'fileTags.list': {
    arrange: (kit) => {
      tagSomeFiles(kit)
      return undefined
    },
    shows: (tags) => tagAt(tags, 'Category', 'VAT').files > 0
  }
})

describe('the tag list', () => {
  it('is the same list for everyone, each with the counts of their own clients’ files', async () => {
    registerAllForTest()
    const kit = scopeKit()
    tagSomeFiles(kit)

    const counts = async (who: Parameters<ScopeKit['signInAs']>[0]): Promise<[number, number]> => {
      kit.signInAs(who)
      const tags = await kit.ipc.ok('fileTags.list', undefined)
      return [tagAt(tags, 'Category', 'VAT').files, tagAt(tags, 'Source', 'Email').files]
    }
    // [the client's VAT files, the outsider's client's Email file]
    expect(await counts('outsider')).toEqual([0, 1])
    expect(await counts('staff')).toEqual([2, 0])
    expect(await counts('manager')).toEqual([2, 1])
    expect(await counts('partner')).toEqual([2, 1])

    const shape = (tags: readonly FileTag[]): unknown => tags.map((tag) => [tag.id, tag.name, tag.colour, tag.kind, tag.parentId, tag.heading, shape(tag.children)])
    kit.signInAs('outsider')
    const theirs = await kit.ipc.ok('fileTags.list', undefined)
    kit.signInAs('partner')
    expect(shape(theirs)).toEqual(shape(await kit.ipc.ok('fileTags.list', undefined)))
  })
})
