/**
 * IPC handlers for the import domain: the master workbook's import (file
 * chosen in the main process, dry run, commit of exactly the previewed
 * plan, undo, the report saved), the workbook's passwords handed to the
 * vault, and the data explorer. The rules live in src/main/import/.
 *
 * Registering also tells the setup wizard whether an import has been made
 * and tells auth which imports name a person.
 */
import { registerPersonLinkCheck, registerSetupProbe } from '../auth'
import { catalogue, readRegister } from '../import/explorer'
import { chooseFile, commit, countImportsBy, importDone, importStatus, loadPasswords, preview, previewPasswords, saveReport, undo } from '../import/service'
import { handle } from './registry'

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
  handle('import.commit', (req, ctx) => commit(ctx.db, ctx.requireActor(), req, ctx.now()))
  handle('import.undo', (req, ctx) => undo(ctx.db, ctx.requireActor(), req, ctx.now()))
  handle('import.saveReport', (req, ctx) => saveReport(ctx.db, ctx.requireActor(), req, ctx.now()))
  handle('import.previewPasswords', (req, ctx) => previewPasswords(ctx.db, ctx.requireActor(), req, ctx.now()))
  handle('import.loadPasswords', (req, ctx) => loadPasswords(ctx.db, ctx.requireActor(), req, ctx.now()))

  handle('data.catalogue', (_req, ctx) => catalogue(ctx.db, ctx.requireActor()))
  handle('data.rows', (req, ctx) => readRegister(ctx.db, ctx.requireActor(), req))
}
