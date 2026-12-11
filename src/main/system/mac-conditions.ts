/**
 * When background checks wait on a Mac (P9.75g, M-068). A Mac carried about
 * is often away from a network; the HMRC sync's background look (P9.75h) and
 * the Companies House watch's (P9.75i) then wait, rather than fail one
 * company or client after another, and the next one tries again. A check
 * someone starts by hand never asks, and backups never use this.
 *
 * holdBackground() says why a background check waits now, or null when it
 * may run: 'offline' on a Mac while Electron's net.isOnline() says there is
 * no connection; null on Windows (and Linux) always, without asking anything,
 * so nothing changes there. The battery and heat hold (M-060) waits for the
 * owner's ruling (OD-143).
 *
 * Electron's net is loaded the first time a Mac asks, so the domains that use
 * this run (and are tested) under plain Node; until it has loaded, and if it
 * can't be, nothing is held: a check is never held on a guess. Tests pass
 * their own facts, or install them with setMacFacts().
 */

/** What holdBackground reads on a Mac: Electron's net has this. */
export interface MacFacts {
  /** False is a strong sign nothing on the internet can be reached (Electron's net.isOnline()). */
  isOnline(): boolean
}

/** Why a background check waits on a Mac. */
export type BackgroundHold = 'offline'

/** Nothing known: nothing is held. */
const NOTHING_KNOWN: MacFacts = { isOnline: () => true }

let standIn: MacFacts | null = null
let electronNet: MacFacts | null = null
let loading: Promise<void> | null = null

/** Installs facts for tests; null goes back to Electron's (and forgets one already loaded). */
export function setMacFacts(next: MacFacts | null): void {
  standIn = next
  electronNet = null
  loading = null
}

/** Settles once Electron's net, when a Mac started loading it, has loaded or failed to (tests wait on it). */
export function macFactsLoaded(): Promise<void> {
  return loading ?? Promise.resolve()
}

/**
 * The Mac's facts: the stand-in (tests), Electron's net once it has loaded,
 * or, until then, facts that hold nothing. The first call on a Mac starts
 * loading Electron's net; off a Mac nothing is ever loaded.
 */
export function macFacts(platform: NodeJS.Platform = process.platform): MacFacts {
  if (standIn) return standIn
  if (electronNet) return electronNet
  if (platform === 'darwin' && loading === null) {
    loading = import('electron')
      .then((e) => {
        if (typeof e.net?.isOnline === 'function') electronNet = e.net
      })
      .catch(() => undefined)
  }
  return NOTHING_KNOWN
}

/**
 * Why a background check waits now, or null when it may run: 'offline' on a
 * Mac while `facts` (Electron's net when left out) says it is offline. Off a
 * Mac always null, and `facts` is never read. Facts that can't be read hold
 * nothing.
 */
export function holdBackground(facts?: MacFacts, platform: NodeJS.Platform = process.platform): BackgroundHold | null {
  if (platform !== 'darwin') return null
  try {
    return (facts ?? macFacts(platform)).isOnline() ? null : 'offline'
  } catch {
    return null
  }
}
