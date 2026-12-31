/**
 * The onboarding screens' test kit: the files domain's stand-in bridge and
 * render (tests/renderer/files/kit.tsx), with made-up checklists. Everyone
 * is made up.
 */
import type { ClientOnboarding, OnboardingChaser, OnboardingRow, OnboardingStep } from '@shared/contracts/onboarding'
import { FILES_AND_MESSAGES, type FilesAndMessagesSwitches } from '@shared/files-and-messages'
import type { Role } from '@shared/domain/roles'
import { installBridge, type Answer, type FakeBridge } from '../files/kit'

export { callsTo, clientFiles, file, hearEvents, installBridge, ok, refuse, renderWithApp, type Answer, type FakeBridge } from '../files/kit'

/** A bridge that says the onboarding switch is on, and client folders too. */
export function onboardingBridge(table: Record<string, Answer>, role: Role = 'partner', switches: Partial<FilesAndMessagesSwitches> = {}): FakeBridge {
  const bridge = installBridge(table, role)
  bridge.info = { ...bridge.info, switches: { ...FILES_AND_MESSAGES, clientFolders: true, onboarding: true, ...switches } }
  return bridge
}

export const ALDER = { id: 1, code: 'CL0001', name: 'Alder Ltd', assignedTo: { id: 3, name: 'Sam Staff' } }
export const BIRCH = { id: 2, code: 'CL0002', name: 'Birch Ltd', assignedTo: null }

export function step(over: Partial<OnboardingStep> = {}): OnboardingStep {
  return {
    id: 11, key: 'identity', label: 'Photo ID and proof of address', about: 'A passport and a bank statement.', kind: 'hand', asked: 'client', required: true, expectedDays: 3,
    state: 'outstanding', waitsFor: null, openSince: '2026-12-20', dueOn: '2026-12-23', stalled: false, lacks: [], reason: null, settledBy: null, settledAt: null,
    lastAskedOn: null, timesAsked: 0, files: [], can: ['received', 'verified', 'not_needed'], ...over
  }
}
/** A checklist with one step of each sort. */
export const STEPS: OnboardingStep[] = [
  step({ id: 10, key: 'engagement_letter', label: 'Engagement letter signed', kind: 'engagement_letter', state: 'verified', settledBy: null, settledAt: '2026-12-21T09:00:00.000Z', can: [] }),
  step({ stalled: true, lastAskedOn: '2026-12-26', timesAsked: 2 }),
  step({ id: 12, key: 'aml', label: 'AML due diligence recorded', about: null, kind: 'aml', asked: 'practice', waitsFor: 'Photo ID and proof of address', openSince: null, dueOn: null, can: ['received'] }),
  step({ id: 13, key: 'clearance', label: 'Clearance reply', asked: 'other', state: 'received', files: [{ id: 91, fileId: 31, name: 'Clearance.pdf' }, { id: 92, fileId: null, name: 'Old.pdf' }], can: ['verified', 'not_needed', 'outstanding'] }),
  step({ id: 14, key: 'records', label: 'Records', required: false, state: 'not_needed', reason: 'A new company.', settledBy: 'Morgan Manager', settledAt: '2026-12-22T09:00:00.000Z', can: ['outstanding'] }),
  step({ id: 15, key: 'record', label: 'Record details', about: null, kind: 'record', asked: 'practice', lacks: ['UTR', 'Year end'], can: [] })
]
export function onboarding(over: Partial<ClientOnboarding> = {}): ClientOnboarding {
  return {
    id: 5, client: ALDER, state: 'open', startedOn: '2026-12-20', endedAt: null, override: null, steps: STEPS,
    left: ['Photo ID and proof of address', 'AML due diligence recorded', 'Clearance reply', 'Record details'], finish: 'reason', arrived: [], ...over
  }
}
export const ROWS: OnboardingRow[] = [
  { client: ALDER, startedOn: '2026-12-20', settled: 2, steps: 6, open: ['Photo ID and proof of address', 'Record details'], stalled: ['Photo ID and proof of address'], toVerify: 1, ready: false },
  { client: BIRCH, startedOn: '2026-12-01', settled: 6, steps: 6, open: [], stalled: [], toVerify: 0, ready: true }
]
export const CHASERS: OnboardingChaser[] = [
  {
    client: ALDER,
    steps: [
      { id: 11, label: 'Photo ID and proof of address', about: null, openSince: '2026-12-20', lastAskedOn: '2026-12-26', timesAsked: 2 },
      { id: 16, label: 'Records and prior-year papers', about: null, openSince: '2026-12-22', lastAskedOn: null, timesAsked: 0 }
    ]
  }
]
