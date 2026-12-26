/**
 * A file's operating-system ID (block 11B; 08 §5.2). Owned by the files
 * domain.
 *
 * '<device>:<file number>': the volume a file is on and its number there
 * (`st_dev` and `st_ino`; on NTFS the volume's serial number and the file's
 * index). The number stays with the file when it is renamed or moved within
 * its volume, and a copy gets another, so a file a person renamed in the file
 * explorer is found again and keeps its record and its tags. Two names for
 * one file (a hard link) share it.
 *
 * What it is not:
 *   - It is not kept by every share: some give 0 for the number, and then
 *     there is no ID (null) and a rename is told by the content's fingerprint.
 *   - It is not the same on every PC. Windows gives the volume's own serial
 *     number for the device; macOS and Linux give a number of their own for
 *     each mount, which can change when a drive or a share is connected
 *     again. An ID that no longer matches only loses the short cut, and the
 *     fingerprint decides.
 *   - It is not kept by a save that writes a new file and puts it in the old
 *     one's place, as Word and Excel save: the file at that place then has a
 *     new number.
 *   - It is not proof on its own. Some file systems give a deleted file's
 *     number to the next new file, so a match by ID is only taken with the
 *     file's size and time, or its fingerprint (match.ts).
 *
 * The stat must be read with `bigint: true`: a file number can pass 2^53,
 * where a JavaScript number loses its last digits and two files would look
 * like one.
 */
import type { BigIntStats } from 'node:fs'

/** The file's ID, or null where the system gives no file number. */
export function fileIdOf(stats: Pick<BigIntStats, 'dev' | 'ino'>): string | null {
  if (stats.ino === 0n) return null
  return `${stats.dev}:${stats.ino}`
}
