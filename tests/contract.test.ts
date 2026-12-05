import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { CHANNEL_TABLES, CHANNELS } from '@shared/ipc/contract'
import { EVENTS } from '@shared/ipc/events'
import { INVOKE_CHANNEL } from '@shared/ipc/transport'
import { createMemoryLogger } from '@main/app/logger'
import { registerAllHandlers, DOMAIN_REGISTRARS } from '@main/ipc/register-all'
import { clearHandlers, handledChannels, installIpc, wiringReport, type IpcMainLike } from '@main/ipc/registry'
import { clearJobs, registeredJobs } from '@main/jobs'

const ROOT = join(__dirname, '..')
const CONTRACTS = join(ROOT, 'src', 'shared', 'contracts')
const TESTS = join(ROOT, 'tests')
/** This file: the channels it names in its own examples are not tests of them. */
const THIS_FILE = 'contract.test.ts'

/** A channel name, `<area>.<verb>`, as the naming test below holds it. */
const NAME = '[a-z][a-zA-Z0-9]*\\.[a-z][a-zA-Z0-9]*'
/** One entry of a contract's channel table: `'clients.list': { kind: 'read' }`. */
const TABLE_ENTRY = new RegExp(`^\\s*'(${NAME})'\\s*:\\s*\\{\\s*kind\\s*:`, 'gm')
/** A string literal that is a channel name and nothing else: `'clients.list'`, `"clients.list"` or `` `clients.list` ``. */
const CHANNEL_LITERAL = new RegExp(`(['"\`])(${NAME})\\1`, 'g')

/** The channels declared in src/shared/contracts/*.ts, read from each contract's channel table. */
function channelsInContracts(): string[] {
  const names: string[] = []
  for (const file of readdirSync(CONTRACTS).filter((f) => f.endsWith('.ts')).sort()) {
    for (const m of readFileSync(join(CONTRACTS, file), 'utf8').matchAll(TABLE_ENTRY)) names.push(m[1])
  }
  return names
}

/** The text of every test source under tests/: each .ts and .tsx file, tests and helpers, but this one. */
function testSources(): string[] {
  return (readdirSync(TESTS, { recursive: true }) as string[])
    .filter((f) => /\.tsx?$/.test(f) && !f.endsWith('.d.ts') && f !== THIS_FILE)
    .sort()
    .map((file) => readFileSync(join(TESTS, file), 'utf8'))
}

/** The channels of `channels` that no source names as a string literal of its own. */
function unnamedChannels(channels: string[], sources: string[]): string[] {
  const named = new Set<string>()
  for (const text of sources) for (const m of text.matchAll(CHANNEL_LITERAL)) named.add(m[2])
  return channels.filter((c) => !named.has(c))
}

function fakeIpcMain(): IpcMainLike & { channels: string[] } {
  const channels: string[] = []
  return {
    channels,
    handle(channel) {
      channels.push(channel)
    },
    removeHandler() {}
  }
}

afterEach(() => {
  clearHandlers()
  clearJobs()
})

describe('the IPC contract', () => {
  it('has a handler for every channel, and a channel for every handler', () => {
    registerAllHandlers()
    const ipc = fakeIpcMain()
    installIpc(ipc, { getDb: () => { throw new Error('unused') }, log: createMemoryLogger(), now: () => new Date(), emit: () => undefined, isReadOnly: () => false })
    expect(ipc.channels).toEqual([INVOKE_CHANNEL])
    const declared = Object.keys(CHANNELS).sort()
    expect(handledChannels().sort()).toEqual(declared)
    expect(wiringReport().missing).toEqual([])
  })

  it('pre-wires every domain, and each channel belongs to exactly one domain', () => {
    expect(Object.keys(CHANNEL_TABLES).sort()).toEqual(DOMAIN_REGISTRARS.map(([d]) => d).sort())
    const seen = new Map<string, string>()
    for (const [domain, table] of Object.entries(CHANNEL_TABLES)) {
      for (const channel of Object.keys(table)) {
        expect(seen.get(channel), `${channel} is declared by both ${seen.get(channel)} and ${domain}`).toBeUndefined()
        seen.set(channel, domain)
      }
    }
    expect([...seen.keys()].sort()).toEqual(Object.keys(CHANNELS).sort())
  })

  it('names channels <area>.<verb> and gives each valid flags', () => {
    for (const [channel, flags] of Object.entries(CHANNELS)) {
      expect(channel).toMatch(/^[a-z][a-zA-Z0-9]*\.[a-z][a-zA-Z0-9]*$/)
      expect(['read', 'write']).toContain(flags.kind)
      if ('auth' in flags) expect(flags.auth).toBe('public')
      if ('audited' in flags) {
        expect(flags.audited).toBe(false)
        expect(flags.kind, `${channel} is marked as not audited but isn’t a write`).toBe('write')
      }
      if ('allowWhenReadOnly' in flags) {
        expect(flags.allowWhenReadOnly).toBe(true)
        expect(flags.kind, `${channel} is allowed when read-only but isn’t a write`).toBe('write')
      }
    }
  })

  it('names events <area>.<pastTense> with no repeats', () => {
    expect(new Set(EVENTS).size).toBe(EVENTS.length)
    for (const e of EVENTS) expect(e).toMatch(/^[a-z][a-zA-Z0-9]*\.[a-z][a-zA-Z0-9]*$/)
  })

  it('registers background jobs with unique names', () => {
    registerAllHandlers()
    const jobs = registeredJobs()
    expect(new Set(jobs).size).toBe(jobs.length)
  })
})

describe('the tests of the IPC contract (P4.7, R-13)', () => {
  it('reads every channel, and only those, from the contracts’ sources', () => {
    const parsed = channelsInContracts()
    expect(new Set(parsed).size).toBe(parsed.length)
    expect(parsed.sort()).toEqual(Object.keys(CHANNELS).sort())
  })

  it('counts a channel as named only by a string literal that is the name and nothing else', () => {
    const sources = ["await call('clients.list', {})", 'invoke(`work.addTask`)', 'const c = "aml.get"', "'aml.saveAll', 'audit.check ', work.saveTask with no quotes"]
    const channels = ['clients.list', 'work.addTask', 'aml.get', 'aml.save', 'audit.check', 'work.saveTask']
    expect(unnamedChannels(channels, sources)).toEqual(['aml.save', 'audit.check', 'work.saveTask'])
  })

  it('names every channel in at least one test', () => {
    const sources = testSources()
    expect(sources.length).toBeGreaterThan(100)
    const unnamed = unnamedChannels(channelsInContracts(), sources)
    expect(unnamed, `named in no test under tests/ (call each through the registry and assert what it does): ${unnamed.join(', ')}`).toEqual([])
  })
})
