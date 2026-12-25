/**
 * IPC handlers for the files domain: the place the practice's client folders
 * are kept, each client's folder and its files, and the tags on them (block
 * 11B, docs/08_Client_Files_Messages_Onboarding.md §5). The rules live in
 * src/main/files/.
 *
 * Every handler here starts with requireClientFolders(), so while the
 * `clientFolders` switch is off the domain answers `unavailable` and looks at
 * nothing; its jobs, listeners and kept-record checks are registered only
 * with the switch on. The handlers arrive task by task (docs/06_Plan.md,
 * block 11B): there are none yet.
 */

export function registerFilesHandlers(): void {
  // No channel yet: P11.8aa handles the first.
}
