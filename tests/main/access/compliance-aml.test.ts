/**
 * Client scoping for the compliance and AML channels (GAP-SC-09, P1.44):
 * every client-scoped deadlines.*, hmrc.*, onboarding.*, aml.*, issues.*
 * and audit.* channel, called as a member of staff the client isn't
 * assigned to, as the one it is, as a manager and as a partner
 * (proveClientScoping(), tests/helpers/access.ts). What a call needs is
 * arranged on the client through the channels, signed in as a partner; a
 * data issue is raised the way the other domains raise one, and the audit
 * log's CSV is saved through a stand-in for the save dialog. A
 * choose-a-value issue's other value is used only by those who may work on
 * the client: the outsider's call writes nothing to the client or the issue.
 * A member of staff's onboarding recheck tidies the marks of only the
 * clients assigned to them, so nothing about anyone else's is recorded in
 * their name, where their Activity would show it (P1.44a).
 * Made-up data only.
 */
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, afterEach, describe, expect, it } from 'vitest'
import type { Channel, Req, Res } from '@shared/ipc/contract'
import { raiseIssue } from '@main/access/issues'
import { setBackupPlatform } from '@main/backup/platform'
import { createSession } from '@main/auth/service'
import { grantReauth } from '@main/auth/reauth'
import { bindSession, clearSessionBindings } from '@main/ipc/context'
import { clearHandlers } from '@main/ipc/registry'
import { clearJobs } from '@main/jobs'
import { OUTSIDER, SCOPE_AT, checkClientScoping, proveClientScoping, scopeKit, type Caller, type ScopeKit } from '../../helpers/access'
import { makeUtr } from '../../fixtures/workbook'
import { actorFor } from '../../helpers/db'
import { registerAllForTest } from '../../helpers/ipc'

/** Where the audit log's CSV exports go: one folder for the file, removed at the end. */
const exportsDir = mkdtempSync(join(tmpdir(), 'aeterna-access-'))
let exported = 0

afterEach(() => {
  clearHandlers()
  clearJobs()
  clearSessionBindings()
  setBackupPlatform(null)
})

afterAll(() => {
  rmSync(exportsDir, { recursive: true, force: true })
})

/** Arranges a record through a channel, signed in as a partner. */
async function seed<C extends Channel>(k: ScopeKit, channel: C, req: Req<C>): Promise<Res<C>> {
  k.signInAs('partner')
  return k.ipc.ok(channel, req)
}

/** Each caller signs in having just entered the password again, as showing an ID number asks. */
function withPasswordEntered(k: ScopeKit): void {
  k.signInAs = (who) => {
    const sessionId = createSession(k.db, who === 'outsider' ? OUTSIDER.id : actorFor(who).id, k.now())
    bindSession(k.ipc.senderId, sessionId)
    grantReauth(sessionId, k.now())
  }
}

const nameOf = (k: ScopeKit): string => (k.db.prepare('SELECT name FROM clients WHERE id = ?').get(k.clientId) as { name: string }).name

/**
 * The client's annual accounts for the year ended 31 Mar 2026 (open, due
 * 31 Dec 2026), worked out from its year end, incorporation date and the
 * accounts service.
 */
async function accounts(k: ScopeKit): Promise<number> {
  await seed(k, 'clients.update', { id: k.clientId, values: { yearEnd: { month: 3, day: 31 }, incorporationDate: '2014-06-02' } })
  await seed(k, 'clients.saveService', { clientId: k.clientId, values: { service: 'accounts', frequency: 'annual' } })
  const row = k.db.prepare("SELECT id FROM deadlines WHERE client_id = ? AND kind = 'accounts' AND status = 'open' ORDER BY due_date LIMIT 1").get(k.clientId) as { id: number } | undefined
  if (!row) throw new Error('The accounts service gave the client no open accounts deadline.')
  return row.id
}

/** An *other* deadline added by hand, due 15 Dec 2026. */
const manualOther = { kind: 'other', title: 'Made-up grant claim', dueDate: '2026-12-15', why: 'Made-up reason: the client asked us to track it' } as const

/** The client's *other* deadline, added by hand by `who` (who must be able to work on the client). */
async function manual(k: ScopeKit, who: Exclude<Caller, 'outsider'>): Promise<number> {
  k.signInAs(who)
  return (await k.ipc.ok('deadlines.add', { clientId: k.clientId, ...manualOther })).deadline.id
}

/** The business ceased on 31 Mar 2027, at its next year end: the deadlines after it stop. */
const stopAtYearEnd = (k: ScopeKit) => ({ clientId: k.clientId, fact: 'ceased', ceasedOn: '2027-03-31' }) as const

/** A VAT return for the quarter to 30 Sep 2026, in the HMRC submissions log. */
const submission = (k: ScopeKit) =>
  seed(k, 'hmrc.save', { values: { clientId: k.clientId, kind: 'vat_return', periodEnd: '2026-09-30', submittedOn: '2026-10-20', reference: 'MADE-UP-0001' } })

/** A low-risk check, its passport number sealed; `outcome` defaults to verified. */
const check = (k: ScopeKit, outcome: 'verified' | 'pending' = 'verified') =>
  seed(k, 'aml.save', {
    values: {
      clientId: k.clientId,
      kind: 'cdd',
      checkedOn: '2026-10-20',
      riskLevel: 'low',
      idType: 'passport',
      idNumber: '533845612',
      idExpiresOn: '2031-05-04',
      verificationMethod: 'in_person',
      pepOutcome: 'clear',
      sanctionsOutcome: 'clear',
      outcome
    }
  })

/** A mark made by hand on the client's AML requirement, which its verified check now covers: the next recheck drops it. */
async function coveredMark(k: ScopeKit): Promise<void> {
  await seed(k, 'onboarding.mark', { clientId: k.clientId, requirement: 'aml_check', status: 'provided' })
  await check(k)
}

/** A data issue on the client, as the reference checks raise one. */
const issue = (k: ScopeKit): number =>
  raiseIssue(
    k.db,
    { dedupeKey: `reference:client:${k.clientId}:utr`, source: 'reference_check', kind: 'utr_check', title: 'The UTR doesn’t pass its check', clientId: k.clientId, entity: 'client', entityId: k.clientId, field: 'utr' },
    k.now()
  ).id

/** The client's CT UTR, given twice in the workbook: the first was kept, the other set aside. */
const CT_UTR = { kept: makeUtr('234567891'), other: makeUtr('111222333') }

/**
 * A choose-a-value issue on the client, as the import writes one: its CT
 * UTR read twice from the workbook, the value kept on the client and both
 * values in the issue's params_json.
 */
async function choice(k: ScopeKit): Promise<number> {
  await seed(k, 'clients.update', { id: k.clientId, values: { ctUtr: CT_UTR.kept } })
  const { id } = raiseIssue(
    k.db,
    {
      dedupeKey: 'import:conflicting_value:Corporation_Tax:CT-0001:CT_UTR',
      source: 'import',
      kind: 'conflicting_value',
      title: 'Two different values for CT_UTR on one client; the first was kept',
      clientId: k.clientId,
      entity: 'deadline',
      entityId: 'CT-0001',
      field: 'CT_UTR'
    },
    k.now()
  )
  k.db.prepare('UPDATE data_issues SET params_json = ? WHERE id = ?').run(JSON.stringify({ table: 'clients', column: 'ct_utr', kept: CT_UTR.kept, other: CT_UTR.other }), id)
  return id
}

proveClientScoping({
  // ── Deadlines ──
  'deadlines.list': {
    arrange: async (k) => {
      await accounts(k)
      return { due: 'all' }
    },
    shows: (list, k) => list.rows.some((r) => r.client.id === k.clientId)
  },
  'deadlines.summary': {
    arrange: async (k) => {
      await accounts(k)
    },
    shows: (summary, k) => summary.next?.client.id === k.clientId
  },
  'deadlines.forClient': {
    arrange: async (k) => {
      await accounts(k)
      return { clientId: k.clientId }
    },
    shows: 'refused'
  },
  'deadlines.get': { arrange: async (k) => ({ id: await accounts(k) }), shows: 'refused' },
  'deadlines.markFiled': { arrange: async (k) => ({ id: await accounts(k), doneOn: '2026-10-30', reference: 'MADE-UP-CH-1' }), shows: 'refused' },
  'deadlines.markNotNeeded': { arrange: async (k) => ({ id: await accounts(k), reason: 'Made-up reason: filed by the previous agent' }), shows: 'refused' },
  'deadlines.reopen': {
    arrange: async (k) => {
      const id = await accounts(k)
      await seed(k, 'deadlines.markFiled', { id, doneOn: '2026-10-30' })
      return { id }
    },
    shows: 'refused'
  },
  // An open deadline of the client, treated as history: managers and partners only.
  'deadlines.setHistoric': { arrange: async (k) => ({ id: await accounts(k), historic: true }), shows: 'refused', minRole: 'manager' },
  'deadlines.assign': { arrange: async (k) => ({ ids: [await accounts(k)], userId: actorFor('partner').id }), shows: 'refused', minRole: 'manager' },
  'deadlines.recheck': {
    arrange: async (k) => {
      await accounts(k)
      return { clientId: k.clientId }
    },
    shows: 'refused'
  },
  // Deadlines by hand (07 §36.6; OD-53, §30.7). Staff add one for their own clients.
  'deadlines.add': { arrange: (k) => ({ clientId: k.clientId, ...manualOther }), shows: 'refused' },
  // A deadline added by hand: anyone who may work on the client may change it.
  'deadlines.edit': { arrange: async (k) => ({ id: await manual(k, 'partner'), dueDate: '2026-12-18', why: 'Made-up reason: the client asked for more time' }), shows: 'refused' },
  // An override of a due date the rules gave: managers and partners undo it.
  'deadlines.revertToRules': {
    arrange: async (k) => {
      const id = await accounts(k)
      await seed(k, 'deadlines.edit', { id, dueDate: '2026-12-10', why: 'Made-up reason: filing early this year' })
      return { id }
    },
    shows: 'refused',
    minRole: 'manager'
  },
  // A deadline the caller added by hand (the outsider can't add one, so a partner's).
  'deadlines.remove': { arrange: async (k, who) => ({ id: await manual(k, who === 'outsider' ? 'partner' : who) }), shows: 'refused' },
  // Stopping the client's deadlines from a date, and undoing it (07 §36.5; OD-53, §30.7): managers and partners only.
  'deadlines.previewStop': {
    arrange: async (k) => {
      await accounts(k)
      return stopAtYearEnd(k)
    },
    shows: 'refused',
    minRole: 'manager'
  },
  'deadlines.stop': {
    arrange: async (k) => {
      await accounts(k)
      return stopAtYearEnd(k)
    },
    shows: 'refused',
    minRole: 'manager'
  },
  // The client's deadlines stopped by a partner: the caller undoes it.
  'deadlines.undoStop': {
    arrange: async (k) => {
      await accounts(k)
      await seed(k, 'deadlines.stop', stopAtYearEnd(k))
      return { clientId: k.clientId }
    },
    shows: 'refused',
    minRole: 'manager'
  },

  // ── The HMRC submissions log ──
  'hmrc.list': {
    arrange: async (k) => {
      await submission(k)
      return {}
    },
    shows: (list, k) => list.rows.some((r) => r.client.id === k.clientId)
  },
  'hmrc.get': { arrange: async (k) => ({ id: (await submission(k)).submission.id }), shows: 'refused' },
  'hmrc.save': { arrange: (k) => ({ values: { clientId: k.clientId, kind: 'vat_return', periodEnd: '2026-09-30', submittedOn: '2026-10-21' } }), shows: 'refused' },
  // A record the practice must keep: partners only.
  'hmrc.delete': { arrange: async (k) => ({ id: (await submission(k)).submission.id }), shows: 'refused', minRole: 'partner' },

  // ── Onboarding gaps ──
  'onboarding.gaps': { arrange: () => undefined, shows: (list, k) => list.rows.some((r) => r.client.id === k.clientId) },
  'onboarding.forClient': { arrange: (k) => ({ clientId: k.clientId }), shows: 'refused' },
  'onboarding.mark': { arrange: (k) => ({ clientId: k.clientId, requirement: 'email', status: 'provided' }), shows: 'refused' },
  'onboarding.unmark': {
    arrange: async (k) => {
      await seed(k, 'onboarding.mark', { clientId: k.clientId, requirement: 'email', status: 'provided' })
      return { clientId: k.clientId, requirement: 'email' }
    },
    shows: 'refused'
  },
  // Only those who may see the client tidy its mark.
  'onboarding.recheck': {
    arrange: async (k) => {
      await coveredMark(k)
    },
    shows: (r) => r.marksSettled > 0
  },

  // ── AML checks ──
  'aml.list': {
    arrange: async (k) => {
      await check(k)
      return {}
    },
    shows: (list, k) => list.rows.some((r) => r.client.id === k.clientId)
  },
  // The client's check is awaiting evidence; the outsider's own client has none.
  'aml.summary': {
    arrange: async (k) => {
      await check(k, 'pending')
    },
    shows: (summary) => summary.notVerified > 0
  },
  'aml.forClient': {
    arrange: async (k) => {
      await check(k)
      return { clientId: k.clientId }
    },
    shows: 'refused'
  },
  'aml.get': { arrange: async (k) => ({ id: (await check(k)).check.id }), shows: 'refused' },
  'aml.save': {
    arrange: (k) => ({ values: { clientId: k.clientId, kind: 'review', checkedOn: '2026-10-21', riskLevel: 'medium', outcome: 'verified' } }),
    shows: 'refused'
  },
  // Partners only, and only once five years have passed since the relationship ended.
  'aml.delete': {
    arrange: async (k) => {
      const { id } = (await check(k)).check
      k.db.prepare("UPDATE clients SET status = 'former_client', relationship_ended_on = '2020-03-31' WHERE id = ?").run(k.clientId)
      return { id }
    },
    shows: 'refused',
    minRole: 'partner'
  },
  // An ID number is shown only to a manager or a partner who has just entered their password again (OD-7, P1.57).
  'aml.reveal': {
    arrange: async (k) => {
      const id = (await check(k)).check.id
      withPasswordEntered(k)
      return { id }
    },
    shows: 'refused',
    minRole: 'manager'
  },

  // ── Data issues ──
  'issues.list': {
    arrange: (k) => {
      issue(k)
      return {}
    },
    shows: (list, k) => list.rows.some((r) => r.client?.id === k.clientId)
  },
  // The outsider's own client has no issues, and staff don't see the practice's own.
  'issues.summary': {
    arrange: (k) => {
      issue(k)
    },
    shows: (summary) => summary.open > 0
  },
  'issues.get': { arrange: (k) => ({ id: issue(k) }), shows: 'refused' },
  'issues.setStatus': { arrange: (k) => ({ ids: [issue(k)], status: 'in_progress' }), shows: 'refused' },
  'issues.setNote': { arrange: (k) => ({ id: issue(k), note: 'Made-up note: asked the client for the letter' }), shows: 'refused' },
  // A choose-a-value issue on the client: anyone who may work on it uses the value set aside (07 §9 row 5).
  'issues.applyValue': { arrange: async (k) => ({ id: await choice(k), choice: 'other' }), shows: 'refused' },

  // ── The audit log: managers and partners ──
  'audit.list': {
    arrange: async (k) => {
      await seed(k, 'clients.update', { id: k.clientId, values: { notes: 'Year end to move' } })
      return {}
    },
    shows: (page, k) => page.entries.some((e) => e.client?.id === k.clientId),
    minRole: 'manager'
  },
  // The answer says where the file went; the file shows the client's entries.
  'audit.exportCsv': {
    arrange: async (k) => {
      await seed(k, 'clients.update', { id: k.clientId, values: { notes: 'Year end to move' } })
      const path = join(exportsDir, `audit-${++exported}.csv`)
      setBackupPlatform({
        chooseFolder: async () => null,
        chooseBackupFile: async () => null,
        chooseSavePath: async () => path,
        openPath: async () => '',
        renderPdf: async () => Buffer.alloc(0),
        printHtml: async () => false,
        notify: () => undefined,
        relaunch: () => undefined
      })
      return {}
    },
    shows: (r, k) => r.saved && r.path !== null && readFileSync(r.path, 'utf8').includes(nameOf(k)),
    minRole: 'manager'
  }
})

describe('client scoping, by a second route', () => {
  it('hmrc.list keeps a member of staff to the clients assigned to them when asked for one client', () =>
    checkClientScoping('hmrc.list', {
      arrange: async (k) => {
        await submission(k)
        return { clientId: k.clientId }
      },
      shows: (list, k) => list.rows.some((r) => r.client.id === k.clientId)
    }))

  it('hmrc.save keeps a member of staff to the clients assigned to them when changing a submission', () =>
    checkClientScoping('hmrc.save', {
      arrange: async (k) => ({ id: (await submission(k)).submission.id, values: { reference: 'MADE-UP-0002' } }),
      shows: 'refused'
    }))

  it('aml.save keeps a member of staff to the clients assigned to them when changing a check', () =>
    checkClientScoping('aml.save', {
      arrange: async (k) => ({ id: (await check(k)).check.id, values: { notes: 'Made-up note: seen again' } }),
      shows: 'refused'
    }))

  it('issues.list keeps a member of staff to the clients assigned to them when asked for one client', () =>
    checkClientScoping('issues.list', {
      arrange: (k) => {
        issue(k)
        return { clientId: k.clientId }
      },
      shows: (list, k) => list.rows.some((r) => r.client?.id === k.clientId)
    }))
})

describe('a recheck of the onboarding gaps', () => {
  it('tidies the marks of only the clients the person may see, recording nothing in their name about anyone else’s', async () => {
    for (const who of ['outsider', 'staff', 'manager'] as const) {
      registerAllForTest()
      const k = scopeKit()
      await coveredMark(k)
      k.signInAs(who)
      const r = await k.ipc.ok('onboarding.recheck', undefined)
      const day = await k.ipc.ok('activity.day', {})
      const marks = (k.db.prepare('SELECT count(*) AS n FROM onboarding_marks WHERE client_id = ?').get(k.clientId) as { n: number }).n
      const noted = (await seed(k, 'onboarding.gaps', undefined)).checkedAt
      if (who === 'outsider') {
        expect({ settled: r.marksSettled, marks, noted }, who).toEqual({ settled: 0, marks: 1, noted: null })
        expect(day.items.length, who).toBeGreaterThan(0)
        expect(day.items.filter((i) => i.client?.id === k.clientId || i.summary.includes(nameOf(k))), who).toEqual([])
      } else {
        // Sam's covers his own clients only, so the time every client was checked waits for a manager's or a partner's.
        expect({ settled: r.marksSettled, marks, noted }, who).toEqual({ settled: 1, marks: 0, noted: who === 'manager' ? new Date(SCOPE_AT).toISOString() : null })
        expect(day.items.some((i) => i.client?.id === k.clientId), who).toBe(true)
      }
    }
  })
})

describe('treating a deadline as history', () => {
  it('leaves the row as it was when the outsider or a member of staff is refused, and a manager’s call changes it', async () => {
    for (const who of ['outsider', 'staff', 'manager'] as const) {
      registerAllForTest()
      const k = scopeKit()
      const id = await accounts(k)
      k.signInAs(who)
      const r = await k.ipc.call('deadlines.setHistoric', { id, historic: true })
      const row = k.db.prepare('SELECT historic, updated_at FROM deadlines WHERE id = ?').get(id) as { historic: number; updated_at: string }
      if (who === 'manager') {
        expect(r.ok && r.data.historic, who).toBe(true)
        expect(row.historic, who).toBe(1)
      } else {
        expect(r.ok ? 'ok' : r.error.code, who).toBe('forbidden')
        expect(row.historic, who).toBe(0)
      }
      clearHandlers()
      clearJobs()
      clearSessionBindings()
    }
  })
})

describe('using the other value of a data issue', () => {
  it('leaves the client and the issue as they were when the outsider is refused, and a member of staff’s call writes the value', async () => {
    for (const who of ['outsider', 'staff'] as const) {
      registerAllForTest()
      const k = scopeKit()
      const id = await choice(k)
      k.signInAs(who)
      const r = await k.ipc.call('issues.applyValue', { id, choice: 'other' })
      const client = k.db.prepare('SELECT ct_utr FROM clients WHERE id = ?').get(k.clientId) as { ct_utr: string }
      const row = k.db.prepare('SELECT status FROM data_issues WHERE id = ?').get(id) as { status: string }
      if (who === 'staff') {
        expect(r.ok && r.data.status, who).toBe('resolved')
        expect({ ctUtr: client.ct_utr, status: row.status }, who).toEqual({ ctUtr: CT_UTR.other, status: 'resolved' })
      } else {
        expect(r.ok ? 'ok' : r.error.code, who).toBe('forbidden')
        expect({ ctUtr: client.ct_utr, status: row.status }, who).toEqual({ ctUtr: CT_UTR.kept, status: 'open' })
      }
      clearHandlers()
      clearJobs()
      clearSessionBindings()
    }
  })
})
