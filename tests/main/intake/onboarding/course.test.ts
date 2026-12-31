/**
 * The course of a client's onboarding (block 11G, OD-155;
 * src/main/intake/onboarding/course.ts and steps.ts): when a checklist starts,
 * what settles a step, who is held and who may go, and how it ends. Everyone
 * is made up.
 */
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { USUAL_STEPS } from '@shared/domain/onboarding'
import { catchUp, finishOnboarding } from '@main/intake/onboarding/course'
import { setStep } from '@main/intake/onboarding/act'
import { clientOnboarding } from '@main/intake/onboarding/list'
import { setClientStatus, updateClient } from '@main/records/clients/clients'
import { markGap } from '@main/records/compliance/onboarding'
import { actorFor } from '../../../helpers/db'
import { day, onboardingPractice, refusalOf, type OnboardingPractice } from './kit'

const partner = actorFor('partner')
const manager = actorFor('manager')
const staff = actorFor('staff')
let p: OnboardingPractice
beforeEach(() => void (p = onboardingPractice()))
afterEach(() => p.done())

const states = (clientId: number, at?: Date): Record<string, string> => Object.fromEntries(p.get(clientId, at).steps.map((s) => [s.key, s.state]))
const statusOf = (id: number): unknown => p.db.prepare('SELECT status FROM clients WHERE id = ?').pluck().get(id)
const activate = (ids: number[], who = partner, at = day(1)): unknown => setClientStatus(p.db, who, { ids, status: 'active' }, at)
/** Settles every step a person settles. */
const settleByHand = (clientId: number, at = day(1)): void => {
  for (const s of p.get(clientId, at).steps.filter((x) => x.kind === 'hand')) setStep(p.db, manager, { id: s.id, state: 'verified' }, at)
}
const audits = (): string[] => p.db.prepare("SELECT summary FROM audit_log WHERE action LIKE 'clientOnboarding.%' ORDER BY id").pluck().all() as string[]

describe('a checklist', () => {
  it('starts with the practice’s steps when a client is added as, or becomes, Onboarding, and for no other', () => {
    const id = p.add('Ann Lee')
    const { steps, state, startedOn, left } = p.get(id)
    expect([state, startedOn, steps.map((s) => s.key)]).toEqual(['open', '2026-12-01', USUAL_STEPS.map((s) => s.key)])
    expect(left).toHaveLength(USUAL_STEPS.length)
    const other = p.add('Bo Reed', { status: 'active' })
    expect(refusalOf(() => p.get(other))).toBe('no checklist')
    setClientStatus(p.db, partner, { ids: [other], status: 'onboarding' }, day(2))
    expect(p.get(other).startedOn).toBe('2026-12-03')
    expect(audits()).toEqual(['Started the onboarding checklist: 8 steps', 'Started the onboarding checklist: 8 steps'])
  })

  it('starts nowhere, and holds nobody, while onboarding is switched off', () => {
    p.switched.on = false
    const id = p.add('Ann Lee')
    activate([id])
    expect([statusOf(id), p.db.prepare('SELECT count(*) FROM client_onboardings').pluck().get()]).toEqual(['active', 0])
  })

  it('is given to the clients who were in Onboarding before it was switched on, once', () => {
    p.switched.on = false
    const id = p.add('Ann Lee')
    p.add('Bo Reed', { status: 'active' })
    p.switched.on = true
    expect([catchUp(p.db, day(3)), catchUp(p.db, day(4))]).toEqual([1, 0])
    expect(p.get(id).startedOn).toBe('2026-12-04')
  })
})

describe('a step the app reads off the record', () => {
  it('is settled by what is there, and opens again when that goes', () => {
    const id = p.add('Ann Lee')
    expect(p.step(id, 'record').lacks).toEqual(expect.arrayContaining(['Email address', 'Self Assessment UTR']))
    p.complete(id)
    // The letter, the check and the authorisation have steps of their own.
    expect(states(id)).toMatchObject({ record: 'verified', engagement_letter: 'outstanding', aml: 'outstanding', authorisation: 'outstanding' })
    p.sign(id, '2026-12-01')
    p.checked.add(id)
    p.authorised.add(id)
    expect(states(id)).toMatchObject({ engagement_letter: 'verified', aml: 'verified', authorisation: 'verified', record: 'verified', identity: 'outstanding' })
    expect(p.step(id, 'aml')).toMatchObject({ settledBy: null, settledAt: day(0).toISOString() })
    p.sign(id, null, day(2))
    p.checked.clear()
    expect(states(id, day(2))).toMatchObject({ engagement_letter: 'outstanding', aml: 'outstanding' })
    expect(p.step(id, 'aml', day(2)).settledAt).toBeNull()
  })

  it('isn’t needed where Onboarding gaps says so; but for AML only a check on file counts', () => {
    const id = p.add('Ann Lee')
    markGap(p.db, staffOf(id), { clientId: id, requirement: 'signed_64_8', status: 'waived', reason: 'They file it themselves.' }, day(0))
    markGap(p.db, staffOf(id), { clientId: id, requirement: 'aml_check', status: 'waived', reason: 'Known for years.' }, day(0))
    expect(p.step(id, 'authorisation')).toMatchObject({ state: 'not_needed', reason: 'They file it themselves.' })
    // A better reason later is no new day.
    markGap(p.db, staff, { clientId: id, requirement: 'signed_64_8', status: 'waived', reason: 'Their bookkeeper files it.' }, day(2))
    expect(p.step(id, 'authorisation', day(2))).toMatchObject({ reason: 'Their bookkeeper files it.', settledAt: day(0).toISOString() })
    expect(p.step(id, 'aml').state).toBe('outstanding')
    markGap(p.db, staffOf(id), { clientId: id, requirement: 'aml_check', status: 'provided' }, day(0))
    expect(p.step(id, 'aml').state).toBe('outstanding')
  })

  it('isn’t asked of a client it doesn’t apply to', () => {
    const id = p.add('Fell Trust', { type: 'trust' })
    p.db.prepare("INSERT INTO client_services (client_id, service) VALUES (?, 'bookkeeping')").run(id)
    expect(p.step(id, 'authorisation')).toMatchObject({ state: 'not_needed', reason: 'Not asked of a client of this type with these services.' })
  })
})
const staffOf = (clientId: number) => (p.db.prepare('UPDATE clients SET assigned_to = ? WHERE id = ?').run(staff.id, clientId), staff)

describe('a step’s turn', () => {
  it('comes once the one before it is settled, and its days are counted from then', () => {
    const id = p.add('Ann Lee')
    expect(p.step(id, 'records')).toMatchObject({ waitsFor: 'Engagement letter signed', openSince: null, dueOn: null })
    expect(p.step(id, 'identity')).toMatchObject({ waitsFor: null, openSince: '2026-12-01', dueOn: '2026-12-04' })
    p.sign(id, '2026-12-05', day(5))
    expect(p.step(id, 'records', day(9))).toMatchObject({ waitsFor: null, openSince: '2026-12-06', dueOn: '2026-12-10', stalled: false })
    expect(p.step(id, 'records', day(11)).stalled).toBe(false)
    expect(p.step(id, 'records', day(12)).stalled).toBe(true)
    expect(p.step(id, 'clearance_reply', day(12))).toMatchObject({ waitsFor: 'Professional clearance requested', stalled: false })
  })

  it('is no longer waited for once it is settled itself', () => {
    const id = p.add('Ann Lee')
    setStep(p.db, manager, { id: p.step(id, 'records').id, state: 'verified' }, day(1))
    expect(p.step(id, 'records', day(1))).toMatchObject({ state: 'verified', waitsFor: null, openSince: '2026-12-02' })
  })

  it('goes again when the one before it opens again', () => {
    const id = p.add('Ann Lee')
    p.sign(id, '2026-12-02', day(1))
    p.sign(id, null, day(3))
    expect(p.step(id, 'records', day(3))).toMatchObject({ openSince: null, waitsFor: 'Engagement letter signed' })
    p.sign(id, '2026-12-08', day(7))
    expect(p.step(id, 'records', day(8)).openSince).toBe('2026-12-08')
  })
})

describe('making the client Active', () => {
  it('is refused from every screen while a required step is left, and nothing changes', () => {
    const id = p.add('Ann Lee')
    const other = p.add('Bo Reed', { status: 'prospect' })
    const said = refusalOf(() => activate([other, id]))
    expect(said).toMatch(/^Ann Lee is still being onboarded: Engagement letter signed, [^,]+, [^,]+ and 5 others are left\. The Onboarding tab says how to settle them, or a manager /)
    expect([statusOf(id), statusOf(other)]).toEqual(['onboarding', 'prospect'])
    expect(refusalOf(() => updateClient(p.db, partner, { id, values: { status: 'active', phone: '01632 960002' } }, day(1)))).toMatch(/still being onboarded/)
    expect(p.db.prepare('SELECT phone FROM clients WHERE id = ?').pluck().get(id)).toBeNull()
  })

  it('isn’t got round by way of another status', () => {
    const id = p.add('Ann Lee')
    setClientStatus(p.db, partner, { ids: [id], status: 'review_required' }, day(1))
    expect(refusalOf(() => activate([id]))).toMatch(/still being onboarded/)
    const { id: checklist, state } = p.get(id)
    setClientStatus(p.db, partner, { ids: [id], status: 'onboarding' }, day(2))
    // Back in Onboarding, they go on with the one they had.
    expect([state, p.get(id).id, audits()]).toEqual(['open', checklist, ['Started the onboarding checklist: 8 steps']])
  })

  it('names the first three steps that are left', () => {
    const id = p.add('Ann Lee')
    const said = (required: string[]): string => {
      p.db.prepare(`UPDATE client_onboarding_steps SET required = key IN (${required.map(() => '?').join(', ')})`).run(...required)
      return refusalOf(() => activate([id])).split('. The Onboarding tab')[0]
    }
    expect(said(['identity', 'records', 'aml', 'record'])).toMatch(/: [^,]+, [^,]+, [^,]+ and 1 other are left$/)
    expect(said(['identity', 'records', 'aml'])).toMatch(/: Photo ID and proof of address, [^,]+ and [^,]+ are left$/)
    expect(said(['identity'])).toBe('Ann Lee is still being onboarded: Photo ID and proof of address is left')
  })

  it('finishes the checklist when everything required is settled, on whichever screen', () => {
    const [id, two] = [p.add('Ann Lee'), p.add('Bo Reed')]
    for (const x of [id, two]) {
      p.complete(x)
      p.sign(x, '2026-12-01')
      p.checked.add(x)
      p.authorised.add(x)
      settleByHand(x)
      expect(p.get(x, day(1))).toMatchObject({ left: [], finish: 'ready' })
    }
    activate([id], staffOf(id))
    finishOnboarding(p.db, staffOf(two), { clientId: two }, day(2))
    for (const x of [id, two]) expect([statusOf(x), p.get(x, day(3)).state, p.get(x, day(3)).finish]).toEqual(['active', 'complete', null])
    expect(audits().slice(-2)).toEqual(['Finished the onboarding checklist', 'Finished the onboarding checklist'])
  })

  it('before that takes a reason and a manager, and a partner while no AML check is on file; both are kept', () => {
    const id = p.add('Ann Lee')
    const go = (who: typeof partner, reason: string | null = 'Known to the firm'): string => refusalOf(() => finishOnboarding(p.db, who, { clientId: id, reason }, day(2)))
    // What the screen offers each of them is the same rule.
    const offered = (): unknown[] => [staff, manager, partner].map((who) => clientOnboarding(p.db, who, id, day(2), false)?.finish)
    expect(go(staff)).toMatch(/isn’t assigned to you/)
    expect(go(staffOf(id))).toMatch(/partner/)
    expect(offered()).toEqual(['partner', 'partner', 'reason'])
    expect(go(manager)).toMatch(/partner/)
    p.checked.add(id)
    expect(offered()).toEqual(['manager', 'reason', 'reason'])
    expect(go(staff)).toMatch(/manager/)
    expect(go(manager, null)).toBe('7 steps are left. Say why this client is made active before that.')
    expect(go(manager, '  ')).toMatch(/Say why/)
    expect(go(manager)).toBe('not refused')
    expect(statusOf(id)).toBe('active')
    expect(p.get(id)).toMatchObject({ state: 'overridden', override: { by: 'Morgan Manager', reason: 'Known to the firm' }, finish: null })
    expect(p.get(id).override?.left).toContain('Records and prior-year papers')
    expect(audits().at(-1)).toMatch(/^Made active before the onboarding checklist was finished \(Engagement letter signed, .* left\): Known to the firm$/)
    expect(go(partner)).toBe('This client has no open onboarding checklist.')
  })

  it('takes a partner before the end with no AML check on file, though the practice’s list doesn’t ask for one', () => {
    const id = p.add('Ann Lee')
    p.db.prepare("UPDATE client_onboarding_steps SET required = 0 WHERE key = 'aml'").run()
    const go = (who: typeof partner): string => refusalOf(() => finishOnboarding(p.db, who, { clientId: id, reason: 'Known to the firm' }, day(2)))
    expect(go(manager)).toMatch(/partner/)
    expect(go(partner)).toBe('not refused')
  })

  it('isn’t held up by a step that isn’t required', () => {
    const id = p.add('Ann Lee')
    p.db.prepare('UPDATE client_onboarding_steps SET required = 0').run()
    activate([id])
    expect(p.get(id).state).toBe('complete')
  })
})

describe('a client the practice stops acting for', () => {
  it('has the checklist ended, as it was left, and starts a new one on coming back', () => {
    const id = p.add('Ann Lee')
    setClientStatus(p.db, partner, { ids: [id], status: 'former_client' }, day(4))
    expect(p.get(id, day(20))).toMatchObject({ state: 'ended', left: [], finish: null, arrived: [] })
    expect(p.step(id, 'identity', day(20)).state).toBe('outstanding')
    setClientStatus(p.db, partner, { ids: [id], status: 'onboarding' }, day(30))
    expect(p.get(id)).toMatchObject({ state: 'open', startedOn: '2026-12-31' })
  })

  it('or whom an import made Active, or whose company was dissolved, has it ended all the same', () => {
    const [ann, ben, cal, dee] = [p.add('Ann Lee'), p.add('Ben Ode'), p.add('Cal Roe'), p.add('Dee Ltd', { type: 'company' })]
    // An import writes the status itself and tells nobody.
    const imported = p.db.prepare('UPDATE clients SET status = ? WHERE id = ?')
    imported.run('active', ann)
    imported.run('ceased', ben)
    p.db.prepare("UPDATE clients SET company_status = 'dissolved' WHERE id = ?").run(dee)
    expect([catchUp(p.db, day(4)), catchUp(p.db, day(4))]).toEqual([3, 0])
    expect([ann, ben, cal, dee].map((id) => p.get(id, day(4)).state)).toEqual(['ended', 'ended', 'open', 'ended'])
    const ended = (why: string): string => `Ended the onboarding checklist: ${why}`
    expect(audits().slice(-3)).toEqual([ended('an import made the client Active'), ended('no longer a client'), ended('no longer a client')])
  })
})
