import { describe, expect, it } from 'vitest'
import { DEFAULT_IDLE_MINUTES, IdleWatch, idleMinutes, setIdleMinutes } from '../../src/main/auth/idle'
import { auditOf, manager, partner, practice } from '../records/helpers'

const MIN = 60_000

function watch(limitMinutes: () => number, signedIn = () => true) {
  let clock = 0
  const warned: number[] = []
  const expired: number[] = []
  const w = new IdleWatch({
    now: () => clock,
    limitMs: () => limitMinutes() * MIN,
    signedIn,
    onWarn: (s) => warned.push(s),
    onExpire: (s) => expired.push(s)
  })
  return { w, warned, expired, at: (ms: number) => (clock = ms) }
}

describe('signing out after a time without use', () => {
  it('warns a minute before, once, and signs out when the time is up', () => {
    const { w, warned, expired, at } = watch(() => 30)
    at(28 * MIN)
    expect(w.check()).toBe('fine')
    at(29 * MIN + 1000)
    expect(w.check()).toBe('warned')
    expect(w.check()).toBe('warned')
    expect(warned).toEqual([59])
    at(30 * MIN)
    expect(w.check()).toBe('signed-out')
    expect(expired).toEqual([1800])
  })

  it('starts again from any use, including after the warning', () => {
    const { w, warned, expired, at } = watch(() => 30)
    at(29 * MIN + 30_000)
    expect(w.check()).toBe('warned')
    w.touch()
    at(58 * MIN)
    expect(w.check()).toBe('fine')
    at(59 * MIN)
    expect(w.check()).toBe('warned') // a new warning for the new stretch
    expect(warned).toHaveLength(2)
    expect(expired).toEqual([])
  })

  it('counts time with the computer asleep: waking after the limit signs out straight away', () => {
    const { w, warned, expired, at } = watch(() => 30)
    at(3 * 60 * MIN)
    expect(w.check()).toBe('signed-out')
    expect(warned).toEqual([])
    expect(expired).toEqual([1800])
  })

  it('does nothing when set to never, or when nobody is signed in', () => {
    let signedIn = false
    let limit = 0
    const { w, at } = watch(() => limit, () => signedIn)
    at(10 * 60 * MIN)
    expect(w.check()).toBe('nobody')
    signedIn = true
    expect(w.check()).toBe('never')
    limit = 30 // a new choice applies at the next check
    expect(w.check()).toBe('signed-out')
  })

  it('never warns sooner than half-way, for a short time', () => {
    let clock = 0
    const warned: number[] = []
    const w = new IdleWatch({ now: () => clock, limitMs: () => 20_000, signedIn: () => true, onWarn: (s) => warned.push(s), onExpire: () => undefined })
    clock = 9_000
    expect(w.check()).toBe('fine')
    clock = 10_000
    expect(w.check()).toBe('warned')
    expect(warned).toEqual([10])
  })
})

describe('the sign-out time', () => {
  it('is 30 minutes until a partner chooses; the choice is audited; only listed times are taken', () => {
    const db = practice()
    expect(idleMinutes(db)).toBe(DEFAULT_IDLE_MINUTES)
    expect(setIdleMinutes(db, partner, 15)).toBe(15)
    expect(idleMinutes(db)).toBe(15)
    setIdleMinutes(db, partner, 15) // the same again: not recorded twice
    expect(setIdleMinutes(db, partner, 0)).toBe(0) // never
    expect(auditOf(db, 'Changed when the app signs out')).toEqual([
      { user_name: 'Partner P', record_id: 'security.idle_minutes', old: { minutes: 30 }, new: { minutes: 15 } },
      { user_name: 'Partner P', record_id: 'security.idle_minutes', old: { minutes: 15 }, new: { minutes: 0 } }
    ])
    expect(() => setIdleMinutes(db, manager, 60)).toThrow(/Only a partner/)
    for (const bad of [1, 4, 481, 7.5, -5, '30', null]) expect(() => setIdleMinutes(db, partner, bad)).toThrow(/Choose a time/)
    db.prepare("UPDATE app_settings SET value = 'nonsense' WHERE key = 'security.idle_minutes'").run()
    expect(idleMinutes(db)).toBe(DEFAULT_IDLE_MINUTES) // a damaged value never turns sign-out off
  })
})
