/** Sizes as people read them: '0 bytes', '12 KB', '3.4 MB', '1.2 GB' (1 KB = 1,024 bytes, as Windows counts). */
export function formatBytes(bytes: number | null | undefined): string {
  if (bytes === null || bytes === undefined || !Number.isFinite(bytes) || bytes < 0) return '—'
  if (bytes < 1024) return `${bytes.toLocaleString('en-GB')} ${bytes === 1 ? 'byte' : 'bytes'}`
  const units = ['KB', 'MB', 'GB', 'TB']
  let value = bytes / 1024
  let unit = 0
  while (value >= 1024 && unit < units.length - 1) {
    value /= 1024
    unit++
  }
  const shown = value >= 100 || unit === 0 ? Math.round(value).toLocaleString('en-GB') : value.toLocaleString('en-GB', { maximumFractionDigits: 1 })
  return `${shown} ${units[unit]}`
}
