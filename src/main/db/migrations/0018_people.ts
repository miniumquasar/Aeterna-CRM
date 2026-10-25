import type { Migration } from '../migrate'

/**
 * 0018 — people: an invite can be cancelled.
 *
 * A partner who makes an invite code by mistake, or for someone who then
 * doesn't join, cancels it in Settings → People. The code stops working at
 * once. The row stays, with who cancelled it and when, beside the audit entry.
 */
export const migration0018: Migration = {
  id: '0018_people',
  description: 'Invites can be cancelled, recording who cancelled them and when',
  addColumns: [
    { table: 'user_invites', column: 'cancelled_at', definition: 'TEXT' },
    { table: 'user_invites', column: 'cancelled_by', definition: 'TEXT' }
  ],
  up: `
CREATE INDEX IF NOT EXISTS idx_user_invites_open ON user_invites(expires_at) WHERE used_at IS NULL AND cancelled_at IS NULL;
`
}
