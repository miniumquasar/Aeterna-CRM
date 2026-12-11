/**
 * The printed invoice (or credit note) as a self-contained A4 page, drawn
 * by the platform's hidden window into a PDF or the printer. The firm's
 * details come from Settings → Firm details, and the licence holder's name
 * is printed in the footer (the licence policy: a shared key is visible).
 * Owned by the work domain.
 *
 * Printed from a Mac (P9.74q, M-113), the page's own @page rule also numbers
 * each page in its bottom margin, 'Page 2 of 3' (printToPDF honours the
 * page's CSS, preferCSSPageSize). Anywhere else the HTML is as it was.
 */
import type { InvoiceDetail } from '@shared/contracts/work'
import { INVOICE_KIND_LABELS, vatRateShort } from '@shared/domain/work'
import { formatCivilDate, formatInstant } from '@shared/domain/dates'
import { formatPence } from '@shared/domain/money'
import { PRODUCT_NAME } from '@shared/product'

const escape = (s: string): string => s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c] as string)

const money = (pence: number): string => escape(formatPence(pence))

/** The bottom margin's page number, inside the @page rule, on a Mac only; nothing anywhere else. */
const pageNumbers = (platform: NodeJS.Platform): string =>
  platform === 'darwin' ? ` @bottom-center { content: 'Page ' counter(page) ' of ' counter(pages); font: 8.5pt "Segoe UI", "Helvetica Neue", Arial, sans-serif; color: #6b6b74; }` : ''

export function invoiceHtml(d: InvoiceDetail, printedAt: Date, platform: NodeJS.Platform = process.platform): string {
  const kind = INVOICE_KIND_LABELS[d.kind]
  const title = d.number ? `${kind} ${d.number}` : `Draft ${kind.toLowerCase()}`
  const paid = d.kind === 'invoice' && d.status !== 'draft' ? d.grossPence - d.owedPence : 0
  const firm = d.firm
  const lines = d.lines
    .map(
      (l) => `<tr>
  <td>${escape(l.description)}</td>
  <td class="n">${money(l.netPence)}</td>
  <td class="n">${escape(vatRateShort(l.vatRate))}</td>
  <td class="n">${money(l.vatPence)}</td>
  <td class="n">${money(l.grossPence)}</td>
</tr>`
    )
    .join('\n')
  const facts: Array<[string, string]> = [
    [d.kind === 'credit_note' ? 'Credit note date' : 'Invoice date', d.invoiceDate ? formatCivilDate(d.invoiceDate, 'long') : 'Not yet issued'],
    ...(d.kind === 'invoice' ? ([['Due', d.dueDate ? formatCivilDate(d.dueDate, 'long') : '—']] as Array<[string, string]>) : []),
    ...(d.creditsInvoice?.number ? ([['Against invoice', d.creditsInvoice.number]] as Array<[string, string]>) : []),
    ...(d.reference ? ([['Your reference', d.reference]] as Array<[string, string]>) : []),
    ['Client code', d.client.code]
  ]
  const footerParts = [firm ? firm.name : null, firm?.companyNumber ? `Company number ${firm.companyNumber}` : null, firm?.vatNumber ? `VAT number ${firm.vatNumber}` : null].filter(Boolean) as string[]
  return `<!doctype html>
<html lang="en-GB"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width">
<title>${escape(title)}</title>
<style>
@page { size: A4; margin: 18mm 16mm 20mm;${pageNumbers(platform)} }
html, body { margin: 0; padding: 0; }
body { font: 11pt/1.45 "Segoe UI", "Helvetica Neue", Arial, sans-serif; color: #1b1b1f; }
.sheet { position: relative; }
.head { display: flex; justify-content: space-between; align-items: flex-start; gap: 24px; padding-bottom: 14px; border-bottom: 2px solid #1b1b1f; }
.firm { max-width: 55%; }
.firm .name { font-size: 17pt; font-weight: 700; letter-spacing: -0.01em; }
.firm .addr { margin-top: 4px; color: #4a4a52; white-space: pre-line; }
.title { text-align: right; }
.title h1 { margin: 0; font-size: 22pt; font-weight: 700; letter-spacing: -0.015em; }
.title .num { font-size: 13pt; color: #4a4a52; margin-top: 2px; }
.draft { display: inline-block; margin-top: 8px; padding: 3px 10px; border: 1.5px solid #9a2b2b; color: #9a2b2b; border-radius: 999px; font-size: 9.5pt; font-weight: 700; letter-spacing: 0.08em; text-transform: uppercase; }
.meta { display: flex; justify-content: space-between; gap: 24px; margin-top: 20px; }
.to { max-width: 50%; }
.lbl { font-size: 8.5pt; text-transform: uppercase; letter-spacing: 0.12em; color: #6b6b74; margin-bottom: 3px; }
.to .who { font-weight: 600; font-size: 12pt; }
.to .addr { color: #4a4a52; white-space: pre-line; }
dl { display: grid; grid-template-columns: auto auto; gap: 3px 16px; margin: 0; text-align: right; }
dt { color: #6b6b74; }
dd { margin: 0; font-weight: 600; font-variant-numeric: tabular-nums; }
table { width: 100%; border-collapse: collapse; margin-top: 26px; }
th { text-align: left; font-size: 8.5pt; text-transform: uppercase; letter-spacing: 0.1em; color: #6b6b74; padding: 0 8px 8px 0; border-bottom: 1px solid #c9c9d0; }
td { padding: 8px 8px 8px 0; border-bottom: 1px solid #e6e6ea; vertical-align: top; }
th.n, td.n { text-align: right; white-space: nowrap; font-variant-numeric: tabular-nums; }
.totals { margin: 16px 0 0 auto; width: 46%; }
.totals div { display: flex; justify-content: space-between; padding: 5px 0; font-variant-numeric: tabular-nums; }
.totals .grand { border-top: 2px solid #1b1b1f; margin-top: 4px; padding-top: 8px; font-size: 13pt; font-weight: 700; }
.totals .owed { color: #9a2b2b; font-weight: 700; }
.notes { margin-top: 24px; white-space: pre-line; color: #4a4a52; }
.foot { position: fixed; bottom: 0; left: 0; right: 0; font-size: 8.5pt; color: #6b6b74; border-top: 1px solid #e6e6ea; padding-top: 6px; display: flex; justify-content: space-between; gap: 16px; }
</style></head>
<body><div class="sheet">
<div class="head">
  <div class="firm">
    <div class="name">${escape(firm?.name ?? '')}</div>
    <div class="addr">${escape([...(firm?.addressLines ?? []), ...[firm?.phone, firm?.email, firm?.website].filter(Boolean)].join('\n'))}</div>
  </div>
  <div class="title">
    <h1>${escape(kind)}</h1>
    <div class="num">${d.number ? escape(d.number) : 'Not yet issued'}</div>
    ${d.status === 'draft' ? '<span class="draft">Draft</span>' : d.status === 'cancelled' ? '<span class="draft">Cancelled</span>' : ''}
  </div>
</div>
<div class="meta">
  <div class="to">
    <div class="lbl">To</div>
    <div class="who">${escape(d.client.name)}</div>
    <div class="addr">${escape(d.clientAddressLines.join('\n'))}</div>
  </div>
  <dl>${facts.map(([k, v]) => `<dt>${escape(k)}</dt><dd>${escape(v)}</dd>`).join('')}</dl>
</div>
<table>
  <thead><tr><th>Description</th><th class="n">Net</th><th class="n">VAT rate</th><th class="n">VAT</th><th class="n">Total</th></tr></thead>
  <tbody>${lines || '<tr><td colspan="5">No lines yet.</td></tr>'}</tbody>
</table>
<div class="totals">
  <div><span>Net</span><span>${money(d.netPence)}</span></div>
  <div><span>VAT</span><span>${money(d.vatPence)}</span></div>
  <div class="grand"><span>${d.kind === 'credit_note' ? 'Total credited' : 'Total'}</span><span>${money(d.grossPence)}</span></div>
  ${d.kind === 'invoice' && d.status !== 'draft' && paid > 0 ? `<div><span>Received</span><span>${money(paid)}</span></div><div class="owed"><span>Balance due</span><span>${money(d.owedPence)}</span></div>` : ''}
</div>
${d.notes ? `<div class="notes">${escape(d.notes)}</div>` : ''}
<div class="foot">
  <span>${escape(footerParts.join(' · '))}</span>
  <span>${escape(`${PRODUCT_NAME}${d.licenceHolder ? ` · Licensed to ${d.licenceHolder}` : ''} · ${formatInstant(printedAt)}`)}</span>
</div>
</div></body></html>`
}
