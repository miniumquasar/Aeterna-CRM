/**
 * companies.ts — searching Companies House, a company's profile, and bringing
 * one client up to date from it. Checking every client company is the daily
 * check (../services/ch-watch.ts), started from Activity or the Companies
 * House screen through pulse:sync-companies-house.
 */
import { ipcMain } from 'electron'
import { getDb } from '../db/schema'
import { searchCompanies, getCompanyProfile, getCHClient } from '../services/companies-house'
import { clientById, UserFacingError } from '../access/policy'
import { applyCompanyDetails } from '../records/ch-watch'
import { companiesChanged } from '../services/ch-watch'
import { checkNotificationsSoon } from '../services/notifier'
import { actor } from './session'

export function registerCompanyHandlers(): void {
  ipcMain.handle('ch:search', async (_e, query: string) => {
    try {
      const items = await searchCompanies(query)
      return { success: true, items }
    } catch (err) {
      return { success: false, error: String(err) }
    }
  })

  ipcMain.handle('ch:get-profile', async (_e, companyNumber: string) => {
    try {
      // Check cache first (5 min TTL)
      const db = getDb()
      const cached = db.prepare(
        "SELECT raw_json, fetched_at FROM companies_house_cache WHERE company_number = ? AND fetched_at > datetime('now', '-5 minutes')"
      ).get(companyNumber) as { raw_json: string; fetched_at: string } | undefined

      if (cached) return { success: true, company: JSON.parse(cached.raw_json) }

      const company = await getCompanyProfile(companyNumber)
      db.prepare('INSERT OR REPLACE INTO companies_house_cache (company_number, raw_json) VALUES (?, ?)').run(
        companyNumber, JSON.stringify(company)
      )
      return { success: true, company }
    } catch (err) {
      return { success: false, error: String(err) }
    }
  })

  ipcMain.handle('ch:sync-client', async (_e, clientId: number, companyNumber: string) => {
    try {
      const me = actor()
      const client = clientById(getDb(), clientId, me) // staff: their own clients only
      if (!client) return { success: false, error: 'That client no longer exists.' }
      const company = await getCompanyProfile(companyNumber)
      const db = getDb()
      const changed = db.transaction(() =>
        applyCompanyDetails(db, me, client.id, {
          reg_no: company.company_number ?? null,
          inc_date: company.date_of_creation ?? null,
          accounts_due: company.accounts?.next_due || null,
          conf_stmt_due: company.confirmation_statement?.next_due || null
        })
      )()
      if (changed) {
        // A new company number is watched from now on; new due dates may bring notifications.
        companiesChanged()
        checkNotificationsSoon()
      }
      return { success: true }
    } catch (err) {
      return { success: false, error: err instanceof UserFacingError ? err.message : String(err) }
    }
  })

  ipcMain.handle('ch:test', async () => {
    try {
      getCHClient() // throws if not configured
      return { success: true }
    } catch (err) {
      return { success: false, error: String(err) }
    }
  })
}
