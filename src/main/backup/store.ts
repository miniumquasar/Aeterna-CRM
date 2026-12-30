/**
 * A backup folder.
 *
 *   README.txt                                       what the folder is and how to restore
 *   AETERNA CRM backup - <firm> - 2026-10-20 12.30.aeterna   one file per backup
 *   documents/3f/3f9a…                               each stored document, and each file in the
 *                                                    client folders, encrypted, kept once and
 *                                                    shared by every backup here
 *
 * Keep the folder together: a backup file finds its documents beside it. A
 * folder somewhere other than the app's own (another drive, a NAS) gets a
 * subfolder named after the key's fingerprint, so two PCs backing up to the
 * same place never mix their files.
 */
import { existsSync, lstatSync, mkdirSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync, type Dirent } from 'node:fs'
import { join } from 'node:path'
import { PRODUCT_NAME } from '@shared/product'
import { licensedFileName } from '@shared/domain/licence-keys'
import { londonDateTime, todayInLondon } from '@shared/domain/dates'

export const BACKUP_EXTENSION = 'aeterna'
export const DOCUMENTS = 'documents'
export const README = 'README.txt'
const BLOB_NAME = /^[0-9a-f]{64}$/
const PARTIAL = /\.partial$/

/** The folder backups go in, inside a folder the person chose. */
export const storeFolderIn = (chosen: string, fingerprint: string): string => join(chosen, `${PRODUCT_NAME} backups ${fingerprint}`)

export const blobPath = (store: string, name: string): string => join(store, DOCUMENTS, name.slice(0, 2), name)

/** A file name this app gives backups (the content is checked separately). */
export const isBackupFileName = (name: string): boolean => name.toLowerCase().endsWith(`.${BACKUP_EXTENSION}`) && !PARTIAL.test(name)

/**
 * A new backup file name in the folder, never one already there, carrying the
 * licence holder's (or the firm's) name and the UK date and time:
 * 'AETERNA CRM backup - Alder & Birch LLP - 2026-10-20 12.30.aeterna'.
 */
export function newBackupName(store: string, now: Date, licensed: (title: string, ext: string, now: Date) => string): string {
  const named = licensed(`${PRODUCT_NAME} backup`, BACKUP_EXTENSION, now)
  const { hour, minute } = londonDateTime(now)
  const time = `${String(hour).padStart(2, '0')}.${String(minute).padStart(2, '0')}`
  const base = named.endsWith(`.${BACKUP_EXTENSION}`) ? named.slice(0, -(BACKUP_EXTENSION.length + 1)) : named
  let name = `${base} ${time}.${BACKUP_EXTENSION}`
  for (let i = 2; existsSync(join(store, name)) || existsSync(join(store, `${name}.partial`)); i++) name = `${base} ${time} (${i}).${BACKUP_EXTENSION}`
  return name
}

/** licensedFileName with a fixed holder, for tests and for code that has the firm's name to hand. */
export const namedFor =
  (holder: string | null) =>
  (title: string, ext: string, now: Date): string =>
    licensedFileName(title, holder, todayInLondon(now), ext)

export function readme(fingerprint: string): string {
  return [
    `${PRODUCT_NAME} backups`,
    '='.repeat(`${PRODUCT_NAME} backups`.length),
    '',
    `These backups need the database key with the fingerprint ${fingerprint}.`,
    'The key is on the recovery sheet a partner printed or saved from the app.',
    'A backup made before a restore changed the key needs the sheet for that',
    'key instead: the app names its fingerprint when you choose the file.',
    '',
    `Keep this folder together. Each .${BACKUP_EXTENSION} file holds the practice`,
    'database and the lists of stored documents and of files in the client folders;',
    'the files themselves are in the "documents" folder beside them, each kept once',
    'and shared by every backup.',
    'Copy the whole folder, never a backup file on its own.',
    '',
    'Everything here is encrypted. Without the key it can’t be read.',
    '',
    'To restore on a new computer:',
    `  1. Install ${PRODUCT_NAME} and start it.`,
    `  2. Choose "Restore from a backup", then the newest .${BACKUP_EXTENSION} file here.`,
    '  3. Type the key from the recovery sheet, and check the fingerprint matches.',
    '  4. After the restart, sign in with your usual username and password.',
    ''
  ].join('\r\n')
}

/** Creates the folder, its documents folder and its README (written again when it says something else: another key, after a restore changed it, or an earlier version's words). */
export function ensureStore(store: string, fingerprint: string): void {
  mkdirSync(join(store, DOCUMENTS), { recursive: true, mode: 0o700 })
  const notes = join(store, README)
  let current: string | null = null
  try {
    current = readFileSync(notes, 'utf8')
  } catch {
    current = null
  }
  const now = readme(fingerprint)
  if (current !== now) writeFileSync(notes, now, { mode: 0o644 })
}

/** Backup files in the folder, by name. */
export function backupFilesIn(store: string): string[] {
  try {
    return readdirSync(store)
      .filter((n) => isBackupFileName(n))
      .sort()
  } catch {
    return []
  }
}

/** Every stored document's name in the folder. */
export function blobsIn(store: string): string[] {
  const root = join(store, DOCUMENTS)
  const names: string[] = []
  let shards: string[]
  try {
    shards = readdirSync(root)
  } catch {
    return names
  }
  for (const shard of shards) {
    if (!/^[0-9a-f]{2}$/.test(shard)) continue
    try {
      for (const f of readdirSync(join(root, shard))) if (BLOB_NAME.test(f) && f.startsWith(shard)) names.push(f)
    } catch {
      // Not a folder.
    }
  }
  return names
}

/**
 * Removes files left by a backup that stopped part-way: only ever the
 * ".partial" files this app writes, and only old ones, in case another PC is
 * writing to the same folder right now.
 */
export function removeLeftovers(store: string, olderThanMs = 6 * 3_600_000, now = Date.now()): number {
  let removed = 0
  const sweep = (dir: string, nested: boolean): void => {
    let names: string[]
    try {
      names = readdirSync(dir)
    } catch {
      return
    }
    for (const n of names) {
      const p = join(dir, n)
      if (PARTIAL.test(n)) {
        try {
          if (now - statSync(p).mtimeMs < olderThanMs) continue
        } catch {
          continue
        }
        rmSync(p, { force: true })
        removed++
      } else if (nested && /^[0-9a-f]{2}$/.test(n)) sweep(p, false)
    }
  }
  sweep(store, false)
  sweep(join(store, DOCUMENTS), true)
  return removed
}

/** Total size of the folder's stored documents. */
export function documentsBytes(store: string): number {
  let total = 0
  for (const b of blobsIn(store)) {
    try {
      total += statSync(blobPath(store, b)).size
    } catch {
      // Removed meanwhile.
    }
  }
  return total
}

/** Whether a folder can be written to now (an external drive may be unplugged). */
export function folderWritable(dir: string): boolean {
  try {
    if (!existsSync(dir) || !lstatSync(dir).isDirectory()) return false
    const probe = join(dir, `.aeterna-write-test-${process.pid}-${Date.now()}`)
    writeFileSync(probe, 'ok')
    rmSync(probe, { force: true })
    return true
  } catch {
    return false
  }
}

/** Files under a folder, relative with forward slashes, never following links or leaving it. */
export function filesUnder(root: string): string[] {
  const out: string[] = []
  const walk = (dir: string, rel: string): void => {
    let entries: Dirent[]
    try {
      entries = readdirSync(dir, { withFileTypes: true })
    } catch {
      return
    }
    for (const e of entries) {
      const r = rel ? `${rel}/${e.name}` : e.name
      if (e.isDirectory()) walk(join(dir, e.name), r)
      else if (e.isFile()) out.push(r)
    }
  }
  if (existsSync(root)) walk(root, '')
  return out.sort()
}
