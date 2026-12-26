/**
 * P11.28, P11.28a: Scan now, through the registry (`files.scanNow`,
 * src/main/ipc/files.ts; 08 §5.2; docs/04_TRD.md §9.19).
 *
 * Anyone signed in has the client folders scanned from this PC and is
 * answered with the run's counts, which name no client, file or path. It is
 * refused, in words that say what to do and never hold the path, while the
 * place is not ready on this PC; it answers `unavailable` while client
 * folders are switched off. It is allowed while the app is read-only, and
 * what it finds is not audited.
 *
 * The real handlers, a real database and real files in a scratch place;
 * clients, names and content are made up.
 */
import { mkdirSync, mkdtempSync, readdirSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { dataPathsFor, setDataPaths } from '@main/app/paths'
import type { Db } from '@main/db/connection'
import { MARKER_FILE, newLocationId, recordPracticeLocation, writeMarker, writePcPath } from '@main/files/location'
import { setFilesSwitches } from '@main/files/switch'
import { SCAN_NOW_BUDGET_MS } from '@main/ipc/files'
import { clearClientChangeListeners, clearClientDeleteChecks } from '@main/records/clients'
import type { FileScanSummary } from '@shared/contracts/files'
import type { Role } from '@shared/domain/roles'
import { addClient, createTestDb } from '../../helpers/db'
import { createTestIpc, type TestIpc } from '../../helpers/ipc'

const NOW = new Date('2026-12-26T09:30:00.000Z')
const ALDER = 'CL0041 Alder & Finch Ltd'

let scratch = ''
let place = ''
let pcFolder = ''
let db: Db
let ipc: TestIpc
let users: ReturnType<typeof createTestDb>['users']
let alder = 0

/** The handlers registered with the switch as given, on a fresh practice with one client. */
function practice(clientFolders: boolean, options: { readOnly?: boolean } = {}): void {
  setFilesSwitches({ clientFolders })
  const made = createTestDb()
  db = made.db
  users = made.users
  ipc = createTestIpc(db, { now: () => NOW, readOnly: options.readOnly })
  alder = addClient(db, { code: 'CL0041', name: 'Alder & Finch Ltd' })
}

/** Chooses the place and connects this PC to it, as the two channels do, with the client's folder already in it. */
async function connected(): Promise<void> {
  const id = newLocationId()
  recordPracticeLocation(db, id, null, NOW)
  await writeMarker(place, id)
  writePcPath(pcFolder, id, place, NOW)
  mkdirSync(join(place, ALDER))
}

const as = (role: Role): TestIpc => {
  ipc.signInAs(role)
  return ipc
}
const refusal = async (role: Role): Promise<{ code: string; message: string }> => {
  const answer = await as(role).call('files.scanNow', undefined)
  if (answer.ok) throw new Error(`files.scanNow was allowed for ${role}`)
  return answer.error
}
const runs = (): Array<{ cause: string; started_by: number | null; complete: number; added: number }> => db.prepare('SELECT cause, started_by, complete, added FROM file_scans ORDER BY id').all() as never
const indexed = (): string[] => db.prepare("SELECT rel_path FROM client_files WHERE state = 'present' ORDER BY rel_path").pluck().all() as string[]

beforeEach(() => {
  scratch = realpathSync.native(mkdtempSync(join(tmpdir(), 'aeterna-scan-now-')))
  place = join(scratch, 'Client folders')
  pcFolder = join(scratch, 'this-pc')
  const dataRoot = join(scratch, 'AppData', 'AETERNA CRM')
  for (const dir of [place, pcFolder, dataRoot]) mkdirSync(dir, { recursive: true })
  setDataPaths(dataPathsFor(dataRoot, undefined, { pcFolder }))
})

afterEach(() => {
  setFilesSwitches(null)
  clearClientChangeListeners()
  clearClientDeleteChecks()
  rmSync(scratch, { recursive: true, force: true })
})

describe('Scan now', () => {
  it('scans the client folders for anyone signed in, and answers with the run’s counts', async () => {
    practice(true)
    await connected()
    writeFileSync(join(place, ALDER, 'Accounts 2026.pdf'), 'made-up accounts')
    writeFileSync(join(place, ALDER, 'Engagement letter.pdf'), 'made-up letter')

    const run = await as('staff').ok('files.scanNow', undefined)

    expect(run).toEqual({
      cause: 'manual',
      startedAt: NOW.toISOString(),
      finishedAt: expect.any(String),
      complete: true,
      folders: 1,
      files: 2,
      added: 2,
      changed: 0,
      moved: 0,
      missing: 0,
      back: 0,
      leftOver: 0,
      problem: null
    } satisfies Record<keyof FileScanSummary, unknown>)
    expect(indexed()).toEqual(['Accounts 2026.pdf', 'Engagement letter.pdf'])
  })

  it('reads files’ content for ten minutes, where the hourly scan reads for one', async () => {
    practice(true)
    await connected()
    for (let n = 1; n <= 8; n++) writeFileSync(join(place, ALDER, `Statement ${n}.pdf`), `made-up statement ${n}`)
    // The scan looks at its clock once as the reading starts and once before each file. Here every look is a minute and a half on.
    let looks = 0
    const clock = vi.spyOn(performance, 'now').mockImplementation(() => ++looks * 90_000)

    const run = await as('staff')
      .ok('files.scanNow', undefined)
      .finally(() => clock.mockRestore())

    // Six files fit in ten minutes at that pace (9 minutes; a seventh would end at 10½), and the other two wait for the next scan.
    expect(SCAN_NOW_BUDGET_MS).toBe(10 * 60_000)
    expect(run).toMatchObject({ complete: false, files: 8, added: 6, leftOver: 2 })
    expect(indexed()).toHaveLength(6)
  })

  it('is for every role, and records who pressed it', async () => {
    practice(true)
    await connected()

    for (const role of ['staff', 'manager', 'partner'] as const) await as(role).ok('files.scanNow', undefined)

    expect(runs().map((run) => [run.cause, run.started_by])).toEqual([
      ['manual', users.staff.id],
      ['manual', users.manager.id],
      ['manual', users.partner.id]
    ])
  })

  it('is refused to someone who is not signed in', async () => {
    practice(true)
    await connected()
    ipc.signOut()

    const answer = await ipc.call('files.scanNow', undefined)

    expect(answer.ok ? null : answer.error.code).toBe('unauthenticated')
    expect(runs()).toEqual([])
  })

  it('answers with nothing that names a client, a file or a path', async () => {
    practice(true)
    await connected()
    writeFileSync(join(place, ALDER, 'Accounts 2026.pdf'), 'made-up accounts')

    const told = JSON.stringify(await as('staff').ok('files.scanNow', undefined))

    for (const word of ['Alder', 'CL0041', 'Accounts 2026', place, scratch]) expect(told).not.toContain(word)
  })

  it('tells open screens whose files changed, and is what the place’s last scan then says', async () => {
    practice(true)
    await connected()
    writeFileSync(join(place, ALDER, 'Accounts 2026.pdf'), 'made-up accounts')

    const run = await as('manager').ok('files.scanNow', undefined)

    expect(ipc.events).toEqual([{ event: 'files.changed', payload: { clientIds: [alder], at: expect.any(String) } }])
    expect((await as('manager').ok('fileLocation.get', undefined)).lastScan).toEqual(run)
  })

  it('logs the run as counts, naming no file and no path', async () => {
    practice(true)
    await connected()
    writeFileSync(join(place, ALDER, 'Accounts 2026.pdf'), 'made-up accounts')

    await as('staff').ok('files.scanNow', undefined)

    expect(ipc.log.lines.filter((line) => line.includes('scanned')).map((line) => line.slice(line.indexOf('The client')))).toEqual(['The client folders were scanned: 1 new.'])
    for (const word of ['Accounts 2026', 'Alder', place, scratch]) expect(ipc.log.lines.join('\n')).not.toContain(word)
  })

  it('writes nothing to the audit log for what it finds', async () => {
    practice(true)
    await connected()
    // The first scan takes the folder as the client's, which is the client's history; what a scan finds in it afterwards is not.
    await as('staff').ok('files.scanNow', undefined)
    const before = ipc.auditCount()
    writeFileSync(join(place, ALDER, 'Accounts 2026.pdf'), 'made-up accounts')

    const run = await as('staff').ok('files.scanNow', undefined)

    expect(run.added).toBe(1)
    expect(ipc.auditCount()).toBe(before)
  })

  it('is allowed while the app is read-only: it records what the disk holds and changes no client’s record', async () => {
    practice(true, { readOnly: true })
    await connected()
    writeFileSync(join(place, ALDER, 'Accounts 2026.pdf'), 'made-up accounts')

    const run = await as('staff').ok('files.scanNow', undefined)

    expect(run).toMatchObject({ complete: true, added: 1 })
    // The app is read-only here: a step that changes what the practice keeps is refused.
    const connect = await as('partner').call('fileLocation.connect', undefined)
    expect(connect.ok ? null : connect.error.code).toBe('read_only')
  })
})

describe('Scan now while the place is not ready on this PC', () => {
  const STATES: Array<{ state: string; arrange: () => Promise<void>; words: string }> = [
    {
      state: 'no place has been chosen',
      arrange: async () => undefined,
      words: 'The client folders have no place yet, so there is nothing to scan. A partner chooses the place in Settings → Client folders.'
    },
    {
      state: 'this PC is not connected',
      arrange: async () => {
        recordPracticeLocation(db, newLocationId(), null, NOW)
      },
      words: 'This PC isn’t connected to the client folders, so it can’t scan them. A manager or a partner connects it in Settings → Client folders.'
    },
    {
      state: 'the place can’t be reached',
      arrange: async () => {
        await connected()
        rmSync(place, { recursive: true })
      },
      words: 'The client folders can’t be reached from this PC just now, so they can’t be scanned. Check that the drive is plugged in or the share is on, then scan again.'
    },
    {
      state: 'the folder is not the practice’s',
      arrange: async () => {
        await connected()
        rmSync(join(place, MARKER_FILE))
      },
      words: 'The folder this PC is connected to isn’t the practice’s client folders, so it wasn’t scanned. Settings → Client folders says why.'
    }
  ]

  for (const { state, arrange, words } of STATES) {
    it(`is refused when ${state}, in words that say what to do and never the path`, async () => {
      practice(true)
      await arrange()

      const error = await refusal('staff')

      expect(error).toEqual({ code: 'conflict', message: words })
      expect(error.message).not.toContain(scratch)
      expect(runs()).toEqual([])
      expect(indexed()).toEqual([])
    })
  }

  it('is refused as out of reach when the place goes between the look at it and the scan', async () => {
    practice(true)
    await connected()
    // A scan's first act is to look at its clock, and the place has been looked at by then: the marker goes at that moment.
    const clock = vi.spyOn(performance, 'now').mockImplementationOnce(() => {
      rmSync(join(place, MARKER_FILE))
      return 0
    })

    const error = await refusal('staff').finally(() => clock.mockRestore())

    expect(error).toEqual({ code: 'conflict', message: 'The client folders can’t be reached from this PC just now, so they can’t be scanned. Check that the drive is plugged in or the share is on, then scan again.' })
    expect(runs()).toEqual([])
    expect(readdirSync(place)).toEqual([ALDER])
  })

  it('marks nothing missing on an empty disk under the same name', async () => {
    practice(true)
    await connected()
    writeFileSync(join(place, ALDER, 'Accounts 2026.pdf'), 'made-up accounts')
    await as('staff').ok('files.scanNow', undefined)
    rmSync(place, { recursive: true })
    mkdirSync(place)

    expect((await refusal('staff')).code).toBe('conflict')
    expect(indexed()).toEqual(['Accounts 2026.pdf'])
    expect(readdirSync(place)).toEqual([])
  })
})

describe('Scan now while client folders are switched off', () => {
  it('answers unavailable, looks at nothing and records nothing', async () => {
    practice(false)
    await connected()
    writeFileSync(join(place, ALDER, 'Accounts 2026.pdf'), 'made-up accounts')

    const error = await refusal('partner')

    expect(error.code).toBe('unavailable')
    expect(runs()).toEqual([])
    expect(indexed()).toEqual([])
  })
})

describe('Scan now when the scan stops on a fault', () => {
  it('says so in words of its own, and neither the answer nor the log holds the fault’s', async () => {
    practice(true)
    await connected()
    writeFileSync(join(place, ALDER, 'Passport.pdf'), 'made-up passport')
    db.exec(`CREATE TRIGGER made_up_fault BEFORE INSERT ON client_files BEGIN SELECT RAISE(ABORT, 'cannot open ${place}/${ALDER}/Passport.pdf'); END`)

    const error = await refusal('staff')

    expect(error).toEqual({ code: 'internal', message: 'The scan stopped on an error and didn’t finish. Scan again; if it keeps stopping, contact support with the app’s log, which has the error’s code.' })
    expect(ipc.log.lines.filter((line) => line.includes('Scan now')).map((line) => line.slice(line.indexOf('Scan now')))).toEqual(['Scan now stopped on an error (SQLITE_CONSTRAINT_TRIGGER).'])
    for (const word of ['Passport', 'Alder', scratch, 'cannot open']) expect(ipc.log.lines.join('\n')).not.toContain(word)
  })
})
