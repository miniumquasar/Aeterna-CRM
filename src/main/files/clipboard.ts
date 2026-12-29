/**
 * What the clipboard holds that can be filed (block 11B; 08 §5.4;
 * docs/04_TRD.md §5.8). Owned by the files domain.
 *
 * Paste adds a file without a path ever coming from a screen: the main
 * process reads the clipboard itself. readClipboardForFiling() gives the
 * first of these the clipboard holds:
 *   - on Windows, a file copied in File Explorer: the clipboard's
 *     `FileNameW`, which names one file however many were copied;
 *   - on a Mac, a file copied in Finder: its `public.file-url`. Finder may
 *     give the file by its number on the disk ('/.file/id=…') instead of by
 *     its path; the system is then asked for the path;
 *   - a picture, as a PNG;
 *   - or null: text, or nothing that can be filed.
 * A copied file comes before a picture because Finder puts the file's icon
 * on the clipboard beside its address. A clipboard that holds a file's
 * format which names no usable file gives nothing, never that icon.
 *
 * The two parsers are pure. Electron's clipboard is behind a seam, loaded
 * only when a call needs it; tests install a stand-in with
 * setFilingClipboard().
 *
 * A picture has no file to copy from, so withPastedPicture() writes its
 * bytes to a file of its own name ('Pasted picture 2026-12-25 1432.png',
 * the time in the UK) in a folder of this account's alone, in the system's
 * temporary folder; hands that file to whatever adds it; and removes the
 * folder whether or not the add went through. A folder left by a run that
 * stopped half-way is removed the next time a picture is pasted.
 */
import { mkdtemp, readdir, realpath, rm, stat, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { londonDateTime } from '@shared/domain/dates'

/** What can be filed from the clipboard: a file where it is, or a picture's bytes. */
export type ClipboardForFiling = { kind: 'file'; path: string } | { kind: 'picture'; png: Buffer }

/** What this module needs of the clipboard and of the disk. */
export interface FilingClipboard {
  /** The bytes the clipboard holds in a format; none when it holds nothing in it. */
  buffer(format: string): Promise<Buffer>
  /** The picture the clipboard holds, as a PNG; no bytes when it holds none. */
  png(): Promise<Buffer>
  /** The path of a file the system names by its number. */
  realPath(path: string): Promise<string>
}

/** The format File Explorer names one copied file in: its path in UTF-16, ended by a null. */
export const WINDOWS_FILE_FORMAT = 'FileNameW'
/** The format Finder names one copied file in: a file:// address. */
export const MAC_FILE_FORMAT = 'public.file-url'
/** Where a Mac keeps the files it names by number. */
const BY_NUMBER = '/.file/'

const electronClipboard: FilingClipboard = {
  async buffer(format) {
    const { clipboard } = await import('electron')
    return clipboard.readBuffer(format)
  },
  async png() {
    const { clipboard } = await import('electron')
    const image = clipboard.readImage()
    return image.isEmpty() ? Buffer.alloc(0) : image.toPNG()
  },
  realPath: (path) => realpath(path)
}

let current: FilingClipboard = electronClipboard

/** Installs a stand-in for the clipboard (tests); null puts Electron's back. */
export function setFilingClipboard(next: FilingClipboard | null): void {
  current = next ?? electronClipboard
}

/** Whether a text holds a character no file's path has: a null, a tab, the end of a line. */
const hasControl = (text: string): boolean => Array.from(text).some((ch) => ch.charCodeAt(0) < 32)

/** A whole Windows path: a drive's ('C:\…') or a share's ('\\server\share\…'), with something after it. */
const WHOLE_WINDOWS_PATH = /^(?:[A-Za-z]:[\\/]|\\\\[^\\/]+[\\/][^\\/]+[\\/])./

/**
 * The file a `FileNameW` buffer names: UTF-16, read up to its first null.
 * Null when it names nothing, or what it names is not a whole path.
 */
export function fileNameFromClipboard(bytes: Buffer): string | null {
  const text = bytes.subarray(0, bytes.length - (bytes.length % 2)).toString('utf16le')
  const end = text.indexOf('\0')
  const name = end === -1 ? text : text.slice(0, end)
  return WHOLE_WINDOWS_PATH.test(name) && !hasControl(name) ? name : null
}

/**
 * The file a `public.file-url` names: the path of a file:// address on this
 * computer, its escapes read. Null for anything else: another kind of
 * address, another computer's, one whose escapes can't be read, or the top
 * of the disk.
 */
export function pathFromFileUrl(text: string): string | null {
  const address = text.split(/[\r\n\0]/, 1)[0].trim()
  if (!/^file:\/\//i.test(address)) return null
  try {
    const path = fileURLToPath(address, { windows: false })
    return path.length > 1 && !hasControl(path) ? path : null
  } catch {
    return null
  }
}

/** What the clipboard holds in a format; a read that fails holds nothing. */
const held = (read: Promise<Buffer>): Promise<Buffer> => read.catch(() => Buffer.alloc(0))

/** The file the clipboard's own format for one names on this kind of computer, null when it names none, or undefined when the clipboard holds no such format. */
async function copiedFile(platform: NodeJS.Platform): Promise<string | null | undefined> {
  if (platform === 'win32') {
    const bytes = await held(current.buffer(WINDOWS_FILE_FORMAT))
    return bytes.length === 0 ? undefined : fileNameFromClipboard(bytes)
  }
  if (platform !== 'darwin') return undefined
  const bytes = await held(current.buffer(MAC_FILE_FORMAT))
  if (bytes.length === 0) return undefined
  const named = pathFromFileUrl(bytes.toString('utf8'))
  if (named === null || !named.startsWith(BY_NUMBER)) return named
  // Named by its number: the system says where the file is.
  const path = await current.realPath(named).catch(() => null)
  return path !== null && path.startsWith('/') && !path.startsWith(BY_NUMBER) ? path : null
}

/** What the clipboard holds that can be filed: a copied file, else a picture, else null. */
export async function readClipboardForFiling(platform: NodeJS.Platform = process.platform): Promise<ClipboardForFiling | null> {
  const path = await copiedFile(platform)
  if (path !== undefined) return path === null ? null : { kind: 'file', path }
  const png = await held(current.png())
  return png.length > 0 ? { kind: 'picture', png } : null
}

// ── A pasted picture ────────────────────────────────────────────────────────

const two = (n: number): string => String(n).padStart(2, '0')

/** The name a pasted picture is filed under: when it was pasted, to the minute, in the UK. */
export function pastedPictureName(now: Date): string {
  const at = londonDateTime(now)
  return `Pasted picture ${at.date} ${two(at.hour)}${two(at.minute)}.png`
}

/** What the folder a pasted picture waits in is called, before its random ending. */
export const PASTED_PREFIX = 'aeterna-pasted-'
/** How old such a folder is before it is taken for one a stopped run left: no add takes this long. */
export const PASTED_LEFT_AFTER_MS = 30 * 60_000

/** Removes the folders an earlier run left behind. Never throws. */
async function removeLeftPictures(root: string, nowMs: number): Promise<void> {
  const names = await readdir(root).catch(() => [] as string[])
  for (const name of names) {
    if (!name.startsWith(PASTED_PREFIX)) continue
    const dir = join(root, name)
    const madeAt = await stat(dir).then((s) => s.mtimeMs, () => null)
    if (madeAt !== null && nowMs - madeAt >= PASTED_LEFT_AFTER_MS) await rm(dir, { recursive: true, force: true }).catch(() => undefined)
  }
}

/**
 * Writes a pasted picture to a file of the name given, in a new folder only
 * this account can read, hands the file's path to `use`, and removes the
 * folder when `use` has ended, whether it added the file or threw.
 */
export async function withPastedPicture<T>(png: Buffer, name: string, use: (path: string) => Promise<T>, root: string = tmpdir(), nowMs: number = Date.now()): Promise<T> {
  await removeLeftPictures(root, nowMs)
  const dir = await mkdtemp(join(root, PASTED_PREFIX))
  try {
    const path = join(dir, name)
    await writeFile(path, png, { flag: 'wx', mode: 0o600 })
    return await use(path)
  } finally {
    await rm(dir, { recursive: true, force: true }).catch(() => undefined)
  }
}
