import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { recordChange, SYSTEM_ACTOR } from '@main/access/audit'
import { setBackupPlatform, type BackupPlatform } from '@main/backup/platform'
import { changesOf, londonDayEnd, londonDayStart } from '@main/records/aml/audit-log'
import { csvCell } from '@main/records/aml/csv'
import { writeStreamAtomic } from '@main/system/atomic-write'
import { practice, staff, verifiedCheck, type Practice } from './helpers'

const fakePlatform = (savePath: string | null): BackupPlatform => ({
  chooseFolder: async () => null,
  chooseBackupFile: async () => null,
  chooseSavePath: async () => savePath,
  openPath: async () => '',
  renderPdf: async () => Buffer.alloc(0),
  printHtml: async () => false,
  notify: () => undefined,
  relaunch: () => undefined
})

describe('the audit log', () => {
  let p: Practice
  let alder: number
  let dir: string
  beforeEach(async () => {
    p = practice()
    dir = mkdtempSync(join(tmpdir(), 'aeterna-audit-'))
    alder = await p.client('Alder Bakeries Ltd', { assignedToId: staff.id })
    await p.ok('staff', 'aml.save', { values: verifiedCheck(alder) as never })
    await p.ok('partner', 'clients.update', { id: alder, values: { vatNumber: 'GB999999973', email: 'office@alder.example' } })
    recordChange(p.db, { ...SYSTEM_ACTOR, name: 'Deadline check' }, { action: 'deadlines.recheck', entity: 'deadline', summary: 'Worked out deadlines again' }, new Date('2026-10-26T09:00:00Z'))
  })
  afterEach(() => {
    setBackupPlatform(null)
    rmSync(dir, { recursive: true, force: true })
  })

  it('pages newest first, names the fields each change touched in words, and offers the filter choices', async () => {
    const page = await p.ok('manager', 'audit.list', {})
    expect(page.entries[0]).toMatchObject({ actionLabel: 'Deadlines · rechecked', who: 'Deadline check', actor: { kind: 'system' } })
    const update = page.entries.find((e) => e.action === 'clients.update')!
    expect(update.who).toBe('Pat Partner')
    expect(update.entityLabel).toBe('Client')
    expect(update.client).toEqual({ id: alder, code: expect.any(String), name: 'Alder Bakeries Ltd' })
    expect(update.changed.map((c) => c.label).sort()).toEqual(expect.arrayContaining(['VAT number', 'email']))
    expect(update.changed.find((c) => c.label === 'VAT number')).toMatchObject({ before: null, after: 'GB999999973' })
    const create = page.entries.find((e) => e.action === 'aml.create')!
    expect(create.actionLabel).toBe('AML · added')
    expect(create.entityLabel).toBe('AML check')
    expect(create.changed).toEqual([])
    expect(JSON.stringify(create.after)).not.toContain('533845612')
    expect(page.people.map((x) => x.name)).toEqual(['Pat Partner', 'Sam Staff'])
    expect(page.systemEntries).toBe(1)
    expect(page.actions.find((a) => a.action === 'aml.create')?.label).toBe('AML · added')
    expect(page.entities.map((e) => e.entity)).toContain('aml_check')
    expect(page.total).toBe(page.entries.length)
    expect(page.nextBeforeId).toBeNull()
  })

  it('narrows by person, the app, action, kind of record, client, words and days, and pages', async () => {
    expect((await p.ok('manager', 'audit.list', { actor: staff.id })).entries.every((e) => e.actor.id === staff.id)).toBe(true)
    expect((await p.ok('manager', 'audit.list', { actor: 'system' })).entries.map((e) => e.action)).toEqual(['deadlines.recheck'])
    expect((await p.ok('manager', 'audit.list', { action: 'aml.create' })).total).toBe(1)
    expect((await p.ok('manager', 'audit.list', { entity: 'aml_check' })).total).toBe(1)
    expect((await p.ok('manager', 'audit.list', { clientId: alder })).entries.every((e) => e.client?.id === alder)).toBe(true)
    expect((await p.ok('manager', 'audit.list', { search: 'GB999999973' })).entries.map((e) => e.action)).toEqual(['clients.update'])
    expect((await p.ok('manager', 'audit.list', { search: '100%' })).total).toBe(0)
    // Days are UK days: the system entry on 26 October, everything else on the 27th.
    expect((await p.ok('manager', 'audit.list', { from: '2026-10-27' })).entries.some((e) => e.action === 'deadlines.recheck')).toBe(false)
    expect((await p.ok('manager', 'audit.list', { to: '2026-10-26' })).entries.map((e) => e.action)).toEqual(['deadlines.recheck'])
    expect((await p.refused('manager', 'audit.list', { from: '2026-10-28', to: '2026-10-27' })).field).toBe('to')
    const first = await p.ok('manager', 'audit.list', { limit: 2 })
    expect(first.entries).toHaveLength(2)
    expect(first.nextBeforeId).toBe(first.entries[1].id)
    const second = await p.ok('manager', 'audit.list', { limit: 2, beforeId: first.nextBeforeId })
    expect(second.entries[0].id).toBeLessThan(first.entries[1].id)
    expect(first.total).toBe(second.total)
  })

  it('is for managers and partners only', async () => {
    expect((await p.refused('staff', 'audit.list', {})).message).toBe('Only a manager or a partner can see the audit log.')
    expect((await p.refused('staff', 'audit.check', undefined)).code).toBe('forbidden')
    expect((await p.refused('staff', 'audit.exportCsv', {})).code).toBe('forbidden')
  })

  it('checks the chain and names an entry changed outside the app', async () => {
    const intact = await p.ok('manager', 'audit.check', undefined)
    expect(intact.ok).toBe(true)
    expect(intact.entries).toBeGreaterThan(3)
    expect(intact.head?.fingerprint).toMatch(/^[0-9A-F]{4} [0-9A-F]{4} [0-9A-F]{4} [0-9A-F]{4}$/)
    expect(intact.problem).toBeNull()
    p.db.exec('DROP TRIGGER audit_log_append_only_update')
    p.db.prepare("UPDATE audit_log SET summary = 'nothing happened' WHERE id = 2").run()
    const changed = await p.ok('manager', 'audit.check', undefined)
    expect(changed.ok).toBe(false)
    expect(changed.problem).toEqual({ firstBadId: 2, reason: 'changed', message: 'Audit entry 2 was changed outside the app.' })
    p.db.exec('DROP TRIGGER audit_log_append_only_delete')
    p.db.prepare('DELETE FROM audit_log WHERE id = (SELECT max(id) FROM audit_log)').run()
    expect((await p.ok('manager', 'audit.check', undefined)).problem?.reason).toBe('changed')
  })

  it('saves the matching entries as CSV, recording the export, and works while read-only', async () => {
    const path = join(dir, 'audit.csv')
    setBackupPlatform(fakePlatform(path))
    const before = (await p.ok('manager', 'audit.list', {})).total
    const r = await p.ok('manager', 'audit.exportCsv', { actor: staff.id })
    expect(r).toEqual({ saved: true, path, entries: expect.any(Number) })
    const text = readFileSync(path, 'utf8')
    expect(text.startsWith('﻿')).toBe(true)
    const lines = text.slice(1).trimEnd().split('\r\n')
    expect(lines[0]).toBe('Entry,When (UTC),When (UK),Who,Action,Kind of record,Record,Client code,Client,Summary,Fields changed,Before,After')
    expect(lines).toHaveLength(r.entries + 1)
    expect(lines.slice(1).every((l) => l.includes('Sam Staff'))).toBe(true)
    expect(text).not.toContain('533845612')
    const recorded = p.audit('audit.exportCsv')
    expect(recorded).toHaveLength(1)
    expect(recorded[0].summary).toMatch(/^Saved \d+ entr(y|ies) of the audit log as CSV$/)
    expect((recorded[0].after as { filters: unknown }).filters).toEqual({ actor: staff.id })
    expect((await p.ok('manager', 'audit.list', {})).total).toBe(before + 1)
    // Cancelling the dialog saves nothing and records nothing.
    setBackupPlatform(fakePlatform(null))
    expect(await p.ok('manager', 'audit.exportCsv', {})).toEqual({ saved: false, path: null, entries: 0 })
    expect(p.audit('audit.exportCsv')).toHaveLength(1)
    // Read-only: the export still works.
    const q = practice({ readOnly: true })
    setBackupPlatform(fakePlatform(join(dir, 'ro.csv')))
    expect((await q.ok('partner', 'audit.exportCsv', {})).saved).toBe(true)
  })

  it('writes a long export page by page, every entry once, newest first, with the file private to the account', async () => {
    const at = new Date('2026-10-27T12:00:00Z')
    p.db.transaction(() => {
      for (let i = 0; i < 4500; i++) recordChange(p.db, { ...SYSTEM_ACTOR, name: 'Bulk' }, { action: 'deadlines.recheck', entity: 'deadline', summary: `Entry ${i}` }, at)
    })()
    const path = join(dir, 'long.csv')
    setBackupPlatform(fakePlatform(path))
    const total = (await p.ok('manager', 'audit.list', {})).total
    const r = await p.ok('manager', 'audit.exportCsv', {})
    expect(r.entries).toBe(total)
    const text = readFileSync(path, 'utf8')
    expect(text.endsWith('\r\n')).toBe(true)
    const ids = text.slice(1).trimEnd().split('\r\n').slice(1).map((l) => Number(l.split(',')[0]))
    expect(ids).toHaveLength(total)
    expect(ids.every((id, i) => i === 0 || id < ids[i - 1])).toBe(true)
    if (process.platform !== 'win32') expect(statSync(path).mode & 0o777).toBe(0o600)
    expect(readdirSync(dir)).toEqual(['long.csv'])
  })

  it('leaves nothing at the chosen name when the export fails part way, and keeps a file already there', async () => {
    const at = new Date('2026-10-27T12:00:00Z')
    p.db.transaction(() => {
      for (let i = 0; i < 2100; i++) recordChange(p.db, { ...SYSTEM_ACTOR, name: 'Bulk' }, { action: 'deadlines.recheck', entity: 'deadline', summary: `Entry ${i}` }, at)
    })()
    const fresh = join(dir, 'fresh.csv')
    const kept = join(dir, 'kept.csv')
    writeFileSync(kept, 'earlier export')
    const prepare = p.db.prepare.bind(p.db)
    const spy = vi.spyOn(p.db, 'prepare').mockImplementation(((sql: string) => {
      const stmt = prepare(sql)
      if (!sql.includes('FROM audit_log a') || !sql.includes('a.id < ?')) return stmt
      let pages = 0
      return new Proxy(stmt, {
        get(target, key) {
          if (key !== 'all') return Reflect.get(target, key)
          return (...args: unknown[]) => {
            if (++pages > 1) throw new Error('disk went away')
            return target.all(...args)
          }
        }
      })
    }) as typeof p.db.prepare)
    try {
      for (const path of [fresh, kept]) {
        setBackupPlatform(fakePlatform(path))
        await expect(p.ok('manager', 'audit.exportCsv', {})).rejects.toThrow()
      }
    } finally {
      spy.mockRestore()
    }
    expect(existsSync(fresh)).toBe(false)
    expect(readFileSync(kept, 'utf8')).toBe('earlier export')
    expect(readdirSync(dir)).toEqual(['kept.csv'])
    expect(p.audit('audit.exportCsv')).toHaveLength(0)
  })

  it('streams a file into place only once it is written in full', () => {
    const path = join(dir, 'stream.txt')
    writeStreamAtomic(path, (write) => {
      write('one,')
      write(Buffer.from('two'))
      expect(existsSync(path)).toBe(false)
    })
    expect(readFileSync(path, 'utf8')).toBe('one,two')
    expect(() =>
      writeStreamAtomic(path, (write) => {
        write('half')
        throw new Error('stopped')
      })
    ).toThrow('stopped')
    expect(readFileSync(path, 'utf8')).toBe('one,two')
    expect(readdirSync(dir)).toEqual(['stream.txt'])
  })

  it('reads changes, UK day bounds and CSV cells the way Excel needs', () => {
    expect(changesOf({ a: 1, b: 'x', c: null }, { a: 1, b: 'y', c: 2 }).map((c) => c.field)).toEqual(['b', 'c'])
    expect(changesOf(null, { a: 1 })).toEqual([])
    expect(changesOf('text', { a: 1 })).toEqual([])
    expect(londonDayStart('2026-01-15')).toBe('2026-01-15T00:00:00.000Z')
    expect(londonDayStart('2026-07-15')).toBe('2026-07-14T23:00:00.000Z')
    expect(londonDayEnd('2026-07-15')).toBe('2026-07-15T23:00:00.000Z')
    expect(csvCell('=SUM(A1)')).toBe("'=SUM(A1)")
    expect(csvCell('-12.50')).toBe('-12.50')
    expect(csvCell('Alder, Birch "and" Co')).toBe('"Alder, Birch ""and"" Co"')
    expect(csvCell(null)).toBe('')
    expect(csvCell({ a: 1 })).toBe('"{""a"":1}"')
  })
})
