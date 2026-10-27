import { describe, expect, it } from 'vitest'
import { formatMinutes, invoiceNumber, invoiceStanding, isOpenTaskStatus, parseMinutes, prefixProblem, taskDueWords, taskGroup, vatRateShort } from '@shared/contracts/work'

describe('tasks', () => {
  it('groups tasks by when they are due', () => {
    const today = '2026-10-27'
    expect(taskGroup(null, today)).toBe('none')
    expect(taskGroup('2026-10-26', today)).toBe('overdue')
    expect(taskGroup('2026-10-27', today)).toBe('today')
    expect(taskGroup('2026-11-03', today)).toBe('week')
    expect(taskGroup('2026-11-04', today)).toBe('later')
  })

  it('says how far off a task is', () => {
    const today = '2026-10-27'
    expect(taskDueWords(null, today)).toBe('No date')
    expect(taskDueWords('2026-10-26', today)).toBe('1 day overdue')
    expect(taskDueWords('2026-10-20', today)).toBe('7 days overdue')
    expect(taskDueWords('2026-10-27', today)).toBe('Due today')
    expect(taskDueWords('2026-10-28', today)).toBe('Due tomorrow')
    expect(taskDueWords('2026-10-31', today)).toBe('In 4 days')
  })

  it('knows cancelled is never open', () => {
    expect(isOpenTaskStatus('open')).toBe(true)
    expect(isOpenTaskStatus('in_progress')).toBe(true)
    expect(isOpenTaskStatus('done')).toBe(false)
    expect(isOpenTaskStatus('cancelled')).toBe(false)
  })
})

describe('time', () => {
  it('reads time as people type it', () => {
    expect(parseMinutes('1:30')).toBe(90)
    expect(parseMinutes('0:45')).toBe(45)
    expect(parseMinutes('1h 30m')).toBe(90)
    expect(parseMinutes('1h30')).toBe(null)
    expect(parseMinutes('2h')).toBe(120)
    expect(parseMinutes('90m')).toBe(90)
    expect(parseMinutes('90 mins')).toBe(90)
    expect(parseMinutes('1.5')).toBe(90)
    expect(parseMinutes('1.5h')).toBe(90)
    expect(parseMinutes('45')).toBe(45)
    expect(parseMinutes('3')).toBe(180)
    expect(parseMinutes('0.25')).toBe(15)
    expect(parseMinutes('')).toBe(null)
    expect(parseMinutes('soon')).toBe(null)
    expect(parseMinutes('1:75')).toBe(null)
  })

  it('shows minutes as hours and minutes', () => {
    expect(formatMinutes(90)).toBe('1h 30m')
    expect(formatMinutes(45)).toBe('45m')
    expect(formatMinutes(120)).toBe('2h')
    expect(formatMinutes(0)).toBe('0m')
    expect(formatMinutes(null)).toBe('—')
  })
})

describe('invoices', () => {
  const today = '2026-10-27'
  it('stands by what is still owed, with paid counting as settled', () => {
    const base = { kind: 'invoice' as const, status: 'open' as const, dueDate: '2026-11-10', grossPence: 10000 }
    expect(invoiceStanding({ ...base, owedPence: 10000 }, today)).toBe('open')
    expect(invoiceStanding({ ...base, owedPence: 4000 }, today)).toBe('part_paid')
    expect(invoiceStanding({ ...base, owedPence: 0 }, today)).toBe('paid')
    expect(invoiceStanding({ ...base, dueDate: '2026-10-20', owedPence: 4000 }, today)).toBe('overdue')
    expect(invoiceStanding({ ...base, dueDate: '2026-10-27', owedPence: 4000 }, today)).toBe('part_paid')
    expect(invoiceStanding({ ...base, status: 'paid', owedPence: 10000 }, today)).toBe('paid')
    expect(invoiceStanding({ ...base, status: 'draft', owedPence: 0 }, today)).toBe('draft')
    expect(invoiceStanding({ ...base, status: 'cancelled', owedPence: 0 }, today)).toBe('cancelled')
    expect(invoiceStanding({ ...base, kind: 'credit_note', owedPence: 0 }, today)).toBe('credit')
  })

  it('numbers invoices with at least four digits, and checks prefixes', () => {
    expect(invoiceNumber('INV-', 12)).toBe('INV-0012')
    expect(invoiceNumber('INV-', 12345)).toBe('INV-12345')
    expect(prefixProblem('INV-')).toBeNull()
    expect(prefixProblem('2026/')).toBeNull()
    expect(prefixProblem('')).toMatch(/Enter a prefix/)
    expect(prefixProblem('-INV')).toMatch(/letters and digits/)
    expect(prefixProblem('A'.repeat(13))).toMatch(/at most 12/)
    expect(vatRateShort('standard')).toBe('20%')
    expect(vatRateShort('zero')).toBe('0%')
    expect(vatRateShort('exempt')).toBe('Exempt')
  })
})
