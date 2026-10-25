/**
 * registers.ts — the practice registers worked on from the Client file:
 * contacts, deadlines and the issues found in the data; PAYE schemes, workplace
 * pensions, the Self Assessment registration and sources of income, links
 * between clients and other names. Every reply is { ok, data } or { ok: false,
 * error }; the rules (staff see their own clients', every change audited in the
 * same transaction) live in ../records/registers.ts and
 * ../records/client-registers.ts.
 */
import { ipcMain } from 'electron'
import { getDb } from '../db/schema'
import {
  completeDeadline, deleteContact, listAliases, listContacts, listIncomeSources, listIssues, listPayrollSchemes, listPensionSchemes, listPeriods,
  listRelationships, lookups, saRegistration, saveContact, savePeriod, setIssueStatus
} from '../records/registers'
import {
  deleteAlias, deleteIncomeSource, deletePayrollScheme, deletePayrollYear, deletePensionScheme, deleteRelationship, deleteSaRegistration, saveAlias,
  saveIncomeSource, savePayrollScheme, savePayrollYear, savePensionScheme, saveRelationship, saveSaRegistration
} from '../records/client-registers'
import { actor, result } from './session'
import { checkNotificationsSoon } from '../services/notifier'

/** A handler that changes something and replies with nothing. */
const done = (fn: () => void) => (): null => {
  fn()
  return null
}

export function registerRegisterHandlers(): void {
  ipcMain.handle('registers:contacts', (_e, ref: unknown) => result('registers', () => listContacts(getDb(), actor(), ref)))
  ipcMain.handle('registers:save-contact', (_e, input: unknown) => result('registers', () => saveContact(getDb(), actor(), input)))
  ipcMain.handle('registers:delete-contact', (_e, id: unknown) =>
    result('registers', () => {
      deleteContact(getDb(), actor(), id)
      return null
    })
  )

  ipcMain.handle('registers:periods', (_e, ref: unknown, includeArchived?: unknown) =>
    result('registers', () => listPeriods(getDb(), actor(), ref, includeArchived === true)))
  ipcMain.handle('registers:save-period', (_e, input: unknown) =>
    result('registers', () => {
      const saved = savePeriod(getDb(), actor(), input)
      checkNotificationsSoon()
      return saved
    })
  )
  ipcMain.handle('deadlines:complete', (_e, input: unknown) =>
    result('deadlines', () => {
      completeDeadline(getDb(), actor(), input)
      checkNotificationsSoon()
      return null
    })
  )

  ipcMain.handle('registers:payroll', (_e, ref: unknown) => result('registers', () => listPayrollSchemes(getDb(), actor(), ref)))
  ipcMain.handle('registers:pensions', (_e, ref: unknown) => result('registers', () => listPensionSchemes(getDb(), actor(), ref)))
  ipcMain.handle('registers:sa', (_e, ref: unknown) => result('registers', () => saRegistration(getDb(), actor(), ref)))
  ipcMain.handle('registers:income', (_e, ref: unknown) => result('registers', () => listIncomeSources(getDb(), actor(), ref)))
  ipcMain.handle('registers:relationships', (_e, ref: unknown) => result('registers', () => listRelationships(getDb(), actor(), ref)))
  ipcMain.handle('registers:aliases', (_e, ref: unknown) => result('registers', () => listAliases(getDb(), actor(), ref)))

  // Changed from the Client file (Level 4F).
  ipcMain.handle('registers:save-payroll', (_e, input: unknown) => result('registers', () => savePayrollScheme(getDb(), actor(), input)))
  ipcMain.handle('registers:delete-payroll', (_e, id: unknown) => result('registers', done(() => deletePayrollScheme(getDb(), actor(), id))))
  ipcMain.handle('registers:save-payroll-year', (_e, input: unknown) => result('registers', () => savePayrollYear(getDb(), actor(), input)))
  ipcMain.handle('registers:delete-payroll-year', (_e, id: unknown) => result('registers', done(() => deletePayrollYear(getDb(), actor(), id))))
  // A pension's duties start date moves its re-declaration deadlines, so notifications are checked again.
  ipcMain.handle('registers:save-pension', (_e, input: unknown) =>
    result('registers', () => {
      const saved = savePensionScheme(getDb(), actor(), input)
      checkNotificationsSoon()
      return saved
    })
  )
  ipcMain.handle('registers:delete-pension', (_e, id: unknown) =>
    result('registers', () => {
      const removed = deletePensionScheme(getDb(), actor(), id)
      checkNotificationsSoon()
      return removed
    })
  )
  ipcMain.handle('registers:save-sa', (_e, input: unknown) => result('registers', () => saveSaRegistration(getDb(), actor(), input)))
  ipcMain.handle('registers:delete-sa', (_e, id: unknown) => result('registers', done(() => deleteSaRegistration(getDb(), actor(), id))))
  ipcMain.handle('registers:save-income', (_e, input: unknown) => result('registers', () => saveIncomeSource(getDb(), actor(), input)))
  ipcMain.handle('registers:delete-income', (_e, id: unknown) => result('registers', done(() => deleteIncomeSource(getDb(), actor(), id))))
  ipcMain.handle('registers:save-relationship', (_e, input: unknown) => result('registers', () => saveRelationship(getDb(), actor(), input)))
  ipcMain.handle('registers:delete-relationship', (_e, id: unknown, clientRef: unknown) =>
    result('registers', done(() => deleteRelationship(getDb(), actor(), id, clientRef)))
  )
  ipcMain.handle('registers:save-alias', (_e, input: unknown) => result('registers', () => saveAlias(getDb(), actor(), input)))
  ipcMain.handle('registers:delete-alias', (_e, id: unknown) => result('registers', done(() => deleteAlias(getDb(), actor(), id))))

  ipcMain.handle('registers:issues', (_e, query?: unknown) => result('registers', () => listIssues(getDb(), actor(), query)))
  ipcMain.handle('registers:update-issue-status', (_e, id: unknown, status: unknown) =>
    result('registers', () => setIssueStatus(getDb(), actor(), id, status)))

  ipcMain.handle('registers:lookups', (_e, listKey: unknown) =>
    result('registers', () => {
      actor()
      return lookups(getDb(), listKey)
    })
  )
}
