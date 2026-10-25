/**
 * The recovery sheet: the database key written so a person can keep it on
 * paper and type it back on a new PC.
 *
 *   key        32 bytes (the hex key from database-key.json)
 *   on paper   Crockford base32, 13 groups of 4 characters, each followed by
 *              a check character (Luhn mod 32), so a typing mistake is caught
 *              and the group it is in is named
 *   fingerprint  first 8 hex digits of SHA-256(key), shown on the sheet and in
 *              the app, so a sheet can be matched to an installation
 */
import { createHash } from 'node:crypto'

const ALPHABET = '0123456789ABCDEFGHJKMNPQRSTVWXYZ'
const GROUPS = 13
const GROUP = 4

const value = (c: string): number => ALPHABET.indexOf(c)

/** Luhn mod N check character over a group. */
function check(group: string): string {
  const n = ALPHABET.length
  let factor = 2
  let sum = 0
  for (let i = group.length - 1; i >= 0; i--) {
    let addend = factor * value(group[i])
    factor = factor === 2 ? 1 : 2
    addend = Math.floor(addend / n) + (addend % n)
    sum += addend
  }
  return ALPHABET[(n - (sum % n)) % n]
}

function toBase32(bytes: Buffer): string {
  let bits = 0
  let acc = 0
  let out = ''
  for (const b of bytes) {
    acc = (acc << 8) | b
    bits += 8
    while (bits >= 5) {
      out += ALPHABET[(acc >>> (bits - 5)) & 31]
      bits -= 5
    }
  }
  if (bits > 0) out += ALPHABET[(acc << (5 - bits)) & 31]
  return out
}

function fromBase32(text: string): Buffer {
  let bits = 0
  let acc = 0
  const out: number[] = []
  for (const c of text) {
    acc = ((acc << 5) | value(c)) & 0xffff
    bits += 5
    if (bits >= 8) {
      out.push((acc >>> (bits - 8)) & 0xff)
      bits -= 8
    }
  }
  return Buffer.from(out)
}

export function keyFingerprint(hexKey: string): string {
  const h = createHash('sha256').update(Buffer.from(hexKey, 'hex')).digest('hex').slice(0, 8).toUpperCase()
  return `${h.slice(0, 4)}-${h.slice(4)}`
}

/** Groups to print, e.g. ["7K3QF", "M2X9A", …]. Only for a 64-hex-digit key. */
export function formatRecoveryKey(hexKey: string): string[] {
  if (!/^[0-9a-f]{64}$/i.test(hexKey)) throw new Error('Only a 32-byte key can be put on a recovery sheet.')
  const text = toBase32(Buffer.from(hexKey, 'hex')) // 52 characters
  const groups: string[] = []
  for (let i = 0; i < GROUPS; i++) {
    const g = text.slice(i * GROUP, (i + 1) * GROUP)
    groups.push(g + check(g))
  }
  return groups
}

export type ParsedRecoveryKey = { ok: true; hexKey: string; fingerprint: string } | { ok: false; error: string }

/** Reads a key typed from a sheet: spaces, hyphens, case and O/I/L confusions are forgiven. */
export function parseRecoveryKey(typed: string): ParsedRecoveryKey {
  const clean = (typed ?? '').toUpperCase().replace(/[\s-]+/g, '').replace(/O/g, '0').replace(/[IL]/g, '1')
  if (/[^0-9A-HJKMNP-TV-Z]/.test(clean)) return { ok: false, error: 'The key has a character that isn’t on the sheet. Check for a U or a stray symbol.' }
  if (clean.length !== GROUPS * (GROUP + 1)) {
    return { ok: false, error: `The key should be ${GROUPS} groups of 5 characters (${GROUPS * (GROUP + 1)} in all); this has ${clean.length}.` }
  }
  let data = ''
  for (let i = 0; i < GROUPS; i++) {
    const g = clean.slice(i * (GROUP + 1), (i + 1) * (GROUP + 1))
    if (check(g.slice(0, GROUP)) !== g[GROUP]) return { ok: false, error: `Group ${i + 1} (${g}) has a typing mistake.` }
    data += g.slice(0, GROUP)
  }
  const bytes = fromBase32(data)
  if (bytes.length < 32) return { ok: false, error: 'The key is incomplete.' }
  const hexKey = bytes.subarray(0, 32).toString('hex')
  return { ok: true, hexKey, fingerprint: keyFingerprint(hexKey) }
}

const escape = (s: string): string => s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c] as string)

/** A self-contained page with no scripts and no network, for PDF or printing. */
export function recoverySheetHtml(o: { hexKey: string; firm: string; productName: string; createdFor: string; date: string }): string {
  const groups = formatRecoveryKey(o.hexKey)
  const rows = [groups.slice(0, 5), groups.slice(5, 10), groups.slice(10)].map((r) => `<div class="row">${r.map((g) => `<span>${g}</span>`).join('')}</div>`).join('')
  return `<!doctype html><html><head><meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'">
<title>${escape(o.productName)} recovery sheet</title>
<style>
  @page { size: A4; margin: 18mm }
  body { font: 11pt/1.5 Georgia, 'Times New Roman', serif; color: #111 }
  h1 { font: 600 18pt/1.2 Arial, sans-serif; margin: 0 0 4mm }
  .meta { font: 10pt Arial, sans-serif; color: #444; margin-bottom: 8mm }
  .key { border: 1.5pt solid #111; padding: 6mm; margin: 6mm 0 }
  .row { display: flex; gap: 6mm; justify-content: center; margin: 2mm 0 }
  .row span { font: 600 18pt/1.4 'Courier New', monospace; letter-spacing: 1pt }
  .fp { font: 10pt Arial, sans-serif; text-align: center; color: #333 }
  h2 { font: 600 11pt Arial, sans-serif; margin: 6mm 0 2mm }
  li { margin: 1mm 0 }
  .warn { font-weight: 600 }
</style></head><body>
<h1>${escape(o.productName)} — encryption key recovery sheet</h1>
<div class="meta">${escape(o.firm)} · printed ${escape(o.date)} for ${escape(o.createdFor)}</div>
<p class="warn">Anyone with this sheet and a copy of the practice database can read it. Keep it sealed and locked away, apart from the computer and its backups.</p>
<div class="key">${rows}<div class="fp">Key fingerprint ${keyFingerprint(o.hexKey)}</div></div>
<h2>When you need it</h2>
<ol>
  <li>Install ${escape(o.productName)} on the new computer and choose “Restore from a backup”.</li>
  <li>Choose the backup file, then type the key exactly as printed above. Spaces don’t matter; a typing mistake is pointed out by group.</li>
  <li>Check that the key fingerprint the app shows matches the one on this sheet.</li>
</ol>
<h2>Keep it current</h2>
<p>If the app ever tells you the encryption key has changed, print a new sheet and destroy this one. The fingerprint tells you which sheet is current.</p>
</body></html>`
}
