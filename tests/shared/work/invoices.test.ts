import { describe, expect, it } from 'vitest'
import { BILLING_LIMITS } from '@shared/contracts/work'
import { MAX_INVOICE_LINES, dueDateProblem, lineAmountProblem, lineCountProblem, lineDescriptionProblem, validateInvoiceInput } from '@shared/domain/invoices'

const line = (description: string | null, netPence: number | null): { description: string | null; netPence: number | null } => ({ description, netPence })

describe('the shared invoice rules', () => {
  it('refuses a due date before the invoice date, in the sentence main has always used', () => {
    expect(dueDateProblem('2026-10-08', '2026-10-07')).toEqual({ field: 'dueDate', message: 'The due date can’t be before the invoice date.' })
    expect(dueDateProblem('2026-10-08', '2026-10-08')).toBeNull()
    expect(dueDateProblem('2026-10-08', '2026-11-07')).toBeNull()
    // Either date unknown: nothing to compare.
    expect(dueDateProblem(null, '2026-10-07')).toBeNull()
    expect(dueDateProblem('2026-10-08', null)).toBeNull()
    expect(dueDateProblem(undefined, undefined)).toBeNull()
  })

  it('allows 200 lines and no more', () => {
    expect(MAX_INVOICE_LINES).toBe(200)
    expect(lineCountProblem(200)).toBeNull()
    expect(lineCountProblem(201)).toEqual({ field: 'lines', message: 'An invoice can have at most 200 lines.' })
  })

  it('wants every line to say what it is for, within the limit, and names the line from 1', () => {
    expect(lineDescriptionProblem(0, 'Accounts')).toBeNull()
    expect(lineDescriptionProblem(0, '')).toEqual({ field: 'lines.0.description', message: 'Enter line 1’s description.' })
    expect(lineDescriptionProblem(2, '   ')).toEqual({ field: 'lines.2.description', message: 'Enter line 3’s description.' })
    expect(lineDescriptionProblem(1, null)).toEqual({ field: 'lines.1.description', message: 'Enter line 2’s description.' })
    expect(lineDescriptionProblem(0, 'x'.repeat(BILLING_LIMITS.description))).toBeNull()
    // Spaces round the words don't count towards the limit.
    expect(lineDescriptionProblem(0, ` ${'x'.repeat(BILLING_LIMITS.description)} `)).toBeNull()
    expect(lineDescriptionProblem(0, 'x'.repeat(BILLING_LIMITS.description + 1))).toEqual({ field: 'lines.0.description', message: 'Line 1’s description can be at most 500 characters.' })
  })

  it('wants every line to have an amount, and takes zero as one', () => {
    expect(lineAmountProblem(0, 0)).toBeNull()
    expect(lineAmountProblem(0, 12345)).toBeNull()
    expect(lineAmountProblem(0, null)).toEqual({ field: 'lines.0.netPence', message: 'Enter line 1’s amount.' })
    expect(lineAmountProblem(4, undefined)).toEqual({ field: 'lines.4.netPence', message: 'Enter line 5’s amount.' })
  })

  it('lists every problem, in the order main finds them', () => {
    expect(validateInvoiceInput({})).toEqual([])
    expect(validateInvoiceInput({ invoiceDate: '2026-10-08', dueDate: '2026-11-07', lines: [line('Accounts', 50000), line('Payroll', 0)] })).toEqual([])
    expect(validateInvoiceInput({ invoiceDate: '2026-10-08', dueDate: '2026-10-01', lines: [line('Accounts', 50000), line('', null), line('Payroll', null)] })).toEqual([
      { field: 'dueDate', message: 'The due date can’t be before the invoice date.' },
      { field: 'lines.1.description', message: 'Enter line 2’s description.' },
      { field: 'lines.1.netPence', message: 'Enter line 2’s amount.' },
      { field: 'lines.2.netPence', message: 'Enter line 3’s amount.' }
    ])
    const many = Array.from({ length: 201 }, () => line('Work', 100))
    expect(validateInvoiceInput({ lines: many })).toEqual([{ field: 'lines', message: 'An invoice can have at most 200 lines.' }])
  })
})
