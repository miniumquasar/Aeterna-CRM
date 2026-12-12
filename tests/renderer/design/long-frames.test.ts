// @vitest-environment jsdom
/**
 * P9.74p (M-059): in a Mac development build a PerformanceObserver logs long-animation-frame and event entries over
 * 16 ms with their scripts' source. Never in a packaged build, never off a Mac, and main.tsx's only change is one call
 * guarded by import.meta.env.DEV.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { LONG_FRAME_MS, watchLongFrames } from '@renderer/lib/long-frames'

const root = document.documentElement

/** A PerformanceObserver as Chromium has it, that the test feeds entries to. */
class FakeObserver {
  static supportedEntryTypes: readonly string[] = ['long-animation-frame', 'event', 'paint']
  static made: FakeObserver[] = []
  observed: PerformanceObserverInit[] = []
  disconnected = false
  constructor(private readonly callback: (list: { getEntries: () => unknown[] }) => void) {
    FakeObserver.made.push(this)
  }
  observe(init: PerformanceObserverInit): void {
    this.observed.push(init)
  }
  disconnect(): void {
    this.disconnected = true
  }
  /** Hands the observer entries, as the browser does after a frame. */
  feed(...entries: unknown[]): void {
    this.callback({ getEntries: () => entries })
  }
}

beforeEach(() => {
  FakeObserver.made = []
  vi.stubGlobal('PerformanceObserver', FakeObserver)
})

afterEach(() => {
  vi.unstubAllGlobals()
  delete root.dataset.platform
})

describe('long frames off a Mac or in a packaged build (P9.74p)', () => {
  it.each([['win32'], ['linux'], [undefined]])('observes nothing off a Mac, even in development (%s)', (platform) => {
    if (platform) root.dataset.platform = platform
    const log = vi.fn()
    const stop = watchLongFrames({ dev: true, log })
    stop()
    expect(FakeObserver.made).toEqual([])
    expect(log).not.toHaveBeenCalled()
  })

  it('observes nothing in a packaged build on a Mac', () => {
    root.dataset.platform = 'darwin'
    const log = vi.fn()
    watchLongFrames({ dev: false, log })()
    expect(FakeObserver.made).toEqual([])
    expect(log).not.toHaveBeenCalled()
  })

  it('observes nothing where the browser has no PerformanceObserver', () => {
    root.dataset.platform = 'darwin'
    vi.stubGlobal('PerformanceObserver', undefined)
    const log = vi.fn()
    expect(() => watchLongFrames({ dev: true, log })()).not.toThrow()
    expect(log).not.toHaveBeenCalled()
  })

  it('is started from main.tsx by one call guarded by import.meta.env.DEV, so a packaged build leaves it out', () => {
    const RAW = import.meta.glob<string>('/src/renderer/src/main.tsx', { query: '?raw', import: 'default', eager: true })
    const lines = (Object.values(RAW)[0] ?? '').split('\n').filter((line) => line.includes('long-frames'))
    expect(lines).toEqual(["if (import.meta.env.DEV) void import('./lib/long-frames').then((frames) => frames.watchLongFrames())"])
  })
})

describe('long frames in a Mac development build (P9.74p)', () => {
  beforeEach(() => {
    root.dataset.platform = 'darwin'
  })

  it('watches long-animation-frame and event entries, events from 16 ms', () => {
    watchLongFrames({ dev: true, log: vi.fn() })
    expect(FakeObserver.made.map((o) => o.observed)).toEqual([
      [{ type: 'long-animation-frame', buffered: true }],
      [{ type: 'event', buffered: true, durationThreshold: LONG_FRAME_MS }]
    ])
    expect(LONG_FRAME_MS).toBe(16)
  })

  it('logs a frame over 16 ms with its scripts’ source, and not one at or under 16 ms', () => {
    const log = vi.fn()
    watchLongFrames({ dev: true, log })
    const [frames, events] = FakeObserver.made
    frames.feed(
      { entryType: 'long-animation-frame', name: 'long-animation-frame', duration: 16 },
      {
        entryType: 'long-animation-frame',
        name: 'long-animation-frame',
        duration: 41.6,
        scripts: [
          { sourceURL: 'app://renderer/assets/index.js', sourceFunctionName: 'renderRows', invoker: 'Response.json.then', duration: 33.2 },
          { sourceURL: '', invoker: 'TimerHandler:setTimeout', duration: 4 }
        ]
      }
    )
    events.feed({ entryType: 'event', name: 'click', duration: 24 })
    expect(log).toHaveBeenCalledTimes(2)
    expect(log.mock.calls[0][0]).toBe('[long frame] frame 42 ms (over 16 ms, two 120 Hz frames of 8.3 ms)')
    expect(log.mock.calls[0][1].scripts).toEqual([
      'app://renderer/assets/index.js renderRows (Response.json.then) 33 ms',
      '(inline) (TimerHandler:setTimeout) 4 ms'
    ])
    expect(log.mock.calls[1][0]).toBe('[long frame] event click 24 ms (over 16 ms, two 120 Hz frames of 8.3 ms)')
    expect(log.mock.calls[1][1].scripts).toEqual([])
  })

  it('logs to the console by default, and stops when asked', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined)
    const stop = watchLongFrames({ dev: true })
    FakeObserver.made[0].feed({ entryType: 'long-animation-frame', name: 'long-animation-frame', duration: 20, scripts: [] })
    expect(warn).toHaveBeenCalledWith('[long frame] frame 20 ms (over 16 ms, two 120 Hz frames of 8.3 ms)', expect.objectContaining({ scripts: [] }))
    stop()
    expect(FakeObserver.made.every((o) => o.disconnected)).toBe(true)
    warn.mockRestore()
  })

  it('observes only the entry types the browser supports', () => {
    FakeObserver.supportedEntryTypes = ['event']
    try {
      watchLongFrames({ dev: true, log: vi.fn() })
      expect(FakeObserver.made.map((o) => o.observed[0].type)).toEqual(['event'])
    } finally {
      FakeObserver.supportedEntryTypes = ['long-animation-frame', 'event', 'paint']
    }
  })
})
