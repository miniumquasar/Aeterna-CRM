/**
 * Keeping the Mac awake through a long job (P9.75d, M-063): Electron's
 * powerSaveBlocker in its 'prevent-app-suspension' mode, started before the
 * job and always stopped after it, whether the job finished or failed. It is
 * meant to hold off idle sleep only. The app adds nothing of its own on lock,
 * sleep, lid close or the screen saver (OD-139). That macOS still sleeps on
 * lid close, and still lets the screen turn off, while this blocker is held
 * is assumed from Electron's documentation, not tested; P9.69 line (48)
 * checks it on the owner's Mac.
 *
 * Only on a Mac. On Windows (and Linux) the job runs exactly as before and
 * Electron's blocker is never touched. Keeping the Mac awake is a help, never
 * a condition: a blocker that can't be started leaves the job to run as it
 * would have. Electron is loaded only when a Mac needs it, so the domains
 * that use this run (and are tested) under plain Node; tests install a
 * stand-in with setAwakeBlocker().
 */

/** The part of Electron's powerSaveBlocker used here. */
export type AwakeBlocker = Pick<Electron.PowerSaveBlocker, 'start' | 'stop'>

let standIn: AwakeBlocker | null = null

/** Installs a stand-in for Electron's powerSaveBlocker (tests); null puts Electron's back. */
export function setAwakeBlocker(next: AwakeBlocker | null): void {
  standIn = next
}

async function blocker(): Promise<AwakeBlocker> {
  if (standIn) return standIn
  const { powerSaveBlocker } = await import('electron')
  return powerSaveBlocker
}

/**
 * Runs `fn` with the Mac kept from idle sleep, and gives its result or its
 * error. The blocker is stopped in `finally`, so a job that fails releases it
 * too. Off a Mac, `fn` simply runs.
 */
export async function whileAwake<T>(fn: () => Promise<T>, platform: NodeJS.Platform = process.platform): Promise<T> {
  if (platform !== 'darwin') return fn()
  let held: { by: AwakeBlocker; id: number } | null = null
  try {
    const by = await blocker()
    held = { by, id: by.start('prevent-app-suspension') }
  } catch {
    // The Mac may sleep as it would have; the job still runs.
  }
  try {
    return await fn()
  } finally {
    if (held) {
      try {
        held.by.stop(held.id)
      } catch {
        // Already stopped, or Electron is shutting down: nothing is held.
      }
    }
  }
}
