/**
 * The waiting limiter in front of every HMRC call (07 §25.3, §26.3, §26.7;
 * C7.7).
 *
 * HMRC allows 3 requests per second per application, and one application
 * serves every installation at every firm, so each installation paces
 * itself well under it:
 *
 *   sustained  about 1 request per second (a token every second);
 *   burst      at most 3 at once, and only for a person's own action
 *              (`interactive`); the background sync (`batch`) never
 *              bursts: its calls are at least a second apart;
 *   window     never more than 3 calls in any one second, whatever the
 *              mix, which is HMRC's hard limit;
 *   order      a person's call goes ahead of queued background calls;
 *              within each kind, first come first served;
 *   pause      after a 429 the client may hold every caller for a while
 *              (`pauseFor`), on top of its own back-off for the call.
 *
 * Unlike the Companies House limiter, which refuses, this one makes the
 * caller wait for a token (`acquire`). A caller's `AbortSignal` takes it
 * out of the queue. The limiter paces this process only; §26.7 records
 * that the limit is shared and how it is handled.
 */

export type HmrcCallKind = 'interactive' | 'batch'

export interface HmrcLimiterOptions {
  /** Tokens a second; 1. */
  ratePerSecond?: number
  /** The most tokens held, so the largest burst; 3. */
  burst?: number
  /** The most calls in any `windowMs`; 3, HMRC's limit. */
  maxInWindow?: number
  windowMs?: number
  /** The clock, in milliseconds; `Date.now` (a fake clock in tests). */
  now?: () => number
  /** Runs `fn` after `ms`; `setTimeout` (fake timers in tests). */
  setTimer?: (fn: () => void, ms: number) => unknown
  clearTimer?: (handle: unknown) => void
}

export interface AcquireOptions {
  /** `interactive` for a person's own action (may burst), `batch` for the background sync; default `batch`. */
  kind?: HmrcCallKind
  signal?: AbortSignal
}

interface Waiter {
  kind: HmrcCallKind
  resolve: () => void
  reject: (reason: unknown) => void
  signal?: AbortSignal
  onAbort?: () => void
}

/** Float slack, so a token refilled to 0.9999999 counts as one. */
const EPSILON = 1e-9

const abortReason = (signal: AbortSignal): unknown => signal.reason ?? new DOMException('The HMRC call was cancelled.', 'AbortError')

export class HmrcRateLimiter {
  private readonly rate: number
  private readonly burst: number
  private readonly maxInWindow: number
  private readonly windowMs: number
  private readonly now: () => number
  private readonly setTimer: (fn: () => void, ms: number) => unknown
  private readonly clearTimer: (handle: unknown) => void

  private tokens: number
  private lastRefill: number
  /** The times of the latest grants, at most `maxInWindow` of them. */
  private readonly grants: number[] = []
  private pausedUntil = 0
  private readonly queues: Record<HmrcCallKind, Waiter[]> = { interactive: [], batch: [] }
  private timer: unknown = null

  constructor(o: HmrcLimiterOptions = {}) {
    this.rate = o.ratePerSecond ?? 1
    this.burst = o.burst ?? 3
    this.maxInWindow = o.maxInWindow ?? 3
    this.windowMs = o.windowMs ?? 1_000
    this.now = o.now ?? Date.now
    this.setTimer = o.setTimer ?? ((fn, ms) => setTimeout(fn, ms))
    this.clearTimer = o.clearTimer ?? ((h) => clearTimeout(h as ReturnType<typeof setTimeout>))
    if (!(this.rate > 0) || !(this.burst >= 1) || !(this.maxInWindow >= 1) || !(this.windowMs > 0)) throw new RangeError('The HMRC limiter needs a positive rate, burst, window and window limit.')
    this.tokens = this.burst
    this.lastRefill = this.now()
  }

  /** Waits until a call may be sent. Rejects only when `signal` aborts. */
  acquire(o: AcquireOptions = {}): Promise<void> {
    const { signal } = o
    if (signal?.aborted) return Promise.reject(abortReason(signal))
    return new Promise<void>((resolve, reject) => {
      const w: Waiter = { kind: o.kind ?? 'batch', resolve, reject, signal }
      if (signal) {
        w.onAbort = () => {
          const q = this.queues[w.kind]
          const i = q.indexOf(w)
          if (i < 0) return
          q.splice(i, 1)
          reject(abortReason(signal))
          this.reschedule()
        }
        signal.addEventListener('abort', w.onAbort, { once: true })
      }
      this.queues[w.kind].push(w)
      // A person's call may go ahead of a background call already timed.
      this.reschedule()
    })
  }

  /** Holds every caller for `ms` from now (after a 429); a shorter pause never shortens a longer one. */
  pauseFor(ms: number): void {
    if (!(ms > 0)) return
    this.pausedUntil = Math.max(this.pausedUntil, this.now() + ms)
    this.reschedule()
  }

  /** How many callers are waiting. */
  get waiting(): number {
    return this.queues.interactive.length + this.queues.batch.length
  }

  /** How many tokens are held now (for Diagnostics). */
  get available(): number {
    this.refill()
    return Math.floor(this.tokens + EPSILON)
  }

  private refill(): void {
    const now = this.now()
    if (now > this.lastRefill) {
      this.tokens = Math.min(this.burst, this.tokens + ((now - this.lastRefill) * this.rate) / 1_000)
      this.lastRefill = now
    }
  }

  /** How long the next caller of `kind` must still wait, in whole milliseconds; 0 when it may go now. */
  private delayFor(kind: HmrcCallKind): number {
    const now = this.now()
    let wait = this.pausedUntil - now
    if (this.tokens + EPSILON < 1) wait = Math.max(wait, ((1 - this.tokens) * 1_000) / this.rate)
    if (this.grants.length >= this.maxInWindow) wait = Math.max(wait, this.grants[this.grants.length - this.maxInWindow] + this.windowMs - now)
    const last = this.grants[this.grants.length - 1]
    if (kind === 'batch' && last !== undefined) wait = Math.max(wait, last + 1_000 / this.rate - now)
    return wait > 0 ? Math.ceil(wait) : 0
  }

  private next(): Waiter | undefined {
    return this.queues.interactive[0] ?? this.queues.batch[0]
  }

  private grant(w: Waiter): void {
    this.queues[w.kind].shift()
    this.tokens = Math.max(0, this.tokens - 1)
    this.grants.push(this.now())
    if (this.grants.length > this.maxInWindow) this.grants.shift()
    if (w.signal && w.onAbort) w.signal.removeEventListener('abort', w.onAbort)
    w.resolve()
  }

  private reschedule(): void {
    if (this.timer !== null) {
      this.clearTimer(this.timer)
      this.timer = null
    }
    this.pump()
  }

  /** Grants every caller that may go now, then sets one timer for the next. */
  private pump(): void {
    if (this.timer !== null) return
    for (;;) {
      const w = this.next()
      if (!w) return
      this.refill()
      const wait = this.delayFor(w.kind)
      if (wait > 0) {
        this.timer = this.setTimer(() => {
          this.timer = null
          this.pump()
        }, wait)
        return
      }
      this.grant(w)
    }
  }
}

let shared: HmrcRateLimiter | null = null

/** The one limiter for every HMRC call this process makes: the limit is per application, not per connection. */
export function hmrcLimiter(): HmrcRateLimiter {
  shared ??= new HmrcRateLimiter()
  return shared
}

/** Tests install their own (a fake clock), or null to go back to the default. */
export function setHmrcLimiter(limiter: HmrcRateLimiter | null): void {
  shared = limiter
}
