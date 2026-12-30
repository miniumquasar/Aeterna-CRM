/**
 * The bridge: the only code with ipcRenderer. It exposes exactly
 * `window.aeterna` = { invoke, on, addDropped, addDroppedToEnquiry, info } and refuses any channel
 * or event that isn't in the contract. The renderer reaches it only through
 * src/renderer/src/lib/api.ts. The two `addDropped…` are the one way a file's
 * path leaves a page: Electron gives it only to code here that holds the real
 * `File`, and the channels that take it (BRIDGE_ONLY) are refused to
 * `invoke`, so a page can't send a path of its own. `info` carries the platform, the versions and
 * the Phase 11 switches the main process told this process were on.
 */
import { contextBridge, ipcRenderer, webUtils, type IpcRendererEvent } from 'electron'
import { BRIDGE_ONLY, type AeternaBridge, type Platform } from '@shared/ipc/bridge'
import { switchesFromArguments } from '@shared/files-and-messages'
import { isChannel, type Req, type Res } from '@shared/ipc/contract'
import { isEventName, type EventName } from '@shared/ipc/events'
import { fail, type Result } from '@shared/ipc/result'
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

/** Why a dropped file with no path was left out. */
const NOT_ON_THIS_COMPUTER = 'It isn’t a file on this computer yet. Save it first, then add it.'

/** The path of a file the person dropped; empty for one that has none on this computer, and for anything a page made up. */
function pathOf(file: File): string {
  try {
    return webUtils.getPathForFile(file)
  } catch {
    return ''
  }
}

/** Sends the paths of dropped files on the channel given. A file with none is answered among the skipped. */
async function sendDropped<C extends 'files.addDropped' | 'enquiryFiles.addDropped'>(channel: C, req: Omit<Req<C>, 'paths'>, files: readonly File[]): Promise<Result<Res<C>>> {
  const paths: string[] = []
  const left: Array<{ name: string; reason: string }> = []
  for (const file of files) {
    const path = pathOf(file)
    if (path) paths.push(path)
    else left.push({ name: String(file?.name ?? ''), reason: NOT_ON_THIS_COMPUTER })
  }
  if (!paths.length) return fail('invalid', 'Nothing that was dropped is a file on this computer. Drop files from File Explorer or Finder.', 'files')
  const answer = (await ipcRenderer.invoke(INVOKE_CHANNEL, channel, { ...req, paths })) as Result<Res<C>>
  return answer.ok && left.length ? { ok: true, data: { ...answer.data, skipped: [...answer.data.skipped, ...left] } } : answer
}

const bridge: AeternaBridge = {
  invoke(channel, req) {
    if (!isChannel(channel)) {
      return Promise.resolve(fail('not_found', 'That isn’t something this version of AETERNA CRM can do.'))
    }
    if (BRIDGE_ONLY.has(channel)) return Promise.resolve(fail('forbidden', 'Files are dropped on a screen, not named by it.'))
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
  addDropped: (req, files) => sendDropped('files.addDropped', req, files),
  addDroppedToEnquiry: (req, files) => sendDropped('enquiryFiles.addDropped', req, files),
  info: Object.freeze({
    platform: process.platform as Platform,
    versions: Object.freeze({ app: __APP_VERSION__, electron: process.versions.electron ?? '' }),
    // What the main process told this process when it made the window; a page can't change it.
    switches: switchesFromArguments(process.argv)
  })
}

contextBridge.exposeInMainWorld('aeterna', bridge)
