/**
 * The switches for client files, messages and onboarding (Phase 11,
 * docs/08_Client_Files_Messages_Onboarding.md; OD-146).
 *
 * Each stage is built and merged with its behaviour behind a switch that is
 * off, so today's behaviour is unchanged until the stage's own switch-on task
 * (with its Installer pass on real PCs) turns it on, as the several-PCs
 * switches are (src/shared/several-pcs.ts). Code a switch guards takes the
 * switch as a parameter rather than reading this file, so a test covers both
 * settings; only the calls that start guarded work read the constant.
 *
 * Block 11B's switch, `clientFolders`, stays off until P11.71. Nothing reads
 * it yet. Each later block adds its own switch here.
 */
export interface FilesAndMessagesSwitches {
  /**
   * Client folders and tags (block 11B, 08 §5; OD-147): one plain folder for
   * each client in a place the practice chooses, the index of its files and
   * its scans, tags, the Files tab and the Files list, the sealed store for
   * identity documents, and backups that hold the folders. Off until P11.71
   * turns it on, after the Installer pass on a real Windows PC and a real Mac.
   */
  readonly clientFolders: boolean
}

export const FILES_AND_MESSAGES: FilesAndMessagesSwitches = Object.freeze({
  clientFolders: false
})
