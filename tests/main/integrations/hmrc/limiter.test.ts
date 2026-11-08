/**
 * The HMRC waiting limiter (P8.7a; C7.7a; 07 §25.3, §26.7, §28 "429
 * throttling", §29.9 fault injection). A fake clock drives every test: the
 * limiter's `now`, `setTimer` and `clearTimer` are the fake's, so time only
 * moves when a test moves it and nothing waits for real.
 *
 * The rule HMRC sets is 3 requests a second per application; the limiter
 * paces each installation at about 1 a second sustained, with bursts of at
 * most 3 for a person's own action. The window check below is the
 * acceptance: never more than 3 calls in any one second.
 */
import { afterEach, describe, expect, it } from 'vitest'
import { HmrcRateLimiter, hmrcLimiter, setHmrcLimiter, type HmrcCallKind } from '../../../../src/main/integrations/hmrc/http/limiter'

interface Timer {
  id: number
  at: number
  fn: () => void
}

/** A clock that moves only when told to, running each timer at its own time. */
class FakeClock {
  t = 0
  private seq = 0
  private timers: Timer[] = []

  readonly now = (): number => this.t

  readonly setTimer = (fn: () => void, ms: number): unknown => {
    const timer = { id: ++this.seq, at: this.t + Math.max(0, ms), fn }
    this.timers.push(timer)
    return timer.id
  }

  readonly clearTimer = (handle: unknown): void => {
    this.timers = this.timers.filter((x) => x.id !== handle)
  }

  get pending(): number {
    return this.timers.length
  }

  /** Moves the clock `ms` forward, running each due timer at its own time and letting granted callers record it. */
  async advance(ms: number): Promise<void> {
    const end = this.t + ms
    for (;;) {
      await flush()
      const due = this.timers.filter((x) => x.at <= end).sort((a, b) => a.at - b.at || a.id - b.id)[0]
      if (!due) break
      this.timers = this.timers.filter((x) => x !== due)
      this.t = Math.max(this.t, due.at)
      due.fn()
    }
    this.t = end
    await flush()
  }
}

/** Lets resolved acquisitions run their `then` before the clock moves again. */
async function flush(): Promise<void> {
  for (let i = 0; i < 5; i++) await Promise.resolve()
}

function limiterOn(clock: FakeClock, extra: ConstructorParameters<typeof HmrcRateLimiter>[0] = {}): HmrcRateLimiter {
  return new HmrcRateLimiter({ now: clock.now, setTimer: clock.setTimer, clearTimer: clock.clearTimer, ...extra })
}

interface Grant {
  label: string
  at: number
}

/** Starts one acquisition and records, by label, the fake time it was granted. */
function request(limiter: HmrcRateLimiter, clock: FakeClock, grants: Grant[], label: string, kind: HmrcCallKind, signal?: AbortSignal): Promise<void> {
  const p = limiter.acquire({ kind, signal })
  p.then(
    () => grants.push({ label, at: clock.t }),
    () => undefined
  )
  return p
}

/** The most calls granted in any one window of `windowMs` (a call at exactly t + windowMs is in the next window). */
function mostInAnyWindow(times: number[], windowMs = 1_000): number {
  const sorted = [...times].sort((a, b) => a - b)
  let most = 0
  for (let i = 0; i < sorted.length; i++) {
    let n = 0
    for (let j = i; j < sorted.length && sorted[j] < sorted[i] + windowMs; j++) n++
    most = Math.max(most, n)
  }
  return most
}

/** A small, seeded generator, so the mixed run is the same every time. */
function seeded(seed: number): () => number {
  let s = seed >>> 0
  return () => {
    s = (s * 1_664_525 + 1_013_904_223) >>> 0
    return s / 2 ** 32
  }
}

afterEach(() => setHmrcLimiter(null))

describe('HmrcRateLimiter: bursts and pacing', () => {
  it('lets a person’s own action burst to 3, then paces the rest at one a second', async () => {
    const clock = new FakeClock()
    const limiter = limiterOn(clock)
    const grants: Grant[] = []
    for (let i = 0; i < 6; i++) void request(limiter, clock, grants, `i${i}`, 'interactive')
    await flush()
    expect(grants.map((g) => g.at)).toEqual([0, 0, 0])
    expect(limiter.waiting).toBe(3)

    await clock.advance(999)
    expect(grants).toHaveLength(3)
    await clock.advance(1)
    expect(grants.map((g) => g.at)).toEqual([0, 0, 0, 1_000])
    await clock.advance(2_000)
    expect(grants.map((g) => g.at)).toEqual([0, 0, 0, 1_000, 2_000, 3_000])
    expect(grants.map((g) => g.label)).toEqual(['i0', 'i1', 'i2', 'i3', 'i4', 'i5'])
    expect(limiter.waiting).toBe(0)
    expect(clock.pending).toBe(0)
  })

  it('never bursts the background sync: its calls are at least a second apart', async () => {
    const clock = new FakeClock()
    const limiter = limiterOn(clock)
    const grants: Grant[] = []
    for (let i = 0; i < 4; i++) void request(limiter, clock, grants, `b${i}`, 'batch')
    await clock.advance(5_000)
    expect(grants.map((g) => g.at)).toEqual([0, 1_000, 2_000, 3_000])
  })

  it('treats a call with no kind as background', async () => {
    const clock = new FakeClock()
    const limiter = limiterOn(clock)
    const times: number[] = []
    for (let i = 0; i < 2; i++) void limiter.acquire().then(() => times.push(clock.t))
    await clock.advance(2_000)
    expect(times).toEqual([0, 1_000])
  })

  it('sustains about one call a second over a long queue', async () => {
    const clock = new FakeClock()
    const limiter = limiterOn(clock)
    const grants: Grant[] = []
    for (let i = 0; i < 63; i++) void request(limiter, clock, grants, `i${i}`, 'interactive')
    await clock.advance(60_000)
    // The burst of 3 at 0, then one a second: 61 more by t = 60 s.
    expect(grants).toHaveLength(63)
    expect(grants[62].at).toBe(60_000)
    expect(mostInAnyWindow(grants.map((g) => g.at))).toBe(3)
  })

  it('refills the burst after a quiet spell, but only to 3', async () => {
    const clock = new FakeClock()
    const limiter = limiterOn(clock)
    const grants: Grant[] = []
    for (let i = 0; i < 3; i++) void request(limiter, clock, grants, `a${i}`, 'interactive')
    await flush()
    expect(limiter.available).toBe(0)
    await clock.advance(1_500)
    expect(limiter.available).toBe(1)
    await clock.advance(60_000)
    expect(limiter.available).toBe(3)

    for (let i = 0; i < 4; i++) void request(limiter, clock, grants, `b${i}`, 'interactive')
    await flush()
    const t = clock.t
    expect(grants.slice(3).map((g) => g.at)).toEqual([t, t, t])
    await clock.advance(1_000)
    expect(grants.slice(3).map((g) => g.at)).toEqual([t, t, t, t + 1_000])
  })
})

describe('HmrcRateLimiter: never more than 3 calls in a second (HMRC’s limit)', () => {
  it('holds the window for a seeded mix of people and the background sync arriving at random', async () => {
    const clock = new FakeClock()
    const limiter = limiterOn(clock)
    const grants: Grant[] = []
    const random = seeded(20261108)
    let sent = 0
    for (let step = 0; step < 400; step++) {
      const arrivals = Math.floor(random() * 4)
      for (let k = 0; k < arrivals; k++) {
        void request(limiter, clock, grants, `c${sent}`, random() < 0.5 ? 'interactive' : 'batch')
        sent++
      }
      await clock.advance(Math.floor(random() * 700))
    }
    await clock.advance(sent * 1_000)
    expect(grants).toHaveLength(sent)
    expect(mostInAnyWindow(grants.map((g) => g.at))).toBeLessThanOrEqual(3)
  })

  it('holds the window when the burst is set above HMRC’s limit', async () => {
    const clock = new FakeClock()
    const limiter = limiterOn(clock, { ratePerSecond: 10, burst: 10 })
    const grants: Grant[] = []
    for (let i = 0; i < 30; i++) void request(limiter, clock, grants, `i${i}`, 'interactive')
    await clock.advance(20_000)
    expect(grants).toHaveLength(30)
    expect(mostInAnyWindow(grants.map((g) => g.at))).toBe(3)
  })

  it('counts a person’s calls and background calls together in the window', async () => {
    const clock = new FakeClock()
    const limiter = limiterOn(clock)
    const grants: Grant[] = []
    void request(limiter, clock, grants, 'b0', 'batch')
    void request(limiter, clock, grants, 'i0', 'interactive')
    void request(limiter, clock, grants, 'i1', 'interactive')
    void request(limiter, clock, grants, 'i2', 'interactive')
    await flush()
    expect(grants.map((g) => g.label)).toEqual(['b0', 'i0', 'i1'])
    await clock.advance(1_000)
    expect(grants.map((g) => [g.label, g.at])).toEqual([
      ['b0', 0],
      ['i0', 0],
      ['i1', 0],
      ['i2', 1_000]
    ])
  })
})

describe('HmrcRateLimiter: order', () => {
  it('puts a person’s call ahead of background calls already queued', async () => {
    const clock = new FakeClock()
    const limiter = limiterOn(clock)
    const grants: Grant[] = []
    for (let i = 0; i < 3; i++) void request(limiter, clock, grants, `burst${i}`, 'interactive')
    void request(limiter, clock, grants, 'b0', 'batch')
    void request(limiter, clock, grants, 'b1', 'batch')
    await clock.advance(200)
    void request(limiter, clock, grants, 'person', 'interactive')
    await clock.advance(5_000)
    expect(grants.slice(3).map((g) => [g.label, g.at])).toEqual([
      ['person', 1_000],
      ['b0', 2_000],
      ['b1', 3_000]
    ])
  })

  it('serves each kind first come, first served', async () => {
    const clock = new FakeClock()
    const limiter = limiterOn(clock)
    const grants: Grant[] = []
    const labels = ['b0', 'i0', 'b1', 'i1', 'b2', 'i2', 'i3', 'b3']
    for (const l of labels) void request(limiter, clock, grants, l, l.startsWith('i') ? 'interactive' : 'batch')
    await clock.advance(20_000)
    const order = grants.map((g) => g.label)
    expect(order.filter((l) => l.startsWith('i'))).toEqual(['i0', 'i1', 'i2', 'i3'])
    expect(order.filter((l) => l.startsWith('b'))).toEqual(['b0', 'b1', 'b2', 'b3'])
  })
})

describe('HmrcRateLimiter: pause after a 429', () => {
  it('holds every caller until the pause ends', async () => {
    const clock = new FakeClock()
    const limiter = limiterOn(clock)
    const grants: Grant[] = []
    limiter.pauseFor(5_000)
    void request(limiter, clock, grants, 'person', 'interactive')
    void request(limiter, clock, grants, 'sync', 'batch')
    await clock.advance(4_999)
    expect(grants).toEqual([])
    await clock.advance(1)
    expect(grants.map((g) => [g.label, g.at])).toEqual([['person', 5_000]])
    await clock.advance(1_000)
    expect(grants.map((g) => [g.label, g.at])).toEqual([
      ['person', 5_000],
      ['sync', 6_000]
    ])
  })

  it('never lets a shorter pause shorten a longer one, and ignores a pause of nothing', async () => {
    const clock = new FakeClock()
    const limiter = limiterOn(clock)
    const grants: Grant[] = []
    limiter.pauseFor(10_000)
    limiter.pauseFor(2_000)
    limiter.pauseFor(0)
    limiter.pauseFor(-5)
    limiter.pauseFor(Number.NaN)
    void request(limiter, clock, grants, 'person', 'interactive')
    await clock.advance(9_999)
    expect(grants).toEqual([])
    await clock.advance(1)
    expect(grants.map((g) => g.at)).toEqual([10_000])
  })

  it('pauses callers already waiting, not only new ones', async () => {
    const clock = new FakeClock()
    const limiter = limiterOn(clock)
    const grants: Grant[] = []
    for (let i = 0; i < 4; i++) void request(limiter, clock, grants, `i${i}`, 'interactive')
    await clock.advance(500)
    expect(grants).toHaveLength(3)
    limiter.pauseFor(3_000)
    await clock.advance(2_999)
    expect(grants).toHaveLength(3)
    await clock.advance(1)
    expect(grants[3]).toEqual({ label: 'i3', at: 3_500 })
  })
})

describe('HmrcRateLimiter: cancelling a waiting call', () => {
  it('rejects at once when the signal has already aborted, without taking a token', async () => {
    const clock = new FakeClock()
    const limiter = limiterOn(clock)
    const ctl = new AbortController()
    ctl.abort()
    await expect(limiter.acquire({ kind: 'interactive', signal: ctl.signal })).rejects.toMatchObject({ name: 'AbortError' })
    expect(limiter.available).toBe(3)
    expect(limiter.waiting).toBe(0)
  })

  it('takes an aborted caller out of the queue, with the signal’s reason, and the next caller moves up', async () => {
    const clock = new FakeClock()
    const limiter = limiterOn(clock)
    const grants: Grant[] = []
    for (let i = 0; i < 3; i++) void request(limiter, clock, grants, `i${i}`, 'interactive')
    const ctl = new AbortController()
    const cancelled = request(limiter, clock, grants, 'cancelled', 'interactive', ctl.signal)
    void request(limiter, clock, grants, 'next', 'interactive')
    await flush()
    expect(limiter.waiting).toBe(2)

    const reason = new Error('closed the dialog')
    ctl.abort(reason)
    await expect(cancelled).rejects.toBe(reason)
    expect(limiter.waiting).toBe(1)
    await clock.advance(1_000)
    expect(grants.map((g) => g.label)).toEqual(['i0', 'i1', 'i2', 'next'])
    expect(grants[3].at).toBe(1_000)
  })

  it('ignores an abort after the call was granted', async () => {
    const clock = new FakeClock()
    const limiter = limiterOn(clock)
    const ctl = new AbortController()
    const p = limiter.acquire({ kind: 'interactive', signal: ctl.signal })
    await expect(p).resolves.toBeUndefined()
    ctl.abort()
    await flush()
    expect(limiter.waiting).toBe(0)
  })

  it('leaves no timer behind when the only waiting caller is cancelled', async () => {
    const clock = new FakeClock()
    const limiter = limiterOn(clock)
    limiter.pauseFor(10_000)
    const ctl = new AbortController()
    const p = limiter.acquire({ signal: ctl.signal })
    expect(clock.pending).toBe(1)
    ctl.abort()
    await expect(p).rejects.toMatchObject({ name: 'AbortError' })
    expect(clock.pending).toBe(0)
  })
})

describe('HmrcRateLimiter: set-up', () => {
  it.each([
    [{ ratePerSecond: 0 }],
    [{ ratePerSecond: -1 }],
    [{ burst: 0 }],
    [{ maxInWindow: 0 }],
    [{ windowMs: 0 }],
    [{ ratePerSecond: Number.NaN }]
  ])('refuses %j', (o) => {
    expect(() => new HmrcRateLimiter(o)).toThrow(RangeError)
  })

  it('shares one limiter for the whole process, and lets a test install its own', () => {
    const a = hmrcLimiter()
    expect(hmrcLimiter()).toBe(a)
    const clock = new FakeClock()
    const mine = limiterOn(clock)
    setHmrcLimiter(mine)
    expect(hmrcLimiter()).toBe(mine)
    setHmrcLimiter(null)
    const b = hmrcLimiter()
    expect(b).not.toBe(mine)
    expect(b).toBeInstanceOf(HmrcRateLimiter)
  })
})
