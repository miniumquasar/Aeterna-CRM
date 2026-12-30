/**
 * The shape of `window.aeterna`, exposed by src/preload/index.ts. The
 * renderer reaches it only through src/renderer/src/lib/api.ts.
 */
import type { FilesAndMessagesSwitches } from '../files-and-messages'
import type { Channel, Req, Res } from './contract'
import type { ApiEvents, EventName } from './events'
import type { Result } from './result'

/** Node's platform names (NodeJS.Platform), without depending on Node's types in the renderer. */
export type Platform =
  | 'aix'
  | 'android'
  | 'darwin'
  | 'freebsd'
  | 'haiku'
  | 'linux'
  | 'openbsd'
  | 'sunos'
  | 'win32'
  | 'cygwin'
  | 'netbsd'

export interface BridgeInfo {
  platform: Platform
  versions: { app: string; electron: string }
  /**
   * The Phase 11 switches that are on in this run, as the main process told
   * the page's process (src/shared/files-and-messages.ts). Absent in the
   * browser preview and in a test's stand-in, where the constants stand.
   */
  switches?: FilesAndMessagesSwitches
}

/**
 * The channels only the bridge itself calls: `invoke` refuses each of them
 * to the page (docs/04_TRD.md §5.8). `files.addDropped`, and
 * `enquiryFiles.addDropped` for an enquiry's folder, take the paths of dropped
 * files, which the bridge reads from the files; a page can hand on files, and
 * never a path of its own making.
 */
export const BRIDGE_ONLY: ReadonlySet<Channel> = new Set<Channel>(['files.addDropped', 'enquiryFiles.addDropped'])

/** Where dropped files are to be added: what `files.addDropped` takes, without the paths. */
export type AddDroppedRequest = Omit<Req<'files.addDropped'>, 'paths'>
/** The same, for an enquiry's folder (block 11C). */
export type AddDroppedToEnquiryRequest = Omit<Req<'enquiryFiles.addDropped'>, 'paths'>

export interface AeternaBridge {
  invoke<C extends Channel>(channel: C, req: Req<C>): Promise<Result<Res<C>>>
  on<E extends EventName>(event: E, listener: (payload: ApiEvents[E]) => void): () => void
  /**
   * Adds files dropped on a screen. The bridge reads each file's path and
   * sends the paths itself; a file with none (dragged out of another
   * program before it was saved) is answered among the skipped. Absent in
   * the browser preview and in a test's stand-in that drops nothing.
   */
  addDropped?(req: AddDroppedRequest, files: readonly File[]): Promise<Result<Res<'files.addDropped'>>>
  /** As addDropped(), to an enquiry's folder. */
  addDroppedToEnquiry?(req: AddDroppedToEnquiryRequest, files: readonly File[]): Promise<Result<Res<'enquiryFiles.addDropped'>>>
  info: BridgeInfo
}
