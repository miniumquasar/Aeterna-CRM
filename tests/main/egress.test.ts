/**
 * The egress register (src/main/app/egress.ts; 04_TRD.md §10.1,
 * GAP-TRD-13, P2.7). It lists every destination §10.1 does, and nothing
 * else, and the main process's code (src/main, and src/shared, which is
 * built into it) reaches nowhere it doesn't list:
 *
 *   - a module that makes a network call (net.fetch, fetch(), https.request
 *     or anything else from Node's http, https, net, tls, dgram or dns,
 *     nodemailer, shell.openExternal, …) is one of a destination's modules;
 *   - a URL, or a string that is just a host, is a destination's, written
 *     in one of its modules, with one of its schemes and ports.
 *
 * The code is read with TypeScript's parser, so a URL in a comment doesn't
 * count and one in any string or template does. Regular expressions that
 * check a URL (external-links.ts, the comms platform) are guards, not
 * destinations, and aren't read; nor is a URL handed to `resolveProxy`,
 * which only asks Chromium which proxy the PC's settings give for it (SMTP's
 * way to the practice's mail server, 04_TRD.md §10.6). The scanner is first
 * shown made-up code, so a scanner that found nothing couldn't pass.
 * Nothing here touches the network.
 */
import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import ts from 'typescript'
import { describe, expect, it } from 'vitest'
import { EGRESS, egressFor, servesHost, type EgressDestination } from '@main/app/egress'

const ROOT = resolve(__dirname, '../..')
/** The register itself names every host; it isn't read as code that reaches them. */
const REGISTER = 'src/main/app/egress.ts'
const SCANNED = ['src/main', 'src/shared']

/** A place in the code that reaches the network. */
interface Call {
  file: string
  line: number
  what: string
}

/** A URL, or a string that is just a host, written into the code. */
interface Named {
  file: string
  line: number
  text: string
  scheme: string | null
  /** Lower case, IPv6 without brackets; '' when the code works the host out at run time. */
  host: string
  /** null when the URL gives none (or it's a bare host); 'dynamic' when the code works it out at run time. */
  port: number | 'dynamic' | null
}

/** Modules that open connections: importing one for more than its types is a network call. */
const NETWORK_MODULES = new Set(['http', 'https', 'http2', 'net', 'tls', 'dgram', 'dns', 'nodemailer', 'imapflow', 'undici', 'ws', 'axios', 'node-fetch', 'got', 'electron-updater'])
/** What node:net offers that opens nothing. */
const HARMLESS_IMPORTS = new Set(['isIP', 'isIPv4', 'isIPv6'])
/** Classes that open a connection when made. */
const NETWORK_CLASSES = new Set(['WebSocket', 'EventSource', 'XMLHttpRequest'])

const URL_IN_TEXT = /\b([a-z][a-z0-9+.-]*):\/\/(\[[0-9a-f:.]*\]|[a-z0-9.-]*)(?::(\d+|\$\{[^}]*\}))?/gi
/** A whole string that is a host: localhost, an IP address, or a name under a common top-level domain (so 'clients.list' and 'Ollama.app' aren't). */
const BARE_HOST = /^(?:localhost|\d{1,3}(?:\.\d{1,3}){3}|\[?::1\]?|(?:[a-z0-9](?:[a-z0-9-]*[a-z0-9])?\.)+(?:com|net|org|uk|io|me|gov|eu|dev|ai|cloud|co))$/i
const DEFAULT_PORTS: Record<string, number> = { http: 80, https: 443 }

const unbracket = (host: string): string => host.toLowerCase().replace(/^\[|\]$/g, '')
const moduleName = (spec: string): string => spec.replace(/^node:/, '')

/** Every network call and every URL or host in one file's code. */
function scan(file: string, text: string): { calls: Call[]; named: Named[] } {
  const source = ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true, file.endsWith('.tsx') ? ts.ScriptKind.TSX : ts.ScriptKind.TS)
  const calls: Call[] = []
  const named: Named[] = []
  const lineOf = (node: ts.Node): number => source.getLineAndCharacterOfPosition(node.getStart(source)).line + 1
  const call = (node: ts.Node, what: string): void => {
    calls.push({ file, line: lineOf(node), what })
  }

  const importsNetwork = (node: ts.ImportDeclaration): boolean => {
    const clause = node.importClause
    if (!clause) return true
    if (clause.isTypeOnly) return false
    if (clause.name) return true
    const bindings = clause.namedBindings
    if (!bindings || ts.isNamespaceImport(bindings)) return true
    return bindings.elements.some((e) => !e.isTypeOnly && !HARMLESS_IMPORTS.has((e.propertyName ?? e.name).text))
  }

  const literal = (node: ts.Node, value: string): void => {
    const line = lineOf(node)
    for (const m of value.matchAll(URL_IN_TEXT)) {
      const after = value[(m.index ?? 0) + m[0].length]
      const dynamicHost = m[3] === undefined && after === '$'
      if (!m[2] && !dynamicHost) continue
      const port = m[3] === undefined ? null : m[3].startsWith('$') ? 'dynamic' : Number(m[3])
      named.push({ file, line, text: m[0], scheme: m[1].toLowerCase(), host: dynamicHost ? '' : unbracket(m[2]), port })
    }
    const whole = value.trim()
    if (BARE_HOST.test(whole)) named.push({ file, line, text: whole, scheme: null, host: unbracket(whole), port: null })
  }

  const visit = (node: ts.Node): void => {
    if (ts.isImportDeclaration(node) && ts.isStringLiteral(node.moduleSpecifier)) {
      const spec = node.moduleSpecifier.text
      if (NETWORK_MODULES.has(moduleName(spec)) && importsNetwork(node)) call(node, `imports ${spec}`)
      return
    }
    if (ts.isExportDeclaration(node) && node.moduleSpecifier && ts.isStringLiteral(node.moduleSpecifier)) {
      const spec = node.moduleSpecifier.text
      if (NETWORK_MODULES.has(moduleName(spec)) && !node.isTypeOnly) call(node, `re-exports ${spec}`)
      return
    }
    if (ts.isCallExpression(node)) {
      const callee = node.expression
      const [first] = node.arguments
      const spec = first && ts.isStringLiteralLike(first) ? first.text : null
      if ((callee.kind === ts.SyntaxKind.ImportKeyword || (ts.isIdentifier(callee) && callee.text === 'require')) && spec && NETWORK_MODULES.has(moduleName(spec))) call(node, `loads ${spec}`)
      if (ts.isIdentifier(callee) && callee.text === 'fetch') call(node, 'fetch()')
      if (ts.isPropertyAccessExpression(callee)) {
        const method = callee.name.text
        const owner = callee.expression.getText(source).split('.').pop() ?? ''
        if (method === 'fetch' && ['net', 'globalThis', 'window', 'self'].includes(owner)) call(node, `${owner}.fetch`)
        else if (owner === 'net' && ['request', 'resolveHost'].includes(method)) call(node, `net.${method}`)
        else if (['http', 'https', 'http2'].includes(owner) && ['request', 'get', 'connect'].includes(method)) call(node, `${owner}.${method}`)
        else if (owner === 'shell' && method === 'openExternal') call(node, 'shell.openExternal')
        else if (method === 'setSpellCheckerDictionaryDownloadURL' || method === 'downloadURL') call(node, method)
        else if (owner === 'crashReporter' && method === 'start') {
          const options = first && ts.isObjectLiteralExpression(first) ? first : null
          const keepsLocal = options?.properties.some((p) => ts.isPropertyAssignment(p) && p.name.getText(source) === 'uploadToServer' && p.initializer.kind === ts.SyntaxKind.FalseKeyword)
          if (!keepsLocal) call(node, 'crashReporter.start (uploads crash reports)')
        }
      }
      // A question to Chromium about the PC's proxy settings, not a call: its URL isn't a destination.
      const name = ts.isIdentifier(callee) ? callee.text : ts.isPropertyAccessExpression(callee) ? callee.name.text : ''
      if (name === 'resolveProxy') {
        visit(callee)
        return
      }
    }
    if (ts.isNewExpression(node) && ts.isIdentifier(node.expression) && NETWORK_CLASSES.has(node.expression.text)) call(node, `new ${node.expression.text}`)
    if (ts.isIdentifier(node) && node.text === 'autoUpdater') call(node, 'autoUpdater')
    if (ts.isStringLiteral(node) || ts.isNoSubstitutionTemplateLiteral(node)) literal(node, node.text)
    // A template's own text, its placeholders kept as ${}; strings inside them are read on their own.
    if (ts.isTemplateExpression(node)) literal(node, node.head.text + node.templateSpans.map((s) => `\${}${s.literal.text}`).join(''))
    ts.forEachChild(node, visit)
  }
  visit(source)
  return { calls, named }
}

function sourceFiles(dir: string): string[] {
  return readdirSync(join(ROOT, dir), { withFileTypes: true }).flatMap((e) => {
    const path = `${dir}/${e.name}`
    if (e.isDirectory()) return sourceFiles(path)
    return /\.tsx?$/.test(e.name) && !e.name.endsWith('.d.ts') && path !== REGISTER ? [path] : []
  })
}

const code = SCANNED.flatMap(sourceFiles).map((file) => scan(file, readFileSync(join(ROOT, file), 'utf8')))
const calls = code.flatMap((c) => c.calls)
const named = code.flatMap((c) => c.named)

/** Why a URL or host written into the code isn't allowed there, or null when it is. */
function refusal(n: Named): string | null {
  if (!n.host) return 'works its host out at run time; write the host into the register instead'
  const listing = EGRESS.filter((d) => servesHost(d, n.host))
  if (!listing.length) return 'isn’t in the register'
  const here = listing.filter((d) => d.modules.includes(n.file))
  if (!here.length) return `is registered (${listing.map((d) => d.destination).join('; ')}), but not for this module`
  const port = n.port ?? (n.scheme ? (DEFAULT_PORTS[n.scheme] ?? null) : null)
  const fits = (d: EgressDestination): boolean =>
    (n.scheme === null || d.schemes.includes(n.scheme)) && (port === null || d.ports === null || (port !== 'dynamic' && d.ports.includes(port)))
  return here.some(fits) ? null : 'is registered for this module, but not with this scheme or port'
}

/** 04_TRD.md §10.1's rows: each Destination cell without the Markdown, and the hosts and ports its code spans name. */
function trdRows(): Array<{ destination: string; hosts: string[]; ports: number[] }> {
  const doc = readFileSync(join(ROOT, 'docs/04_TRD.md'), 'utf8')
  const start = doc.indexOf('\n### 10.1 ')
  const end = doc.indexOf('\n### ', start + 1)
  if (start < 0 || end < 0) throw new Error('04_TRD.md has no §10.1 to read the register from.')
  const table = doc
    .slice(start, end)
    .split('\n')
    .filter((l) => l.startsWith('|'))
  return table.slice(2).map((row) => {
    const cell = row.split('|')[1] ?? ''
    const hosts: string[] = []
    const ports: number[] = []
    for (const [, span] of cell.matchAll(/`([^`]+)`/g)) {
      const m = /^[a-z][a-z0-9+.-]*:\/\/(\[[^\]]+\]|[^/:?#]+)(?::(\d+))?/i.exec(span) ?? /^(\[[0-9a-f:]+\]|\d{1,3}(?:\.\d{1,3}){3}|localhost)(?::(\d+))?/i.exec(span)
      if (!m) continue
      hosts.push(unbracket(m[1]))
      if (m[2]) ports.push(Number(m[2]))
    }
    return { destination: cell.replace(/`|\*\*/g, '').replace(/\s+/g, ' ').trim(), hosts, ports }
  })
}

const show = (n: Named, why: string): string => `${n.file}:${n.line} ${n.text} ${why}`

describe('the scanner', () => {
  const madeUp = scan(
    'src/main/made-up.ts',
    [
      "import { request } from 'node:https'",
      "import type { IncomingMessage } from 'node:http'",
      "import { isIP } from 'node:net'",
      '// https://in-a-comment.example.com is only a comment',
      "const a = await fetch('https://made-up.example.com/x')",
      'const b = net.fetch(`https://made-up.example.com:8443/${path}`)',
      'shell.openExternal(link)',
      "const c = { host: '10.0.0.1' }",
      'const d = `http://localhost:${port}`',
      'const e = `https://${tenant}.example.com`',
      'crashReporter.start({ uploadToServer: true })',
      'crashReporter.start({ uploadToServer: false })',
      'const guard = /^https:\\/\\/made-up\\.example\\.com\\//',
      "const channel = 'clients.list'",
      'const route = await session.defaultSession.resolveProxy(`https://${host}:${port}`)',
      'const asked = await resolveProxy(`https://${server}:587`)'
    ].join('\n')
  )

  it('finds each kind of network call, and not a type-only import, isIP or a crash reporter that keeps its reports', () => {
    expect(madeUp.calls.map((c) => [c.line, c.what])).toEqual([
      [1, 'imports node:https'],
      [5, 'fetch()'],
      [6, 'net.fetch'],
      [7, 'shell.openExternal'],
      [11, 'crashReporter.start (uploads crash reports)']
    ])
  })

  it('finds URLs and hosts in strings and templates, and not in comments, regular expressions, channel names or a question to resolveProxy', () => {
    expect(madeUp.named.map((n) => [n.line, n.scheme, n.host, n.port])).toEqual([
      [5, 'https', 'made-up.example.com', null],
      [6, 'https', 'made-up.example.com', 8443],
      [8, null, '10.0.0.1', null],
      [9, 'http', 'localhost', 'dynamic'],
      [10, 'https', '', null]
    ])
  })

  it('refuses a host the register doesn’t list, and one it lists for another module', () => {
    expect(refusal(madeUp.named[0])).toBe('isn’t in the register')
    expect(refusal({ file: 'src/main/made-up.ts', line: 1, text: 'https://api.resend.com', scheme: 'https', host: 'api.resend.com', port: null })).toMatch(/not for this module/)
    expect(refusal({ file: 'src/main/email/transports.ts', line: 1, text: 'http://api.resend.com', scheme: 'http', host: 'api.resend.com', port: null })).toMatch(/scheme or port/)
    expect(refusal(madeUp.named[4])).toMatch(/run time/)
  })
})

describe('the egress register', () => {
  it('lists every destination in 04_TRD.md §10.1, and nothing else', () => {
    const rows = trdRows()
    expect(rows.map((r) => r.destination).sort()).toEqual(EGRESS.map((d) => d.destination).sort())
    for (const row of rows) {
      const d = EGRESS.find((e) => e.destination === row.destination)
      expect([...row.hosts].sort(), row.destination).toEqual([...(d?.hosts ?? [])].sort())
      for (const port of row.ports) expect(d?.ports === null || d?.ports.includes(port), `${row.destination}: port ${port}`).toBe(true)
    }
  })

  it('writes each destination once, its hosts in lower case without brackets and its schemes without a colon', () => {
    expect(new Set(EGRESS.map((d) => d.destination)).size).toBe(EGRESS.length)
    for (const d of EGRESS) {
      for (const h of d.hosts) expect(h, d.destination).toBe(unbracket(h))
      for (const s of d.schemes) expect(s, d.destination).toMatch(/^[a-z][a-z0-9+.-]*$/)
      expect(d.modules.length, d.destination).toBeGreaterThan(0)
      for (const m of d.modules) expect(m, d.destination).toMatch(/^src\/(main|shared)\/[\w./-]+\.tsx?$/)
    }
  })

  // A destination is registered before the code that calls it, so a module it names may be still to write (HMRC's, P8.20 then P8.1).
  const written = (m: string): boolean => existsSync(join(ROOT, m))

  it('names, among the modules written, only ones that make a network call or name one of its hosts', () => {
    const stale = EGRESS.flatMap((d) =>
      d.modules
        .filter((m) => written(m) && !(calls.some((c) => c.file === m) || named.some((n) => n.file === m && servesHost(d, n.host))))
        .map((m) => `${d.destination}: ${m}`)
    )
    expect(stale).toEqual([])
  })

  it('knows every module in src/main and src/shared that makes a network call', () => {
    const modules = new Set(EGRESS.flatMap((d) => d.modules))
    const unknown = calls.filter((c) => !modules.has(c.file)).map((c) => `${c.file}:${c.line} ${c.what}`)
    expect(unknown).toEqual([])
  })

  it('has, for each destination whose modules are all written, one that makes its call (so a scan that found nothing couldn’t pass)', () => {
    const uncalled = EGRESS.filter((d) => d.modules.every(written) && !d.modules.some((m) => calls.some((c) => c.file === m))).map((d) => d.destination)
    expect(uncalled).toEqual([])
    // …and `written` does see the code (it would skip every destination if it looked in the wrong place).
    expect(written(REGISTER)).toBe(true)
  })

  it('holds every URL and host written into src/main and src/shared, for the module that writes it, with its scheme and port', () => {
    const refused = named.flatMap((n) => {
      const why = refusal(n)
      return why ? [show(n, why)] : []
    })
    expect(refused).toEqual([])
    expect(named.length).toBeGreaterThan(10)
  })
})

describe('egressFor', () => {
  const at = (url: string): string | null => egressFor(url)?.destination ?? null

  it('finds the destination of a URL the app calls or opens', () => {
    expect(at('https://api.company-information.service.gov.uk/company/01234567')).toBe('https://api.company-information.service.gov.uk')
    expect(at('https://stream.companieshouse.gov.uk/filings?timepoint=1')).toBe('https://stream.companieshouse.gov.uk')
    expect(at('http://127.0.0.1:11434/api/tags')).toBe('http://127.0.0.1:11434')
    expect(at('https://login.microsoftonline.com/made-up.onmicrosoft.com/oauth2/v2.0/token')).toBe('https://login.microsoftonline.com/<tenant>/oauth2/v2.0/{authorize,token}')
    expect(at('https://graph.microsoft.com/v1.0/me/sendMail')).toBe('https://graph.microsoft.com/v1.0/me, /v1.0/me/sendMail, /v1.0/{me,users/<address>}/{mailFolders,messages}/…')
    expect(at('https://api.resend.com/emails')).toBe('https://api.resend.com/emails')
    expect(at('http://127.0.0.1:9/dictionaries/en-GB-10-1.bdic')).toBe('http://127.0.0.1:9/dictionaries/')
    expect(at('https://wa.me/447000000000?text=Hello')).toBe('mailto: / https://wa.me/<number>?text=…')
    expect(at('mailto:made.up@example.com')).toBe('mailto: / https://wa.me/<number>?text=…')
    expect(at('https://www.gov.uk/government/organisations/hm-revenue-customs')).toBe('https://gov.uk, https://ollama.com, https://bitopi.co.uk and their subdomains')
    expect(at('https://bitopi.co.uk/')).toBe('https://gov.uk, https://ollama.com, https://bitopi.co.uk and their subdomains')
    const hmrcApi = 'https://test-api.service.hmrc.gov.uk (sandbox), https://api.service.hmrc.gov.uk (production)'
    const hmrcAuthorise = 'https://test-www.tax.service.gov.uk/oauth/authorize (sandbox), https://www.tax.service.gov.uk/oauth/authorize (production)'
    expect(at('https://test-api.service.hmrc.gov.uk/oauth/token')).toBe(hmrcApi)
    expect(at('https://api.service.hmrc.gov.uk/organisations/vat/123456789/obligations')).toBe(hmrcApi)
    // HMRC's sign-in page is its own destination, not one of gov.uk's links.
    expect(at('https://test-www.tax.service.gov.uk/oauth/authorize?response_type=code')).toBe(hmrcAuthorise)
    expect(at('https://www.tax.service.gov.uk/oauth/authorize?response_type=code')).toBe(hmrcAuthorise)
    // HMRC's payment page is its own destination too, opened only by HMRC's platform, not one of gov.uk's links.
    const hmrcPay = egressFor('https://tax.gov.uk/payments/start/jhdugiuygdwuygsxajvbh')
    expect(hmrcPay?.destination).toBe('https://tax.gov.uk/payments/start/ (sandbox and production)')
    expect(hmrcPay).toMatchObject({ direction: 'os', hosts: ['tax.gov.uk'], modules: ['src/main/integrations/hmrc/platform.ts'] })
    expect(hmrcPay?.subdomains).toBeUndefined()
    expect(at('https://www.tax.gov.uk/payments/start/abc')).toBe('https://gov.uk, https://ollama.com, https://bitopi.co.uk and their subdomains')
  })

  it('finds none for another host, scheme or port, the sign-in’s own loopback, or something that isn’t a URL', () => {
    for (const url of [
      'https://made-up.example.com/',
      'https://notgov.uk/',
      'http://api.resend.com/emails',
      'https://api.company-information.service.gov.uk:8443/company/01234567',
      'http://127.0.0.1:5000/',
      'http://localhost:51234/?code=made-up',
      'http://localhost:8095/hmrc-callback?code=made-up',
      'http://api.service.hmrc.gov.uk/hello/world',
      'https://test-api.service.hmrc.gov.uk:8443/hello/world',
      'http://tax.gov.uk/payments/start/abc',
      'https://tax.gov.uk:8443/payments/start/abc',
      'smtp://mail.made-up.example.com:587',
      'not a url'
    ]) {
      expect(egressFor(url), url).toBeNull()
    }
  })
})
