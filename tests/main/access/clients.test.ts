/**
 * Client scoping for the clients channels (GAP-SC-09, P1.43): every
 * client-scoped clients.* channel, called as a member of staff the client
 * isn't assigned to, as the one it is, as a manager and as a partner
 * (proveClientScoping(), tests/helpers/access.ts). What a call needs is
 * arranged on the client through the channels, signed in as a partner.
 * A code already taken names the client holding it only to someone who may
 * see that client (P1.43a). An NI number is shown only to a manager or a
 * partner who has just entered their password again (OD-7, P1.56), so its
 * callers sign in having done so and a member of staff is refused forbidden.
 * Made-up data only.
 */
import { afterEach, describe, expect, it } from 'vitest'
import type { Channel, Req, Res } from '@shared/ipc/contract'
import { createSession } from '@main/auth/service'
import { grantReauth } from '@main/auth/reauth'
import { bindSession, clearSessionBindings } from '@main/ipc/context'
import { clearHandlers } from '@main/ipc/registry'
import { clearJobs } from '@main/jobs'
import { checkClientScoping, OUTSIDER, proveClientScoping, scopeKit, type Caller, type ScopeKit } from '../../helpers/access'
import { actorFor, addClient } from '../../helpers/db'
import { registerAllForTest } from '../../helpers/ipc'

afterEach(() => {
  clearHandlers()
  clearJobs()
  clearSessionBindings()
})

/** Arranges a record through a channel, signed in as a partner. */
async function seed<C extends Channel>(k: ScopeKit, channel: C, req: Req<C>): Promise<Res<C>> {
  k.signInAs('partner')
  return k.ipc.ok(channel, req)
}

/** Each caller signs in having just entered the password again, as showing an NI number asks. */
function withPasswordEntered(k: ScopeKit): void {
  k.signInAs = (who) => {
    const sessionId = createSession(k.db, who === 'outsider' ? OUTSIDER.id : actorFor(who).id, k.now())
    bindSession(k.ipc.senderId, sessionId)
    grantReauth(sessionId, k.now())
  }
}

const nameOf = (k: ScopeKit): string => (k.db.prepare('SELECT name FROM clients WHERE id = ?').get(k.clientId) as { name: string }).name
const assigneeOf = (k: ScopeKit, id: number): number | null => (k.db.prepare('SELECT assigned_to FROM clients WHERE id = ?').get(id) as { assigned_to: number | null }).assigned_to

const contact = (k: ScopeKit) => seed(k, 'clients.saveContact', { clientId: k.clientId, values: { name: 'Ann Alder', role: 'director' } })
const service = (k: ScopeKit) => seed(k, 'clients.saveService', { clientId: k.clientId, values: { service: 'payroll', frequency: 'monthly' } })
const scheme = (k: ScopeKit) => seed(k, 'clients.savePayrollScheme', { clientId: k.clientId, values: { payeReference: '123/AB45678' } })
const pension = (k: ScopeKit) => seed(k, 'clients.savePension', { clientId: k.clientId, values: { provider: 'Made-up Pensions' } })
const selfAssessment = (k: ScopeKit) => seed(k, 'clients.saveSaRegistration', { clientId: k.clientId, values: { status: 'registered' } })
const income = (k: ScopeKit) => seed(k, 'clients.saveIncomeSource', { clientId: k.clientId, values: { kind: 'property', detail: '1 Park Row' } })
const otherName = (k: ScopeKit) => seed(k, 'clients.saveOtherName', { clientId: k.clientId, values: { name: 'Alder Bakes', kind: 'trading_as' } })
const member = (k: ScopeKit) => seed(k, 'clients.saveMember', { clientId: k.clientId, values: { kind: 'member', name: 'Ann Alder', nino: 'AB123456C' } })
/** A second client of Sam Staff's, for a link. */
const sibling = (k: ScopeKit): number => addClient(k.db, { name: 'Birch Scoping Ltd', assignedTo: actorFor('staff').id })
const link = (k: ScopeKit) => seed(k, 'clients.saveLink', { clientId: k.clientId, values: { otherClientId: sibling(k), kind: 'connected_to' } })

proveClientScoping({
  // ── The list, Go to… and the pickers: the outsider's answers leave the client out ──
  'clients.list': { arrange: () => ({}), shows: (page, k) => page.rows.some((r) => r.id === k.clientId) },
  'clients.matchingIds': { arrange: () => ({}), shows: (r, k) => r.ids.includes(k.clientId) },
  'clients.filterOptions': {
    arrange: async (k) => {
      await service(k)
    },
    shows: (options) => options.services.some((s) => s.key === 'payroll' && s.clients > 0)
  },
  'clients.search': { arrange: () => ({ query: 'Alder Scoping' }), shows: (found, k) => found.some((r) => r.id === k.clientId) },

  // ── One client ──
  'clients.get': { arrange: (k) => ({ id: k.clientId }), shows: 'refused' },
  // A member of staff's new client is theirs: asked to give it to Sam Staff, the outsider's goes on their own list.
  'clients.quickAdd': {
    arrange: () => ({ name: 'Rowan Scoping Ltd', type: 'company', assignedToId: actorFor('staff').id }),
    shows: (added, k) => assigneeOf(k, added.id) === actorFor('staff').id
  },
  'clients.update': { arrange: (k) => ({ id: k.clientId, values: { notes: 'Year end to move' } }), shows: 'refused' },
  'clients.assign': { arrange: (k) => ({ ids: [k.clientId], userId: actorFor('partner').id }), shows: 'refused', minRole: 'manager' },
  'clients.setStatus': { arrange: (k) => ({ ids: [k.clientId], status: 'dormant' }), shows: 'refused' },
  'clients.deleteCheck': { arrange: (k) => ({ id: k.clientId }), shows: 'refused' },
  'clients.delete': { arrange: (k) => ({ id: k.clientId }), shows: 'refused', minRole: 'manager' },
  'clients.reveal': {
    arrange: async (k) => {
      await seed(k, 'clients.update', { id: k.clientId, values: { nino: 'AB123456C' } })
      withPasswordEntered(k)
      return { kind: 'client', id: k.clientId, field: 'nino' }
    },
    shows: 'refused',
    minRole: 'manager'
  },
  // Managers and partners only; a pasted row with the client's name is skipped, naming it.
  'clients.importPreview': {
    arrange: (k) => ({ rows: [{ name: nameOf(k) }] }),
    shows: (preview, k) => preview.rows.some((r) => r.skipReason?.includes(nameOf(k)) ?? false),
    minRole: 'manager'
  },
  'clients.importRows': { arrange: () => ({ rows: [{ name: 'Rowan Pasted Ltd' }] }), shows: 'refused', minRole: 'manager' },

  // ── Contacts and services ──
  'clients.contacts': {
    arrange: async (k) => {
      await contact(k)
      return { clientId: k.clientId }
    },
    shows: 'refused'
  },
  'clients.saveContact': { arrange: (k) => ({ clientId: k.clientId, values: { name: 'Bob Payroll', role: 'payroll' } }), shows: 'refused' },
  'clients.removeContact': { arrange: async (k) => ({ id: (await contact(k)).id }), shows: 'refused' },
  'clients.services': {
    arrange: async (k) => {
      await service(k)
      return { clientId: k.clientId }
    },
    shows: 'refused'
  },
  'clients.saveService': { arrange: (k) => ({ clientId: k.clientId, values: { service: 'vat', frequency: 'quarterly' } }), shows: 'refused' },
  'clients.removeService': { arrange: async (k) => ({ id: (await service(k)).id }), shows: 'refused' },

  // ── Registers ──
  'clients.registers': {
    arrange: async (k) => {
      await scheme(k)
      return { clientId: k.clientId }
    },
    shows: 'refused'
  },
  'clients.savePayrollScheme': { arrange: (k) => ({ clientId: k.clientId, values: { payeReference: '123/AB45678' } }), shows: 'refused' },
  'clients.removePayrollScheme': { arrange: async (k) => ({ id: (await scheme(k)).id }), shows: 'refused' },
  'clients.savePayrollYear': { arrange: async (k) => ({ schemeId: (await scheme(k)).id, values: { taxYear: '2025-26' } }), shows: 'refused' },
  'clients.removePayrollYear': {
    arrange: async (k) => {
      const year = await seed(k, 'clients.savePayrollYear', { schemeId: (await scheme(k)).id, values: { taxYear: '2025-26' } })
      return { id: year.id }
    },
    shows: 'refused'
  },
  'clients.savePension': { arrange: (k) => ({ clientId: k.clientId, values: { provider: 'Made-up Pensions' } }), shows: 'refused' },
  'clients.removePension': { arrange: async (k) => ({ id: (await pension(k)).id }), shows: 'refused' },
  'clients.saveSaRegistration': { arrange: (k) => ({ clientId: k.clientId, values: { status: 'registered' } }), shows: 'refused' },
  'clients.removeSaRegistration': {
    arrange: async (k) => {
      await selfAssessment(k)
      return { clientId: k.clientId }
    },
    shows: 'refused'
  },
  'clients.saveIncomeSource': { arrange: (k) => ({ clientId: k.clientId, values: { kind: 'employment', detail: 'Made-up Employer Ltd' } }), shows: 'refused' },
  'clients.removeIncomeSource': { arrange: async (k) => ({ id: (await income(k)).id }), shows: 'refused' },
  'clients.saveLink': { arrange: (k) => ({ clientId: k.clientId, values: { otherClientId: sibling(k), kind: 'connected_to' } }), shows: 'refused' },
  'clients.removeLink': { arrange: async (k) => ({ clientId: k.clientId, id: (await link(k)).id }), shows: 'refused' },
  'clients.saveOtherName': { arrange: (k) => ({ clientId: k.clientId, values: { name: 'Alder Bakes', kind: 'trading_as' } }), shows: 'refused' },
  'clients.removeOtherName': { arrange: async (k) => ({ id: (await otherName(k)).id }), shows: 'refused' },
  'clients.saveMember': { arrange: (k) => ({ clientId: k.clientId, values: { kind: 'member', name: 'Ann Alder' } }), shows: 'refused' },
  'clients.removeMember': { arrange: async (k) => ({ id: (await member(k)).id }), shows: 'refused' }
})

describe('client scoping, by a second route', () => {
  it('clients.reveal keeps a member of staff to the authentication codes of the clients assigned to them', () =>
    checkClientScoping('clients.reveal', {
      arrange: async (k) => {
        await seed(k, 'clients.update', { id: k.clientId, values: { chAuthCode: 'A1B2C3' } })
        return { kind: 'client', id: k.clientId, field: 'chAuthCode' }
      },
      shows: 'refused'
    }))

  it('clients.reveal shows a member’s NI number on the registers only to a manager or above, and keeps scoping', () =>
    checkClientScoping('clients.reveal', {
      arrange: async (k) => {
        const { id } = await member(k)
        withPasswordEntered(k)
        return { kind: 'member', id, field: 'nino' }
      },
      shows: 'refused',
      minRole: 'manager'
    }))
})

describe('a code already taken', () => {
  it('names the client holding it only to someone who may see that client', async () => {
    registerAllForTest()
    const k = scopeKit()
    const { code } = k.db.prepare('SELECT code FROM clients WHERE id = ?').get(k.clientId) as { code: string }
    const clients = (): number => (k.db.prepare('SELECT count(*) AS n FROM clients').get() as { n: number }).n
    const before = clients()
    const clash = async (who: Caller): Promise<unknown> => {
      k.signInAs(who)
      const r = await k.ipc.call('clients.quickAdd', { name: 'Rowan Scoping Ltd', type: 'company', code: code.toLowerCase() })
      return r.ok ? r.data : r.error
    }
    expect(await clash('outsider')).toEqual({ code: 'conflict', field: 'code', message: `The code ${code} is already used by another client. Choose another.` })
    for (const who of ['staff', 'manager'] as const) {
      expect(await clash(who), who).toEqual({ code: 'conflict', field: 'code', message: `The code ${code} is already used by ${nameOf(k)}. Choose another.` })
    }
    expect(clients()).toBe(before)
  })
})
