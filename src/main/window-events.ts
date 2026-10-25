/** Sends events from background jobs (deadline checks and so on) to the open window. */
import type { BrowserWindow } from 'electron'

let main: BrowserWindow | null = null

export function setMainWindow(win: BrowserWindow | null): void {
  main = win
}

export function sendToRenderer(channel: string, payload: unknown): void {
  if (main && !main.isDestroyed()) main.webContents.send(channel, payload)
}
