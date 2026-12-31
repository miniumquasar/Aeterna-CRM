/**
 * A tiny local mail server for the SMTP tests: STARTTLS (or none), AUTH
 * PLAIN and LOGIN with one username and password, the addresses it refuses,
 * and the message kept for the test to read. Only what nodemailer sends is understood; it is a test
 * double, not a mail server.
 */
import { createServer, type Server, type Socket } from 'node:net'
import { TLSSocket } from 'node:tls'

export interface Received {
  from: string
  to: string[]
  raw: string
  user: string | undefined
  secure: boolean
}

export interface MailServer {
  port: number
  received: Received[]
  close(): Promise<void>
}

export async function mailServer(opts: { key: string; cert: string; offerTls?: boolean; username: string; password: string; refuses?: readonly string[] }): Promise<MailServer> {
  const received: Received[] = []
  const sockets = new Set<Socket>()
  const serve = (socket: Socket, secure: boolean): void => {
    sockets.add(socket)
    socket.on('close', () => sockets.delete(socket))
    let buffer = ''
    let from = ''
    let to: string[] = []
    let user: string | undefined
    let data: string[] | null = null
    let loginUser: string | null = null
    let expectLoginPassword = false
    const say = (line: string): void => {
      socket.write(`${line}\r\n`)
    }
    const ehlo = (): void => {
      const lines = ['250-test.example', '250-8BITMIME', '250-AUTH PLAIN LOGIN']
      if (!secure && opts.offerTls !== false) lines.push('250-STARTTLS')
      lines.push('250 OK')
      say(lines.join('\r\n'))
    }
    const checkAuth = (u: string, p: string): void => {
      if (u === opts.username && p === opts.password) {
        user = u
        say('235 2.7.0 Authentication successful')
      } else say('535 5.7.8 Invalid username or password')
    }
    if (!secure) say('220 test.example ESMTP ready')
    socket.on('data', (chunk: Buffer) => {
      buffer += chunk.toString('utf8')
      for (;;) {
        const nl = buffer.indexOf('\r\n')
        if (nl < 0) break
        const line = buffer.slice(0, nl)
        buffer = buffer.slice(nl + 2)
        if (data) {
          if (line === '.') {
            received.push({ from, to, raw: data.join('\r\n'), user, secure })
            data = null
            say('250 2.0.0 Queued as test-1@test.example')
          } else data.push(line.startsWith('..') ? line.slice(1) : line)
          continue
        }
        if (expectLoginPassword) {
          expectLoginPassword = false
          checkAuth(loginUser ?? '', Buffer.from(line, 'base64').toString('utf8'))
          continue
        }
        if (loginUser === '' ) {
          loginUser = Buffer.from(line, 'base64').toString('utf8')
          expectLoginPassword = true
          say('334 UGFzc3dvcmQ6')
          continue
        }
        const upper = line.toUpperCase()
        if (upper.startsWith('EHLO') || upper.startsWith('HELO')) ehlo()
        else if (upper === 'STARTTLS') {
          if (secure || opts.offerTls === false) {
            say('454 4.7.0 TLS not available')
            continue
          }
          say('220 2.0.0 Ready to start TLS')
          socket.removeAllListeners('data')
          const tls = new TLSSocket(socket, { isServer: true, key: opts.key, cert: opts.cert })
          serve(tls as unknown as Socket, true)
        } else if (upper.startsWith('AUTH PLAIN')) {
          const parts = Buffer.from(line.slice('AUTH PLAIN'.length).trim(), 'base64').toString('utf8').split('\0')
          checkAuth(parts[1] ?? '', parts[2] ?? '')
        } else if (upper.startsWith('AUTH LOGIN')) {
          loginUser = ''
          say('334 VXNlcm5hbWU6')
        } else if (upper.startsWith('MAIL FROM:')) {
          from = line.slice('MAIL FROM:'.length).trim().replace(/^<|>.*$/g, '')
          to = []
          say('250 2.1.0 OK')
        } else if (upper.startsWith('RCPT TO:')) {
          const address = line.slice('RCPT TO:'.length).trim().replace(/^<|>.*$/g, '')
          if (opts.refuses?.includes(address)) {
            say('550 5.1.1 No such mailbox')
            continue
          }
          to.push(address)
          say('250 2.1.5 OK')
        } else if (upper === 'DATA') {
          data = []
          say('354 End data with <CR><LF>.<CR><LF>')
        } else if (upper === 'QUIT') {
          say('221 2.0.0 Bye')
          socket.end()
        } else if (upper === 'RSET' || upper === 'NOOP') say('250 2.0.0 OK')
        else say('500 5.5.1 Command not recognised')
      }
    })
    socket.on('error', () => undefined)
  }
  const server: Server = createServer((socket) => serve(socket, false))
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()))
  const port = (server.address() as { port: number }).port
  return {
    port,
    received,
    close: () =>
      new Promise<void>((resolve) => {
        for (const s of sockets) s.destroy()
        server.close(() => resolve())
      })
  }
}
