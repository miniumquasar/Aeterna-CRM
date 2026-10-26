/**
 * What the licence banner and screens say for each state: nothing while a
 * licence has more than 30 days, the trial's days quietly, the reminder,
 * the grace, a calm read-only; the big date and its badge; and why saving
 * is held back.
 */
import { describe, expect, it } from 'vitest'
import { STANDING, bannerFor, headlineFor, readOnlyReason } from '@renderer/components/licence/words'
import { licenceStatus } from './fixtures'

const licensed = licenceStatus({ state: 'licensed', validUntil: '2027-10-01', daysRemaining: 200, periodDays: 365, licensedTo: 'Alder & Birch LLP', graceEndsOn: '2027-10-04' })

describe('the banner', () => {
  it('says nothing while a licence has more than 30 days left', () => {
    expect(bannerFor(licensed)).toBeNull()
  })

  it('shows the trial’s days left quietly, and what is waiting to start', () => {
    expect(bannerFor(licenceStatus())).toEqual({ kind: 'trial', tone: 'neutral', title: 'Free trial: 60 days left', body: 'Every feature until 30 Nov 2026.' })
    expect(bannerFor(licenceStatus({ remind: true, daysRemaining: 12, pendingFrom: '2026-11-15' }))).toMatchObject({ kind: 'trial', body: 'The licence entered here starts on 15 Nov 2026.' })
  })

  it('reminds from 30 days, for the trial and the licence', () => {
    expect(bannerFor(licenceStatus({ remind: true, daysRemaining: 9 }))).toMatchObject({ kind: 'reminder', tone: 'warning', title: 'The free trial ends in 9 days', body: expect.stringContaining('£175 a year') })
    expect(bannerFor({ ...licensed, remind: true, daysRemaining: 1 })).toMatchObject({ kind: 'reminder', title: 'The licence ends in 1 day', body: expect.stringContaining('renewing early loses nothing') })
  })

  it('names the grace and when read-only begins', () => {
    expect(bannerFor({ ...licensed, state: 'grace', remind: true, daysRemaining: 2 })).toEqual({
      kind: 'grace',
      tone: 'danger',
      title: 'The licence ended on 1 Oct 2027',
      body: 'Everything keeps working until 4 Oct 2027 (2 days left), then AETERNA CRM becomes read-only until a renewal key is entered.'
    })
  })

  it('is calm about read-only, saying what still works', () => {
    expect(bannerFor({ ...licensed, state: 'expired', readOnly: true, daysRemaining: 0 })).toMatchObject({ kind: 'readOnly', tone: 'info', title: 'The licence ended on 1 Oct 2027, so AETERNA CRM is read-only', body: expect.stringContaining('viewed, searched, printed and exported') })
    expect(bannerFor(licenceStatus({ state: 'trial_expired', readOnly: true, daysRemaining: 0 }))?.title).toBe('The free trial has ended, so AETERNA CRM is read-only')
  })
})

describe('the big date', () => {
  it('says until when, with the days left on a ring', () => {
    expect(headlineFor(licensed)).toMatchObject({ label: 'Licensed until', date: '1 October 2027', badge: { label: 'Licensed', tone: 'success' }, ring: { value: 200, max: 365, tone: 'success' } })
    expect(headlineFor({ ...licensed, remind: true, daysRemaining: 20 }).ring?.tone).toBe('warning')
    expect(headlineFor(licenceStatus())).toMatchObject({ label: 'Free trial until', date: '30 November 2026', badge: { label: 'Free trial' } })
    expect(headlineFor({ ...licensed, state: 'grace', daysRemaining: 3, periodDays: 3 })).toMatchObject({ label: 'Licence ended on', badge: { label: 'Grace', tone: 'danger' }, detail: expect.stringContaining('until 4 Oct 2027') })
  })

  it('has no ring once read-only, and says since when', () => {
    expect(headlineFor({ ...licensed, state: 'expired', readOnly: true, daysRemaining: 0, periodDays: 0 })).toMatchObject({ detail: 'Read-only since 5 Oct 2027, after 3 days of grace.', ring: null, badge: { label: 'Read-only' } })
    expect(headlineFor(licenceStatus({ state: 'trial_expired', readOnly: true, trialEndsOn: null }))).toMatchObject({ label: 'Free trial', date: 'Used on this PC' })
  })
})

describe('read-only, for every screen', () => {
  it('gives a reason only while read-only', () => {
    expect(readOnlyReason(licensed)).toBeNull()
    expect(readOnlyReason(null)).toBeNull()
    expect(readOnlyReason(licenceStatus({ state: 'trial_expired', readOnly: true }))).toBe(
      'AETERNA CRM is read-only because the free trial has ended. Everything can still be viewed and exported; a partner or manager can enter a licence key in Settings → Licence.'
    )
    expect(readOnlyReason({ ...licensed, state: 'expired', readOnly: true })).toMatch(/because the licence ended on 1 Oct 2027/)
  })

  it('has words for every standing a key can have', () => {
    for (const s of ['current', 'upcoming', 'ended', 'withdrawn', 'not_accepted', 'clock_reset'] as const) expect(STANDING[s].label.length).toBeGreaterThan(0)
  })
})
