/**
 * The import items of the hand check on GitHub's Windows machine (scripts/release/windows-import-check.mjs, P5.40a):
 * its pure helpers, the made-up workbook it imports, and the workflow step that runs it. The check itself runs on
 * Windows; these run anywhere.
 */
import { existsSync, readFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { describe, expect, it } from 'vitest'
import {
  ITEMS,
  formatImportReport,
  judgeFirstImport,
  judgeOverInstall,
  judgeReimport,
  parseOpenDialog,
  sendKeysLiteral,
  withUnreached
  // @ts-expect-error — a plain .mjs script, used here for its helpers
} from '../../../scripts/release/windows-import-check.mjs'
// @ts-expect-error — a plain .mjs script, used here for its verdicts
import { FAIL, PASS } from '../../../scripts/release/windows-acceptance.mjs'

const root = resolve(__dirname, '../../..')
const totals = (insert: number, update = 0, unchanged = 0) => ({ insert, update, unchanged, link: 0, conflicts: 0 })
const batch = (t: ReturnType<typeof totals>, status = 'committed') => ({ status, fileName: 'Made-up Master Client Database.xlsx', totals: t })
const status = (batches: ReturnType<typeof batch>[], total: number, imported = total) => {
  const inPlace = batches.filter((b) => b.status === 'committed')
  return { imported: inPlace.length > 0, latest: inPlace[0] ?? null, batches, clients: { total, imported } }
}

describe('the Open dialog', () => {
  it('types every character SendKeys reads as a key or a group as itself', () => {
    expect(sendKeysLiteral('C:\\Users\\RUNNER~1\\Temp\\a+b^c%d(e)[f]{g}.xlsx')).toBe('C:\\Users\\RUNNER{~}1\\Temp\\a{+}b{^}c{%}d{(}e{)}{[}f{]}{{}g{}}.xlsx')
    expect(sendKeysLiteral('D:\\a\\_temp\\Made-up Master Client Database.xlsx')).toBe('D:\\a\\_temp\\Made-up Master Client Database.xlsx')
  })

  it("reads the UI Automation script's last line, and anything else as not found", () => {
    expect(parseOpenDialog('noise\n{"found":true,"title":"Choose the master workbook to import into AETERNA CRM","how":"UI Automation","closed":true}')).toEqual({
      found: true,
      title: 'Choose the master workbook to import into AETERNA CRM',
      how: 'UI Automation',
      closed: true
    })
    expect(parseOpenDialog('{"found":true,"title":"Open","how":"keys","closed":"yes"}')).toEqual({ found: true, title: 'Open', how: 'keys', closed: false })
    expect(parseOpenDialog('{"found":false}')).toEqual({ found: false })
    expect(parseOpenDialog('Add-Type : not recognised')).toEqual({ found: false })
    expect(parseOpenDialog('')).toEqual({ found: false })
  })
})

describe('the verdicts', () => {
  const first = status([batch(totals(120))], 7)

  it('passes the first import only with one import in place that added records and its clients on file', () => {
    expect(judgeFirstImport(first)).toEqual({ status: PASS, reason: '1 import(s) in place (120 added, 0 changed, 0 linked, 0 already the same); 7 client(s) on file, 7 of them from an import.' })
    expect(judgeFirstImport(status([], 0)).status).toBe(FAIL)
    expect(judgeFirstImport(status([batch(totals(0))], 7)).status).toBe(FAIL)
    expect(judgeFirstImport(status([batch(totals(120))], 7, 0)).status).toBe(FAIL)
    expect(judgeFirstImport(status([batch(totals(5)), batch(totals(120))], 7)).status).toBe(FAIL)
    expect(judgeFirstImport(null)).toEqual({ status: FAIL, reason: 'import.status could not be read after the import.' })
  })

  it('passes the installer run over the app only with exit 0, the program in place, the firm named and the data as it was', () => {
    const ok = { exitCode: 0, program: true, named: true, before: first, after: first }
    expect(judgeOverInstall(ok)).toEqual({ status: PASS, reason: "The installer's exit code: 0; the program is in place; after the restart the sign-in page named the firm; 7 client(s) and 1 import(s) in place, against 7 and 1 before." })
    expect(judgeOverInstall({ ...ok, exitCode: 2 }).status).toBe(FAIL)
    expect(judgeOverInstall({ ...ok, exitCode: null }).reason).toMatch(/exit code: none/)
    expect(judgeOverInstall({ ...ok, program: false }).status).toBe(FAIL)
    expect(judgeOverInstall({ ...ok, named: false }).status).toBe(FAIL)
    expect(judgeOverInstall({ ...ok, after: status([batch(totals(120))], 0, 0) }).status).toBe(FAIL)
    expect(judgeOverInstall({ ...ok, after: status([batch(totals(120))], 7, 6) }).status).toBe(FAIL)
    expect(judgeOverInstall({ ...ok, after: status([], 7) }).status).toBe(FAIL)
    expect(judgeOverInstall({ ...ok, after: null }).reason).toMatch(/import\.status could not be read/)
  })

  it('passes the second import only when it is one more import that added and changed nothing, with the same clients', () => {
    const again = status([batch(totals(0, 0, 120)), batch(totals(120))], 7)
    expect(judgeReimport({ before: first, after: again })).toEqual({ status: PASS, reason: 'One more import is recorded (0 added, 0 changed, 0 linked, 120 already the same); 7 client(s) on file, against 7 before.' })
    expect(judgeReimport({ before: first, after: status([batch(totals(3, 0, 117)), batch(totals(120))], 10) }).status).toBe(FAIL)
    expect(judgeReimport({ before: first, after: status([batch(totals(0, 2, 118)), batch(totals(120))], 7) }).status).toBe(FAIL)
    expect(judgeReimport({ before: first, after: status([batch(totals(0, 0, 120)), batch(totals(120))], 8) }).status).toBe(FAIL)
    expect(judgeReimport({ before: first, after: first })).toMatchObject({ status: FAIL, reason: expect.stringMatching(/^0 more import\(s\) recorded/) })
    expect(judgeReimport({ before: null, after: again }).status).toBe(FAIL)
  })
})

describe('the report', () => {
  it('reports every item in order, one not reached as a failure saying why', () => {
    const done = [{ title: ITEMS.install, status: PASS, reason: 'started' }]
    const all = withUnreached(done, 'the first import did not complete.')
    expect(all.map((r: { title: string }) => r.title)).toEqual(Object.values(ITEMS))
    expect(all[0]).toEqual(done[0])
    expect(all.slice(1).every((r: { status: string, reason: string }) => r.status === FAIL && r.reason === 'Not reached: the first import did not complete.')).toBe(true)
  })

  it('writes the installer, each item and its verdict', () => {
    const text = formatImportReport({ Installer: 'AETERNA CRM Setup 5.1.0.exe (1 bytes, SHA-256 ab)' }, [
      { title: 'Install | start', status: PASS, reason: 'ok' },
      { title: ITEMS.again, status: FAIL, reason: 'two\nlines' }
    ]) as string
    expect(text).toContain('**Result: 1 item(s) failed** (1 passed, 1 failed).')
    expect(text).toContain('- Installer: AETERNA CRM Setup 5.1.0.exe (1 bytes, SHA-256 ab)')
    expect(text).toContain('| Install \\| start | PASS | ok |')
    expect(text).toContain(`| ${ITEMS.again} | FAIL | two lines |`)
    expect(text).toContain('tests/fixtures/workbook.ts')
    expect(formatImportReport({}, [{ title: ITEMS.install, status: PASS, reason: 'ok' }])).toContain('**Result: every item passed** (1 passed, 0 failed).')
  })
})

describe('what it runs', () => {
  const script = readFileSync(join(root, 'scripts/release/windows-import-check.mjs'), 'utf8')

  it('imports only the made-up workbook the test fixtures write', () => {
    const spec = /tsImport\('([^']+)', import\.meta\.url\)/.exec(script)?.[1] ?? ''
    expect(resolve(root, 'scripts/release', spec)).toBe(join(root, 'tests/fixtures/workbook.ts'))
    expect(readFileSync(join(root, 'tests/fixtures/workbook.ts'), 'utf8')).toMatch(/export async function writeFixtureWorkbook\(/)
    expect(existsSync(join(root, 'tests/fixtures/workbook.ts'))).toBe(true)
  })

  it('runs in the Windows acceptance workflow after A11’s checks, unless the run was cancelled, and its report is kept', () => {
    const wf = readFileSync(join(root, '.github/workflows/windows-acceptance.yml'), 'utf8')
    const steps = wf.split(/\n(?= {6}- )/)
    const a11 = steps.findIndex((s) => /^ {8}run: node scripts\/release\/windows-acceptance\.mjs$/m.test(s))
    const mine = steps.findIndex((s) => /^ {8}run: node scripts\/release\/windows-import-check\.mjs$/m.test(s))
    const keep = steps.findIndex((s) => /name: Keep the report, screenshots and logs/.test(s))
    expect(a11).toBeGreaterThan(-1)
    expect(mine).toBe(a11 + 1)
    expect(steps[mine]).toMatch(/\n {8}if: \$\{\{ !cancelled\(\) \}\}\n/)
    expect(steps[mine]).not.toMatch(/continue-on-error/)
    expect(keep).toBe(mine + 1)
    expect(steps[keep]).toMatch(/if: \$\{\{ always\(\) \}\}/)
    expect(steps[keep]).toMatch(/path: test-results\/windows-acceptance\/\n/)
    expect(script).toMatch(/join\(ROOT, 'test-results', 'windows-acceptance', 'import'\)/)
  })
})
