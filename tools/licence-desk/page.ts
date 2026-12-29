/**
 * The Licence Desk's page, served from the Desk's own scheme
 * (docs/04_TRD.md §12.9): aeterna-desk://desk/index.html, never file://.
 *
 * A packed Desk has the file-protocol switch off, as AETERNA CRM has
 * (GAP-TRD-12; licence-desk.yml), so a file:// page inside app.asar is not
 * found there and the window would stay empty. main.ts registers the scheme
 * and answers it with answerFor() below.
 *
 * The page is a handful of files that are known when the Desk starts, so a
 * request is answered only when its path is exactly one of them: nothing is
 * worked out from the request, and a path that climbs out of the folder
 * matches nothing. No Electron here, so the tests call it directly.
 */
import { readdirSync, readFileSync } from 'node:fs'
import { extname, join } from 'node:path'

export const DESK_SCHEME = 'aeterna-desk'
export const DESK_HOST = 'desk'
/** The window's page. */
export const DESK_PAGE_URL = `${DESK_SCHEME}://${DESK_HOST}/index.html`

/**
 * The page's policy, sent as a header with every answer. The same string as
 * the meta tag in renderer/index.html; tests/tools/licence-desk-page.test.ts
 * compares the two so they cannot drift.
 */
export const DESK_CONTENT_SECURITY_POLICY =
  "default-src 'none'; script-src 'self'; style-src 'self'; img-src 'self' data:; font-src 'self'; connect-src 'none'; object-src 'none'; base-uri 'none'; form-action 'none'; frame-src 'none'"

/** The kinds of file the page is made of. Anything else in the folder is not served. */
const TYPES: Readonly<Record<string, string>> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.woff2': 'font/woff2'
}

/** The deepest folder read: the built page is index.html and one assets folder. */
const MAX_DEPTH = 3

export interface PageAnswer {
  status: 200 | 404
  type: string
  body: Buffer | string
}

/**
 * The page's own files, by the path a request names them with ("/index.html",
 * "/assets/index-ab12.js"). Only real files of the kinds above: a link in the
 * folder is not followed, so nothing outside it can be listed.
 */
export function pageFiles(rendererDir: string): Map<string, string> {
  const files = new Map<string, string>()
  const walk = (dir: string, prefix: string, depth: number): void => {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      const path = `${prefix}/${entry.name}`
      if (entry.isDirectory() && depth < MAX_DEPTH) walk(join(dir, entry.name), path, depth + 1)
      else if (entry.isFile() && extname(entry.name).toLowerCase() in TYPES) files.set(path, join(dir, entry.name))
    }
  }
  walk(rendererDir, '', 1)
  return files
}

/** True when `url` is the Desk's own page, with any #part or ?query; never a sibling file, another host or file://. */
export function isDeskPage(url: string): boolean {
  let u: URL
  try {
    u = new URL(url)
  } catch {
    return false
  }
  u.hash = ''
  u.search = ''
  return u.href === DESK_PAGE_URL
}

/**
 * The answer to a request on the Desk's scheme: one of the page's own files
 * with its type, or a 404. Refused: another scheme or host, a user, password
 * or port, and any path that is not exactly a listed file's (so a folder, a
 * file of another kind, and every spelling of `..` too).
 */
export function answerFor(files: ReadonlyMap<string, string>, requestUrl: string): PageAnswer {
  const notFound: PageAnswer = { status: 404, type: 'text/plain; charset=utf-8', body: 'Not found' }
  let u: URL
  try {
    u = new URL(requestUrl)
  } catch {
    return notFound
  }
  if (u.protocol !== `${DESK_SCHEME}:` || u.hostname !== DESK_HOST || u.username || u.password || u.port) return notFound
  // Compared as written: an encoded dot or slash is never decoded, so it can only fail to match.
  const file = files.get(u.pathname)
  if (!file) return notFound
  try {
    return { status: 200, type: TYPES[extname(file).toLowerCase()] ?? 'application/octet-stream', body: readFileSync(file) }
  } catch {
    return notFound
  }
}
