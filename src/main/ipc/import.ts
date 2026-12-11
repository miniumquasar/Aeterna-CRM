/**
 * IPC handlers for the import domain: the master workbook's import (file
 * chosen in the main process, dry run, commit of exactly the previewed
 * plan, undo, the report saved), the workbook's passwords handed to the
 * vault, the rows the import held back (counted and listed masked, one
 * shown in clear after a recent password, one attached to a client, some
 * discarded), and the data explorer. The rules live in src/main/import/.
 *
 * Registering also tells the setup wizard whether an import has been made,
 * tells auth which imports name a person, and starts the job that deletes
 * the value of every held row past its retention date (OD-20; 07 §7.4).
 *
 * On a Mac a workbook's preview and its import each run with the Mac kept
 * from idle sleep, let go once each is done or has failed (P9.75e).
 */
import { HELD_REVEAL_ACTIONS, type HeldRowKind } from '@shared/contracts/import'
import { requireRole } from '../access/policy'
import { registerPersonLinkCheck, registerSetupProbe, requireRecentReauth } from '../auth'
import type { Db } from '../db/connection'
import { catalogue, readRegister } from '../import/explorer'
import { attributeHeld, discardHeld, expireHeld, heldList, heldSummary, revealHeld } from '../import/held'
import { lastPasswordsCounts } from '../import/selections'
import { chooseFile, commit, countImportsBy, importDone, importStatus, loadPasswords, preview, previewPasswords, saveReport, undo } from '../import/service'
import { companiesHouseWatch } from '../integrations'
import { intervalJob, registerJob } from '../jobs'
import { whileAwake } from '../system/keep-awake'
import { handle } from './registry'

/**
 * An import writes clients without the clients domain's channels, so tell
 * the Companies House check its list of companies changed (it caches it
 * for a few minutes). Nothing to do when the check isn't running.
 */
function companiesChanged(): void {
  try {
    companiesHouseWatch().companiesChanged()
  } catch {
    // The watch isn't set up in this process (some tests); the next check reads the list afresh.
  }
}

/**
 * What the password dialog asks to do for the row a reveal names: "show a
 * held email address" or "show a held user ID" (07 §4.4). Only the row's kind
 * is read, never its value, so nothing is opened or recorded before the
 * password; a request that names no row asks as for an email address, and
 * the service then refuses it.
 */
function revealAction(db: Db, req: unknown): string {
  const id = req !== null && typeof req === 'object' ? (req as { id?: unknown }).id : undefined
  const row = Number.isSafeInteger(id) ? (db.prepare('SELECT kind FROM import_held_rows WHERE id = ?').get(id) as { kind: HeldRowKind } | undefined) : undefined
  return HELD_REVEAL_ACTIONS[row?.kind ?? 'email']
}

/** The retention date (07 §7.4): held rows past it are looked for two minutes after start, then every six hours. */
export const HELD_EXPIRY = { name: 'import.heldExpiry', firstRunAfterMs: 120_000, everyMs: 6 * 60 * 60_000 } as const

export function registerImportHandlers(): void {
  registerSetupProbe('import', (db) => importDone(db))
  registerPersonLinkCheck({
    id: 'import.batches',
    count: countImportsBy,
    describe: (n) => (n === 1 ? '1 workbook import they made' : `${n.toLocaleString('en-GB')} workbook imports they made`)
  })
  registerJob(
    intervalJob(HELD_EXPIRY.name, HELD_EXPIRY, (ctx) => {
      const n = expireHeld(ctx.db, ctx.now())
      if (n) ctx.log.info(`Held rows past their retention date: ${n} value${n === 1 ? '' : 's'} deleted.`)
    })
  )

  handle('import.status', (_req, ctx) => importStatus(ctx.db, ctx.requireActor()))
  handle('import.chooseFile', (_req, ctx) => chooseFile(ctx.requireActor(), ctx.now()))
  // The workbook is read and checked, then imported, each with a Mac kept awake (P9.75e).
  handle('import.preview', (req, ctx) => whileAwake(() => preview(ctx.db, ctx.requireActor(), req, ctx.now())))
  handle('import.commit', (req, ctx) =>
    whileAwake(async () => {
      const done = commit(ctx.db, ctx.requireActor(), req, ctx.now())
      companiesChanged()
      return done
    })
  )
  handle('import.undo', (req, ctx) => {
    const done = undo(ctx.db, ctx.requireActor(), req, ctx.now())
    companiesChanged()
    return done
  })
  handle('import.saveReport', (req, ctx) => saveReport(ctx.db, ctx.requireActor(), req, ctx.now()))
  handle('import.previewPasswords', (req, ctx) => previewPasswords(ctx.db, ctx.requireActor(), req, ctx.now()))
  handle('import.loadPasswords', (req, ctx) => loadPasswords(ctx.db, ctx.requireActor(), req, ctx.now()))
  // The held rows (07 §7.3); the summary's logins waiting come from the last passwords preview a chosen file holds.
  handle('import.heldSummary', (_req, ctx) => heldSummary(ctx.db, ctx.requireActor(), lastPasswordsCounts(ctx.now())))
  handle('import.heldList', (req, ctx) => heldList(ctx.db, ctx.requireActor(), req))
  // Partners only, then a recent password (OD-23), then the service opens the value and records the look (07 §4.4).
  handle('import.revealHeld', (req, ctx) => {
    const actor = ctx.requireActor()
    requireRole(actor, 'partner', 'see what the import held back')
    requireRecentReauth(ctx, revealAction(ctx.db, req))
    return revealHeld(ctx.db, actor, req, ctx.now())
  })
  // Partners only, on a client they may work on (assertClientAccess); the service adds the contact through the clients domain (07 §7.3).
  handle('import.attributeHeld', (req, ctx) => attributeHeld(ctx.db, ctx.requireActor(), req, ctx.now()))
  // Partners only; each row still held loses its value, and the discard is recorded without it (07 §7.3, §7.5).
  handle('import.discardHeld', (req, ctx) => discardHeld(ctx.db, ctx.requireActor(), req, ctx.now()))

  handle('data.catalogue', (_req, ctx) => catalogue(ctx.db, ctx.requireActor()))
  handle('data.rows', (req, ctx) => readRegister(ctx.db, ctx.requireActor(), req))
}
