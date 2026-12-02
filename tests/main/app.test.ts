import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { isAllowedExternalUrl } from '@main/app/external-links'
import { DATA_DIR_IGNORED_WARNING, dataDirOverride, dataPathsFor, resolveDataRoot } from '@main/app/paths'
import { createMemoryLogger } from '@main/app/logger'
import {
  answerStartupProbe,
  STARTUP_PROBE_ANSWERED,
  STARTUP_PROBE_REFUSED,
  STARTUP_PROBE_SWITCH,
  startupProbeAsked,
  startupProbeLine,
  startupProbeToken
} from '@main/app/startup-probe'
import {
  answerAppScheme,
  APP_CONTENT_SECURITY_POLICY,
  APP_PAGE_URL,
  appPageFor,
  HANG_ASK_DELAY_MS,
  isUrlOfAppPage,
  mayReloadAfterCrash,
  resolveAppFile,
  watchForHang
} from '@main/app/window'
import { startupErrorHtml } from '@main/startup/error-window'
import { StartupFailure, StartupRunner } from '@main/startup/steps'
import type { Db } from '@main/db/connection'
import { HELD_PAYLOAD_CONTEXT } from '@main/import/core/project'
import { HELD_EXPIRY } from '@main/ipc/import'
import { registerAllHandlers } from '@main/ipc/register-all'
import { clearHandlers } from '@main/ipc/registry'
import { clearJobs, intervalJob, registerJob, registeredJobs, startJobs } from '@main/jobs'
import { encryptField } from '@main/security/field-crypto'
import { createTestDb } from '../helpers/db'
import { PRODUCT_NAME } from '@shared/product'
import { readFileSync } from 'node:fs'
import { join, resolve, sep } from 'node:path'
import { pathToFileURL } from 'node:url'

describe('external links', () => {
  it.each([
    ['https://www.gov.uk/log-in-file-self-assessment-tax-return', true],
    ['https://find-and-update.company-information.service.gov.uk/company/01234567', true],
    ['https://www.companieshouse.gov.uk/', true],
    ['https://ollama.com/download', true],
    ['https://bitopi.co.uk/', true],
    ['mailto:client@example.co.uk?subject=Accounts', true],
    ['https://wa.me/447555221010', true],
    ['https://login.microsoftonline.com/common/oauth2/v2.0/authorize?client_id=x', true],
    ['https://microsoftonline.com.evil.example/', false],
    ['http://www.gov.uk/', false],
    ['https://gov.uk.evil.example/', false],
    ['https://evilgov.uk/', false],
    ['https://user:pass@www.gov.uk/', false],
    ['file:///C:/Windows/System32/cmd.exe', false],
    ['javascript:alert(1)', false],
    // The support number is copyable text, not a link (OD-14 (b)).
    ['tel:07555221010', false],
    ['https://example.com/', false],
    ['not a url', false]
  ])('%s → %s', (url, allowed) => {
    expect(isAllowedExternalUrl(url)).toBe(allowed)
  })
})

describe('the app’s own page', () => {
  const page = resolve('/app/out/renderer/index.html')
  const built = appPageFor({ devServerUrl: null })
  const href = pathToFileURL(page).href

  it.each([
    ['the built index.html’s file:// address', href, false],
    ['its file:// address at a route', `${href}#/clientFile?clientId=4`, false],
    ['its file:// address at the unlock route', `${href}#/unlock`, false],
    ['its file:// address with a query', `${href}?x=1`, false],
    ['a longer name that starts the same', `${href}.evil.html`, false],
    ['a sibling page', pathToFileURL(resolve('/app/out/renderer/other.html')).href, false],
    ['a page in a folder below', pathToFileURL(resolve('/app/out/renderer/index.html/x.html')).href, false],
    ['the same path over https', `https://app${new URL(href).pathname}`, false],
    ['the app scheme’s page', 'aeterna://app/index.html', true],
    ['the app scheme’s page at a route', 'aeterna://app/index.html#/clientFile?clientId=4', true],
    ['the app scheme’s page with a query', 'aeterna://app/index.html?x=1', true],
    ['the app scheme’s page at the unlock route', 'aeterna://app/index.html#/unlock', true],
    ['another file on the app scheme', 'aeterna://app/assets/index.js', false],
    ['the app scheme’s root', 'aeterna://app/', false],
    ['another host on the app scheme', 'aeterna://evil/index.html', false],
    ['a user on the app scheme', 'aeterna://u@app/index.html', false],
    ['a port on the app scheme', 'aeterna://app:1/index.html', false],
    ['a longer name on the app scheme', 'aeterna://app/index.html.evil', false],
    ['the page over https', 'https://app/index.html', false]
  ])('built: %s', (_label, url, allowed) => {
    expect(isUrlOfAppPage(url, built)).toBe(allowed)
  })

  it('is loaded from the app scheme, and the trusted-sender check passes for it', () => {
    expect(APP_PAGE_URL).toBe('aeterna://app/index.html')
    // index.ts: isTrustedSender is a top frame whose URL isAppUrl accepts; the URL a frame reports carries its #route.
    expect(isUrlOfAppPage(`${APP_PAGE_URL}#/home`, built)).toBe(true)
    expect(isUrlOfAppPage(`${APP_PAGE_URL}#/home`, null)).toBe(false)
  })

  describe('files served on the app scheme', () => {
    const dir = resolve('/app/out/renderer')

    it.each([
      ['the page', 'aeterna://app/index.html', join(dir, 'index.html')],
      ['a script, query and route ignored', 'aeterna://app/assets/index-KkabHd5b.js?v=1#x', join(dir, 'assets', 'index-KkabHd5b.js')],
      ['an encoded space', 'aeterna://app/assets/a%20b.woff2', join(dir, 'assets', 'a b.woff2')]
    ])('serves %s', (_label, url, file) => {
      expect(resolveAppFile(dir, url)).toBe(file)
    })

    it.each([
      ['a .. segment', 'aeterna://app/../main/index.js'],
      ['a .. segment further in', 'aeterna://app/assets/../../preload/index.js'],
      ['a .. segment at the end', 'aeterna://app/assets/..'],
      ['an encoded .. segment', 'aeterna://app/%2e%2e/main/index.js'],
      ['a half-encoded .. segment', 'aeterna://app/.%2E/main/index.js'],
      ['an encoded slash with ..', 'aeterna://app/assets%2f..%2f..%2fmain%2findex.js'],
      ['a backslash', 'aeterna://app/assets\\..\\..\\main\\index.js'],
      ['an encoded backslash', 'aeterna://app/assets%5c..%5cindex.html'],
      ['a . segment', 'aeterna://app/./index.html'],
      ['an encoded NUL', 'aeterna://app/index.html%00.js'],
      ['a broken escape', 'aeterna://app/%E0%A4%A'],
      ['the root folder', 'aeterna://app/'],
      ['a folder', 'aeterna://app/assets/'],
      ['an empty segment', 'aeterna://app/assets//index.js'],
      ['another host', 'aeterna://evil/index.html'],
      ['a user', 'aeterna://u@app/index.html'],
      ['a port', 'aeterna://app:8080/index.html'],
      ['another scheme', 'file:///app/out/renderer/index.html'],
      ['https', 'https://app/index.html'],
      ['not a URL', 'not a url']
    ])('refuses %s', (_label, url) => {
      expect(resolveAppFile(dir, url)).toBeNull()
    })

    it('never answers with a file outside the renderer folder', () => {
      for (const url of ['aeterna://app/index.html', 'aeterna://app/assets/x.css', 'aeterna://app/a/b/c.png']) {
        const file = resolveAppFile(dir, url)
        expect(file?.startsWith(dir + sep)).toBe(true)
      }
    })
  })

  describe('the Content-Security-Policy header', () => {
    const dir = resolve('/app/out/renderer')
    const csp = (res: Response): string | null => res.headers.get('content-security-policy')

    it('is the same policy as the page’s meta tag', () => {
      const html = readFileSync(resolve('src/renderer/index.html'), 'utf8')
      const meta = /<meta\s+http-equiv="Content-Security-Policy"\s+content="([^"]*)"\s*\/>/.exec(html)
      expect(meta?.[1]).toBe(APP_CONTENT_SECURITY_POLICY)
    })

    it('comes with a file the scheme serves, keeping its status, headers and body', async () => {
      const fetched: string[] = []
      const fetchFile = async (url: string): Promise<Response> => {
        fetched.push(url)
        return new Response('console.log(1)', { status: 200, headers: { 'content-type': 'text/javascript' } })
      }
      const res = await answerAppScheme(dir, 'aeterna://app/assets/index.js', fetchFile)
      expect(fetched).toEqual([pathToFileURL(join(dir, 'assets', 'index.js')).href])
      expect(res.status).toBe(200)
      expect(res.headers.get('content-type')).toBe('text/javascript')
      expect(csp(res)).toBe(APP_CONTENT_SECURITY_POLICY)
      expect(await res.text()).toBe('console.log(1)')
    })

    it('comes with a refusal, which never reads a file', async () => {
      const refused: string[] = []
      const fetchFile = vi.fn(async () => new Response('secret'))
      const res = await answerAppScheme(dir, 'aeterna://app/../main/index.js', fetchFile, (url) => void refused.push(url))
      expect(fetchFile).not.toHaveBeenCalled()
      expect(refused).toEqual(['aeterna://app/../main/index.js'])
      expect(res.status).toBe(404)
      expect(csp(res)).toBe(APP_CONTENT_SECURITY_POLICY)
    })

    it('comes with the 404 for a file that can’t be read', async () => {
      const res = await answerAppScheme(dir, 'aeterna://app/missing.js', () => Promise.reject(new Error('ENOENT')))
      expect(res.status).toBe(404)
      expect(csp(res)).toBe(APP_CONTENT_SECURITY_POLICY)
    })

    it('replaces any policy the fetched file came with', async () => {
      const res = await answerAppScheme(dir, 'aeterna://app/index.html', async () => new Response('<html>', { headers: { 'content-security-policy': "default-src *" } }))
      expect(csp(res)).toBe(APP_CONTENT_SECURITY_POLICY)
    })
  })

  it('accepts only the dev server’s own origin when run from source', () => {
    const dev = appPageFor({ devServerUrl: 'http://localhost:5173/' })
    expect(isUrlOfAppPage('http://localhost:5173/#/home', dev)).toBe(true)
    expect(isUrlOfAppPage('http://localhost:5174/', dev)).toBe(false)
    expect(isUrlOfAppPage('https://localhost:5173/', dev)).toBe(false)
    expect(isUrlOfAppPage('not a url', dev)).toBe(false)
    expect(isUrlOfAppPage('http://localhost:5173/', null)).toBe(false)
  })

  it('reloads after a crash, but not round and round', () => {
    const crashes: number[] = []
    expect([0, 1000, 2000].map((t) => mayReloadAfterCrash(crashes, t))).toEqual([true, true, true])
    expect(mayReloadAfterCrash(crashes, 3000)).toBe(false)
    expect(mayReloadAfterCrash([], 0)).toBe(true)
    const old = [0, 1000, 2000]
    expect(mayReloadAfterCrash(old, 70_000)).toBe(true)
  })
})

describe('the unlock window', () => {
  type Handler = (request: { url: string }) => Promise<Response> | Response
  function fakeElectron(opts: { handled: boolean }) {
    const loaded: string[] = []
    const closed: Array<() => void> = []
    const handlers = new Map<string, Handler>()
    const fetched: string[] = []
    const electron = {
      app: { isPackaged: true },
      ipcMain: { handle: vi.fn(), removeHandler: vi.fn() },
      net: { fetch: vi.fn(async (url: string) => { fetched.push(url); return new Response('file') }) },
      protocol: {
        isProtocolHandled: vi.fn(() => opts.handled),
        handle: vi.fn((scheme: string, h: Handler) => void handlers.set(scheme, h)),
        unhandle: vi.fn((scheme: string) => void handlers.delete(scheme))
      },
      BrowserWindow: class {
        webContents = {}
        on(event: string, fn: () => void): void {
          if (event === 'closed') closed.push(fn)
        }
        once(): void {}
        isDestroyed(): boolean {
          return true
        }
        loadURL(url: string): Promise<void> {
          loaded.push(url)
          return Promise.resolve()
        }
        loadFile(): Promise<void> {
          throw new Error('The unlock window must not load a file:// page.')
        }
      },
      dialog: {},
      shell: {}
    }
    return { electron, loaded, closed, handlers, fetched }
  }

  async function open(opts: { handled: boolean; devServerUrl?: string }) {
    const fake = fakeElectron(opts)
    vi.resetModules()
    vi.doMock('electron', () => ({ ...fake.electron, default: fake.electron }))
    const { openUnlockWindow } = await import('@main/backup/unlock-window')
    const rendererFile = resolve('/app/out/renderer/index.html')
    const result = openUnlockWindow({
      paths: dataPathsFor(resolve('/data')),
      log: createMemoryLogger(),
      now: new Date(),
      problem: 'missing_key',
      message: 'The key file is missing.',
      window: { preloadPath: '/app/out/preload/index.js', rendererFile, devServerUrl: opts.devServerUrl ?? null }
    })
    await vi.waitFor(() => expect(fake.loaded.length).toBe(1))
    return { ...fake, result, rendererFile }
  }

  afterEach(() => {
    vi.doUnmock('electron')
    vi.resetModules()
  })

  it('loads the app scheme’s page at #/unlock and answers the scheme from the renderer folder only', async () => {
    const w = await open({ handled: false })
    expect(w.loaded).toEqual([`${APP_PAGE_URL}#/unlock`])
    const serve = w.handlers.get('aeterna')
    expect(serve).toBeDefined()
    const served = await serve!({ url: 'aeterna://app/assets/index.js' })
    expect(w.fetched).toEqual([pathToFileURL(resolve('/app/out/renderer/assets/index.js')).href])
    expect(served.headers.get('content-security-policy')).toBe(APP_CONTENT_SECURITY_POLICY)
    const refused = await serve!({ url: 'aeterna://app/%2e%2e/secret.txt' })
    expect(refused.status).toBe(404)
    expect(refused.headers.get('content-security-policy')).toBe(APP_CONTENT_SECURITY_POLICY)
    expect((await serve!({ url: 'aeterna://evil/index.html' })).status).toBe(404)
    expect(w.fetched).toHaveLength(1)
    // Closing the window resolves null and removes the handler, so the main window can install its own.
    w.closed.forEach((fn) => fn())
    await expect(w.result).resolves.toBeNull()
    expect(w.electron.protocol.unhandle).toHaveBeenCalledWith('aeterna')
    expect(w.handlers.size).toBe(0)
  })

  it('leaves a handler that is already installed alone', async () => {
    const w = await open({ handled: true })
    expect(w.loaded).toEqual([`${APP_PAGE_URL}#/unlock`])
    expect(w.electron.protocol.handle).not.toHaveBeenCalled()
    w.closed.forEach((fn) => fn())
    await expect(w.result).resolves.toBeNull()
    expect(w.electron.protocol.unhandle).not.toHaveBeenCalled()
  })

  it('run from source, loads the dev server and serves no scheme', async () => {
    const w = await open({ handled: false, devServerUrl: 'http://localhost:5173/' })
    expect(w.loaded).toEqual(['http://localhost:5173/#/unlock'])
    expect(w.electron.protocol.handle).not.toHaveBeenCalled()
    w.closed.forEach((fn) => fn())
    await expect(w.result).resolves.toBeNull()
  })
})

describe('a page that stops responding', () => {
  beforeEach(() => vi.useFakeTimers())
  afterEach(() => vi.useRealTimers())

  function setUp(answers: ('wait' | 'reload')[]) {
    const log = createMemoryLogger()
    const signals: AbortSignal[] = []
    const onPageHung = vi.fn()
    const reload = vi.fn()
    const ask = vi.fn((signal: AbortSignal) => {
      signals.push(signal)
      const answer = answers.shift()
      // With no answer ready the question stays open until the page answers (the signal closes it).
      return answer ? Promise.resolve(answer) : new Promise<'wait' | 'reload'>((done) => signal.addEventListener('abort', () => done('wait')))
    })
    return { log, signals, onPageHung, reload, ask, hang: watchForHang({ log, onPageHung, ask, reload }) }
  }
  const text = (log: { lines: string[] }): string => log.lines.join('\n')

  it('is logged and reported at once, and nothing is asked for ten seconds', async () => {
    const t = setUp([])
    t.hang.unresponsive()
    t.hang.unresponsive()
    expect(text(t.log)).toMatch(/The page stopped responding\./)
    expect(t.onPageHung).toHaveBeenCalledTimes(1)
    await vi.advanceTimersByTimeAsync(HANG_ASK_DELAY_MS - 1)
    expect(t.ask).not.toHaveBeenCalled()
    expect(HANG_ASK_DELAY_MS).toBe(10_000)
  })

  it('asks nothing when the page answers again in time, and logs that it did', async () => {
    const t = setUp([])
    t.hang.unresponsive()
    await vi.advanceTimersByTimeAsync(5_000)
    t.hang.responsive()
    await vi.advanceTimersByTimeAsync(60_000)
    expect(t.ask).not.toHaveBeenCalled()
    expect(t.reload).not.toHaveBeenCalled()
    expect(text(t.log)).toMatch(/The page is responding again\./)
  })

  it('logs nothing for a page that was never stuck', () => {
    const t = setUp([])
    t.hang.responsive()
    expect(t.log.lines).toEqual([])
  })

  it('offers Wait or Reload after the delay, and reloads when asked', async () => {
    const t = setUp(['reload'])
    t.hang.unresponsive()
    await vi.advanceTimersByTimeAsync(HANG_ASK_DELAY_MS)
    expect(t.ask).toHaveBeenCalledTimes(1)
    expect(t.reload).toHaveBeenCalledTimes(1)
    await vi.advanceTimersByTimeAsync(60_000)
    expect(t.ask).toHaveBeenCalledTimes(1)
  })

  it('asks again after each wait, while the page stays stuck', async () => {
    const t = setUp(['wait', 'wait', 'reload'])
    t.hang.unresponsive()
    await vi.advanceTimersByTimeAsync(HANG_ASK_DELAY_MS)
    expect(t.ask).toHaveBeenCalledTimes(1)
    expect(t.reload).not.toHaveBeenCalled()
    await vi.advanceTimersByTimeAsync(HANG_ASK_DELAY_MS)
    expect(t.ask).toHaveBeenCalledTimes(2)
    await vi.advanceTimersByTimeAsync(HANG_ASK_DELAY_MS)
    expect(t.ask).toHaveBeenCalledTimes(3)
    expect(t.reload).toHaveBeenCalledTimes(1)
    expect(t.onPageHung).toHaveBeenCalledTimes(1)
  })

  it('closes an open question when the page answers again, and reloads nothing', async () => {
    const t = setUp([])
    t.hang.unresponsive()
    await vi.advanceTimersByTimeAsync(HANG_ASK_DELAY_MS)
    expect(t.signals[0].aborted).toBe(false)
    t.hang.responsive()
    expect(t.signals[0].aborted).toBe(true)
    await vi.advanceTimersByTimeAsync(60_000)
    expect(t.ask).toHaveBeenCalledTimes(1)
    expect(t.reload).not.toHaveBeenCalled()
  })

  it('waits when the question can’t be shown, and reports a second hang afresh', async () => {
    const log = createMemoryLogger()
    const onPageHung = vi.fn()
    const reload = vi.fn()
    const hang = watchForHang({ log, onPageHung, reload, ask: () => Promise.reject(new Error('no window')) })
    hang.unresponsive()
    await vi.advanceTimersByTimeAsync(HANG_ASK_DELAY_MS)
    expect(reload).not.toHaveBeenCalled()
    hang.clear()
    await vi.advanceTimersByTimeAsync(60_000)
    hang.unresponsive()
    expect(onPageHung).toHaveBeenCalledTimes(2)
    hang.clear()
  })
})

describe('data folder', () => {
  it('lives under appData as AETERNA CRM, unless AETERNA_DATA_DIR says otherwise', () => {
    expect(resolveDataRoot('/home/u/.config', {})).toBe(join('/home/u/.config', 'AETERNA CRM'))
    expect(resolveDataRoot('/x', { AETERNA_DATA_DIR: '/tmp/smoke-1' })).toBe('/tmp/smoke-1')
    expect(resolveDataRoot('/x', { AETERNA_DATA_DIR: 'relative/dir' })).toBe(resolve('relative/dir'))
    const p = dataPathsFor('/data')
    expect(p).toMatchObject({ database: join('/data', 'aeterna.db'), keyFile: join('/data', 'database-key.json'), startupLog: join('/data', 'logs', 'startup.log') })
  })
})

describe('AETERNA_DATA_DIR in an installed copy', () => {
  const none = (): string | null => null

  it('is ignored with a warning when packaged', () => {
    const warnings: string[] = []
    const root = resolveDataRoot('/x', { AETERNA_DATA_DIR: '/tmp/smoke-1' }, none, { packaged: true, warn: (m) => warnings.push(m) })
    expect(root).toBe(join('/x', 'AETERNA CRM'))
    expect(warnings).toEqual([DATA_DIR_IGNORED_WARNING])
  })

  it('still follows the pointer when packaged', () => {
    expect(resolveDataRoot('/x', { AETERNA_DATA_DIR: '/tmp/s' }, () => '/d/practice', { packaged: true })).toBe('/d/practice')
  })

  it('is honoured without a warning when run from source', () => {
    const warnings: string[] = []
    expect(resolveDataRoot('/x', { AETERNA_DATA_DIR: '/tmp/smoke-1' }, none, { packaged: false, warn: (m) => warnings.push(m) })).toBe('/tmp/smoke-1')
    expect(warnings).toEqual([])
    expect(dataDirOverride({ AETERNA_DATA_DIR: '/tmp/a' }, true)).toBeNull()
    expect(dataDirOverride({ AETERNA_DATA_DIR: ' ' }, false)).toBeNull()
  })

  it('warns about nothing when the variable is not set', () => {
    const warnings: string[] = []
    resolveDataRoot('/x', {}, none, { packaged: true, warn: (m) => warnings.push(m) })
    expect(warnings).toEqual([])
  })
})

describe('the start-up probe', () => {
  const token = 'a1b2c3d4e5f60718293a4b5c6d7e8f90'
  const exe = '/opt/AETERNA CRM/aeterna-crm'

  /** Runs the probe with these arguments and records what it wrote and how it stopped the app. */
  function probe(argv: string[], write?: (text: string) => void): { probed: boolean; written: string[]; exits: number[] } {
    const written: string[] = []
    const exits: number[] = []
    const probed = answerStartupProbe({ argv, write: write ?? ((text) => written.push(text)), exit: (code) => exits.push(code) })
    return { probed, written, exits }
  }

  it('finds its token among the arguments, wherever the switch sits', () => {
    expect(STARTUP_PROBE_SWITCH).toBe('--aeterna-startup-probe')
    expect(startupProbeToken([exe, `${STARTUP_PROBE_SWITCH}=${token}`])).toBe(token)
    expect(startupProbeToken([exe, '--no-sandbox', `${STARTUP_PROBE_SWITCH}=${token}`, '--disable-gpu'])).toBe(token)
    expect(startupProbeToken([exe])).toBeNull()
    expect(startupProbeAsked([exe, '--no-sandbox'])).toBe(false)
    expect(startupProbeAsked([exe, `${STARTUP_PROBE_SWITCH}-other=${token}`])).toBe(false)
  })

  it.each([
    ['no value', STARTUP_PROBE_SWITCH],
    ['an empty value', `${STARTUP_PROBE_SWITCH}=`],
    ['a short value', `${STARTUP_PROBE_SWITCH}=abc123`],
    ['a value over 64 characters', `${STARTUP_PROBE_SWITCH}=${'a'.repeat(65)}`],
    ['a path', `${STARTUP_PROBE_SWITCH}=C:\\Users\\a\\AppData\\Roaming`],
    ['more than one line', `${STARTUP_PROBE_SWITCH}=${token}\nstep 1/9`]
  ])('takes only letters and digits as a token: %s is asked but has none', (_what, arg) => {
    expect(startupProbeAsked([exe, arg])).toBe(true)
    expect(startupProbeToken([exe, arg])).toBeNull()
  })

  it('answers in one line that holds the token and never the product’s name, which the tamper check edits', () => {
    expect(startupProbeLine(token)).toBe(`aeterna-startup-probe: ${token}`)
    expect(startupProbeLine(token)).not.toContain(PRODUCT_NAME)
    expect(STARTUP_PROBE_SWITCH).not.toContain(PRODUCT_NAME)
  })

  it('writes its line once and stops the app with code 0', () => {
    expect(probe([exe, `${STARTUP_PROBE_SWITCH}=${token}`])).toEqual({ probed: true, written: [`aeterna-startup-probe: ${token}\n`], exits: [STARTUP_PROBE_ANSWERED] })
    expect(STARTUP_PROBE_ANSWERED).toBe(0)
  })

  it('stops the app without an answer when the switch’s value is not a token, rather than start up', () => {
    expect(probe([exe, STARTUP_PROBE_SWITCH])).toEqual({ probed: true, written: [], exits: [STARTUP_PROBE_REFUSED] })
    expect(probe([exe, `${STARTUP_PROBE_SWITCH}=../../x`])).toEqual({ probed: true, written: [], exits: [STARTUP_PROBE_REFUSED] })
    expect(STARTUP_PROBE_REFUSED).toBe(2)
  })

  it('still stops the app when the answer can’t be written', () => {
    const failing = (): void => {
      throw new Error('EBADF')
    }
    expect(probe([exe, `${STARTUP_PROBE_SWITCH}=${token}`], failing)).toEqual({ probed: true, written: [], exits: [STARTUP_PROBE_ANSWERED] })
  })

  it('does nothing when the app is started without the switch', () => {
    expect(probe([exe])).toEqual({ probed: false, written: [], exits: [] })
    expect(probe([exe, '--no-sandbox', 'C:\\Users\\a\\file.txt'])).toEqual({ probed: false, written: [], exits: [] })
  })

  /** What is wrong with the probe's place in index.ts, as text: nothing when it is answered first and start-up waits on it. */
  function wiringProblems(source: string): string[] {
    const body = source.slice(source.lastIndexOf('\nimport '))
    const probed = body.indexOf('const probed = answerStartupProbe({ exit: (code) => app.exit(code) })')
    if (probed < 0) return ['the probe is not answered']
    const problems: string[] = []
    for (const later of ['new StartupRunner(', 'app.commandLine.appendSwitch(', 'protocol.registerSchemesAsPrivileged(', "app.setPath('userData'", 'async function start()']) {
      const at = body.indexOf(later)
      if (at < 0) problems.push(`${later} is missing`)
      else if (at < probed) problems.push(`${later} comes before the probe`)
    }
    // start() is called once, and only when the app was not probed. A method of the same name
    // (the closing controller's autoClose.controller.start()) is not the module's own start().
    if (body.match(/(?<!function |\.)\bstart\(\)/g)?.length !== 1) problems.push('start() is not called exactly once')
    if (!/\nif \(!probed\) \{\r?\n {2}start\(\)\.catch\(/.test(body)) problems.push('start() is not behind the probe')
    return problems
  }

  it('is answered in index.ts before anything is set up, and start-up runs only when there was no probe', () => {
    const source = readFileSync(resolve('src/main/index.ts'), 'utf8')
    expect(wiringProblems(source)).toEqual([])
    // The same on a checkout with Windows line endings, and with line feeds, whichever this one has.
    const lf = source.replace(/\r\n/g, '\n')
    expect(wiringProblems(lf)).toEqual([])
    expect(wiringProblems(lf.replace(/\n/g, '\r\n'))).toEqual([])
  })

  it('notices index.ts starting up when probed, or answering the probe late', () => {
    const source = readFileSync(resolve('src/main/index.ts'), 'utf8').replace(/\r\n/g, '\n')
    const unguarded = source.replace('\nif (!probed) {\n  start().catch(', '\n{\n  start().catch(')
    expect(unguarded).not.toBe(source)
    expect(wiringProblems(unguarded)).toEqual(['start() is not behind the probe'])
    const line = 'const probed = answerStartupProbe({ exit: (code) => app.exit(code) })\n'
    const late = source.replace(line, '').replace('const runner = new StartupRunner(9)\n', `const runner = new StartupRunner(9)\n${line}`)
    expect(wiringProblems(late)).toEqual(['new StartupRunner( comes before the probe'])
    expect(wiringProblems(source.replace(line, ''))).toEqual(['the probe is not answered'])
  })
})

describe('start-up', () => {
  it('logs each step and names the one that failed', async () => {
    const lines: string[] = []
    const runner = new StartupRunner(9, (l) => lines.push(l))
    expect(await runner.run(1, 'First', () => 7)).toBe(7)
    await expect(runner.run(2, 'Second', () => { throw new Error('boom') })).rejects.toBeInstanceOf(StartupFailure)
    expect(lines.join('\n')).toMatch(/step 1\/9 First: started[\s\S]*step 1\/9 First: done[\s\S]*step 2\/9 Second: FAILED/)
  })

  it('shows the problem and the log path, escaped', () => {
    const html = startupErrorHtml('The key <file> is missing.', 'C:\\Users\\a\\AppData\\Roaming\\AETERNA CRM\\logs\\startup.log')
    expect(html).toContain('The key &lt;file&gt; is missing.')
    expect(html).toContain('startup.log')
    expect(html).toContain("default-src 'none'")
  })
})

describe('the held-row expiry job (P5.20; 07 §7.4)', () => {
  const NOW = new Date('2026-10-20T10:00:00.000Z')

  afterEach(() => {
    clearJobs()
    clearHandlers()
    vi.useRealTimers()
  })

  /** A held email address with a fabricated value, due for deletion the day after `expiresOn`. */
  function hold(db: Db, sourceId: string, expiresOn: string): number {
    const r = db
      .prepare(
        `INSERT INTO import_held_rows (source_system, external_key, kind, source_sheet, source_row, source_id, payload_enc, expires_on)
         VALUES ('test-source', ?, 'email', 'Email_Directory', 2, ?, ?, ?)`
      )
      .run(`email:${sourceId}`, sourceId, encryptField(JSON.stringify({ address: 'made-up@example.org' }), HELD_PAYLOAD_CONTEXT), expiresOn)
    return Number(r.lastInsertRowid)
  }
  const statuses = (db: Db): string[] => db.prepare('SELECT status FROM import_held_rows ORDER BY id').pluck().all() as string[]
  const expiries = (db: Db): number => (db.prepare("SELECT COUNT(*) AS n FROM audit_log WHERE action = 'import.expireHeld'").get() as { n: number }).n

  it('is registered with the other jobs at start-up, once, under a name no other job has: first after 2 minutes, then every 6 hours', () => {
    registerAllHandlers()
    const jobs = registeredJobs()
    expect(jobs.filter((name) => name === 'import.heldExpiry')).toEqual(['import.heldExpiry'])
    expect(new Set(jobs).size).toBe(jobs.length)
    expect(HELD_EXPIRY).toEqual({ name: 'import.heldExpiry', firstRunAfterMs: 2 * 60_000, everyMs: 6 * 60 * 60_000 })
    expect(() => registerJob(intervalJob(HELD_EXPIRY.name, HELD_EXPIRY, () => undefined))).toThrow('A background job called import.heldExpiry is already registered.')
  })

  it('deletes the values past their date on its first run, two minutes after it starts, logs how many, and finds nothing more six hours on', async () => {
    const { db } = createTestDb()
    hold(db, 'EM-0901', '2026-10-19')
    hold(db, 'EM-0902', '2026-10-20')
    registerAllHandlers()
    vi.useFakeTimers()
    const log = createMemoryLogger()
    expect(startJobs({ db, log, now: () => NOW, emit: () => undefined }, [HELD_EXPIRY.name])).toEqual([HELD_EXPIRY.name])
    await vi.advanceTimersByTimeAsync(HELD_EXPIRY.firstRunAfterMs - 1)
    expect(statuses(db)).toEqual(['held', 'held'])
    await vi.advanceTimersByTimeAsync(1)
    expect(statuses(db)).toEqual(['expired', 'held'])
    expect(expiries(db)).toBe(1)
    expect(log.lines).toEqual([expect.stringMatching(/ INFO \[import\.heldExpiry\] Held rows past their retention date: 1 value deleted\.$/)])
    await vi.advanceTimersByTimeAsync(HELD_EXPIRY.everyMs)
    expect(statuses(db)).toEqual(['expired', 'held'])
    expect(expiries(db)).toBe(1)
    expect(log.lines).toHaveLength(1)
  })
})
