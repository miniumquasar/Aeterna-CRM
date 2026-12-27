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
import type { FileScanCause, FileTagColour, FileTagKind } from '../domain/files'
import type { ChannelSpec, ChannelTable } from '../ipc/spec'

/**
 * Where the client-folders place stands on this PC (08 §5.1):
 *
 *   off          client folders are switched off in this version
 *   unset        no place has been chosen for the practice yet
 *   unconnected  one has, but this PC has no path to it
 *   unreachable  this PC's path can't be read: an unplugged drive, a share
 *                that is down, a folder that has gone
 *   mismatch     a folder is there, but it is not the practice's place
 *   ready        the folder is there and it is the practice's place
 */
export type FileLocationState = 'off' | 'unset' | 'unconnected' | 'unreachable' | 'mismatch' | 'ready'

/** Why a folder that is there is not the practice's place: its marker is missing, damaged, a newer version's, or another practice's. */
export type FileLocationMismatch = 'no_marker' | 'damaged_marker' | 'newer_marker' | 'other_practice'

/** One scan of the client folders, as its record holds it (`file_scans`). It names no client, file or path. */
export interface FileScanSummary {
  cause: FileScanCause
  /** Instants. `finishedAt` is null while it runs, and for a run that was cut short. */
  startedAt: string
  finishedAt: string | null
  /** False when files were left for the next run. */
  complete: boolean
  folders: number
  files: number
  added: number
  changed: number
  moved: number
  missing: number
  back: number
  leftOver: number
  /** Why it stopped, in words, when it did. */
  problem: string | null
}

/**
 * What this PC knows about the client-folders place. A member of staff is
 * told the state and nothing more; a manager or a partner is told the rest.
 * The path is this PC's own, kept in this PC's folder and never in the
 * database.
 */
export interface FileLocation {
  state: FileLocationState
  /** When the place was chosen (an instant). */
  chosenAt?: string
  /** This PC's path to the place, when it has one. */
  path?: string
  /** For `mismatch`: why the folder there is not the practice's place. */
  mismatch?: FileLocationMismatch
  /** For `unconnected`: this PC's own note of the path was written by a newer version of the app. */
  newerFile?: boolean
  /** The last scan of the folders, or null when there has been none. */
  lastScan?: FileScanSummary | null
}

/**
 * The folder the person chose needs their word before it is taken: it has
 * things in it and no marker of this practice, and they are asked whether
 * those are this practice's own client folders. Nothing has been written. The
 * folder is named by a token, never by its path: the main process keeps the
 * folder it showed for half an hour, for this person and this step, and
 * takes the token once.
 */
export interface FileLocationToConfirm {
  confirm: 'own'
  token: string
  /** The question, in the main process's words. */
  message: string
}

/** Choosing the place. The folder comes from the dialog the main process shows, never from a screen. */
export interface ChooseFileLocationInput {
  /**
   * The token of a `confirm` answer: the person has confirmed that what the
   * folder already holds is this practice's own client folders. The folder
   * dialog is not shown again; the folder is checked again.
   */
  token?: string
}

/** Pointing this PC at the place the practice already has. The folder comes from the dialog the main process shows, never from a screen. */
export interface ConnectFileLocationInput {
  /**
   * The token of a `confirm` answer: a partner has confirmed that the folder
   * holds this practice's own client folders although it has lost its marker
   * (a marker is a small file a person can leave behind when copying the
   * folders to a new drive). The marker is then written again. Without a
   * token, only a folder that carries the practice's marker is taken.
   */
  token?: string
}

/** A tag of the practice's list for files (`file_tags`): one list, the same for every client (08 §5.3). */
export interface FileTagSummary {
  id: number
  name: string
  /** One of the design system's six tones. A tag is drawn with its name, never told by its colour alone. */
  colour: FileTagColour
  /** Anything but `custom` is ready-made: it keeps its name and its place, and only its colour changes. */
  kind: FileTagKind
  /** The tag it sits under, or null at the top of the list. */
  parentId: number | null
}

/** A tag as the list gives it, with the tags under it in the order they are shown. */
export interface FileTag extends FileTagSummary {
  /** True for Category, Tax year and Source themselves: a heading for the tags under it, never put on a file. */
  heading: boolean
  /** How many files carry it, among the files of the clients the person may see. */
  files: number
  children: FileTag[]
}

/**
 * Adding a tag (no `id`: a name is needed) or changing one (what is left out
 * stays as it is). A tag sits at most three levels deep, and never under
 * itself or under a tag of its own.
 */
export interface SaveFileTagInput {
  id?: number
  /** 1 to 60 characters, and no other tag under the same parent has it, however its letters are written. */
  name?: string
  colour?: FileTagColour
  /** The tag to put it under; null for the top of the list. */
  parentId?: number | null
}

/** A tag removed from the practice's list. No file is touched. */
export interface FileTagRemoved {
  removed: true
  /** How many files it was taken off. */
  files: number
}

export interface FilesContract {
  /** Where the client-folders place stands on this PC. Answers `off` while client folders are switched off. */
  'fileLocation.get': ChannelSpec<void, FileLocation>
  /**
   * A partner chooses where the practice's client folders are kept, once
   * (08 §5.1). Shows the folder dialog; null when the person cancelled it. A
   * folder that already has things in it is answered with a question
   * (`confirm`), and taken when the call is made again with its token.
   */
  'fileLocation.choose': ChannelSpec<ChooseFileLocationInput | void, FileLocation | FileLocationToConfirm | null>
  /**
   * A manager or a partner points this PC at the place the practice already
   * has: a second PC, or the first after the folder was moved (08 §5.1).
   * Shows the folder dialog; null when the person cancelled it. A folder with
   * things in it and no marker of this practice is answered with a question
   * (`confirm`) for a partner, and taken when the call is made again with its
   * token; a manager is refused it, in words that say a partner can confirm.
   */
  'fileLocation.connect': ChannelSpec<ConnectFileLocationInput | void, FileLocation | FileLocationToConfirm | null>
  /** Opens the place's own folder in File Explorer or Finder, for a manager or a partner, when this PC is connected to it. Takes no path. */
  'fileLocation.open': ChannelSpec<void, { opened: true }>
  /**
   * Scan now (08 §5.2): anyone signed in has the client folders scanned from
   * this PC, reading files' content for up to ten minutes, and is answered
   * with the run as its record holds it: counts, whether it finished, and a
   * problem in words. It names no client, no file and no path. Refused, in
   * words that say what to do, while the place is not ready on this PC. What
   * a scan finds is an observation of the disk and is not audited (OD-147).
   * It changes no client's record, so it stays open while the app is
   * read-only, as the scan's jobs run then (01_PRD.md §6.3; P11.28a).
   */
  'files.scanNow': ChannelSpec<void, FileScanSummary>
  /**
   * The practice's tags for files, as a tree (08 §5.3). The list is the same
   * for everyone signed in and names no client. Each tag comes with how many
   * files carry it, and that count is of the files of the clients the person
   * may see: a member of staff's are their own clients' alone.
   */
  'fileTags.list': ChannelSpec<void, FileTag[]>
  /**
   * Adds a tag to the practice's list (no `id`) or changes one: its name,
   * its colour, the tag it sits under (08 §5.3). Anyone signed in may. What
   * a request leaves out stays as it is. A ready-made tag keeps its name and
   * its place: only its colour changes. It names no client and no file.
   */
  'fileTags.save': ChannelSpec<SaveFileTagInput, FileTagSummary>
  /**
   * A manager or a partner removes one of the practice's own tags from the
   * list, and with it the tag from every file that carried it: the answer
   * says how many. No file is touched. A ready-made tag, and a tag with tags
   * under it, stay.
   */
  'fileTags.remove': ChannelSpec<{ id: number }, FileTagRemoved>
}

export const filesChannels = {
  'fileLocation.get': { kind: 'read' },
  'fileLocation.choose': { kind: 'write' },
  'fileLocation.connect': { kind: 'write' },
  'fileLocation.open': { kind: 'read' },
  'files.scanNow': { kind: 'write', allowWhenReadOnly: true, audited: false },
  'fileTags.list': { kind: 'read' },
  'fileTags.save': { kind: 'write' },
  'fileTags.remove': { kind: 'write' }
} as const satisfies ChannelTable<FilesContract>
