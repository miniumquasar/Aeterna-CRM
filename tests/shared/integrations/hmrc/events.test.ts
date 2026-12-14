/**
 * The HMRC integration's events (P8.15; C7.15; 07 §26.1, Events): the three
 * names sit in the event table the bridge checks `on()` against, and their
 * payloads have the shape the screens read. `tests/contract.test.ts` checks
 * every event's name form and that none repeats.
 */
import { describe, expect, expectTypeOf, it } from 'vitest'
import { EVENTS, isEventName, type ApiEvents } from '../../../../src/shared/ipc/events'

const HMRC_EVENTS = ['hmrcConnection.changed', 'hmrcSync.progressed', 'hmrcData.changed'] as const

describe('HMRC events', () => {
  it('lists the three HMRC events, each once', () => {
    for (const name of HMRC_EVENTS) {
      expect(isEventName(name), name).toBe(true)
      expect(EVENTS.filter((e) => e === name)).toHaveLength(1)
    }
  })

  it('keeps the old hmrc.* area for compliance: no event is named hmrc.*', () => {
    expect(EVENTS.filter((e) => e.startsWith('hmrc.'))).toEqual([])
  })

  it('gives each event the payload the screens read', () => {
    expectTypeOf<ApiEvents['hmrcConnection.changed']>().toEqualTypeOf<{ at: string; environment: 'sandbox' | 'production' }>()
    expectTypeOf<ApiEvents['hmrcSync.progressed']>().toEqualTypeOf<{ done: number; total: number } | null>()
    expectTypeOf<ApiEvents['hmrcData.changed']>().toEqualTypeOf<{ at: string; clients: number }>()
  })
})
