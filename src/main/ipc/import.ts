/**
 * IPC handlers for the import domain: the master workbook's import (file
 * chosen in the main process, dry run, commit of exactly the previewed
 * plan, undo, the report saved), the workbook's passwords handed to the
 * vault, the rows the import held back (counted and listed masked), and the
 * data explorer. The rules live in src/main/import/.
 *
 * Registering also tells the setup wizard whether an import has been made
 * and tells auth which imports name a person.
 */
import { registerPersonLinkCheck, registerSetupProbe } from '../auth'
import { catalogue, readRegister } from '../import/explorer'
import { heldList, heldSummary } from '../import/held'
import { lastPasswordsCounts } from '../import/selections'
import { chooseFile, commit, countImportsBy, importDone, importStatus, loadPasswords, preview, previewPasswords, saveReport, undo } from '../import/service'
import { companiesHouseWatch } from '../integrations'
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

export function registerImportHandlers(): void {
  registerSetupProbe('import', (db) => importDone(db))
  registerPersonLinkCheck({
    id: 'import.batches',
    count: countImportsBy,
    describe: (n) => (n === 1 ? '1 workbook import they made' : `${n.toLocaleString('en-GB')} workbook imports they made`)
  })

  handle('import.status', (_req, ctx) => importStatus(ctx.db, ctx.requireActor()))
  handle('import.chooseFile', (_req, ctx) => chooseFile(ctx.requireActor(), ctx.now()))
  handle('import.preview', (req, ctx) => preview(ctx.db, ctx.requireActor(), req, ctx.now()))
  handle('import.commit', (req, ctx) => {
    const done = commit(ctx.db, ctx.requireActor(), req, ctx.now())
    companiesChanged()
    return done
  })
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

  handle('data.catalogue', (_req, ctx) => catalogue(ctx.db, ctx.requireActor()))
  handle('data.rows', (req, ctx) => readRegister(ctx.db, ctx.requireActor(), req))
}
