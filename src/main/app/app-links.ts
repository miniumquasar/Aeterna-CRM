/**
 * Links that open a client or a deadline on a Mac (P9.72e; OD-142, the
 * catalogue's M-109, with M-129 folded in).
 *
 * The Mac app registers its own link name, aeterna-crm (electron-builder.yml's
 * mac.protocols, P9.72b), apart from the page's aeterna://app/. A link such as
 * aeterna-crm://client/12 written in Notes or Calendar opens the app, and
 * after sign-in the client whose number is 12; aeterna-crm://deadline/34
 * opens that deadline.
 *
 * parseAppLink is the only door: it takes exactly the two shapes,
 * 'aeterna-crm://client/<n>' and 'aeterna-crm://deadline/<n>', where <n> is
 * a record number of one to nine digits that doesn't start with 0. Anything
 * else (a query, a fragment, a user, a password, a port, another path, another
 * scheme, a trailing slash, a space or a longer number) is null, and the
 * refusal is logged by the link's length alone, so nothing a stranger wrote
 * reaches the log.
 *
 * What a link can do (the security review is in P9.72e's note in
 * docs/06_Plan.md): it carries a record number and nothing else; it reads no
 * data and writes none, here or in the page; it only asks the shell to open a
 * screen, and the shell drops the request while nobody is signed in (P9.72fa),
 * so the screen's own access rules decide what the person sees, as for any
 * other way there.
 *
 * This file is pure: it imports no Electron, so it runs the same anywhere,
 * and nothing in it registers the link name on Windows.
 */
import { log, type Logger } from './logger'

/** The link name the Mac app registers (electron-builder.yml, mac.protocols). */
export const APP_LINK_SCHEME = 'aeterna-crm'

/** A link the app follows: which kind of record and its number. */
export type AppLink = { kind: 'client'; id: number } | { kind: 'deadline'; id: number }

/** The whole link, nothing before or after it: a kind, then a record number of 1 to 9 digits, not starting with 0. */
const LINK = /^aeterna-crm:\/\/(client|deadline)\/([1-9][0-9]{0,8})$/

/** Longer than any link the app follows ('aeterna-crm://deadline/' and nine digits is 32 characters). */
const LONGEST = 32

/**
 * The client or deadline a link names, or null when it isn't exactly one of the two shapes the app follows.
 * A refused link is logged by its length only.
 */
export function parseAppLink(url: unknown, logger: Logger = log()): AppLink | null {
  const m = typeof url === 'string' && url.length <= LONGEST ? LINK.exec(url) : null
  if (!m) {
    logger.warn(`An app link was refused: it is not aeterna-crm://client/<number> or aeterna-crm://deadline/<number> (${typeof url === 'string' ? `${url.length} characters` : typeof url})`)
    return null
  }
  return { kind: m[1] === 'client' ? 'client' : 'deadline', id: Number(m[2]) }
}
