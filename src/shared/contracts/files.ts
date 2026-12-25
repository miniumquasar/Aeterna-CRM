/**
 * Client files: the place the practice's client folders are kept, each
 * client's folder and the files in it, and the tags on them (block 11B,
 * docs/08_Client_Files_Messages_Onboarding.md §5; OD-147). Owned by the
 * files domain.
 *
 * Everyday files are plain files in a folder for each client, in a place the
 * practice chooses, which Finder and File Explorer can use; the app keeps an
 * index of them and never moves or rewrites one by itself. Identity
 * documents, and any file a person seals, stay encrypted in the app's own
 * store (the comms domain's documents). A screen never sends a file path: it
 * names a client or a file by its record.
 *
 * Every channel here answers `unavailable` while the `clientFolders` switch
 * is off (src/shared/files-and-messages.ts), except `fileLocation.get`, which
 * says so in its answer. The channels arrive task by task (docs/06_Plan.md,
 * block 11B); this file starts with the first.
 */
import type { ChannelSpec, ChannelTable } from '../ipc/spec'

/**
 * What this PC knows about the client-folders place:
 *
 *   off     client folders are switched off in this version
 *   unset   no place has been chosen for the practice yet
 *
 * P11.14 adds the states of a place that has been chosen.
 */
export type FileLocationState = 'off' | 'unset'

export interface FileLocation {
  state: FileLocationState
}

export interface FilesContract {
  /** Whether client folders can be used on this PC. */
  'fileLocation.get': ChannelSpec<void, FileLocation>
}

export const filesChannels = {
  'fileLocation.get': { kind: 'read' }
} as const satisfies ChannelTable<FilesContract>
