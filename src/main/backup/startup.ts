/**
 * Start-up step 3's hooks for the backup domain. src/main/index.ts calls both;
 * keep their signatures.
 *
 *  applyPendingRestore   runs first, before the key is read or the database
 *                        opened: swaps in a restore staged by the last run
 *                        (keeping a safety copy of what it replaces), and its
 *                        key when it came from another PC (the old key file is
 *                        renamed aside first; a key file is never overwritten).
 *                        What happened goes to the start-up notices, which the
 *                        database status banner shows once the app is open.
 *  recoverDatabaseKey    runs when the key file is missing or damaged, or its
 *                        key doesn't open the database: opens the unlock window
 *                        (the app's page at #/unlock), where the key is typed
 *                        from the recovery sheet. Resolves with the key once it
 *                        has opened the database and been written to the key
 *                        file, or null (the window closed) to stop with
 *                        `message`.
 */
import type { Logger } from '../app/logger'
import { addStartupNotice } from '../app/notices'
import type { DataPaths } from '../app/paths'
import { applyPendingRestore as applyStagedRestore } from './restore'

export interface BackupStartup {
  paths: DataPaths
  log: Logger
  now: Date
}

export interface KeyRecovery extends BackupStartup {
  /** missing_key: the database is there without its key file; unreadable_key: the key file is damaged; wrong_key: its key doesn't open the database. */
  problem: 'missing_key' | 'unreadable_key' | 'wrong_key'
  /** The plain explanation start-up shows if the key isn't recovered. */
  message: string
  /** The app's own page and bridge, for an unlock window. */
  window: { preloadPath: string; rendererFile: string; devServerUrl: string | null }
}

export function applyPendingRestore(ctx: BackupStartup): void | Promise<void> {
  const outcome = applyStagedRestore({ root: ctx.paths.root, database: ctx.paths.database, keyFile: ctx.paths.keyFile, documents: ctx.paths.documents }, ctx.now)
  if (!outcome.notice) {
    ctx.log.info('No restore is waiting.')
    return
  }
  if (outcome.restored) ctx.log.info(`A restore was swapped in. ${outcome.notice}`)
  else ctx.log.warn(`A restore was waiting but wasn’t swapped in. ${outcome.notice}`)
  addStartupNotice(outcome.level, outcome.notice)
}

export async function recoverDatabaseKey(ctx: KeyRecovery): Promise<string | null> {
  ctx.log.warn(`The database key couldn’t be used (${ctx.problem}); offering to unlock it with the recovery sheet.`)
  const { openUnlockWindow } = await import('./unlock-window')
  const key = await openUnlockWindow(ctx)
  if (!key) ctx.log.info('The unlock window closed without unlocking the database.')
  else addStartupNotice('info', 'The practice database was unlocked with its recovery sheet, and its key file written again. Keep the sheet locked away as before.')
  return key
}
