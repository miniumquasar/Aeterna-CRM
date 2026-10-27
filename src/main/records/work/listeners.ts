/**
 * Keeping work in step with clients: when a client is given to someone
 * else, its open tasks that were with the previous person (or nobody)
 * follow it, inside the same transaction. Owned by the work domain.
 */
import type { ClientChange, ClientChangeContext } from '../clients'
import { registerClientChangeListener } from '../clients'
import type { Db } from '../../db/connection'
import { followAssignment } from './tasks'

export function onClientChange(db: Db, change: ClientChange, ctx: ClientChangeContext): void {
  if (change.kind === 'assigned') followAssignment(db, change.clientId, change.from, change.to, ctx)
}

/** Called from registerWorkHandlers(). */
export function listenToClients(): void {
  registerClientChangeListener({ id: 'work', onChange: onClientChange })
}
