/// <reference types="vite/client" />

import type { IElectronAPI } from '../../shared/types'

declare global {
  interface Window {
    /**
     * The full IPC bridge, typed by the shared contract. This used to import
     * `AeternaApi` from the preload, which no longer exports it; with
     * skipLibCheck on, that failure was silent and window.api became `any`.
     */
    api: IElectronAPI
  }
}
