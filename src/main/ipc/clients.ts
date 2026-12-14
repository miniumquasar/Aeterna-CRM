/**
 * IPC handlers for the clients domain: the client list, Go to…, one client,
 * its contacts and services, its registers, and the pasted list. The rules
 * live in src/main/records/clients/; every handler names the person signed
 * in, and every write is audited there in the same transaction.
 *
 * An NI number (a client's or a member's) is shown only to a manager or a
 * partner who has entered their password in the last few minutes (OD-7);
 * the refusal for want of it is forbidden with field 'reauth', which the
 * screen answers by asking for the password and trying once more.
 *
 * Registering also tells auth which records name a person (who looks after
 * a client, its responsible partner), so that person can't be removed while
 * clients are under them.
 */
import { requireRole } from '../access/policy'
import { registerPersonLinkCheck, requireRecentReauth } from '../auth'
import type { Db } from '../db/connection'
import { assignClients, clientDeleteCheck, deleteClient, getClient, nextCode, quickAddClient, revealSealed, setClientStatus, updateClient } from '../records/clients/clients'
import { record, requiredId } from '../records/clients/common'
import { listContacts, removeContact, saveContact } from '../records/clients/contacts'
import { clientFilterOptions, listClients, matchingClientIds, searchClients } from '../records/clients/list'
import { importRows, previewImport } from '../records/clients/paste-import'
import {
  readRegisters,
  removeIncomeSource,
  removeLink,
  removeMember,
  removeOtherName,
  removePayrollScheme,
  removePayrollYear,
  removePension,
  removeSaRegistration,
  saveIncomeSource,
  saveLink,
  saveMember,
  saveOtherName,
  savePayrollScheme,
  savePayrollYear,
  savePension,
  saveSaRegistration
} from '../records/clients/registers'
import { listServices, removeService, saveService } from '../records/clients/services'
import { handle } from './registry'

const idOf = (req: unknown, label = 'The record'): number => requiredId(record(req).id, 'id', label)
const clientIdOf = (req: unknown): number => requiredId(record(req).clientId, 'clientId', 'The client')
const count = (db: Db, sql: string, userId: number): number => (db.prepare(sql).get(userId) as { n: number }).n

export function registerClientsHandlers(): void {
  // People named on clients can't be removed from the practice while they are.
  registerPersonLinkCheck({
    id: 'clients.assigned',
    count: (db, userId) => count(db, 'SELECT count(*) AS n FROM clients WHERE assigned_to = ?', userId),
    describe: (n) => (n === 1 ? '1 client they look after' : `${n.toLocaleString('en-GB')} clients they look after`)
  })
  registerPersonLinkCheck({
    id: 'clients.partner',
    count: (db, userId) => count(db, 'SELECT count(*) AS n FROM clients WHERE partner_id = ?', userId),
    describe: (n) => (n === 1 ? '1 client they are the responsible partner for' : `${n.toLocaleString('en-GB')} clients they are the responsible partner for`)
  })

  // ── The list, Go to… and the pickers ──────────────────────────────────────
  handle('clients.list', (req, ctx) => listClients(ctx.db, ctx.requireActor(), req))
  handle('clients.matchingIds', (req, ctx) => matchingClientIds(ctx.db, ctx.requireActor(), req))
  handle('clients.filterOptions', (_req, ctx) => clientFilterOptions(ctx.db, ctx.requireActor()))
  handle('clients.search', (req, ctx) => searchClients(ctx.db, ctx.requireActor(), req))
  handle('clients.nextCode', (_req, ctx) => {
    ctx.requireActor()
    return nextCode(ctx.db)
  })

  // ── One client ────────────────────────────────────────────────────────────
  handle('clients.get', (req, ctx) => getClient(ctx.db, ctx.requireActor(), idOf(req, 'The client')))
  handle('clients.quickAdd', (req, ctx) => quickAddClient(ctx.db, ctx.requireActor(), req, ctx.now()))
  handle('clients.update', (req, ctx) => updateClient(ctx.db, ctx.requireActor(), req, ctx.now()))
  handle('clients.assign', (req, ctx) => assignClients(ctx.db, ctx.requireActor(), req, ctx.now()))
  handle('clients.setStatus', (req, ctx) => setClientStatus(ctx.db, ctx.requireActor(), req, ctx.now()))
  handle('clients.deleteCheck', (req, ctx) => clientDeleteCheck(ctx.db, ctx.requireActor(), idOf(req, 'The client')))
  handle('clients.delete', (req, ctx) => deleteClient(ctx.db, ctx.requireActor(), idOf(req, 'The client'), ctx.now()))
  handle('clients.reveal', (req, ctx) => {
    const actor = ctx.requireActor()
    if (record(req).field === 'nino') {
      requireRole(actor, 'manager', 'see an NI number')
      requireRecentReauth(ctx, 'show the NI number')
    }
    return revealSealed(ctx.db, actor, req, ctx.now())
  })
  handle('clients.importPreview', (req, ctx) => previewImport(ctx.db, ctx.requireActor(), req))
  handle('clients.importRows', (req, ctx) => importRows(ctx.db, ctx.requireActor(), req, ctx.now()))

  // ── Contacts and services ─────────────────────────────────────────────────
  handle('clients.contacts', (req, ctx) => listContacts(ctx.db, ctx.requireActor(), clientIdOf(req)))
  handle('clients.saveContact', (req, ctx) => saveContact(ctx.db, ctx.requireActor(), req, ctx.now()))
  handle('clients.removeContact', (req, ctx) => removeContact(ctx.db, ctx.requireActor(), idOf(req, 'The contact'), ctx.now()))
  handle('clients.services', (req, ctx) => listServices(ctx.db, ctx.requireActor(), clientIdOf(req)))
  handle('clients.saveService', (req, ctx) => saveService(ctx.db, ctx.requireActor(), req, ctx.now()))
  handle('clients.removeService', (req, ctx) => removeService(ctx.db, ctx.requireActor(), idOf(req, 'The service'), ctx.now()))

  // ── Registers ─────────────────────────────────────────────────────────────
  handle('clients.registers', (req, ctx) => readRegisters(ctx.db, ctx.requireActor(), clientIdOf(req)))
  handle('clients.savePayrollScheme', (req, ctx) => savePayrollScheme(ctx.db, ctx.requireActor(), req, ctx.now()))
  handle('clients.removePayrollScheme', (req, ctx) => removePayrollScheme(ctx.db, ctx.requireActor(), idOf(req, 'The PAYE scheme'), ctx.now()))
  handle('clients.savePayrollYear', (req, ctx) => savePayrollYear(ctx.db, ctx.requireActor(), req, ctx.now()))
  handle('clients.removePayrollYear', (req, ctx) => removePayrollYear(ctx.db, ctx.requireActor(), idOf(req, 'The tax year'), ctx.now()))
  handle('clients.savePension', (req, ctx) => savePension(ctx.db, ctx.requireActor(), req, ctx.now()))
  handle('clients.removePension', (req, ctx) => removePension(ctx.db, ctx.requireActor(), idOf(req, 'The workplace pension'), ctx.now()))
  handle('clients.saveSaRegistration', (req, ctx) => saveSaRegistration(ctx.db, ctx.requireActor(), req, ctx.now()))
  handle('clients.removeSaRegistration', (req, ctx) => removeSaRegistration(ctx.db, ctx.requireActor(), req, ctx.now()))
  handle('clients.saveIncomeSource', (req, ctx) => saveIncomeSource(ctx.db, ctx.requireActor(), req, ctx.now()))
  handle('clients.removeIncomeSource', (req, ctx) => removeIncomeSource(ctx.db, ctx.requireActor(), idOf(req, 'The source of income'), ctx.now()))
  handle('clients.saveLink', (req, ctx) => saveLink(ctx.db, ctx.requireActor(), req, ctx.now()))
  handle('clients.removeLink', (req, ctx) => removeLink(ctx.db, ctx.requireActor(), req, ctx.now()))
  handle('clients.saveOtherName', (req, ctx) => saveOtherName(ctx.db, ctx.requireActor(), req, ctx.now()))
  handle('clients.removeOtherName', (req, ctx) => removeOtherName(ctx.db, ctx.requireActor(), idOf(req, 'The other name'), ctx.now()))
  handle('clients.saveMember', (req, ctx) => saveMember(ctx.db, ctx.requireActor(), req, ctx.now()))
  handle('clients.removeMember', (req, ctx) => removeMember(ctx.db, ctx.requireActor(), idOf(req, 'The person'), ctx.now()))
}
