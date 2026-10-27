/**
 * The backup, recovery-sheet, unlock and system channels through the real
 * registry, on a practice database on disk: who may do what, password
 * re-entry for restoring and the recovery sheet, the audit entries, backups
 * staying open while read-only, the daily job, the setup wizard's step, the
 * person-link checks and restore on a new PC during setup.
 */
import { existsSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { recoveryGroups } from '@shared/contracts/backup'
import { addStartupNotice, clearStartupNotices } from '@main/app/notices'
import { personLinks, resetPersonLinkChecks } from '@main/auth/person-links'
import { clearAllReauth } from '@main/auth/reauth'
import { clearSetupProbes, setupProgressStates } from '@main/auth/setup-state'
import { backupEnvironment } from '@main/backup/environment'
import { readPendingRestore, restoreMarkerPath } from '@main/backup/restore'
import { runAutomaticIfDue } from '@main/backup/service'
import { registeredJobs } from '@main/jobs'
import { keyFingerprint } from '@main/security/recovery-sheet'
import { createTestIpc } from '../../helpers/ipc'
import { KEY, OTHER_KEY, cleanUp, kit, practice, scratch, fakePlatform } from './helpers'

afterEach(() => {
  cleanUp()
  resetPersonLinkChecks()
  clearSetupProbes()
  clearAllReauth()
  clearStartupNotices()
})

const auditOf = (db: ReturnType<typeof practice>['db'], action: string): Array<{ actor_name: string; summary: string | null }> =>
  db.prepare('SELECT actor_name, summary FROM audit_log WHERE action = ? ORDER BY id').all(action) as Array<{ actor_name: string; summary: string | null }>

describe('backups through the registry', () => {
  it('is for partners and managers; staff are refused', async () => {
    const k = kit()
    k.ipc.signInAs('staff')
    expect(await k.ipc.call('backup.status', undefined)).toMatchObject({ ok: false, error: { code: 'forbidden' } })
    expect(await k.ipc.call('backup.create', undefined)).toMatchObject({ ok: false, error: { code: 'forbidden' } })
    k.ipc.signOut()
    expect(await k.ipc.call('backup.status', undefined)).toMatchObject({ ok: false, error: { code: 'unauthenticated' } })
    k.ipc.signInAs('manager')
    const status = await k.ipc.ok('backup.status', undefined)
    expect(status).toMatchObject({ available: true, count: 0, keep: 14, keyFingerprint: keyFingerprint(KEY), canRestore: false, settings: { automatic: true, time: '12:30', folder: null } })
    expect(status.folder).toMatchObject({ isDefault: true, path: k.p.paths.backups })
  })

  it('backs up now, lists it, tests it, and records each in the audit log', async () => {
    const k = kit()
    k.p.addDocument('CL0001/letter.pdf', 'A MADE-UP LETTER')
    k.ipc.signInAs('manager')
    const made = await k.ipc.ok('backup.create', { note: 'Before the year end' })
    expect(made.backup).toMatchObject({ kind: 'manual', madeBy: 'Morgan Manager', note: 'Before the year end', clients: 2, documents: 1, present: true, otherKey: false, test: null })
    expect(made.newDocuments).toBe(1)
    expect(k.ipc.events.map((e) => e.event)).toEqual(expect.arrayContaining(['backup.progressed', 'backup.changed', 'system.statusChanged']))
    expect(k.ipc.events.filter((e) => e.event === 'backup.progressed').at(-1)?.payload).toBeNull()
    const list = await k.ipc.ok('backup.list', undefined)
    expect(list).toHaveLength(1)
    const tested = await k.ipc.ok('backup.test', { id: list[0].id })
    expect(tested.test).toMatchObject({ ok: true, testedBy: 'Morgan Manager' })
    expect(tested.test?.summary).toMatch(/^Everything restores/)
    expect(auditOf(k.p.db, 'backup.create')).toEqual([{ actor_name: 'Morgan Manager', summary: 'Made a backup' }])
    expect(auditOf(k.p.db, 'backup.test')).toHaveLength(1)
    const status = await k.ipc.ok('backup.status', undefined)
    expect(status.lastBackup).toMatchObject({ kind: 'manual' })
    expect(status.lastTest).toMatchObject({ ok: true })
    expect(status.totalBytes).toBeGreaterThan(0)
  })

  it('lets only partners delete a backup, removing its file', async () => {
    const k = kit()
    k.ipc.signInAs('manager')
    const made = await k.ipc.ok('backup.create', undefined)
    expect(await k.ipc.call('backup.delete', { id: made.backup.id })).toMatchObject({ ok: false, error: { code: 'forbidden' } })
    k.ipc.signInAs('partner')
    const file = join(made.backup.folder, made.backup.fileName)
    expect(existsSync(file)).toBe(true)
    expect((await k.ipc.ok('backup.delete', { id: made.backup.id })).count).toBe(0)
    expect(existsSync(file)).toBe(false)
    expect(auditOf(k.p.db, 'backup.delete')).toEqual([{ actor_name: 'Pat Partner', summary: 'Deleted a backup' }])
    expect(await k.ipc.call('backup.delete', { id: made.backup.id })).toMatchObject({ ok: false, error: { code: 'not_found' } })
  })

  it('changes the schedule, and chooses a folder outside the data folder that can be written to', async () => {
    const k = kit()
    k.ipc.signInAs('manager')
    expect((await k.ipc.ok('backup.saveSettings', { automatic: false, time: '17:00' })).settings).toEqual({ automatic: false, time: '17:00', folder: null })
    expect(await k.ipc.call('backup.saveSettings', { time: '25:00' })).toMatchObject({ ok: false, error: { code: 'invalid', field: 'time' } })
    expect(auditOf(k.p.db, 'backup.settings')).toHaveLength(1)

    k.platform.folder = null
    expect(await k.ipc.ok('backup.chooseFolder', undefined)).toBeNull()
    k.platform.folder = join(k.p.paths.root, 'inside')
    mkdirSync(k.platform.folder)
    expect(await k.ipc.call('backup.chooseFolder', undefined)).toMatchObject({ ok: false, error: { code: 'invalid', message: expect.stringContaining('outside') } })
    k.platform.folder = join(scratch('usb-'), 'not-there')
    expect(await k.ipc.call('backup.chooseFolder', undefined)).toMatchObject({ ok: false, error: { message: expect.stringContaining('can’t be written') } })
    const usb = scratch('usb-')
    k.platform.folder = usb
    const chosen = await k.ipc.ok('backup.chooseFolder', undefined)
    expect(chosen?.folder).toMatchObject({ isDefault: false, chosen: usb, path: join(usb, `AETERNA CRM backups ${keyFingerprint(KEY)}`), problem: null })
    const made = await k.ipc.ok('backup.create', undefined)
    expect(made.backup.folder).toBe(join(usb, `AETERNA CRM backups ${keyFingerprint(KEY)}`))
    expect(made.fellBack).toBeNull()
    expect((await k.ipc.ok('backup.saveSettings', { folder: null })).folder.isDefault).toBe(true)
    await k.ipc.ok('backup.openFolder', undefined)
    expect(k.platform.calls).toContain(`openPath:${k.p.paths.backups}`)
  })

  it('stays open while AETERNA CRM is read-only', async () => {
    const k = kit()
    k.ipc.deps.isReadOnly = () => true
    k.ipc.signInAs('manager')
    expect(await k.ipc.call('backup.create', undefined)).toMatchObject({ ok: true })
    expect(await k.ipc.call('backup.saveSettings', { automatic: true })).toMatchObject({ ok: true })
  })

  it('restores a listed backup for a partner with the password confirmed, swapped in at the next start', async () => {
    const k = kit()
    k.ipc.signInAs('partner')
    const made = await k.ipc.ok('backup.create', undefined)
    expect(await k.ipc.call('backup.restore', { id: made.backup.id })).toMatchObject({ ok: false, error: { code: 'forbidden', field: 'reauth' } })
    await k.reauth()
    const prepared = await k.ipc.ok('backup.restore', { id: made.backup.id })
    expect(prepared).toMatchObject({ restarting: false, pending: { fileName: made.backup.fileName, requestedBy: 'Pat Partner', changesKey: false } })
    expect((await k.ipc.ok('backup.status', undefined)).pendingRestore).toMatchObject({ fileName: made.backup.fileName })
    expect(auditOf(k.p.db, 'backup.restorePrepared')).toHaveLength(1)
    await k.ipc.ok('backup.restartToRestore', undefined)
    await new Promise((r) => setTimeout(r, 1300))
    expect(k.platform.relaunches).toBe(1)
    const cancelled = await k.ipc.ok('backup.cancelRestore', undefined)
    expect(cancelled.pendingRestore).toBeNull()
    expect(existsSync(restoreMarkerPath(k.p.paths.root))).toBe(false)
    expect(auditOf(k.p.db, 'backup.restoreCancelled')).toHaveLength(1)
    expect(await k.ipc.call('backup.restartToRestore', undefined)).toMatchObject({ ok: false, error: { code: 'conflict' } })
  })

  it('restores a backup file from elsewhere, asking for the right sheet’s key when it isn’t this PC’s', async () => {
    const old = kit(OTHER_KEY)
    old.ipc.signInAs('manager')
    const made = await old.ipc.ok('backup.create', undefined)
    const file = join(made.backup.folder, made.backup.fileName)

    const k = kit()
    k.platform.backupFile = file
    k.ipc.signInAs('manager')
    expect(await k.ipc.call('backup.chooseFile', undefined)).toMatchObject({ ok: false, error: { code: 'forbidden' } })
    await k.signIn('partner')
    const chosen = await k.ipc.ok('backup.chooseFile', undefined)
    expect(chosen?.summary).toMatchObject({ keyFingerprint: keyFingerprint(OTHER_KEY), ownKey: false, clients: 2 })
    expect(await k.ipc.call('backup.restoreFile', { token: chosen!.token })).toMatchObject({ ok: false, error: { field: 'recoveryKey', message: expect.stringContaining(keyFingerprint(OTHER_KEY)) } })
    expect(await k.ipc.call('backup.restoreFile', { token: chosen!.token, recoveryKey: recoveryGroups(KEY).join(' ') })).toMatchObject({ ok: false, error: { message: expect.stringContaining('the backup needs the key with fingerprint') } })
    const slip = recoveryGroups(OTHER_KEY)
    slip[3] = `${slip[3][0]}${slip[3][1] === 'A' ? 'B' : 'A'}${slip[3].slice(2)}`
    expect(await k.ipc.call('backup.restoreFile', { token: chosen!.token, recoveryKey: slip.join(' ') })).toMatchObject({ ok: false, error: { field: 'group4', message: expect.stringContaining('group 4') } })
    const prepared = await k.ipc.ok('backup.restoreFile', { token: chosen!.token, recoveryKey: recoveryGroups(OTHER_KEY).join(' ') })
    expect(prepared).toMatchObject({ restarting: false, pending: { changesKey: true } })
    expect(await k.ipc.call('backup.restoreFile', { token: 'made-up' })).toMatchObject({ ok: false, error: { field: 'token' } })
  })

  it('restores on a new PC during setup, with nobody signed in, then restarts', async () => {
    const old = kit(OTHER_KEY)
    old.ipc.signInAs('manager')
    const made = await old.ipc.ok('backup.create', undefined)
    const file = join(made.backup.folder, made.backup.fileName)

    const pc = practice(KEY, { users: false })
    const platform = fakePlatform()
    platform.backupFile = file
    const ipc = createTestIpc(pc.db)
    const chosen = await ipc.ok('backup.chooseFile', undefined)
    const prepared = await ipc.ok('backup.restoreFile', { token: chosen!.token, recoveryKey: recoveryGroups(OTHER_KEY).join('') })
    expect(prepared).toMatchObject({ restarting: true, pending: { changesKey: true, clients: 2 } })
    expect(readPendingRestore(pc.paths.root)).not.toBeNull()
    await new Promise((r) => setTimeout(r, 1300))
    expect(platform.relaunches).toBe(1)

    // Once someone can sign in, nobody signed out can do it.
    const k = kit()
    k.platform.backupFile = file
    expect(await k.ipc.call('backup.chooseFile', undefined)).toMatchObject({ ok: false, error: { code: 'unauthenticated' } })
  })
})

describe('the recovery sheet through the registry', () => {
  it('is needed until a partner saves or prints it, with the password confirmed', async () => {
    const k = kit()
    k.ipc.signInAs('manager')
    expect(await k.ipc.ok('recovery.status', undefined)).toMatchObject({ needed: true, canPrint: false, fingerprint: keyFingerprint(KEY), last: null })
    expect(await k.ipc.call('recovery.savePdf', undefined)).toMatchObject({ ok: false, error: { code: 'forbidden' } })
    k.ipc.signInAs('partner')
    expect(await k.ipc.call('recovery.savePdf', undefined)).toMatchObject({ ok: false, error: { code: 'forbidden', field: 'reauth' } })
    await k.reauth()
    k.platform.savePath = null
    expect(await k.ipc.ok('recovery.savePdf', undefined)).toMatchObject({ done: false, status: { needed: true } })
    const pdf = join(scratch('sheet-'), 'Recovery sheet')
    k.platform.savePath = pdf
    const saved = await k.ipc.ok('recovery.savePdf', undefined)
    expect(saved).toMatchObject({ done: true, status: { needed: false, last: { by: 'Pat Partner', method: 'pdf' } } })
    expect(readFileSync(`${pdf}.pdf`, 'utf8')).toMatch(/^%PDF/)
    // The page drawn carries the firm, the key's groups and fingerprint.
    const html = k.platform.pdfs[0]
    expect(html).toContain('Alder &amp; Birch LLP')
    for (const g of recoveryGroups(KEY)) expect(html).toContain(g.slice(0, 4))
    expect(html).toContain(keyFingerprint(KEY))
    expect(html).not.toContain('<script')
    expect(k.ipc.events.some((e) => e.event === 'recovery.changed')).toBe(true)
    // The audit log names the fingerprint, never the key.
    const audit = k.p.db.prepare("SELECT after_json FROM audit_log WHERE action LIKE 'recovery.%'").all() as Array<{ after_json: string }>
    expect(audit).toHaveLength(1)
    expect(audit[0].after_json).toContain(keyFingerprint(KEY))
    expect(JSON.stringify(k.p.db.prepare('SELECT * FROM audit_log').all())).not.toContain(KEY)
    expect(k.ipc.log.lines.join('\n')).not.toContain(KEY)

    k.platform.printed = false
    expect(await k.ipc.ok('recovery.print', undefined)).toMatchObject({ done: false })
    k.platform.printed = true
    expect(await k.ipc.ok('recovery.print', undefined)).toMatchObject({ done: true, status: { last: { method: 'print' } } })
  })

  it('tells the setup wizard whether the recovery step is done', async () => {
    const k = kit()
    const recovery = (): string | undefined => setupProgressStates(k.p.db).find((s) => s.id === 'recovery')?.state
    expect(recovery()).toBe('todo')
    await k.signIn('partner')
    k.platform.savePath = join(scratch('sheet-'), 'sheet.pdf')
    await k.ipc.ok('recovery.savePdf', undefined)
    expect(recovery()).toBe('done')
  })

  it('keeps a person who made backups or sheets from being removed', async () => {
    const k = kit()
    await k.signIn('partner')
    k.platform.savePath = join(scratch('sheet-'), 'sheet.pdf')
    await k.ipc.ok('recovery.savePdf', undefined)
    await k.ipc.ok('backup.create', undefined)
    expect(personLinks(k.p.db, 1).map((l) => l.label)).toEqual(expect.arrayContaining(['1 backup they made or tested', '1 recovery sheet they saved or printed']))
  })
})

describe('the daily backup job', () => {
  it('is registered, makes the backup when it is due, keeps the newest 14 and says when one fails', async () => {
    const k = kit()
    expect(registeredJobs()).toEqual(expect.arrayContaining(['backup.daily', 'system.health']))
    const env = backupEnvironment(k.p.db)
    if (!env.ok) throw new Error(env.reason)
    let now = new Date(2026, 9, 1, 13, 0)
    const sink = (): void => undefined
    for (let day = 0; day < 16; day++) {
      const r = await runAutomaticIfDue(k.p.db, env.env, () => now, sink)
      expect(r).toMatchObject({ ran: true })
      expect(r.error).toBeUndefined()
      expect(await runAutomaticIfDue(k.p.db, env.env, () => now, sink)).toEqual({ ran: false })
      now = new Date(now.getTime() + 24 * 3_600_000)
    }
    const automatic = k.p.db.prepare("SELECT count(*) AS n FROM backups WHERE kind = 'automatic'").get() as { n: number }
    expect(automatic.n).toBe(14)
    expect(readdirSync(k.p.paths.backups).filter((f) => f.endsWith('.aeterna'))).toHaveLength(14)
    expect(auditOf(k.p.db, 'backup.tidy').length).toBeGreaterThan(0)
    expect(auditOf(k.p.db, 'backup.create')[0]).toEqual({ actor_name: 'Automatic backup', summary: 'Made the automatic backup' })

    // A failure (here the backup folder is a file) is kept for the banner, and the next try waits an hour.
    rmSync(k.p.paths.backups, { recursive: true, force: true })
    writeFileSync(k.p.paths.backups, 'not a folder')
    const failed = await runAutomaticIfDue(k.p.db, env.env, () => now, sink)
    expect(failed).toMatchObject({ ran: true, error: expect.stringContaining('no backup was made') })
    k.ipc.signInAs('manager')
    const status = await k.ipc.ok('system.databaseStatus', undefined)
    expect(status.backup?.problem).toMatch(/automatic backup .* didn’t work/)
    expect(await runAutomaticIfDue(k.p.db, env.env, () => new Date(now.getTime() + 60_000), sink)).toEqual({ ran: false })
  })
})

describe('unlocking and the system channels', () => {
  it('says there is nothing to unlock once the database is open', async () => {
    const k = kit()
    expect(await k.ipc.ok('unlock.status', undefined)).toEqual({ active: false, problem: null, dataFolder: null })
    expect(await k.ipc.call('unlock.submit', { recoveryKey: 'x' })).toMatchObject({ ok: false, error: { code: 'conflict' } })
  })

  it('shows the start-up notices and the database’s health, and backups that need a look to managers', async () => {
    const k = kit()
    addStartupNotice('warning', 'A made-up notice from start-up.')
    k.ipc.signInAs('staff')
    const staff = await k.ipc.ok('system.databaseStatus', undefined)
    expect(staff).toMatchObject({ health: 'ok', backup: null, notices: [{ level: 'warning', message: 'A made-up notice from start-up.' }] })
    expect(staff.notices[0].id).toMatch(/^[0-9a-f]{16}$/)
    expect(await k.ipc.call('system.openDataFolder', undefined)).toMatchObject({ ok: false, error: { code: 'forbidden' } })
    k.ipc.signInAs('manager')
    await k.ipc.ok('system.openDataFolder', undefined)
    expect(k.platform.calls).toContain(`openPath:${k.p.paths.root}`)
    expect(await k.ipc.ok('system.crashReports', undefined)).toMatchObject({ count: 0 })
  })

  it('works with an in-memory database, saying backups can’t be made', async () => {
    const { createTestDb } = await import('../../helpers/db')
    const { db } = createTestDb()
    const ipc = createTestIpc(db)
    ipc.signInAs('manager')
    expect(await ipc.ok('backup.status', undefined)).toMatchObject({ available: false, unavailableReason: expect.any(String) })
    expect(await ipc.ok('backup.list', undefined)).toEqual([])
    expect(await ipc.call('backup.create', undefined)).toMatchObject({ ok: false, error: { code: 'unavailable' } })
    expect(await ipc.ok('recovery.status', undefined)).toMatchObject({ needed: false, fingerprint: null })
  })
})
