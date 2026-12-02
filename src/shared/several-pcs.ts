/**
 * The switches for using AETERNA CRM on several PCs (07 Parts D to F).
 *
 * Each stage is built and merged with its behaviour behind a switch that is
 * off, so today's behaviour is unchanged until the stage's own switch-on task
 * (with its Installer pass) turns it on. Code a switch guards takes the switch
 * as a parameter rather than reading this file, so a test covers both
 * settings; only the calls that start the guarded work pass the value here:
 * start-up's (src/main/index.ts), the backup tidy's
 * (src/main/backup/service.ts, 07 §40.6) and the setup wizard's
 * (src/renderer/src/screens/setup/SetupWizard.tsx, P6.9a, 07 §41).
 *
 * Stage 1 (block 9A) is on from P9.10: its two switches are true. Block 9D's
 * switch, `networkFolders`, stays off until P9.59; nothing passes it yet.
 */
export interface SeveralPcsSwitches {
  /**
   * Stop at start-up before opening a data folder that a sync program
   * (OneDrive, iCloud Drive, Dropbox, Google Drive) keeps (07 §40.3), and
   * leave the stored documents in a backup folder one keeps (07 §40.6). On
   * from P9.10.
   */
  readonly syncFolderGuard: boolean
  /** Ask first whether the practice already uses the app (07 §41). On from P9.10. */
  readonly firstRunChoice: boolean
  /**
   * The network folder, way 2 (block 9D, 07 Part F): a share mounted on a Mac
   * counts as a network folder (07 §56.5, src/main/app/paths.ts), and the
   * rest of 9D's rules apply to a network root. Off until P9.59 turns it on,
   * after the Installer pass with two PCs on one NAS.
   */
  readonly networkFolders: boolean
}

export const SEVERAL_PCS: SeveralPcsSwitches = Object.freeze({
  syncFolderGuard: true,
  firstRunChoice: true,
  networkFolders: false
})
