/**
 * Working through a client's onboarding checklist (block 11G;
 * src/main/intake/onboarding/act.ts and list.ts): settling a step by hand,
 * files on one, whom to ask again, and what has stalled. Everyone is made up.
 */
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import type { StepState } from '@shared/domain/onboarding'
import { addStepFiles, noteAsked, removeStepFile, setStep } from '@main/intake/onboarding/act'
import { clientOnboarding, listChasers, listOnboarding, tellStalled } from '@main/intake/onboarding/list'
import { setClientStatus } from '@main/records/clients/clients'
import { clientGaps } from '@main/records/compliance/onboarding'
import { actorFor } from '../../../helpers/db'
import { day, onboardingPractice, refusalOf, type OnboardingPractice } from './kit'

const partner = actorFor('partner')
const manager = actorFor('manager')
const staff = actorFor('staff')
let p: OnboardingPractice
let ann: number
beforeEach(() => {
  p = onboardingPractice()
  ann = p.add('Ann Lee', { assignedToId: staff.id })
})
afterEach(() => p.done())

const set = (key: string, state: StepState, reason: string | null = null, at = day(1), who = staff): string => refusalOf(() => setStep(p.db, who, { id: p.step(ann, key, at).id, state, reason }, at))
/** A file in a client's folder, as its record. */
function file(clientId: number, name: string, source = 'email', at = day(1)): number {
  const folder = (p.db.prepare('SELECT id FROM file_folders WHERE client_id = ?').pluck().get(clientId) ?? p.db.prepare('INSERT INTO file_folders (client_id, folder_name) VALUES (?, ?)').run(clientId, `C${clientId}`).lastInsertRowid) as number
  return Number(p.db.prepare("INSERT INTO client_files (folder_id, rel_path, file_name, size_bytes, source, created_at) VALUES (?, ?, ?, 10, ?, ?)").run(folder, name, name, source, at.toISOString()).lastInsertRowid)
}

describe('settling a step by hand', () => {
  it('keeps who and when, and a reason for one that isn’t needed; and opens it again', () => {
    expect(set('identity', 'verified')).toBe('not refused')
    expect(p.step(ann, 'identity', day(3))).toMatchObject({ state: 'verified', settledBy: 'Sam Staff', settledAt: day(1).toISOString(), dueOn: null })
    expect(set('identity', 'outstanding')).toBe('not refused')
    expect(p.step(ann, 'identity')).toMatchObject({ state: 'outstanding', settledBy: null, settledAt: null })
    expect(set('identity', 'not_needed')).toBe('Enter why it isn’t needed.')
    expect(set('identity', 'not_needed', 'Seen last year')).toBe('not refused')
    expect(p.step(ann, 'identity')).toMatchObject({ state: 'not_needed', reason: 'Seen last year' })
    expect(p.db.prepare("SELECT summary FROM audit_log WHERE action = 'clientOnboarding.setStep' ORDER BY id DESC LIMIT 1").pluck().get()).toBe('“Photo ID and proof of address”: not needed (Seen last year)')
  })

  it('can’t say that one the record settles is done, and says where it is settled', () => {
    expect(set('aml', 'verified')).toBe('“AML due diligence recorded” is settled by the client’s record: record the check on the client’s AML tab.')
    expect(set('aml', 'not_needed', 'Known for years', day(1), partner)).toMatch(/is settled by the client’s record/)
    expect(set('record', 'received')).toMatch(/fill in what the client’s record lacks/)
    expect(set('engagement_letter', 'verified')).toMatch(/enter the engagement letter date/)
    expect(set('engagement_letter', 'received')).toBe('not refused')
    expect(p.step(ann, 'engagement_letter').state).toBe('received')
    p.sign(ann, '2026-12-02', day(1))
    expect(set('engagement_letter', 'outstanding')).toMatch(/opens again when that changes/)
  })

  it('says of one that it isn’t needed as Onboarding gaps does, and takes that back', () => {
    expect(set('authorisation', 'not_needed', 'They file it themselves')).toBe('not refused')
    const gap = (): unknown => clientGaps(p.db, partner, ann).items.find((g) => g.key === 'signed_64_8')
    expect(gap()).toMatchObject({ status: 'waived', markReason: 'They file it themselves' })
    expect(p.step(ann, 'authorisation')).toMatchObject({ state: 'not_needed', reason: 'They file it themselves' })
    expect(set('authorisation', 'outstanding')).toBe('not refused')
    expect(gap()).toMatchObject({ status: 'missing' })
    expect(p.step(ann, 'authorisation').state).toBe('outstanding')
  })

  it('offers for each step only what may be said of it', () => {
    const can = (): Record<string, StepState[]> => Object.fromEntries(p.get(ann, day(1)).steps.map((s) => [s.key, s.can]))
    expect(can()).toMatchObject({ identity: ['received', 'verified', 'not_needed'], engagement_letter: ['received', 'not_needed'], authorisation: ['received', 'not_needed'], aml: ['received'], record: [] })
    set('identity', 'received')
    set('aml', 'received')
    set('authorisation', 'not_needed', 'They file it themselves')
    p.sign(ann, '2026-12-02', day(1))
    p.complete(ann, day(1))
    expect(can()).toMatchObject({ identity: ['verified', 'not_needed', 'outstanding'], aml: ['outstanding'], authorisation: ['outstanding'], engagement_letter: [], record: [] })
    set('identity', 'verified')
    set('records', 'not_needed', 'New in business')
    expect(can()).toMatchObject({ identity: ['outstanding'], records: ['outstanding'] })
    // One that doesn't apply to the client was said not to be needed by nobody.
    const trust = p.add('Fell Trust', { type: 'trust' })
    p.db.prepare("INSERT INTO client_services (client_id, service) VALUES (?, 'bookkeeping')").run(trust)
    expect(p.step(trust, 'authorisation')).toMatchObject({ state: 'not_needed', can: [] })
  })

  it('is for whoever sees the client, and for an open checklist', () => {
    const other = p.add('Bo Reed')
    expect(refusalOf(() => setStep(p.db, staff, { id: p.step(other, 'identity').id, state: 'verified' }, day(1)))).toMatch(/isn’t assigned to you/)
    const { id } = p.step(ann, 'identity')
    setClientStatus(p.db, partner, { ids: [ann], status: 'former_client' }, day(2))
    expect(refusalOf(() => setStep(p.db, staff, { id, state: 'verified' }, day(3)))).toMatch(/has ended/)
    expect(refusalOf(() => setStep(p.db, staff, { id: 9_999, state: 'verified' }, day(3)))).toMatch(/no longer there/)
  })
})

describe('files on a step', () => {
  it('make it Received and no more, are there once, and are the client’s own', () => {
    const passport = file(ann, 'Passport.jpg')
    const { id } = p.step(ann, 'identity')
    addStepFiles(p.db, staff, { id, fileIds: [passport, passport] }, day(1))
    addStepFiles(p.db, staff, { id, fileIds: [passport] }, day(1))
    expect(p.step(ann, 'identity')).toMatchObject({ state: 'received', files: [{ fileId: passport, name: 'Passport.jpg' }] })
    expect(p.db.prepare("SELECT summary FROM audit_log WHERE action = 'clientOnboarding.addFiles'").pluck().all()).toEqual(['Put a file on “Photo ID and proof of address”'])
    const other = p.add('Bo Reed')
    expect(refusalOf(() => addStepFiles(p.db, partner, { id, fileIds: [file(other, 'Theirs.pdf')] }, day(1)))).toBe('Theirs.pdf belongs to another client.')
    expect(refusalOf(() => addStepFiles(p.db, staff, { id, fileIds: [] }, day(1)))).toBe('Choose the files.')
    set('identity', 'verified')
    addStepFiles(p.db, staff, { id, fileIds: [file(ann, 'Bill.pdf')] }, day(2))
    expect(p.step(ann, 'identity').state).toBe('verified')
    removeStepFile(p.db, staff, p.step(ann, 'identity').files[0].id, day(2))
    expect(p.step(ann, 'identity')).toMatchObject({ state: 'verified', files: [{ name: 'Bill.pdf' }] })
  })

  it('are fifty at most', () => {
    const { id } = p.step(ann, 'identity')
    addStepFiles(p.db, staff, { id, fileIds: Array.from({ length: 49 }, (_, n) => file(ann, `Bill ${n}.pdf`)) }, day(1))
    expect(refusalOf(() => addStepFiles(p.db, staff, { id, fileIds: [file(ann, 'One.pdf'), file(ann, 'Two.pdf')] }, day(1)))).toBe('A step has at most 50 files.')
    expect(p.step(ann, 'identity').files).toHaveLength(49)
    expect(refusalOf(() => addStepFiles(p.db, staff, { id, fileIds: [file(ann, 'Three.pdf')] }, day(1)))).toBe('not refused')
  })

  it('keep their name when the file’s record goes', () => {
    const passport = file(ann, 'Passport.jpg')
    addStepFiles(p.db, staff, { id: p.step(ann, 'identity').id, fileIds: [passport] }, day(1))
    p.db.prepare('DELETE FROM client_files WHERE id = ?').run(passport)
    expect(p.step(ann, 'identity').files).toEqual([{ id: expect.any(Number), fileId: null, name: 'Passport.jpg' }])
  })

  it('are offered when they came from the client since it started, and are on no step', () => {
    file(ann, 'Before.pdf', 'email', new Date(day(0).getTime() - 1))
    file(ann, 'By hand.pdf', 'app')
    file(ann, '2026-12-02 from ann.lee@example.com - Hello.eml')
    p.db.prepare("UPDATE client_files SET state = 'missing', missing_since = '2026-12-02T09:00:00.000Z' WHERE id = ?").run(file(ann, 'Gone.pdf'))
    const [bill, letter] = [file(ann, 'Bill.pdf', 'whatsapp'), file(ann, 'Letter.pdf', 'email', day(2))]
    expect(p.get(ann, day(3)).arrived.map((f) => f.fileId)).toEqual([letter, bill])
    addStepFiles(p.db, staff, { id: p.step(ann, 'identity').id, fileIds: [bill] }, day(3))
    expect(p.get(ann, day(3)).arrived.map((f) => f.name)).toEqual(['Letter.pdf'])
  })
})

describe('what an enquiry sent before it was a client', () => {
  it('is offered on their first checklist, and not again on another', () => {
    const at = (n: number): string => day(n).toISOString()
    p.db.prepare("INSERT INTO enquiries (name, status, client_id, won_at, created_at, updated_at) VALUES ('Ann Lee', 'won', ?, ?, ?, ?)").run(ann, at(0), at(-10), at(0))
    file(ann, 'Older.pdf', 'email', day(-11))
    file(ann, 'Passport.jpg', 'email', day(-9))
    const names = (n: number): string[] => p.get(ann, day(n)).arrived.map((f) => f.name)
    expect(names(1)).toEqual(['Passport.jpg'])
    setClientStatus(p.db, partner, { ids: [ann], status: 'former_client' }, day(4))
    setClientStatus(p.db, partner, { ids: [ann], status: 'onboarding' }, day(400))
    expect(names(400)).toEqual([])
  })
})

describe('whom to ask again', () => {
  const chasers = (at: Date, who = staff) => listChasers(p.db, who, at)

  it('is a client two days after a step’s turn, and again two days after each time, for all that they owe', () => {
    expect(chasers(day(1))).toEqual([])
    const [due] = chasers(day(2))
    expect([due.client.name, due.steps.map((s) => s.label)]).toEqual(['Ann Lee', ['Engagement letter signed', 'Photo ID and proof of address']])
    noteAsked(p.db, staff, { clientId: ann, stepIds: due.steps.map((s) => s.id) }, day(2))
    expect(chasers(day(3))).toEqual([])
    p.sign(ann, '2026-12-04', day(3))
    // What came up since is asked for with what is due.
    expect(chasers(day(4))[0].steps.map((s) => [s.label, s.timesAsked, s.lastAskedOn])).toEqual([['Photo ID and proof of address', 1, '2026-12-03'], ['Records and prior-year papers', 0, null]])
    set('identity', 'received', null, day(4))
    expect(chasers(day(4))).toEqual([])
    expect(chasers(day(5))[0].steps.map((s) => s.label)).toEqual(['Records and prior-year papers'])
  })

  it('shows staff their own clients, and those who have waited longest first', () => {
    p.add('Bo Reed', {}, day(-3))
    expect(chasers(day(2)).map((c) => c.client.name)).toEqual(['Ann Lee'])
    expect(chasers(day(2), manager).map((c) => c.client.name)).toEqual(['Bo Reed', 'Ann Lee'])
    expect(refusalOf(() => noteAsked(p.db, staff, { clientId: ann, stepIds: [9_999] }, day(2)))).toMatch(/no longer there/)
  })
})

describe('the list of clients being onboarded', () => {
  it('says what is open, what has stalled, what is to be looked at, and who is ready', () => {
    set('identity', 'received')
    const two = p.add('Bo Reed')
    p.db.prepare('UPDATE client_onboarding_steps SET required = 0 WHERE onboarding_id = (SELECT id FROM client_onboardings WHERE client_id = ?)').run(two)
    const rows = listOnboarding(p.db, manager, day(4))
    expect(rows).toMatchObject([
      { client: { name: 'Ann Lee', assignedTo: { name: 'Sam Staff' } }, startedOn: '2026-12-01', settled: 0, steps: 8,
        open: ['Engagement letter signed', 'Photo ID and proof of address', 'Record details'], stalled: ['Engagement letter signed'], toVerify: 1, ready: false },
      { client: { name: 'Bo Reed', assignedTo: null }, open: [], ready: true }
    ])
    expect(listOnboarding(p.db, staff, day(4)).map((r) => r.client.name)).toEqual(['Ann Lee'])
    setClientStatus(p.db, partner, { ids: [ann], status: 'former_client' }, day(4))
    expect(listOnboarding(p.db, manager, day(4)).map((r) => r.client.name)).toEqual(['Bo Reed'])
  })

  it('is read without writing anything down where nothing may be written', () => {
    const written = (): unknown => p.db.prepare("SELECT state, settled_at FROM client_onboarding_steps WHERE key = 'aml'").get()
    p.checked.add(ann)
    expect(clientOnboarding(p.db, staff, ann, day(1), false)?.steps.find((s) => s.key === 'aml')?.state).toBe('verified')
    expect(written()).toEqual({ state: 'outstanding', settled_at: null })
    clientOnboarding(p.db, staff, ann, day(1), true)
    expect(written()).toEqual({ state: 'verified', settled_at: day(1).toISOString() })
  })
})

describe('a step that has stalled', () => {
  const notices = (): Array<Record<string, unknown>> => p.db.prepare('SELECT kind, recipient_id, audience, title, body, done_at IS NOT NULL AS done FROM notifications ORDER BY id').all() as Array<Record<string, unknown>>

  it('is told of once, to whoever looks after the client, and is dealt with when nothing is stalled', () => {
    expect(tellStalled(p.db, day(3))).toBe(0)
    expect([tellStalled(p.db, day(4)), tellStalled(p.db, day(4))]).toEqual([1, 0])
    expect(notices()).toEqual([{ kind: 'intake.stalled', recipient_id: staff.id, audience: null, title: 'Onboarding Ann Lee has stalled', body: 'Engagement letter signed: open for much longer than it usually takes.', done: 0 }])
    p.sign(ann, '2026-12-05', day(4))
    tellStalled(p.db, day(4))
    expect(notices()).toMatchObject([{ done: 1 }])
    expect(tellStalled(p.db, day(5))).toBe(1)
    expect(notices()).toMatchObject([{ done: 1 }, { body: 'Photo ID and proof of address: open for much longer than it usually takes.', done: 0 }])
    setClientStatus(p.db, partner, { ids: [ann], status: 'former_client' }, day(6))
    expect(notices()).toMatchObject([{ done: 1 }, { done: 1 }])
  })

  it('is told of again when it was settled since and stands open again', () => {
    tellStalled(p.db, day(4))
    p.sign(ann, '2026-12-05', day(4))
    tellStalled(p.db, day(4))
    p.sign(ann, null, day(4))
    expect(tellStalled(p.db, day(4))).toBe(1)
    expect(notices()).toMatchObject([{ body: 'Engagement letter signed: open for much longer than it usually takes.', done: 0 }])
  })

  it('is told to the managers when nobody looks after the client, or somebody who has left', () => {
    p.db.prepare('UPDATE users SET active = 0 WHERE id = ?').run(staff.id)
    tellStalled(p.db, day(4))
    p.db.prepare('UPDATE clients SET assigned_to = NULL').run()
    tellStalled(p.db, day(5))
    expect(notices()).toMatchObject([{ recipient_id: null, audience: 'managers' }, { recipient_id: null, audience: 'managers' }])
  })
})
