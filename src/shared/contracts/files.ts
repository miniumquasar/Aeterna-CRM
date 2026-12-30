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
import type { DocumentCategory } from '../domain/comms'
import type { CivilDate } from '../domain/dates'
import type { ClientFileSource, ClientFileState, FileKind, FileScanCause, FileTagColour, FileTagKind } from '../domain/files'
import type { ChannelSpec, ChannelTable } from '../ipc/spec'
import type { PersonRef } from './clients'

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

/** A client, as the files domain names one beside a file. */
export interface FileClient {
  id: number
  code: string
  name: string
}

/**
 * Where a client's folder stands, by its record: `not_made` until the app
 * has made it or taken one that was already there, `made` after that, and
 * `missing` once it had been made and the folders were looked through
 * without finding it.
 */
export type ClientFolderState = 'not_made' | 'made' | 'missing'

/** A client's folder in the place. */
export interface ClientFolderStatus {
  /** The folder's own name in the place. */
  name: string
  state: ClientFolderState
  /** Its path on this PC, while the place is ready here. It is for showing: nothing takes a path back from a screen. */
  path?: string
}

/** A file of a client's, as the index holds it (`client_files`). Nothing here was read from the disk for the answer. */
export interface ClientFile {
  id: number
  fileName: string
  /** The name's ending, in lower case and without its dot ('pdf'); '' for a name with none. */
  extension: string
  /** The sub-folder of the client's folder it lies in ('Accounts'); null at the top of the folder, and for a sealed file, which is in the app's store. */
  subFolder: string | null
  /** Where it lies inside the client's folder, with / between the parts ('Accounts/2026'); '' at the top, and for a sealed file. */
  folder: string
  sizeBytes: number
  /** The file's own modified time when it was last seen (an instant); null where none could be kept. */
  modifiedAt: string | null
  state: ClientFileState
  /** For a missing file: when it was first not found (an instant). */
  missingSince: string | null
  source: ClientFileSource
  note: string | null
  /** The tags it carries, by id, lowest first. The practice's list, with their names and colours, is `fileTags.list`. */
  tags: number[]
  /** Who added it through the app; null for a file that was found in the folder. */
  addedBy: PersonRef | null
  /** When the app first recorded it: when it was added, or when a scan first found it (an instant). */
  addedAt: string
  /** True when it opens in its own program; false when it is shown in its folder instead (the types stored documents open). */
  opensDirectly: boolean
  /** For a sealed file: the stored document it is. */
  documentId: number | null
  /** Its entry in `ClientFiles.sameContent`, counted from 0, when another file holds the same content; null when none does. */
  sameContent: number | null
}

/** A file that holds the same content as one of the client's, under another client the person may see. */
export interface FileElsewhere {
  id: number
  fileName: string
  /** The sub-folder of its client's folder it lies in; null at the top of the folder, and for a sealed file. */
  subFolder: string | null
  client: FileClient
}

/**
 * The files that hold one content (the same SHA-256), as far as this person
 * may be told (08 §5.4). Only files that are there count: present in a
 * folder, or sealed. A missing file's record points here when its content is
 * still filed somewhere. An empty file is no file's copy.
 */
export interface SameContent {
  /** The client's own files that hold it, by id. */
  files: number[]
  /** Files that hold it under other clients the person may see: the first ten, by their clients' codes. */
  elsewhere: FileElsewhere[]
  /** How many more of those there are than `elsewhere` names. */
  elsewhereMore: number
  /** How many files hold it under clients the person may not see: a count, and nothing else about them. */
  hidden: number
}

/** A client's files (08 §5.3): what the index holds for the client, and where its folder stands on this PC. */
export interface ClientFiles {
  /** Where the place stands on this PC. Never `off`: nothing is answered while client folders are switched off. */
  location: Exclude<FileLocationState, 'off'>
  /** The client's folder; null while it has no record yet. */
  folder: ClientFolderStatus | null
  /**
   * The sub-folders a file can go in: the ones a new folder starts with, in
   * their order and as the folder spells them, then every other sub-folder
   * the index has a file in, by name. A sub-folder made outside the app is
   * listed once a scan has found a file in it.
   */
  subFolders: string[]
  /** Every file the index holds for the client, missing and sealed ones too, in the order of their places. */
  files: ClientFile[]
  /** The contents held by more than one file; `ClientFile.sameContent` points into it. */
  sameContent: SameContent[]
  /** What this person may do beyond what anyone who sees the client may. */
  can: {
    /** Forgetting a missing file's record is a partner's. */
    forget: boolean
  }
}

/** What the Files list across clients can be put in order by: its columns. */
export const FILE_SEARCH_SORT_KEYS = ['name', 'client', 'folder', 'size', 'modified', 'added'] as const
export type FileSearchSortKey = (typeof FILE_SEARCH_SORT_KEYS)[number]

export interface FileSearchSort {
  by: FileSearchSortKey
  dir: 'asc' | 'desc'
}

/** How many files one page of a search holds. */
export const FILE_SEARCH_PAGE_SIZE = 50

/** The most tags one search may name. */
export const MOST_SEARCH_TAGS = 20

/** What the Files list across clients asks for (08 §5.3). Every part is optional, and all of them hold together. */
export interface FileSearchQuery {
  /** Words that must all be in the file's name or its note. */
  text?: string | null
  /** Tags the file must carry, every one. A tag that has tags under it is carried by a file that carries any of those. */
  tagIds?: number[] | null
  /** Kinds of file, by the name's ending: a file of any one of them. */
  kinds?: FileKind[] | null
  /** The first UK day the file was last changed on. A file with no such date kept (a document stored sealed) goes by the day its record was made. */
  from?: CivilDate | null
  /** The last such day. */
  to?: CivilDate | null
  /** In the folder, sealed, missing: a file in any one of these. */
  states?: ClientFileState[] | null
  /** One client's files only. */
  clientId?: number | null
  /** By name, A to Z, where none is given. */
  sort?: FileSearchSort | null
  /** From 1. Asked for a page past the last, the last is answered. */
  page?: number | null
}

/** A file a search found: as a client's list gives one, with whose it is. Which other files hold its content is the client's own list's to say. */
export interface FoundFile extends Omit<ClientFile, 'sameContent'> {
  client: FileClient
}

/** One page of the files a search found (`FILE_SEARCH_PAGE_SIZE` to a page). */
export interface FileSearchPage {
  rows: FoundFile[]
  /** How many files match, among the clients the person may see. */
  total: number
  page: number
  pageSize: number
  pages: number
  /** The order that was used. */
  sort: FileSearchSort
}

/** A file that was not added, and why, in words. The name is the file's own, never its path. */
export interface FileSkipped {
  name: string
  reason: string
}

/** Where an added file's content was already filed before it (08 §5.4), as far as this person may be told. */
export interface AlreadyFiled {
  /** The client's other files that hold it: the first ten, in the order of their places. */
  here: Array<{ id: number; fileName: string; subFolder: string | null }>
  /** How many more of the client's files hold it than `here` names. */
  hereMore: number
  /** Files that hold it under other clients the person may see: the first ten, by their clients' codes. */
  elsewhere: FileElsewhere[]
  /** How many more of those there are than `elsewhere` names. */
  elsewhereMore: number
  /** How many files hold it under clients the person may not see: a count, and nothing else about them. */
  hidden: number
}

/** A file that was added to a client's folder. */
export interface AddedFile {
  id: number
  /** The name it was given: its own, or with a number when the folder already had that name ('Letter (2).pdf'). */
  fileName: string
  /** The sub-folder it went in, as the folder spells it; null for a file added sealed, which lies in the encrypted store and in no folder. */
  subFolder: string | null
  sizeBytes: number
  /** Where the same content was already filed; null when it was filed nowhere. Files added together are not each other's. */
  already: AlreadyFiled | null
}

/** What adding files to a client's folder came to. */
export interface AddFilesResult {
  added: AddedFile[]
  skipped: FileSkipped[]
  /** True when the person closed the file dialog without choosing anything. */
  cancelled: boolean
}

/** A file's record after its name, its note or both were changed. */
export interface UpdatedFile {
  id: number
  /** The name it now has: as typed, or with the file's own ending added. */
  fileName: string
  note: string | null
}

/** A file that was moved. */
export interface MovedFile {
  id: number
  /** Its name where it now is: its own, or with a number when that was taken there. */
  fileName: string
  subFolder: string
  /** The client whose folder it is now in. */
  clientId: number
}

/** A file that was not moved, and why, in words. */
export interface FileNotMoved {
  id: number
  name: string
  reason: string
}

/** What a move came to. */
export interface MoveFilesResult {
  moved: MovedFile[]
  notMoved: FileNotMoved[]
}

/** What a change of tags on files did. A tag that was already on a file, or not on it, counts for nothing. */
export interface FilesTagged {
  /** How many files it was asked of. */
  files: number
  /** How many times a tag was put on a file. */
  put: number
  /** How many times a tag was taken off a file. */
  takenOff: number
}

/** A file that was sealed: moved from the client's folder into the encrypted store (08 §5.5). */
export interface SealedFile {
  id: number
  /** The name its stored document has: the file's own, or with a number when the client's documents already had that name. */
  fileName: string
  /** The stored document it became. */
  documentId: number
  /** Said only when the plain copy could not be taken out of the folder after all: what is still there, by its name, and what to do. */
  warning?: string
}

/** A file that was not sealed, and why, in words. It is where it was. */
export interface FileNotSealed {
  id: number
  name: string
  reason: string
}

/** What sealing came to. */
export interface SealFilesResult {
  sealed: SealedFile[]
  notSealed: FileNotSealed[]
}

/** A file that was unsealed: a plain file in the client's folder again. */
export interface UnsealedFile {
  id: number
  /** Its name in the folder: its document's, or with a number when that was taken there. */
  fileName: string
  subFolder: string
}

/** A file that was not unsealed, and why, in words. A sealed one is still sealed. */
export interface FileNotUnsealed {
  id: number
  name: string
  reason: string
}

/** What unsealing came to. */
export interface UnsealFilesResult {
  unsealed: UnsealedFile[]
  notUnsealed: FileNotUnsealed[]
}

/** What opening a file came to. */
export interface OpenFileResult {
  /** True when the file was shown in its folder instead of opened: its type is not one the app opens, or it is a Mac alias. */
  shownInFolder: boolean
}

/** A file in an enquiry's folder (block 11C): what a client's file is, less what comes with the client (tags, a note, sealing, which other files hold the same). */
export type EnquiryFile = Omit<ClientFile, 'note' | 'tags' | 'documentId' | 'sameContent'>

/** An enquiry's files, by where they lie and by name. */
export interface EnquiryFiles {
  /** Where the client-folders place stands on this PC: the files are listed whatever it is, and reached only when it is `ready`. */
  location: FileLocationState
  /** The folder's own name under `Enquiries`; null when the enquiry has none (it is a client now). */
  folderName: string | null
  files: EnquiryFile[]
}

/** What adding files to an enquiry's folder came to. */
export interface EnquiryFilesAdded {
  added: Array<Omit<AddedFile, 'already'>>
  skipped: FileSkipped[]
  /** True when the person closed the file dialog without choosing. */
  cancelled: boolean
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
  /**
   * A client's files (08 §5.3): what the index holds for the client, and
   * where its folder stands on this PC. For anyone who may see the client.
   * It reads the place's marker, to say where the place stands, and nothing
   * else on the disk: the list is what the last scan found.
   */
  'files.list': ChannelSpec<{ clientId: number }, ClientFiles>
  /**
   * Every client's files, searched (08 §5.3): one page of fifty of the
   * files that match, each with its client, and how many match in all. A
   * member of staff's answer holds their own clients' files and no others,
   * in the count as in the rows. Nothing has to be sent: with no search it
   * answers the first page of every file. It reads the index and no disk.
   */
  'files.search': ChannelSpec<FileSearchQuery | void, FileSearchPage>
  /**
   * Adds files to a client's folder (08 §5.4). The person chooses them in
   * the file dialog the main process shows, and each is copied into the
   * sub-folder named, or into General. A screen never sends a path: a
   * request that carries `paths` is refused before the dialog is shown, and
   * so is everything else that would refuse the request. `cancelled` is true
   * when the dialog was closed with nothing chosen. For anyone who may see
   * the client.
   *
   * With `sealAs`, a document category, the files are added sealed from the
   * start (08 §5.5): each is encrypted straight into the app's own store
   * and listed as a sealed file, and no plain copy is written to the
   * client's folder at any moment, so no place has to be ready on this PC.
   * `sealAs: 'identity'` is how an identity document is added. It goes with
   * no `subFolder`: a sealed file lies in none.
   */
  'files.add': ChannelSpec<{ clientId: number; subFolder?: string | null; sealAs?: DocumentCategory | null }, AddFilesResult>
  /**
   * Adds what the clipboard holds, as `files.add` adds a chosen file (08
   * §5.4): a file copied in File Explorer or Finder, or a picture, which is
   * saved as "Pasted picture 2026-12-25 1432.png". The main process reads
   * the clipboard itself, once everything that would refuse the request is
   * settled; a request that carries `paths` is refused. With nothing there
   * that can be filed it answers `invalid` beside `clipboard`. One file is
   * pasted at a time. For anyone who may see the client.
   */
  'files.paste': ChannelSpec<{ clientId: number; subFolder?: string | null; sealAs?: DocumentCategory | null }, AddFilesResult>
  /**
   * Adds files dropped on a screen, as `files.add` adds chosen ones (08
   * §5.4). The one channel that takes paths, and the bridge alone may call
   * it (P11.61a): it reads each path from the `File` the person dropped, so
   * a page can hand on files and never a path of its own making. Between 1
   * and 500 whole paths; each is then checked as a chosen file is, so a
   * folder, a link or a file of the app's own is skipped with why. For
   * anyone who may see the client.
   */
  'files.addDropped': ChannelSpec<{ clientId: number; subFolder?: string | null; sealAs?: DocumentCategory | null; paths: string[] }, AddFilesResult>
  /**
   * Opens a file in its own program, where it is, so what the person changes
   * is kept. A file of a type the app doesn't open (anything that could be
   * software) is shown in its folder instead, and so is a Mac alias. A
   * sealed file opens as a read-only copy, as a stored document does. The
   * file is named by its record, never by a path.
   */
  'files.open': ChannelSpec<{ id: number }, OpenFileResult>
  /** Shows a file selected in its folder, in File Explorer or Finder. */
  'files.show': ChannelSpec<{ id: number }, void>
  /** Opens a client's folder, or one of its sub-folders by name, in File Explorer or Finder. */
  'files.openFolder': ChannelSpec<{ clientId: number; subFolder?: string | null }, void>
  /**
   * Makes a client's folder when a person asks: one that was never made, or
   * one that was made and has gone. A folder that is there after all, under
   * the record's name or as the one folder that starts with the client's
   * code, is taken and nothing is made. Answers where the folder then
   * stands. For anyone who may see the client.
   */
  'files.makeFolder': ChannelSpec<{ clientId: number }, ClientFolderStatus>
  /**
   * Renames a file where it is, changes its note, or both. The name is used
   * as typed or refused beside its field; the file keeps its ending, or takes
   * the ending of a type the app opens. A missing file's note can be changed
   * and its name can't. A sealed file is renamed by the documents store.
   */
  'files.update': ChannelSpec<{ id: number; values: { fileName?: string; note?: string | null } }, UpdatedFile>
  /**
   * Moves files into a sub-folder of their own client's folder, or of
   * another client's whom the person may also see: at most 500 at a time. A
   * request that names a file or a client the person may not see is refused
   * as a whole. A name taken where a file goes gets a number; a file that
   * can't be moved is listed with why, and the rest carry on.
   */
  'files.move': ChannelSpec<{ ids: number[]; subFolder: string; clientId?: number | null }, MoveFilesResult>
  /**
   * Puts tags on files and takes tags off them, in one go: at most 500
   * files, present, missing or sealed alike. `taxYears` names tax years
   * ('2026-27') to put on as well; each is turned into its tag, which is made
   * if the list has none for that year yet. All of it is done or none of it:
   * a file of a client the person may not see, an unknown file or tag, or a
   * tag that is a heading refuses the whole request.
   */
  'files.tag': ChannelSpec<{ ids: number[]; add?: number[] | null; remove?: number[] | null; taxYears?: string[] | null }, FilesTagged>
  /**
   * Forgets the record of a file that has gone: for partners, and only a
   * missing file's. The tags it carried go with it, and the record as it was
   * is kept on the client's history. Nothing on the disk is touched: the app
   * deletes no file from a client's folder.
   */
  'files.forget': ChannelSpec<{ id: number }, void>
  /**
   * Seals files (08 §5.5): each is encrypted into the app's own store as a
   * document, and its plain file is taken out of the client's folder; at
   * most 200 at a time. A sealed file opens only through the app, as a
   * read-only copy. Each is stored under `category`, or, when none is
   * named, under the category of the sub-folder it is in. A request that
   * names a file of a client the person may not see is refused as a whole.
   * A file that can't be sealed is listed with why, and is where it was.
   * For anyone who may see the client.
   */
  'files.seal': ChannelSpec<{ ids: number[]; category?: DocumentCategory | null }, SealFilesResult>
  /**
   * Unseals files, for managers and partners: each is put back in the
   * sub-folder named of its client's folder as a plain file, which anyone
   * who can open the folder can read, and its stored document is removed;
   * at most 200 at a time. An identity document stays sealed unless
   * `confirmIdentity` is true. A file that can't be unsealed is listed with
   * why, and is still sealed.
   */
  'files.unseal': ChannelSpec<{ ids: number[]; subFolder: string; confirmIdentity?: boolean | null }, UnsealFilesResult>

  // The files in an enquiry's folder (block 11C): for whoever may work on the enquiry, and `unavailable` while either switch is off.
  'enquiryFiles.list': ChannelSpec<{ enquiryId: number }, EnquiryFiles>
  /** Copies files chosen in the dialog the main process shows into the folder's General, or the sub-folder named. */
  'enquiryFiles.add': ChannelSpec<{ enquiryId: number; subFolder?: string | null }, EnquiryFilesAdded>
  /** Files what the clipboard holds: one file, or a picture. */
  'enquiryFiles.paste': ChannelSpec<{ enquiryId: number; subFolder?: string | null }, EnquiryFilesAdded>
  /** Files dropped on the enquiry's screen. The bridge alone sends it, with the paths it read from the files (BRIDGE_ONLY, src/shared/ipc/bridge.ts). */
  'enquiryFiles.addDropped': ChannelSpec<{ enquiryId: number; subFolder?: string | null; paths: string[] }, EnquiryFilesAdded>
  /** Opens a file in its own program, or shows it in its folder when its type is not one the app opens. */
  'enquiryFiles.open': ChannelSpec<{ id: number }, OpenFileResult>
  'enquiryFiles.show': ChannelSpec<{ id: number }, void>
  /** Opens the enquiry's folder in File Explorer or Finder, made first if it isn't there. */
  'enquiryFiles.openFolder': ChannelSpec<{ enquiryId: number }, void>
}

export const filesChannels = {
  'fileLocation.get': { kind: 'read' },
  'fileLocation.choose': { kind: 'write' },
  'fileLocation.connect': { kind: 'write' },
  'fileLocation.open': { kind: 'read' },
  'files.scanNow': { kind: 'write', allowWhenReadOnly: true, audited: false },
  'fileTags.list': { kind: 'read' },
  'fileTags.save': { kind: 'write' },
  'fileTags.remove': { kind: 'write' },
  'files.list': { kind: 'read' },
  'files.search': { kind: 'read' },
  'files.add': { kind: 'write' },
  'files.paste': { kind: 'write' },
  'files.addDropped': { kind: 'write' },
  'files.open': { kind: 'read' },
  'files.show': { kind: 'read' },
  'files.openFolder': { kind: 'read' },
  'files.makeFolder': { kind: 'write' },
  'files.update': { kind: 'write' },
  'files.move': { kind: 'write' },
  'files.tag': { kind: 'write' },
  'files.forget': { kind: 'write' },
  'files.seal': { kind: 'write' },
  'files.unseal': { kind: 'write' },
  'enquiryFiles.list': { kind: 'read' },
  'enquiryFiles.add': { kind: 'write' },
  'enquiryFiles.paste': { kind: 'write' },
  'enquiryFiles.addDropped': { kind: 'write' },
  'enquiryFiles.open': { kind: 'read' },
  'enquiryFiles.show': { kind: 'read' },
  'enquiryFiles.openFolder': { kind: 'read' }
} as const satisfies ChannelTable<FilesContract>
