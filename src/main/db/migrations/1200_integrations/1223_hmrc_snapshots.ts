/**
 * Exactly what HMRC returned to the sync (07 §27.2 row 1223, §27.1, §28,
 * §29.6, §26.6, OD-44, C10.3):
 *
 *  - hmrc_snapshots: one row per response the sync stored for a client,
 *    tax service (`MTD-VAT`, `MTD-IT`), endpoint and window, in one
 *    environment. The endpoint is HMRC's path template (identifiers as
 *    placeholders, as in `hmrc_api_log`), the request key is the query as
 *    sent, in a fixed order and without identifiers (`status=O`, or
 *    `from=2025-11-09&status=F&to=2026-11-08`; empty when there is none), and
 *    the window is the date range asked for, when there is one. The body is
 *    the response as HMRC sent it, unparsed, with its SHA-256 (the content
 *    hash) and the version of the parser that read it.
 *
 * Phase 1 of a look (§27.1) stores a client's responses as `pending`; the
 * plan is made from them in memory. Phase 2 marks them `accepted` (the one
 * accepted snapshot of the same client, endpoint and request before it
 * becomes `superseded`), or the circuit breaker leaves them `held` for a
 * partner, who accepts or rejects them. A body the parser refuses (partial
 * or malformed data, §28) is `rejected`, with why, and the accepted one
 * before it is kept. A `pending` snapshot left by a look that did not finish
 * is discarded at the next start. A response with the same content hash as
 * the accepted one writes nothing (§29.6). After a parser upgrade the stored
 * bodies are parsed again without calling HMRC.
 *
 * Bodies hold period keys and identifiers, so the explorer never browses the
 * table (P8.53a), and nothing outside the sync's store reads `body`. Nothing
 * references `deadlines`. A client deleted takes its snapshots with it
 * (§26.6); a run purged after 400 days leaves its snapshots, with no run.
 * Kept: per client, endpoint and request, the latest accepted, the latest
 * held and the two before (OD-44). Nothing existing is changed.
 */
import type { Migration } from '../../migrate'
import { NOW, dateCheck } from '../../sql'

const ENVIRONMENTS = ['sandbox', 'production'] as const
const SERVICES = ['MTD-VAT', 'MTD-IT'] as const
const STATES = ['pending', 'accepted', 'held', 'rejected', 'superseded'] as const

const list = (values: readonly string[]): string => values.map((v) => `'${v}'`).join(', ')
/** Six digits in a row (a VRN, a NINO's digits, a UTR) are refused where only a template or a query belongs. */
const noIdentifier = (column: string): string => `${column} NOT GLOB '*[0-9][0-9][0-9][0-9][0-9][0-9]*'`

export const migration1223HmrcSnapshots: Migration = {
  id: '1223_hmrc_snapshots',
  up(db) {
    db.exec(`
CREATE TABLE hmrc_snapshots (
  id INTEGER PRIMARY KEY,
  environment TEXT NOT NULL CHECK (environment IN (${list(ENVIRONMENTS)})),
  client_id INTEGER NOT NULL REFERENCES clients(id) ON DELETE CASCADE,
  service TEXT NOT NULL CHECK (service IN (${list(SERVICES)})),
  -- The look that fetched it; null once that run is purged (400 days).
  run_id INTEGER REFERENCES hmrc_sync_runs(id) ON DELETE SET NULL,
  -- HMRC's path template, e.g. '/organisations/vat/{vrn}/obligations'.
  endpoint TEXT NOT NULL CHECK (endpoint GLOB '/*' AND ${noIdentifier('endpoint')}),
  -- The query as sent, keys in order, no identifiers; '' when there is none.
  request_key TEXT NOT NULL DEFAULT '' CHECK (${noIdentifier('request_key')}),
  -- The date range asked for, both or neither.
  window_from TEXT ${dateCheck('window_from')},
  window_to TEXT ${dateCheck('window_to')},
  -- The response body exactly as HMRC sent it, and its SHA-256 (lower-case hex).
  body TEXT NOT NULL,
  content_hash TEXT NOT NULL CHECK (length(content_hash) = 64 AND content_hash NOT GLOB '*[^0-9a-f]*'),
  parser_version TEXT NOT NULL CHECK (length(parser_version) >= 1),
  state TEXT NOT NULL DEFAULT 'pending' CHECK (state IN (${list(STATES)})),
  -- Why the parser refused it; set exactly when rejected.
  reject_reason TEXT CHECK (reject_reason IS NULL OR length(trim(reject_reason)) BETWEEN 1 AND 500),
  -- Instants, ISO 8601 UTC: when it was fetched, and when it left pending.
  fetched_at TEXT NOT NULL DEFAULT ${NOW},
  decided_at TEXT,
  CHECK ((window_from IS NULL) = (window_to IS NULL)),
  CHECK (window_from IS NULL OR window_from <= window_to),
  CHECK ((state = 'rejected') = (reject_reason IS NOT NULL)),
  CHECK ((state = 'pending') = (decided_at IS NULL)),
  CHECK (decided_at IS NULL OR decided_at >= fetched_at)
) STRICT;
-- A client's snapshots by endpoint and request, for the content-hash check, the parser upgrade and the retention purge.
CREATE INDEX hmrc_snapshots_client ON hmrc_snapshots(client_id, environment, endpoint, request_key, state);
-- One accepted snapshot per client, endpoint and request: accepting a newer one supersedes it first.
CREATE UNIQUE INDEX hmrc_snapshots_one_accepted ON hmrc_snapshots(client_id, environment, endpoint, request_key) WHERE state = 'accepted';
-- A run's snapshots, for phase 2 and for discarding what an unfinished look left pending.
CREATE INDEX hmrc_snapshots_run ON hmrc_snapshots(run_id);
`)
  }
}
