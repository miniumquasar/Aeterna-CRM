/**
 * Plain-text logs in the data folder's logs/ folder: one line per entry, UTC
 * time first. Never log a key, a password, a token or a client's secrets.
 */
import { appendFileSync, existsSync, mkdirSync, renameSync, statSync } from 'node:fs'
import { dirname } from 'node:path'

export type LogLevel = 'info' | 'warn' | 'error'

export interface Logger {
  info(message: string, detail?: unknown): void
  warn(message: string, detail?: unknown): void
  error(message: string, detail?: unknown): void
  /** The same log, with every line tagged `[scope]`. */
  child(scope: string): Logger
}

type Sink = (line: string, level: LogLevel) => void

/** Logs bigger than this are moved to `<name>.1` when opened, so a log never grows without end. */
const ROTATE_AT_BYTES = 5 * 1024 * 1024

function describe(detail: unknown): string {
  if (detail === undefined) return ''
  if (detail instanceof Error) {
    return ` ${detail.stack ?? `${detail.name}: ${detail.message}`}${detail.cause ? `\n  caused by: ${describe(detail.cause).trim()}` : ''}`
  }
  if (typeof detail === 'string') return ` ${detail}`
  try {
    return ` ${JSON.stringify(detail)}`
  } catch {
    return ` ${String(detail)}`
  }
}

function makeLogger(sink: Sink, scope?: string): Logger {
  const write = (level: LogLevel, message: string, detail?: unknown): void => {
    const tag = scope ? ` [${scope}]` : ''
    sink(`${new Date().toISOString()} ${level.toUpperCase()}${tag} ${message}${describe(detail)}`, level)
  }
  return {
    info: (m, d) => write('info', m, d),
    warn: (m, d) => write('warn', m, d),
    error: (m, d) => write('error', m, d),
    child: (s) => makeLogger(sink, scope ? `${scope}:${s}` : s)
  }
}

/**
 * Moves a log over 5 MB to `<name>.1`, replacing the one before, so the next lines start a fresh file. Shared by
 * `app.log` (here) and `startup.log` (`StartupRunner.attachLog`); a move that fails throws, and the caller decides.
 */
export function rotateLog(file: string): void {
  if (existsSync(file) && statSync(file).size > ROTATE_AT_BYTES) renameSync(file, `${file}.1`)
}

/** Makes the log's folder and moves a big log aside; gives why a move failed, or null. A move that fails never throws (P4.9c). */
function prepare(file: string): string | null {
  mkdirSync(dirname(file), { recursive: true })
  try {
    rotateLog(file)
    return null
  } catch (err) {
    return err instanceof Error ? err.message : String(err)
  }
}

/**
 * A logger appending to `file`, also echoing to the console unless `echo` is false. When a log over 5 MB can't be
 * moved aside, it is appended to as it is, and the first line written says why, as `startup.log` does.
 */
export function createFileLogger(file: string, options: { echo?: boolean } = {}): Logger {
  const notMoved = prepare(file)
  const echo = options.echo ?? true
  const logger = makeLogger((line, level) => {
    try {
      appendFileSync(file, `${line}\n`)
    } catch {
      // A log that can't be written must never stop the app.
    }
    if (echo) (level === 'error' ? console.error : level === 'warn' ? console.warn : console.log)(line)
  })
  if (notMoved !== null) logger.warn(`the app log could not be moved to ${file}.1, so it was appended to: ${notMoved}`)
  return logger
}

/** A logger for the console only (before the data folder exists, and in tests). */
export function createConsoleLogger(): Logger {
  return makeLogger((line, level) => (level === 'error' ? console.error : level === 'warn' ? console.warn : console.log)(line))
}

/** A logger that keeps lines in memory, for tests and for start-up before the log file can be opened. */
export function createMemoryLogger(): Logger & { lines: string[] } {
  const lines: string[] = []
  return Object.assign(makeLogger((line) => lines.push(line)), { lines })
}

export const nullLogger: Logger = makeLogger(() => undefined)

let appLog: Logger = createConsoleLogger()

/** The app's main log (logs/app.log once start-up has opened it). */
export function log(): Logger {
  return appLog
}

export function setAppLogger(logger: Logger): void {
  appLog = logger
}
