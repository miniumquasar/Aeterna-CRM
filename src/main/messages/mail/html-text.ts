/**
 * An email's HTML as plain text, for one that came with nothing else (block
 * 11D; docs/04_TRD.md §9.22). Owned by the messages domain.
 *
 * The app never draws what a stranger wrote as a page: no picture is fetched,
 * no style and no script is kept, and what comes out is text and is shown as
 * text. It is read in one pass from start to end, whatever is in it, so a
 * message made to be slow to read isn't.
 */

/** What starts on a line of its own. */
const BLOCKS = new Set(
  ('address article aside blockquote body center dd details div dl dt fieldset figcaption figure footer form h1 h2 h3 h4 h5 h6 header hr html legend li main nav ol p pre section summary table tbody tfoot thead tr ul').split(' ')
)
/** What stands apart from what is around it by an empty line. */
const SPACED = new Set(['p', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'blockquote', 'table', 'ul', 'ol', 'pre'])
/** What is never text a person reads: all of it is passed over, up to where it ends. */
const HIDDEN = new Set(['head', 'script', 'style', 'template', 'title', 'noscript', 'svg', 'object'])

const NAMED: Readonly<Record<string, string>> = {
  amp: '&', lt: '<', gt: '>', quot: '"', apos: '’', nbsp: ' ', pound: '£', euro: '€', copy: '©', reg: '®', trade: '™', hellip: '…', ndash: '–', mdash: '—',
  lsquo: '‘', rsquo: '’', ldquo: '“', rdquo: '”', sbquo: '‚', bdquo: '„', bull: '•', middot: '·', laquo: '«', raquo: '»', deg: '°', times: '×', divide: '÷', plusmn: '±',
  frac12: '½', frac14: '¼', frac34: '¾', sect: '§', para: '¶', cent: '¢', yen: '¥', ensp: ' ', emsp: ' ', thinsp: ' ', zwnj: '', zwj: '', shy: '',
  eacute: 'é', egrave: 'è', ecirc: 'ê', euml: 'ë', aacute: 'á', agrave: 'à', acirc: 'â', auml: 'ä', aring: 'å', oacute: 'ó', ograve: 'ò', ocirc: 'ô', ouml: 'ö', oslash: 'ø',
  uacute: 'ú', ugrave: 'ù', ucirc: 'û', uuml: 'ü', iacute: 'í', igrave: 'ì', icirc: 'î', iuml: 'ï', ccedil: 'ç', ntilde: 'ñ', szlig: 'ß'
}

/** '&amp;', '&#163;' and '&#xA3;' as what they stand for; one it doesn't know stays as it is written. */
export function decodeEntities(text: string): string {
  return text.replace(/&(?:#(\d{1,7})|#x([0-9a-f]{1,6})|([a-z][a-z0-9]{1,8}));/gi, (whole, decimal?: string, hex?: string, name?: string) => {
    if (name) {
      const known = NAMED[name] ?? NAMED[name.toLowerCase()]
      if (known === undefined) return whole
      return /^[A-Z]/.test(name) && known.length === 1 ? known.toUpperCase() : known
    }
    const code = decimal ? Number.parseInt(decimal, 10) : Number.parseInt(hex as string, 16)
    // Nothing that isn't a character, and no control character but a tab or a new line.
    if (code > 0x10ffff || (code >= 0xd800 && code <= 0xdfff) || (code < 32 && code !== 9 && code !== 10) || (code >= 127 && code < 160)) return ''
    return String.fromCodePoint(code)
  })
}

/** HTML as the text a person would read in it. */
export function htmlToText(html: string): string {
  const out: string[] = []
  // What stands between the text so far and what comes next: it is written only once something does.
  let newLines = 0
  let space = false
  /** The text since the last tag, as it is written. */
  const parts: string[] = []
  const write = (words: string): void => {
    if (out.length > 0) out.push(newLines > 0 ? '\n'.repeat(newLines) : space ? ' ' : '')
    out.push(words)
    newLines = 0
    space = false
  }
  const flush = (): void => {
    if (parts.length === 0) return
    const text = decodeEntities(parts.join('')).replace(/[ \t\r\n\f]+/g, ' ')
    parts.length = 0
    if (text.startsWith(' ')) space = true
    const words = text.trim()
    if (words) write(words)
    if (words && text.endsWith(' ')) space = true
  }
  // Looked through once, however many tags ask for it.
  let lower: string | null = null
  const never = new Set<string>()
  const find = (what: string, from: number): number => {
    if (never.has(what)) return -1
    const found = (lower ??= html.toLowerCase()).indexOf(what, from)
    // What isn't further on now isn't later either, so it isn't looked for again.
    if (found < 0) never.add(what)
    return found
  }

  let at = 0
  while (at < html.length) {
    const open = html.indexOf('<', at)
    if (open < 0) {
      parts.push(html.slice(at))
      break
    }
    parts.push(html.slice(at, open))
    if (html.startsWith('<!--', open)) {
      const end = html.indexOf('-->', open + 4)
      at = end < 0 ? html.length : end + 3
      continue
    }
    const tag = /^<(\/?)([a-z][a-z0-9]{0,15})/i.exec(html.slice(open, open + 20))
    if (!tag && !/^<[!?]/.test(html.slice(open, open + 2))) {
      // A '<' that starts nothing is itself.
      parts.push('<')
      at = open + 1
      continue
    }
    const end = html.indexOf('>', open)
    at = end < 0 ? html.length : end + 1
    if (!tag) continue
    const [, closing, written] = tag
    const name = written.toLowerCase()
    if (HIDDEN.has(name)) {
      flush()
      if (closing || html[at - 2] === '/') continue
      const close = find(`</${name}`, at)
      // A head that is never closed ends where the body starts.
      const after = close < 0 && name === 'head' ? find('<body', at) : close
      at = after < 0 ? html.length : after
    } else if (name === 'br') {
      flush()
      newLines = Math.min(2, newLines + 1)
    } else if (BLOCKS.has(name)) {
      flush()
      newLines = Math.max(newLines, SPACED.has(name) ? 2 : 1)
      if (name === 'li' && !closing) {
        write('-')
        space = true
      }
    } else if ((name === 'td' || name === 'th') && closing) {
      parts.push(' ')
    }
  }
  flush()
  return out.join('').trim()
}
