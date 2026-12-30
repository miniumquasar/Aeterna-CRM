/**
 * Activity → Today: the day's changes from the audit log, with the client
 * each one is about and who did it, and how this PC, the licence and the
 * backups stand, in plain words. Staff see the changes they made and the
 * changes to their own clients; partners and managers see everyone's.
 */
import type { ActivityDay, ActivityHealth, ActivityItem, ActivityKind } from '@shared/contracts/insights'
import type { LicenceStatus } from '@shared/contracts/licence'
import type { BackupOverview } from '@shared/contracts/backup'
import type { DatabaseHealth } from '@shared/contracts/system'
import { addDays, formatCivilDate, formatInstant, isCivilDate, londonDateTime, todayInLondon, type CivilDate } from '@shared/domain/dates'
import type { Actor } from '@shared/domain/roles'
import { clientScopeSql, seesAllClients } from '../../access/policy'
import type { Db } from '../../db/connection'
import { UserFacingError } from '../../ipc/errors'
import { notificationCounts } from './notifications'

/** Which group each kind of record's changes fall in. */
const KIND_BY_ENTITY: Readonly<Record<string, ActivityKind>> = {
  client: 'clients',
  client_contact: 'clients',
  client_service: 'clients',
  client_member: 'clients',
  client_link: 'clients',
  other_name: 'clients',
  payroll_scheme: 'clients',
  payroll_scheme_year: 'clients',
  pension_scheme: 'clients',
  sa_registration: 'clients',
  income_source: 'clients',
  deadline: 'compliance',
  hmrc_submission: 'compliance',
  onboarding: 'compliance',
  onboarding_gap: 'compliance',
  aml_check: 'aml',
  data_issue: 'aml',
  task: 'work',
  wip_entry: 'work',
  invoice: 'money',
  receipt: 'money',
  communication: 'communications',
  email_template: 'communications',
  document: 'documents',
  file_location: 'settings',
  enquiry: 'clients',
  user: 'people',
  invite: 'people',
  firm: 'settings',
  settings: 'settings',
  setting: 'settings',
  setup: 'settings',
  backup: 'system',
  recovery_sheet: 'system',
  licence: 'system',
  licence_key: 'system',
  audit_log: 'system',
  vault: 'system',
  credential: 'system',
  reference: 'clients'
}

const KIND_BY_AREA: Readonly<Record<string, ActivityKind>> = {
  clients: 'clients',
  deadlines: 'compliance',
  hmrc: 'compliance',
  onboarding: 'compliance',
  aml: 'aml',
  issues: 'aml',
  tasks: 'work',
  wip: 'work',
  invoices: 'money',
  receipts: 'money',
  billing: 'money',
  comms: 'communications',
  email: 'communications',
  templates: 'communications',
  documents: 'documents',
  files: 'documents',
  enquiries: 'clients',
  intake: 'settings',
  messages: 'communications',
  people: 'people',
  account: 'people',
  auth: 'people',
  firm: 'settings',
  notifications: 'settings',
  appearance: 'settings',
  backup: 'system',
  recovery: 'system',
  licence: 'system',
  audit: 'system',
  vault: 'system',
  references: 'clients',
  import: 'imports',
  companies: 'clients'
}

export function kindOf(entity: string, action: string): ActivityKind {
  if (/import/i.test(action) || entity === 'import' || entity === 'import_batch') return 'imports'
  const byEntity = KIND_BY_ENTITY[entity]
  if (byEntity) return byEntity
  const area = action.split('.')[0]
  return KIND_BY_AREA[area] ?? 'other'
}

/** 'Updated the client' from 'clients.update' when an entry has no summary of its own. */
export function wordsFor(action: string, entity: string): string {
  const [, verb = ''] = action.split('.')
  const thing = entity.replace(/_/g, ' ')
  const v = verb.replace(/([A-Z])/g, ' $1').toLowerCase().trim()
  if (!v) return `Changed the ${thing}`
  const past: Record<string, string> = { create: 'Added', update: 'Changed', delete: 'Deleted', save: 'Saved', assign: 'Assigned', import: 'Imported', issue: 'Issued', cancel: 'Cancelled', reopen: 'Reopened' }
  const word = past[v] ?? `${v.charAt(0).toUpperCase()}${v.slice(1)}`
  return `${word} the ${thing}`
}

const UTC_DAY = 86_400_000

/** The instant a UK calendar day starts (UK midnight, as an ISO instant). */
export function londonDayStart(day: CivilDate): string {
  const guess = new Date(`${day}T00:00:00Z`)
  const l = londonDateTime(guess)
  // London is UTC or an hour ahead: the UK midnight is that much earlier than UTC midnight.
  const aheadMs = l.date === day ? (l.hour * 60 + l.minute) * 60_000 : 0
  return new Date(guess.getTime() - aheadMs).toISOString()
}

export function dayBounds(day: CivilDate): { from: string; to: string } {
  return { from: londonDayStart(day), to: londonDayStart(addDays(day, 1)) }
}

interface AuditRow {
  id: number
  created_at: string
  actor_kind: 'user' | 'system'
  actor_id: number | null
  actor_name: string
  action: string
  entity: string
  summary: string | null
  client_id: number | null
  client_name: string | null
  client_code: string | null
}

const SELECT = `SELECT a.id, a.created_at, a.actor_kind, a.actor_id, a.actor_name, a.action, a.entity, a.summary, a.client_id, c.name AS client_name, c.code AS client_code
  FROM audit_log a LEFT JOIN clients c ON c.id = a.client_id`

function toItem(r: AuditRow): ActivityItem {
  return {
    id: r.id,
    at: r.created_at,
    who: r.actor_name,
    byApp: r.actor_kind === 'system',
    action: r.action,
    entity: r.entity,
    summary: r.summary?.trim() || wordsFor(r.action, r.entity),
    kind: kindOf(r.entity, r.action),
    client: r.client_id !== null && r.client_name !== null ? { id: r.client_id, name: r.client_name, code: r.client_code ?? '' } : null
  }
}

/** Staff: entries they made, and entries about their own clients. */
function scopeWhere(db: Db, actor: Actor, onlyMine: boolean): { sql: string; params: unknown[] } {
  if (onlyMine) return { sql: "a.actor_kind = 'user' AND a.actor_id = ?", params: [actor.id] }
  if (seesAllClients(actor)) return { sql: '1 = 1', params: [] }
  const scope = clientScopeSql(actor, 'c')
  return { sql: `((a.actor_kind = 'user' AND a.actor_id = ?) OR (a.client_id IS NOT NULL AND ${scope.sql}))`, params: [actor.id, ...scope.params] }
}

const MAX_ITEMS = 500

export function activityDay(db: Db, actor: Actor, query: unknown, now: Date): ActivityDay {
  const q = query && typeof query === 'object' ? (query as Record<string, unknown>) : {}
  const day = q.day === undefined || q.day === null ? todayInLondon(now) : q.day
  if (!isCivilDate(day)) throw new UserFacingError('invalid', 'Choose a day.', 'day')
  if (q.who !== undefined && q.who !== 'everyone' && q.who !== 'me') throw new UserFacingError('invalid', 'Choose whose changes to show.', 'who')
  const { from, to } = dayBounds(day)
  const scope = scopeWhere(db, actor, q.who === 'me')
  const where = `a.created_at >= ? AND a.created_at < ? AND ${scope.sql}`
  const params = [from, to, ...scope.params]
  const counts: Partial<Record<ActivityKind, number>> = {}
  let total = 0
  for (const r of db.prepare(`SELECT a.entity, a.action, count(*) AS n FROM audit_log a LEFT JOIN clients c ON c.id = a.client_id WHERE ${where} GROUP BY a.entity, a.action`).all(...params) as Array<{ entity: string; action: string; n: number }>) {
    const kind = kindOf(r.entity, r.action)
    counts[kind] = (counts[kind] ?? 0) + r.n
    total += r.n
  }
  const rows = db.prepare(`${SELECT} WHERE ${where} ORDER BY a.id DESC LIMIT ?`).all(...params, MAX_ITEMS) as AuditRow[]
  return { day, items: rows.map(toItem), counts, total, truncated: total > rows.length }
}

/** The newest entries the person may see, for Home. */
export function recentActivity(db: Db, actor: Actor, limit = 8): ActivityItem[] {
  const scope = scopeWhere(db, actor, false)
  return (db.prepare(`${SELECT} WHERE ${scope.sql} ORDER BY a.id DESC LIMIT ?`).all(...scope.params, limit) as AuditRow[]).map(toItem)
}

// ── Health, in plain words ──────────────────────────────────────────────────

const MB = 1024 * 1024
const size = (bytes: number): string => (bytes >= 1024 * MB ? `${(bytes / 1024 / MB).toFixed(1)} GB` : `${Math.max(1, Math.round(bytes / MB))} MB`)

export function databaseWords(h: { health: DatabaseHealth; message: string | null; freeBytes: number | null }): ActivityHealth['database'] {
  const free = h.freeBytes !== null ? ` ${size(h.freeBytes)} free on the data folder’s drive.` : ''
  switch (h.health) {
    case 'ok':
      return { tone: 'ok', text: `Encrypted and saved on this PC.${free}`, health: h.health, freeBytes: h.freeBytes }
    case 'low_space':
      return { tone: 'attention', text: h.message ?? `The data folder’s drive is running low on space.${free}`, health: h.health, freeBytes: h.freeBytes }
    case 'locked':
      return { tone: 'problem', text: h.message ?? 'Another program holds the database, so changes can’t be saved just now.', health: h.health, freeBytes: h.freeBytes }
    default:
      return { tone: 'problem', text: h.message ?? 'The data folder can’t be written to. Nothing is being saved.', health: h.health, freeBytes: h.freeBytes }
  }
}

export function licenceWords(s: LicenceStatus | null): ActivityHealth['licence'] {
  if (!s) return { tone: 'off', text: 'The licence couldn’t be read.', state: null }
  const until = formatCivilDate(s.validUntil, 'long')
  const days = `${s.daysRemaining} day${s.daysRemaining === 1 ? '' : 's'} left`
  switch (s.state) {
    case 'trial':
      return { tone: s.daysRemaining <= 7 ? 'attention' : 'ok', text: `Free trial until ${until} (${days}).`, state: s.state }
    case 'licensed':
      return { tone: s.daysRemaining <= 30 ? 'attention' : 'ok', text: `Licensed${s.licensedTo ? ` to ${s.licensedTo}` : ''} until ${until}${s.daysRemaining <= 30 ? ` (${days})` : ''}.`, state: s.state }
    case 'grace':
      return { tone: 'problem', text: `The licence ended on ${until}. Everything keeps working until ${formatCivilDate(s.graceEndsOn, 'long')}.`, state: s.state }
    default:
      return { tone: 'problem', text: s.state === 'trial_expired' ? 'The free trial has ended: records can be read and exported; enter a licence key to make changes.' : 'Read-only: enter a licence key to make changes.', state: s.state }
  }
}

/** 'today at 12:31', 'yesterday at 09:00', '3 days ago'. */
export function whenWords(iso: string, now: Date): string {
  const at = new Date(iso)
  if (Number.isNaN(at.getTime())) return 'at an unknown time'
  const day = londonDateTime(at).date
  const today = todayInLondon(now)
  const days = Math.round((Date.parse(`${today}T12:00:00Z`) - Date.parse(`${day}T12:00:00Z`)) / UTC_DAY)
  const time = formatInstant(at).split(', ')[1] ?? ''
  return days <= 0 ? `today at ${time}` : days === 1 ? `yesterday at ${time}` : `${days} days ago`
}

export type BackupFacts = Pick<BackupOverview, 'available' | 'unavailableReason' | 'lastBackup' | 'nextDue' | 'lastError'> & { automatic: boolean; problem: string | null }

export function backupWords(b: BackupFacts | null, now: Date): NonNullable<ActivityHealth['backups']> {
  if (!b) return { tone: 'off', text: 'The backup settings couldn’t be read.', lastAt: null, nextDue: null }
  const lastAt = b.lastBackup?.at ?? null
  const base = { lastAt, nextDue: b.nextDue }
  if (!b.available) return { ...base, tone: 'problem', text: b.unavailableReason ?? 'Backups can’t be made on this PC.' }
  if (b.problem) return { ...base, tone: 'problem', text: b.problem }
  if (!lastAt) return { ...base, tone: 'attention', text: 'No backup has been made yet.' }
  const ageDays = (now.getTime() - new Date(lastAt).getTime()) / UTC_DAY
  return { ...base, tone: ageDays > 7 ? 'attention' : 'ok', text: `Last backup ${whenWords(lastAt, now)}.${b.automatic ? '' : ' Automatic backups are off.'}` }
}

export interface HealthDeps {
  database(db: Db): { health: DatabaseHealth; message: string | null; freeBytes: number | null }
  licence(now: Date): LicenceStatus | null
  backup(db: Db, actor: Actor, now: Date): BackupFacts | null
  notices(): ActivityHealth['notices']
}

export function activityHealth(db: Db, actor: Actor, now: Date, deps: HealthDeps): ActivityHealth {
  const manager = seesAllClients(actor)
  return {
    database: databaseWords(deps.database(db)),
    licence: licenceWords(deps.licence(now)),
    backups: manager ? backupWords(deps.backup(db, actor, now), now) : null,
    notices: deps.notices(),
    notifications: notificationCounts(db, actor),
    checkedAt: now.toISOString()
  }
}
