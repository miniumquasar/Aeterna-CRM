/**
 * Whether a Mac's battery is low enough to warn before a long job: a backup,
 * a restore or a workbook import (M-077, P9.72j). Low means under 20 % and
 * not charging. A note says so; nothing is ever blocked.
 *
 * On a Mac only (lib/platform's isMac(), html[data-platform='darwin']): the
 * hook asks navigator.getBattery() once, then follows its levelchange and
 * chargingchange events until the component goes. Off a Mac it never asks
 * and answers { low: false }, as it does where the call is missing or
 * refused, so a PC that never had the note never gets it.
 *
 *   const { low } = useBattery()
 */
import { useEffect, useState } from 'react'
import { isMac } from './platform'

/** Below this share of a full charge, and not charging, the battery counts as low. */
export const LOW_BATTERY = 0.2

/** What the hook reads of the Battery Status API's BatteryManager. */
export interface BatteryLike {
  level: number
  charging: boolean
  addEventListener(type: 'levelchange' | 'chargingchange', listener: () => void): void
  removeEventListener(type: 'levelchange' | 'chargingchange', listener: () => void): void
}

export interface BatteryState {
  /** Under 20 % and not charging, on a Mac; false everywhere else and whenever the battery can't be read. */
  low: boolean
}

/** Whether a battery reading counts as low (under 20 % and not charging). */
export function batteryLow(b: Pick<BatteryLike, 'level' | 'charging'>): boolean {
  return typeof b.level === 'number' && b.level < LOW_BATTERY && !b.charging
}

export function useBattery(): BatteryState {
  const [low, setLow] = useState(false)
  useEffect(() => {
    if (!isMac()) return undefined
    const nav = navigator as Navigator & { getBattery?: () => Promise<BatteryLike> }
    if (typeof nav.getBattery !== 'function') return undefined
    let stopped = false
    let battery: BatteryLike | null = null
    const read = (): void => {
      if (!stopped && battery) setLow(batteryLow(battery))
    }
    let asked: Promise<BatteryLike>
    try {
      asked = nav.getBattery()
    } catch {
      return undefined
    }
    asked.then(
      (b) => {
        if (stopped) return
        battery = b
        read()
        b.addEventListener('levelchange', read)
        b.addEventListener('chargingchange', read)
      },
      () => undefined
    )
    return () => {
      stopped = true
      battery?.removeEventListener('levelchange', read)
      battery?.removeEventListener('chargingchange', read)
    }
  }, [])
  return { low }
}
