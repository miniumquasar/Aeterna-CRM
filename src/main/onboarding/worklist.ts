/**
 * Practice-wide onboarding gaps: one list of every live client still missing
 * something, so the team can work through it instead of opening clients one
 * at a time.
 */
import type { Database } from 'better-sqlite3-multiple-ciphers'
import type { OnboardingScanSummary, OnboardingWorklist, OnboardingWorklistRow } from '@shared/types'
import { scanClient } from './requirements'
import { currentClientSql } from '../records/current'

/** Re-scans every client (former and dissolved ones too, which clears their gaps) in one transaction. */
export function scanAll(db: Database): OnboardingScanSummary {
  const started = Date.now()
  const refs = (db.prepare("SELECT ref FROM clients WHERE ref IS NOT NULL AND ref <> ''").all() as Array<{ ref: string }>).map((r) => r.ref)
  let removed = 0
  db.transaction(() => {
    for (const ref of refs) removed += scanClient(db, ref).removed
  })()
  const gaps = (db.prepare("SELECT count(*) AS n FROM onboarding_observations WHERE status = 'missing'").get() as { n: number }).n
  return { clients: refs.length, gaps, removed, ms: Date.now() - started }
}

/** Clients the practice acts for now: no-longer clients need nothing on file. */
const LIVE = currentClientSql('c')

export function buildWorklist(db: Database, opts: { assignedTo?: string } = {}): OnboardingWorklist {
  const scoped = opts.assignedTo !== undefined
  const lines = db.prepare(`
    SELECT c.id AS clientId, c.ref AS clientRef, c.client_name AS clientName, c.client_category AS category,
           c.status AS status, c.assigned_to AS assignedTo, o.id AS observationId, o.field_name AS field, o.label AS label
      FROM onboarding_observations o JOIN clients c ON c.ref = o.client_ref
     WHERE o.status = 'missing' AND ${LIVE}${scoped ? ' AND c.assigned_to = ?' : ''}
     ORDER BY c.client_name COLLATE NOCASE, c.ref, o.label`).all(...(scoped ? [opts.assignedTo] : [])) as Array<
    Omit<OnboardingWorklistRow, 'gaps'> & { observationId: number; field: string; label: string }>

  const rows: OnboardingWorklistRow[] = []
  for (const l of lines) {
    let row = rows.at(-1)
    if (!row || row.clientRef !== l.clientRef) {
      row = { clientId: l.clientId, clientRef: l.clientRef, clientName: l.clientName, category: l.category, status: l.status, assignedTo: l.assignedTo, gaps: [] }
      rows.push(row)
    }
    row.gaps.push({ observationId: l.observationId, field: l.field, label: l.label })
  }
  const counts = new Map<string, { field: string; label: string; clients: number }>()
  for (const r of rows) {
    for (const g of r.gaps) {
      const c = counts.get(g.field) ?? { field: g.field, label: g.label, clients: 0 }
      c.clients += 1
      counts.set(g.field, c)
    }
  }
  const scannedAt = (db.prepare('SELECT max(updated_at) AS t FROM onboarding_observations').get() as { t: string | null }).t
  return {
    rows,
    byRequirement: [...counts.values()].sort((a, b) => b.clients - a.clients || a.label.localeCompare(b.label)),
    totals: { clients: rows.length, gaps: lines.length },
    scannedAt
  }
}
