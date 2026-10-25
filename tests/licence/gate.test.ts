import { describe, expect, it } from 'vitest'
import { classifyChannel, installIpcGate, READ_ONLY_CODE, STORAGE_READ_ONLY_CODE, wiringReport } from '../../src/main/licence/gate'
import { PRELOAD_INVOKE_CHANNELS } from '../../src/shared/ipc-channels'

describe('read-only gate', () => {
  it('classifies channels', () => {
    for (const c of ['clients:create', 'tasks:update', 'import:commit', 'import:rollback', 'registers:update-issue-status',
      'ch:bg-sync-clients', 'clients:upsert-service', 'aml:upsert']) expect([c, classifyChannel(c)]).toEqual([c, 'write'])
    for (const c of ['clients:get-all', 'import:preview', 'registers:worklist', 'dashboard:stats', 'ai:chat'])
      expect([c, classifyChannel(c)]).toEqual([c, 'read'])
    for (const c of ['licence:activate', 'backup:create', 'auth:logout', 'settings:set'])
      expect([c, classifyChannel(c)]).toEqual([c, 'exempt'])
  })
  it('never treats a fetch as a write', () => {
    const readish = PRELOAD_INVOKE_CHANNELS.filter((c) =>
      /^(get|list|search|find|stats|read|status|count|export|preview|choose|fetch|verify|test|ping|worklist|contacts|periods)/.test(c.slice(c.indexOf(':') + 1)))
    expect(readish.filter((c) => classifyChannel(c) === 'write')).toEqual([])
  })
  it('refuses writes while any guard says no — database first, then licence — and records registrations', () => {
    const handlers = new Map<string, (event: unknown, ...args: unknown[]) => unknown>()
    const ipc = { handle: (ch: string, fn: (event: unknown, ...args: unknown[]) => unknown): void => { handlers.set(ch, fn) } }
    let saved = false
    let licensed = false
    const gate = installIpcGate(ipc, {
      guards: [
        { code: STORAGE_READ_ONLY_CODE, allows: () => saved, reason: () => 'database not saved' },
        { code: READ_ONLY_CODE, allows: () => licensed, reason: () => 'licence expired' }
      ]
    })
    ipc.handle('tasks:create', () => ({ success: true }))
    ipc.handle('tasks:get-all', () => ['row'])
    expect(handlers.get('tasks:create')!({})).toEqual({ success: false, ok: false, error: 'database not saved', code: STORAGE_READ_ONLY_CODE })
    saved = true
    expect(handlers.get('tasks:create')!({})).toMatchObject({ code: READ_ONLY_CODE, error: 'licence expired' })
    expect(handlers.get('tasks:get-all')!({})).toEqual(['row'])
    licensed = true
    expect(handlers.get('tasks:create')!({})).toEqual({ success: true })
    expect([...gate.registered]).toEqual(['tasks:create', 'tasks:get-all'])
    expect(wiringReport(gate.registered, ['tasks:create', 'tasks:update'])).toEqual({ missing: ['tasks:update'], unexposed: ['tasks:get-all'] })
    gate.restore()
  })
})
