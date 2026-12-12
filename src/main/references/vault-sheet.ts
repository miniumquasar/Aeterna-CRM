/**
 * The vault passphrase sheet: the passphrase on paper, printed once when
 * the vault is set up or the passphrase changed. The app never stores the
 * passphrase, so this is the only time it can print it; afterwards the paper
 * (or the partners' password manager) is the only copy.
 *
 * Drawn in a hidden, script-free window (backup/platform.ts) and printed or
 * saved as a PDF where the partner chooses; never written anywhere else.
 *
 * Printed from a Mac (P9.74r, M-113), the page's own @page rule also numbers
 * each page in its bottom margin, 'Page 1 of 1' (printToPDF honours the
 * page's CSS, preferCSSPageSize). Anywhere else the HTML is as it was.
 */
import { PRODUCT_NAME } from '@shared/product'

const escape = (s: string): string => s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c] as string)

/** The passphrase in groups of four characters, so it can be read back and typed without losing the place. */
export function passphraseGroups(passphrase: string): string[] {
  const chars = [...passphrase.normalize('NFKC')]
  const groups: string[] = []
  for (let i = 0; i < chars.length; i += 4) groups.push(chars.slice(i, i + 4).join(''))
  return groups
}

/** Names the characters a reader could mistake for others. */
export function lookalikes(passphrase: string): string[] {
  const notes: string[] = []
  const has = (c: string): boolean => passphrase.includes(c)
  if (has(' ')) notes.push('It contains spaces; each is shown as ␣.')
  if (has('0') || has('O') || has('o')) notes.push('0 is the digit zero; O and o are letters.')
  if (has('1') || has('l') || has('I') || has('|')) notes.push('1 is the digit one; l is a small L; I is a capital i.')
  return notes
}

export interface VaultSheetDetails {
  passphrase: string
  firmName: string | null
  printedBy: string
  /** '27 Oct 2026, 10:15' */
  printedAt: string
  keyVersion: number
}

/** The bottom margin's page number, inside the @page rule, on a Mac only; nothing anywhere else. */
const pageNumbers = (platform: NodeJS.Platform): string =>
  platform === 'darwin' ? ` @bottom-center { content: 'Page ' counter(page) ' of ' counter(pages); font: 8.5pt "Segoe UI", "Helvetica Neue", Arial, sans-serif; color: #5a5f6b; }` : ''

/** The sheet as a self-contained A4 page (no scripts, no outside resources). */
export function vaultSheetHtml(d: VaultSheetDetails, platform: NodeJS.Platform = process.platform): string {
  const shown = passphraseGroups(d.passphrase)
    .map((g) => `<span>${escape(g).replace(/ /g, '␣')}</span>`)
    .join('')
  const notes = lookalikes(d.passphrase)
    .map((n) => `<li>${escape(n)}</li>`)
    .join('')
  const firm = d.firmName?.trim() || 'This practice'
  return `<!doctype html>
<html lang="en-GB"><head><meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'">
<title>${escape(PRODUCT_NAME)} vault passphrase</title>
<style>
@page { size: A4; margin: 16mm 17mm 14mm;${pageNumbers(platform)} }
* { box-sizing: border-box; }
html, body { margin: 0; padding: 0; }
body { font-family: "Segoe UI", "Helvetica Neue", Arial, sans-serif; color: #1b1d22; font-size: 10.5pt; line-height: 1.45; }
.top { display: flex; justify-content: space-between; align-items: flex-end; border-bottom: 2px solid #6b1f2e; padding-bottom: 8pt; }
.brand { font-size: 8.5pt; letter-spacing: 0.22em; font-weight: 700; color: #6b1f2e; }
h1 { font-family: Georgia, "Times New Roman", serif; font-size: 22pt; font-weight: 600; margin: 4pt 0 0; letter-spacing: -0.01em; }
.firm { font-size: 13pt; font-weight: 600; text-align: right; max-width: 60%; }
.meta { font-size: 9.5pt; color: #5a5f6b; margin: 8pt 0 0; }
.warn { margin: 12pt 0 10pt; padding: 9pt 11pt; border: 1.5px solid #9b6a00; background: #fbf4e4; border-radius: 6pt; font-size: 10pt; }
.warn b { color: #6b4a00; }
.box { border: 1.5pt solid #1b1d22; border-radius: 6pt; padding: 9mm 6mm; margin: 6mm 0; text-align: center; }
.box span { display: inline-block; font-family: "Cascadia Mono", Consolas, "Courier New", monospace; font-size: 17pt; font-weight: 600; line-height: 1.7; margin: 0 2.5mm; white-space: pre; }
h2 { font-size: 11pt; font-weight: 700; margin: 8mm 0 2mm; }
ol, ul { margin: 0; padding-left: 16pt; }
li { margin: 1.5mm 0; }
.foot { margin-top: 10mm; font-size: 8.5pt; color: #5a5f6b; border-top: 1px solid #d9d4d6; padding-top: 5pt; }
</style></head><body>
<div class="top">
  <div><div class="brand">${escape(PRODUCT_NAME)}</div><h1>Vault passphrase</h1></div>
  <div class="firm">${escape(firm)}</div>
</div>
<p class="meta">Printed ${escape(d.printedAt)} by ${escape(d.printedBy)} · passphrase version ${d.keyVersion}</p>
<div class="warn"><b>Keep this sheet sealed and locked away.</b> This passphrase opens the stored logins, including clients’ government sign-ins. Anyone holding this sheet and a copy of the practice’s database and key can read them. Keep it apart from the encryption key’s recovery sheet.</div>
<div class="box">${shown}</div>
<p>Groups of four are only to make it easier to read: type it without gaps${d.passphrase.includes(' ') ? ', but with the spaces marked ␣' : ''}. Capitals matter.</p>
${notes ? `<ul>${notes}</ul>` : ''}
<h2>Keep it safe</h2>
<ol>
  <li>${escape(PRODUCT_NAME)} does not keep the passphrase anywhere, and it is not in any backup. If this sheet is lost and nobody remembers it, the stored logins can’t be opened again, even after a restore. Clients’ logins would have to be asked for afresh.</li>
  <li>Make sure at least two partners know where the envelope is.</li>
  <li>When the passphrase is changed, destroy this sheet: a new one prints with the new passphrase.</li>
</ol>
<p class="foot">The vault locks itself after 15 minutes without use. Every look at a stored login is recorded in the audit log, with whether the client was present.</p>
</body></html>`
}
