/**
 * The recovery sheet's record: whether the current key's sheet has been
 * saved or printed (the banner and the setup step ask), and saving or
 * printing it. Partners only, with their password confirmed in the last few
 * minutes (the handlers check both). The key itself is never stored, logged
 * or sent to a screen: only its fingerprint, which is printed on the sheet.
 *
 * The sheet is offered the moment the first partner exists (the setup
 * wizard's step after the partner), and the banner stays for partners until
 * the current key's sheet is saved or printed — so after an upgrade from a
 * build without this record, and whenever the key changes (a backup made
 * with another key restored), it asks again.
 */
import type { RecoverySheetStatus } from '@shared/contracts/backup'
import { roleAtLeast, type Actor } from '@shared/domain/roles'
import { recordChange } from '../access/audit'
import { firmName } from '../auth'
import type { Db } from '../db/connection'
import { licensedFileName } from '../licence/gate'
import { recoverySheetHtml } from '../security/recovery-sheet'
import { writeFileAtomic } from '../system/atomic-write'
import type { BackupEnvironment } from './environment'
import type { BackupPlatform } from './platform'

interface SheetRow {
  created_at: string
  user_name: string
  method: 'pdf' | 'print'
}

export function sheetSavedFor(db: Db, fingerprint: string): boolean {
  return !!db.prepare('SELECT 1 FROM recovery_sheets WHERE key_fingerprint = ? LIMIT 1').get(fingerprint)
}

export function recoveryStatus(db: Db, actor: Actor | null, fingerprint: string | null): RecoverySheetStatus {
  const canPrint = roleAtLeast(actor?.role, 'partner')
  if (!fingerprint) return { needed: false, fingerprint: null, last: null, canPrint, keyChanged: false }
  const last = db.prepare('SELECT created_at, user_name, method FROM recovery_sheets WHERE key_fingerprint = ? ORDER BY created_at DESC, id DESC LIMIT 1').get(fingerprint) as SheetRow | undefined
  const others = !last && !!db.prepare('SELECT 1 FROM recovery_sheets WHERE key_fingerprint <> ? LIMIT 1').get(fingerprint)
  return {
    needed: !last,
    fingerprint,
    last: last ? { at: last.created_at, by: last.user_name, method: last.method } : null,
    canPrint,
    keyChanged: others
  }
}

function installId(db: Db): string | null {
  return (db.prepare("SELECT value FROM app_meta WHERE key = 'install_id'").get() as { value: string } | undefined)?.value ?? null
}

function record(db: Db, actor: Actor, env: BackupEnvironment, method: 'pdf' | 'print', now: Date): void {
  db.transaction(() => {
    db.prepare('INSERT INTO recovery_sheets (key_fingerprint, method, user_id, user_name, created_at) VALUES (?, ?, ?, ?, ?)').run(env.fingerprint, method, actor.id, actor.name, now.toISOString())
    recordChange(
      db,
      actor,
      {
        action: method === 'pdf' ? 'recovery.savePdf' : 'recovery.print',
        entity: 'recovery_sheet',
        summary: method === 'pdf' ? 'Saved the recovery sheet as a PDF' : 'Printed the recovery sheet',
        after: { key_fingerprint: env.fingerprint }
      },
      now
    )
  })()
}

function sheetFor(db: Db, actor: Actor, env: BackupEnvironment, now: Date): string {
  return recoverySheetHtml({ key: env.key, firmName: firmName(db), installId: installId(db), printedBy: actor.name, printedAt: now, appVersion: env.appVersion })
}

/** Saves the sheet as a PDF where the partner chooses. False when they cancelled. */
export async function saveSheetPdf(db: Db, actor: Actor, env: BackupEnvironment, platform: BackupPlatform, now: Date): Promise<boolean> {
  const path = await platform.chooseSavePath({
    title: 'Save the recovery sheet',
    defaultPath: licensedFileName('Recovery sheet', 'pdf', firmName(db), now),
    filters: [{ name: 'PDF', extensions: ['pdf'] }]
  })
  if (!path) return false
  const pdf = await platform.renderPdf(sheetFor(db, actor, env, now))
  writeFileAtomic(path.toLowerCase().endsWith('.pdf') ? path : `${path}.pdf`, pdf, { mode: 0o600 })
  record(db, actor, env, 'pdf', now)
  return true
}

/** Prints the sheet through the system's print dialog. False when the partner cancelled. */
export async function printSheet(db: Db, actor: Actor, env: BackupEnvironment, platform: BackupPlatform, now: Date): Promise<boolean> {
  const printed = await platform.printHtml(sheetFor(db, actor, env, now))
  if (printed) record(db, actor, env, 'print', now)
  return printed
}
