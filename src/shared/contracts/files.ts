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
 * is off (src/shared/files-and-messages.ts). The channels arrive task by task
 * (docs/06_Plan.md, block 11B); this file starts with none, and P11.8aa adds
 * the first.
 */
import type { ChannelTable } from '../ipc/spec'

/** The files domain's channels: none yet. */
export type FilesContract = Record<never, never>

export const filesChannels = {} as const satisfies ChannelTable<FilesContract>
