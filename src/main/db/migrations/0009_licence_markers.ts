import type { Migration } from '../migrate'

/**
 * 0009 — one sealed copy of the licence state inside the practice database
 * (alongside two files), so removing a single file does not restart a trial.
 */
export const migration0009: Migration = {
  id: '0009_licence_markers',
  description: 'Sealed licence state copy',
  up: `
CREATE TABLE IF NOT EXISTS licence_markers (
  id         INTEGER PRIMARY KEY CHECK (id = 1),
  sealed     TEXT NOT NULL,
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);
`
}
