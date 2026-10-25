/**
 * The assistant's tools. Each runs for the signed-in person with exactly their
 * access: staff reach only their own clients, secrets come back masked, and
 * changes go through the same rules and audit trail as the screens — refused
 * while the app is read-only (`refusal` says why).
 */
import type { Database } from 'better-sqlite3-multiple-ciphers'
import type { OpenDeadline } from '../../shared/types'
import { OBLIGATION_LABELS } from '../../shared/types'
import { maskValue } from '../../shared/data-model'
import { formatPence } from '../../shared/money'
import { staffClients, UserFacingError, where, type Actor } from '../access/policy'
import { getClient, updateClient } from './clients'
import { localDate } from './common'
import { openDeadlines } from './deadlines'
import { firmName } from './firm'
import { getTemplate, upsertTemplate } from './templates'
import { createWork, listWork, WORK } from './work'

export type ToolName =
  | 'search_clients' | 'get_client' | 'get_tasks' | 'get_deadlines'
  | 'create_task' | 'update_client_note' | 'get_template' | 'save_template'
  | 'get_wip_summary' | 'get_overdue_clients' | 'count_clients_by_category'
  | 'get_firm_settings'

/** One open deadline as the assistant is given it: what, for whom, when, and how late or how soon. */
const deadlineForAssistant = (d: OpenDeadline): Record<string, unknown> => ({
  client_ref: d.client_ref,
  client_name: d.client_name,
  deadline: OBLIGATION_LABELS[d.obligation],
  due_date: d.due_date,
  when: d.days < 0 ? `${-d.days} days overdue` : d.days === 0 ? 'due today' : `due in ${d.days} days`,
  with: d.person ?? 'nobody yet'
})

/** Reads a short string argument from the model's tool call. */
const arg = (args: Record<string, unknown>, key: string, max = 200): string | null => {
  const v = args[key]
  if (typeof v !== 'string' && typeof v !== 'number') return null
  const t = String(v).trim()
  return t ? t.slice(0, max) : null
}

/**
 * Runs one tool for the signed-in person, with exactly their access: staff
 * reach only their own clients, and changes go through the same rules and audit
 * trail as the screens (and are refused while the app is read-only).
 */
export function executeTool(toolName: ToolName, args: Record<string, unknown>, me: Actor, db: Database, refusal: () => string | null): unknown {
  const writing = (): void => {
    const why = refusal()
    if (why) throw new UserFacingError(why)
  }
  const mine = me.role === 'staff' ? { sql: 'assigned_to = ?', params: [me.name] } : { sql: '', params: [] }

  switch (toolName) {
    case 'search_clients': {
      const q = `%${(arg(args, 'query', 100) ?? '').replace(/[\\%_]/g, (m) => `\\${m}`)}%`
      const w = where(mine, { sql: "client_name LIKE ? ESCAPE '\\' OR ref LIKE ? ESCAPE '\\' OR email LIKE ? ESCAPE '\\'", params: [q, q, q] })
      return db.prepare(`SELECT ref, client_name, client_category, email, status, assigned_to FROM clients${w.sql} LIMIT 10`).all(...w.params)
    }

    case 'get_client': {
      const ref = arg(args, 'ref', 64)
      if (!ref) return { error: 'Give the client reference.' }
      const client = getClient(db, me, ref)
      if (!client) return { error: 'No client with that reference.' }
      // The assistant never needs the secrets: they are masked, as on the Data screen.
      const { annual_fee_pence, ...rest } = client
      return { ...rest, auth_code: maskValue(client.auth_code), nino: maskValue(client.nino), annual_fee: formatPence(annual_fee_pence, { fallback: '' }) }
    }

    case 'get_tasks': {
      const ref = arg(args, 'client_ref', 64)
      return listWork(db, me, WORK.tasks, ref ?? undefined).filter((t) => !['completed', 'done', 'cancelled'].includes(String(t.status ?? '').toLowerCase())).slice(0, 20)
    }

    case 'get_deadlines': {
      // The same open deadlines as Compliance → Deadlines: overdue ones first, then those due within `days`.
      const days = Math.max(1, Math.min(365, Math.trunc(Number(args.days) || 30)))
      return openDeadlines(db, me, { withinDays: days }, localDate()).slice(0, 25).map(deadlineForAssistant)
    }

    case 'create_task': {
      writing()
      const created = createWork(db, me, WORK.tasks, {
        client_ref: arg(args, 'client_ref', 64),
        description: arg(args, 'description', 500),
        priority: ['low', 'medium', 'high', 'urgent'].includes(String(args.priority)) ? args.priority : 'medium',
        due_date: arg(args, 'due_date', 10)
      })
      return { created: true, id: created.id }
    }

    case 'update_client_note': {
      writing()
      const ref = arg(args, 'client_ref', 64)
      const client = ref ? getClient(db, me, ref) : null
      if (!client) return { error: 'No client with that reference.' }
      updateClient(db, me, client.id, { remarks: arg(args, 'note', 2000) })
      return { updated: true }
    }

    case 'get_template':
      return getTemplate(db, me, arg(args, 'template_key', 60), arg(args, 'client_ref', 64) ?? undefined)

    case 'save_template': {
      writing()
      const ref = arg(args, 'client_ref', 64)
      if (!ref) return { saved: false, error: 'Give the client reference: the assistant saves client versions only.' }
      const key = arg(args, 'template_key', 60)
      const practice = key ? getTemplate(db, me, key) : null
      upsertTemplate(db, me, {
        template_key: key, client_ref: ref, label: practice?.label ?? key, subject: args.subject, body: args.body, is_ai_generated: 1
      })
      return { saved: true }
    }

    case 'get_wip_summary': {
      const w = where(staffClients(me, 'client_ref'))
      return db.prepare(`SELECT status, COUNT(*) as count FROM wip_items${w.sql} GROUP BY status`).all(...w.params)
    }

    case 'get_overdue_clients': {
      // Clients with overdue deadlines, most overdue first, from the same list as Compliance → Deadlines.
      type Late = { ref: string | null; client_name: string; overdue: number; oldest_days_late: number; deadlines: string[] }
      const byClient = new Map<number, Late>()
      for (const d of openDeadlines(db, me, { withinDays: 0 }, localDate())) {
        if (d.days >= 0) continue
        const c: Late = byClient.get(d.client_id) ?? { ref: d.client_ref, client_name: d.client_name, overdue: 0, oldest_days_late: 0, deadlines: [] }
        c.overdue += 1
        c.oldest_days_late = Math.max(c.oldest_days_late, -d.days)
        c.deadlines.push(`${OBLIGATION_LABELS[d.obligation]} due ${d.due_date}`)
        byClient.set(d.client_id, c)
      }
      return [...byClient.values()].sort((a, b) => b.oldest_days_late - a.oldest_days_late).slice(0, 15)
    }

    case 'count_clients_by_category': {
      const w = where(mine)
      return db.prepare(`SELECT client_category, COUNT(*) as count FROM clients${w.sql} GROUP BY client_category ORDER BY count DESC`).all(...w.params)
    }

    case 'get_firm_settings': {
      const f = firmIdentity(db)
      return {
        firm_name: f.firm,
        brand_voice: f.voice,
        email_signature: f.signature,
        legal_disclaimer_active: f.disclaimer !== null,
        disclaimer_text: f.disclaimer,
        preferred_currency: f.currency
      }
    }

    default:
      return { error: `There is no tool called “${String(toolName).slice(0, 60)}”.` }
  }
}

/** The signature Settings shows before the practice writes its own: never put on an email. */
const PLACEHOLDER_SIGNATURE = '--\\nSystem Generated'

/**
 * How the assistant speaks for the practice: the firm's name (Settings, or the
 * firm's details), the tone, the email signature and the disclaimer chosen in
 * Settings. A signature or disclaimer the practice hasn't written is left out.
 */
export function firmIdentity(db: Database): { firm: string; voice: string; signature: string | null; disclaimer: string | null; currency: string } {
  const setting = (key: string): string | null => {
    const v = (db.prepare('SELECT value FROM app_settings WHERE key = ?').get(key) as { value: string } | undefined)?.value?.trim()
    return v || null
  }
  const signature = setting('email_signature')
  return {
    firm: setting('firm_name') ?? firmName(db) ?? 'the practice',
    voice: setting('brand_voice') ?? 'Corporate',
    signature: signature && signature !== PLACEHOLDER_SIGNATURE ? signature.replace(/\\n/g, '\n') : null,
    disclaimer: setting('legal_disclaimer_active') === 'true' ? setting('disclaimer_text') : null,
    currency: setting('preferred_currency') ?? 'GBP'
  }
}
