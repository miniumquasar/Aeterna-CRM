/**
 * Brings data from earlier builds into this one's data folder. A rename of the
 * app (to AETERNA CRM) changes the folder Windows gives it; without this, the
 * renamed app would start empty. Files are copied, never moved, and only into
 * a folder that has no database yet, so nothing is ever overwritten or lost.
 * Stored documents come too; their records are pointed at the new copies by
 * ./documents-folder.ts once the database is open.
 */
import { copyFileSync, cpSync, existsSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

const DATA_FILES = ['aeterna.db', 'aeterna.db-wal', 'aeterna.db-shm', 'database-key.json']

export function bringDataFromEarlierBuilds(currentDir: string, candidates: readonly string[]): { from: string | null } {
  if (existsSync(join(currentDir, 'aeterna.db'))) return { from: null }
  for (const dir of candidates) {
    if (!dir || dir === currentDir || !existsSync(join(dir, 'aeterna.db'))) continue
    for (const f of DATA_FILES) if (existsSync(join(dir, f))) copyFileSync(join(dir, f), join(currentDir, f))
    for (const sub of ['backups', 'documents']) {
      if (existsSync(join(dir, sub))) cpSync(join(dir, sub), join(currentDir, sub), { recursive: true, errorOnExist: false, force: false })
    }
    writeFileSync(join(dir, 'MOVED-TO-NEW-FOLDER.txt'), `This data was copied to ${currentDir} on ${new Date().toISOString()}. This folder can be deleted once the app is working from there.\n`)
    return { from: dir }
  }
  return { from: null }
}
