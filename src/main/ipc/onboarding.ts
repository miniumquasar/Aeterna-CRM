/**
 * onboarding.ts — Missing-data observation records (Feature 1)
 * Scans a client against what applies to its type and services, and keeps
 * the gap records in step (see ../onboarding/requirements.ts).
 */
import { ipcMain } from 'electron'
import { getDb } from '../db/schema'
import type { OnboardingScanSummary, OnboardingWorklist } from '@shared/types'
import { scanClient } from '../onboarding/requirements'
import { buildWorklist, scanAll } from '../onboarding/worklist'
import { auditChanges, writeAudit, type Row } from '../access/audit'
import { clientForActor, idArg, refArg, UserFacingError } from '../access/policy'
import { textOrNull } from '../records/common'
import { getCurrentUser, requireRole } from './auth'
import { actor, reply, rows } from './session'

const OBSERVATION_STATUSES = ['missing', 'provided', 'waived'] as const

export function registerOnboardingHandlers(): void {
  // Get all observation records for a client (staff: their own clients)
  ipcMain.handle('onboarding:get-observations', (_e, clientRef: string) =>
    rows('onboarding', [], () => {
      const client = clientForActor(getDb(), refArg(clientRef), actor())
      return getDb().prepare('SELECT * FROM onboarding_observations WHERE client_ref = ? ORDER BY status ASC, label ASC').all(client.ref)
    })
  )

  // Scan client record and seed/refresh observation records
  ipcMain.handle('onboarding:scan', (_e, clientRef: string) => {
    try {
      const client = clientForActor(getDb(), refArg(clientRef), actor())
      return scanClient(getDb(), client.ref)
    } catch (err) {
      return { success: false, created: 0, missing: 0, removed: 0, error: err instanceof UserFacingError ? err.message : 'The scan couldn’t run.' }
    }
  })

  // Practice-wide worklist: every live client still missing something (staff: their own clients)
  ipcMain.handle('onboarding:worklist', (): OnboardingWorklist => {
    const user = getCurrentUser()
    if (!user) return { rows: [], byRequirement: [], totals: { clients: 0, gaps: 0 }, scannedAt: null } // nobody signed in: nothing to show
    return buildWorklist(getDb(), user.role === 'staff' ? { assignedTo: user.name } : {})
  })

  // Re-scan every client. It rewrites everyone's gap records, so partners and managers only.
  ipcMain.handle('onboarding:scan-all', (): { ok: true; data: OnboardingScanSummary } | { ok: false; error: string } => {
    try {
      requireRole(['partner', 'manager'])
      return { ok: true, data: scanAll(getDb()) }
    } catch (err) {
      return { ok: false, error: err instanceof Error ? err.message : String(err) }
    }
  })

  // Update a single observation (mark as waived or provided), with the previous values in the audit log
  ipcMain.handle('onboarding:update-observation', (_e, id: number, status: string, notes?: string) =>
    reply('onboarding', () => {
      const db = getDb()
      const me = actor()
      const rowId = idArg(id, 'onboarding item')
      if (!OBSERVATION_STATUSES.includes(status as (typeof OBSERVATION_STATUSES)[number])) throw new UserFacingError('Unknown status.')
      const before = db.prepare('SELECT * FROM onboarding_observations WHERE id = ?').get(rowId) as Row | undefined
      if (!before) throw new UserFacingError('That item no longer exists.')
      clientForActor(db, before.client_ref as string, me)
      db.transaction(() => {
        db.prepare(`
          UPDATE onboarding_observations
          SET status = ?, notes = ?, resolved_at = CASE WHEN ? != 'missing' THEN datetime('now') ELSE NULL END, updated_at = datetime('now')
          WHERE id = ?
        `).run(status, textOrNull(notes, 'The note'), status, rowId)
        const after = db.prepare('SELECT * FROM onboarding_observations WHERE id = ?').get(rowId) as Row
        const diff = auditChanges('onboarding_observations', before, after, ['client_ref', 'field_name'])
        if (diff) writeAudit(db, me, 'Updated onboarding item', 'onboarding_observations', rowId, diff.before, diff.after)
      })()
      return {}
    })
  )
}
