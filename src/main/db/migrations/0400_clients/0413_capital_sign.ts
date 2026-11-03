/**
 * 0410_client_registers gave client_members.capital_pence no sign rule
 * (GAP-SC-07), and OD-9 says a partner's or member's capital account may not
 * be below zero. A CHECK can't be added to a table that exists without
 * rebuilding it, so two triggers apply the rule to new writes instead: a
 * person added with a capital below zero, or a capital changed to one, is
 * refused. Zero and a blank capital pass.
 *
 * The update trigger runs only when an update writes capital_pence, so a
 * change to a person's notes or dates never trips over a capital saved below
 * zero before the rule. Writing that capital again, even unchanged, is a new
 * write and is refused.
 *
 * Rows already there are left exactly as they are: nothing is rebuilt, so no
 * user data is at risk. The log says how many capitals are below zero: a
 * warning when there are any. The client file's own writes (clients.saveMember,
 * src/main/records/clients/registers.ts) already refuse a new or changed
 * capital below zero and never write back one kept from before, so these
 * triggers hold the rule for writes from anywhere else.
 */
import type { Migration } from '../../migrate'

const REFUSED = 'A capital account can’t be below zero.'

export const migration0413CapitalSign: Migration = {
  id: '0413_capital_sign',
  up(db, log) {
    const below = db.prepare('SELECT count(*) FROM client_members WHERE capital_pence < 0').pluck().get() as number
    db.exec(`
CREATE TRIGGER client_members_capital_pence_insert BEFORE INSERT ON client_members
WHEN NEW.capital_pence < 0
BEGIN SELECT RAISE(ABORT, '${REFUSED}'); END;
CREATE TRIGGER client_members_capital_pence_update BEFORE UPDATE OF capital_pence ON client_members
WHEN NEW.capital_pence < 0
BEGIN SELECT RAISE(ABORT, '${REFUSED}'); END;
`)
    const line = `Migration 0413_capital_sign: ${below} existing capital account(s) below zero, left as they are; new capitals are checked.`
    if (below > 0) log.warn(line)
    else log.info(line)
  }
}
