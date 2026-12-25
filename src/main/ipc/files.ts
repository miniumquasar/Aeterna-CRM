/**
 * IPC handlers for the files domain: the place the practice's client folders
 * are kept, each client's folder and its files, and the tags on them (block
 * 11B, docs/08_Client_Files_Messages_Onboarding.md §5). The rules live in
 * src/main/files/.
 *
 * Every handler but `fileLocation.get` starts with requireClientFolders(),
 * so while the `clientFolders` switch is off the domain answers
 * `unavailable` and looks at nothing; `fileLocation.get` says `off` in its
 * answer instead, so a screen can say so in words. The domain's jobs,
 * listeners and kept-record checks are registered only with the switch on.
 * The handlers arrive task by task (docs/06_Plan.md, block 11B).
 */
import type { FileLocation } from '@shared/contracts/files'
import { filesSwitches } from '../files/switch'
import { handle } from './registry'

export function registerFilesHandlers(): void {
  // ── The client-folders place ──────────────────────────────────────────────
  handle('fileLocation.get', (_req, ctx): FileLocation => {
    ctx.requireActor()
    return { state: filesSwitches().clientFolders ? 'unset' : 'off' }
  })
}
