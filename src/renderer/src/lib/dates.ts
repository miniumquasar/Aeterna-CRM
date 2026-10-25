/**
 * Dates as the practice reads them (en-GB, this computer's time zone). The
 * database holds times as ISO strings ("2026-10-12T09:00:00.000Z") or SQLite's
 * UTC form ("2026-10-12 09:00:00"); both are read as UTC.
 */
const asDate = (value: string): Date => new Date(/[zZ]|[+-]\d\d:?\d\d$/.test(value) ? value : `${value.replace(' ', 'T')}Z`)

/** "12 Oct 2026, 10:00". */
export const whenText = (value: string): string =>
  asDate(value).toLocaleString('en-GB', { day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' })

/** "12 Oct 2026" for a date (YYYY-MM-DD) or a time. */
export const dayText = (value: string): string =>
  (/^\d{4}-\d{2}-\d{2}$/.test(value) ? new Date(`${value}T12:00:00`) : asDate(value)).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' })

/** "Today, 10:05" for a time today, otherwise the date and time. */
export const shortWhen = (value: string, now = new Date()): string => {
  const d = asDate(value)
  return d.toDateString() === now.toDateString() ? `Today, ${d.toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' })}` : whenText(value)
}

/** Today on this computer, YYYY-MM-DD. */
export const todayIso = (now = new Date()): string =>
  `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`
