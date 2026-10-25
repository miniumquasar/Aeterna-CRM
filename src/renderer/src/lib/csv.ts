/** CSV for Excel: the same cells as the main process writes (@shared/csv). */
export { csvCell, csvText } from '@shared/csv'

/** The licensed firm's name, made safe for a file name ("free-trial" before a licence). */
export const firmForFileName = (licensedTo: string | null | undefined): string =>
  (licensedTo ?? 'free-trial').replace(/[^A-Za-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 60) || 'free-trial'

/** Offers the text as a download (Electron asks where to save it). */
export function downloadText(fileName: string, text: string, type = 'text/csv'): void {
  // A byte-order mark so Excel reads £ and accented names correctly.
  const blob = new Blob([type === 'text/csv' ? '﻿' : '', text], { type })
  const url = URL.createObjectURL(blob)
  const a = document.createElement('a')
  a.href = url
  a.download = fileName
  a.click()
  window.setTimeout(() => URL.revokeObjectURL(url), 1000)
}
