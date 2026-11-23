/**
 * The dry run's report: what an import WOULD do, before anything is
 * written. The same object drives the Import screen and the Markdown file
 * a person can save and pass on. What the run leaves out on purpose (07 §5)
 * is in none of its figures: it is reported on its own, with what leaving
 * those clients out also leaves out.
 */
import type { ImportIssueSeverity, ImportLeftOut, ImportOmission, ImportReport, ImportTableStats } from '@shared/contracts/import'
import { columnLabel, tableSpec } from '@shared/contracts/import-dictionary'
import { addDays, formatCivilDate, type CivilDate } from '@shared/domain/dates'
import { DEADLINE_KIND_INFO, DEADLINE_RULES_VERSION } from '@shared/domain/deadlines'
import type { CanonicalBundle } from './canonical'
import { omissionWords, type Plan } from './engine'
import type { Projection } from './project'

const emptyStats = (): ImportTableStats => ({ insert: 0, update: 0, unchanged: 0, link: 0, conflicts: 0 })
const cut = (s: string, n = 140): string => (s.length > n ? `${s.slice(0, n - 1)}…` : s)
const n = (v: number): string => v.toLocaleString('en-GB')

/** 'invalid_identifier' → 'Reference fails its check', with a few named outright. */
const KIND_LABELS: Record<string, string> = {
  invalid_identifier: 'A reference that doesn’t pass its check',
  invalid_date: 'A date that can’t be read',
  invalid_contact: 'A phone number or email address that can’t be right',
  invalid_value: 'A value that can’t be read',
  unknown_value: 'A value the app doesn’t recognise',
  orphan_row: 'A row that doesn’t join to a client',
  orphan_link: 'A link to a client that isn’t in the workbook',
  duplicate_id: 'The same id on more than one row',
  duplicate_period: 'The same period twice',
  duplicate_identifier: 'The same reference on two rows',
  conflicting_value: 'Two different values for one field',
  multiple_primary: 'More than one primary contact',
  missing_name: 'A contact with no name',
  missing_input: 'Something the rules need is missing',
  code_without_director: 'A personal code with no director named',
  status_in_code_column: 'A status written where a code belongs',
  scheme_without_employees: 'A PAYE scheme open with no employees',
  due_date_differs_from_rule: 'A due date that differs from the statutory rule',
  vat_stagger_unreadable: 'A VAT periods text that gives no stagger',
  vat_stagger_conflict: 'A VAT periods text the VAT period ends contradict',
  service_from_evidence: 'A service switched on from the workbook’s evidence',
  vat_number_historic: 'A VAT number for a VAT service recorded as no longer running'
}

export function issueKindLabel(kind: string): string {
  if (KIND_LABELS[kind]) return KIND_LABELS[kind]
  if (kind.startsWith('workbook_')) return `From the workbook’s own issue log (${kind.slice(9).replace(/_/g, ' ')})`
  const words = kind.replace(/_/g, ' ')
  return words.charAt(0).toUpperCase() + words.slice(1)
}

export function buildReport(args: { bundle: CanonicalBundle; projection: Projection; plan: Plan; today: CivilDate; now: Date; omitted?: ImportOmission }): ImportReport {
  const { bundle, projection, plan, today, now } = args
  const omitted = args.omitted ?? { clientKeys: [], sheets: [] }

  const tables = new Map<string, ImportTableStats>()
  const totals = emptyStats()
  for (const o of plan.ops) {
    let t = tables.get(o.table)
    if (!t) {
      t = emptyStats()
      tables.set(o.table, t)
    }
    const kind = o.action === 'unchanged' && !o.prevLink ? 'link' : o.action
    t[kind] += 1
    totals[kind] += 1
    t.conflicts += o.conflicts.length
    totals.conflicts += o.conflicts.length
  }

  // A client left out on purpose has none of its rows in the plan, so none of them is in the report's figures either.
  const leftOutClients = new Set(omitted.clientKeys)
  const kept = (clientKey: string | null): boolean => clientKey === null || !leftOutClients.has(clientKey)
  const clients = bundle.clients.filter((c) => kept(c.key))
  const pensionSchemes = bundle.pensionSchemes.filter((p) => kept(p.clientKey))

  const allIssues = [...bundle.issues, ...bundle.findings, ...projection.findings].filter((i) => kept(i.clientKey))
  const bySeverity: Record<ImportIssueSeverity, number> = { error: 0, warning: 0, info: 0 }
  const groups = new Map<string, { kind: string; label: string; severity: ImportIssueSeverity; count: number; examples: string[] }>()
  for (const i of allIssues) {
    bySeverity[i.severity] += 1
    const key = `${i.kind}|${i.severity}`
    const g = groups.get(key) ?? { kind: i.kind, label: issueKindLabel(i.kind), severity: i.severity, count: 0, examples: [] }
    g.count += 1
    if (g.examples.length < 3) g.examples.push(cut(`${i.clientKey ?? 'practice'}: ${i.title}`))
    groups.set(key, g)
  }
  const rank: Record<ImportIssueSeverity, number> = { error: 0, warning: 1, info: 2 }
  const byKind = [...groups.values()].sort((a, b) => rank[a.severity] - rank[b.severity] || b.count - a.count)

  const conflicts = plan.ops
    .flatMap((o) =>
      o.conflicts.map((c) => ({
        table: o.table,
        tableLabel: tableSpec(o.table)?.label ?? o.table,
        key: o.key,
        column: c.column,
        columnLabel: columnLabel(o.table, c.column),
        crm: c.crm === null ? null : String(c.crm),
        source: c.source === null ? null : String(c.source)
      }))
    )
    .slice(0, 200)

  // ── Insights: practice-level facts the registers make visible ───────────
  const liveClient = new Map(bundle.clients.map((c) => [c.key, !['former_client', 'ceased', 'dissolved'].includes(c.status) && c.companyStatus !== 'dissolved']))
  const insights: ImportReport['insights'] = []

  const withCode = new Set(bundle.contacts.filter((c) => c.personalCode).map((c) => c.clientKey))
  const activeCos = clients.filter((c) => c.status === 'active' && (c.companyStatus === 'active' || c.companyStatus === null) && (c.type === 'company' || c.type === 'llp'))
  const noCode = activeCos.filter((c) => !withCode.has(c.key))
  const in60 = addDays(today, 60)
  const csSoon = noCode.filter((c) => projection.periods.some((p) => p.clientKey === c.key && p.kind === 'confirmation_statement' && p.status === 'open' && !p.archived && p.dueDate >= today && p.dueDate <= in60))
  insights.push({
    title: 'Director identity verification',
    count: noCode.length,
    detail: `${n(noCode.length)} of ${n(activeCos.length)} active companies have no director personal code on file; ${n(csSoon.length)} of those have a confirmation statement due by ${formatCivilDate(in60)}.`
  })

  const overdue = new Map<string, number>()
  // A historic period (archived and open) is on the client's file as history, not on the worklist: it is not overdue work.
  for (const p of projection.periods) {
    if (p.status === 'open' && !p.archived && p.dueDate < today && liveClient.get(p.clientKey)) overdue.set(p.kind, (overdue.get(p.kind) ?? 0) + 1)
  }
  const overdueTotal = [...overdue.values()].reduce((a, b) => a + b, 0)
  insights.push({
    title: 'Open deadlines already past their due date',
    count: overdueTotal,
    detail: overdueTotal
      ? `${[...overdue].map(([k, c]) => `${DEADLINE_KIND_INFO[k as keyof typeof DEADLINE_KIND_INFO].label} ${n(c)}`).join(', ')}. Most were probably filed but never written back: mark them filed, or they stay on the worklist.`
      : 'None.'
  })
  const noDuties = pensionSchemes.filter((p) => !p.dutiesStart && liveClient.get(p.clientKey)).length
  insights.push({
    title: 'Workplace pensions',
    count: pensionSchemes.length,
    detail: `${n(pensionSchemes.length)} schemes; re-declaration deadlines are worked out by the app from each duties start date${noDuties ? `, which ${n(noDuties)} ${noDuties === 1 ? 'is' : 'are'} missing` : ''}.`
  })
  insights.push({
    title: 'Data issues to work through',
    count: allIssues.length,
    detail: `${n(bySeverity.error)} need fixing, ${n(bySeverity.warning)} worth a look, ${n(bySeverity.info)} for information: all land in the data issue register, where they are worked through.`
  })

  const warnings = [...bundle.warnings, ...plan.warnings]
  if (plan.skipped.length) {
    const reasons = new Map<string, number>()
    for (const s of plan.skipped) reasons.set(`${tableSpec(s.table)?.label ?? s.table}: ${s.reason}`, (reasons.get(`${tableSpec(s.table)?.label ?? s.table}: ${s.reason}`) ?? 0) + 1)
    warnings.push(...[...reasons].map(([r, c]) => `Skipped ${n(c)} × ${r}`))
  }
  if (projection.people.unknown.length) {
    warnings.push(`${n(projection.people.unknown.length)} name${projection.people.unknown.length === 1 ? '' : 's'} in the workbook’s ASSIGNED_TO column ${projection.people.unknown.length === 1 ? 'isn’t' : 'aren’t'} people who can sign in here (${projection.people.unknown.join(', ')}): their deadlines come in with nobody assigned. Invite them under Settings → People first, or assign the deadlines afterwards.`)
  }

  return {
    adapter: bundle.adapter,
    sourceSystem: bundle.sourceSystem,
    file: bundle.file,
    generatedAt: now.toISOString(),
    today,
    rulesVersion: DEADLINE_RULES_VERSION,
    fingerprint: plan.fingerprint,
    totals: { ...totals, issues: allIssues.length },
    tables: [...tables.entries()].map(([table, stats]) => ({ table, label: tableSpec(table)?.label ?? table, stats })),
    clientMatching: plan.clientMatching,
    issues: { bySeverity, byKind },
    dueDates: projection.dueDates,
    conflicts,
    excluded: [...bundle.excluded, ...projection.excluded],
    insights,
    warnings,
    people: projection.people,
    // What leaving the clients out also leaves out is counted by the projector, table by table.
    leftOut: { clientKeys: [...omitted.clientKeys], sheets: [...omitted.sheets], cascade: projection.leftOut.cascade.map((c) => ({ ...c })) }
  }
}

/**
 * The Markdown's *Left out on purpose* section (07 §5): how many clients and
 * sheets, what leaving the clients out also leaves out (the cascade, without
 * the clients' own rows), which they are, and how to bring them in. No lines
 * when nothing is left out.
 */
function leftOutOnPurpose(leftOut: ImportLeftOut): string[] {
  if (!leftOut.clientKeys.length && !leftOut.sheets.length) return []
  const counted = omissionWords(leftOut)
  const also = leftOut.cascade.filter((c) => c.table !== 'clients')
  const rows = also.reduce((sum, c) => sum + c.count, 0)
  const cascade = rows
    ? `; this also leaves out ${n(rows)} ${rows === 1 ? 'row that belongs' : 'rows that belong'} to ${leftOut.clientKeys.length === 1 ? 'that client' : 'those clients'}: ${also.map((c) => `${c.label} ${n(c.count)}`).join(' · ')}.`
    : '.'
  const L = ['## Left out on purpose', '', `${counted.charAt(0).toUpperCase()}${counted.slice(1)}${cascade}`, '']
  if (leftOut.clientKeys.length) L.push(`- Clients: ${leftOut.clientKeys.join(', ')}`)
  if (leftOut.sheets.length) L.push(`- Sheets, which are not read, so nothing on them is imported or checked: ${leftOut.sheets.join(', ')}`)
  L.push('', 'Run the import again without them to bring them in: only what is missing is added.', '')
  return L
}

export function renderMarkdown(r: ImportReport): string {
  const L: string[] = []
  const row = (...cells: Array<string | number>): string => `| ${cells.map((c) => String(c).replace(/\|/g, '/')).join(' | ')} |`
  L.push(`# Import preview — ${r.file.name}`, '')
  L.push('**Nothing has been written.** This is a dry run.', '')
  L.push(`- Read as: ${r.adapter.label} (adapter ${r.adapter.version})`)
  L.push(`- File SHA-256: \`${r.file.sha256}\` (${Math.max(1, Math.round(r.file.size / 1024))} KB)`)
  L.push(`- Practice date: ${formatCivilDate(r.today)} · deadline rules ${r.rulesVersion} · generated ${r.generatedAt}`)
  L.push(`- Plan fingerprint: \`${r.fingerprint}\``, '')
  L.push('Import writes exactly this plan. If the file or the database changes first, the import is refused and the preview must be run again.', '')
  L.push(...leftOutOnPurpose(r.leftOut))

  L.push('## What would change', '', row('Register', 'New', 'Changed', 'Same', 'Linked', 'Kept as is'), row('---', '--:', '--:', '--:', '--:', '--:'))
  for (const t of r.tables) L.push(row(t.label, t.stats.insert, t.stats.update, t.stats.unchanged, t.stats.link, t.stats.conflicts))
  L.push(row('**Total**', r.totals.insert, r.totals.update, r.totals.unchanged, r.totals.link, r.totals.conflicts), '')
  L.push('*Linked* = a row already here, matched for the first time; only its blank fields are filled. *Kept as is* = a value that differs between here and the workbook; the value here is kept.', '')

  const m = r.clientMatching
  L.push('## Clients', '', `New ${n(m.new)} · from an earlier import ${n(m.linked)} · by workbook id or code ${n(m.legacyRef)} · by company number ${n(m.companyNumber)} · by UTR ${n(m.utr)} · by exact name ${n(m.name)}`, '')

  L.push('## Worth knowing', '')
  for (const i of r.insights) L.push(`- **${i.title}** (${n(i.count)}) — ${i.detail}`)
  L.push('')

  if (r.dueDates.length) {
    L.push('## Due dates', '', row('Deadline', 'Rule only', 'Workbook = rule', 'Workbook ≠ rule', 'Workbook only', 'None'), row('---', '--:', '--:', '--:', '--:', '--:'))
    for (const d of r.dueDates) L.push(row(d.label, d.rule, d.sourceMatchesRule, d.sourceDiffersFromRule, d.sourceOnly, d.none))
    L.push('', 'Where the workbook and the statutory rule disagree, the workbook’s date is kept and the rule’s date is noted beside it.', '')
  }

  L.push(`## Data issues (${n(r.totals.issues)})`, '', `Need fixing ${n(r.issues.bySeverity.error)} · Worth a look ${n(r.issues.bySeverity.warning)} · For information ${n(r.issues.bySeverity.info)}`, '')
  if (r.issues.byKind.length) {
    L.push(row('Severity', 'What', 'Count', 'Examples'), row('---', '---', '--:', '---'))
    for (const g of r.issues.byKind.slice(0, 60)) L.push(row(g.severity, g.label, g.count, g.examples.join('<br>')))
    if (r.issues.byKind.length > 60) L.push('', `…and ${n(r.issues.byKind.length - 60)} more kinds.`)
    L.push('')
  }

  if (r.conflicts.length) {
    L.push(`## Values kept as they are here (${n(r.totals.conflicts)})`, '', row('Register', 'Row', 'Field', 'Here', 'Workbook'), row('---', '---', '---', '---', '---'))
    for (const c of r.conflicts.slice(0, 50)) L.push(row(c.tableLabel, c.key, c.columnLabel, c.crm ?? '—', c.source ?? '—'))
    if (r.conflicts.length > 50) L.push('', `…the first 50 of ${n(r.totals.conflicts)}.`)
    L.push('')
  }

  L.push('## Not imported', '')
  const held = r.excluded.filter((e) => e.later)
  const leftOut = r.excluded.filter((e) => !e.later)
  if (held.length) {
    L.push('### Held for later', '')
    for (const e of held) L.push(`- **${e.what}** (${n(e.count)}) — ${e.reason} Loaded later: ${e.later}`)
    L.push('')
  }
  if (leftOut.length) {
    L.push('### Left out', '')
    for (const e of leftOut) L.push(`- **${e.what}** (${n(e.count)}) — ${e.reason}`)
    L.push('')
  }
  if (r.warnings.length) {
    L.push('## Warnings', '')
    for (const w of r.warnings) L.push(`- ${w}`)
    L.push('')
  }
  return L.join('\n')
}
