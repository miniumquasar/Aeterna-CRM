/**
 * Encoding the fraud-prevention headers (07 §26.4, KB §C5; C7.8, P8.8).
 *
 * HMRC's rules, all of them here and nowhere else:
 *
 *   - every header value is US-ASCII;
 *   - each value, and each key of a `key=value` list, is percent-encoded
 *     (RFC 3986: everything but the unreserved `A-Z a-z 0-9 - . _ ~`,
 *     as UTF-8 bytes, upper-case hex), and the separators (`,` between
 *     list items, `&` and `=` in a `key=value` list) are not;
 *   - so an IPv6 address or a MAC has its colons encoded (`%3A`) and the
 *     commas between them are not;
 *   - a timestamp is `yyyy-MM-ddThh:mm:ss.sssZ`, in UTC.
 *
 * Nothing here collects a fact or decides whether a header is sent: that is
 * collect.ts's (P8.8) and headers.ts's (P8.9a).
 */

/** RFC 3986's unreserved characters, the only ones left as they are. */
const UNRESERVED = /[A-Za-z0-9\-._~]/

/** One value, percent-encoded: UTF-8 bytes, upper-case hex, only the unreserved characters left alone. */
export function percentEncode(value: string): string {
  let out = ''
  for (const ch of value) {
    if (UNRESERVED.test(ch)) {
      out += ch
      continue
    }
    for (const byte of new TextEncoder().encode(ch)) out += `%${byte.toString(16).toUpperCase().padStart(2, '0')}`
  }
  return out
}

/** A list of values: each one encoded, joined by unencoded commas. */
export function encodeList(values: readonly string[]): string {
  return values.map(percentEncode).join(',')
}

/** A `key=value&key=value` list: keys and values encoded, `=` and `&` not. */
export function encodeKeyValues(pairs: readonly (readonly [string, string])[]): string {
  return pairs.map(([k, v]) => `${percentEncode(k)}=${percentEncode(v)}`).join('&')
}

/** Several `key=value` lists (one per screen, say), joined by unencoded commas. */
export function encodeKeyValueList(items: readonly (readonly (readonly [string, string])[])[]): string {
  return items.map(encodeKeyValues).join(',')
}

/** A timestamp as HMRC wants it: `yyyy-MM-ddThh:mm:ss.sssZ`, in UTC. Throws for an invalid date rather than send one. */
export function encodeTimestamp(at: Date): string {
  if (Number.isNaN(at.getTime())) throw new RangeError('An invalid date can’t be sent as a timestamp.')
  const iso = at.toISOString()
  // toISOString gives six-digit years with a sign outside 0000–9999; HMRC's format has four.
  if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/.test(iso)) throw new RangeError('That date is outside the years a timestamp can hold.')
  return iso
}

/** The offset from UTC as HMRC's `Gov-Client-Timezone` wants it: `UTC+01:00`, `UTC-05:30`, `UTC+00:00`. */
export function encodeUtcOffset(minutesEast: number): string {
  if (!Number.isInteger(minutesEast) || Math.abs(minutesEast) > 18 * 60) throw new RangeError('That isn’t an offset from UTC.')
  const sign = minutesEast < 0 ? '-' : '+'
  const abs = Math.abs(minutesEast)
  const hh = String(Math.floor(abs / 60)).padStart(2, '0')
  const mm = String(abs % 60).padStart(2, '0')
  return `UTC${sign}${hh}:${mm}`
}

/** True when every character is printable US-ASCII, as a header value must be. */
export function isUsAscii(value: string): boolean {
  return /^[\x20-\x7e]*$/.test(value)
}
