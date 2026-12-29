/**
 * The Licence Desk's page (tools/licence-desk/page.ts, P4.36d): served from
 * the Desk's own scheme, and only the page's own files. Each test works in a
 * new folder of made-up files.
 */
import { mkdirSync, mkdtempSync, readFileSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { describe, expect, it } from 'vitest'
import { DESK_CONTENT_SECURITY_POLICY, DESK_HOST, DESK_PAGE_URL, DESK_SCHEME, answerFor, isDeskPage, pageFiles } from '../../tools/licence-desk/page'

const ROOT = resolve(__dirname, '../..')

/** A built page's folder, with a secret beside it that is never the page's. */
function builtPage(): { dir: string; outside: string } {
  const top = mkdtempSync(join(tmpdir(), 'licence-desk-page-'))
  const dir = join(top, 'renderer')
  mkdirSync(join(dir, 'assets'), { recursive: true })
  writeFileSync(join(dir, 'index.html'), '<!doctype html><title>made up</title>')
  writeFileSync(join(dir, 'assets', 'index-ab12.js'), 'export {}')
  writeFileSync(join(dir, 'assets', 'index-cd34.css'), 'body{}')
  writeFileSync(join(dir, 'assets', 'Inter-ef56.woff2'), Buffer.from([0x77, 0x4f, 0x46, 0x32]))
  writeFileSync(join(dir, 'assets', 'index-ab12.js.map'), '{}')
  writeFileSync(join(dir, 'notes.txt'), 'not the page’s')
  const outside = join(top, 'secret.html')
  writeFileSync(outside, 'outside the folder')
  return { dir, outside }
}

const url = (path: string): string => `${DESK_SCHEME}://${DESK_HOST}${path}`

describe('the Desk’s page files', () => {
  it('lists the page’s own files by the path a request names them with, and nothing of another kind', () => {
    const { dir } = builtPage()
    expect([...pageFiles(dir).keys()].sort()).toEqual(['/assets/Inter-ef56.woff2', '/assets/index-ab12.js', '/assets/index-cd34.css', '/index.html'])
    expect(pageFiles(dir).get('/index.html')).toBe(join(dir, 'index.html'))
  })

  it('follows no link, so nothing outside the folder is listed', () => {
    const { dir, outside } = builtPage()
    symlinkSync(outside, join(dir, 'linked.html'))
    symlinkSync(join(dir, '..'), join(dir, 'up'))
    expect([...pageFiles(dir).keys()].some((path) => path.includes('linked') || path.startsWith('/up'))).toBe(false)
  })

  it('reads no deeper than the built page goes', () => {
    const { dir } = builtPage()
    mkdirSync(join(dir, 'a', 'b', 'c'), { recursive: true })
    writeFileSync(join(dir, 'a', 'b', 'deep.js'), '')
    writeFileSync(join(dir, 'a', 'b', 'c', 'deeper.js'), '')
    const paths = [...pageFiles(dir).keys()]
    expect(paths).toContain('/a/b/deep.js')
    expect(paths).not.toContain('/a/b/c/deeper.js')
  })
})

describe('an answer on the Desk’s scheme', () => {
  it('gives each of the page’s files with its type', () => {
    const { dir } = builtPage()
    const files = pageFiles(dir)
    const page = answerFor(files, DESK_PAGE_URL)
    expect(page).toMatchObject({ status: 200, type: 'text/html; charset=utf-8' })
    expect(page.body.toString()).toContain('made up')
    expect(answerFor(files, url('/assets/index-ab12.js'))).toMatchObject({ status: 200, type: 'text/javascript; charset=utf-8' })
    expect(answerFor(files, url('/assets/index-cd34.css'))).toMatchObject({ status: 200, type: 'text/css; charset=utf-8' })
    expect(answerFor(files, url('/assets/Inter-ef56.woff2'))).toMatchObject({ status: 200, type: 'font/woff2' })
    // A query or a #part names the same file.
    expect(answerFor(files, `${DESK_PAGE_URL}?x=1#top`).status).toBe(200)
  })

  it.each([
    ['a file that isn’t there', url('/missing.js')],
    ['a file of another kind', url('/notes.txt')],
    ['a source map', url('/assets/index-ab12.js.map')],
    ['a folder', url('/assets/')],
    ['the folder itself', url('/')],
    ['a climb out of the folder', url('/../secret.html')],
    ['a climb written with %2e', url('/%2e%2e/secret.html')],
    ['a climb behind an encoded slash', url('/assets/..%2f..%2fsecret.html')],
    ['a climb with a backslash', url('/assets\\..\\..\\secret.html')],
    ['a file named with an encoded letter', url('/index%2ehtml')],
    ['another host', `${DESK_SCHEME}://other/index.html`],
    ['a port', `${DESK_SCHEME}://${DESK_HOST}:8080/index.html`],
    ['a user', `${DESK_SCHEME}://someone@${DESK_HOST}/index.html`],
    ['another scheme', `file:///index.html`],
    ['the web', `https://${DESK_HOST}/index.html`],
    ['no address at all', 'not an address']
  ])('refuses %s', (_what, requestUrl) => {
    const { dir } = builtPage()
    const answer = answerFor(pageFiles(dir), requestUrl)
    expect(answer).toEqual({ status: 404, type: 'text/plain; charset=utf-8', body: 'Not found' })
  })

  it('answers 404, not an error, when a listed file has gone', () => {
    const { dir } = builtPage()
    const files = new Map(pageFiles(dir))
    files.set('/gone.js', join(dir, 'gone.js'))
    expect(answerFor(files, url('/gone.js')).status).toBe(404)
  })
})

describe('the Desk’s own page', () => {
  it('is exactly the page’s address, with any query or #part', () => {
    expect(isDeskPage(DESK_PAGE_URL)).toBe(true)
    expect(isDeskPage(`${DESK_PAGE_URL}#licences`)).toBe(true)
    expect(isDeskPage(`${DESK_PAGE_URL}?x=1`)).toBe(true)
  })

  it.each([
    url('/assets/index-ab12.js'),
    url('/index.html/more'),
    `${DESK_SCHEME}://other/index.html`,
    `${DESK_SCHEME}://${DESK_HOST}:1/index.html`,
    'file:///index.html',
    'https://desk/index.html',
    'about:blank',
    ''
  ])('is not %s', (other) => {
    expect(isDeskPage(other)).toBe(false)
  })

  it('has one policy: the header’s is the page’s own meta tag’s, word for word', () => {
    const html = readFileSync(join(ROOT, 'tools/licence-desk/renderer/index.html'), 'utf8')
    const meta = /http-equiv="Content-Security-Policy"\s+content="([^"]+)"/.exec(html)?.[1]
    expect(meta).toBe(DESK_CONTENT_SECURITY_POLICY)
    expect(DESK_CONTENT_SECURITY_POLICY).toContain("default-src 'none'")
    expect(DESK_CONTENT_SECURITY_POLICY).toContain("connect-src 'none'")
    expect(DESK_CONTENT_SECURITY_POLICY).not.toContain('unsafe')
  })
})
