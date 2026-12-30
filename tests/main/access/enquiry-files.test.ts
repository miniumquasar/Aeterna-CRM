/**
 * Client scoping for the channels that name an enquiry's files (GAP-SC-09;
 * block 11C; src/shared/contracts/files.ts, `enquiryFiles.*`): each called as a
 * member of staff whose enquiry it isn't, as the one whose it is, as a manager
 * and as a partner (proveClientScoping(), tests/helpers/access.ts).
 *
 * They are served only with both switches on, `clientFolders` and
 * `enquiries`. Each practice's place is a scratch folder, chosen and connected
 * on this PC; what the file dialog, the clipboard and the system answer are
 * stand-ins. Everyone is made up.
 */
import { existsSync, mkdirSync, mkdtempSync, readdirSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { filesChannels } from '@shared/contracts/files'
import type { Channel } from '@shared/ipc/contract'
import { dataPathsFor, setDataPaths } from '@main/app/paths'
import { setFilingClipboard } from '@main/files/clipboard'
import { setEnquiryKeeper } from '@main/files/enquiry-folders'
import { newLocationId, recordPracticeLocation, writeMarker, writePcPath } from '@main/files/location'
import { setFilesSwitches } from '@main/files/switch'
import { giveFolder } from '@main/intake/folders'
import { clearSessionBindings } from '@main/ipc/context'
import { clearHandlers } from '@main/ipc/registry'
import { clearJobs } from '@main/jobs'
import { clearClientChangeListeners, clearClientDeleteChecks } from '@main/records/clients'
import { setCommsPlatform } from '@main/records/comms/platform'
import { proveClientScoping, scopeKit, type ScopeKit } from '../../helpers/access'
import { actorFor } from '../../helpers/db'
import { registerAllForTest } from '../../helpers/ipc'
import { fakePlatform } from '../comms/helpers'

let scratch = ''
let pcFolder = ''
let places = 0

beforeEach(() => {
  setFilesSwitches({ clientFolders: true, enquiries: true })
  scratch = realpathSync.native(mkdtempSync(join(tmpdir(), 'aeterna-enquiry-files-access-')))
  pcFolder = join(scratch, 'this-pc')
  const dataRoot = join(scratch, 'AppData', 'AETERNA CRM')
  for (const dir of [pcFolder, dataRoot]) mkdirSync(dir, { recursive: true })
  setDataPaths(dataPathsFor(dataRoot, undefined, { pcFolder }))
})
afterEach(() => {
  setFilesSwitches(null)
  setEnquiryKeeper(null)
  clearHandlers()
  clearJobs()
  clearSessionBindings()
  clearClientChangeListeners()
  clearClientDeleteChecks()
  setCommsPlatform(null)
  setFilingClipboard(null)
  rmSync(scratch, { recursive: true, force: true })
})

/** A place for the practice's client folders, chosen and connected on this PC. */
async function readyPlace(kit: ScopeKit): Promise<string> {
  const place = join(scratch, `Client folders ${++places}`)
  mkdirSync(place)
  const id = newLocationId()
  recordPracticeLocation(kit.db, id, null, kit.now())
  await writeMarker(place, id)
  writePcPath(pcFolder, id, place, kit.now())
  return place
}

/** Sam Staff's enquiry, with a file in its folder on the disk and in the index. */
async function enquiryWithFile(kit: ScopeKit): Promise<{ enquiryId: number; id: number; place: string }> {
  const place = await readyPlace(kit)
  const enquiryId = Number(kit.db.prepare("INSERT INTO enquiries (name, owner_id) VALUES ('Harbour Test Ltd', ?)").run(actorFor('staff').id).lastInsertRowid)
  const folder = giveFolder(kit.db, { id: enquiryId, name: 'Harbour Test Ltd', folder_id: null }, actorFor('staff'), kit.now())
  const dir = join(place, 'Enquiries', 'Harbour Test Ltd', 'General')
  mkdirSync(dir, { recursive: true })
  writeFileSync(join(dir, 'Letter.pdf'), 'made-up content')
  kit.db.prepare('UPDATE file_folders SET made_at = ?, seen_at = ? WHERE id = ?').run(kit.now().toISOString(), kit.now().toISOString(), folder)
  const id = Number(kit.db.prepare("INSERT INTO client_files (folder_id, rel_path, file_name, size_bytes) VALUES (?, 'General/Letter.pdf', 'Letter.pdf', 15)").run(folder).lastInsertRowid)
  return { enquiryId, id, place }
}

/** A made-up file outside the place, which the file dialog's stand-in will say the person chose. */
function chooses(name: string): string {
  const inbox = join(scratch, 'inbox')
  mkdirSync(inbox, { recursive: true })
  writeFileSync(join(inbox, name), 'made-up content of a chosen file')
  fakePlatform().chosen = [join(inbox, name)]
  return join(inbox, name)
}

proveClientScoping({
  'enquiryFiles.list': { arrange: async (kit) => ({ enquiryId: (await enquiryWithFile(kit)).enquiryId }), shows: 'refused' },
  'enquiryFiles.add': {
    arrange: async (kit) => {
      const { enquiryId } = await enquiryWithFile(kit)
      chooses('P60 2026.pdf')
      return { enquiryId }
    },
    shows: 'refused'
  },
  'enquiryFiles.paste': {
    arrange: async (kit) => {
      const { enquiryId } = await enquiryWithFile(kit)
      setFilingClipboard({ buffer: async () => Buffer.alloc(0), png: async () => Buffer.from('a made-up picture'), realPath: async (path) => path })
      return { enquiryId }
    },
    shows: 'refused'
  },
  'enquiryFiles.addDropped': {
    arrange: async (kit) => ({ enquiryId: (await enquiryWithFile(kit)).enquiryId, paths: [chooses('Dropped.pdf')] }),
    shows: 'refused'
  },
  'enquiryFiles.open': {
    arrange: async (kit) => {
      fakePlatform()
      return { id: (await enquiryWithFile(kit)).id }
    },
    shows: 'refused'
  },
  'enquiryFiles.show': {
    arrange: async (kit) => {
      fakePlatform()
      return { id: (await enquiryWithFile(kit)).id }
    },
    shows: 'refused'
  },
  'enquiryFiles.openFolder': {
    arrange: async (kit) => {
      fakePlatform()
      return { enquiryId: (await enquiryWithFile(kit)).enquiryId }
    },
    shows: 'refused'
  }
})

describe('the channels for an enquiry’s files', () => {
  it('are unavailable while either switch is off', async () => {
    const channels = (Object.keys(filesChannels) as Channel[]).filter((channel) => channel.startsWith('enquiryFiles.'))
    expect(channels.length).toBeGreaterThan(5)
    for (const switches of [{ clientFolders: true }, { enquiries: true }, {}]) {
      setFilesSwitches(switches)
      registerAllForTest()
      const kit = scopeKit()
      kit.signInAs('partner')
      for (const channel of channels) expect(await kit.ipc.call(channel, { enquiryId: 1, id: 1 } as never), channel).toMatchObject({ ok: false, error: { code: 'unavailable' } })
    }
  })

  it('add a file chosen in the dialog, tell open screens that an enquiry’s files changed, and take no path from a screen', async () => {
    registerAllForTest()
    const kit = scopeKit()
    const { enquiryId, place } = await enquiryWithFile(kit)
    kit.signInAs('staff')
    const path = chooses('P60 2026.pdf')
    expect(await kit.ipc.call('enquiryFiles.add', { enquiryId, paths: [path] } as never)).toMatchObject({ ok: false, error: { code: 'invalid', field: 'paths' } })
    expect(await kit.ipc.ok('enquiryFiles.add', { enquiryId, subFolder: 'Incoming' })).toMatchObject({ added: [{ fileName: 'P60 2026.pdf', subFolder: 'Incoming' }], skipped: [], cancelled: false })
    expect(readdirSync(join(place, 'Enquiries', 'Harbour Test Ltd', 'Incoming'))).toEqual(['P60 2026.pdf'])
    expect(kit.ipc.events.filter((e) => e.event === 'files.changed').map((e) => e.payload)).toEqual([{ clientIds: [], enquiries: true, at: kit.now().toISOString() }])
    expect((await kit.ipc.ok('enquiryFiles.list', { enquiryId })).files.map((f) => f.fileName)).toEqual(['Letter.pdf', 'P60 2026.pdf'])
    fakePlatform().chosen = null
    expect(await kit.ipc.ok('enquiryFiles.add', { enquiryId })).toEqual({ added: [], skipped: [], cancelled: true })
  })

  it('take a dropped file by the whole path the bridge read, and nothing less', async () => {
    registerAllForTest()
    const kit = scopeKit()
    const { enquiryId } = await enquiryWithFile(kit)
    kit.signInAs('staff')
    const path = chooses('Dropped.pdf')
    expect(await kit.ipc.ok('enquiryFiles.addDropped', { enquiryId, paths: [path, path] })).toMatchObject({ added: [{ fileName: 'Dropped.pdf', subFolder: 'General' }], skipped: [] })
    for (const paths of [[], ['Dropped.pdf'], 'x']) expect(await kit.ipc.call('enquiryFiles.addDropped', { enquiryId, paths } as never)).toMatchObject({ ok: false, error: { code: 'invalid', field: 'paths' } })
  })

  it('are the client’s own once the enquiry is one: the same files, in the client’s folder and its list', async () => {
    registerAllForTest()
    const kit = scopeKit()
    const { enquiryId, id, place } = await enquiryWithFile(kit)
    kit.signInAs('staff')
    const { client } = await kit.ipc.ok('enquiries.convert', { id: enquiryId, type: 'company' })
    expect(readdirSync(join(place, `${client.code} Harbour Test Ltd`, 'General'))).toEqual(['Letter.pdf'])
    expect((await kit.ipc.ok('files.list', { clientId: client.id })).files).toEqual([expect.objectContaining({ id, fileName: 'Letter.pdf' })])
    expect(kit.db.prepare('SELECT count(*) FROM file_folders WHERE client_id = ?').pluck().get(client.id)).toBe(1)
    expect(kit.ipc.events.filter((e) => e.event === 'files.changed').map((e) => e.payload)).toEqual([{ clientIds: [client.id], enquiries: true, at: kit.now().toISOString() }])
    expect(await kit.ipc.call('enquiryFiles.open', { id })).toMatchObject({ ok: false, error: { code: 'not_found' } })
    expect(await kit.ipc.ok('enquiryFiles.list', { enquiryId })).toMatchObject({ files: [] })
  })

  it('list the files and say where the place stands when it can’t be reached, and refuse to add before anything is chosen', async () => {
    registerAllForTest()
    const kit = scopeKit()
    const { enquiryId, place } = await enquiryWithFile(kit)
    rmSync(place, { recursive: true })
    kit.signInAs('staff')
    expect(await kit.ipc.ok('enquiryFiles.list', { enquiryId })).toMatchObject({ location: 'unreachable', files: [{ fileName: 'Letter.pdf' }] })
    expect(await kit.ipc.call('enquiryFiles.add', { enquiryId })).toMatchObject({ ok: false, error: { code: 'conflict' } })
    expect(existsSync(place)).toBe(false)
  })
})
