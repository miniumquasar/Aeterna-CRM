/// <reference types="vite/client" />
import type { DeskApi } from '../../api'

declare global {
  interface Window {
    desk: DeskApi
  }
}
