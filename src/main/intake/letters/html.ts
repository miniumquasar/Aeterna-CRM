/**
 * A proposal or a letter as a self-contained A4 page, drawn by the platform's
 * hidden, script-free window into a PDF, as an invoice is
 * (src/main/records/work/invoice-html.ts). The firm's details come from
 * Settings → Firm details, the words from the practice's own wording, and
 * everything written by a person is escaped. Owned by the intake domain.
 */
import { FEES_MARK, feeTotals, feeWords, letterBlocks, type LetterBlock, type LetterLine } from '@shared/domain/letters'
import { SERVICE_FEE_PER } from '@shared/domain/clients'
import { formatPence } from '@shared/domain/money'

/** The firm at the head of the page. */
export interface Letterhead {
  name: string
  addressLines: string[]
  phone: string | null
  email: string | null
  website: string | null
  companyNumber: string | null
  vatNumber: string | null
}

export interface LetterPage {
  title: string
  /** With its merge fields filled in. */
  body: string
  lines: readonly LetterLine[]
  plusVat: boolean
  firm: Letterhead | null
  /** Who signs for whom, under the place to sign: the client's name. */
  signedBy: string
}

const escape = (s: string): string => s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c] as string)

function feesTable(lines: readonly LetterLine[], plusVat: boolean): string {
  const rows = lines.map((l) => `<tr><td><strong>${escape(l.label)}</strong>${l.about ? `<div class="about">${escape(l.about)}</div>` : ''}</td><td class="n">${escape(feeWords(l))}</td></tr>`).join('\n')
  const totals = feeTotals(lines).map((t) => `<div>${escape(`${formatPence(t.feePence)} ${SERVICE_FEE_PER[t.frequency]}`)}</div>`).join('')
  return `<table>
  <thead><tr><th>Service</th><th class="n">${plusVat ? 'Fee, plus VAT' : 'Fee'}</th></tr></thead>
  <tbody>${rows}</tbody>
  ${lines.length > 1 && totals !== '' ? `<tfoot><tr><td>Together</td><td class="n">${totals}</td></tr></tfoot>` : ''}
</table>`
}

const signature = (signedBy: string): string => `<div class="sign">
  <div class="line"><span>Signed</span></div><div class="line"><span>Name</span></div><div class="line"><span>Date</span></div>
  <div class="for">For ${escape(signedBy)}</div>
</div>`

function blockHtml(block: LetterBlock, page: LetterPage): string {
  if (block.kind === 'heading') return `<h2>${escape(block.text)}</h2>`
  if (block.kind === 'paragraph') return `<p>${block.lines.map(escape).join('<br>')}</p>`
  if (block.kind === 'point') return `<div class="point"><span class="mark">${escape(block.mark)}</span><span>${escape(block.text)}</span></div>`
  return block.kind === 'fees' ? feesTable(page.lines, page.plusVat) : signature(page.signedBy)
}

/** Every part in order. The place to sign stays on the page of what is said just above it, so that nobody signs a page with nothing on it. */
function partsHtml(page: LetterPage): string {
  const parts: string[] = []
  for (const block of letterBlocks(page.body)) {
    const html = blockHtml(block, page)
    const above = block.kind === 'signature' ? parts.pop() : undefined
    parts.push(above === undefined ? html : `<div class="together">${above}\n${html}</div>`)
  }
  return parts.join('\n')
}

/** The page. Its numbers are drawn by the printer's own rule (`@page`), so a long letter has one on each. */
export function letterHtml(page: LetterPage): string {
  const { firm } = page
  const contact = [...(firm?.addressLines ?? []), ...[firm?.phone, firm?.email, firm?.website].filter((v): v is string => !!v)]
  const foot = [firm?.name, firm?.companyNumber ? `Company number ${firm.companyNumber}` : null, firm?.vatNumber ? `VAT number ${firm.vatNumber}` : null].filter((v): v is string => !!v).join(' · ')
  // In a CSS string: a quote, a backslash and a line break are written as their codes, and so is what would end the style.
  const inCss = (s: string): string => s.replace(/[\\"\n\r<]/g, (c) => `\\${c.charCodeAt(0).toString(16)} `)
  return `<!doctype html>
<html lang="en-GB"><head><meta charset="utf-8">
<title>${escape(page.title)}</title>
<style>
@page { size: A4; margin: 20mm 20mm 22mm;
  @bottom-left { content: "${inCss(foot)}"; font: 8.5pt "Segoe UI", "Helvetica Neue", Arial, sans-serif; color: #6b6b74; }
  @bottom-right { content: "Page " counter(page) " of " counter(pages); font: 8.5pt "Segoe UI", "Helvetica Neue", Arial, sans-serif; color: #6b6b74; } }
html, body { margin: 0; padding: 0; }
body { font: 11pt/1.5 "Segoe UI", "Helvetica Neue", Arial, sans-serif; color: #1b1b1f; }
.head { padding-bottom: 12px; border-bottom: 2px solid #1b1b1f; margin-bottom: 26px; display: flex; justify-content: space-between; gap: 24px; align-items: flex-start; }
.head .name { font-size: 17pt; font-weight: 700; letter-spacing: -0.01em; }
.head .addr { color: #4a4a52; font-size: 9.5pt; line-height: 1.4; text-align: right; white-space: pre-line; }
h1 { font-size: 16pt; line-height: 1.25; margin: 0 0 18px; }
h2 { font-size: 12pt; line-height: 1.3; margin: 20px 0 6px; break-after: avoid; }
p { margin: 0 0 11px; overflow-wrap: anywhere; orphans: 2; widows: 2; }
.point { display: flex; gap: 10px; margin: 0 0 6px 4px; }
.point .mark { min-width: 24px; flex: none; }
table { width: 100%; border-collapse: collapse; margin: 6px 0 16px; }
th { text-align: left; font-size: 9pt; color: #6b6b74; padding: 0 8px 6px 0; border-bottom: 1px solid #c9c9d0; }
td { padding: 8px 8px 8px 0; border-bottom: 1px solid #e6e6ea; vertical-align: top; }
tr { break-inside: avoid; }
th.n, td.n { text-align: right; white-space: nowrap; font-variant-numeric: tabular-nums; padding-right: 0; }
.about { color: #4a4a52; font-size: 10pt; white-space: pre-line; }
tfoot { display: table-row-group; }
tfoot td { border-bottom: 0; border-top: 2px solid #1b1b1f; font-weight: 700; }
.together { break-inside: avoid; }
.sign { margin-top: 26px; break-inside: avoid; }
.sign .line { border-bottom: 1px solid #1b1b1f; height: 38px; width: 68%; display: flex; align-items: flex-end; }
.sign .line span { font-size: 9pt; color: #6b6b74; padding-bottom: 3px; }
.sign .for { margin-top: 8px; color: #4a4a52; }
</style></head>
<body>
<div class="head"><div class="name">${escape(firm?.name ?? '')}</div><div class="addr">${escape(contact.join('\n'))}</div></div>
<h1>${escape(page.title)}</h1>
${partsHtml(page)}
</body></html>`
}

/** Whether a letter's text has the table of its services. */
export const showsFees = (body: string): boolean => body.includes(FEES_MARK)
