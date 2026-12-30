/**
 * P11.70e: a scan of every client's folder settles what the app was stopped
 * in the middle of (src/main/files/leftovers.ts, called by scanLocation();
 * docs/04_TRD.md §9.19): a file put aside to be sealed has its name back, and
 * the next scan finds its record; an unfinished copy goes; and the log says
 * how many, naming none.
 *
 * A real database and real files in a scratch place; names are made up.
 */
import { mkdirSync, mkdtempSync, readdirSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Logger } from '@main/app/logger'
import { asideName, forgetLeftoversSeen, LEFT_FOR_MS } from '@main/files/leftovers'
import { newLocationId, recordPracticeLocation, writeMarker } from '@main/files/location'
import { scanLocation, type ScanOutcome, type ScanRequest } from '@main/files/scan'
import { logRun } from '@main/ipc/files-jobs'
import { addClient, createTestDb } from '../../helpers/db'

const NOW = new Date('2026-12-29T09:30:00.000Z')
const ALDER = 'CL0041 Alder & Finch Ltd'
type Db = ReturnType<typeof createTestDb>['db']
type Ran = Extract<ScanOutcome, { ran: true }>

let root = ''
let general = ''
let db: Db

beforeEach(async () => {
  root = mkdtempSync(join(tmpdir(), 'aeterna-scan-leftovers-'))
  general = join(root, ALDER, 'General')
  db = createTestDb().db
  const id = newLocationId()
  recordPracticeLocation(db, id, null, NOW)
  await writeMarker(root, id)
  addClient(db, { code: 'CL0041', name: 'Alder & Finch Ltd' })
  mkdirSync(general, { recursive: true })
  writeFileSync(join(general, 'Passport.pdf'), 'made up: the only copy')
  forgetLeftoversSeen()
})
afterEach(() => rmSync(root, { recursive: true, force: true }))

/** A scan `ms` after the first look, by a clock that never goes back. */
async function scan(ms: number, request: Partial<ScanRequest> = {}): Promise<Ran> {
  const outcome = await scanLocation(db, root, { cause: 'hourly', budgetMs: 60_000, ...request }, new Date(NOW.getTime() + ms), { monotonicMs: () => ms })
  if (!outcome.ran) throw new Error('The scan didn’t run.')
  return outcome
}
const record = (): unknown => db.prepare("SELECT id, rel_path, state FROM client_files WHERE file_name = 'Passport.pdf'").all()

describe('a scan after the app was stopped half-way', () => {
  it('gives a file put aside its name back, and the scan after that finds its record', async () => {
    await scan(0)
    const [before] = record() as Array<{ id: number }>
    renameSync(join(general, 'Passport.pdf'), join(general, asideName('Passport.pdf')))
    writeFileSync(join(general, 'Letter.pdf.0a1b2c3d.partial'), 'made up: half a')

    // Seen for the first time: nothing is touched, and the file reads as missing.
    expect(await scan(1)).toMatchObject({ missing: 1 })
    expect(readdirSync(general)).toHaveLength(2)
    // A scan of the folders that changed looks at some folders only, so it settles nothing.
    expect((await scan(LEFT_FOR_MS + 1, { cause: 'change', only: [ALDER] })).tidied).toBeUndefined()
    expect(readdirSync(general)).toHaveLength(2)

    const settled = await scan(LEFT_FOR_MS + 1)
    expect(settled.tidied).toEqual({ givenBack: 1, cleared: 1 })
    expect(readdirSync(general)).toEqual(['Passport.pdf'])
    const after = await scan(LEFT_FOR_MS + 2)
    expect(after).toMatchObject({ back: 1, added: 0, missing: 0 })
    expect(after.tidied).toBeUndefined()
    expect(record()).toEqual([{ id: before.id, rel_path: 'General/Passport.pdf', state: 'present' }])
  })

  it('says in the log how many, and names none', async () => {
    await scan(0)
    renameSync(join(general, 'Passport.pdf'), join(general, asideName('Passport.pdf')))
    await scan(1)
    const info = vi.fn()
    logRun({ info, warn: vi.fn() } as unknown as Logger, await scan(LEFT_FOR_MS + 1))
    const said = info.mock.calls.map(([line]) => String(line))
    expect(said).toContain('Left half done when the app was stopped, and settled: 1 put aside and given its name back, 0 unfinished copies cleared.')
    expect(said.join(' ')).not.toMatch(/Passport|Alder|General/)
    info.mockClear()
    logRun({ info, warn: vi.fn() } as unknown as Logger, await scan(LEFT_FOR_MS + 3))
    expect(info.mock.calls.join(' ')).not.toContain('half done')
  })
})
