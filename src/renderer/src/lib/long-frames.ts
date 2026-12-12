/**
 * Long frames in a Mac development build (P9.74p, M-059). A ProMotion display
 * draws up to 120 frames a second, so a frame has 8.3 ms there (16.7 ms at
 * 60 Hz). This reports frames over 16 ms, the row's threshold: longer than two
 * 120 Hz frames, about one 60 Hz frame. The 120 Hz stutters between 8.3 and
 * 16 ms are not reported (P9.74zd); a lower threshold needs the owner's word
 * and a task of its own. While the app runs from
 * `npm run dev` on a Mac, a PerformanceObserver watches long-animation-frame
 * and event-timing entries and logs each one over 16 ms to the console, with
 * the scripts that ran in it (their source, function and time), so a stutter
 * can be found and removed.
 *
 * Never in a packaged build (main.tsx calls it only when import.meta.env.DEV
 * is true, so the bundler drops it from the build), and never off a Mac:
 * there it observes nothing and logs nothing.
 */
import { isMac } from './platform'

/** Frames longer than this, in milliseconds, are logged: two 120 Hz frames of 8.3 ms each (P9.74zd). */
export const LONG_FRAME_MS = 16

/** The parts of a long-animation-frame entry's script this reads (Chromium's PerformanceScriptTiming). */
interface ScriptTiming {
  sourceURL?: string
  sourceFunctionName?: string
  invoker?: string
  duration?: number
}

/** A long-animation-frame or event entry, as far as this reads it. */
type FrameEntry = PerformanceEntry & { scripts?: readonly ScriptTiming[] }

/** Where this logs; the console unless a test gives one. */
export type FrameLog = (message: string, detail: Record<string, unknown>) => void

export interface LongFrameOptions {
  /** Whether this is a development build (default import.meta.env.DEV). */
  dev?: boolean
  /** Where to log (default console.warn). */
  log?: FrameLog
}

/** One script's line: its source with the function in it, what called it and how long it took. */
function describeScript(script: ScriptTiming): string {
  const where = [script.sourceURL || '(inline)', script.sourceFunctionName].filter(Boolean).join(' ')
  const ms = typeof script.duration === 'number' ? ` ${Math.round(script.duration)} ms` : ''
  return `${where}${script.invoker ? ` (${script.invoker})` : ''}${ms}`
}

/** Logs a long frame: what kind it was, how long it took and the scripts that ran in it. */
export function reportFrame(entry: FrameEntry, log: FrameLog): void {
  if (entry.duration <= LONG_FRAME_MS) return
  const scripts = (entry.scripts ?? []).map(describeScript)
  const kind = entry.entryType === 'event' ? `event ${entry.name}` : 'frame'
  log(`[long frame] ${kind} ${Math.round(entry.duration)} ms (over ${LONG_FRAME_MS} ms, two 120 Hz frames of 8.3 ms)`, { scripts, entry })
}

/**
 * Starts watching for long frames, in a Mac development build only; returns a function that stops. Off a Mac, outside
 * development, or where the browser has no PerformanceObserver for these entries, it observes nothing.
 */
export function watchLongFrames(options: LongFrameOptions = {}): () => void {
  const dev = options.dev ?? import.meta.env.DEV
  if (!dev || !isMac() || typeof PerformanceObserver === 'undefined') return () => undefined
  const log: FrameLog = options.log ?? ((message, detail) => console.warn(message, detail))
  const supported = PerformanceObserver.supportedEntryTypes ?? []
  const observers: PerformanceObserver[] = []
  for (const type of ['long-animation-frame', 'event'] as const) {
    if (!supported.includes(type)) continue
    const observer = new PerformanceObserver((list) => {
      for (const entry of list.getEntries()) reportFrame(entry as FrameEntry, log)
    })
    // Event timing reports only events at or over its threshold; it takes 16 ms at the least (the Event Timing
    // spec, §3.4: the minimum duration is the greater of 16 and durationThreshold).
    observer.observe({ type, buffered: true, ...(type === 'event' ? { durationThreshold: LONG_FRAME_MS } : {}) } as PerformanceObserverInit)
    observers.push(observer)
  }
  return () => {
    for (const observer of observers) observer.disconnect()
  }
}
