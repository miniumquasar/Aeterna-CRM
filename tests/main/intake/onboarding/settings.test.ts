/**
 * The practice's own list of onboarding steps, and how often a client is
 * asked again (block 11G; src/main/intake/onboarding/settings.ts). Everyone
 * is made up.
 */
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import type { OnboardingSettings } from '@shared/contracts/onboarding'
import { USUAL_STEPS, stepsProblem, type StepDefinition } from '@shared/domain/onboarding'
import { setSetting } from '@main/db/settings'
import { setFilesSwitches } from '@main/files/switch'
import { catchUp } from '@main/intake/onboarding/course'
import { checklist } from '@main/intake/onboarding/settings'
import { clearSessionBindings } from '@main/ipc/context'
import { clearHandlers } from '@main/ipc/registry'
import { clearJobs } from '@main/jobs'
import { scopeKit, type ScopeKit } from '../../../helpers/access'
import { registerAllForTest } from '../../../helpers/ipc'

let kit: ScopeKit
afterEach(() => {
  clearJobs()
  setFilesSwitches(null)
  clearHandlers()
  clearSessionBindings()
})
/** Puts the client in Onboarding, with a checklist. */
function onboarding(): void {
  kit.db.prepare("UPDATE clients SET status = 'onboarding' WHERE id = ?").run(kit.clientId)
  catchUp(kit.db, kit.now())
}

describe('the practice’s own list', () => {
  const usual = (): OnboardingSettings => ({ steps: USUAL_STEPS.map((s) => ({ ...s })), chaseDays: 2 })
  const changed = (over: (steps: StepDefinition[]) => void, chaseDays = 2): OnboardingSettings => {
    const next = usual()
    over(next.steps)
    return { ...next, chaseDays }
  }
  beforeEach(() => {
    setFilesSwitches({ onboarding: true })
    registerAllForTest()
    kit = scopeKit()
    kit.signInAs('partner')
  })

  it('is the usual one until a partner changes it, for the checklists that start from then on', async () => {
    expect(await kit.ipc.ok('clientOnboarding.settings', undefined)).toEqual(usual())
    onboarding()
    const next = changed((steps) => {
      steps[1] = { ...steps[1], label: 'Identity', expectedDays: 5, required: false }
      steps[3].on = false
      steps.push({ key: '', label: 'Welcome call', about: '', kind: 'aml', asked: 'practice', expectedDays: 1, waitsFor: null, required: true, on: true })
    }, 4)
    const saved = await kit.ipc.ok('clientOnboarding.saveSettings', next)
    // A step of the practice's own is one a person settles, whatever the screen says of it.
    expect(saved.steps.at(-1)).toMatchObject({ key: expect.stringMatching(/^own-/), kind: 'hand', label: 'Welcome call' })
    expect((await kit.ipc.ok('clientOnboarding.get', { clientId: kit.clientId }))?.steps.map((s) => s.label)).toEqual(USUAL_STEPS.map((s) => s.label))
    kit.db.prepare("UPDATE client_onboardings SET state = 'ended', ended_at = '2026-12-01T00:00:00.000Z'").run()
    catchUp(kit.db, kit.now())
    const steps = (await kit.ipc.ok('clientOnboarding.get', { clientId: kit.clientId }))?.steps ?? []
    expect(steps.map((s) => s.label)).toEqual(['Engagement letter signed', 'Identity', 'AML due diligence recorded', 'Clearance reply received', 'Agent authorisation in place', 'Records and prior-year papers', 'Record details', 'Welcome call'])
    // What came after the one switched off comes after nothing.
    expect(steps[3].waitsFor).toBeNull()
    kit.signInAs('manager')
    expect(await kit.ipc.call('clientOnboarding.saveSettings', next)).toMatchObject({ ok: false, error: { code: 'forbidden' } })
    kit.signInAs('staff')
    expect(await kit.ipc.call('clientOnboarding.settings', undefined)).toMatchObject({ ok: false, error: { code: 'forbidden' } })
  })

  it('is refused when it couldn’t be worked through', async () => {
    const said = async (next: unknown): Promise<string> => {
      const answer = await kit.ipc.call('clientOnboarding.saveSettings', next as never)
      return answer.ok ? 'saved' : answer.error.message
    }
    expect(await said(changed((s) => void s.splice(2, 1)))).toBe('“AML due diligence recorded” can’t be removed. Switch it off instead.')
    expect(await said(changed((s) => void (s[0].waitsFor = 'records')))).toBe('“Engagement letter signed” waits for “Records and prior-year papers”, so it has to come after it.')
    expect(await said(changed((s) => void (s[1].waitsFor = 'identity')))).toMatch(/has to come after it/)
    expect(await said(changed((s) => void (s[1].waitsFor = 'gone')))).toMatch(/isn’t in the list/)
    expect(await said(changed((s) => s.forEach((x) => void (x.on = false))))).toBe('Leave at least one step switched on.')
    expect(await said(changed((s) => void (s[1].expectedDays = 0)))).toMatch(/usually takes/)
    expect(await said(changed(() => undefined, 61))).toMatch(/days between two reminders/i)
    expect(await said({ steps: 'x' })).toBe('Send the whole checklist.')
    expect(stepsProblem([])).toBe('Keep at least one step.')
    expect(stepsProblem([USUAL_STEPS[0], USUAL_STEPS[0]])).toBe('Two of these steps are the same one.')
  })

  it('is the usual one again when what is stored can’t be read', () => {
    for (const stored of ['x', [], [{ label: 'No days' }]]) {
      setSetting(kit.db, 'onboarding', 'steps', stored, null)
      expect(checklist(kit.db)).toEqual(usual().steps)
    }
  })
})
