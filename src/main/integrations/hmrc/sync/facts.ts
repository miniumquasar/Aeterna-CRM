/**
 * HMRC's obligations as a fact source for compliance's deadline rules
 * (07 §27.1 "what the engine is given", "identity: one VRN, one client",
 * "when the feed stops"; §26.1 compliance stays the only writer of
 * deadlines; §28 sandbox and production mixed up, a VRN or NINO corrected,
 * one VRN on two live clients; OD-47, OD-48, OD-49; C10.9, P8.59).
 *
 *   hmrcDeadlineFacts(db, clientIds, today, o)
 *       By client id, `{ hmrc: { vat: feed, itsa: feed } }` for each client
 *       HMRC feeds or once fed, each feed on its own (P8.80a); a client it
 *       never fed is left out (the rules alone). The VAT feed is described
 *       here; the Income Tax feed (P8.81a) under *Income Tax* below.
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
 *                       number it has now: the confirmation is kept on its
 *                       relationship row with the number's keyed fingerprint
 *                       (`identity_confirmed_fp`, OD-72), and the row feeds
 *                       only while that, its `identifier_fp` and the client's
 *                       number now are one. A changed number starts no feed
 *                       until it is confirmed again; no setting is read.
 *         one VRN       a VRN on two or more live clients feeds none of them
 *                       until a person names the client that files
 *                       (nameVatFilingClient()); then only that one.
 *         the feed      `ok` (or HMRC's refusal state: `not_authorised`,
 *                       `insolvent`, `not_found`, `not_enrolled`,
 *                       `no_obligations`) with the accepted obligations not
 *                       gone, and the window fetched in full when the
 *                       accepted pair (open and the windowed fetch) is there
 *                       (null otherwise, or for a refusal: never remove).
 *         gone          the obligations HMRC listed before and no longer
 *                       lists (`gone_since` set) go in the feed's `gone`
 *                       (left out when there are none), each with
 *                       `goneSince`, the London day of `gone_since`; never
 *                       in `obligations`, whose `goneSince` is null. Only so
 *                       the withdrawn flag can name the day (07 §27.4;
 *                       P8.59d). Income Tax the same.
 *         stopped       a client not fed now that has rows HMRC made
 *                       (rule `vat.hmrc@…`) gets its last accepted
 *                       obligations with state `stopped` and no window, so
 *                       the rules freeze them (OD-48): nothing deleted.
 *         as at         every feed, stopped or not, carries `asAt`, the
 *                       London day of the client's last accepted sync in the
 *                       environment (lastAcceptedSyncs(), one query: a look
 *                       in a run that ended `held` accepted nothing, so it
 *                       does not count; P8.59f), or null
 *                       when there is none: a day, never a time, so a second
 *                       supply the same day gives the same facts (P8.59b).
 *                       The look in progress counts as one once it has
 *                       accepted an obligations answer for the client (its
 *                       run still `running`, one query): its result row is
 *                       written only after the plan, so without it the
 *                       day's second look would name a later day than the
 *                       first and rewrite a frozen row's basis (P8.65d).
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
 *                                    VAT number is no longer the one confirmed
 *                                    (no relationship's `identity_confirmed_fp`
 *                                    is its number's); left for a person to
 *                                    resolve
 *       First it forgets a filing choice (`vat_filers`) whose client is being
 *       deleted, is gone or no longer holds the number, in the same change,
 *       so the remaining sharers are flagged `vat_number_shared` again and
 *       land in `replan` (OD-72, P8.59k).
 *
 *   sharedVatNumber(db, clientId)
 *       The live clients sharing the client's VAT number (id and display
 *       name, id order) and the one named to file, or null when no other
 *       live client holds it; for the identity preview (P8.62f). Never the
 *       VRN.
 *
 *   The feed setting (OD-47; 07 §27.1, §28, §29.4; C10.13a, P8.63a)
 *       feedsDeadlines(db)   `off`, `pilot` or `all`, as stored in Settings →
 *                            HMRC (settings.ts), with its resets checked:
 *                            the setting is kept with the basis it was moved
 *                            on under (environment, the connections' ARNs,
 *                            PARSER_VERSION, DEADLINE_RULES_VERSION). When any
 *                            of them differs now it goes back to `off`,
 *                            written and audited, until the next sign-off.
 *                            The environment switch resets it in settings.ts.
 *                            A `pilot` or `all` saved with no basis (a
 *                            restore, a hand edit, an older copy) has nothing
 *                            checked, so it is treated as changed: back to
 *                            `off`, written and audited ("no basis"). The
 *                            shadow look (shadowPlan()) never writes the
 *                            setting: it works under feedModeFor() instead.
 *       setFeed()            a partner, with the password just entered, moves
 *                            the setting. Moving on (to `pilot` from `off`,
 *                            or to `all`) needs a recorded sign-off
 *                            (shadow.ts, signOffShadow()) that counts now:
 *                            this environment, the rules and parser in use,
 *                            after the last reset and after every current
 *                            ARN was first connected; for `pilot` it covers
 *                            every client on the pilot list, for `all` it is
 *                            one for every client.
 *       setPilot()           the pilot list, `hmrc_relationships.
 *                            feeds_deadlines` (a client's confirmed VAT rows
 *                            in the environment): adding a client needs a
 *                            sign-off that counts and covers it; removing
 *                            does not.
 *       previewFeedChange(), previewPilotChange(), previewEnvironmentSwitch()
 *                            the count of rows that would be frozen (open
 *                            rows HMRC made, rule `vat.hmrc@…`, `mtd.hmrc@…`
 *                            or `sa.hmrc@…`, of clients whose feed of that
 *                            kind runs now and not after), shown before the
 *                            switch;
 *                            setFeed() and setPilot() return it too.
 *
 *   HMRC_FACT_SOURCE     the source compliance reads ('integrations.hmrc'),
 *                        registered from index.ts (registerHmrcDeadlineFacts).
 *
 *   Income Tax (`hmrc.itsa`, HmrcItsaFeed; 07 §27.1, §27.3; P8.81a)
 *       For a client with an `MTD-IT` relationship in the environment, under
 *       the same environment rule, setting and pilot list (the client's:
 *       setPilot() keeps it on the VAT rows; an Income Tax row marked counts
 *       too). Identity, as VAT's (OD-74 (b), P8.83b): a relationship row
 *       feeds only when a person has confirmed once
 *       (confirmHmrcIdentity() with the service `MTD-IT`) that the person
 *       HMRC returns for the NINO is this client, for the NINO the client
 *       has now: its `identifier_fp` and its `identity_confirmed_fp` are
 *       both the keyed fingerprint of that NINO (ninoFingerprint()). A
 *       changed NINO starts no feed, stops the old one and asks again; a
 *       row fed before P8.83b is not carried over. Until the confirmation
 *       the client has no Income Tax feed (the rules alone), or, where rows
 *       HMRC made exist, a `stopped` one; itsaFeedWaits() gives the reason,
 *       ITSA_CONFIRM_FIRST.
 *       The feed holds the accepted obligations not gone from
 *       `itsa_obligations` (each business's quarters and the year's tax
 *       return, with HMRC's due and received dates), the statuses per tax
 *       year from `itsa_status`, the agent type (one HMRC has not confirmed
 *       reads as supporting, as the sync reads it), the state from the
 *       relationship (`ok`, `not_enrolled` and `no_obligations` as the sync
 *       stores them, or a refusal state), the latest accepted quarterly
 *       answer's window (a tax year asked for whole) while `ok`, and `asAt`
 *       as for VAT. A client not fed now whose rows HMRC made (rule
 *       `mtd.hmrc@…` or `sa.hmrc@…`) gets them `stopped`, with no window.
 */
import { roleAtLeast, type Actor } from '@shared/domain/roles'
import { clientDisplayName, liveClientsSql } from '@shared/domain/client-status'
import { instantToLondonDate, todayInLondon, type CivilDate } from '@shared/domain/dates'
import {
  DEADLINE_RULES_VERSION,
  type HmrcFeed,
  type HmrcFeedState,
  type HmrcItsaFeed,
  type HmrcItsaObligation,
  type HmrcObligation,
  type ItsaYearStatus
} from '@shared/domain/deadlines'
import { vrnForMtd } from '@shared/domain/hmrc/identifiers'
import { recordChange } from '../../../access/audit'
import { raiseIssue, resolveIssuesNotIn } from '../../../access/issues'
import { runtimeInfo } from '../../../app/runtime'
import { requireRecentReauth, type ReauthContext } from '../../../auth/reauth'
import type { Db } from '../../../db/connection'
import type { ItsaObligationsRow, VatObligationsRow } from '../../../db/schema.generated'
import { getSetting, setSetting } from '../../../db/settings'
import { regenerateAllDeadlines, type DeadlineFactSource, type SuppliedDeadlineFacts } from '../../../records/compliance'
import { conflict, forbidden, invalid } from '../../../ipc/errors'
import { SEALED } from '../../../records/clients'
import { decryptField, fingerprintField } from '../../../security/field-crypto'
import { normaliseNino } from '../apis/agent-authorisation'
import { QUARTERLY_OBLIGATIONS_PATH } from '../apis/itsa/obligations'
import { OBLIGATIONS_PATH } from '../apis/vat'
import type { HmrcEnvironment } from '../config'
import { FINGERPRINT_CONTEXT } from '../relationships'
import { currentEnvironment, feedResetAt, GROUP, isFeedMode, KEYS, storedFeedMode, type FeedMode } from '../settings'
import { lastAcceptedSyncs } from './ledger'
import { signOffs, type ShadowSignOff } from './shadow'
import { PARSER_VERSION, type HmrcService } from './store'

export const HMRC_FACT_SOURCE_ID = 'integrations.hmrc'

export { FEED_MODES, type FeedMode } from '../settings'

/** The settings keys, in the 'hmrc' group. */
export const FACT_KEYS = {
  /** 'off', 'pilot' or 'all'; off until a recorded sign-off (P8.63a). Kept by settings.ts. */
  feedsDeadlines: KEYS.feedsDeadlines,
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
const HMRC_MTD_RULE = 'mtd.hmrc@*'
const HMRC_SA_RULE = 'sa.hmrc@*'
/** The rows HMRC made, of each feed's kinds; three GLOB parameters: the VAT, MTD update and Self Assessment rules. */
const HMRC_MADE_SQL = `(kind = 'vat_return' AND rule GLOB ?) OR (kind IN ('mtd_update', 'self_assessment') AND (rule GLOB ? OR rule GLOB ?))`

/** Who HMRC feeds now, its resets checked (see the header); `off` when nothing (or nothing valid) is saved. */
export function feedsDeadlines(db: Db, now: Date = new Date()): FeedMode {
  if (override !== null && override.db === db) return override.mode
  const mode = storedFeedMode(db)
  if (mode === 'off') return mode
  const basis = storedBasis(db)
  const reason = basis === null ? 'no basis' : staleReason(basis, feedBasis(db, currentEnvironment(db)))
  if (reason === null) return mode
  const reset = (): void => {
    setSetting(db, GROUP, KEYS.feedsDeadlines, 'off')
    setSetting(db, GROUP, KEYS.feedBasis, null)
    setSetting(db, GROUP, KEYS.feedResetAt, now.toISOString())
    recordChange(
      db,
      null,
      {
        action: 'hmrc.feedReset',
        entity: 'settings',
        entityId: `${GROUP}.${KEYS.feedsDeadlines}`,
        summary: `HMRC stopped feeding the deadlines until the next sign-off: ${RESET_WORDS[reason]}`,
        before: { mode, basis },
        after: { mode: 'off', reason }
      },
      now
    )
  }
  if (db.inTransaction) reset()
  else db.transaction(reset)()
  return 'off'
}

/** The mode the shadow look works under, in place of the saved setting; never written. */
let override: { db: Db; mode: FeedMode } | null = null

/**
 * Runs fn as if the feed setting were `mode`, without writing it (the shadow
 * look, shadowPlan(): the fact source reads this instead of the setting).
 */
export function feedModeFor<T>(db: Db, mode: FeedMode, fn: () => T): T {
  const before = override
  override = { db, mode }
  try {
    return fn()
  } finally {
    override = before
  }
}

// ── The feed setting (OD-47, P8.63a) ────────────────────────────────────────

/** What the feed setting was moved on under; a change in any of it returns the setting to `off`. */
export interface FeedBasis {
  environment: HmrcEnvironment
  /** The ARNs of the environment's connections (not disconnected), sorted. */
  arns: string[]
  parserVersion: string
  rulesVersion: string
}

export type FeedResetReason = 'environment' | 'arn' | 'parser' | 'rules' | 'no basis'

const RESET_WORDS: Readonly<Record<FeedResetReason, string>> = {
  environment: 'the HMRC environment changed',
  arn: 'the agent services account (ARN) changed',
  parser: 'the way HMRC’s answers are read changed',
  rules: 'the deadline rules changed',
  'no basis': 'it was saved without the sign-off it was moved on under'
}

/** The basis the setting would be moved on under now. */
export function feedBasis(db: Db, environment: HmrcEnvironment): FeedBasis {
  return { environment, arns: currentArns(db, environment).map((a) => a.arn), parserVersion: PARSER_VERSION, rulesVersion: DEADLINE_RULES_VERSION }
}

function storedBasis(db: Db): FeedBasis | null {
  const v = getSetting<unknown>(db, GROUP, KEYS.feedBasis)
  if (v === null || typeof v !== 'object' || Array.isArray(v)) return null
  const b = v as Partial<FeedBasis>
  return {
    environment: b.environment as HmrcEnvironment,
    arns: Array.isArray(b.arns) ? b.arns.map(String) : [],
    parserVersion: String(b.parserVersion ?? ''),
    rulesVersion: String(b.rulesVersion ?? '')
  }
}

/** Why the stored basis no longer holds, or null when it does. */
function staleReason(stored: FeedBasis, now: FeedBasis): FeedResetReason | null {
  if (stored.environment !== now.environment) return 'environment'
  if (JSON.stringify([...stored.arns].sort()) !== JSON.stringify(now.arns)) return 'arn'
  if (stored.parserVersion !== now.parserVersion) return 'parser'
  if (stored.rulesVersion !== now.rulesVersion) return 'rules'
  return null
}

/** The environment's connections that are not disconnected: their ARN and when it was first connected. */
function currentArns(db: Db, environment: HmrcEnvironment): Array<{ arn: string; since: string }> {
  return db
    .prepare(`SELECT arn, created_at AS since FROM hmrc_connections WHERE environment = ? AND status <> 'disconnected' ORDER BY arn`)
    .all(environment) as Array<{ arn: string; since: string }>
}

/** The sign-offs that count now (see the header), oldest first. */
export function signOffsThatCount(db: Db, environment: HmrcEnvironment = currentEnvironment(db)): ShadowSignOff[] {
  const resetAt = feedResetAt(db)
  const arns = currentArns(db, environment)
  return signOffs(db, environment).filter(
    (s) =>
      s.rulesVersion === DEADLINE_RULES_VERSION &&
      s.parserVersion === PARSER_VERSION &&
      (resetAt === null || Date.parse(s.at) > Date.parse(resetAt)) &&
      arns.every((a) => Date.parse(a.since) <= Date.parse(s.at))
  )
}

/** The pilot list: the clients with a VAT relationship in the environment that may feed (`feeds_deadlines = 1`), in id order. */
export function pilotClients(db: Db, environment: HmrcEnvironment = currentEnvironment(db)): number[] {
  return (
    db
      .prepare(`SELECT DISTINCT client_id AS id FROM hmrc_relationships WHERE environment = ? AND service = 'MTD-VAT' AND feeds_deadlines = 1 ORDER BY client_id`)
      .all(environment) as Array<{ id: number }>
  ).map((r) => r.id)
}

export interface FeedSettingView {
  mode: FeedMode
  environment: HmrcEnvironment
  pilot: number[]
  basis: FeedBasis | null
  resetAt: string | null
}

/** The feed setting as Settings → HMRC shows it (resets checked first). */
export function readFeedSetting(db: Db, now: Date = new Date()): FeedSettingView {
  const mode = feedsDeadlines(db, now)
  const environment = currentEnvironment(db)
  return { mode, environment, pilot: pilotClients(db, environment), basis: mode === 'off' ? null : storedBasis(db), resetAt: feedResetAt(db) }
}

export interface FeedChangeOptions extends FactOptions {
  now?: Date
}

/** The open rows HMRC made for clients whose feed of that kind runs now and would not after, each feed on its own: the rows that would be frozen. */
function frozenCount(db: Db, after: { mode: FeedMode; pilot?: ReadonlySet<number> }, o: FeedChangeOptions): number {
  const now = o.now ?? new Date()
  const candidates = (
    db.prepare(`SELECT DISTINCT client_id AS id FROM deadlines WHERE status = 'open' AND (${HMRC_MADE_SQL}) ORDER BY client_id`).all(HMRC_VAT_RULE, HMRC_MTD_RULE, HMRC_SA_RULE) as Array<{
      id: number
    }>
  ).map((r) => r.id)
  if (candidates.length === 0) return 0
  const today = todayInLondon(now)
  const live = (f: SuppliedDeadlineFacts | undefined, feed: 'vat' | 'itsa'): boolean => {
    const x = f?.hmrc?.[feed]
    return x !== undefined && x !== null && x.state !== 'stopped'
  }
  const before = hmrcDeadlineFacts(db, candidates, today, { packaged: o.packaged, now })
  const later = after.mode === 'off' ? new Map<number, SuppliedDeadlineFacts>() : hmrcDeadlineFacts(db, candidates, today, { packaged: o.packaged, mode: after.mode, pilot: after.pilot, now })
  const stops = (feed: 'vat' | 'itsa'): string => JSON.stringify(candidates.filter((id) => live(before.get(id), feed) && !live(later.get(id), feed)))
  const vat = stops('vat')
  const itsa = stops('itsa')
  if (vat === '[]' && itsa === '[]') return 0
  return (
    db
      .prepare(
        `SELECT COUNT(*) AS n FROM deadlines WHERE status = 'open' AND (
           (kind = 'vat_return' AND rule GLOB ? AND client_id IN (${IDS}))
           OR (kind IN ('mtd_update', 'self_assessment') AND (rule GLOB ? OR rule GLOB ?) AND client_id IN (${IDS})))`
      )
      .get(HMRC_VAT_RULE, vat, HMRC_MTD_RULE, HMRC_SA_RULE, itsa) as { n: number }
  ).n
}

/** How many rows would be frozen if the setting moved to `mode` (shown before the switch). */
export function previewFeedChange(db: Db, mode: FeedMode, o: FeedChangeOptions = {}): { frozen: number } {
  if (!isFeedMode(mode)) throw invalid('Choose off, the pilot clients or every client.', 'mode')
  return { frozen: frozenCount(db, { mode }, o) }
}

/** How many rows would be frozen if these clients left the pilot list. */
export function previewPilotChange(db: Db, remove: readonly number[], o: FeedChangeOptions = {}): { frozen: number } {
  const mode = feedsDeadlines(db, o.now)
  if (mode !== 'pilot') return { frozen: 0 }
  const gone = new Set(remove)
  return { frozen: frozenCount(db, { mode, pilot: new Set(pilotClients(db).filter((id) => !gone.has(id))) }, o) }
}

/** How many rows would be frozen by a switch of environment (every feed stops; the setting goes back to `off`). */
export function previewEnvironmentSwitch(db: Db, o: FeedChangeOptions = {}): { frozen: number } {
  return { frozen: frozenCount(db, { mode: 'off' }, o) }
}

/**
 * The rules run again at once for the clients a feed or pilot change touches,
 * with trigger `feed_setting`, so a plan the breaker holds is recorded under
 * it, not under the next check or look (07 §27.1, §27.2).
 */
function replanFor(db: Db, actor: Actor, now: Date, ids: ReadonlySet<number>): void {
  if (ids.size > 0) regenerateAllDeadlines(db, { actor, now, trigger: 'feed_setting' }, (row) => ids.has(row.id))
}

/** The clients with an HMRC relationship in the environment: the ones a move of the feed setting touches. */
function relatedClients(db: Db, environment: HmrcEnvironment): Set<number> {
  return new Set((db.prepare('SELECT DISTINCT client_id FROM hmrc_relationships WHERE environment = ?').all(environment) as { client_id: number }[]).map((r) => r.client_id))
}

const assertPartner = (actor: Actor, ctx: ReauthContext, what: string): void => {
  if (!roleAtLeast(actor.role, 'partner')) throw forbidden(`Only a partner can ${what}.`)
  requireRecentReauth(ctx, what)
}

const MODE_WORDS: Readonly<Record<FeedMode, string>> = { off: 'off (shadow mode)', pilot: 'the pilot clients', all: 'every client' }
const RANK: Readonly<Record<FeedMode, number>> = { off: 0, pilot: 1, all: 2 }

/** The clients on `wanted` no sign-off that counts covers. */
function uncovered(db: Db, environment: HmrcEnvironment, wanted: readonly number[]): number[] {
  const covered = new Set(signOffsThatCount(db, environment).flatMap((s) => s.clientIds))
  return wanted.filter((id) => !covered.has(id))
}

function clientNames(db: Db, ids: readonly number[]): string {
  const name = db.prepare('SELECT code, name FROM clients WHERE id = ?')
  const words = ids.slice(0, 3).map((id) => {
    const c = name.get(id) as { code: string; name: string } | undefined
    return c ? clientDisplayName(c) : `Client ${id}`
  })
  return `${words.join(', ')}${ids.length > 3 ? ` and ${ids.length - 3} more` : ''}`
}

/**
 * A partner, with the password just entered, moves the feed setting (see the
 * header). Returns the count of rows frozen by the move, worked out before it.
 */
export function setFeed(db: Db, actor: Actor, ctx: ReauthContext, i: { mode: FeedMode; now: Date }, o: FactOptions = {}): { mode: FeedMode; frozen: number } {
  assertPartner(actor, ctx, 'change who HMRC feeds the deadlines of')
  if (!isFeedMode(i.mode)) throw invalid('Choose off, the pilot clients or every client.', 'mode')
  return db.transaction(() => {
    const environment = currentEnvironment(db)
    const before = feedsDeadlines(db, i.now)
    if (before === i.mode) return { mode: before, frozen: 0 }
    if (RANK[i.mode] > RANK[before]) {
      if (i.mode === 'all') {
        if (!signOffsThatCount(db, environment).some((s) => s.scope === 'all'))
          throw conflict('HMRC can feed every client’s deadlines only after shadow mode is signed off for every client, with the rules and HMRC connection in use now.', 'mode')
      } else {
        const pilot = pilotClients(db, environment)
        if (pilot.length === 0) throw invalid('Add clients to the pilot first.', 'mode')
        const missing = uncovered(db, environment, pilot)
        if (missing.length > 0)
          throw conflict(`Shadow mode isn’t signed off for ${clientNames(db, missing)} with the rules and HMRC connection in use now. Sign it off first.`, 'mode')
      }
    }
    const frozen = frozenCount(db, { mode: i.mode }, { ...o, now: i.now })
    const basis = i.mode === 'off' ? null : feedBasis(db, environment)
    setSetting(db, GROUP, KEYS.feedsDeadlines, i.mode, actor.id)
    setSetting(db, GROUP, KEYS.feedBasis, basis, actor.id)
    recordChange(
      db,
      actor,
      {
        action: 'hmrc.setFeed',
        entity: 'settings',
        entityId: `${GROUP}.${KEYS.feedsDeadlines}`,
        summary: `HMRC now feeds the deadlines of ${MODE_WORDS[i.mode]}${frozen > 0 ? `; ${frozen} ${frozen === 1 ? 'row' : 'rows'} HMRC made frozen` : ''}`,
        before: { mode: before },
        after: { mode: i.mode, basis, frozen }
      },
      i.now
    )
    replanFor(db, actor, i.now, relatedClients(db, environment))
    return { mode: i.mode, frozen }
  })()
}

/**
 * A partner, with the password just entered, adds clients to the pilot list
 * or removes them (see the header). Returns how many were added and removed,
 * and the count of rows the removal froze, worked out before it.
 */
export function setPilot(
  db: Db,
  actor: Actor,
  ctx: ReauthContext,
  i: { add?: readonly number[] | null; remove?: readonly number[] | null; now: Date },
  o: FactOptions = {}
): { added: number; removed: number; frozen: number } {
  assertPartner(actor, ctx, 'change the pilot clients')
  const add = [...new Set(i.add ?? [])]
  const remove = [...new Set(i.remove ?? [])]
  for (const id of [...add, ...remove]) if (!Number.isInteger(id) || id <= 0) throw invalid('Choose clients from the list.', 'clientIds')
  if (add.some((id) => remove.includes(id))) throw invalid('A client can’t be added to the pilot and removed from it at once.', 'clientIds')
  return db.transaction(() => {
    const environment = currentEnvironment(db)
    const onList = new Set(pilotClients(db, environment))
    const toAdd = add.filter((id) => !onList.has(id))
    const toRemove = remove.filter((id) => onList.has(id))
    if (toAdd.length > 0) {
      const confirmed = db.prepare(`SELECT 1 FROM hmrc_relationships WHERE environment = ? AND client_id = ? AND service = 'MTD-VAT' AND identity_confirmed_fp = identifier_fp LIMIT 1`)
      const unconfirmed = toAdd.filter((id) => confirmed.get(environment, id) === undefined)
      if (unconfirmed.length > 0) throw invalid(`Confirm the business HMRC returns for ${clientNames(db, unconfirmed)} first.`, 'clientIds')
      const missing = uncovered(db, environment, toAdd)
      if (missing.length > 0)
        throw conflict(`Shadow mode isn’t signed off for ${clientNames(db, missing)} with the rules and HMRC connection in use now. Sign it off first.`, 'clientIds')
    }
    const frozen = toRemove.length > 0 ? previewPilotChange(db, toRemove, { ...o, now: i.now }).frozen : 0
    const at = i.now.toISOString()
    const set = db.prepare(
      `UPDATE hmrc_relationships SET feeds_deadlines = ?, updated_at = ? WHERE environment = ? AND client_id = ? AND service = 'MTD-VAT' AND (? = 0 OR identity_confirmed_fp = identifier_fp)`
    )
    for (const id of toAdd) set.run(1, at, environment, id, 1)
    for (const id of toRemove) set.run(0, at, environment, id, 0)
    if (toAdd.length + toRemove.length > 0)
      recordChange(
        db,
        actor,
        {
          action: 'hmrc.setPilot',
          entity: 'settings',
          entityId: `${GROUP}.pilot`,
          summary: [
            toAdd.length ? `Added ${clientNames(db, toAdd)} to HMRC’s pilot` : null,
            toRemove.length ? `Removed ${clientNames(db, toRemove)} from HMRC’s pilot` : null,
            frozen > 0 ? `${frozen} ${frozen === 1 ? 'row' : 'rows'} HMRC made frozen` : null
          ]
            .filter((w): w is string => w !== null)
            .join('; '),
          after: { environment, added: toAdd, removed: toRemove, frozen }
        },
        i.now
      )
    replanFor(db, actor, i.now, new Set([...toAdd, ...toRemove]))
    return { added: toAdd.length, removed: toRemove.length, frozen }
  })()
}

/** The keyed fingerprint of a VAT number as the relationships keep it, or null when it is not one HMRC's VAT (MTD) takes. */
export function vatFingerprint(vatNumber: string | null | undefined): string | null {
  const r = vrnForMtd(vatNumber)
  return r.ok ? fingerprintField(r.vrn, FINGERPRINT_CONTEXT['MTD-VAT']) : null
}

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

/** One live client sharing a VAT number, as a person sees it: never the number. */
export interface SharedVatClient {
  id: number
  /** 'Alder Bakeries Ltd (ALD001)'. */
  name: string
}

/** The live clients that share a client's VAT number, and the one named to file for it (07 §27.4, §28; OD-49). */
export interface SharedVatNumber {
  /** Every live client holding the number, this one among them, in id order. */
  clients: SharedVatClient[]
  /** The one named to file (nameVatFilingClient()), or null while none is. */
  filer: SharedVatClient | null
}

/**
 * Whether the client's VAT number is on other live clients too, counted by
 * the number's keyed fingerprint as the fact source counts them: null when
 * the client is alone on it, has no VAT number HMRC's VAT (MTD) takes, or is
 * not a live client itself. Writes nothing; the VRN never leaves this.
 */
export function sharedVatNumber(db: Db, clientId: number): SharedVatNumber | null {
  const own = db.prepare('SELECT vat_number FROM clients WHERE id = ?').get(clientId) as { vat_number: string | null } | undefined
  const fp = vatFingerprint(own?.vat_number)
  if (fp === null) return null
  const group = liveByFingerprint(db).get(fp) ?? []
  if (group.length < 2 || !group.some((c) => c.id === clientId)) return null
  const shown = (c: LiveClient): SharedVatClient => ({ id: c.id, name: clientDisplayName(c) })
  const filer = group.find((c) => c.id === readMap<number>(db, FACT_KEYS.vatFilers)[fp])
  return { clients: group.map(shown), filer: filer === undefined ? null : shown(filer) }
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
  /** The number's fingerprint the confirmation was given for; null while unconfirmed. */
  identity_confirmed_fp: string | null
  feeds_deadlines: number
  agent_type: 'main' | 'supporting' | null
}

/** A VAT obligation as vatFeeds reads it, its status narrowed to its values. */
type ObligationRow = Pick<VatObligationsRow, 'client_id' | 'period_start' | 'period_end' | 'due_date' | 'received_on' | 'period_key' | 'gone_since'> & {
  status: VatObligationsRow['status'] & ('open' | 'fulfilled')
}

export interface FactOptions {
  /** Whether this is an installed copy, or how to tell at each read; runtimeInfo().packaged unless the caller says. */
  packaged?: boolean | (() => boolean)
  /** The feed setting to work out the facts under instead of the one saved (the count of rows a switch would freeze). */
  mode?: FeedMode
  /** With `mode`: the pilot list to use instead of the one saved. */
  pilot?: ReadonlySet<number>
  /** When the setting's resets are checked; now unless the caller says. */
  now?: Date
}

/** One obligation as the rules take it: no period key, only its meaning. */
function obligationOf(r: ObligationRow): HmrcObligation {
  return {
    start: r.period_start as CivilDate,
    end: r.period_end as CivilDate,
    due: r.due_date as CivilDate,
    status: r.status,
    received: r.status === 'fulfilled' ? ((r.received_on as CivilDate | null) ?? null) : null,
    marker: r.period_key === '9999' ? 'final' : r.period_key === '0000' ? 'outside' : null,
    goneSince: goneDay(r.gone_since)
  }
}

/** The London day HMRC stopped listing an obligation (`gone_since`, an instant), or null while it lists it (P8.59d). */
function goneDay(goneSince: string | null): CivilDate | null {
  return goneSince === null ? null : instantToLondonDate(goneSince)
}

/** A client's obligations split into the ones HMRC lists and the ones it no longer lists (`gone`, kept only when there are any). */
function listedAndGone<T extends HmrcObligation>(all: readonly T[]): { obligations: T[]; gone?: T[] } {
  const obligations = all.filter((o) => o.goneSince === null)
  const gone = all.filter((o) => o.goneSince !== null)
  return gone.length > 0 ? { obligations, gone } : { obligations }
}

/** HMRC's obligations for these clients, as the deadline rules take them, by client id (see the header). */
export function hmrcDeadlineFacts(db: Db, clientIds: readonly number[], _today: CivilDate, o: FactOptions = {}): Map<number, SuppliedDeadlineFacts> {
  const out = new Map<number, SuppliedDeadlineFacts>()
  if (clientIds.length === 0) return out
  const environment = currentEnvironment(db)
  const packaged = typeof o.packaged === 'function' ? o.packaged() : (o.packaged ?? runtimeInfo().packaged)
  if (environment === 'sandbox' && packaged) return out
  let mode: FeedMode | undefined
  const c: Ctx = { db, environment, ids: JSON.stringify(clientIds), o, modeNow: () => (mode ??= o.mode ?? feedsDeadlines(db, o.now)) }
  const vat = vatFeeds(c, clientIds)
  const itsa = itsaFeeds(c, clientIds)
  for (const clientId of new Set(clientIds)) {
    const v = vat.get(clientId)
    const i = itsa.get(clientId)
    if (v === undefined && i === undefined) continue
    out.set(clientId, { hmrc: { ...(v !== undefined ? { vat: v } : {}), ...(i !== undefined ? { itsa: i } : {}) } })
  }
  return out
}

/** What both feeds are read under. */
interface Ctx {
  db: Db
  environment: HmrcEnvironment
  /** The client ids, as JSON for `json_each`. */
  ids: string
  o: FactOptions
  /** The feed setting, read once and only when a feed needs it. */
  modeNow: () => FeedMode
}

/**
 * The London day of each client's last accepted sync of `service` (07 §27.1, *When the feed stops*): one query for them all,
 * and one for the look in progress that has accepted the client's obligations, whose result row comes after the plan (P8.65d).
 */
function asAtDays(c: Ctx, service: HmrcService, endpoint: string): (clientId: number) => CivilDate | null {
  const synced = lastAcceptedSyncs(c.db, c.environment, service)
  const looking = new Map(
    (
      c.db
        .prepare(
          `SELECT n.client_id AS clientId, max(s.started_at) AS at FROM hmrc_snapshots n JOIN hmrc_sync_runs s ON s.id = n.run_id
           WHERE n.environment = ? AND n.service = ? AND n.endpoint = ? AND n.state = 'accepted' AND s.outcome = 'running' AND n.client_id IN (${IDS})
           GROUP BY n.client_id`
        )
        .all(c.environment, service, endpoint, c.ids) as Array<{ clientId: number; at: string }>
    ).map((r) => [r.clientId, r.at])
  )
  return (clientId) => {
    const at = [synced.get(clientId), looking.get(clientId)].filter((t): t is string => t !== undefined).sort((a, b) => Date.parse(b) - Date.parse(a))[0]
    return at === undefined ? null : instantToLondonDate(at)
  }
}

/** Rows grouped by client id, in the order read. */
function byClient<R extends { client_id: number }, T>(rows: readonly R[], map: (r: R) => T): Map<number, T[]> {
  const out = new Map<number, T[]>()
  for (const r of rows) {
    const list = out.get(r.client_id)
    if (list) list.push(map(r))
    else out.set(r.client_id, [map(r)])
  }
  return out
}

/** The VAT feeds, by client id (see the header). */
function vatFeeds(c: Ctx, clientIds: readonly number[]): Map<number, HmrcFeed> {
  const { db, environment, ids, o } = c
  const out = new Map<number, HmrcFeed>()
  // Only clients HMRC returned something for, or whose deadlines HMRC once made, can have a feed.
  const obligations = byClient(
    db
      .prepare(
        `SELECT client_id, period_start, period_end, due_date, status, received_on, period_key, gone_since FROM vat_obligations
         WHERE environment = ? AND client_id IN (${IDS}) ORDER BY client_id, period_end, period_start`
      )
      .all(environment, ids) as ObligationRow[],
    obligationOf
  )
  const fedBefore = new Set(
    (db.prepare(`SELECT DISTINCT client_id FROM deadlines WHERE kind = 'vat_return' AND rule GLOB ? AND client_id IN (${IDS})`).all(HMRC_VAT_RULE, ids) as Array<{ client_id: number }>).map(
      (r) => r.client_id
    )
  )
  // A client whose obligations are all gone counts as one HMRC returned nothing for, as before P8.59d.
  if (![...obligations.values()].some((l) => l.some((o) => o.goneSince === null)) && fedBefore.size === 0) return out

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

  const relationships = relationshipsOf(c, 'MTD-VAT')
  const numbers = new Map(
    (db.prepare(`SELECT id, vat_number FROM clients WHERE id IN (${IDS})`).all(ids) as Array<{ id: number; vat_number: string | null }>).map((r) => [r.id, vatFingerprint(r.vat_number)])
  )
  const mode = c.modeNow()
  const onPilot = (clientId: number, r: RelationshipFacts): boolean => (o.mode !== undefined && o.pilot !== undefined ? o.pilot.has(clientId) : r.feeds_deadlines === 1)
  const filers = readMap<number>(db, FACT_KEYS.vatFilers)
  const groups = liveByFingerprint(db)
  const asAtOf = asAtDays(c, 'MTD-VAT', OBLIGATIONS_PATH)

  for (const clientId of new Set(clientIds)) {
    const list = listedAndGone(obligations.get(clientId) ?? [])
    let feed: HmrcFeed | null = null
    const fp = numbers.get(clientId) ?? null
    if (mode !== 'off' && fp !== null && filesFor(groups, filers, fp, clientId)) {
      // Rows for the number it has now, confirmed; on the pilot list unless every client is fed. An authorised row first.
      const rows = (relationships.get(clientId) ?? []).filter((r) => r.identifier_fp === fp && r.identity_confirmed_fp === fp && (mode === 'all' || onPilot(clientId, r)))
      const row = rows.find((r) => r.state === 'ok') ?? rows.find((r) => FEED_STATE_OF[r.state] !== undefined)
      const state = row ? FEED_STATE_OF[row.state] : undefined
      if (state !== undefined) feed = { state, complete: state === 'ok' ? (complete.get(clientId) ?? null) : null, ...list, asAt: asAtOf(clientId) }
    }
    if (feed === null && fedBefore.has(clientId)) feed = { state: 'stopped', complete: null, ...list, asAt: asAtOf(clientId) }
    if (feed !== null) out.set(clientId, feed)
  }
  return out
}

/** The clients' relationships for one service in the environment, by client id, in id order. */
function relationshipsOf(c: Ctx, service: HmrcService): Map<number, RelationshipFacts[]> {
  return byClient(
    c.db
      .prepare(
        `SELECT client_id, identifier_fp, state, identity_confirmed_fp, feeds_deadlines, agent_type FROM hmrc_relationships
         WHERE environment = ? AND service = ? AND client_id IN (${IDS}) ORDER BY client_id, id`
      )
      .all(c.environment, service, c.ids) as RelationshipFacts[],
    (r) => r
  )
}

/** An Income Tax obligation as itsaFeeds reads it, its kind and status narrowed to their values. */
type ItsaObligationRow = Pick<ItsaObligationsRow, 'client_id' | 'tax_year' | 'business_id' | 'period_start' | 'period_end' | 'due_date' | 'received_on' | 'gone_since'> & {
  kind: ItsaObligationsRow['kind'] & ('quarterly' | 'tax_return')
  status: ItsaObligationsRow['status'] & ('open' | 'fulfilled')
}

/** One Income Tax obligation as the rules take it: HMRC's business id stays (a slot counts its businesses). */
function itsaObligationOf(r: ItsaObligationRow): HmrcItsaObligation {
  return {
    kind: r.kind,
    taxYear: r.tax_year,
    business: r.kind === 'quarterly' ? r.business_id : null,
    start: r.period_start as CivilDate,
    end: r.period_end as CivilDate,
    due: r.due_date as CivilDate,
    status: r.status,
    received: r.status === 'fulfilled' ? ((r.received_on as CivilDate | null) ?? null) : null,
    goneSince: goneDay(r.gone_since)
  }
}

/** The keyed fingerprint of a client's sealed NINO as the relationships keep it, or null when it has none HMRC takes (or it can't be opened). */
export function ninoFingerprint(ninoEnc: string | null | undefined): string | null {
  try {
    const nino = decryptField(ninoEnc, SEALED.clientNino)
    return nino === null ? null : fingerprintField(normaliseNino(nino), FINGERPRINT_CONTEXT['MTD-IT'])
  } catch {
    return null
  }
}

/** The Income Tax feeds, by client id (see the header, *Income Tax*). One query per table for every client together. */
function itsaFeeds(c: Ctx, clientIds: readonly number[]): Map<number, HmrcItsaFeed> {
  const { db, environment, ids, o } = c
  const out = new Map<number, HmrcItsaFeed>()
  const relationships = relationshipsOf(c, 'MTD-IT')
  const fedBefore = new Set(
    (
      db
        .prepare(`SELECT DISTINCT client_id FROM deadlines WHERE kind IN ('mtd_update', 'self_assessment') AND (rule GLOB ? OR rule GLOB ?) AND client_id IN (${IDS})`)
        .all(HMRC_MTD_RULE, HMRC_SA_RULE, ids) as Array<{ client_id: number }>
    ).map((r) => r.client_id)
  )
  if (relationships.size === 0 && fedBefore.size === 0) return out

  const obligations = byClient(
    db
      .prepare(
        `SELECT client_id, kind, tax_year, business_id, period_start, period_end, due_date, status, received_on, gone_since FROM itsa_obligations
         WHERE environment = ? AND client_id IN (${IDS}) ORDER BY client_id, period_end, period_start, kind, business_id`
      )
      .all(environment, ids) as ItsaObligationRow[],
    itsaObligationOf
  )
  const statuses = byClient(
    db.prepare(`SELECT client_id, tax_year, status FROM itsa_status WHERE environment = ? AND client_id IN (${IDS}) ORDER BY client_id, tax_year`).all(environment, ids) as Array<{
      client_id: number
      tax_year: string
      status: ItsaYearStatus
    }>,
    (r) => ({ taxYear: r.tax_year, status: r.status })
  )
  // The window fetched in full: the latest accepted quarterly answer, a tax year asked for whole (store.ts).
  const complete = new Map<number, { from: CivilDate; to: CivilDate }>()
  for (const h of db
    .prepare(
      `SELECT client_id, window_from, window_to FROM hmrc_snapshots
       WHERE environment = ? AND service = 'MTD-IT' AND endpoint = ? AND state = 'accepted' AND window_from IS NOT NULL AND window_to IS NOT NULL AND client_id IN (${IDS})
       ORDER BY client_id, window_to, window_from`
    )
    .all(environment, QUARTERLY_OBLIGATIONS_PATH, ids) as Array<{ client_id: number; window_from: string; window_to: string }>) {
    complete.set(h.client_id, { from: h.window_from as CivilDate, to: h.window_to as CivilDate })
  }
  const ninos = new Map(
    (db.prepare(`SELECT id, nino_enc FROM clients WHERE id IN (${IDS})`).all(ids) as Array<{ id: number; nino_enc: string | null }>).map((r) => [r.id, ninoFingerprint(r.nino_enc)])
  )
  // The pilot list is the client's: setPilot() keeps it on the VAT rows, and an Income Tax row marked counts too.
  const piloted: ReadonlySet<number> =
    o.mode !== undefined && o.pilot !== undefined
      ? o.pilot
      : new Set(
          (
            db.prepare(`SELECT DISTINCT client_id FROM hmrc_relationships WHERE environment = ? AND feeds_deadlines = 1 AND client_id IN (${IDS})`).all(environment, ids) as Array<{
              client_id: number
            }>
          ).map((r) => r.client_id)
        )
  const asAtOf = asAtDays(c, 'MTD-IT', QUARTERLY_OBLIGATIONS_PATH)
  const mode = c.modeNow()

  for (const clientId of new Set(clientIds)) {
    const own = relationships.get(clientId) ?? []
    if (own.length === 0 && !fedBefore.has(clientId)) continue
    const fp = ninos.get(clientId) ?? null
    // Rows for the NINO it has now, confirmed (OD-74 (b)); on the pilot list unless every client is fed. An authorised row first.
    const rows = mode !== 'off' && fp !== null && (mode === 'all' || piloted.has(clientId)) ? own.filter((r) => r.identifier_fp === fp && r.identity_confirmed_fp === fp) : []
    const row = rows.find((r) => r.state === 'ok') ?? rows.find((r) => FEED_STATE_OF[r.state] !== undefined)
    const state = row ? FEED_STATE_OF[row.state] : undefined
    if (state === undefined && !fedBefore.has(clientId)) continue
    // An agent type HMRC has not confirmed reads as supporting, as the sync reads it.
    const agentType = (row ?? own.find((r) => r.agent_type !== null))?.agent_type === 'main' ? 'main' : 'supporting'
    const base = { ...listedAndGone(obligations.get(clientId) ?? []), statuses: statuses.get(clientId) ?? [], agentType, asAt: asAtOf(clientId) } as const
    out.set(clientId, state !== undefined ? { ...base, state, complete: state === 'ok' ? (complete.get(clientId) ?? null) : null } : { ...base, state: 'stopped', complete: null })
  }
  return out
}

/** Why an Income Tax feed waits for a person (OD-74 (b)). */
export const ITSA_CONFIRM_FIRST = 'Confirm the person HMRC returns first'

/**
 * ITSA_CONFIRM_FIRST while the client has an `MTD-IT` relationship in the
 * environment for the NINO it has now that no person has confirmed for that
 * NINO: its Income Tax feed is stopped until someone does. Null otherwise
 * (confirmed, no relationship for the NINO, or no NINO HMRC takes).
 */
export function itsaFeedWaits(db: Db, environment: HmrcEnvironment, clientId: number): string | null {
  const client = db.prepare('SELECT nino_enc FROM clients WHERE id = ?').get(clientId) as { nino_enc: string | null } | undefined
  const fp = ninoFingerprint(client?.nino_enc)
  if (fp === null) return null
  const rows = db
    .prepare(`SELECT identity_confirmed_fp AS confirmed FROM hmrc_relationships WHERE environment = ? AND client_id = ? AND service = 'MTD-IT' AND identifier_fp = ?`)
    .all(environment, clientId, fp) as Array<{ confirmed: string | null }>
  return rows.length > 0 && !rows.some((r) => r.confirmed === fp) ? ITSA_CONFIRM_FIRST : null
}

/** HMRC's obligations, as a source of facts for compliance's deadline rules. */
export function hmrcFactSource(o: Pick<FactOptions, 'packaged'> = {}): DeadlineFactSource {
  // The parser version goes with the source, so the six-hourly check after an upgrade runs as `parser_upgrade` (07 §27.1).
  return { id: HMRC_FACT_SOURCE_ID, version: PARSER_VERSION, supply: (db, clientIds, today) => hmrcDeadlineFacts(db, clientIds, today, { packaged: o.packaged }) }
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
  /**
   * The live clients whose shared or group state changed in this review (a
   * `vat_number_shared` or `vat_group_member` issue raised or resolved), in
   * id order, the client left out by `without` excepted: their deadlines
   * are re-planned by the caller at once, not at the next six-hourly check
   * (07 §27.1, §28; P8.59g).
   */
  replan: number[]
}

/** Each client's open shared or group issue, by its key's prefix. */
function identityStates(db: Db): Map<number, 'shared' | 'group'> {
  const rows = db
    .prepare("SELECT dedupe_key FROM data_issues WHERE (dedupe_key LIKE 'hmrc-identity:shared:%' OR dedupe_key LIKE 'hmrc-identity:group:%') AND status IN ('open', 'in_progress')")
    .all() as Array<{ dedupe_key: string }>
  const out = new Map<number, 'shared' | 'group'>()
  for (const { dedupe_key } of rows) {
    const m = /^hmrc-identity:(shared|group):(\d+)$/.exec(dedupe_key)
    if (m) out.set(Number(m[2]), m[1] as 'shared' | 'group')
  }
  return out
}

/**
 * The filing choices that still stand, the rest forgotten in the same change
 * (OD-72): one whose client is being deleted (`without`), no longer exists or
 * no longer holds the number is removed from `vat_filers`. A client that only
 * stopped being live keeps its entry (it feeds nobody meanwhile: filesFor()).
 */
function keptVatFilers(db: Db, without: number | null): Record<string, number> {
  const filers = readMap<number>(db, FACT_KEYS.vatFilers)
  const entries = Object.entries(filers)
  if (entries.length === 0) return filers
  const numbers = new Map(
    (db.prepare(`SELECT id, vat_number FROM clients WHERE id IN (${IDS})`).all(JSON.stringify(entries.map(([, id]) => id))) as Array<{ id: number; vat_number: string | null }>).map((r) => [
      r.id,
      vatFingerprint(r.vat_number)
    ])
  )
  const kept = entries.filter(([fp, id]) => id !== without && numbers.get(id) === fp)
  if (kept.length === entries.length) return filers
  const out = Object.fromEntries(kept)
  setSetting(db, GROUP, FACT_KEYS.vatFilers, out)
  return out
}

/** Raises and resolves the identity issues (see the header); inside the caller's transaction, if any. */
export function reviewHmrcIdentities(db: Db, now: Date, o: ReviewOptions = {}): ReviewResult {
  const run = (): ReviewResult => {
    const result: ReviewResult = { shared: 0, groupMembers: 0, changed: 0, replan: [] }
    const before = identityStates(db)
    const groups = liveByFingerprint(db, o.without ?? null)
    const filers = keptVatFilers(db, o.without ?? null)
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
    const after = identityStates(db)
    result.replan = [...new Set([...before.keys(), ...after.keys()])]
      .filter((id) => id !== o.without && before.get(id) !== after.get(id))
      .sort((a, b) => a - b)

    // A VAT number that is no longer the one confirmed: the rows HMRC made under the old one, for a person to check.
    const byClient = new Map<number, string[]>()
    for (const r of db
      .prepare(`SELECT client_id, identity_confirmed_fp AS fp FROM hmrc_relationships WHERE service = 'MTD-VAT' AND identity_confirmed_fp IS NOT NULL ORDER BY client_id, id`)
      .all() as Array<{ client_id: number; fp: string }>) {
      const list = byClient.get(r.client_id)
      if (list) list.push(r.fp)
      else byClient.set(r.client_id, [r.fp])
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
  /** The service the confirmation is for; VAT unless the caller says. */
  service?: HmrcService
  now: Date
}

/** The words of a confirmation, by service. */
const CONFIRM_WORDS: Readonly<Record<HmrcService, { what: string; noNumber: string; number: string; first: string; again: string }>> = {
  'MTD-VAT': {
    what: 'confirm the business HMRC returns',
    noNumber: 'The client has no VAT number HMRC’s VAT (MTD) service takes.',
    number: 'VAT number',
    first: 'Confirmed the business HMRC returns for the VAT number is this client',
    again: 'Confirmed the business HMRC returns for the new VAT number is this client'
  },
  'MTD-IT': {
    what: 'confirm the person HMRC returns',
    noNumber: 'The client has no National Insurance number HMRC’s Income Tax (MTD) service takes.',
    number: 'National Insurance number',
    first: 'Confirmed the person HMRC returns for the National Insurance number is this client',
    again: 'Confirmed the person HMRC returns for the new National Insurance number is this client'
  }
}

/**
 * A person confirms that the business HMRC returns for the client's VAT
 * number is this client (07 §27.1, OD-49), or, with the service `MTD-IT`,
 * that the person HMRC returns for its NINO is (OD-74 (b)): who, when and the number's
 * fingerprint, written in one statement on the client's relationships of that service
 * for that number (OD-72; no setting is touched), and audited. Rows HMRC made under a VAT number confirmed before are flagged
 * first (reviewHmrcIdentities), so a changed number never passes silently.
 */
export function confirmHmrcIdentity(db: Db, actor: Actor, i: ConfirmIdentityInput): void {
  const service: HmrcService = i.service === 'MTD-IT' ? 'MTD-IT' : 'MTD-VAT'
  const words = CONFIRM_WORDS[service]
  assertManager(actor, words.what)
  db.transaction(() => {
    const client = db.prepare('SELECT id, code, name, vat_number, nino_enc FROM clients WHERE id = ?').get(i.clientId) as (LiveClient & { nino_enc: string | null }) | undefined
    if (client === undefined) throw new Error('That client does not exist.')
    const fp = service === 'MTD-IT' ? ninoFingerprint(client.nino_enc) : vatFingerprint(client.vat_number)
    if (fp === null) throw new Error(words.noNumber)
    const at = i.now.toISOString()
    const before = db
      .prepare(`SELECT 1 FROM hmrc_relationships WHERE environment = ? AND client_id = ? AND service = ? AND identity_confirmed_fp IS NOT NULL LIMIT 1`)
      .get(i.environment, i.clientId, service)
    if (db.prepare(`SELECT 1 FROM hmrc_relationships WHERE environment = ? AND client_id = ? AND service = ? AND identifier_fp = ? LIMIT 1`).get(i.environment, i.clientId, service, fp) === undefined)
      throw new Error(`Check the client’s authorisation with HMRC for this ${words.number} first.`)
    // Before the new confirmation replaces the old one: the rows HMRC made under the VAT number confirmed before are flagged.
    if (service === 'MTD-VAT') reviewHmrcIdentities(db, i.now)
    db.prepare(
      `UPDATE hmrc_relationships SET identity_confirmed_by = ?, identity_confirmed_at = ?, identity_confirmed_fp = ?, updated_at = ?
       WHERE environment = ? AND client_id = ? AND service = ? AND identifier_fp = ?`
    ).run(actor.id, at, fp, at, i.environment, i.clientId, service, fp)
    recordChange(
      db,
      actor,
      {
        action: 'hmrc.confirmIdentity',
        entity: 'client',
        entityId: i.clientId,
        clientId: i.clientId,
        summary: before === undefined ? words.first : words.again,
        after: { environment: i.environment, service }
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
