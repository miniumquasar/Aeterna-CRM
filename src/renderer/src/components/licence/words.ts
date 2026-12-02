/**
 * What the licence's screens and banner say, worked out from the status the
 * main process sends: pure functions, so they are tested on their own
 * (tests/renderer/licence/words.test.ts) and every screen says the same.
 */
import { GRACE_DAYS, LICENCE_PRICE_PENCE, TRIAL_DAYS, type LicenceKeyStanding, type LicenceStatus } from '@shared/contracts/licence'
import { dayCount } from '@shared/domain/licence-keys'
import { addDays, formatCivilDate } from '@shared/domain/dates'
import { formatPence } from '@shared/domain/money'
import { SUPPORT_EMAIL, SUPPORT_PHONE, VENDOR } from '@shared/product'
import type { Tone } from '../ui'

const date = (d: string | null | undefined): string => formatCivilDate(d)
const longDate = (d: string | null | undefined): string => formatCivilDate(d, 'long')

/** '£175 a year'. */
export const PRICE = `${formatPence(LICENCE_PRICE_PENCE, { whole: true })} a year`
export const SUPPORT = `${SUPPORT_EMAIL} or ${SUPPORT_PHONE}`

// ── The banner ─────────────────────────────────────────────────────────────

export type BannerKind = 'trial' | 'reminder' | 'grace' | 'readOnly'

export interface BannerWords {
  kind: BannerKind
  tone: Tone
  title: string
  body: string
}

/**
 * What the banner at the top of every screen says, or null when there is
 * nothing to say (a licence with more than 30 days left).
 *
 *   trial      the trial's days left, quietly
 *   reminder   30 days or fewer left (of the licence or the trial)
 *   grace      the 3 days after a licence ends
 *   readOnly   the trial or the licence (and its grace) has ended
 */
export function bannerFor(s: LicenceStatus): BannerWords | null {
  if (s.readOnly) {
    return {
      kind: 'readOnly',
      tone: 'info',
      title:
        s.state === 'trial_expired'
          ? 'The free trial has ended, so AETERNA CRM is read-only'
          : `The licence ended on ${date(s.validUntil)}, so AETERNA CRM is read-only`,
      body: 'Everything can still be viewed, searched, printed and exported, and backups carry on. Enter a licence key to make changes again.'
    }
  }
  if (s.state === 'grace') {
    return {
      kind: 'grace',
      tone: 'danger',
      title: `The licence ended on ${date(s.validUntil)}`,
      body: `Everything keeps working until ${date(s.graceEndsOn)} (${dayCount(s.daysRemaining)} left), then AETERNA CRM becomes read-only until a renewal key is entered.`
    }
  }
  if (s.state === 'trial') {
    if (s.pendingFrom) {
      return { kind: 'trial', tone: 'neutral', title: `Free trial: ${dayCount(s.daysRemaining)} left`, body: `The licence entered here starts on ${date(s.pendingFrom)}.` }
    }
    if (s.remind) {
      return {
        kind: 'reminder',
        tone: 'warning',
        title: `The free trial ends in ${dayCount(s.daysRemaining)}`,
        body: `It runs until ${date(s.validUntil)}. A licence from ${VENDOR} is ${PRICE} for the whole firm, on every PC; enter its key to keep making changes.`
      }
    }
    return { kind: 'trial', tone: 'neutral', title: `Free trial: ${dayCount(s.daysRemaining)} left`, body: `Every feature until ${date(s.validUntil)}.` }
  }
  if (s.state === 'licensed' && s.remind) {
    return {
      kind: 'reminder',
      tone: 'warning',
      title: `The licence ends in ${dayCount(s.daysRemaining)}`,
      body: `It runs until ${date(s.validUntil)}. Renew with ${VENDOR}: the new year starts the day after this one ends, so renewing early loses nothing.`
    }
  }
  return null
}

// ── The big date ───────────────────────────────────────────────────────────

export interface Headline {
  /** Above the date: 'Licensed until'. */
  label: string
  /** The date in full ('1 October 2027'), or a phrase when there is none. */
  date: string
  /** Under it. */
  detail: string
  badge: { label: string; tone: Tone }
  /** The ring: how much of the period is left (null: no ring). */
  ring: { value: number; max: number; tone: Tone } | null
}

/** The Licence screen's status: the big validity date, the days left and the badge. */
export function headlineFor(s: LicenceStatus): Headline {
  const ring = (tone: Tone): Headline['ring'] => (s.periodDays > 0 ? { value: s.daysRemaining, max: s.periodDays, tone } : null)
  switch (s.state) {
    case 'licensed':
      return {
        label: 'Licensed until',
        date: longDate(s.validUntil),
        detail: `${dayCount(s.daysRemaining)} left, counting today.`,
        badge: { label: 'Licensed', tone: 'success' },
        ring: ring(s.remind ? 'warning' : 'success')
      }
    case 'trial':
      return {
        label: 'Free trial until',
        date: longDate(s.validUntil),
        detail: `${dayCount(s.daysRemaining)} left of the ${TRIAL_DAYS}-day trial, counting today. Every feature works.`,
        badge: { label: 'Free trial', tone: 'info' },
        ring: ring(s.remind ? 'warning' : 'accent')
      }
    case 'grace':
      return {
        label: 'Licence ended on',
        date: longDate(s.validUntil),
        detail: `Grace: everything keeps working until ${date(s.graceEndsOn)}, then read-only.`,
        badge: { label: 'Grace', tone: 'danger' },
        ring: ring('danger')
      }
    case 'expired':
      return {
        label: 'Licence ended on',
        date: longDate(s.validUntil),
        detail: s.graceEndsOn ? `Read-only since ${date(addDays(s.graceEndsOn, 1))}, after ${dayCount(GRACE_DAYS)} of grace.` : 'Read-only.',
        badge: { label: 'Read-only', tone: 'neutral' },
        ring: null
      }
    case 'trial_expired':
      return {
        label: s.trialEndsOn ? 'Free trial ended on' : 'Free trial',
        date: s.trialEndsOn ? longDate(s.trialEndsOn) : 'Used on this PC',
        detail: 'Read-only until a licence key is entered.',
        badge: { label: 'Read-only', tone: 'neutral' },
        ring: null
      }
  }
}

// ── Read-only, for every screen ────────────────────────────────────────────

/** Why nothing can be changed, in a sentence, or null when changes are allowed. */
export function readOnlyReason(s: Pick<LicenceStatus, 'readOnly' | 'state' | 'validUntil'> | null | undefined): string | null {
  if (!s?.readOnly) return null
  const why = s.state === 'trial_expired' ? 'the free trial has ended' : `the licence ended on ${date(s.validUntil)}`
  return `AETERNA CRM is read-only because ${why}. Everything can still be viewed and exported; a partner or manager can enter a licence key in Settings → Licence.`
}

/** What read-only means, in plain words, for the Licence screen. */
export const READ_ONLY_POINTS: readonly string[] = [
  `For ${dayCount(GRACE_DAYS)} after a licence’s last day everything keeps working, with a notice at the top of each screen.`,
  'Then AETERNA CRM becomes read-only. Everyone can still sign in, find and open every client and record, print, export and make backups, and change settings and people.',
  'Nothing can be added, changed or deleted until a licence key is entered: buttons that would save say so instead.',
  'Entering a renewal key ends read-only straight away, on every screen. Nothing is lost while it lasts.'
]

// ── The key history ────────────────────────────────────────────────────────

export const STANDING: Record<LicenceKeyStanding, { label: string; tone: Tone }> = {
  current: { label: 'Counts now', tone: 'success' },
  upcoming: { label: 'Starts later', tone: 'info' },
  ended: { label: 'Ended', tone: 'neutral' },
  withdrawn: { label: 'Withdrawn', tone: 'danger' },
  not_accepted: { label: 'Not accepted here', tone: 'warning' },
  clock_reset: { label: 'Clock reset', tone: 'neutral' }
}

/** '2 Oct 2026 to 1 Oct 2027'. */
export const covers = (from: string, to: string): string => `${date(from)} to ${date(to)}`
