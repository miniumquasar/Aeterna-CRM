/**
 * Writing files so a crash, a power cut or Windows briefly holding a file
 * never leaves half of one, for any domain:
 *
 *   writeFileAtomic(path, text)     temp file beside it, flushed, then renamed over it
 *   writeStreamAtomic(path, fill)   the same, written piece by piece as `fill` produces it
 *   renameWithRetry(from, to)       a rename that waits out Windows' brief locks
 *   removeWithRetry(path)           the same for removing a file or folder
 *
 * On Windows, antivirus scanners, the search indexer and backup agents open
 * new files for a moment, so a rename straight after a write can fail with
 * EPERM, EBUSY or EACCES. Those are retried for about two seconds before
 * giving up; any other error is thrown at once. withRetry(fn) does the same
 * for any file operation.
 */
import { randomBytes } from 'node:crypto'
import { closeSync, fsyncSync, openSync, renameSync, rmSync, writeSync } from 'node:fs'

const TRANSIENT = new Set(['EPERM', 'EBUSY', 'EACCES', 'ENOTEMPTY'])
const ATTEMPTS = 10

/** A short synchronous pause (main-process start-up code is synchronous). */
function pause(ms: number): void {
  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms)
}

/** True for an error Windows gives while another program briefly holds the file. */
export function isTransientLock(err: unknown): boolean {
  const code = (err as NodeJS.ErrnoException | null)?.code
  return typeof code === 'string' && TRANSIENT.has(code)
}

/** Runs `fn`, trying again while another program briefly holds a file it needs (Windows). */
export function withRetry<T>(fn: () => T, attempts = ATTEMPTS): T {
  for (let attempt = 1; ; attempt++) {
    try {
      return fn()
    } catch (err) {
      if (attempt >= attempts || !isTransientLock(err)) throw err
      pause(Math.min(400, 25 * 2 ** attempt))
    }
  }
}

/** Renames `from` to `to`, retrying while another program briefly holds either. */
export function renameWithRetry(from: string, to: string, attempts = ATTEMPTS): void {
  withRetry(() => renameSync(from, to), attempts)
}

/** Removes a file or folder, retrying while it is briefly held; one already gone is fine. */
export function removeWithRetry(path: string, attempts = ATTEMPTS): void {
  withRetry(() => rmSync(path, { force: true, recursive: true }), attempts)
}

/**
 * Writes `data` to `path` in full under a temporary name beside it, flushed to
 * disk, then renamed over `path`, so readers see the old file or the new one,
 * never part of either.
 */
export function writeFileAtomic(path: string, data: string | Buffer, options: { mode?: number } = {}): void {
  writeStreamAtomic(path, (write) => write(data), options)
}

/**
 * Like writeFileAtomic, but the content is written as `fill` produces it, so
 * a large file never has to be held in memory: each `write(chunk)` goes
 * straight to the temporary file. If `fill` throws, the temporary file is
 * removed and nothing appears at `path`.
 */
export function writeStreamAtomic(path: string, fill: (write: (chunk: string | Buffer) => void) => void, options: { mode?: number } = {}): void {
  const temp = `${path}.${process.pid}.${randomBytes(4).toString('hex')}.tmp`
  const fd = openSync(temp, 'wx', options.mode ?? 0o600)
  try {
    fill((chunk) => {
      const buf = typeof chunk === 'string' ? Buffer.from(chunk, 'utf8') : chunk
      let written = 0
      while (written < buf.length) written += writeSync(fd, buf, written, buf.length - written)
    })
    fsyncSync(fd)
  } catch (err) {
    closeSync(fd)
    rmSync(temp, { force: true })
    throw err
  }
  closeSync(fd)
  try {
    renameWithRetry(temp, path)
  } catch (err) {
    rmSync(temp, { force: true })
    throw err
  }
}
