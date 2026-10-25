import type { Migration } from '../migrate'

/**
 * 0014 — drop the six experimental tables.
 *
 * Nothing reads or writes them since Level 1 removed their code. `dids` held a
 * plain-text private-key column, so it goes rather than sitting unused in
 * every backup. The other five never held practice data.
 */
export const migration0014: Migration = {
  id: '0014_drop_experimental',
  description: 'Drop the six experimental tables',
  up: `
DROP TABLE IF EXISTS dids;
DROP TABLE IF EXISTS zk_sessions;
DROP TABLE IF EXISTS verifiable_credentials;
DROP TABLE IF EXISTS verifiable_plugins;
DROP TABLE IF EXISTS homomorphic_shares;
DROP TABLE IF EXISTS merkle_dag;
`
}
