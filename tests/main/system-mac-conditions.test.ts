/**
 * When background checks wait on a Mac (P9.75g, M-068): holdBackground()
 * says 'offline' on a Mac while Electron's net says it is offline, and null
 * otherwise; on Windows (and Linux) it is null always and reads nothing.
 * Electron's net is a stand-in here; nothing reaches the network.
 */
import { afterEach, describe, expect, it, vi } from 'vitest'
import { holdBackground, macFacts, macFactsLoaded, setMacFacts, type MacFacts } from '@main/system/mac-conditions'

afterEach(() => setMacFacts(null))

/** Facts that say `online` and write down each time they are asked. */
function facts(online: boolean): MacFacts & { asked: number } {
  const f = {
    asked: 0,
    isOnline: () => {
      f.asked++
      return online
    }
  }
  return f
}

describe('holdBackground on a Mac (P9.75g)', () => {
  it('holds a background check while the Mac is offline, and nothing while it is online', () => {
    const offline = facts(false)
    expect(holdBackground(offline, 'darwin')).toBe('offline')
    expect(offline.asked).toBe(1)
    const online = facts(true)
    expect(holdBackground(online, 'darwin')).toBeNull()
    expect(online.asked).toBe(1)
  })

  it('asks afresh each time, so the next check runs once the Mac is back online', () => {
    let online = false
    const changing: MacFacts = { isOnline: () => online }
    expect(holdBackground(changing, 'darwin')).toBe('offline')
    online = true
    expect(holdBackground(changing, 'darwin')).toBeNull()
  })

  it('holds nothing when the facts can’t be read', () => {
    const broken: MacFacts = {
      isOnline: () => {
        throw new Error('made up: net is not ready')
      }
    }
    expect(holdBackground(broken, 'darwin')).toBeNull()
  })

  it('reads the installed facts when none are passed', () => {
    const offline = facts(false)
    setMacFacts(offline)
    expect(holdBackground(undefined, 'darwin')).toBe('offline')
    expect(macFacts('darwin')).toBe(offline)
    setMacFacts(facts(true))
    expect(holdBackground(undefined, 'darwin')).toBeNull()
  })

  it('takes Electron’s net on a Mac, holding nothing until it has loaded', async () => {
    const isOnline = vi.fn(() => false)
    vi.doMock('electron', () => ({ net: { isOnline } }))
    try {
      // The first ask starts loading Electron's net and holds nothing meanwhile.
      expect(holdBackground(undefined, 'darwin')).toBeNull()
      await macFactsLoaded()
      expect(holdBackground(undefined, 'darwin')).toBe('offline')
      expect(isOnline).toHaveBeenCalledTimes(1)
      isOnline.mockReturnValue(true)
      expect(holdBackground(undefined, 'darwin')).toBeNull()
    } finally {
      vi.doUnmock('electron')
    }
  })

  it('holds nothing when Electron has no net to ask', async () => {
    vi.doMock('electron', () => ({}))
    try {
      expect(holdBackground(undefined, 'darwin')).toBeNull()
      await macFactsLoaded()
      expect(holdBackground(undefined, 'darwin')).toBeNull()
    } finally {
      vi.doUnmock('electron')
    }
  })
})

describe('holdBackground on Windows (and Linux): today’s behaviour (P9.75g)', () => {
  it('is always null, and reads no facts', () => {
    for (const platform of ['win32', 'linux'] as const) {
      const offline = facts(false)
      expect(holdBackground(offline, platform)).toBeNull()
      expect(offline.asked).toBe(0)
      setMacFacts(offline)
      expect(holdBackground(undefined, platform)).toBeNull()
      expect(offline.asked).toBe(0)
      setMacFacts(null)
    }
  })

  it('never loads Electron’s net', async () => {
    const isOnline = vi.fn(() => false)
    vi.doMock('electron', () => ({ net: { isOnline } }))
    try {
      for (const platform of ['win32', 'linux'] as const) {
        expect(holdBackground(undefined, platform)).toBeNull()
        expect(macFacts(platform).isOnline()).toBe(true)
      }
      await macFactsLoaded()
      expect(holdBackground(undefined, 'win32')).toBeNull()
      expect(isOnline).not.toHaveBeenCalled()
    } finally {
      vi.doUnmock('electron')
    }
  })
})
