import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { isAllowedExternalUrl } from '@main/app/external-links'
import { DATA_DIR_IGNORED_WARNING, dataDirOverride, dataPathsFor, resolveDataRoot } from '@main/app/paths'
import { createMemoryLogger } from '@main/app/logger'
import { APP_PAGE_URL, appPageFor, HANG_ASK_DELAY_MS, isUrlOfAppPage, mayReloadAfterCrash, resolveAppFile, watchForHang } from '@main/app/window'
import { startupErrorHtml } from '@main/startup/error-window'
import { StartupFailure, StartupRunner } from '@main/startup/steps'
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
    ['https://example.com/', false],
    ['not a url', false]
  ])('%s → %s', (url, allowed) => {
    expect(isAllowedExternalUrl(url)).toBe(allowed)
  })
})

describe('the app’s own page', () => {
  const page = resolve('/app/out/renderer/index.html')
  const built = appPageFor({ devServerUrl: null, rendererFile: page })
  const href = pathToFileURL(page).href

  it.each([
    ['index.html itself', href, true],
    ['a route', `${href}#/clientFile?clientId=4`, true],
    ['a query', `${href}?x=1`, true],
    ['a longer name that starts the same', `${href}.evil.html`, false],
    ['a sibling page', pathToFileURL(resolve('/app/out/renderer/other.html')).href, false],
    ['a page in a folder below', pathToFileURL(resolve('/app/out/renderer/index.html/x.html')).href, false],
    ['the same path over https', `https://app${new URL(href).pathname}`, false],
    ['the app scheme’s page', 'aeterna://app/index.html', true],
    ['the app scheme’s page at a route', 'aeterna://app/index.html#/clientFile?clientId=4', true],
    ['the app scheme’s page with a query', 'aeterna://app/index.html?x=1', true],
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

  it('accepts only the dev server’s own origin when run from source', () => {
    const dev = appPageFor({ devServerUrl: 'http://localhost:5173/', rendererFile: '' })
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
