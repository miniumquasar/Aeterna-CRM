/**
 * Onboarding a client (block 11G, 08 §9; OD-155): each client's checklist,
 * its steps, and the files put on them. The practice's own list of steps is a
 * setting (src/main/intake/onboarding/settings.ts); a checklist keeps the
 * steps it started with. Described in docs/05_Schema.md §6.7.21 to §6.7.23.
 */
import type { Migration } from '../../migrate'
import { TIMESTAMPS, dateCheck, instantTriggers } from '../../sql'

// Written out here, not imported, so this migration never changes once released.
const STATES = ['open', 'complete', 'overridden', 'ended'] as const
const STEP_KINDS = ['hand', 'engagement_letter', 'aml', 'authorisation', 'record'] as const
const STEP_ASKED = ['client', 'other', 'practice'] as const
const STEP_STATES = ['outstanding', 'received', 'verified', 'not_needed'] as const

const list = (values: readonly string[]): string => values.map((v) => `'${v}'`).join(', ')

/** Each table's instants, for its own pair of triggers. */
export const CLIENT_ONBOARDINGS_INSTANTS = ['ended_at', 'created_at', 'updated_at'] as const
export const CLIENT_ONBOARDING_STEPS_INSTANTS = ['settled_at', 'stalled_told_at', 'created_at', 'updated_at'] as const
export const CLIENT_ONBOARDING_FILES_INSTANTS = ['created_at'] as const

export const migration1402Onboarding: Migration = {
  id: '1402_onboarding',
  up(db) {
    db.exec(`
CREATE TABLE client_onboardings (
  id INTEGER PRIMARY KEY,
  client_id INTEGER NOT NULL REFERENCES clients(id) ON DELETE CASCADE,
  state TEXT NOT NULL DEFAULT 'open' CHECK (state IN (${list(STATES)})),
  started_on TEXT NOT NULL ${dateCheck('started_on')},
  ended_at TEXT,
  -- For one that was ended early: why, and the steps that were left, as a JSON list of their names.
  override_reason TEXT,
  steps_left TEXT CHECK (steps_left IS NULL OR json_valid(steps_left)),
  ${TIMESTAMPS},
  created_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
  updated_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
  CHECK ((ended_at IS NULL) = (state = 'open')),
  CHECK ((override_reason IS NOT NULL AND steps_left IS NOT NULL) = (state = 'overridden'))
) STRICT;
CREATE UNIQUE INDEX client_onboardings_open ON client_onboardings(client_id) WHERE state = 'open';
CREATE INDEX client_onboardings_client ON client_onboardings(client_id);
CREATE INDEX client_onboardings_created_by ON client_onboardings(created_by) WHERE created_by IS NOT NULL;
CREATE INDEX client_onboardings_updated_by ON client_onboardings(updated_by) WHERE updated_by IS NOT NULL;
${instantTriggers('client_onboardings', CLIENT_ONBOARDINGS_INSTANTS)}
CREATE TABLE client_onboarding_steps (
  id INTEGER PRIMARY KEY,
  onboarding_id INTEGER NOT NULL REFERENCES client_onboardings(id) ON DELETE CASCADE,
  position INTEGER NOT NULL CHECK (position >= 0),
  key TEXT NOT NULL CHECK (length(key) > 0),
  label TEXT NOT NULL CHECK (length(trim(label)) > 0),
  about TEXT,
  kind TEXT NOT NULL CHECK (kind IN (${list(STEP_KINDS)})),
  asked TEXT NOT NULL CHECK (asked IN (${list(STEP_ASKED)})),
  required INTEGER NOT NULL DEFAULT 1 CHECK (required IN (0, 1)),
  expected_days INTEGER NOT NULL CHECK (expected_days BETWEEN 1 AND 365),
  -- The key of the step before it.
  waits_for TEXT,
  state TEXT NOT NULL DEFAULT 'outstanding' CHECK (state IN (${list(STEP_STATES)})),
  -- The day its turn came; NULL while it waits for another.
  open_since TEXT ${dateCheck('open_since')},
  -- Why it isn't needed.
  reason TEXT,
  settled_at TEXT,
  -- NULL when the app read it off the record.
  settled_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
  last_asked_on TEXT ${dateCheck('last_asked_on')},
  times_asked INTEGER NOT NULL DEFAULT 0 CHECK (times_asked >= 0),
  -- When somebody was told that it has stalled.
  stalled_told_at TEXT,
  ${TIMESTAMPS},
  CHECK ((settled_at IS NOT NULL) = (state IN ('verified', 'not_needed'))),
  CHECK (reason IS NULL OR state = 'not_needed')
) STRICT;
CREATE UNIQUE INDEX client_onboarding_steps_once ON client_onboarding_steps(onboarding_id, key);
CREATE INDEX client_onboarding_steps_settled_by ON client_onboarding_steps(settled_by) WHERE settled_by IS NOT NULL;
${instantTriggers('client_onboarding_steps', CLIENT_ONBOARDING_STEPS_INSTANTS)}
CREATE TABLE client_onboarding_files (
  id INTEGER PRIMARY KEY,
  step_id INTEGER NOT NULL REFERENCES client_onboarding_steps(id) ON DELETE CASCADE,
  client_file_id INTEGER REFERENCES client_files(id) ON DELETE SET NULL,
  file_name TEXT NOT NULL CHECK (length(trim(file_name)) > 0),
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  created_by INTEGER REFERENCES users(id) ON DELETE SET NULL
) STRICT;
CREATE UNIQUE INDEX client_onboarding_files_once ON client_onboarding_files(step_id, client_file_id) WHERE client_file_id IS NOT NULL;
CREATE INDEX client_onboarding_files_step ON client_onboarding_files(step_id);
CREATE INDEX client_onboarding_files_client_file ON client_onboarding_files(client_file_id) WHERE client_file_id IS NOT NULL;
CREATE INDEX client_onboarding_files_created_by ON client_onboarding_files(created_by) WHERE created_by IS NOT NULL;
${instantTriggers('client_onboarding_files', CLIENT_ONBOARDING_FILES_INSTANTS)}`)
  }
}
