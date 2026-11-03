/**
 * The Companies House stream's own connection (companies-house/stream.ts,
 * `fetchConnect` and the Streamer's default): through Chromium's network
 * stack, and so the PC's proxy (OD-16, 04_TRD.md §10.6), its body read as
 * it arrives into whole lines, given up after two minutes of silence, and
 * quiet once closed. No network: Electron's net.fetch is a stand-in here,
 * answering with a body the test writes piece by piece.
 */
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { fetchConnect, SILENT_MS, Streamer, type ChStreamEvent, type ConnectHandlers, type StreamFetch } from '@main/integrations/companies-house/stream'

/** A reply Companies House is writing: its status, and a body the test adds to, ends or breaks. */
interface Reply {
  status: number
  body: ReadableStream<Uint8Array>
  write(text: string | Uint8Array): void
  end(): void
  fail(message: string): void
  /** True once the app has stopped reading it. */
  cancelled: boolean
}

function reply(status = 200, signal?: AbortSignal | null): Reply {
  let into: ReadableStreamDefaultController<Uint8Array> | null = null
  const r: Reply = {
    status,
    cancelled: false,
    body: new ReadableStream<Uint8Array>({
      start: (c) => {
        into = c
      },
      cancel: () => {
        r.cancelled = true
      }
    }),
    // Anything written after the app stopped reading goes nowhere, as on the wire.
    write: (text) => {
      if (!r.cancelled && !signal?.aborted) into?.enqueue(typeof text === 'string' ? new TextEncoder().encode(text) : text)
    },
    end: () => into?.close(),
    fail: (message) => into?.error(new TypeError(message))
  }
  // As Chromium does: a call given up mid-reply breaks off its body.
  signal?.addEventListener('abort', () => {
    try {
      into?.error(new DOMException('This operation was aborted', 'AbortError'))
    } catch {
      /* already over */
    }
  })
  return r
}

/** Electron's net.fetch, played here: every call it gets, answered with a reply the test then writes. */
const net = vi.hoisted(() => ({
  calls: [] as Array<{ url: string; init: RequestInit }>,
  replies: [] as Reply[],
  status: 200
}))
vi.mock('electron', () => ({
  net: {
    fetch: async (url: string, init: RequestInit) => {
      net.calls.push({ url, init })
      const r = reply(net.status, init.signal)
      net.replies.push(r)
      return { status: r.status, body: r.body }
    }
  }
}))
afterEach(() => {
  net.calls = []
  net.replies = []
  net.status = 200
  vi.useRealTimers()
})

/** What a connection heard, in order. */
function listener(): { heard: string[]; handlers: ConnectHandlers } {
  const heard: string[] = []
  return {
    heard,
    handlers: {
      onStatus: (code) => heard.push(`status ${code}`),
      onLine: (line) => heard.push(`line ${line}`),
      onEnd: () => heard.push('end'),
      onError: (message) => heard.push(`error ${message}`)
    }
  }
}

const turn = (): Promise<void> => new Promise((r) => setImmediate(r))

/**
 * Waits, a turn at a time, for something to have happened (Electron is
 * loaded when a stream opens, which takes a moment), by the real clock, so
 * it waits the same under faked timers.
 */
async function until(happened: () => boolean, what: string): Promise<void> {
  const start = Date.now()
  while (!happened() && Date.now() - start < 5_000) await turn()
  expect(happened(), what).toBe(true)
}

const opened = (n: number): Promise<void> => until(() => net.calls.length >= n, `net.fetch called ${n} times`)

/** Gives the reading loop time to do anything more it was going to (to show it doesn't). */
const settle = async (): Promise<void> => {
  for (let i = 0; i < 20; i++) await turn()
}

const event = (timepoint: number, companyNumber: string, name: string): string =>
  JSON.stringify({ resource_kind: 'filing-history', resource_id: `MzAw${timepoint}`, resource_uri: `/company/${companyNumber}/filing-history/MzAw${timepoint}`, data: { description: name }, event: { timepoint, published_at: '2026-10-27T10:00:00', type: 'changed' } })

describe('the stream’s way out (OD-16)', () => {
  it('opens each stream through Electron’s net.fetch by default, so the PC’s proxy settings apply, keeping nothing in the HTTP cache and following no redirect', async () => {
    const events: ChStreamEvent[] = []
    const streamer = new Streamer({ base: 'https://stream.companieshouse.gov.uk', onEvent: (e) => events.push(e) })
    streamer.start('a-made-up-stream-key-012345', ['/filings'], { '/filings': 41 })
    await opened(1)
    const [{ url, init }] = net.calls
    expect(url).toBe('https://stream.companieshouse.gov.uk/filings?timepoint=41')
    expect(init).toMatchObject({ method: 'GET', cache: 'no-store', redirect: 'error', headers: { Authorization: `Basic ${Buffer.from('a-made-up-stream-key-012345:').toString('base64')}`, Accept: 'application/json' } })
    expect(init.signal?.aborted).toBe(false)
    await until(() => streamer.status().find((s) => s.endpoint === '/filings')?.status === 'connected', 'the stream connected')

    // One event split across three pieces, a pound sign split between two of them, then the heartbeat.
    const line = `${event(42, '01234567', 'Accounts for £1 company')}\n`
    const bytes = new TextEncoder().encode(line)
    const pound = bytes.indexOf(0xc2)
    const [first, second, third] = [bytes.slice(0, 20), bytes.slice(20, pound + 1), bytes.slice(pound + 1)]
    net.replies[0].write(first)
    net.replies[0].write(second)
    await settle()
    expect(events).toEqual([])
    net.replies[0].write(third)
    net.replies[0].write('heartbeat\n')
    await until(() => events.length > 0, 'the event arrived')
    await settle()
    expect(events.map((e) => [e.timepoint, e.resourceUri, e.data.description])).toEqual([[42, '/company/01234567/filing-history/MzAw42', 'Accounts for £1 company']])
    expect(streamer.timepoints()).toEqual({ '/filings': 42 })

    streamer.stop()
    expect(init.signal?.aborted).toBe(true)
  })

  it('hands on whole lines as they come, ends when the body does, and says what broke a connection', async () => {
    const connect = fetchConnect()
    const a = listener()
    connect('https://stream.companieshouse.gov.uk/filings', {}, a.handlers)
    await opened(1)
    net.replies[0].write('one\ntw')
    await until(() => a.heard.includes('line one'), 'the first line')
    net.replies[0].write('o\nthree, never finished')
    net.replies[0].end()
    await until(() => a.heard.includes('end'), 'the first stream ended')
    expect(a.heard).toEqual(['status 200', 'line one', 'line two', 'end'])

    const b = listener()
    connect('https://stream.companieshouse.gov.uk/officers', {}, b.handlers)
    await opened(2)
    net.replies[1].write('one\n')
    await until(() => b.heard.includes('line one'), 'the second stream’s line')
    net.replies[1].fail('net::ERR_CONNECTION_RESET')
    await until(() => b.heard.length === 3, 'the second stream broke')
    expect(b.heard).toEqual(['status 200', 'line one', 'error net::ERR_CONNECTION_RESET'])

    const c = listener()
    const refused: StreamFetch = async () => {
      throw new TypeError('net::ERR_PROXY_CONNECTION_FAILED')
    }
    fetchConnect(refused)('https://stream.companieshouse.gov.uk/charges', {}, c.handlers)
    await until(() => c.heard.length > 0, 'the third stream failed')
    await settle()
    expect(c.heard).toEqual(['error net::ERR_PROXY_CONNECTION_FAILED'])
  })

  it('gives the status alone when Companies House says no, and stops reading', async () => {
    net.status = 401
    const a = listener()
    fetchConnect()('https://stream.companieshouse.gov.uk/filings', {}, a.handlers)
    await opened(1)
    await until(() => net.replies[0].cancelled, 'the reply was cancelled')
    await settle()
    expect(a.heard).toEqual(['status 401'])
  })

  it('hears nothing more once closed, and gives the call up', async () => {
    const a = listener()
    const connection = fetchConnect()('https://stream.companieshouse.gov.uk/filings', {}, a.handlers)
    await opened(1)
    net.replies[0].write('one\n')
    await until(() => a.heard.includes('line one'), 'the first line')
    connection.close()
    expect(net.calls[0].init.signal?.aborted).toBe(true)
    net.replies[0].write('two\n')
    await settle()
    expect(a.heard).toEqual(['status 200', 'line one'])

    // Closed before Companies House answered at all.
    const b = listener()
    fetchConnect()('https://stream.companieshouse.gov.uk/officers', {}, b.handlers).close()
    await opened(2)
    await until(() => net.replies[1].cancelled, 'the late reply was cancelled')
    await settle()
    expect(b.heard).toEqual([])
  })

  it('gives a connection up after two minutes with nothing, not even the heartbeat, each piece starting the two minutes again', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
    expect(SILENT_MS).toBe(120_000)
    const a = listener()
    fetchConnect()('https://stream.companieshouse.gov.uk/filings', {}, a.handlers)
    await opened(1)
    await until(() => a.heard.includes('status 200'), 'the stream connected')
    await vi.advanceTimersByTimeAsync(SILENT_MS - 1_000)
    net.replies[0].write('heartbeat\n')
    await until(() => a.heard.includes('line heartbeat'), 'the heartbeat')
    await vi.advanceTimersByTimeAsync(SILENT_MS - 1_000)
    await settle()
    expect(a.heard).toEqual(['status 200', 'line heartbeat'])
    await vi.advanceTimersByTimeAsync(1_000)
    await until(() => a.heard.length === 3, 'the stream was given up')
    expect(a.heard).toEqual(['status 200', 'line heartbeat', 'error No data from Companies House for two minutes'])
    expect(net.calls[0].init.signal?.aborted).toBe(true)

    // No answer at all for two minutes.
    const silentFetch: StreamFetch = (_url, init) => new Promise((_resolve, reject) => init.signal?.addEventListener('abort', () => reject(new DOMException('This operation was aborted', 'AbortError'))))
    const b = listener()
    fetchConnect(silentFetch)('https://stream.companieshouse.gov.uk/officers', {}, b.handlers)
    await vi.advanceTimersByTimeAsync(SILENT_MS)
    await until(() => b.heard.length > 0, 'the silent call was given up')
    expect(b.heard).toEqual(['error No data from Companies House for two minutes'])
  })

  it('opens no connection of its own beside Chromium’s, which would go round the proxy', () => {
    const code = readFileSync(resolve(__dirname, '../../../src/main/integrations/companies-house/stream.ts'), 'utf8')
    expect(code).not.toMatch(/from 'node:(https?|net|tls)'|require\('(node:)?(https?|net|tls)'\)/)
  })
})
