/**
 * The one module of the Licence Desk's window that names window.desk, the
 * bridge preload.ts exposes (eslint.config.mjs holds that; docs/04_TRD.md
 * §12.9). It is read when called, not when this module loads, so a test can
 * put a stand-in there first.
 */
import type { DeskBridge } from '../../contract'

declare global {
  interface Window {
    desk: DeskBridge
  }
}

export const desk = (): DeskBridge => window.desk
