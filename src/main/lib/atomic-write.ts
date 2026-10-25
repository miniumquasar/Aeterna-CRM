/**
 * Atomic file replacement that survives Windows.
 *
 * Writing to a temporary file and renaming it over the target means a crash
 * never leaves half a file. On Windows, though, antivirus scanners and the
 * search indexer briefly hold newly written files open, so the rename can
 * fail with EPERM/EBUSY/EACCES for a few milliseconds. This retries with a
 * short back-off (as graceful-fs does) — at most about a second — before
 * giving up. On macOS the first attempt succeeds.
 */
import { mkdirSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { dirname } from 'node:path'

const RETRYABLE = new Set(['EPERM', 'EBUSY', 'EACCES'])

function pause(ms: number): void {
  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms)
}

export function renameWithRetry(from: string, to: string, rename: typeof renameSync = renameSync, attempts = 10): void {
  for (let attempt = 1; ; attempt += 1) {
    try {
      rename(from, to)
      return
    } catch (err) {
      const code = (err as NodeJS.ErrnoException).code ?? ''
      if (!RETRYABLE.has(code) || attempt >= attempts) throw err
      pause(Math.min(20 * attempt, 200))
    }
  }
}

export function writeFileAtomic(path: string, data: string, options: { mode?: number; rename?: typeof renameSync } = {}): void {
  mkdirSync(dirname(path), { recursive: true })
  const tmp = `${path}.${process.pid}.${Date.now()}.tmp`
  writeFileSync(tmp, data, options.mode === undefined ? undefined : { mode: options.mode })
  try {
    renameWithRetry(tmp, path, options.rename)
  } catch (err) {
    rmSync(tmp, { force: true })
    throw err
  }
}
