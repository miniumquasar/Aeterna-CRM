/**
 * The database key's recovery sheet: the key in 13 groups of 5 characters
 * (the last of each a check character, so a typing slip is caught and its
 * group named; the codec is in @shared/contracts/backup), its fingerprint,
 * and the page that is saved as a PDF or printed.
 *
 * The key never leaves the main process except onto the sheet itself: it is
 * never logged, never sent to the renderer, and the page is drawn in a
 * hidden window with scripts off (backup/platform.ts), never written to disk
 * except as the PDF the partner chose to save.
 *
 * Printed from a Mac (P9.74r, M-113), the page's own @page rule also numbers
 * each page in its bottom margin, 'Page 1 of 1' (printToPDF honours the
 * page's CSS, preferCSSPageSize). Anywhere else the HTML is as it was.
 */
import { createHash } from 'node:crypto'
import { parseRecoveryKey, recoveryGroups } from '@shared/domain/recovery'
import { formatInstant } from '@shared/domain/dates'
import { PRODUCT_NAME, SUPPORT_EMAIL, SUPPORT_PHONE } from '@shared/product'

/** 'ABCD-1234': the first 32 bits of SHA-256 over the key, printed under the key so the right sheet can be told apart. */
export function keyFingerprint(hexKey: string): string {
  if (!/^[0-9a-f]{64}$/.test(hexKey)) throw new Error('A database key is 64 hexadecimal characters.')
  const h = createHash('sha256').update('aeterna-crm/key-fingerprint/v1\n').update(Buffer.from(hexKey, 'hex')).digest('hex').slice(0, 8).toUpperCase()
  return `${h.slice(0, 4)}-${h.slice(4)}`
}

/** A key typed from a recovery sheet, checked against the fingerprint it must have (when one is known). */
export function keyFromSheet(typed: string, needed: string | null): { ok: true; key: string; fingerprint: string } | { ok: false; message: string; group: number | null } {
  const parsed = parseRecoveryKey(typed)
  if (!parsed.ok) return { ok: false, message: parsed.message, group: parsed.group }
  const fingerprint = keyFingerprint(parsed.hexKey)
  if (needed && fingerprint !== needed) {
    return {
      ok: false,
      group: null,
      message: `This key’s fingerprint is ${fingerprint}, but the backup needs the key with fingerprint ${needed}. Check you have the right recovery sheet: the fingerprint is printed under the key.`
    }
  }
  return { ok: true, key: parsed.hexKey, fingerprint }
}

export interface SheetDetails {
  key: string
  firmName: string | null
  /** This installation's id (app_meta install_id); the sheet shows its first characters. */
  installId: string | null
  printedBy: string
  printedAt: Date
  appVersion: string
}

const escape = (s: string): string => s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c] as string)

/** The bottom margin's page number, inside the @page rule, on a Mac only; nothing anywhere else. */
const pageNumbers = (platform: NodeJS.Platform): string =>
  platform === 'darwin' ? ` @bottom-center { content: 'Page ' counter(page) ' of ' counter(pages); font: 8pt "Segoe UI", "Helvetica Neue", Arial, sans-serif; color: #5a5f6b; }` : ''

/** The sheet as a self-contained A4 page (no scripts, no outside resources). */
export function recoverySheetHtml(d: SheetDetails, platform: NodeJS.Platform = process.platform): string {
  const groups = recoveryGroups(d.key)
  const fingerprint = keyFingerprint(d.key)
  const firm = d.firmName?.trim() || 'This practice'
  const install = d.installId ? `${d.installId.slice(0, 4)}-${d.installId.slice(4, 8)}`.toUpperCase() : '—'
  const cells = groups
    .map(
      (g, i) =>
        `<div class="cell"><span class="n">${i + 1}</span><span class="g"><span class="d">${escape(g.slice(0, 4))}</span><span class="c">${escape(g.slice(4))}</span></span></div>`
    )
    .join('')
  return `<!doctype html>
<html lang="en-GB"><head><meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'">
<title>${escape(PRODUCT_NAME)} recovery sheet</title>
<style>
@page { size: A4; margin: 16mm 17mm 14mm;${pageNumbers(platform)} }
* { box-sizing: border-box; }
html, body { margin: 0; padding: 0; }
body { font-family: "Segoe UI", "Helvetica Neue", Arial, sans-serif; color: #1b1d22; font-size: 10.5pt; line-height: 1.45; }
.top { display: flex; justify-content: space-between; align-items: flex-end; border-bottom: 2px solid #6b1f2e; padding-bottom: 8pt; }
.brand { font-size: 8.5pt; letter-spacing: 0.22em; font-weight: 700; color: #6b1f2e; }
h1 { font-family: Georgia, "Times New Roman", serif; font-size: 22pt; font-weight: 600; margin: 4pt 0 0; letter-spacing: -0.01em; }
.firm { font-size: 13pt; font-weight: 600; text-align: right; max-width: 60%; }
.warn { margin: 12pt 0 10pt; padding: 9pt 11pt; border: 1.5px solid #9b6a00; background: #fbf4e4; border-radius: 6pt; font-size: 10pt; }
.warn b { color: #6b4a00; }
.facts { display: grid; grid-template-columns: repeat(3, 1fr); gap: 6pt 14pt; margin: 0 0 12pt; font-size: 9.5pt; }
.facts dt { color: #5a5f6b; font-size: 8pt; text-transform: uppercase; letter-spacing: 0.08em; }
.facts dd { margin: 1pt 0 0; font-weight: 600; }
h2 { font-size: 11pt; margin: 14pt 0 6pt; letter-spacing: 0.01em; }
.key { display: grid; grid-template-columns: repeat(5, 1fr); gap: 7pt; }
.cell { border: 1.5px solid #2b2f38; border-radius: 6pt; padding: 6pt 6pt 7pt; text-align: center; }
.n { display: block; font-size: 7.5pt; color: #5a5f6b; letter-spacing: 0.06em; }
.g { display: block; font-family: Consolas, "DejaVu Sans Mono", "Courier New", monospace; font-size: 17pt; font-weight: 700; letter-spacing: 0.12em; font-variant-numeric: slashed-zero; }
.c { color: #6b1f2e; margin-left: 0.18em; text-decoration: underline; text-underline-offset: 3pt; }
.fp { margin-top: 9pt; display: flex; gap: 10pt; align-items: baseline; }
.fp .v { font-family: Consolas, "DejaVu Sans Mono", monospace; font-size: 13pt; font-weight: 700; letter-spacing: 0.08em; }
.note { color: #3b404b; font-size: 9pt; }
ol { margin: 4pt 0 0; padding-left: 16pt; }
li { margin: 2pt 0; }
.cols { display: grid; grid-template-columns: 1fr 1fr; gap: 14pt; }
.foot { margin-top: 14pt; border-top: 1px solid #c9ccd3; padding-top: 6pt; font-size: 8pt; color: #5a5f6b; display: flex; justify-content: space-between; }
</style></head>
<body>
<div class="top">
  <div><div class="brand">${escape(PRODUCT_NAME)}</div><h1>Recovery sheet</h1></div>
  <div class="firm">${escape(firm)}</div>
</div>
<div class="warn"><b>Keep this sheet sealed and locked away, apart from the computer and its backups.</b> With it, anyone holding a backup can read the practice’s records. Without it, no backup can be restored on another computer.</div>
<dl class="facts">
  <div><dt>Printed</dt><dd>${escape(formatInstant(d.printedAt))}</dd></div>
  <div><dt>Printed by</dt><dd>${escape(d.printedBy)}</dd></div>
  <div><dt>This installation</dt><dd>${escape(install)}</dd></div>
</dl>
<h2>The database key</h2>
<div class="key">${cells}</div>
<div class="fp"><span>Fingerprint</span><span class="v">${escape(fingerprint)}</span><span class="note">${escape(PRODUCT_NAME)} shows the same fingerprint when this key is typed in.</span></div>
<p class="note">Type the groups in order. The underlined last character of each group is a check character: if a group is mistyped, ${escape(PRODUCT_NAME)} says which one. The key uses 0–9 and the letters A to Z without I, L, O and U.</p>
<div class="cols">
  <div>
    <h2>Restoring on a new computer</h2>
    <ol>
      <li>Install ${escape(PRODUCT_NAME)} and start it.</li>
      <li>On the first screen, choose <b>Restore from a backup</b>, then the newest backup file from the backup folder.</li>
      <li>Type the key above, and check the fingerprint matches.</li>
      <li>After the restart, sign in with your usual username and password.</li>
    </ol>
  </div>
  <div>
    <h2>If the database won’t open</h2>
    <p class="note" style="margin-top:4pt">If ${escape(PRODUCT_NAME)} says the database key file is missing or doesn’t open the database, it offers to unlock it with this sheet. Type the key above; nothing else changes.</p>
    <p class="note">If a backup made with another key is restored, the key changes and the app asks for a new sheet. Keep this one for backups made before then.</p>
  </div>
</div>
<div class="foot"><span>${escape(PRODUCT_NAME)} ${escape(d.appVersion)} · Help: ${escape(SUPPORT_EMAIL)}, ${escape(SUPPORT_PHONE)}</span><span>Never email or photograph this sheet.</span></div>
</body></html>`
}
