/**
 * IPC gate — the one place the licence is enforced, in the main process.
 *
 * Wraps ipcMain.handle before any handlers are registered. Channels that
 * change data are refused while any guard says no — the database is not
 * being saved (locked, read-only folder), or the licence is inactive.
 * Reading, exporting, backups, sign-in, settings, setup and licensing keep working,
 * so a practice is never locked out of its own records;
 *  - every registered channel is recorded, so the app can report preload
 *    channels that have no handler (the "No handler registered" class of bug).
 */

export type ChannelClass = 'write' | 'read' | 'exempt'

/** Never gated: licensing, sign-in, settings, first-run setup, backups, problem reports and app plumbing. */
const EXEMPT = /^(licence|system|auth|users|dev|crash|problem|window|app|backup|settings|setup):/
/** Verbs that change data, matched at the start of the action part ("clients:upsert-service"). */
const WRITE_ACTION = /^(create|add|update|edit|save|upsert|delete|remove|import|commit|rollback|restore|upload|send|set|toggle|mark|complete|assign|archive|apply|generate|sync|bg-sync|install|issue|approve|reject|merge|move|bulk|log|scan|reset|revoke|record|activate|uninstall)(?:$|[-_A-Z])/

export function classifyChannel(channel: string): ChannelClass {
  if (EXEMPT.test(channel)) return 'exempt'
  const action = channel.slice(channel.indexOf(':') + 1)
  return WRITE_ACTION.test(action) ? 'write' : 'read'
}

export const READ_ONLY_CODE = 'LICENCE_READ_ONLY'
export const STORAGE_READ_ONLY_CODE = 'STORAGE_READ_ONLY'

export interface IpcLike {
  handle(channel: string, listener: (event: unknown, ...args: unknown[]) => unknown): void
}

/** One reason writes may be refused; the first guard that refuses wins. */
export interface WriteGuard {
  code: string
  allows: () => boolean
  reason: () => string
}

export interface IpcGate {
  readonly registered: ReadonlySet<string>
  restore(): void
}

export function installIpcGate(ipc: IpcLike, opts: { guards: WriteGuard[] }): IpcGate {
  const original = ipc.handle.bind(ipc)
  const registered = new Set<string>()
  ipc.handle = (channel, listener) => {
    registered.add(channel)
    if (classifyChannel(channel) !== 'write') return original(channel, listener)
    return original(channel, (event, ...args) => {
      const refused = opts.guards.find((g) => !g.allows())
      if (!refused) return listener(event, ...args)
      // Satisfies both reply conventions in this codebase: { success } and IpcResult { ok }.
      return { success: false, ok: false, error: refused.reason(), code: refused.code }
    })
  }
  return { registered, restore: () => { ipc.handle = original } }
}

export function wiringReport(registered: ReadonlySet<string>, expected: readonly string[]): { missing: string[]; unexposed: string[] } {
  const exp = new Set(expected)
  return {
    missing: expected.filter((c) => !registered.has(c)).sort(),
    unexposed: [...registered].filter((c) => !exp.has(c)).sort()
  }
}
