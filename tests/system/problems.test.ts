import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

interface Box {
  type?: string
  title?: string
  message?: string
  detail?: string
  buttons?: string[]
}

const state = vi.hoisted(() => ({
  dir: '',
  clipboard: '',
  opened: [] as string[],
  shown: [] as string[],
  dialogs: [] as Box[],
  responses: [] as number[],
  exited: null as number | null,
  sent: [] as Array<[string, unknown]>,
  windows: [] as unknown[],
  mailFails: false
}))

vi.mock('electron', () => ({
  app: {
    getPath: () => state.dir,
    getVersion: () => '5.0.0',
    isPackaged: true,
    isReady: () => false,
    whenReady: () => Promise.resolve(),
    getLocale: () => 'en-GB',
    runningUnderARM64Translation: false,
    exit: (code: number) => {
      state.exited = code
    },
    quit: () => undefined
  },
  screen: { getAllDisplays: () => [] },
  BrowserWindow: { getAllWindows: () => state.windows },
  clipboard: {
    writeText: (t: string) => {
      state.clipboard = t
    }
  },
  shell: {
    openExternal: async (u: string) => {
      if (state.mailFails) throw new Error('no mail app')
      state.opened.push(u)
    },
    showItemInFolder: (f: string) => state.shown.push(f)
  },
  dialog: {
    showMessageBox: async (...args: unknown[]) => {
      state.dialogs.push(args.at(-1) as Box)
      return { response: state.responses.shift() ?? 0 }
    }
  }
}))

type Problems = typeof import('../../src/main/system/problems')
type Facts = typeof import('../../src/main/system/problem-facts')

let problems: Problems
let facts: Facts

beforeEach(async () => {
  state.dir = mkdtempSync(join(tmpdir(), 'aeterna-problems-'))
  Object.assign(state, { clipboard: '', opened: [], shown: [], dialogs: [], responses: [], exited: null, sent: [], windows: [], mailFails: false })
  vi.resetModules()
  problems = await import('../../src/main/system/problems')
  facts = await import('../../src/main/system/problem-facts')
})

afterEach(() => {
  rmSync(state.dir, { recursive: true, force: true })
})

const window = (): unknown => ({ isDestroyed: () => false, hide: () => undefined, webContents: { send: (channel: string, payload: unknown) => state.sent.push([channel, payload]) } })

describe('making a report', () => {
  it('saves it in the data folder’s problem-reports folder and keeps it open to send', () => {
    const r = problems.makeProblemReport({ kind: 'request', note: 'The button did nothing' })
    expect(r.file).toBe(join(state.dir, 'problem-reports', `${r.id}.txt`))
    expect(readFileSync(r.file!, 'utf8')).toBe(r.text)
    expect(r.text).toContain('The button did nothing')
    expect(r.version).toBe('5.0.0')
    expect(problems.openReport(r.id)).toBe(r)
    expect(problems.openReport('PR-none')).toBeNull()
    // The making of it is in the start-up log, which the next report quotes.
    expect(readFileSync(join(state.dir, 'logs', 'startup.log'), 'utf8')).toContain(`Problem report ${r.id} made`)
  })

  it('keeps the newest 30 files', () => {
    const folder = join(state.dir, 'problem-reports')
    problems.makeProblemReport({ kind: 'request' })
    for (let i = 0; i < 35; i++) writeFileSync(join(folder, `PR-20200101-0000${String(i).padStart(2, '0')}-0000.txt`), 'old')
    problems.makeProblemReport({ kind: 'request' })
    const left = readdirSync(folder)
    expect(left).toHaveLength(30)
    expect(left.filter((f) => f.startsWith('PR-2020'))).toHaveLength(28)
  })

  it('saves it in the temporary folder when the data folder can’t be written', () => {
    const file = join(state.dir, 'not-a-folder')
    writeFileSync(file, 'x')
    state.dir = file
    const r = problems.makeProblemReport({ kind: 'launch', summary: 'Data folder: EACCES' })
    expect(r.file?.startsWith(join(tmpdir(), 'AETERNA CRM problem reports'))).toBe(true)
    rmSync(r.file!, { force: true })
    state.dir = join(file, '..')
  })

  it('quotes the start-up step, the licence once known, and the recent errors', () => {
    facts.setStartupStep('Database')
    facts.setLicenceFacts(() => ({ state: 'trial', licensedTo: null, machineCode: 'MC-1' }))
    problems.fault(new Error('Earlier: SQLITE_BUSY'), 'A background job')
    const r = problems.makeProblemReport({ kind: 'launch', summary: 'Database: SQLITE_BUSY' })
    expect(r.text).toContain('Start-up had reached: Database')
    expect(r.text).toContain('Free trial (state: trial)')
    expect(r.text).toContain('Machine code: MC-1')
    expect(r.text).toMatch(/RECENT ERRORS[\s\S]*\[A background job\] Earlier: SQLITE_BUSY/)
  })
})

describe('the mail app', () => {
  it('opens an email to debug support, with the whole report on the clipboard', async () => {
    const r = problems.makeProblemReport({ kind: 'error', summary: 'Something broke', error: { message: 'boom', stack: 'at x\n'.repeat(300) } })
    await expect(problems.openInMailApp(r)).resolves.toEqual({ onClipboard: true })
    expect(state.opened[0].startsWith('mailto:debug-support@bitopi.co.uk?subject=')).toBe(true)
    expect(state.clipboard).toBe(r.text)
  })
})

describe('a start that fails', () => {
  it('says what went wrong and the likely cause, offers the report, emails it on request, then closes', async () => {
    // Email the report to support…, then Show the report.
    state.responses = [0, 0]
    await problems.launchFailed('Database', new Error('SQLITE_BUSY: database is locked'))
    const [first, second] = state.dialogs
    expect(first.title).toBe('AETERNA CRM couldn’t start')
    expect(first.detail).toContain('Database: SQLITE_BUSY: database is locked')
    expect(first.detail).toMatch(/Likely cause: The practice database is in use by something else/)
    expect(first.detail).toContain('debug-support@bitopi.co.uk')
    expect(first.detail).toContain('Nothing in the practice’s data has been changed.')
    expect(first.buttons).toEqual(['Email the report to support…', 'Show the report', 'Close'])
    expect(state.opened[0].startsWith('mailto:debug-support@bitopi.co.uk')).toBe(true)
    expect(state.clipboard).toContain('AETERNA CRM problem report PR-')
    expect(second.detail).toMatch(/paste it into the email/)
    expect(second.buttons).toEqual(['Show the report', 'Done'])
    expect(state.shown).toHaveLength(1)
    expect(state.exited).toBe(1)
    // Its report and its error are both kept.
    expect(readdirSync(join(state.dir, 'problem-reports'))).toHaveLength(1)
    expect(readdirSync(join(state.dir, 'crash-reports'))).toHaveLength(1)
  })

  it('keeps the dialog short: the first line of a long error, with the rest in the report', async () => {
    state.responses = [2]
    const tried = Array.from({ length: 13 }, (_, i) => ` → C:\\Program Files\\AETERNA CRM\\resources\\try-${i}\\better_sqlite3.node`).join('\n')
    await problems.launchFailed('Database', new Error(`Could not locate the bindings file. Tried:\n${tried}`))
    const [shown] = state.dialogs
    expect(shown.detail.split('\n')[0]).toBe('Database: Could not locate the bindings file. Tried: (the rest is in the report)')
    expect(shown.detail).not.toContain('try-0')
    expect(shown.detail).toMatch(/Likely cause: Part of the app is missing/)
    const [file] = readdirSync(join(state.dir, 'problem-reports'))
    expect(readFileSync(join(state.dir, 'problem-reports', file), 'utf8')).toContain('try-12')
  })

  it('shows the report’s file when asked, and asks only once', async () => {
    state.responses = [1]
    await problems.launchFailed('Licence', new Error('The licence state copy is unreadable'))
    await problems.launchFailed('Licence', new Error('again'))
    expect(state.dialogs).toHaveLength(1)
    expect(state.shown[0]).toMatch(/problem-reports[/\\]PR-.*\.txt$/)
    expect(state.opened).toEqual([])
  })

  it('says how to send it by hand when no mail app opens', async () => {
    state.mailFails = true
    state.responses = [0, 0]
    await problems.launchFailed('Database', new Error('boom'))
    expect(state.dialogs[1].detail).toMatch(/No mail app opened\. Please email the report to debug-support@bitopi\.co\.uk yourself/)
    expect(state.clipboard).toContain('AETERNA CRM problem report')
  })
})

describe('errors nothing else caught', () => {
  it('never close the app, and are saved for the next report', () => {
    problems.fault(new Error('fetch failed'), 'A task that didn’t finish')
    expect(state.exited).toBeNull()
    expect(state.dialogs).toEqual([])
    expect(existsSync(join(state.dir, 'crash-reports'))).toBe(true)
  })

  it('are offered as a report once the window is open, at most once in 30 seconds', () => {
    state.windows = [window()]
    problems.fault(new Error('before'), 'An error in the app')
    expect(state.sent).toEqual([])
    problems.markLaunched()
    expect(problems.hasLaunched()).toBe(true)
    problems.fault(new Error('after'), 'An error in the app')
    problems.fault(new Error('again'), 'An error in the app')
    expect(state.sent).toHaveLength(1)
    expect(state.sent[0][0]).toBe('problem:occurred')
    expect(state.sent[0][1]).toMatchObject({ summary: 'An error in the app: after', error: { message: 'after' } })
  })
})
