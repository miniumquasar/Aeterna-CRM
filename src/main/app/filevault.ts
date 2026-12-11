/**
 * Whether FileVault is on, for the Mac's disk-encryption tile in Security →
 * Overview (P9.76d, OD-142; the Mac enhancements catalogue's M-026, with
 * M-024 folded in).
 *
 * A Mac's internal disk is always encrypted by its hardware; with FileVault
 * on, the disk also needs the Mac's login password to unlock (M-024's
 * advice, in the tile's words, P9.76e, and the guide, P9.77). The tile is
 * advice only: nothing here ever blocks the app.
 *
 * The answer comes from `/usr/bin/fdesetup status`, by its absolute path,
 * with exactly that one argument and a 2-second timeout, run once a run and
 * kept, so securityOverview (records/analytics/security.ts) stays
 * synchronous. Its output is read by parseFileVaultStatus, a pure function
 * the tests feed fixtures to. Only the two lines it looks for are relied on;
 * the other forms the tests use are assumed until P9.69 line (70) checks
 * them on a Mac (P9.76q). A standard (non-administrator) account may get
 * no answer, an error or a timeout: that is 'unknown'. Off a Mac nothing is
 * run and the answer is 'not-mac'.
 */
import { execFileSync } from 'node:child_process'

/** On, off, couldn't be read, or not a Mac (nothing was run). */
export type FileVaultState = 'on' | 'off' | 'unknown' | 'not-mac'

/** fdesetup, by its absolute path, so nothing on the PATH can stand in for it. */
export const FDESETUP = '/usr/bin/fdesetup'
/** Its one argument. */
export const FDESETUP_ARGS: readonly string[] = ['status']
/** How long it may take before the answer is 'unknown'. */
export const FDESETUP_TIMEOUT_MS = 2_000

/** The options fileVaultState runs it with. */
export interface FdesetupOptions {
  encoding: 'utf8'
  timeout: number
  stdio: Array<'ignore' | 'pipe'>
}

/** Runs a program and returns what it printed (node:child_process's execFileSync; a stand-in in the tests). */
export type RunFile = (file: string, args: readonly string[], options: FdesetupOptions) => string

/**
 * What `fdesetup status` printed, read: 'on' when a line is exactly
 * "FileVault is On." (whatever follows it, an in-progress line too), 'off'
 * when one is exactly "FileVault is Off.", and 'unknown' for anything else
 * (an in-progress line on its own, off until the next restart, an empty
 * answer).
 */
export function parseFileVaultStatus(output: string): 'on' | 'off' | 'unknown' {
  const lines = output.split(/\r?\n/).map((line) => line.trim())
  if (lines.includes('FileVault is On.')) return 'on'
  if (lines.includes('FileVault is Off.')) return 'off'
  return 'unknown'
}

/** The answer, once read in this run. */
let cached: 'on' | 'off' | 'unknown' | null = null

/**
 * Whether FileVault is on. On a Mac the first call runs `fdesetup status`
 * (2-second timeout) and every later call in the run gives the same
 * answer; an error or a timeout is 'unknown'. Off a Mac it runs nothing and
 * gives 'not-mac'.
 */
export function fileVaultState(run: RunFile = execFileSync, platform: NodeJS.Platform = process.platform): FileVaultState {
  if (platform !== 'darwin') return 'not-mac'
  if (cached !== null) return cached
  try {
    cached = parseFileVaultStatus(run(FDESETUP, FDESETUP_ARGS, { encoding: 'utf8', timeout: FDESETUP_TIMEOUT_MS, stdio: ['ignore', 'pipe', 'ignore'] }))
  } catch {
    cached = 'unknown'
  }
  return cached
}

/** Forgets the answer (tests). */
export function resetFileVaultState(): void {
  cached = null
}
