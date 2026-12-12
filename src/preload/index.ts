/**
 * The bridge: the only code with ipcRenderer. It exposes exactly
 * `window.aeterna` = { invoke, on, info } and refuses any channel or event
 * that isn't in the contract. The renderer reaches it only through
 * src/renderer/src/lib/api.ts.
 *
 * On a Mac only (block 9I, P9.73o, M-032) it also turns the Mac's Secure
 * Keyboard Entry on while a field marked `data-secure-entry` has the cursor,
 * and off when the cursor leaves it or the window loses focus, through
 * `system.secureEntry`. Anywhere else it adds no listener.
 */
import { contextBridge, ipcRenderer, type IpcRendererEvent } from 'electron'
import type { AeternaBridge, Platform } from '@shared/ipc/bridge'
import { isChannel } from '@shared/ipc/contract'
import { isEventName, type EventName } from '@shared/ipc/events'
import { fail } from '@shared/ipc/result'
import { EVENT_CHANNEL, INVOKE_CHANNEL } from '@shared/ipc/transport'

const listeners = new Map<EventName, Set<(payload: unknown) => void>>()

ipcRenderer.on(EVENT_CHANNEL, (_event: IpcRendererEvent, name: unknown, payload: unknown) => {
  if (!isEventName(name)) return
  for (const listener of listeners.get(name) ?? []) {
    try {
      listener(payload)
    } catch (err) {
      console.error(`A listener for ${name} failed`, err)
    }
  }
})

const bridge: AeternaBridge = {
  invoke(channel, req) {
    if (!isChannel(channel)) {
      return Promise.resolve(fail('not_found', 'That isn’t something this version of AETERNA CRM can do.'))
    }
    return ipcRenderer.invoke(INVOKE_CHANNEL, channel, req)
  },
  on(event, listener) {
    if (!isEventName(event)) throw new Error(`“${String(event)}” isn’t an event AETERNA CRM sends.`)
    let set = listeners.get(event)
    if (!set) {
      set = new Set()
      listeners.set(event, set)
    }
    const wrapped = listener as (payload: unknown) => void
    set.add(wrapped)
    return () => {
      set.delete(wrapped)
    }
  },
  info: Object.freeze({
    platform: process.platform as Platform,
    versions: Object.freeze({ app: __APP_VERSION__, electron: process.versions.electron ?? '' })
  })
}

contextBridge.exposeInMainWorld('aeterna', bridge)

/** The few page objects the watcher uses; the preload is built without the DOM's types. */
interface PageFocusEvent {
  target: unknown
}
interface PageTarget {
  addEventListener(type: string, listener: (event: PageFocusEvent) => void): void
}
interface Page {
  document: PageTarget
  window: PageTarget
}

/** True when the element taking or leaving the cursor is, or sits in, a field marked for secure typing. */
function marked(target: unknown): boolean {
  const closest = (target as { closest?: unknown } | null)?.closest
  return typeof closest === 'function' && closest.call(target, '[data-secure-entry]') !== null
}

/** A Mac's secure typing follows the cursor into and out of marked fields (P9.73o). */
function watchSecureEntry(page: Page): void {
  let on = false
  const set = (next: boolean): void => {
    if (next === on) return
    on = next
    void bridge.invoke('system.secureEntry', { on: next }).catch(() => undefined)
  }
  page.document.addEventListener('focusin', (event) => set(marked(event.target)))
  page.document.addEventListener('focusout', (event) => {
    if (marked(event.target)) set(false)
  })
  page.window.addEventListener('blur', () => set(false))
}

if (process.platform === 'darwin') watchSecureEntry(globalThis as unknown as Page)
