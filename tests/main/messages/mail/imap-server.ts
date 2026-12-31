/**
 * A small IMAP server for the mail tests (block 11D): enough of the protocol
 * for the app's reader to sign in over TLS, find the folders, open one to
 * read, list what is newer and fetch it. It writes down every command it was
 * sent, so a test can hold that nothing was ever changed on it. Everyone in
 * its messages is made up.
 */
import { createServer as createPlainServer, type Server, type Socket } from 'node:net'
import { createServer as createTlsServer, TLSSocket, createSecureContext } from 'node:tls'

export interface ServedMessage {
  uid: number
  raw: string | Buffer
  /** When the server got it. */
  at?: Date
  /** What the server says its size is, where that isn't its size. */
  says?: number
}
export interface ServedFolder {
  name: string
  /** '\\Sent' and the like. */
  use?: string
  uidValidity?: number
  messages: ServedMessage[]
}
export interface ImapServerOptions {
  key: string
  cert: string
  username: string
  password: string
  folders: ServedFolder[]
  /** TLS from the start (the usual way), or STARTTLS on a plain connection; false offers no TLS at all on a plain one. */
  tls?: 'direct' | 'starttls' | false
  /** Says why signing in is refused, whatever the password. */
  refuse?: string
}
export interface FakeImapServer {
  port: number
  /** Every command it was sent, without its tag, the sign-in's secrets left out. */
  commands: string[]
  folders: ServedFolder[]
  /** Connections open now. */
  open: () => number
  /** Ends every connection where it stands, as a line that goes does. */
  drop: () => void
  close: () => Promise<void>
}

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']
const pad = (n: number): string => String(n).padStart(2, '0')
const internalDate = (d: Date): string => `${pad(d.getUTCDate())}-${MONTHS[d.getUTCMonth()]}-${d.getUTCFullYear()} ${pad(d.getUTCHours())}:${pad(d.getUTCMinutes())}:${pad(d.getUTCSeconds())} +0000`
const unquote = (s: string): string => s.replace(/^"|"$/g, '').replace(/\\(["\\])/g, '$1')

/** The uids a set such as '5:*,9' names, of those there are. As the protocol has it, 'n:*' always names the last. */
function inSet(set: string, uids: readonly number[]): Set<number> {
  const last = Math.max(0, ...uids)
  const wanted = new Set<number>()
  for (const part of set.split(',')) {
    const [a, b = a] = part.split(':').map((n) => (n === '*' ? last : Number(n)))
    for (const uid of uids) if (uid >= Math.min(a, b) && uid <= Math.max(a, b)) wanted.add(uid)
  }
  return wanted
}

export async function imapServer(options: ImapServerOptions): Promise<FakeImapServer> {
  const { folders } = options
  const commands: string[] = []
  const sockets = new Set<Socket>()
  const context = createSecureContext({ key: options.key, cert: options.cert })

  const serve = (first: Socket, secure: boolean): void => {
    let socket = first
    let isSecure = secure
    let signedIn = false
    let selected: ServedFolder | null = null
    let buffer = ''
    /** A command whose rest comes as a literal: '{12}' at the end of its line. */
    let waiting: { line: string; left: number } | null = null
    let auth: string | null = null
    const say = (line: string): void => void socket.write(`${line}\r\n`)
    const capability = (): string => `IMAP4rev1 LITERAL+ ID NAMESPACE UIDPLUS SPECIAL-USE${isSecure ? ' AUTH=PLAIN' : options.tls === 'starttls' ? ' STARTTLS LOGINDISABLED' : ''}`
    const enter = (tag: string, username: string, password: string): void => {
      if (options.refuse) return say(`${tag} NO [AUTHENTICATIONFAILED] ${options.refuse}`)
      if (username !== options.username || password !== options.password) return say(`${tag} NO [AUTHENTICATIONFAILED] Invalid credentials`)
      signedIn = true
      say(`${tag} OK Signed in`)
    }
    const run = (whole: string): void => {
      const [, tag, rest] = /^(\S+) (.*)$/s.exec(whole) ?? ['', '*', whole]
      const [verb, ...args] = rest.split(' ')
      const command = verb.toUpperCase()
      const said = command === 'LOGIN' ? 'LOGIN …' : command === 'AUTHENTICATE' ? `AUTHENTICATE ${args[0]}` : rest
      commands.push(said)
      if (command === 'CAPABILITY') return say(`* CAPABILITY ${capability()}`), say(`${tag} OK Done`)
      if (command === 'NOOP') return say(`${tag} OK Done`)
      if (command === 'ID') return say('* ID ("name" "a made-up server")'), say(`${tag} OK Done`)
      if (command === 'LOGOUT') return say('* BYE'), say(`${tag} OK Done`), void socket.end()
      if (command === 'STARTTLS' && options.tls === 'starttls') {
        say(`${tag} OK Go on`)
        const plain = socket
        plain.removeAllListeners('data')
        const secured = new TLSSocket(plain, { isServer: true, secureContext: context })
        socket = secured
        isSecure = true
        secured.on('error', () => undefined)
        return void secured.on('data', hear)
      }
      if (command === 'AUTHENTICATE') {
        const [, initial] = args
        if (!initial) return (auth = tag), say('+ ')
        const [, username, password] = Buffer.from(initial, 'base64').toString().split('\0')
        return enter(tag, username, password)
      }
      if (command === 'LOGIN') return enter(tag, unquote(args[0]), unquote(args[1]))
      if (!signedIn) return say(`${tag} NO Sign in first`)
      if (command === 'NAMESPACE') return say('* NAMESPACE (("" "/")) NIL NIL'), say(`${tag} OK Done`)
      if (command === 'LIST' || command === 'LSUB') {
        if (/LIST "" ""$/i.test(rest)) return say('* LIST (\\Noselect) "/" ""'), say(`${tag} OK Done`)
        for (const f of folders) say(`* ${command} (\\HasNoChildren${f.use ? ` ${f.use}` : ''}) "/" "${f.name}"`)
        return say(`${tag} OK Done`)
      }
      if (command === 'EXAMINE' || command === 'SELECT') {
        const name = unquote(args.join(' ').replace(/ \(.*\)$/, ''))
        const folder = folders.find((f) => f.name.toLowerCase() === name.toLowerCase())
        if (!folder) return say(`${tag} NO [NONEXISTENT] There is no such folder`)
        selected = folder
        say(`* FLAGS (\\Seen)`)
        say(`* ${folder.messages.length} EXISTS`)
        say('* 0 RECENT')
        say(`* OK [UIDVALIDITY ${folder.uidValidity ?? 1}] Valid`)
        say(`* OK [UIDNEXT ${Math.max(0, ...folder.messages.map((m) => m.uid)) + 1}] Next`)
        return say(`${tag} OK [${command === 'EXAMINE' ? 'READ-ONLY' : 'READ-WRITE'}] Opened`)
      }
      if (command === 'STATUS') {
        const folder = folders.find((f) => f.name.toLowerCase() === unquote(args[0]).toLowerCase())
        if (!folder) return say(`${tag} NO There is no such folder`)
        say(`* STATUS "${folder.name}" (MESSAGES ${folder.messages.length} UIDVALIDITY ${folder.uidValidity ?? 1})`)
        return say(`${tag} OK Done`)
      }
      const messages = selected?.messages ?? []
      const uids = messages.map((m) => m.uid)
      if (command === 'UID' && args[0]?.toUpperCase() === 'SEARCH') {
        const set = /\bUID ([\d:*,]+)/i.exec(args.slice(1).join(' '))
        const since = /\bSINCE "?(\d+)-(\w+)-(\d+)"?/i.exec(rest)
        const from = since ? Date.UTC(Number(since[3]), MONTHS.indexOf(since[2]), Number(since[1])) : -Infinity
        const wanted = set ? inSet(set[1], uids) : new Set(uids)
        const found = messages.filter((m) => wanted.has(m.uid) && (m.at ?? new Date()).getTime() >= from)
        return say(`* SEARCH ${found.map((m) => m.uid).join(' ')}`.trimEnd()), say(`${tag} OK Done`)
      }
      if (command === 'UID' && args[0]?.toUpperCase() === 'FETCH') {
        const wanted = inSet(args[1], uids)
        for (const [i, m] of messages.entries()) {
          if (!wanted.has(m.uid)) continue
          const raw = Buffer.isBuffer(m.raw) ? m.raw : Buffer.from(m.raw, 'utf8')
          const parts = [`UID ${m.uid}`]
          if (/RFC822\.SIZE/i.test(rest)) parts.push(`RFC822.SIZE ${m.says ?? raw.length}`)
          if (/INTERNALDATE/i.test(rest)) parts.push(`INTERNALDATE "${internalDate(m.at ?? new Date())}"`)
          const part = /BODY(?:\.PEEK)?\[(HEADER)?\](<(\d+)\.(\d+)>)?/i.exec(rest)
          if (!part) {
            say(`* ${i + 1} FETCH (${parts.join(' ')})`)
            continue
          }
          const head = raw.indexOf('\r\n\r\n')
          const content = part[1] ? raw.subarray(0, head < 0 ? raw.length : head + 4) : raw
          const from = Number(part[3] ?? 0)
          const bytes = part[2] ? content.subarray(from, from + Number(part[4])) : content
          socket.write(`* ${i + 1} FETCH (${parts.join(' ')} BODY[${part[1] ?? ''}]${part[2] ? `<${from}>` : ''} {${bytes.length}}\r\n`)
          socket.write(bytes)
          socket.write(')\r\n')
        }
        return say(`${tag} OK Done`)
      }
      return say(`${tag} BAD This made-up server doesn’t know ${command}`)
    }
    function hear(chunk: Buffer): void {
      buffer += chunk.toString('latin1')
      for (;;) {
        if (waiting) {
          if (buffer.length < waiting.left) return
          const line: string = waiting.line + buffer.slice(0, waiting.left)
          buffer = buffer.slice(waiting.left)
          waiting = null
          const end = buffer.indexOf('\r\n')
          if (end < 0) return
          const more = buffer.slice(0, end)
          buffer = buffer.slice(end + 2)
          run(line + more)
          continue
        }
        const end = buffer.indexOf('\r\n')
        if (end < 0) return
        const line = buffer.slice(0, end)
        buffer = buffer.slice(end + 2)
        if (auth) {
          const tag: string = auth
          auth = null
          const [, username, password] = Buffer.from(line, 'base64').toString().split('\0')
          enter(tag, username, password)
          continue
        }
        const literal = /\{(\d+)(\+?)\}$/.exec(line)
        if (literal) {
          if (!literal[2]) say('+ Go on')
          waiting = { line: line.slice(0, literal.index), left: Number(literal[1]) }
          continue
        }
        run(line)
      }
    }
    sockets.add(first)
    first.on('close', () => sockets.delete(first))
    first.on('error', () => undefined)
    socket.on('data', hear)
    say(`* OK [CAPABILITY ${capability()}] A made-up server is ready`)
  }

  const direct = (options.tls ?? 'direct') === 'direct'
  const server: Server = direct ? createTlsServer({ key: options.key, cert: options.cert }, (s) => serve(s, true)) : createPlainServer((s) => serve(s, false))
  server.on('tlsClientError', () => undefined)
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  return {
    port: (server.address() as { port: number }).port,
    commands,
    folders,
    open: () => sockets.size,
    drop: () => sockets.forEach((s) => s.destroy()),
    close: () => {
      sockets.forEach((s) => s.destroy())
      return new Promise((resolve) => server.close(() => resolve()))
    }
  }
}
