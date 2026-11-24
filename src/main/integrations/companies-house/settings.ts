/**
 * Settings → Companies House, as stored: the firm's API key and the
 * streaming key (each sealed with field-crypto, recorded in the audit log
 * only as a fingerprint), the daily check on or off, streaming on or off and
 * which streams, where the daily check got to and where each stream had
 * reached. All in the settings table under the 'companiesHouse' group.
 */
import type { ChLastRun, ChSettings, ChSettingsInput, ChStreamEndpoint } from '@shared/contracts/integrations'
import { DEFAULT_STREAMS, isStreamEndpoint } from '@shared/domain/companies-house'
import { roleAtLeast, type Actor } from '@shared/domain/roles'
import { changedFields, recordChange } from '../../access/audit'
import type { Db } from '../../db/connection'
import { getSetting, setSetting } from '../../db/settings'
import { invalid } from '../../ipc/errors'
import { decryptField, encryptField } from '../../security/field-crypto'

export const GROUP = 'companiesHouse'

/** The field-crypto contexts the keys are sealed with. */
export const SEALED_API_KEY = 'companies_house.api_key'
export const SEALED_STREAM_KEY = 'companies_house.stream_key'

const KEYS = {
  apiKey: 'api_key_enc',
  streamKey: 'stream_key_enc',
  dailyCheck: 'daily_check',
  streamingEnabled: 'streaming_enabled',
  streams: 'streams',
  lastRun: 'last_run',
  timepoints: 'stream_timepoints'
} as const

const sealed = (db: Db, key: string): string | null => {
  const v = getSetting<string | null>(db, GROUP, key)
  return typeof v === 'string' && v ? v : null
}

function opened(db: Db, key: string, context: string): string | null {
  const stored = sealed(db, key)
  if (!stored) return null
  try {
    return decryptField(stored, context)
  } catch {
    // Sealed under another database key (a restore from another PC): as good as no key.
    return null
  }
}

/** The firm's REST API key, or null. */
export const apiKey = (db: Db): string | null => opened(db, KEYS.apiKey, SEALED_API_KEY)
/** The streaming key, or null. */
export const streamKey = (db: Db): string | null => opened(db, KEYS.streamKey, SEALED_STREAM_KEY)

export const dailyCheckOn = (db: Db): boolean => getSetting<boolean>(db, GROUP, KEYS.dailyCheck) !== false
export const streamingOn = (db: Db): boolean => getSetting<boolean>(db, GROUP, KEYS.streamingEnabled) === true

export function chosenStreams(db: Db): ChStreamEndpoint[] {
  const v = getSetting<unknown>(db, GROUP, KEYS.streams)
  if (!Array.isArray(v)) return [...DEFAULT_STREAMS]
  const out = v.filter(isStreamEndpoint)
  return out
}

/** The last four characters, so a person can tell which key is saved without seeing it. */
const hint = (key: string | null): string | null => (key && key.length >= 8 ? `…${key.slice(-4)}` : key ? '…' : null)

export function readSettings(db: Db, actor: Actor | null): ChSettings {
  const rest = apiKey(db)
  const stream = streamKey(db)
  return {
    apiKey: { set: rest !== null, hint: hint(rest) },
    dailyCheck: dailyCheckOn(db),
    streaming: { enabled: streamingOn(db), key: { set: stream !== null, hint: hint(stream) }, streams: chosenStreams(db) },
    canChange: !!actor && roleAtLeast(actor.role, 'manager')
  }
}

const KEY_SHAPE = /^[A-Za-z0-9_\-+/=.]{16,200}$/

/** A key as typed, tidied; refused when it can't be one. */
export function cleanKey(value: unknown, field: string, what: string): string {
  if (typeof value !== 'string') throw invalid(`Enter ${what}.`, field)
  const key = value.trim()
  if (!key) throw invalid(`Enter ${what}.`, field)
  if (!KEY_SHAPE.test(key)) throw invalid(`That doesn’t look like ${what}: keys are letters, digits and a few symbols, with no spaces.`, field)
  return key
}

export interface SaveOutcome {
  settings: ChSettings
  apiKeyChanged: boolean
  streamChanged: boolean
}

/** Saves what the screen sent (left out: kept), recording the change with the keys only as fingerprints. Managers and partners. */
export function saveSettings(db: Db, actor: Actor, input: ChSettingsInput | undefined, now: Date): SaveOutcome {
  if (!roleAtLeast(actor.role, 'manager')) throw invalid('Only a manager or a partner can change the Companies House settings.')
  const body = (input && typeof input === 'object' ? input : {}) as Record<string, unknown>
  const before = snapshot(db)
  const after = { ...before }
  if ('apiKey' in body) after.api_key_enc = body.apiKey === null || body.apiKey === '' ? null : encryptField(cleanKey(body.apiKey, 'apiKey', 'the Companies House API key'), SEALED_API_KEY)
  if ('streamKey' in body) after.stream_key_enc = body.streamKey === null || body.streamKey === '' ? null : encryptField(cleanKey(body.streamKey, 'streamKey', 'the streaming key'), SEALED_STREAM_KEY)
  if ('dailyCheck' in body) {
    if (typeof body.dailyCheck !== 'boolean') throw invalid('The daily check is on or off.', 'dailyCheck')
    after.daily_check = body.dailyCheck
  }
  if ('streamingEnabled' in body) {
    if (typeof body.streamingEnabled !== 'boolean') throw invalid('Streaming is on or off.', 'streamingEnabled')
    after.streaming_enabled = body.streamingEnabled
  }
  if ('streams' in body) {
    if (!Array.isArray(body.streams) || !body.streams.every(isStreamEndpoint)) throw invalid('Choose streams from the list.', 'streams')
    after.streams = [...new Set(body.streams as ChStreamEndpoint[])]
  }
  const diff = changedFields(before, after)
  if (Object.keys(diff).length) {
    db.transaction(() => {
      if ('api_key_enc' in diff) setSetting(db, GROUP, KEYS.apiKey, after.api_key_enc, actor.id)
      if ('stream_key_enc' in diff) setSetting(db, GROUP, KEYS.streamKey, after.stream_key_enc, actor.id)
      if ('daily_check' in diff) setSetting(db, GROUP, KEYS.dailyCheck, after.daily_check, actor.id)
      if ('streaming_enabled' in diff) setSetting(db, GROUP, KEYS.streamingEnabled, after.streaming_enabled, actor.id)
      if ('streams' in diff) setSetting(db, GROUP, KEYS.streams, after.streams, actor.id)
      const what = Object.keys(diff)
        .map((k) => ({ api_key_enc: 'the API key', stream_key_enc: 'the streaming key', daily_check: 'the daily check', streaming_enabled: 'streaming', streams: 'the streams followed' })[k] ?? k)
        .join(', ')
      recordChange(
        db,
        actor,
        {
          action: 'companiesHouse.settings',
          entity: 'settings',
          entityId: GROUP,
          summary: `Changed Companies House settings: ${what}`,
          before: Object.fromEntries(Object.keys(diff).map((k) => [k, before[k]])),
          after: Object.fromEntries(Object.keys(diff).map((k) => [k, after[k]]))
        },
        now
      )
    })()
  }
  return { settings: readSettings(db, actor), apiKeyChanged: 'api_key_enc' in diff, streamChanged: 'stream_key_enc' in diff || 'streaming_enabled' in diff || 'streams' in diff }
}

function snapshot(db: Db): Record<string, unknown> {
  return {
    api_key_enc: sealed(db, KEYS.apiKey),
    stream_key_enc: sealed(db, KEYS.streamKey),
    daily_check: dailyCheckOn(db),
    streaming_enabled: streamingOn(db),
    streams: chosenStreams(db)
  }
}

// ── Where the watch got to ──────────────────────────────────────────────────

export function readLastRun(db: Db): ChLastRun | null {
  const v = getSetting<Partial<ChLastRun> | null>(db, GROUP, KEYS.lastRun)
  if (!v || typeof v !== 'object' || typeof v.finishedAt !== 'string') return null
  // A run saved before clientsUpdated and notFound were kept reads them as 0.
  return {
    finishedAt: v.finishedAt,
    checked: Number(v.checked) || 0,
    changes: Number(v.changes) || 0,
    problems: Number(v.problems) || 0,
    clientsUpdated: Number(v.clientsUpdated) || 0,
    notFound: Number(v.notFound) || 0,
    stoppedBecause: typeof v.stoppedBecause === 'string' ? v.stoppedBecause : null
  }
}

export function writeLastRun(db: Db, run: ChLastRun): void {
  setSetting(db, GROUP, KEYS.lastRun, run)
}

export type Timepoints = Partial<Record<ChStreamEndpoint, number>>

/** The saved place in each stream (whole numbers only; anything else is ignored). */
export function readTimepoints(db: Db): Timepoints {
  const v = getSetting<unknown>(db, GROUP, KEYS.timepoints)
  const out: Timepoints = {}
  if (v && typeof v === 'object' && !Array.isArray(v)) {
    for (const [ep, t] of Object.entries(v as Record<string, unknown>)) if (isStreamEndpoint(ep) && typeof t === 'number' && Number.isFinite(t)) out[ep] = t
  }
  return out
}

export function writeTimepoints(db: Db, points: Timepoints): void {
  setSetting(db, GROUP, KEYS.timepoints, points)
}
