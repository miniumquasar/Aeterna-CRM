/**
 * Copying a table (P9.74s, M-106). Today a table is copied as tab-separated
 * text with its headings as the first line, which a spreadsheet splits into
 * cells but Mail and Pages paste as one run of text. On a Mac copyTable also
 * puts a real <table> on the clipboard beside that text, so Mail, Pages and
 * Numbers paste it as a table; the text is the same, byte for byte.
 *
 * The table is built with textContent, never from markup, so nothing in a
 * cell is read as HTML. It goes through navigator.clipboard.write, a
 * sanitized write (Chromium cleans the HTML again), which the main process's
 * permission handler allows (clipboard-sanitized-write, src/main/index.ts).
 * If the Mac's write fails, the text alone is copied as today.
 *
 * Off a Mac it is exactly today's copy: copyText(tsv, what), and no
 * ClipboardItem is built.
 *
 *   void copyTable(pageAsTsv(p), pageAsCells(p), 'This page')
 */
import { isMac } from '@renderer/lib/platform'
import { toast } from '@renderer/stores/toast'
import { copyText } from '@renderer/screens/clients/kit/useClientKitUi'

/** The rows as an HTML table: the first row as headings, the rest as cells, every value set as text. */
export function tableHtml(rows: readonly (readonly string[])[]): string {
  const table = document.createElement('table')
  const [head, ...body] = rows
  const line = (cells: readonly string[], tag: 'th' | 'td'): HTMLTableRowElement => {
    const tr = document.createElement('tr')
    for (const value of cells) {
      const cell = document.createElement(tag)
      cell.textContent = value
      tr.append(cell)
    }
    return tr
  }
  if (head) table.createTHead().append(line(head, 'th'))
  const tbody = table.createTBody()
  for (const cells of body) tbody.append(line(cells, 'td'))
  return table.outerHTML
}

/**
 * Copies a table, saying so: `tsv` is the text copied today (headings first,
 * tab-separated) and `rows` the same cells, headings first, for the Mac's
 * HTML table. Resolves true when something was copied.
 */
export async function copyTable(tsv: string, rows: readonly (readonly string[])[], what: string): Promise<boolean> {
  if (!isMac()) return copyText(tsv, what)
  try {
    const item = new ClipboardItem({
      'text/plain': new Blob([tsv], { type: 'text/plain' }),
      'text/html': new Blob([tableHtml(rows)], { type: 'text/html' })
    })
    await navigator.clipboard.write([item])
  } catch {
    return copyText(tsv, what)
  }
  toast.success(`${what} copied`)
  return true
}
