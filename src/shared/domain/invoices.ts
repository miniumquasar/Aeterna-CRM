/**
 * The rules an invoice's or credit note's values must keep, in one place for
 * both processes: main checks them before it saves or issues a draft
 * (src/main/records/work/invoices.ts), and the invoice editor checks them
 * before it sends anything, so the two give the same sentence for the same
 * mistake. Each check returns a problem naming the field it is about, as the
 * main process reports it, or null. Owned by the work domain.
 *
 *   validateInvoiceInput({ invoiceDate, dueDate, lines })   every problem, in the order main finds them
 *   dueDateProblem(invoiceDate, dueDate)                    a due date before the invoice date
 *   lineCountProblem(count)                                 more lines than an invoice can have
 *   lineDescriptionProblem(index, description)              a line with nothing, or too much, said for it
 *   lineAmountProblem(index, netPence)                      a line with no amount before VAT
 *
 * Checks of what was sent (text that isn't text, an amount that isn't one)
 * stay in main's input helpers: a screen never sends those.
 */
import { BILLING_LIMITS } from '../contracts/work'

/** One thing wrong with an invoice's values: the field it is about ('dueDate', 'lines', 'lines.0.netPence') and the sentence to show. */
export interface InvoiceProblem {
  field: string
  message: string
}

/** The most lines an invoice or credit note can have. */
export const MAX_INVOICE_LINES = 200

/** The values the rules look at; any left out are not checked. */
export interface InvoiceValuesToCheck {
  invoiceDate?: string | null
  dueDate?: string | null
  lines?: readonly { description: string | null; netPence: number | null }[]
}

/** A due date before the invoice date, when both are known. */
export function dueDateProblem(invoiceDate: string | null | undefined, dueDate: string | null | undefined): InvoiceProblem | null {
  if (invoiceDate && dueDate && dueDate < invoiceDate) return { field: 'dueDate', message: 'The due date can’t be before the invoice date.' }
  return null
}

/** More lines than an invoice can have. */
export function lineCountProblem(count: number): InvoiceProblem | null {
  if (count > MAX_INVOICE_LINES) return { field: 'lines', message: `An invoice can have at most ${MAX_INVOICE_LINES} lines.` }
  return null
}

/** The line at `index` (from 0) with no description, or a longer one than a line can hold. */
export function lineDescriptionProblem(index: number, description: string | null | undefined): InvoiceProblem | null {
  const field = `lines.${index}.description`
  const text = (description ?? '').trim()
  if (text === '') return { field, message: `Enter line ${index + 1}’s description.` }
  const max = BILLING_LIMITS.description
  if (text.length > max) return { field, message: `Line ${index + 1}’s description can be at most ${max.toLocaleString('en-GB')} characters.` }
  return null
}

/** The line at `index` (from 0) with no amount before VAT. */
export function lineAmountProblem(index: number, netPence: number | null | undefined): InvoiceProblem | null {
  if (netPence === null || netPence === undefined) return { field: `lines.${index}.netPence`, message: `Enter line ${index + 1}’s amount.` }
  return null
}

/** Every problem with the values given, in the order main finds them: the dates, the number of lines, then each line's description and amount. */
export function validateInvoiceInput(values: InvoiceValuesToCheck): InvoiceProblem[] {
  const problems: (InvoiceProblem | null)[] = [dueDateProblem(values.invoiceDate, values.dueDate)]
  if (values.lines) {
    problems.push(lineCountProblem(values.lines.length))
    values.lines.forEach((l, i) => problems.push(lineDescriptionProblem(i, l.description), lineAmountProblem(i, l.netPence)))
  }
  return problems.filter((p): p is InvoiceProblem => p !== null)
}
