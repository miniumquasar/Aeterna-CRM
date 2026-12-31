/** How fast group reminders go (block 11E; `groupMessages.savePace`): who sets it, its limits, and what is kept of it. */
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { setFilesSwitches } from '@main/files/switch'
import { clearSessionBindings } from '@main/ipc/context'
import { clearHandlers } from '@main/ipc/registry'
import { clearJobs } from '@main/jobs'
import { scopeKit, type ScopeKit } from '../../../helpers/access'
import { registerAllForTest } from '../../../helpers/ipc'

let kit: ScopeKit
beforeEach(() => {
  setFilesSwitches({ groupReminders: true })
  registerAllForTest()
  kit = scopeKit()
  kit.signInAs('manager')
})
afterEach(() => {
  clearJobs()
  setFilesSwitches(null)
  clearHandlers()
  clearSessionBindings()
})
const kept = async (): Promise<number> => (await kit.ipc.ok('groupMessages.list', undefined)).seconds
const audits = (): unknown[] => kit.db.prepare("SELECT summary FROM audit_log WHERE action = 'groupMessages.savePace' ORDER BY id").pluck().all()

describe('the pace of group reminders', () => {
  it('is 20 seconds until a manager changes it, which is told once', async () => {
    expect(await kept()).toBe(20)
    expect(await kit.ipc.ok('groupMessages.savePace', { seconds: 45 })).toEqual({ seconds: 45 })
    await kit.ipc.ok('groupMessages.savePace', { seconds: 45 })
    expect(await kept()).toBe(45)
    expect(audits()).toEqual(['Group reminders go one every 45 seconds'])
    expect(kit.ipc.events.map((e) => e.event)).toContain('groupMessages.changed')
  })

  it('is from 5 to 300 seconds, and not for staff', async () => {
    for (const seconds of [4, 301, 5.5]) expect(await kit.ipc.call('groupMessages.savePace', { seconds }), String(seconds)).toMatchObject({ ok: false, error: { code: 'invalid', field: 'seconds' } })
    for (const seconds of [5, 300]) expect(await kit.ipc.ok('groupMessages.savePace', { seconds })).toEqual({ seconds })
    kit.signInAs('staff')
    expect(await kit.ipc.call('groupMessages.savePace', { seconds: 30 })).toMatchObject({ ok: false, error: { code: 'forbidden' } })
  })
})
