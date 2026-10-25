import { ipcMain } from 'electron'
import { getDb } from '../db/schema'
import type { TimelineEvent } from '@shared/types'
import { clientForActor } from '../access/policy'
import { actor } from './session'

const parse = (json: string | null): Record<string, unknown> | null => {
  if (!json) return null
  try {
    const v = JSON.parse(json) as unknown
    return v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : null
  } catch {
    return null
  }
}

export function registerActivityHandlers(): void {
  ipcMain.handle('activity:get-timeline', async (_e, clientRef: string) => {
    try {
      const db = getDb()
      clientForActor(db, String(clientRef ?? ''), actor()) // staff: their own clients only
      const events: TimelineEvent[] = []

      // 1. Fetch Interactions
      const interactions = db.prepare(`
        SELECT id, date, type, summary, staff_member
        FROM interactions
        WHERE client_ref = ?
        ORDER BY date DESC LIMIT 50
      `).all(clientRef) as any[]

      interactions.forEach(i => events.push({
        id: `interaction-${i.id}`,
        type: 'interaction',
        title: i.type || 'Interaction',
        description: i.summary,
        timestamp: i.date,
        subtext: i.staff_member || 'System'
      }))

      // 2. Fetch Documents
      const documents = db.prepare(`
        SELECT id, filename, category, created_at
        FROM documents
        WHERE client_ref = ?
        ORDER BY created_at DESC LIMIT 50
      `).all(clientRef) as any[]

      documents.forEach(d => events.push({
        id: `doc-${d.id}`,
        type: 'document',
        title: 'Document Uploaded',
        description: d.filename,
        timestamp: d.created_at,
        subtext: d.category
      }))

      // 3. Fetch HMRC Submissions
      const submissions = db.prepare(`
        SELECT id, date_submitted, submission_type, outcome, created_at
        FROM hmrc_submissions
        WHERE client_ref = ?
        ORDER BY date_submitted DESC LIMIT 50
      `).all(clientRef) as any[]

      submissions.forEach(s => events.push({
        id: `submission-${s.id}`,
        type: 'submission',
        title: 'HMRC Submission',
        description: `${s.submission_type} filed`,
        timestamp: s.date_submitted || s.created_at, // some might not have date_submitted yet
        status: s.outcome,
        subtext: 'HMRC'
      }))

      // 4. Fetch Tasks (completed or recently updated)
      const tasks = db.prepare(`
        SELECT id, description, status, updated_at
        FROM tasks
        WHERE client_ref = ?
        ORDER BY updated_at DESC LIMIT 50
      `).all(clientRef) as any[]

      tasks.forEach(t => events.push({
        id: `task-${t.id}`,
        type: 'task',
        title: t.status === 'completed' ? 'Task Completed' : 'Task Updated',
        description: t.description,
        timestamp: t.updated_at,
        status: t.status
      }))

      // 5. Status changes, from the audit log's before-and-after values
      const auditLogs = db.prepare(`
        SELECT id, timestamp, old_value, new_value, user_name
        FROM audit_log
        WHERE table_name = 'clients' AND record_id = (SELECT CAST(id AS TEXT) FROM clients WHERE ref = ?)
          AND new_value LIKE '%"status"%'
        ORDER BY id DESC LIMIT 20
      `).all(clientRef) as Array<{ id: number; timestamp: string; old_value: string | null; new_value: string | null; user_name: string | null }>

      for (const a of auditLogs) {
        const before = parse(a.old_value)
        const after = parse(a.new_value)
        if (!after || !('status' in after) || (before && before.status === after.status)) continue
        events.push({
          id: `audit-${a.id}`,
          type: 'status_change',
          title: 'Status Updated',
          description: `${String(before?.status ?? 'None')} → ${String(after.status ?? 'None')}`,
          timestamp: a.timestamp,
          subtext: a.user_name || 'System'
        })
      }

      // Sort all by timestamp descending
      return events.sort((a, b) => new Date(b.timestamp).getTime() - new Date(a.timestamp).getTime())
    } catch (err) {
      console.error('Failed to get timeline:', err)
      return []
    }
  })
}
