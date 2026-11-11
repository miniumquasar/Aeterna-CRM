/**
 * Client scoping for the HMRC channels (P8.42c; 07 §30.7, P1.47a): the
 * agent authorisation channels (`hmrcAgent.*`, P8.27), the VAT and payment
 * channels (`hmrcVat.*`, `hmrcPay.*`, P8.42), the client file's
 * `hmrcSync.*` channels (the identity, the shared VAT number's filing
 * client and HMRC's suggestions, P8.62a), the sync's own (`hmrcSync.status`
 * to `hmrcSync.coverage`, P8.63b: each names clients, so each is
 * client-scoped; managers and partners for the Settings → HMRC ones,
 * partners with the password for the decisions, staff for their own
 * clients' refresh) and the client file's Income Tax section
 * (`hmrcItsa.client`, P8.82), which also never returns the NINO on the
 * record. Each keeps a member of staff to the clients assigned to them
 * (proveClientScoping(), tests/helpers/access.ts), and the access matrix
 * (tests/main/access-matrix.test.ts) classifies them from here.
 *
 * Each call runs on the sandbox's credentials and one connection, against
 * the boundary test's stand-in for HMRC (boundary-fixtures.ts), whose every
 * answer is full of what must not come back. Made-up data only; nothing here
 * reaches HMRC or the network.
 */
import { afterEach, describe } from 'vitest'
import { clearAllReauth, grantReauth } from '@main/auth/reauth'
import { createSession } from '@main/auth/service'
import { saveConnection } from '@main/integrations/hmrc/connections'
import { HmrcRateLimiter, setHmrcLimiter } from '@main/integrations/hmrc/http/limiter'
import { saveSettings } from '@main/integrations/hmrc/settings'
import { bindSession } from '@main/ipc/context'
import { configureHmrcHandlers } from '@main/ipc/hmrc'
import { OUTSIDER, proveClientScoping, type ScopeKit } from '../../helpers/access'
import { actorFor } from '../../helpers/db'
import {
  BUSINESS_NAME,
  heldChange,
  identityShown,
  incomeTax,
  INVITATION,
  ITSA_NINO,
  leakyHmrc,
  payJourney,
  PLANTED,
  sentBodies,
  shadowLooks,
  suggestionShown,
  VAT_FACTS,
  vatPeriod,
  vatReturnInput
} from '../integrations/hmrc/boundary-fixtures'

afterEach(() => {
  sentBodies.length = 0
  configureHmrcHandlers({})
  setHmrcLimiter(null)
  clearAllReauth()
})
/**
 * A practice for one scoping call: the sandbox's credentials, one connection,
 * HMRC's rate limit on a clock of its own and the leaky stand-in for HMRC,
 * which answers each Agent Authorisation call with a request in HMRC's shape.
 */
function agentPractice(k: ScopeKit): number {
  saveSettings(k.db, actorFor('partner'), { sandboxClientId: 'madeUpSandboxClient01', sandboxClientSecret: PLANTED.sandboxSecret }, k.now(), { development: true })
  let limiterMs = 0
  setHmrcLimiter(
    new HmrcRateLimiter({
      now: () => limiterMs,
      setTimer: (fn, ms) => {
        limiterMs += ms
        queueMicrotask(fn)
        return null
      },
      clearTimer: () => undefined
    })
  )
  configureHmrcHandlers({
    request: leakyHmrc,
    sleep: async () => undefined,
    openBrowser: async () => undefined,
    documentsRoot: null,
    headerSet: async (i) => ({ method: i.method, environment: i.environment, headers: { 'Gov-Client-Connection-Method': i.method }, omissions: [], blocked: false, blockedBy: [] })
  })
  return saveConnection(k.db, { environment: 'sandbox', arn: 'XARN1234567', scopes: ['read:sent-invitations', 'write:sent-invitations', 'read:vat', 'write:vat'], refreshToken: PLANTED.refreshToken, grantedAt: k.now(), connectedBy: actorFor('partner').id }).id
}

/** A request the client under test has not answered yet, sent under the connection. */
function waitingRequest(k: ScopeKit, connectionId: number): number {
  const at = k.now().toISOString()
  return Number(
    k.db
      .prepare(
        `INSERT INTO hmrc_invitations (environment, invitation_id, client_id, service, agent_type, connection_id, status, client_link, expires_on, created_at, updated_at)
         VALUES ('sandbox', ?, ?, 'MTD-VAT', 'main', ?, 'pending', NULL, '2026-11-23', ?, ?)`
      )
      .run(INVITATION, k.clientId, connectionId, at, at).lastInsertRowid
  )
}

/** Each caller signs in having just entered the password again, as de-authorising asks. */
function withPasswordEntered(k: ScopeKit): void {
  k.signInAs = (who) => {
    const sessionId = createSession(k.db, who === 'outsider' ? OUTSIDER.id : actorFor(who).id, k.now())
    bindSession(k.ipc.senderId, sessionId)
    grantReauth(sessionId, k.now())
  }
}

const showsRequest = (a: { requests: Array<{ invitationId: string }> }): boolean => a.requests.some((r) => r.invitationId === INVITATION)

describe('the hmrcAgent channels and client access (P8.27; 07 §30.7)', () => {
  proveClientScoping({
    'hmrcAgent.authorisation': {
      arrange: (k) => {
        waitingRequest(k, agentPractice(k))
        return { clientId: k.clientId }
      },
      shows: showsRequest
    },
    'hmrcAgent.request': { arrange: (k) => ({ clientId: k.clientId, connectionId: agentPractice(k), ...VAT_FACTS }), shows: 'refused' },
    'hmrcAgent.refresh': {
      arrange: (k) => {
        waitingRequest(k, agentPractice(k))
        return { clientId: k.clientId }
      },
      shows: 'refused'
    },
    'hmrcAgent.cancel': { arrange: (k) => ({ id: waitingRequest(k, agentPractice(k)) }), shows: 'refused' },
    'hmrcAgent.check': {
      arrange: (k) => {
        agentPractice(k)
        return { clientId: k.clientId, ...VAT_FACTS }
      },
      shows: 'refused'
    },
    'hmrcAgent.deauthorise': {
      arrange: (k) => {
        withPasswordEntered(k)
        return { clientId: k.clientId, connectionId: agentPractice(k), service: 'MTD-VAT', vrn: VAT_FACTS.vrn }
      },
      shows: 'refused',
      minRole: 'partner'
    }
  })
})

const showsVat = (v: { clientId: number; obligations: unknown[] }, k: ScopeKit): boolean => v.clientId === k.clientId && v.obligations.length > 0

describe('the hmrcVat and hmrcPay channels and client access (P8.42; 07 §30.7)', () => {
  proveClientScoping({
    'hmrcVat.client': {
      arrange: (k) => {
        agentPractice(k)
        vatPeriod(k.db, k.clientId)
        return { clientId: k.clientId }
      },
      shows: showsVat
    },
    'hmrcVat.returnForm': {
      arrange: (k) => {
        agentPractice(k)
        vatPeriod(k.db, k.clientId)
        return { clientId: k.clientId }
      },
      shows: (f, k) => f.clientId === k.clientId && f.periods.length > 0
    },
    // A prepared draft (P8.45h, OD-68): staff for their own clients; it shows nothing of the client to anyone refused.
    'hmrcVat.saveDraft': {
      arrange: (k) => {
        agentPractice(k)
        return { clientId: k.clientId, obligationId: vatPeriod(k.db, k.clientId), boxes: { box1: 10_000, box6: 50_000 } }
      },
      shows: 'refused'
    },
    'hmrcVat.submit': {
      arrange: (k) => {
        withPasswordEntered(k)
        const connectionId = agentPractice(k)
        return vatReturnInput(k.clientId, vatPeriod(k.db, k.clientId), connectionId)
      },
      shows: 'refused',
      minRole: 'manager'
    },
    'hmrcVat.checkReturn': {
      arrange: (k) => {
        const connectionId = agentPractice(k)
        return { obligationId: vatPeriod(k.db, k.clientId), connectionId }
      },
      shows: 'refused',
      minRole: 'manager'
    },
    'hmrcVat.checkNumber': {
      arrange: (k) => {
        agentPractice(k)
        vatPeriod(k.db, k.clientId)
        return { clientId: k.clientId }
      },
      shows: 'refused'
    },
    'hmrcPay.journeys': {
      arrange: (k) => {
        agentPractice(k)
        payJourney(k.db, k.clientId, k.now())
        return { clientId: k.clientId }
      },
      shows: (p, k) => p.clientId === k.clientId && p.journeys.length > 0
    },
    'hmrcPay.start': {
      arrange: (k) => {
        agentPractice(k)
        vatPeriod(k.db, k.clientId)
        return { clientId: k.clientId, regime: 'Vat' }
      },
      shows: 'refused'
    },
    'hmrcPay.check': {
      arrange: (k) => {
        agentPractice(k)
        return { id: payJourney(k.db, k.clientId, k.now()) }
      },
      shows: 'refused'
    }
  })
})

describe('the client file’s hmrcSync channels and client access (P8.62a; 07 §27.1, §27.3, §30.7, OD-36, OD-49)', () => {
  proveClientScoping({
    'hmrcSync.identity': {
      arrange: (k) => {
        agentPractice(k)
        return { clientId: identityShown(k.db, k.clientId, k.now()).clientId }
      },
      shows: (i, k) => i.clientId === k.clientId && i.hmrcBusinessName === BUSINESS_NAME
    },
    // The edit's check answers for one client, so another person's is refused (P8.62oa).
    'hmrcSync.checkIdentityChange': {
      arrange: (k) => {
        agentPractice(k)
        return { clientId: k.clientId, vatNumber: null, name: 'Alder Scoping Ltd', tradingName: null, vatRegisteredOn: null }
      },
      shows: 'refused'
    },
    'hmrcSync.confirmIdentity': {
      arrange: (k) => {
        agentPractice(k)
        return identityShown(k.db, k.clientId, k.now())
      },
      shows: 'refused',
      minRole: 'manager'
    },
    'hmrcSync.chooseVatFiler': {
      arrange: (k) => {
        agentPractice(k)
        vatPeriod(k.db, k.clientId)
        return { clientId: k.clientId }
      },
      shows: 'refused',
      minRole: 'manager'
    },
    'hmrcSync.suggestions': {
      arrange: (k) => {
        agentPractice(k)
        vatPeriod(k.db, k.clientId)
        return { clientId: k.clientId }
      },
      shows: (s, k) => s.clientId === k.clientId && s.suggestions.length > 0
    },
    'hmrcSync.applySuggestion': {
      arrange: (k) => {
        agentPractice(k)
        const s = suggestionShown(k.db, k.clientId, k.now())
        return { clientId: s.clientId, id: s.id as 'mtdVat', value: s.value }
      },
      shows: 'refused'
    }
  })
})

const onLedger = (s: { ledger: Array<{ client: { id: number } }> }, k: ScopeKit): boolean => s.ledger.some((l) => l.client.id === k.clientId)

describe('the sync’s hmrcSync channels and client access (P8.63b; 07 §29.4, §29.5, §29.7, §30.7, OD-36, OD-42)', () => {
  proveClientScoping({
    'hmrcSync.status': {
      arrange: (k) => {
        agentPractice(k)
        shadowLooks(k.db, k.clientId, k.now())
      },
      shows: onLedger,
      minRole: 'manager'
    },
    'hmrcSync.syncNow': {
      arrange: (k) => {
        agentPractice(k)
        shadowLooks(k.db, k.clientId, k.now())
      },
      shows: (r, k) => onLedger(r.status, k),
      minRole: 'manager'
    },
    'hmrcSync.refreshClient': {
      arrange: (k) => {
        agentPractice(k)
        return { clientId: k.clientId }
      },
      shows: 'refused'
    },
    'hmrcSync.shadowDiff': {
      arrange: (k) => {
        shadowLooks(k.db, k.clientId, k.now())
        return {}
      },
      shows: (d, k) => d.results.some((r) => r.client.id === k.clientId),
      minRole: 'manager'
    },
    'hmrcSync.markExplained': {
      arrange: (k) => {
        withPasswordEntered(k)
        return { resultId: shadowLooks(k.db, k.clientId, k.now()) }
      },
      shows: 'refused',
      minRole: 'partner'
    },
    'hmrcSync.signOff': {
      arrange: (k) => {
        withPasswordEntered(k)
        shadowLooks(k.db, k.clientId, k.now(), { looks: 10, clean: true })
        return { scope: 'pilot', clientIds: [k.clientId] }
      },
      shows: (s, k) => s.clients.some((c) => c.id === k.clientId),
      minRole: 'partner'
    },
    'hmrcSync.setFeed': {
      arrange: (k) => {
        withPasswordEntered(k)
        shadowLooks(k.db, k.clientId, k.now())
        return { mode: 'off' }
      },
      shows: (r, k) => onLedger(r.status, k),
      minRole: 'partner'
    },
    'hmrcSync.setPilot': {
      arrange: (k) => {
        withPasswordEntered(k)
        shadowLooks(k.db, k.clientId, k.now())
        return { remove: [k.clientId] }
      },
      shows: (r, k) => onLedger(r.status, k),
      minRole: 'partner'
    },
    'hmrcSync.held': {
      arrange: (k) => {
        heldChange(k.db, k.clientId, k.now())
      },
      shows: (h, k) => h.clients.some((c) => c.client.id === k.clientId),
      minRole: 'manager'
    },
    'hmrcSync.acceptHeld': {
      arrange: (k) => {
        withPasswordEntered(k)
        return heldChange(k.db, k.clientId, k.now())
      },
      shows: 'refused',
      minRole: 'partner'
    },
    'hmrcSync.rejectHeld': {
      arrange: (k) => {
        withPasswordEntered(k)
        return heldChange(k.db, k.clientId, k.now())
      },
      shows: 'refused',
      minRole: 'partner'
    },
    'hmrcSync.report': {
      arrange: (k) => {
        shadowLooks(k.db, k.clientId, k.now())
        return {}
      },
      shows: (r, k) => r.report?.clients.some((c) => c.client.id === k.clientId) ?? false,
      minRole: 'manager'
    },
    // A VAT client with no VAT return stored yet: a line with neither period, and the plan problem's reason.
    'hmrcSync.coverage': {
      arrange: (k) => {
        vatPeriod(k.db, k.clientId)
        k.db.prepare(`INSERT INTO client_services (client_id, service, frequency) VALUES (?, 'vat', 'quarterly')`).run(k.clientId)
      },
      shows: (c, k) => c.lines.some((l) => l.client.id === k.clientId),
      minRole: 'manager'
    }
  })
})

describe('the hmrcItsa channel and client access (P8.82; 07 §30.2, §30.7, OD-36)', () => {
  proveClientScoping({
    'hmrcItsa.client': {
      arrange: (k) => {
        incomeTax(k.db, k.clientId, agentPractice(k))
        return { clientId: k.clientId }
      },
      // The client's section, with the main agent's parts, and never the NINO on the record.
      shows: (v, k) =>
        v.clientId === k.clientId && v.agentType === 'main' && v.hasNino && v.obligations.length > 0 && v.estimate !== null && v.penalties !== null && !JSON.stringify(v).includes(ITSA_NINO)
    }
  })
})
