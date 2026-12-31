/**
 * A practice with clients to onboard, for the tests of the checklist (block
 * 11G): the listener that starts and holds them, the evidence other domains
 * give, a client whose record has everything, and their files' records.
 * Everyone in it is made up.
 */
import type { ClientOnboarding, OnboardingStep } from '@shared/contracts/onboarding'
import type { Db } from '@main/db/connection'
import { onboardingListener } from '@main/intake/onboarding/course'
import { clientOnboarding } from '@main/intake/onboarding/list'
import { quickAddClient, updateClient } from '@main/records/clients/clients'
import { clearClientChangeListeners, registerClientChangeListener } from '@main/records/clients/hooks'
import { clearOnboardingEvidence, registerOnboardingEvidence } from '@main/records/compliance/onboarding'
import { actorFor, createTestDb } from '../../../helpers/db'

/** So many days after the first of December 2026, in the morning. */
export const day = (n: number): Date => new Date(Date.UTC(2026, 11, 1 + n, 9))

export interface OnboardingPractice {
  db: Db
  /** Turns the switch off or on. */
  switched: { on: boolean }
  /** The clients with an AML check on file, and those with an active authorisation. */
  checked: Set<number>
  authorised: Set<number>
  add(name: string, over?: { status?: string; assignedToId?: number | null; type?: string }, at?: Date): number
  /** Fills in all the client's record is asked for, but the letter, the check and the authorisation. */
  complete(clientId: number, at?: Date): void
  sign(clientId: number, on: string | null, at?: Date): void
  get(clientId: number, at?: Date): ClientOnboarding
  step(clientId: number, key: string, at?: Date): OnboardingStep
  done(): void
}

export function onboardingPractice(): OnboardingPractice {
  const { db } = createTestDb()
  const partner = actorFor('partner')
  const switched = { on: true }
  const checked = new Set<number>()
  const authorised = new Set<number>()
  clearClientChangeListeners()
  clearOnboardingEvidence()
  registerClientChangeListener(onboardingListener(() => switched.on))
  registerOnboardingEvidence({ id: 'test.aml', requirement: 'aml_check', provided: () => checked })
  registerOnboardingEvidence({ id: 'test.authorised', requirement: 'signed_64_8', provided: () => authorised })
  const p: OnboardingPractice = {
    db, switched, checked, authorised,
    add: (name, over = {}, at = day(0)) => quickAddClient(db, partner, { name, type: 'individual', status: 'onboarding', ...over } as never, at).id,
    complete: (clientId, at = day(0)) => void updateClient(db, partner, { id: clientId, values: { email: 'made.up@example.com', phone: '01632 960001', utr: '1123456789', nino: 'QQ123456C' } }, at),
    sign: (clientId, on, at = day(0)) => void updateClient(db, partner, { id: clientId, values: { engagementLetterOn: on } }, at),
    get(clientId, at = day(0)) {
      const found = clientOnboarding(db, partner, clientId, at, true)
      if (!found) throw new Error('no checklist')
      return found
    },
    step(clientId, key, at) {
      const step = p.get(clientId, at).steps.find((s) => s.key === key)
      if (!step) throw new Error(`no step ${key}`)
      return step
    },
    done() {
      clearClientChangeListeners()
      clearOnboardingEvidence()
      db.close()
    }
  }
  return p
}

export function refusalOf(work: () => unknown): string {
  try {
    work()
    return 'not refused'
  } catch (err) {
    return (err as Error).message
  }
}
