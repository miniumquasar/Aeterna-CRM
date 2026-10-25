import type { Migration } from '../migrate'

/**
 * 0017 — first-run setup.
 *
 * The setup wizard (setup/service.ts) runs once for a new practice. A practice
 * that already has people who can sign in was set up before the wizard
 * existed, so it is marked as set up here and the wizard never appears for it.
 * A new installation has nobody yet when this runs, so it is left unmarked.
 */
export const migration0017: Migration = {
  id: '0017_setup',
  description: 'First-run setup: a practice that already has people who can sign in is marked as set up',
  up: `
INSERT OR IGNORE INTO app_settings (key, value)
  SELECT 'setup.completed_at', strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
  WHERE EXISTS (SELECT 1 FROM users WHERE password_hash IS NOT NULL);
`
}
