// @vitest-environment jsdom
/**
 * P9.72j: useBattery() on a Mac asks navigator.getBattery() once, follows its
 * levelchange and chargingchange events, and says low under 20 % while not
 * charging; where the call is missing or refused it says not low. Off a Mac it
 * never asks and says not low (M-077, OD-142).
 */
import { afterEach, describe, expect, it, vi } from 'vitest'
import { act, cleanup, renderHook, waitFor } from '@testing-library/react'
import { batteryLow, useBattery, type BatteryLike } from '@renderer/lib/useBattery'

const realPlatform = document.documentElement.dataset.platform
const nav = navigator as Navigator & { getBattery?: unknown }

afterEach(() => {
  cleanup()
  delete nav.getBattery
  if (realPlatform === undefined) delete document.documentElement.dataset.platform
  else document.documentElement.dataset.platform = realPlatform
})

/** A stand-in BatteryManager whose level and charging the test changes, firing the matching event. */
function fakeBattery(level: number, charging: boolean) {
  const listeners = new Map<string, Set<() => void>>()
  const b: BatteryLike & { set(level: number, charging: boolean): void; count(): number } = {
    level,
    charging,
    addEventListener: (type, l) => {
      const set = listeners.get(type) ?? new Set()
      set.add(l)
      listeners.set(type, set)
    },
    removeEventListener: (type, l) => void listeners.get(type)?.delete(l),
    set(nextLevel, nextCharging) {
      const changes: string[] = []
      if (nextLevel !== b.level) changes.push('levelchange')
      if (nextCharging !== b.charging) changes.push('chargingchange')
      b.level = nextLevel
      b.charging = nextCharging
      for (const c of changes) for (const l of listeners.get(c) ?? []) l()
    },
    count: () => [...listeners.values()].reduce((n, s) => n + s.size, 0)
  }
  return b
}

describe('batteryLow', () => {
  it('is under 20 % and not charging', () => {
    expect(batteryLow({ level: 0.19, charging: false })).toBe(true)
    expect(batteryLow({ level: 0.2, charging: false })).toBe(false)
    expect(batteryLow({ level: 0.05, charging: true })).toBe(false)
    expect(batteryLow({ level: 1, charging: false })).toBe(false)
  })
})

describe('useBattery on a Mac', () => {
  it('asks once, says low, and follows the level and the charger', async () => {
    document.documentElement.dataset.platform = 'darwin'
    const battery = fakeBattery(0.15, false)
    const getBattery = vi.fn(() => Promise.resolve(battery))
    nav.getBattery = getBattery
    const { result, rerender, unmount } = renderHook(() => useBattery())
    expect(result.current).toEqual({ low: false })
    await waitFor(() => expect(result.current).toEqual({ low: true }))
    act(() => battery.set(0.15, true))
    expect(result.current).toEqual({ low: false })
    act(() => battery.set(0.1, false))
    expect(result.current).toEqual({ low: true })
    act(() => battery.set(0.5, false))
    expect(result.current).toEqual({ low: false })
    rerender()
    expect(getBattery).toHaveBeenCalledTimes(1)
    unmount()
    expect(battery.count()).toBe(0)
  })

  it('says not low where the call is missing or refused', async () => {
    document.documentElement.dataset.platform = 'darwin'
    const missing = renderHook(() => useBattery())
    expect(missing.result.current).toEqual({ low: false })
    missing.unmount()
    const refused = vi.fn(() => Promise.reject(new Error('Not allowed')))
    nav.getBattery = refused
    const { result } = renderHook(() => useBattery())
    await waitFor(() => expect(refused).toHaveBeenCalledTimes(1))
    await act(async () => undefined)
    expect(result.current).toEqual({ low: false })
    const thrown = vi.fn(() => {
      throw new Error('Not here')
    })
    nav.getBattery = thrown
    const third = renderHook(() => useBattery())
    expect(thrown).toHaveBeenCalledTimes(1)
    expect(third.result.current).toEqual({ low: false })
  })
})

describe('useBattery off a Mac', () => {
  it('never asks for the battery and says not low', async () => {
    for (const platform of ['win32', 'linux', null]) {
      if (platform === null) delete document.documentElement.dataset.platform
      else document.documentElement.dataset.platform = platform
      const getBattery = vi.fn(() => Promise.resolve(fakeBattery(0.01, false)))
      nav.getBattery = getBattery
      const { result, unmount } = renderHook(() => useBattery())
      await act(async () => undefined)
      expect(result.current).toEqual({ low: false })
      expect(getBattery).not.toHaveBeenCalled()
      unmount()
    }
  })
})
