/** A licence status for renderer tests, changed as each test needs. */
import type { LicenceStatus } from '@shared/contracts/licence'

export function licenceStatus(over: Partial<LicenceStatus> = {}): LicenceStatus {
  return {
    state: 'trial',
    readOnly: false,
    validUntil: '2026-11-30',
    daysRemaining: 60,
    periodDays: 60,
    remind: false,
    trialStartedOn: '2026-10-02',
    trialEndsOn: '2026-11-30',
    pendingFrom: null,
    graceEndsOn: null,
    licensedTo: null,
    today: '2026-10-02',
    clockWarning: false,
    trialForfeited: false,
    configured: true,
    development: false,
    trialChosenAt: null,
    ...over
  }
}

