/**
 * The switches for using AETERNA CRM on several PCs (07 Parts D to F).
 *
 * Each stage is built and merged with its behaviour behind a switch that is
 * off, so today's behaviour is unchanged until the stage's own switch-on task
 * (with its Installer pass) turns it on. Code a switch guards takes the switch
 * as a parameter rather than reading this file, so a test covers both
 * settings; only the calls that start the guarded work pass the value here:
 * start-up's (src/main/index.ts) and the backup tidy's
 * (src/main/backup/service.ts, 07 §40.6).
 */
export interface SeveralPcsSwitches {
  /**
   * Stop at start-up before opening a data folder that a sync program
   * (OneDrive, iCloud Drive, Dropbox, Google Drive) keeps (07 §40.3), and
   * leave the stored documents in a backup folder one keeps (07 §40.6). Off
   * until P9.10.
   */
  readonly syncFolderGuard: boolean
  /** Ask first whether the practice already uses the app (07 §41). Off until P9.10. */
  readonly firstRunChoice: boolean
}

export const SEVERAL_PCS: SeveralPcsSwitches = Object.freeze({
  syncFolderGuard: false,
  firstRunChoice: false
})
