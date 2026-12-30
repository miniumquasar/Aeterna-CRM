/** A form's date and time boxes (src/renderer/src/screens/comms/localTime.ts): this PC's own time, there and back. */
import { describe, expect, it } from 'vitest'
import { localInstant, localParts } from '@renderer/screens/comms/localTime'

describe('a form’s date and time', () => {
  it('are this PC’s own, and come back as the same instant', () => {
    for (const iso of ['2026-12-30T10:05:00.000Z', '2026-07-01T23:30:00.000Z', '2026-03-29T00:30:00.000Z']) {
      const { date, time } = localParts(iso)
      const at = new Date(iso)
      expect([Number(date.slice(8)), Number(time.slice(0, 2)), Number(time.slice(3))]).toEqual([at.getDate(), at.getHours(), at.getMinutes()])
      expect(localInstant(date, time)).toBe(iso)
    }
  })

  it('take midday where no time is typed, and say nothing for no date or no real one', () => {
    expect(localParts(localInstant('2026-12-30', '')!)).toEqual({ date: '2026-12-30', time: '12:00' })
    expect(localInstant(null, '10:00')).toBeNull()
    expect(localInstant('2026-13-45', '10:00')).toBeNull()
  })
})
