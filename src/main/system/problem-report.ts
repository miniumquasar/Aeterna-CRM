/**
 * Problem reports for Bitopi's debug support (debug-support@bitopi.co.uk).
 *
 * A report says what went wrong, gives an analysis (the likely causes, each
 * with what to try), and describes this copy: the version, the system, the
 * data folder, the licence, the start-up log and the recent errors. That is
 * what support needs to find a fault and fix it in a later update.
 *
 * A report holds no client records. Everything quoted from errors and logs
 * passes through redact(): email addresses, long numbers (UTRs, company and
 * phone numbers), NI numbers, sort codes, postcodes and keys are hidden, and
 * the computer's user folder becomes "~".
 *
 * Nothing is sent from here. The person sends a report, by the mail app or the
 * practice's own email (see problems.ts and ipc/problem.ts).
 *
 * Plain functions over plain data, so every part is tested without Electron.
 */
import { DEBUG_SUPPORT_EMAIL, PRODUCT_NAME } from '../../shared/product'
import type { ProblemFinding, ProblemInput, ProblemKind } from '../../shared/types'

/** Everything a report says about this copy, gathered by problem-facts.ts. */
export interface ReportFacts {
  app: { version: string; packaged: boolean; electron: string; chrome: string; node: string }
  system: {
    platform: string
    /** The operating system's own version: "10.0.26100", "15.1.0". */
    version: string
    /** The app's own build: x64 or arm64. */
    arch: string
    /** True when an Intel (x64) build runs translated on an ARM computer: Rosetta, or Windows on ARM. */
    translated: boolean
    cpu: string
    cores: number
    memoryTotal: number
    memoryFree: number
    locale: string
    timeZone: string
    displays: string[]
    graphics: string | null
  }
  process: { uptimeSeconds: number; memoryUsed: number }
  dataFolder: { path: string; writable: boolean | null; freeBytes: number | null }
  database: { exists: boolean; bytes: number | null; changed: string | null } | null
  licence: { state: string; licensedTo: string | null; machineCode: string } | null
  /** The step start-up had reached, while it is still starting. */
  startupStep: string | null
  /** The last lines of the start-up log, oldest first. */
  startupLog: string[]
  /** The newest saved errors, newest first. */
  recentErrors: Array<{ at: string; message: string }>
  /** The computer's user folder, hidden wherever it is quoted. */
  home: string
}

export interface BuiltReport {
  id: string
  subject: string
  /** One line: what went wrong. */
  summary: string
  findings: ProblemFinding[]
  text: string
}

/** Longest text kept from one error or log; the whole report stays well inside an email. */
const MAX_PART = 12_000
const MAX_REPORT = 60_000
/** Longest mailto: link handed to the mail app; Outlook and others cut longer ones short. */
export const MAILTO_LIMIT = 1800

export const KIND_TITLE: Readonly<Record<ProblemKind, string>> = {
  launch: `${PRODUCT_NAME} couldn’t start`,
  error: 'An error while the app was running',
  window: 'The window stopped working',
  request: 'Reported from Report a problem'
}

// ── Keeping client details out ───────────────────────────────────────────────

/** Bounded parts, so a long run of text is scanned in one pass, not once for every letter in it. */
const EMAIL = /[A-Za-z0-9._%+-]{1,64}@[A-Za-z0-9-]{1,63}(?:\.[A-Za-z0-9-]{1,63}){0,8}\.[A-Za-z]{2,24}/g
/** Any two letters, six digits and A–D: HMRC's own example (QQ 12 34 56 C) and real numbers alike. */
const NI_NUMBER = /\b[A-Z]{2} ?\d{2} ?\d{2} ?\d{2} ?[A-D]\b/gi
/** Company numbers with letters: SC123456, OC123456, NI123456 and the rest. */
const COMPANY_NUMBER = /\b(?:SC|NI|OC|SO|NC|FC|SF|NF|NL|NO|NP|NR|NZ|IP|SP|RC|SR|R0|LP|SL|GE|GN|GS|IC|SA|SI|SZ|ZC|CE|CS|PC|RS|SE|LL|RF)\d{6}\b/g
const SORT_CODE = /\b\d{2}-\d{2}-\d{2}\b/g
/**
 * Eight or more digits, single spaces allowed: UTRs, company, phone and account
 * numbers. Dates with dashes are kept, and so are the reports' own numbers
 * (PR-20261025-…), which the log quotes.
 */
const LONG_NUMBER = /(?<!PR-)\b\d(?: ?\d){7,}\b/g
const POSTCODE = /\b(?:GIR ?0AA|[A-PR-UWYZ][A-HK-Y]?\d[A-Z\d]? ?\d[ABD-HJLNP-UW-Z]{2})\b/g
/** API keys: Companies House keys are UUIDs. */
const UUID = /\b[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\b/gi
/**
 * Tokens: a run of 40 or more letters and digits with both in it. Paths break
 * at "/" and ".", so folder and module names are kept.
 */
const TOKEN = /\b[A-Za-z0-9+_-]{40,}={0,2}/g
const isToken = (run: string): boolean => /\d/.test(run) && /[A-Za-z]/.test(run)

/** Longest text redact() works on; anything longer is cut first. */
const MAX_REDACT = 20_000

/** Hides client details and the computer's user folder in text quoted from errors and logs. */
export function redact(text: string, home = ''): string {
  let out = String(text ?? '').slice(0, MAX_REDACT)
  if (home && home.length > 2) {
    const forms = new Set([home, home.replace(/\\/g, '/'), home.replace(/\//g, '\\')])
    for (const form of forms) out = out.split(form).join('~')
  }
  return out
    .replace(EMAIL, '[email]')
    .replace(UUID, '[key]')
    .replace(TOKEN, (run) => (isToken(run) ? '[key]' : run))
    .replace(NI_NUMBER, '[NI number]')
    .replace(COMPANY_NUMBER, '[number]')
    .replace(SORT_CODE, '[sort code]')
    .replace(LONG_NUMBER, '[number]')
    .replace(POSTCODE, '[postcode]')
}

// ── What the window sends ───────────────────────────────────────────────────

const KINDS: readonly ProblemKind[] = ['launch', 'error', 'window', 'request']

const text = (v: unknown, max: number): string | undefined => (typeof v === 'string' && v.trim() ? v.slice(0, max) : undefined)

/** Only what a report needs, each part checked and cut to length. */
export function checkProblemInput(input: unknown): ProblemInput {
  const i = (input && typeof input === 'object' ? input : {}) as Record<string, unknown>
  const kind = KINDS.includes(i.kind as ProblemKind) ? (i.kind as ProblemKind) : 'request'
  const e = (i.error && typeof i.error === 'object' ? i.error : null) as Record<string, unknown> | null
  const v = (i.view && typeof i.view === 'object' ? i.view : null) as Record<string, unknown> | null
  const message = e ? text(e.message, 4000) : undefined
  return {
    kind,
    summary: text(i.summary, 500),
    error: message ? { message, stack: text(e?.stack, 20_000), name: text(e?.name, 80) } : undefined,
    where: text(i.where, 120),
    note: text(i.note, 4000),
    view: v
      ? { size: text(v.size, 40), scale: typeof v.scale === 'number' && Number.isFinite(v.scale) ? Math.round(v.scale * 100) / 100 : undefined, effects: text(v.effects, 20) }
      : undefined
  }
}

const oneLine = (s: string): string => s.replace(/\s+/g, ' ').trim()
const clip = (s: string, max: number): string => (s.length > max ? `${s.slice(0, max)}\n… (${s.length - max} more characters left out)` : s)

// ── Analysis ─────────────────────────────────────────────────────────────────

interface Rule {
  test: RegExp
  finding: ProblemFinding
}

/** Known faults, matched against what went wrong. The first matches come first in the report. */
const RULES: readonly Rule[] = [
  {
    test: /SQLITE_BUSY|database is locked/i,
    finding: {
      cause: 'The practice database is in use by something else: often another copy of AETERNA CRM that is still closing, a sync program (OneDrive, Dropbox, iCloud Drive) or antivirus checking the file.',
      tryThis: [
        'Close AETERNA CRM wherever it is open on this computer, wait a minute, then open it again.',
        'If the data folder is inside OneDrive, Dropbox or iCloud Drive, pause syncing while AETERNA CRM is open.',
        'Restart the computer.'
      ]
    }
  },
  {
    test: /SQLITE_NOTADB|file is not a database|SQLITE_CORRUPT|disk image is malformed/i,
    finding: {
      cause: 'The practice database couldn’t be read: the key doesn’t match it, or the file is damaged.',
      tryThis: [
        'Don’t delete or move the data folder.',
        'On the sign-in screen, unlock the database with the key on the recovery sheet.',
        'If that doesn’t work, restore the newest backup: Restore on the sign-in screen, or Settings → Backups.'
      ]
    }
  },
  {
    test: /SQLITE_CANTOPEN|unable to open database/i,
    finding: {
      cause: 'The practice database couldn’t be opened: the data folder may have moved, its drive may not be connected, or this computer account may not be allowed to open it.',
      tryThis: ['Check the drive holding the data folder is connected.', 'Sign in to the computer with the account that installed AETERNA CRM.']
    }
  },
  {
    test: /\bENOSPC\b|SQLITE_FULL|no space left|disk is full|not enough space/i,
    finding: {
      cause: 'The disk holding the data folder is full.',
      tryThis: ['Free some space (empty the Recycle Bin or Bin, remove large downloads), then open AETERNA CRM again.']
    }
  },
  {
    test: /\bEACCES\b|\bEPERM\b|operation not permitted|access is denied|permission denied|SQLITE_READONLY|readonly database/i,
    finding: {
      cause: 'AETERNA CRM wasn’t allowed to read or change a file it needs. Antivirus (on Windows, Controlled folder access), a read-only folder or the file’s permissions can cause this.',
      tryThis: [
        'Allow AETERNA CRM in the antivirus. On Windows: Windows Security → Virus & threat protection → Ransomware protection → Allow an app through Controlled folder access.',
        'Check the data folder isn’t read-only.',
        'Restart the computer, then open AETERNA CRM again.'
      ]
    }
  },
  {
    test: /\bEBUSY\b|resource busy|being used by another process/i,
    finding: {
      cause: 'A file AETERNA CRM needs is held open by another program.',
      tryThis: ['Close programs that may have the data folder open (backup, sync or antivirus software), then try again.', 'Restart the computer.']
    }
  },
  {
    test: /ERR_DLOPEN_FAILED|NODE_MODULE_VERSION|compiled against a different Node\.js version|not a valid Win32 application|incompatible architecture|wrong ELF class|bad CPU type|Cannot find module|ERR_MODULE_NOT_FOUND|Cannot find package|code signature|Could not locate the bindings file|specified module could not be found|dlopen\(|image not found|cannot open shared object file/i,
    finding: {
      cause: 'Part of the app is missing, damaged, or built for a different kind of computer. The installation needs repairing.',
      tryThis: [
        'Download the installer for this computer again and run it: it repairs the app and keeps the practice’s data.',
        'On Windows on ARM choose the ARM64 installer; on an Apple silicon Mac choose the Apple silicon one.'
      ]
    }
  },
  {
    test: /\bENOMEM\b|out of memory|Allocation failed|JavaScript heap|\boom\b/i,
    finding: {
      cause: 'The computer ran short of memory.',
      tryThis: ['Close other programs, then open AETERNA CRM again.', 'In Settings, set Visual effects to Lite.']
    }
  },
  {
    test: /integrity-failure|integrity check|ASAR Integrity/i,
    finding: {
      cause: 'The app’s own files have changed since it was installed, so it refused to run them.',
      tryThis: ['Install AETERNA CRM again (the practice’s data is kept).', 'Check the antivirus hasn’t quarantined or changed part of the app.']
    }
  },
  {
    test: /ECONNREFUSED|ENOTFOUND|ETIMEDOUT|ECONNRESET|EAI_AGAIN|net::ERR_|fetch failed|socket hang up/i,
    finding: {
      cause: 'A connection to a service on the internet (Companies House, or the email service) failed. The practice’s data isn’t affected.',
      tryThis: ['Check the internet connection, and any proxy or firewall.', 'Try again later: the service may be down.']
    }
  },
  {
    test: /^Licence\b|licen[cs]e (?:state|check|file)/i,
    finding: {
      cause: 'The licence check didn’t finish.',
      tryThis: ['Restart the computer, then open AETERNA CRM again.', 'If it happens again, send this report: support can see the licence’s state in it.']
    }
  },
  {
    test: /\bkilled\b/i,
    finding: {
      cause: 'The system or another program ended part of the app (for example, an antivirus or a memory cleaner).',
      tryThis: ['Allow AETERNA CRM in the antivirus.', 'Open AETERNA CRM again.']
    }
  }
]

const GB = 1024 ** 3
const MB = 1024 ** 2

/** The likely causes, most likely first: known faults in what went wrong, then what the facts show. */
export function analyse(input: ProblemInput, facts: ReportFacts): ProblemFinding[] {
  const said = [input.summary, input.error?.message, input.where].filter(Boolean).join('\n')
  const found: ProblemFinding[] = RULES.filter((r) => r.test.test(said)).map((r) => r.finding)

  if (facts.system.translated) {
    found.push({
      cause: `This copy is the Intel (x64) build, running translated on an ARM computer. It works, but more slowly, and some parts can fail.`,
      tryThis: ['Install the ARM64 (Windows) or Apple silicon (Mac) version instead. The practice’s data is kept.']
    })
  }
  if (facts.dataFolder.writable === false) {
    found.push({
      cause: 'The data folder can’t be written to, so nothing can be saved.',
      tryThis: ['Check the data folder isn’t read-only, and that this computer account owns it.']
    })
  }
  if (facts.dataFolder.freeBytes !== null && facts.dataFolder.freeBytes < GB) {
    found.push({
      cause: `The disk holding the data folder has only ${bytes(facts.dataFolder.freeBytes)} free.`,
      tryThis: ['Free some space: backups and documents need room to be saved.']
    })
  }
  if (facts.system.memoryFree > 0 && facts.system.memoryFree < 400 * MB) {
    found.push({ cause: `The computer had only ${bytes(facts.system.memoryFree)} of memory free.`, tryThis: ['Close other programs, then try again.'] })
  }

  const unique = found.filter((f, i) => found.findIndex((g) => g.cause === f.cause) === i)
  if (unique.length) return unique
  if (input.kind === 'request' && !input.error) {
    return [
      {
        cause: 'Nothing in this copy’s details points to a known fault. Support will go by what you wrote, the recent errors and the log below.',
        tryThis: ['Say what you were doing and what you expected, in the box above, if you haven’t.', 'Close AETERNA CRM and open it again; if it happens again, send this report.']
      }
    ]
  }
  return [
    {
      cause: 'No known cause matched. The error and the log below show where it went wrong, for support to look into.',
      tryThis: ['Close AETERNA CRM and open it again.', 'Restart the computer.', 'If it happens again, send this report.']
    }
  ]
}

// ── Describing this copy ─────────────────────────────────────────────────────

export function bytes(n: number): string {
  if (n >= GB) return `${(n / GB).toFixed(1)} GB`
  if (n >= MB) return `${Math.round(n / MB)} MB`
  return `${Math.max(0, Math.round(n / 1024))} KB`
}

function duration(seconds: number): string {
  const s = Math.max(0, Math.round(seconds))
  if (s < 90) return `${s} seconds`
  if (s < 90 * 60) return `${Math.round(s / 60)} minutes`
  return `${(s / 3600).toFixed(1)} hours`
}

/** "Windows 11 (10.0.26100)", "macOS 15.1", "Linux 6.8.0". */
export function systemName(platform: string, version: string): string {
  if (platform === 'win32') {
    const build = Number(version.split('.')[2] ?? 0)
    return `Windows ${build >= 22000 ? '11' : '10'} (${version})`
  }
  if (platform === 'darwin') return `macOS ${version.replace(/\.0$/, '')}`
  if (platform === 'linux') return `Linux ${version}`
  return `${platform} ${version}`
}

/** "PR-20261025-165201-7F3A", from the time and four random hex digits. */
export function newReportId(at: Date, random: () => number = Math.random): string {
  const p = (n: number, w = 2): string => String(n).padStart(w, '0')
  const stamp = `${at.getUTCFullYear()}${p(at.getUTCMonth() + 1)}${p(at.getUTCDate())}-${p(at.getUTCHours())}${p(at.getUTCMinutes())}${p(at.getUTCSeconds())}`
  const tail = Math.floor(random() * 0x10000)
    .toString(16)
    .toUpperCase()
    .padStart(4, '0')
  return `PR-${stamp}-${tail}`
}

/** The whole report, as plain text that reads well in any email. */
export function buildReport(input: ProblemInput, facts: ReportFacts, at: Date, id: string): BuiltReport {
  const hide = (s: string): string => redact(s, facts.home)
  const findings = analyse(input, facts)
  const summary = oneLine(hide((input.summary || input.error?.message || KIND_TITLE[input.kind]).slice(0, 1000))).slice(0, 300)
  const subject = `${PRODUCT_NAME} problem report ${id}: ${summary}`.slice(0, 200)
  const local = at.toLocaleString('en-GB', { dateStyle: 'long', timeStyle: 'medium', timeZone: facts.system.timeZone || undefined })
  const s = facts.system

  const out: string[] = []
  const section = (title: string, lines: string[]): void => {
    out.push('', title, '-'.repeat(title.length), ...lines)
  }

  out.push(`${PRODUCT_NAME} problem report ${id}`, `Made ${local} (${facts.system.timeZone || 'local time'}); ${at.toISOString()}`)

  const happened = [KIND_TITLE[input.kind] + '.', `What went wrong: ${summary}`]
  if (input.where) happened.push(`Where: ${oneLine(hide(input.where))}`)
  if (facts.startupStep && input.kind === 'launch') happened.push(`Start-up had reached: ${facts.startupStep}`)
  if (input.note?.trim()) happened.push('', 'What the person was doing:', ...hide(input.note.trim()).split(/\r?\n/).map((l) => `  ${l}`))
  section('WHAT HAPPENED', happened)

  section(
    'ANALYSIS',
    findings.flatMap((f, i) => [`${i + 1}. ${f.cause}`, ...f.tryThis.map((t) => `   Try: ${t}`)])
  )

  const copy = [
    `${PRODUCT_NAME} ${facts.app.version} (${facts.app.packaged ? 'installed' : 'development build'})`,
    `${systemName(s.platform, s.version)}, ${s.arch} build${s.translated ? ', running translated on an ARM computer' : ''}`,
    `Processor: ${s.cpu || 'unknown'}, ${s.cores} cores. Memory: ${bytes(s.memoryTotal)}, ${bytes(s.memoryFree)} free`,
    `Electron ${facts.app.electron}, Chromium ${facts.app.chrome}, Node ${facts.app.node}`,
    `Language ${s.locale || 'unknown'}, time zone ${s.timeZone || 'unknown'}`,
    `Running for ${duration(facts.process.uptimeSeconds)}, using ${bytes(facts.process.memoryUsed)}`
  ]
  if (s.displays.length) copy.push(`Screens: ${s.displays.join('; ')}`)
  if (s.graphics) copy.push(`Graphics: ${s.graphics}`)
  if (input.view) {
    const v = input.view
    copy.push(`Window: ${[v.size, v.scale ? `${v.scale}× scale` : '', v.effects ? `visual effects ${v.effects}` : ''].filter(Boolean).join(', ')}`)
  }
  section('THIS COPY', copy)

  const folder = [
    `${hide(facts.dataFolder.path)}: ${facts.dataFolder.writable === null ? 'not checked' : facts.dataFolder.writable ? 'can be written to' : 'CAN’T be written to'}` +
      (facts.dataFolder.freeBytes !== null ? `, ${bytes(facts.dataFolder.freeBytes)} free on its disk` : '')
  ]
  if (facts.database) {
    folder.push(
      facts.database.exists
        ? `Database: ${facts.database.bytes !== null ? bytes(facts.database.bytes) : 'size unknown'}${facts.database.changed ? `, last changed ${facts.database.changed}` : ''}`
        : 'Database: not there yet (a new installation, or the folder has moved)'
    )
  }
  section('DATA FOLDER', folder)

  section(
    'LICENCE',
    facts.licence
      ? [`${facts.licence.licensedTo ? `Licensed to ${facts.licence.licensedTo}` : 'Free trial'} (state: ${facts.licence.state})`, `Machine code: ${facts.licence.machineCode}`]
      : ['Not read (start-up hadn’t reached the licence).']
  )

  if (input.error) {
    const e = input.error
    section('ERROR', [
      `${e.name && e.name !== 'Error' ? `${e.name}: ` : ''}${hide(e.message)}`,
      ...(e.stack ? ['', ...hide(clip(e.stack, MAX_PART)).split(/\r?\n/)] : [])
    ])
  }

  section('RECENT ERRORS', facts.recentErrors.length ? facts.recentErrors.map((r) => `${r.at}  ${oneLine(hide(r.message)).slice(0, 300)}`) : ['None saved.'])

  section('START-UP LOG (the last lines)', facts.startupLog.length ? clip(facts.startupLog.map((l) => hide(l.slice(0, 2000))).join('\n'), MAX_PART).split('\n') : ['Empty.'])

  section('PRIVACY', [
    'This report holds no client records. In the error and log lines above, email addresses, long numbers,',
    'NI numbers, sort codes, postcodes and keys are hidden, and the computer’s user folder is shown as ~.',
    `Please send it to ${DEBUG_SUPPORT_EMAIL}.`
  ])

  return { id, subject, summary, findings, text: clip(out.join('\n'), MAX_REPORT) }
}

const encode = (s: string): string => encodeURIComponent(s.replace(/\r?\n/g, '\r\n'))
const link = (subject: string, body: string): string => `mailto:${DEBUG_SUPPORT_EMAIL}?subject=${encode(subject)}&body=${encode(body)}`

/**
 * The mailto: link for the mail app. The whole report when it fits (rarely);
 * otherwise a short email, with the full report on the clipboard to paste in
 * and the saved file to attach.
 */
export function mailtoFor(report: Pick<BuiltReport, 'id' | 'subject' | 'summary' | 'findings' | 'text'>, file: string | null, version: string): { url: string; whole: boolean } {
  const full = link(report.subject, report.text)
  if (full.length <= MAILTO_LIMIT) return { url: full, whole: true }
  const attempt = (summaryMax: number, causeMax: number, withFile: boolean): string => {
    const lines = [
      `${PRODUCT_NAME} problem report ${report.id} (${PRODUCT_NAME} ${version})`,
      '',
      `What went wrong: ${report.summary.slice(0, summaryMax)}`,
      ...(causeMax > 0 && report.findings[0] ? [`Likely cause: ${report.findings[0].cause.slice(0, causeMax)}`] : []),
      '',
      'The full report is on the clipboard: paste it below this line (Ctrl+V, or Cmd+V on a Mac), then send.',
      ''
    ]
    if (withFile && file) lines.splice(lines.length - 1, 0, '', 'It is also saved on this computer, to attach instead:', file)
    return link(report.subject.slice(0, 120), lines.join('\n'))
  }
  for (const [summaryMax, causeMax, withFile] of [
    [300, 300, true],
    [160, 160, true],
    [160, 0, true],
    [100, 0, false]
  ] as const) {
    const url = attempt(summaryMax, causeMax, withFile)
    if (url.length <= MAILTO_LIMIT) return { url, whole: false }
  }
  return { url: link(`${PRODUCT_NAME} problem report ${report.id}`, 'The full report is on the clipboard: paste it here, then send.'), whole: false }
}
