/**
 * How client folders and their sub-folders are named (block 11B; 08 §5.1).
 *
 * Each client has one folder in the client-folders place, named by code and
 * name: 'CL0042 Harbour Bakery Ltd'. The name is made safe as a stored
 * document's is (safeFileName, src/main/records/comms/documents.ts): no
 * character Windows or macOS refuses, no reserved device name, no trailing
 * dot or space, and no slash, so it is always one part of a path. The app
 * recognises a folder by the code at the start of its name, whatever follows
 * it, so a folder a person renamed 'CL0042 Harbour (old name)' is still that
 * client's, and a client's later change of name never renames its folder.
 *
 * A new folder starts with sub-folders that match the document categories
 * (DOCUMENT_CATEGORIES), without Identity: an identity document belongs in
 * the sealed store, never in the open (08 §5.5). `Incoming` holds what the
 * hourly check saves (blocks 11D and 11F).
 *
 * Pure: nothing here touches the disk. Owned by the files domain.
 */
import type { DocumentCategory } from '@shared/domain/comms'
import { safeFileName } from '../records/comms/documents'

/** The longest name the app gives a client folder, in characters. */
export const MAX_FOLDER_NAME = 120

/** The characters Windows refuses in a name; each of them, and each control character, becomes _, as safeFileName makes them. */
const REFUSED = '<>:"/\\|?*'

/** A code or a name as it stands in a folder's name: one line, composed, with nothing a folder's name can't hold. */
function part(text: string): string {
  const oneLine = String(text ?? '')
    .normalize('NFC')
    .replace(/\s+/g, ' ')
  return Array.from(oneLine, (ch) => (ch.charCodeAt(0) < 32 || REFUSED.includes(ch) ? '_' : ch))
    .join('')
    .trim()
    .replace(/^\.+/, '_')
}

/** At most MAX_FOLDER_NAME characters, never ending in a dot, a space or half a character. */
function cut(text: string): string {
  return Array.from(text.replace(/[\uD800-\uDBFF]$/, ''))
    .slice(0, MAX_FOLDER_NAME)
    .join('')
    .replace(/[. ]+$/, '')
}

/**
 * The name of a client's folder: 'CODE Name', safe on Windows and macOS, at
 * most 120 characters, never empty. A reserved device name standing alone
 * (CON, NUL, COM1 …) gets a word after it, since Windows can't make it.
 */
export function clientFolderName(code: string, name: string): string {
  const joined = [part(code), part(name)].filter(Boolean).join(' ')
  const safe = cut(safeFileName(joined, '')) || cut(safeFileName(`${joined} client`.trim(), 'Client'))
  return safe || 'Client'
}

/**
 * A folder's name as two names are compared: composed, and without regard to
 * case, since Windows and macOS keep one folder for 'Smith' and 'SMITH'.
 */
export const foldName = (text: string): string => text.normalize('NFC').toLowerCase()
const fold = foldName
const LETTER_OR_DIGIT = /[\p{L}\p{N}]/u

/**
 * A reader of the client codes that folder names start with, built once for
 * any number of names (a practice's first scan reads one for every folder it
 * already has). For a name it gives every code that fits at the longest
 * length: one for an ordinary folder; more where two clients' codes stand
 * the same in a name, as 'AB/1' and 'AB_1' both stand as 'AB_1', so that the
 * caller never takes one client's folder for the other's; none when no code
 * fits.
 *
 * A code fits whatever follows it and whatever its case. It must end where
 * the name ends or at something that is not a letter or a digit, so 'CL004'
 * is never the code of 'CL0042 Harbour Bakery'; where two codes of different
 * lengths both fit ('AB' and 'AB-1' for 'AB-1 Smith'), the longer one is the
 * folder's.
 */
export function folderCodeReader(codes: readonly string[]): (folderName: string) => string[] {
  const byStart = new Map<string, string[]>()
  for (const code of codes) {
    const start = fold(part(code))
    if (!start) continue
    const same = byStart.get(start)
    if (same) same.push(code)
    else byStart.set(start, [code])
  }
  const lengths = [...new Set(Array.from(byStart.keys(), (start) => start.length))].sort((a, b) => b - a)
  return (folderName) => {
    const name = fold(folderName)
    for (const length of lengths) {
      if (length > name.length) continue
      const found = byStart.get(name.slice(0, length))
      if (!found) continue
      const next = Array.from(name.slice(length))[0]
      if (next !== undefined && LETTER_OR_DIGIT.test(next)) continue
      return [...found]
    }
    return []
  }
}

/**
 * The client code a folder's name starts with, or null: the first of
 * folderCodeReader()'s, for a caller with one name to read and codes that
 * can't stand the same.
 */
export function codeOfFolder(folderName: string, codes: readonly string[]): string | null {
  return folderCodeReader(codes)(folderName)[0] ?? null
}

/** The folder that holds each enquiry's folder, at the place's top level (block 11C; 08 §5.1): never a client's. */
export const ENQUIRIES_FOLDER = 'Enquiries'

/** A sub-folder a new client folder starts with, and the document category it stands for (none for Incoming). */
export interface SubFolder {
  readonly name: string
  readonly category: Exclude<DocumentCategory, 'identity'> | null
}

/** Where the hourly check saves what arrived by email or WhatsApp, until someone files it. */
export const INCOMING_FOLDER = 'Incoming'

/** The sub-folders of a new client folder, in the order they are made. There is none for identity documents. */
export const SUB_FOLDERS: readonly SubFolder[] = Object.freeze([
  { name: 'Accounts', category: 'accounts' },
  { name: 'Tax returns', category: 'tax' },
  { name: 'VAT', category: 'vat' },
  { name: 'Payroll', category: 'payroll' },
  { name: 'Companies House', category: 'companies_house' },
  { name: 'Engagement and letters', category: 'engagement' },
  { name: 'Correspondence', category: 'correspondence' },
  { name: 'Bank and finance', category: 'bank' },
  { name: 'General', category: 'general' },
  { name: 'Other', category: 'other' },
  { name: INCOMING_FOLDER, category: null }
] as const)

/** The sub-folder a document of this category is filed in, or null for an identity document, which is sealed instead. */
export function subFolderFor(category: DocumentCategory): string | null {
  return SUB_FOLDERS.find((folder) => folder.category === category)?.name ?? null
}

/** The category a sub-folder's name stands for, whatever its case, or null for Incoming and for a folder a person made. */
export function categoryOfSubFolder(name: string): Exclude<DocumentCategory, 'identity'> | null {
  const wanted = fold(name.trim())
  return SUB_FOLDERS.find((folder) => fold(folder.name) === wanted)?.category ?? null
}

/**
 * The top sub-folder a file lies in, from its path inside the client's folder
 * ('Accounts/2026/Accounts.pdf' gives 'Accounts'), or null for a file at the
 * top of the client's folder.
 */
export function subFolderOf(relPath: string): string | null {
  const parts = relPath.split('/').filter(Boolean)
  return parts.length > 1 ? (parts[0] ?? null) : null
}
