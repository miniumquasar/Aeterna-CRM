import { describe, expect, it } from 'vitest'
import { DEBUG_SUPPORT_EMAIL } from '../../src/shared/product'
import { analyse, buildReport, bytes, checkProblemInput, MAILTO_LIMIT, mailtoFor, newReportId, redact, systemName, type ReportFacts } from '../../src/main/system/problem-report'

const GB = 1024 ** 3

function facts(over: Partial<ReportFacts> = {}): ReportFacts {
  return {
    app: { version: '5.0.0', packaged: true, electron: '41.10.7', chrome: '146.0', node: '24.1.0' },
    system: {
      platform: 'win32',
      version: '10.0.26100',
      arch: 'x64',
      translated: false,
      cpu: 'Example CPU',
      cores: 8,
      memoryTotal: 16 * GB,
      memoryFree: 6 * GB,
      locale: 'en-GB',
      timeZone: 'Europe/London',
      displays: ['3840×2160 at 1.5× (24-bit)'],
      graphics: 'compositing enabled'
    },
    process: { uptimeSeconds: 42, memoryUsed: 200 * 1024 ** 2 },
    dataFolder: { path: 'C:\\Users\\jo\\AppData\\Roaming\\AETERNA CRM', writable: true, freeBytes: 120 * GB },
    database: { exists: true, bytes: 14 * 1024 ** 2, changed: '2026-10-25T16:00:00.000Z' },
    licence: { state: 'licensed', licensedTo: 'Made-Up Accountants Ltd', machineCode: 'ABCD-EFGH-JKLM' },
    startupStep: null,
    startupLog: ['2026-10-25T16:51:00.000Z AETERNA CRM 5.0.0 starting', '2026-10-25T16:51:00.010Z [start 1/9] Data folder — done in 3 ms'],
    recentErrors: [{ at: '2026-10-25T16:40:00.000Z', message: '[Clients] Cannot read properties of undefined (reading jo@client.co.uk)' }],
    home: 'C:\\Users\\jo',
    ...over
  }
}

describe('keeping client details out of a report', () => {
  it('hides email addresses, long numbers, NI numbers, sort codes, postcodes and keys', () => {
    const out = redact(
      'jo.bloggs@client.co.uk UTR 1234567890, phone 07700 900123, NI AB123456C, sort 12-34-56, SW1A 1AA, company SC123456, key 3f2504e0-4f89-11d3-9a0c-0305e82c3301, token abcdefghij0123456789abcdefghij0123456789xyz'
    )
    expect(out).not.toMatch(/jo\.bloggs|1234567890|07700|900123|AB123456C|12-34-56|SW1A|SC123456|3f2504e0|abcdefghij0123/)
    expect(out).toContain('[email]')
    expect(out).toContain('[NI number]')
    expect(out).toContain('[sort code]')
    expect(out).toContain('[postcode]')
    expect(out).toContain('[key]')
    expect(out.match(/\[number\]/g)?.length).toBe(3)
  })

  it('hides HMRC’s example NI number, spaced or not, as well as real ones', () => {
    for (const ni of ['QQ 12 34 56 C', 'qq123456c', 'JG 10 37 59 A']) expect([ni, redact(`NI ${ni} here`)]).toEqual([ni, 'NI [NI number] here'])
  })

  it('keeps the reports’ own numbers, which the log quotes', () => {
    const line = '2026-10-25T22:00:30.015Z Problem report PR-20261025-220029-AD9B made'
    expect(redact(line)).toBe(line)
  })

  it('keeps what support needs: dates, versions, line numbers, module paths and error codes', () => {
    const line = '2026-10-25T16:52:01.123Z Electron 41.10.7 at index.js:1234:56 node_modules/better-sqlite3-multiple-ciphers/build/Release/better_sqlite3.node SQLITE_BUSY ERR_DLOPEN_FAILED'
    expect(redact(line)).toBe(line)
  })

  it('works through long and awkward text in one pass', () => {
    for (const awkward of ['a'.repeat(200_000), 'a-'.repeat(100_000), 'a.'.repeat(100_000), '1 '.repeat(100_000), 'x@'.repeat(100_000), 'ab1'.repeat(70_000)]) {
      const started = performance.now()
      redact(awkward, 'C:\\Users\\jo')
      expect(performance.now() - started).toBeLessThan(500)
    }
  })

  it('shows the computer’s user folder as ~, however its slashes are written', () => {
    expect(redact('C:\\Users\\jo\\AppData\\x and C:/Users/jo/AppData/y', 'C:\\Users\\jo')).toBe('~\\AppData\\x and ~/AppData/y')
    expect(redact('/Users/jo/Library/Application Support', '/Users/jo')).toBe('~/Library/Application Support')
  })
})

describe('the analysis', () => {
  it('names a locked database first, with what to try', () => {
    const f = analyse({ kind: 'launch', summary: 'Database: SQLITE_BUSY: database is locked' }, facts())
    expect(f[0].cause).toMatch(/in use by something else/)
    expect(f[0].tryThis.length).toBeGreaterThan(1)
  })

  it('recognises a damaged installation, a full disk, permissions, memory and the network', () => {
    const cause = (message: string): string => analyse({ kind: 'error', error: { message } }, facts())[0].cause
    expect(cause('Error: The module was compiled against a different Node.js version using NODE_MODULE_VERSION 127')).toMatch(/installation needs repairing/)
    expect(cause('ENOSPC: no space left on device, write')).toMatch(/disk .* is full/)
    expect(cause('EPERM: operation not permitted, open')).toMatch(/wasn’t allowed/)
    expect(cause('FATAL ERROR: Reached heap limit Allocation failed - JavaScript heap out of memory')).toMatch(/memory/)
    expect(cause('getaddrinfo ENOTFOUND api.company-information.service.gov.uk')).toMatch(/connection/)
    expect(cause('SQLITE_NOTADB: file is not a database')).toMatch(/key doesn’t match/)
  })

  it('recognises the database module missing or unloadable, on each system', () => {
    const cause = (message: string): string => analyse({ kind: 'launch', summary: `Database: ${message}` }, facts())[0].cause
    for (const message of [
      'Could not locate the bindings file. Tried: → /app/build/Release/better_sqlite3.node',
      '\\\\?\\C:\\Program Files\\AETERNA CRM\\resources\\app.asar.unpacked\\better_sqlite3.node: The specified module could not be found.',
      'dlopen(/Applications/AETERNA CRM.app/Contents/Resources/better_sqlite3.node, 0x0001): tried: (no such file)',
      'libcrypto.so.3: cannot open shared object file: No such file or directory'
    ])
      expect([message.slice(0, 30), cause(message)]).toEqual([message.slice(0, 30), expect.stringMatching(/installation needs repairing/)])
  })

  it('adds what the facts show: a translated build, a folder that can’t be written, little disk or memory', () => {
    const f = analyse(
      { kind: 'request' },
      facts({
        system: { ...facts().system, translated: true, memoryFree: 100 * 1024 ** 2 },
        dataFolder: { path: 'x', writable: false, freeBytes: 200 * 1024 ** 2 }
      })
    )
    expect(f.map((x) => x.cause).join('\n')).toMatch(/translated on an ARM computer[\s\S]*can’t be written to[\s\S]*200 MB free[\s\S]*100 MB of memory/)
  })

  it('says so when no known cause matches', () => {
    const f = analyse({ kind: 'error', error: { message: 'Cannot read properties of undefined' } }, facts())
    expect(f).toHaveLength(1)
    expect(f[0].cause).toMatch(/No known cause matched/)
  })

  it('goes by what the person wrote when they report a problem with no error', () => {
    const f = analyse({ kind: 'request', note: 'The button did nothing' }, facts())
    expect(f).toHaveLength(1)
    expect(f[0].cause).toMatch(/no(?:thing)?.*known fault.*what you wrote/i)
  })

  it('lists each cause once', () => {
    const f = analyse({ kind: 'error', summary: 'database is locked', error: { message: 'SQLITE_BUSY' } }, facts())
    expect(f.filter((x) => /in use by something else/.test(x.cause))).toHaveLength(1)
  })
})

describe('the report', () => {
  const at = new Date('2026-10-25T16:52:01.000Z')

  it('says what happened, the analysis, this copy, the data folder, the licence, the error, recent errors and the log', () => {
    const r = buildReport(
      {
        kind: 'launch',
        summary: 'Database: SQLITE_BUSY: database is locked',
        where: 'Database',
        error: { message: 'SQLITE_BUSY: database is locked', stack: 'Error: SQLITE_BUSY\n    at open (C:\\Users\\jo\\AppData\\Local\\Programs\\AETERNA CRM\\resources\\app.asar\\out\\main\\app.js:10:5)' },
        note: 'Opened it after lunch. My email is me@practice.co.uk'
      },
      facts({ startupStep: 'Database' }),
      at,
      'PR-20261025-165201-7F3A'
    )
    expect(r.subject).toBe('AETERNA CRM problem report PR-20261025-165201-7F3A: Database: SQLITE_BUSY: database is locked')
    for (const heading of ['WHAT HAPPENED', 'ANALYSIS', 'THIS COPY', 'DATA FOLDER', 'LICENCE', 'ERROR', 'RECENT ERRORS', 'START-UP LOG', 'PRIVACY']) expect(r.text).toContain(`\n${heading}`)
    expect(r.text).toContain('AETERNA CRM couldn’t start.')
    expect(r.text).toContain('Start-up had reached: Database')
    expect(r.text).toContain('AETERNA CRM 5.0.0 (installed)')
    expect(r.text).toContain('Windows 11 (10.0.26100), x64 build')
    expect(r.text).toContain('Licensed to Made-Up Accountants Ltd (state: licensed)')
    expect(r.text).toContain('Machine code: ABCD-EFGH-JKLM')
    expect(r.text).toContain('120.0 GB free on its disk')
    expect(r.text).toContain('~\\AppData\\Local\\Programs\\AETERNA CRM')
    expect(r.text).toContain('Opened it after lunch. My email is [email]')
    expect(r.text).toContain('reading [email]')
    expect(r.text).toContain(`Please send it to ${DEBUG_SUPPORT_EMAIL}.`)
    expect(r.text).not.toMatch(/C:\\Users\\jo|me@practice|jo@client/)
    expect(r.findings[0].cause).toMatch(/in use by something else/)
  })

  it('says when the licence hadn’t been read yet', () => {
    const r = buildReport({ kind: 'launch', summary: 'Data folder: EACCES' }, facts({ licence: null }), at, 'PR-1')
    expect(r.text).toContain('Not read (start-up hadn’t reached the licence).')
  })

  it('stays a sensible size, whatever it quotes', () => {
    const huge = 'x'.repeat(200_000)
    const r = buildReport({ kind: 'error', error: { message: 'boom', stack: huge } }, facts({ startupLog: Array.from({ length: 60 }, () => huge.slice(0, 2000)) }), at, 'PR-1')
    expect(r.text.length).toBeLessThan(61_000)
    expect(r.text).toContain('more characters left out')
  })

  it('numbers each report by its time, with four random hex digits', () => {
    expect(newReportId(at, () => 0.5)).toBe('PR-20261025-165201-8000')
    expect(newReportId(at)).toMatch(/^PR-20261025-165201-[0-9A-F]{4}$/)
  })

  it('names the system as people know it', () => {
    expect(systemName('win32', '10.0.19045')).toBe('Windows 10 (10.0.19045)')
    expect(systemName('win32', '10.0.26100')).toBe('Windows 11 (10.0.26100)')
    expect(systemName('darwin', '15.1.0')).toBe('macOS 15.1')
    expect(systemName('linux', '6.8.0')).toBe('Linux 6.8.0')
    expect(bytes(1536 * 1024 ** 2)).toBe('1.5 GB')
  })
})

describe('the email to debug support', () => {
  const at = new Date('2026-10-25T16:52:01.000Z')
  const big = buildReport({ kind: 'error', summary: 'Something broke', error: { message: 'boom', stack: 'at x\n'.repeat(400) } }, facts(), at, 'PR-20261025-165201-7F3A')

  it('goes to debug support, short enough for any mail app, pointing to the clipboard and the saved file', () => {
    const file = 'C:\\Users\\jo\\AppData\\Roaming\\AETERNA CRM\\problem-reports\\PR-20261025-165201-7F3A.txt'
    const { url, whole } = mailtoFor(big, file, '5.0.0')
    expect(whole).toBe(false)
    expect(url.startsWith(`mailto:${DEBUG_SUPPORT_EMAIL}?subject=`)).toBe(true)
    expect(url.length).toBeLessThanOrEqual(MAILTO_LIMIT)
    const body = decodeURIComponent(url.split('&body=')[1])
    expect(body).toContain('PR-20261025-165201-7F3A')
    expect(body).toContain('What went wrong: Something broke')
    expect(body).toContain('on the clipboard')
    expect(body).toContain(file)
  })

  it('carries a small report whole', () => {
    const small = { id: 'PR-1', subject: 'AETERNA CRM problem report PR-1: x', summary: 'x', findings: [], text: 'A short report.' }
    expect(mailtoFor(small, null, '5.0.0')).toMatchObject({ whole: true })
  })

  it('still fits when the summary and the folder are very long', () => {
    const long = { ...big, summary: 'y'.repeat(2000), subject: 'z'.repeat(200) }
    expect(mailtoFor(long, 'C:\\' + 'folder\\'.repeat(200), '5.0.0').url.length).toBeLessThanOrEqual(MAILTO_LIMIT)
  })
})

describe('what the window sends', () => {
  it('keeps only what a report needs, each part cut to length', () => {
    const i = checkProblemInput({ kind: 'nonsense', summary: 's'.repeat(900), error: { message: 'm', stack: 'k'.repeat(30_000), extra: 1 }, where: 'w', note: '  ', view: { size: '1440×900', scale: 1.25, effects: 'BEAST', other: true }, evil: 'x' })
    expect(i.kind).toBe('request')
    expect(i.summary).toHaveLength(500)
    expect(i.error).toEqual({ message: 'm', stack: 'k'.repeat(20_000), name: undefined })
    expect(i.note).toBeUndefined()
    expect(i.view).toEqual({ size: '1440×900', scale: 1.25, effects: 'BEAST' })
    expect(Object.keys(i)).not.toContain('evil')
  })

  it('treats anything else as an empty request', () => {
    expect(checkProblemInput(null)).toMatchObject({ kind: 'request', summary: undefined, error: undefined })
    expect(checkProblemInput({ kind: 'launch', error: { message: '' } }).error).toBeUndefined()
  })
})
