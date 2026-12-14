/**
 * The licence state on this PC ("markers"), kept in several places at once:
 *
 *   1. a file in the data folder
 *   2. a row in the practice database
 *   3. a file beside the data folder
 *   4. a marker outside every app folder: on Windows the registry
 *      (HKCU\Software\Bitopi\AETERNA CRM, through reg.exe), on macOS a file
 *      in ~/Library/Application Support, on Linux ~/.config/.aeternacrm
 *
 * so deleting the app's data, or reinstalling, doesn't restart the trial.
 *
 * Each copy is sealed with an HMAC keyed to this PC, so a copy edited by
 * hand or moved from another PC fails its check. The merge never lets
 * tampering help the person tampering:
 *   - licence keys: every copy's (each key proves itself by its signature)
 *   - trial start:  the earliest valid copy's; if the only copies were
 *                   tampered with, the trial counts as used up
 *   - latest time seen: the latest valid copy's, so winding the clock back
 *                   adds nothing
 *
 * A copy in a folder several PCs share (a network root, §56.6) is marked
 * shared: it is sealed by whichever PC wrote it last, so it can't be checked
 * against this PC's seal. It gives its licence keys only, and is never
 * counted as present, valid or tampered.
 */
import { execFileSync } from 'node:child_process'
import { createHash, createHmac, timingSafeEqual } from 'node:crypto'
import { mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { dirname, posix } from 'node:path'
import type { Db } from '../db/connection'

export interface Markers {
  /** The first run on this PC (YYYY-MM-DD), or TRIAL_FORFEITED. */
  trialStartedOn: string | null
  /** ISO timestamp: the latest time this installation has seen, kept to the hour. */
  highWater: string | null
  /** Canonical licence keys entered on this PC. */
  keys: string[]
  /** The UK date the last reminder was given. */
  lastReminderOn: string | null
}

export const EMPTY_MARKERS: Readonly<Markers> = Object.freeze({ trialStartedOn: null, highWater: null, keys: [], lastReminderOn: null })

export interface MarkerSink {
  readonly name: string
  /** A copy in a folder several PCs share: it carries licence keys only (see merge()). */
  readonly shared?: boolean
  /** The stored text, or null when there is none. May throw when the copy can't be read. */
  read(): string | null
  write(text: string): void
}

/** The trial start that means "the trial is used up" after tampering. */
export const TRIAL_FORFEITED = '2000-01-01'

export function stateKey(machineId: string): Buffer {
  return createHash('sha256').update('AETERNA-CRM/state/v1\0').update(machineId).digest()
}

function canonical(m: Markers): string {
  return JSON.stringify({ trialStartedOn: m.trialStartedOn, highWater: m.highWater, keys: [...m.keys].sort(), lastReminderOn: m.lastReminderOn })
}

const mac = (key: Buffer, m: Markers): string => createHmac('sha256', key).update(canonical(m)).digest('base64url')

export function seal(m: Markers, key: Buffer): string {
  return JSON.stringify({ v: 1, data: { ...m, keys: [...m.keys].sort() }, mac: mac(key, m) })
}

export interface OpenedCopy {
  sink: string
  markers: Markers
  valid: boolean
  /** Opened from a shared sink: only its keys are taken. */
  shared?: true
}

/**
 * null = absent; valid=false = present but failed its seal (or unreadable as a copy).
 * Opened from a sink marked shared, the copy carries the mark.
 */
export function open(text: string | null, key: Buffer, from: string | Pick<MarkerSink, 'name' | 'shared'>): OpenedCopy | null {
  if (text === null || text.trim() === '') return null
  const sink = typeof from === 'string' ? from : from.name
  const mark = typeof from !== 'string' && from.shared === true ? { shared: true as const } : {}
  try {
    const parsed = JSON.parse(text) as { v?: number; data?: Partial<Markers>; mac?: string }
    const d = parsed.data ?? {}
    const markers: Markers = {
      trialStartedOn: typeof d.trialStartedOn === 'string' ? d.trialStartedOn : null,
      highWater: typeof d.highWater === 'string' ? d.highWater : null,
      keys: Array.isArray(d.keys) ? d.keys.filter((k): k is string => typeof k === 'string') : [],
      lastReminderOn: typeof d.lastReminderOn === 'string' ? d.lastReminderOn : null
    }
    const expected = Buffer.from(mac(key, markers))
    const given = Buffer.from(typeof parsed.mac === 'string' ? parsed.mac : '')
    const valid = parsed.v === 1 && given.length === expected.length && timingSafeEqual(given, expected)
    return { sink, markers, valid, ...mark }
  } catch {
    return { sink, markers: { ...EMPTY_MARKERS, keys: [] }, valid: false, ...mark }
  }
}

export interface Merged {
  markers: Markers
  /** Some copy was present but failed its seal. */
  tampered: boolean
  present: number
  valid: number
}

const pick = (values: Array<string | null>, latest: boolean): string | null => {
  const v = values.filter((x): x is string => !!x).sort()
  return (latest ? v.at(-1) : v[0]) ?? null
}

/**
 * One state from every copy. With `trustUnsealed` (this PC's identity
 * couldn't be read this time, so no seal can be checked) copies that fail
 * their seal still give their dates, rather than counting as tampered.
 * A shared copy gives its keys only: it is never counted in `present`,
 * `valid` or `tampered`, and gives no trial start, time seen or reminder.
 */
export function merge(copies: Array<OpenedCopy | null>, options: { trustUnsealed?: boolean } = {}): Merged {
  const opened = copies.filter((c): c is OpenedCopy => c !== null)
  const present = opened.filter((c) => !c.shared)
  const valid = present.filter((c) => c.valid)
  const counted = options.trustUnsealed && valid.length === 0 ? present : valid
  const tampered = present.length > valid.length && !(options.trustUnsealed && valid.length === 0)
  let trialStartedOn = pick(
    counted.map((c) => c.markers.trialStartedOn),
    false
  )
  if (!trialStartedOn && tampered) trialStartedOn = TRIAL_FORFEITED
  return {
    markers: {
      trialStartedOn,
      highWater: pick(
        counted.map((c) => c.markers.highWater),
        true
      ),
      keys: [...new Set(opened.flatMap((c) => c.markers.keys))].sort(),
      lastReminderOn: pick(
        counted.map((c) => c.markers.lastReminderOn),
        true
      )
    },
    tampered,
    present: present.length,
    valid: valid.length
  }
}

// ── Sinks ────────────────────────────────────────────────────────────────────

/** A short synchronous pause, for retrying a file the OS briefly holds (antivirus, indexing on Windows). */
function pause(ms: number): void {
  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms)
}

/** A file written atomically (temp file, then rename), so a crash never leaves half a copy. */
export function fileSink(path: string, name = path, options: { shared?: boolean } = {}): MarkerSink {
  return {
    name,
    ...(options.shared ? { shared: true } : {}),
    read() {
      try {
        return readFileSync(path, 'utf8')
      } catch (err) {
        if ((err as NodeJS.ErrnoException).code === 'ENOENT') return null
        throw err
      }
    },
    write(text) {
      mkdirSync(dirname(path), { recursive: true })
      const tmp = `${path}.${process.pid}.tmp`
      writeFileSync(tmp, text, { mode: 0o600 })
      for (let attempt = 1; ; attempt += 1) {
        try {
          renameSync(tmp, path)
          return
        } catch (err) {
          const code = (err as NodeJS.ErrnoException).code
          if (attempt >= 6 || (code !== 'EPERM' && code !== 'EBUSY' && code !== 'EACCES')) {
            rmSync(tmp, { force: true })
            throw err
          }
          pause(40 * attempt)
        }
      }
    }
  }
}

/** One sealed row in the practice database (migration 0201). */
export function dbSink(db: Db, options: { shared?: boolean } = {}): MarkerSink {
  return {
    name: 'database',
    ...(options.shared ? { shared: true } : {}),
    read() {
      const row = db.prepare('SELECT sealed FROM licence_state WHERE id = 1').get() as { sealed: string } | undefined
      return row?.sealed ?? null
    },
    write(text) {
      db.prepare(
        `INSERT INTO licence_state (id, sealed, updated_at) VALUES (1, ?, strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
         ON CONFLICT (id) DO UPDATE SET sealed = excluded.sealed, updated_at = excluded.updated_at`
      ).run(text)
    }
  }
}

/** reg.exe as these sinks use it: runs it with the arguments and returns what it printed; throws when it fails. */
export type RegRunner = (args: string[]) => string

export const runRegExe: RegRunner = (args) => execFileSync('reg.exe', args, { encoding: 'utf8', windowsHide: true, timeout: 15_000, stdio: ['ignore', 'pipe', 'pipe'] })

export const REGISTRY_KEY = 'HKCU\\Software\\Bitopi\\AETERNA CRM'
export const REGISTRY_VALUE = 'LicenceState'

/** One value under a registry key, through reg.exe, held as base64 so nothing in it can confuse reg.exe. */
export function registrySink(key: string = REGISTRY_KEY, value: string = REGISTRY_VALUE, run: RegRunner = runRegExe): MarkerSink {
  return {
    name: 'registry',
    read() {
      let out: string
      try {
        out = run(['query', key, '/v', value])
      } catch {
        // reg.exe says "unable to find" (exit code 1) when the value isn't there.
        return null
      }
      const escaped = value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
      const m = new RegExp(`^\\s*${escaped}\\s+REG_SZ\\s+([A-Za-z0-9+/=]*)\\s*$`, 'm').exec(out)
      if (!m) return null
      return Buffer.from(m[1], 'base64').toString('utf8')
    },
    write(text) {
      run(['add', key, '/v', value, '/t', 'REG_SZ', '/d', Buffer.from(text, 'utf8').toString('base64'), '/f'])
    }
  }
}

/**
 * Where the marker outside every app folder lives on this platform:
 * the registry on Windows, ~/Library/Application Support on macOS,
 * ~/.config on Linux (development and test machines).
 */
export function outsideCopy(platform: NodeJS.Platform, home: string, run: RegRunner = runRegExe): MarkerSink {
  if (platform === 'win32') return registrySink(REGISTRY_KEY, REGISTRY_VALUE, run)
  if (platform === 'darwin') return fileSink(posix.join(home, 'Library', 'Application Support', '.uk.co.bitopi.aeternacrm'), 'outside')
  return fileSink(posix.join(home, '.config', '.aeternacrm'), 'outside')
}

/** A copy held in memory (tests). */
export function memorySink(name: string, initial: string | null = null): MarkerSink & { text: string | null; writes: number } {
  const sink = {
    name,
    text: initial,
    writes: 0,
    read: () => sink.text,
    write: (text: string) => {
      sink.text = text
      sink.writes += 1
    }
  }
  return sink
}
