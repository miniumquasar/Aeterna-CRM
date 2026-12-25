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

export interface AeternaBridge {
  invoke<C extends Channel>(channel: C, req: Req<C>): Promise<Result<Res<C>>>
  on<E extends EventName>(event: E, listener: (payload: ApiEvents[E]) => void): () => void
  info: BridgeInfo
}
