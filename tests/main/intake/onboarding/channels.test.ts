/**
 * The channels of clients' onboarding checklists, and the job that keeps them
 * (block 11G; src/main/ipc/client-onboarding.ts). Everyone is made up.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { clientOnboardingChannels } from '@shared/contracts/onboarding'
import type { Channel } from '@shared/ipc/contract'
import { createMemoryLogger } from '@main/app/logger'
import { ONBOARDING_OFF, setFilesSwitches } from '@main/files/switch'
import { catchUp } from '@main/intake/onboarding/course'
import { ONBOARDING_JOB } from '@main/ipc/client-onboarding'
import { clearSessionBindings } from '@main/ipc/context'
import { clearHandlers } from '@main/ipc/registry'
import { clearJobs, registeredJobs, startJobs } from '@main/jobs'
import { setLicenceService } from '@main/licence/runtime'
import { proveClientScoping, scopeKit, type ScopeKit } from '../../../helpers/access'
import { registerAllForTest } from '../../../helpers/ipc'

let kit: ScopeKit
beforeEach(() => setFilesSwitches({ onboarding: true }))
afterEach(() => {
  clearJobs()
  vi.useRealTimers()
  setLicenceService(null)
  setFilesSwitches(null)
  clearHandlers()
  clearSessionBindings()
})

/** Puts the client in Onboarding, with a checklist, and gives a step of theirs. */
function onboarding(k: ScopeKit, key = 'identity'): number {
  k.db.prepare("UPDATE clients SET status = 'onboarding' WHERE id = ?").run(k.clientId)
  catchUp(k.db, k.now())
  return k.db.prepare('SELECT s.id FROM client_onboarding_steps s JOIN client_onboardings o ON o.id = s.onboarding_id WHERE o.client_id = ? AND s.key = ?').pluck().get(k.clientId, key) as number
}
/** A file of the client's, as its record. */
function file(k: ScopeKit): number {
  const folder = k.db.prepare("INSERT INTO file_folders (client_id, folder_name) VALUES (?, 'Made up')").run(k.clientId).lastInsertRowid
  return Number(k.db.prepare("INSERT INTO client_files (folder_id, rel_path, file_name, size_bytes, source) VALUES (?, 'a.pdf', 'a.pdf', 1, 'app')").run(folder).lastInsertRowid)
}

proveClientScoping({
  'clientOnboarding.list': { arrange: (k) => void onboarding(k), shows: (rows, k) => rows.some((r) => r.client.id === k.clientId) },
  'clientOnboarding.get': { arrange: (k) => (onboarding(k), { clientId: k.clientId }), shows: 'refused' },
  'clientOnboarding.setStep': { arrange: (k) => ({ id: onboarding(k), state: 'verified' as const }), shows: 'refused' },
  'clientOnboarding.addFiles': { arrange: (k) => ({ id: onboarding(k), fileIds: [file(k)] }), shows: 'refused' },
  'clientOnboarding.removeFile': {
    arrange: (k) => ({ id: Number(k.db.prepare("INSERT INTO client_onboarding_files (step_id, client_file_id, file_name) VALUES (?, ?, 'a.pdf')").run(onboarding(k), file(k)).lastInsertRowid) }),
    shows: 'refused'
  },
  'clientOnboarding.finish': {
    arrange: (k) => {
      onboarding(k)
      k.db.prepare('UPDATE client_onboarding_steps SET required = 0').run()
      return { clientId: k.clientId }
    },
    shows: 'refused'
  },
  'clientOnboarding.chasers': {
    arrange: (k) => {
      onboarding(k)
      k.db.prepare("UPDATE client_onboarding_steps SET open_since = '2026-01-01' WHERE open_since IS NOT NULL").run()
    },
    shows: (found, k) => found.some((c) => c.client.id === k.clientId)
  },
  'clientOnboarding.asked': { arrange: (k) => ({ clientId: k.clientId, stepIds: [onboarding(k)] }), shows: 'refused' }
})

describe('the channels', () => {
  it('answer that onboarding isn’t switched on while it is off, and no job is registered', async () => {
    setFilesSwitches({ clientFolders: true, enquiries: true, mailboxes: true, groupReminders: true })
    registerAllForTest()
    kit = scopeKit()
    kit.signInAs('partner')
    for (const channel of Object.keys(clientOnboardingChannels) as Channel[]) {
      expect(await kit.ipc.call(channel, {} as never), channel).toMatchObject({ ok: false, error: { code: 'unavailable', message: ONBOARDING_OFF } })
    }
    expect(registeredJobs()).not.toContain(ONBOARDING_JOB.name)
  })

  it('hold a client the client list would make active, tell the screens of a change, and let them go from here', async () => {
    registerAllForTest()
    kit = scopeKit()
    kit.signInAs('partner')
    await kit.ipc.ok('clients.setStatus', { ids: [kit.clientId], status: 'onboarding' })
    expect(await kit.ipc.call('clients.setStatus', { ids: [kit.clientId], status: 'active' })).toMatchObject({ ok: false, error: { code: 'conflict', field: 'status' } })
    const found = await kit.ipc.ok('clientOnboarding.get', { clientId: kit.clientId })
    kit.ipc.events.length = 0
    await kit.ipc.ok('clientOnboarding.setStep', { id: found?.steps.find((s) => s.key === 'identity')?.id ?? 0, state: 'verified' })
    expect(kit.ipc.events).toEqual([{ event: 'clientOnboarding.changed', payload: { clientId: kit.clientId, at: expect.any(String) } }])
    expect(await kit.ipc.ok('clientOnboarding.finish', { clientId: kit.clientId, reason: 'Made up' })).toMatchObject({ state: 'overridden' })
    expect((await kit.ipc.ok('clients.get', { id: kit.clientId })).status).toBe('active')
  })
})

describe('after an import', () => {
  it('a client who came in Onboarding has a checklist as soon as anybody looks, and none is written while the data is read-only', async () => {
    registerAllForTest()
    kit = scopeKit()
    kit.signInAs('partner')
    const [onboarding, count] = [kit.db.prepare("UPDATE clients SET status = 'onboarding' WHERE id = ?"), (): unknown => kit.db.prepare('SELECT count(*) FROM client_onboardings').pluck().get()]
    onboarding.run(kit.clientId)
    setLicenceService({ isReadOnly: () => true } as never)
    expect([await kit.ipc.ok('clientOnboarding.list', undefined), count()]).toEqual([[], 0])
    setLicenceService(null)
    expect((await kit.ipc.ok('clientOnboarding.list', undefined)).map((c) => c.client.id)).toEqual([kit.clientId])
    kit.db.prepare("UPDATE client_onboarding_steps SET open_since = '2026-01-01' WHERE open_since IS NOT NULL").run()
    expect(await kit.ipc.ok('clientOnboarding.chasers', undefined)).toHaveLength(1)
    kit.db.prepare("UPDATE clients SET status = 'active' WHERE id = ?").run(kit.clientId)
    expect(await kit.ipc.ok('clientOnboarding.chasers', undefined)).toEqual([])
    expect((await kit.ipc.ok('clientOnboarding.get', { clientId: kit.clientId }))?.state).toBe('ended')
    onboarding.run(kit.clientId)
    expect((await kit.ipc.ok('clientOnboarding.get', { clientId: kit.clientId }))?.state).toBe('open')
  })
})

describe('the job', () => {
  it('starts what is missing, and writes nothing while the data is read-only', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval'] })
    registerAllForTest()
    kit = scopeKit()
    kit.db.prepare("UPDATE clients SET status = 'onboarding' WHERE id = ?").run(kit.clientId)
    const count = (): unknown => kit.db.prepare('SELECT count(*) FROM client_onboardings').pluck().get()
    const events: string[] = []
    setLicenceService({ isReadOnly: () => true } as never)
    startJobs({ db: kit.db, log: createMemoryLogger(), now: () => kit.now(), emit: ((event: string) => void events.push(event)) as never }, [ONBOARDING_JOB.name])
    await vi.advanceTimersByTimeAsync(ONBOARDING_JOB.firstRunAfterMs)
    expect(count()).toBe(0)
    setLicenceService(null)
    await vi.advanceTimersByTimeAsync(ONBOARDING_JOB.everyMs)
    expect([count(), events]).toEqual([1, ['clientOnboarding.changed']])
  })
})
