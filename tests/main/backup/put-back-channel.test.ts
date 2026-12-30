/**
 * `backup.restoreClientFolders` through the registry (block 11B; 08 §5.6): a
 * partner, with the password confirmed, puts the client-folder files of a
 * backup back into the client folders this PC is connected to, from the list
 * or from a file chosen in the main process's dialog; who and what it
 * refuses; and what it records. Real files in scratch folders; every name is
 * made up.
 */
import { cpSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { setDataPaths } from '@main/app/paths'
import { clearAllReauth } from '@main/auth/reauth'
import { setClientFoldersSource } from '@main/backup/client-folders'
import { blobPath, blobsIn } from '@main/backup/store'
import { newLocationId, recordPracticeLocation, writeMarker, writePcPath } from '@main/files/location'
import { setFilesSwitches } from '@main/files/switch'
import type { BackupRecord } from '@shared/contracts/backup'
import { cleanUp, kit, OTHER_KEY, scratch, type Kit } from './helpers'

const RETURN = 'CL0001 Made Up Trading Ltd/Tax/Return 2026.pdf'
const LETTER = 'CL0002 Example Holdings Ltd/General/Letter.pdf'
const ALL_BACK = { expected: 2, putBack: 2, numbered: 0, alreadyThere: 0, notInFolder: 0, damaged: 0, refused: 0, stopped: null }

let root: string
let k: Kit
let backup: BackupRecord

const put = (rel: string, content: string): void => {
  const path = join(root, ...rel.split('/'))
  mkdirSync(dirname(path), { recursive: true })
  writeFileSync(path, content)
}
const contentOf = (rel: string): string => readFileSync(join(root, ...rel.split('/')), 'utf8')
const lose = (): void => {
  for (const rel of [RETURN, LETTER]) rmSync(join(root, rel.split('/')[0]), { recursive: true, force: true })
}
/** A practice on this PC with its client folders chosen, and a partner signed in. */
async function practiceWithFolders(key?: string): Promise<Kit> {
  const made = kit(key)
  const pcFolder = scratch()
  setDataPaths({ ...made.p.paths, pcFolder })
  const id = newLocationId()
  recordPracticeLocation(made.p.db, id, null, made.clock.now)
  await writeMarker(root, id)
  writePcPath(pcFolder, id, root, made.clock.now)
  await made.signIn('partner')
  return made
}

beforeEach(async () => {
  setFilesSwitches({ clientFolders: true })
  root = scratch('aeterna-place-')
  k = await practiceWithFolders()
  put(RETURN, 'the return')
  put(LETTER, 'the letter')
  backup = (await k.ipc.ok('backup.create', undefined)).backup
  await k.reauth()
})
afterEach(() => {
  setFilesSwitches(null)
  setClientFoldersSource(null)
  clearAllReauth()
  cleanUp()
})
const audited = (): unknown[] =>
  (k.p.db.prepare("SELECT actor_name, entity_id, summary, after_json FROM audit_log WHERE action = 'backup.restoreClientFolders'").all() as Array<{ after_json: string }>).map(
    ({ after_json, ...row }) => ({ ...row, after: JSON.parse(after_json) as unknown })
  )

describe('backup.restoreClientFolders', () => {
  it('puts every file of a listed backup back, says how it goes, and records what came of it', async () => {
    expect(backup.clientFolders).toEqual({ state: 'included', files: 2, missing: 0 })
    lose()
    const before = k.ipc.events.length
    expect(await k.ipc.ok('backup.restoreClientFolders', { id: backup.id })).toEqual(ALL_BACK)
    expect([RETURN, LETTER].map(contentOf)).toEqual(['the return', 'the letter'])
    expect(audited()).toEqual([
      {
        actor_name: 'Pat Partner',
        entity_id: String(backup.id),
        summary: 'Put the client folders back from a backup',
        after: { file: backup.fileName, put_back: 2, numbered: 0, already_there: 0, not_in_folder: 0, damaged: 0, refused: 0, stopped: null }
      }
    ])
    const events = k.ipc.events.slice(before)
    expect(events.filter((e) => e.event === 'backup.progressed').map((e) => e.payload)).toEqual(
      expect.arrayContaining([{ activity: 'putBack', stage: 'clientFolders', done: 2, total: 2 }, null])
    )
    expect(events.map((e) => e.event)).toContain('backup.changed')
    // Neither the entry nor the log says where the client folders are.
    expect(JSON.stringify([audited(), k.ipc.log.lines])).not.toContain(root)
    // A second time changes nothing.
    expect(await k.ipc.ok('backup.restoreClientFolders', { id: backup.id })).toEqual({ ...ALL_BACK, putBack: 0, alreadyThere: 2 })
  })

  it('leaves what is there, and tells what it couldn’t put back', async () => {
    put(RETURN, 'changed since')
    rmSync(join(root, LETTER))
    const store = backup.folder
    for (const blob of blobsIn(store)) if (blob !== undefined) writeFileSync(blobPath(store, blob), 'not what was kept')
    expect(await k.ipc.ok('backup.restoreClientFolders', { id: backup.id })).toEqual({ ...ALL_BACK, putBack: 0, damaged: 2 })
    expect(contentOf(RETURN)).toBe('changed since')
    expect(audited()).toMatchObject([{ after: { put_back: 0, damaged: 2 } }])
  })

  it('puts them back from a file chosen in the dialog, by its token', async () => {
    const usb = join(scratch('aeterna-usb-'), 'backups')
    cpSync(backup.folder, usb, { recursive: true })
    k.platform.backupFile = join(usb, backup.fileName)
    lose()
    const chosen = await k.ipc.ok('backup.chooseFile', undefined)
    expect(chosen?.summary).toMatchObject({ clientFiles: 2, ownKey: true })
    expect(await k.ipc.ok('backup.restoreClientFolders', { token: chosen!.token })).toEqual(ALL_BACK)
    expect(audited()).toMatchObject([{ entity_id: null, after: { file: backup.fileName } }])
    for (const token of ['', 'made up', 7]) {
      expect(await k.ipc.call('backup.restoreClientFolders', { token } as never), String(token)).toMatchObject({ ok: false, error: { code: 'invalid', field: 'token', message: 'Choose the backup file again.' } })
    }
  })

  it('is a partner’s, with the password just confirmed', async () => {
    clearAllReauth()
    expect(await k.ipc.call('backup.restoreClientFolders', { id: backup.id })).toMatchObject({ ok: false, error: { code: 'forbidden', field: 'reauth' } })
    k.ipc.signInAs('manager')
    expect(await k.ipc.call('backup.restoreClientFolders', { id: backup.id })).toMatchObject({ ok: false, error: { code: 'forbidden', message: 'Only a partner can put client folders back.' } })
    k.ipc.signOut()
    expect(await k.ipc.call('backup.restoreClientFolders', { id: backup.id })).toMatchObject({ ok: false, error: { code: 'unauthenticated' } })
    expect(audited()).toEqual([])
  })

  it('refuses a request that names no backup', async () => {
    for (const req of [undefined, {}, { id: 'x' }, { id: 0 }]) expect(await k.ipc.call('backup.restoreClientFolders', req as never), JSON.stringify(req)).toMatchObject({ ok: false, error: { code: 'invalid' } })
    expect(await k.ipc.call('backup.restoreClientFolders', { id: 999 })).toMatchObject({ ok: false })
  })

  it('refuses a backup that holds none, or that isn’t there any more', async () => {
    setClientFoldersSource(async () => ({ state: 'unreachable' }))
    k.clock.now = new Date(k.clock.now.getTime() + 60_000)
    const without = (await k.ipc.ok('backup.create', undefined)).backup
    expect(await k.ipc.call('backup.restoreClientFolders', { id: without.id })).toMatchObject({ ok: false, error: { code: 'invalid', message: 'This backup doesn’t hold the client folders.' } })
    rmSync(join(backup.folder, backup.fileName))
    expect(await k.ipc.call('backup.restoreClientFolders', { id: backup.id })).toMatchObject({ ok: false, error: { code: 'unavailable', message: 'That backup file isn’t there any more.' } })
  })

  it('refuses while the client folders’ place isn’t ready here, or they are switched off', async () => {
    const REFUSED = { ok: false, error: { code: 'conflict', message: 'Choose or connect the client folders’ place first (Settings → Client folders).' } }
    setDataPaths(k.p.paths)
    expect(await k.ipc.call('backup.restoreClientFolders', { id: backup.id })).toMatchObject(REFUSED)
    setClientFoldersSource(null)
    expect(await k.ipc.call('backup.restoreClientFolders', { id: backup.id })).toMatchObject(REFUSED)
    expect(audited()).toEqual([])
  })

  it('refuses a backup made with another key, and one that was changed', async () => {
    const file = join(backup.folder, backup.fileName)
    const bytes = readFileSync(file)
    const changed = Buffer.from(bytes.toString('latin1').replace('"stored":2', '"stored":3'), 'latin1')
    expect(changed.equals(bytes)).toBe(false)
    writeFileSync(file, changed)
    expect(await k.ipc.call('backup.restoreClientFolders', { id: backup.id })).toMatchObject({ ok: false, error: { code: 'unavailable', message: 'The backup file’s header has been changed or damaged, so it isn’t trusted.' } })
    writeFileSync(file, bytes)
    k = await practiceWithFolders(OTHER_KEY)
    await k.reauth()
    k.platform.backupFile = file
    const chosen = await k.ipc.ok('backup.chooseFile', undefined)
    expect(chosen?.summary.ownKey).toBe(false)
    const refused = await k.ipc.call('backup.restoreClientFolders', { token: chosen!.token })
    expect(refused).toMatchObject({ ok: false, error: { code: 'invalid' } })
    expect(JSON.stringify(refused)).toContain('was made with another key (fingerprint ')
  })
})
