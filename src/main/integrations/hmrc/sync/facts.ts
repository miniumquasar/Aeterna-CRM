/**
 * HMRC's obligations as a fact source for compliance's deadline rules
 * (07 §27.1 "what the engine is given", "identity: one VRN, one client",
 * "when the feed stops"; §26.1 compliance stays the only writer of
 * deadlines; §28 sandbox and production mixed up, a VRN or NINO corrected,
 * one VRN on two live clients; OD-47, OD-48, OD-49; C10.9, P8.59).
 *
 *   hmrcDeadlineFacts(db, clientIds, today, o)
 *       By client id, `{ hmrc: { vat: feed } }` for each client HMRC feeds
 *       or once fed; a client it never fed is left out (the rules alone).
 *       Read in a handful of queries however many clients (no N+1).
 *         environment   only rows of the environment in use; a packaged
 *                       build never takes the sandbox's (nothing at all).
 *         the setting   `hmrc.feedsDeadlines` (feedsDeadlines()): `off`
 *                       feeds nobody (shadow mode, §29.4), `pilot` only
 *                       clients whose relationship has `feeds_deadlines = 1`,
 *                       `all` every authorised client.
 *         identity      a client is fed only when a person has confirmed
 *                       once (confirmHmrcIdentity()) that the business HMRC
 *                       returns for the number is this client, for the VAT
 *                       number it has now: the confirmation is kept with the
 *                       number's keyed fingerprint, and the relationship's
 *                       `identifier_fp` must match it too. A changed number
 *                       starts no feed until it is confirmed again.
 *         one VRN       a VRN on two or more live clients feeds none of them
 *                       until a person names the client that files
 *                       (nameVatFilingClient()); then only that one.
 *         the feed      `ok` (or HMRC's refusal state: `not_authorised`,
 *                       `insolvent`, `not_found`, `not_enrolled`,
 *                       `no_obligations`) with the accepted obligations not
 *                       gone, and the window fetched in full when the
 *                       accepted pair (open and the windowed fetch) is there
 *                       (null otherwise, or for a refusal: never remove).
 *         stopped       a client not fed now that has rows HMRC made
 *                       (rule `vat.hmrc@…`) gets its last accepted
 *                       obligations with state `stopped` and no window, so
 *                       the rules freeze them (OD-48): nothing deleted.
 *         as at         every feed, stopped or not, carries `asAt`, the
 *                       London day of the client's last good sync in the
 *                       environment (lastGoodSyncs(), one query), or null
 *                       when there is none: a day, never a time, so a second
 *                       supply the same day gives the same facts (P8.59b).
 *       Period keys never leave: `9999` and `0000` become the markers
 *       `final` and `outside`.
 *
 *   reviewHmrcIdentities(db, now, o)
 *       Raises and resolves the identity issues (prefix `hmrc-identity:`,
 *       never `hmrc:<clientId>:`, which applyFacts resolves as its own):
 *         `vat_number_shared`        on each live client sharing a VRN while
 *                                    no filing client is named
 *         `vat_group_member`         on each of the others once one is named:
 *                                    "VAT group member (files under {client})"
 *         `hmrc_identifier_changed`  on each row HMRC made for a client whose
 *                                    VAT number is no longer the one confirmed;
 *                                    left for a person to resolve
 *
 *   HMRC_FACT_SOURCE     the source compliance reads ('integrations.hmrc'),
 *                        registered from index.ts (registerHmrcDeadlineFacts).
 *
 * Only VAT feeds the rules so far; Income Tax (the NINO) joins with P8.80.
 */
import { roleAtLeast, type Actor } from '@shared/domain/roles'
import { clientDisplayName, liveClientsSql } from '@shared/domain/client-status'
import { instantToLondonDate, type CivilDate } from '@shared/domain/dates'
import type { HmrcFeed, HmrcFeedState, HmrcObligation } from '@shared/domain/deadlines'
import { vrnForMtd } from '@shared/domain/hmrc/identifiers'
import { recordChange } from '../../../access/audit'
import { raiseIssue, resolveIssuesNotIn } from '../../../access/issues'
import { runtimeInfo } from '../../../app/runtime'
import type { Db } from '../../../db/connection'
import { getSetting, setSetting } from '../../../db/settings'
import type { DeadlineFactSource, SuppliedDeadlineFacts } from '../../../records/compliance'
import { fingerprintField } from '../../../security/field-crypto'
import { OBLIGATIONS_PATH } from '../apis/vat'
import type { HmrcEnvironment } from '../config'
import { FINGERPRINT_CONTEXT } from '../relationships'
import { currentEnvironment, GROUP } from '../settings'
import { lastGoodSyncs } from './ledger'

export const HMRC_FACT_SOURCE_ID = 'integrations.hmrc'

/** `hmrc.feedsDeadlines` (OD-47): who HMRC's obligations feed. */
export const FEED_MODES = ['off', 'pilot', 'all'] as const
export type FeedMode = (typeof FEED_MODES)[number]

/** The settings keys, in the 'hmrc' group. */
export const FACT_KEYS = {
  /** 'off', 'pilot' or 'all'; off until a recorded sign-off (P8.63a). */
  feedsDeadlines: 'feeds_deadlines',
  /** `{ "<environment>:<clientId>:MTD-VAT": "<fingerprint>" }`: the number each confirmation was for. */
  identities: 'identity_confirmations',
  /** `{ "<fingerprint>": clientId }`: the client that files for a VRN on more than one client. */
  vatFilers: 'vat_filers'
} as const

/** The issue keys this module raises; outside `hmrc:<clientId>:`, which compliance resolves as its own. */
export const sharedIssueKey = (clientId: number): string => `hmrc-identity:shared:${clientId}`
export const groupIssueKey = (clientId: number): string => `hmrc-identity:group:${clientId}`
export const changedIssueKey = (clientId: number, deadlineId: number): string => `hmrc-identity:changed:${clientId}:${deadlineId}`

/** HMRC's relationship states that are a feed state of their own. */
const FEED_STATE_OF: Readonly<Record<string, HmrcFeedState>> = {
  ok: 'ok',
  not_authorised: 'not_authorised',
  insolvent: 'insolvent',
  not_found: 'not_found',
  not_enrolled: 'not_enrolled',
  no_obligations: 'no_obligations'
}

const IDS = 'SELECT value FROM json_each(?)'
const HMRC_VAT_RULE = 'vat.hmrc@*'

/** Who HMRC feeds now; `off` when nothing (or nothing valid) is saved. */
export function feedsDeadlines(db: Db): FeedMode {
  const v = getSetting<unknown>(db, GROUP, FACT_KEYS.feedsDeadlines)
  return typeof v === 'string' && (FEED_MODES as readonly string[]).includes(v) ? (v as FeedMode) : 'off'
}

/** The keyed fingerprint of a VAT number as the relationships keep it, or null when it is not one HMRC's VAT (MTD) takes. */
export function vatFingerprint(vatNumber: string | null | undefined): string | null {
  const r = vrnForMtd(vatNumber)
  return r.ok ? fingerprintField(r.vrn, FINGERPRINT_CONTEXT['MTD-VAT']) : null
}

const identityKey = (environment: HmrcEnvironment, clientId: number): string => `${environment}:${clientId}:MTD-VAT`

function readMap<T>(db: Db, key: string): Record<string, T> {
  const v = getSetting<unknown>(db, GROUP, key)
  return v !== null && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, T>) : {}
}

interface LiveClient {
  id: number
  code: string
  name: string
  vat_number: string | null
}

/** The live clients by VAT fingerprint, each list in id order. */
function liveByFingerprint(db: Db, without: number | null = null): Map<string, LiveClient[]> {
  const rows = db.prepare(`SELECT c.id, c.code, c.name, c.vat_number FROM clients c WHERE c.vat_number IS NOT NULL AND ${liveClientsSql('c')} ORDER BY c.id`).all() as LiveClient[]
  const out = new Map<string, LiveClient[]>()
  for (const r of rows) {
    if (r.id === without) continue
    const fp = vatFingerprint(r.vat_number)
    if (fp === null) continue
    const list = out.get(fp)
    if (list) list.push(r)
    else out.set(fp, [r])
  }
  return out
}

/** Whether the client may take the VRN's feed: alone on it, or named as the one that files. */
function filesFor(groups: Map<string, LiveClient[]>, filers: Record<string, number>, fp: string, clientId: number): boolean {
  const group = groups.get(fp) ?? []
  if (group.length < 2) return true
  return filers[fp] === clientId && group.some((c) => c.id === clientId)
}

interface RelationshipFacts {
  client_id: number
  identifier_fp: string | null
  state: string
  identity_confirmed_at: string | null
  feeds_deadlines: number
}

interface ObligationRow {
  client_id: number
  period_start: string
  period_end: string
  due_date: string
  status: 'open' | 'fulfilled'
  received_on: string | null
  period_key: string
}

export interface FactOptions {
  /** Whether this is an installed copy, or how to tell at each read; runtimeInfo().packaged unless the caller says. */
  packaged?: boolean | (() => boolean)
}

/** One obligation as the rules take it: no period key, only its meaning. */
function obligationOf(r: ObligationRow): HmrcObligation {
  return {
    start: r.period_start as CivilDate,
    end: r.period_end as CivilDate,
    due: r.due_date as CivilDate,
    status: r.status,
    received: r.status === 'fulfilled' ? ((r.received_on as CivilDate | null) ?? null) : null,
    marker: r.period_key === '9999' ? 'final' : r.period_key === '0000' ? 'outside' : null
  }
}

/** HMRC's obligations for these clients, as the deadline rules take them, by client id (see the header). */
export function hmrcDeadlineFacts(db: Db, clientIds: readonly number[], _today: CivilDate, o: FactOptions = {}): Map<number, SuppliedDeadlineFacts> {
  const out = new Map<number, SuppliedDeadlineFacts>()
  if (clientIds.length === 0) return out
  const environment = currentEnvironment(db)
  const packaged = typeof o.packaged === 'function' ? o.packaged() : (o.packaged ?? runtimeInfo().packaged)
  if (environment === 'sandbox' && packaged) return out
  const ids = JSON.stringify(clientIds)

  // Only clients HMRC returned something for, or whose deadlines HMRC once made, can have a feed.
  const obligations = new Map<number, HmrcObligation[]>()
  for (const r of db
    .prepare(
      `SELECT client_id, period_start, period_end, due_date, status, received_on, period_key FROM vat_obligations
       WHERE environment = ? AND gone_since IS NULL AND client_id IN (${IDS}) ORDER BY client_id, period_end, period_start`
    )
    .all(environment, ids) as ObligationRow[]) {
    const list = obligations.get(r.client_id)
    if (list) list.push(obligationOf(r))
    else obligations.set(r.client_id, [obligationOf(r)])
  }
  const fedBefore = new Set(
    (db.prepare(`SELECT DISTINCT client_id FROM deadlines WHERE kind = 'vat_return' AND rule GLOB ? AND client_id IN (${IDS})`).all(HMRC_VAT_RULE, ids) as Array<{ client_id: number }>).map(
      (r) => r.client_id
    )
  )
  if (obligations.size === 0 && fedBefore.size === 0) return out

  // The window fetched in full: the accepted windowed fetch, when the accepted open half is there too (store.ts).
  const complete = new Map<number, { from: CivilDate; to: CivilDate }>()
  const halves = db
    .prepare(
      `SELECT client_id, window_from, window_to FROM hmrc_snapshots
       WHERE environment = ? AND service = 'MTD-VAT' AND endpoint = ? AND state = 'accepted' AND client_id IN (${IDS})
       ORDER BY client_id, window_to`
    )
    .all(environment, OBLIGATIONS_PATH, ids) as Array<{ client_id: number; window_from: string | null; window_to: string | null }>
  const withOpen = new Set(halves.filter((h) => h.window_from === null).map((h) => h.client_id))
  for (const h of halves) {
    if (h.window_from !== null && h.window_to !== null && withOpen.has(h.client_id)) complete.set(h.client_id, { from: h.window_from as CivilDate, to: h.window_to as CivilDate })
  }

  const relationships = new Map<number, RelationshipFacts[]>()
  for (const r of db
    .prepare(
      `SELECT client_id, identifier_fp, state, identity_confirmed_at, feeds_deadlines FROM hmrc_relationships
       WHERE environment = ? AND service = 'MTD-VAT' AND client_id IN (${IDS}) ORDER BY client_id, id`
    )
    .all(environment, ids) as RelationshipFacts[]) {
    const list = relationships.get(r.client_id)
    if (list) list.push(r)
    else relationships.set(r.client_id, [r])
  }
  const numbers = new Map(
    (db.prepare(`SELECT id, vat_number FROM clients WHERE id IN (${IDS})`).all(ids) as Array<{ id: number; vat_number: string | null }>).map((c) => [c.id, vatFingerprint(c.vat_number)])
  )
  const mode = feedsDeadlines(db)
  const confirmed = readMap<string>(db, FACT_KEYS.identities)
  const filers = readMap<number>(db, FACT_KEYS.vatFilers)
  const groups = liveByFingerprint(db)
  // The day of each client's last good sync (07 §27.1, *When the feed stops*): one query for them all.
  const synced = lastGoodSyncs(db, environment, 'MTD-VAT')
  const asAtOf = (clientId: number): CivilDate | null => {
    const at = synced.get(clientId)
    return at === undefined ? null : instantToLondonDate(at)
  }

  for (const clientId of new Set(clientIds)) {
    const list = obligations.get(clientId) ?? []
    let feed: HmrcFeed | null = null
    const fp = numbers.get(clientId) ?? null
    if (mode !== 'off' && fp !== null && confirmed[identityKey(environment, clientId)] === fp && filesFor(groups, filers, fp, clientId)) {
      // Rows for the number it has now, confirmed; on the pilot list unless every client is fed. An authorised row first.
      const rows = (relationships.get(clientId) ?? []).filter((r) => r.identifier_fp === fp && r.identity_confirmed_at !== null && (mode === 'all' || r.feeds_deadlines === 1))
      const row = rows.find((r) => r.state === 'ok') ?? rows.find((r) => FEED_STATE_OF[r.state] !== undefined)
      const state = row ? FEED_STATE_OF[row.state] : undefined
      if (state !== undefined) feed = { state, complete: state === 'ok' ? (complete.get(clientId) ?? null) : null, obligations: list, asAt: asAtOf(clientId) }
    }
    if (feed === null && fedBefore.has(clientId)) feed = { state: 'stopped', complete: null, obligations: list, asAt: asAtOf(clientId) }
    if (feed !== null) out.set(clientId, { hmrc: { vat: feed } })
  }
  return out
}

/** HMRC's obligations, as a source of facts for compliance's deadline rules. */
export function hmrcFactSource(o: FactOptions = {}): DeadlineFactSource {
  return { id: HMRC_FACT_SOURCE_ID, supply: (db, clientIds, today) => hmrcDeadlineFacts(db, clientIds, today, o) }
}

export const HMRC_FACT_SOURCE: DeadlineFactSource = hmrcFactSource()

// ── Identity (OD-49) ────────────────────────────────────────────────────────

export interface ReviewOptions {
  /** A client being deleted, left out of the count. */
  without?: number | null
}

export interface ReviewResult {
  shared: number
  groupMembers: number
  changed: number
}

/** Raises and resolves the identity issues (see the header); inside the caller's transaction, if any. */
export function reviewHmrcIdentities(db: Db, now: Date, o: ReviewOptions = {}): ReviewResult {
  const run = (): ReviewResult => {
    const result: ReviewResult = { shared: 0, groupMembers: 0, changed: 0 }
    const groups = liveByFingerprint(db, o.without ?? null)
    const filers = readMap<number>(db, FACT_KEYS.vatFilers)
    const sharedKeys = new Set<string>()
    const groupKeys = new Set<string>()
    for (const [fp, group] of groups) {
      if (group.length < 2) continue
      const filer = group.find((c) => c.id === filers[fp])
      for (const c of group) {
        if (filer === undefined) {
          const key = sharedIssueKey(c.id)
          sharedKeys.add(key)
          raiseIssue(
            db,
            {
              dedupeKey: key,
              source: 'hmrc',
              kind: 'vat_number_shared',
              severity: 'warning',
              title: `This VAT number is on ${group.length} clients. Choose the one that files.`,
              detail: `Until one is chosen, HMRC’s VAT returns feed none of them: ${group.map((g) => clientDisplayName(g)).join(', ')}.`,
              clientId: c.id,
              entity: 'client',
              entityId: c.id,
              field: 'vat_number'
            },
            now
          )
          result.shared++
        } else if (c.id !== filer.id) {
          const key = groupIssueKey(c.id)
          groupKeys.add(key)
          raiseIssue(
            db,
            {
              dedupeKey: key,
              source: 'hmrc',
              kind: 'vat_group_member',
              severity: 'info',
              title: `VAT group member (files under ${clientDisplayName(filer)})`,
              detail: 'HMRC’s VAT returns for this number feed the client that files, not this one.',
              clientId: c.id,
              entity: 'client',
              entityId: c.id,
              field: 'vat_number'
            },
            now
          )
          result.groupMembers++
        }
      }
    }
    resolveIssuesNotIn(db, 'hmrc-identity:shared:', sharedKeys, now)
    resolveIssuesNotIn(db, 'hmrc-identity:group:', groupKeys, now)

    // A VAT number that is no longer the one confirmed: the rows HMRC made under the old one, for a person to check.
    const confirmed = readMap<string>(db, FACT_KEYS.identities)
    const byClient = new Map<number, string[]>()
    for (const [key, fp] of Object.entries(confirmed)) {
      const m = /^(sandbox|production):(\d+):MTD-VAT$/.exec(key)
      if (m === null || typeof fp !== 'string') continue
      const list = byClient.get(Number(m[2]))
      if (list) list.push(fp)
      else byClient.set(Number(m[2]), [fp])
    }
    if (byClient.size > 0) {
      const ids = JSON.stringify([...byClient.keys()])
      const numbers = db.prepare(`SELECT id, vat_number FROM clients WHERE id IN (${IDS})`).all(ids) as Array<{ id: number; vat_number: string | null }>
      const changedClients = numbers.filter((c) => c.id !== o.without && !(byClient.get(c.id) ?? []).includes(vatFingerprint(c.vat_number) ?? '')).map((c) => c.id)
      if (changedClients.length > 0) {
        const rows = db
          .prepare(`SELECT id, client_id, status, period_end FROM deadlines WHERE kind = 'vat_return' AND rule GLOB ? AND client_id IN (${IDS}) ORDER BY client_id, period_end`)
          .all(HMRC_VAT_RULE, JSON.stringify(changedClients)) as Array<{ id: number; client_id: number; status: string; period_end: string }>
        for (const r of rows) {
          raiseIssue(
            db,
            {
              dedupeKey: changedIssueKey(r.client_id, r.id),
              source: 'hmrc',
              kind: 'hmrc_identifier_changed',
              severity: 'warning',
              title: r.status === 'filed' ? 'From the previous VAT number: this filed period came from HMRC’s record for the old number. Check it.' : 'These periods came from the previous VAT number. Check them.',
              clientId: r.client_id,
              entity: 'deadline',
              entityId: r.id
            },
            now
          )
          result.changed++
        }
      }
    }
    return result
  }
  return db.inTransaction ? run() : db.transaction(run)()
}

function assertManager(actor: Actor, what: string): void {
  if (!roleAtLeast(actor.role, 'manager')) throw new Error(`Only a manager or partner can ${what}.`)
}

export interface ConfirmIdentityInput {
  environment: HmrcEnvironment
  clientId: number
  now: Date
}

/**
 * A person confirms that the business HMRC returns for the client's VAT
 * number is this client (07 §27.1, OD-49): recorded on the client's VAT
 * relationships for that number, kept with the number's fingerprint, and
 * audited. Rows HMRC made under a number confirmed before are flagged
 * first (reviewHmrcIdentities), so a changed number never passes silently.
 */
export function confirmHmrcIdentity(db: Db, actor: Actor, i: ConfirmIdentityInput): void {
  assertManager(actor, 'confirm the business HMRC returns')
  db.transaction(() => {
    const client = db.prepare('SELECT id, code, name, vat_number FROM clients WHERE id = ?').get(i.clientId) as LiveClient | undefined
    if (client === undefined) throw new Error('That client does not exist.')
    const fp = vatFingerprint(client.vat_number)
    if (fp === null) throw new Error('The client has no VAT number HMRC’s VAT (MTD) service takes.')
    const at = i.now.toISOString()
    const r = db
      .prepare(
        `UPDATE hmrc_relationships SET identity_confirmed_by = ?, identity_confirmed_at = ?, updated_at = ?
         WHERE environment = ? AND client_id = ? AND service = 'MTD-VAT' AND identifier_fp = ?`
      )
      .run(actor.id, at, at, i.environment, i.clientId, fp)
    if (r.changes === 0) throw new Error('Check the client’s authorisation with HMRC for this VAT number first.')
    reviewHmrcIdentities(db, i.now)
    const confirmed = readMap<string>(db, FACT_KEYS.identities)
    const key = identityKey(i.environment, i.clientId)
    const before = confirmed[key] ?? null
    setSetting(db, GROUP, FACT_KEYS.identities, { ...confirmed, [key]: fp }, actor.id)
    recordChange(
      db,
      actor,
      {
        action: 'hmrc.confirmIdentity',
        entity: 'client',
        entityId: i.clientId,
        clientId: i.clientId,
        summary: before === null ? 'Confirmed the business HMRC returns for the VAT number is this client' : 'Confirmed the business HMRC returns for the new VAT number is this client',
        after: { environment: i.environment, service: 'MTD-VAT' }
      },
      i.now
    )
  })()
}

/**
 * A person names the client that files for a VAT number on more than one
 * live client (OD-49): only that one is fed; the others are flagged as VAT
 * group members. Audited; the issues follow at once.
 */
export function nameVatFilingClient(db: Db, actor: Actor, i: { clientId: number; now: Date }): void {
  assertManager(actor, 'choose the client that files')
  db.transaction(() => {
    const client = db.prepare('SELECT id, code, name, vat_number FROM clients WHERE id = ?').get(i.clientId) as LiveClient | undefined
    if (client === undefined) throw new Error('That client does not exist.')
    const fp = vatFingerprint(client.vat_number)
    if (fp === null) throw new Error('The client has no VAT number HMRC’s VAT (MTD) service takes.')
    if (!(liveByFingerprint(db).get(fp) ?? []).some((c) => c.id === i.clientId)) throw new Error('Only a client the practice acts for now can file.')
    setSetting(db, GROUP, FACT_KEYS.vatFilers, { ...readMap<number>(db, FACT_KEYS.vatFilers), [fp]: i.clientId }, actor.id)
    recordChange(db, actor, { action: 'hmrc.nameVatFiler', entity: 'client', entityId: i.clientId, clientId: i.clientId, summary: `Chose ${clientDisplayName(client)} as the client that files for its VAT number` }, i.now)
    reviewHmrcIdentities(db, i.now)
  })()
}
