/**
 * What the import domain offers the other domains' main-process code.
 *
 *   importDone(db)
 *       Whether an import of the master workbook is in place (the setup
 *       wizard's probe; Home's "bring in the workbook" prompt).
 *
 *   importStatus(db, actor)
 *       Every import made, the latest, how many clients came from one, and
 *       what the person may do.
 *
 *   listImportBatches(db)
 *       The raw batches, newest first (Activity's "imports today").
 *
 *   catalogue(db, actor), readRegister(db, actor, query)
 *       The data explorer's registers, by the data dictionary
 *       (@shared/contracts/import-dictionary), scoped to the person.
 *
 *   previewImport, commitPreviewed, undoImport, describeFile
 *       The pipeline itself, for tests and tools.
 */
export { importDone, importStatus, countImportsBy } from './service'
export { catalogue, readRegister } from './explorer'
export { previewImport, commitPreviewed, undoImport, describeFile, listImportBatches, workbookLogins, FingerprintMismatchError, UndoBlockedError, undoRefusal } from './pipeline'
export { setImportPlatform, importPlatform, type ImportPlatform } from './platform'
